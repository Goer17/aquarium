import * as THREE from 'three';
import {
  type AppMode,
  type AppRuntimeStats,
  type AquariumContext,
  type AquascapeSaveData,
  type BackdropMode,
  type CameraPreset,
  type CatalogItem,
  DEFAULT_TANK_PRESET_ID,
  type HardscapeObstacle,
  type IEnvironmentModule,
  type IFaunaModule,
  type IHardscapeModule,
  type IPlantModule,
  type ITankModule,
  type IUIModule,
  type LanguageId,
  type MainLightConfig,
  type PlacedHardscape,
  type ScissorsBrushConfig,
  type SerializedCustomModelAsset,
  type ShovelBrushConfig,
  type SlopePresetId,
  type SpotlightConfig,
  type SubstrateTypeId,
  TANK_PRESETS,
  type TankPresetId,
  type TankSpec,
  type ToolMode,
  type UndoCommand,
  type WaterState,
} from '../types/aquarium';
import { CameraController } from './CameraController';
import {
  base64PayloadToFile,
  deserializeGlueAnchor,
  fileToBase64Payload,
  fileToDataUrl,
  parseAndValidateAquascapeJson,
  serializeAquascapeScene,
  triggerAquascapeDownload,
  tupleToVec3,
} from './SceneSerializer';
import { buildShowcaseAquascape } from './ShowcaseBuilder';
import { createStudioEnvironment, type StudioEnvironmentHandle } from './StudioEnvironment';
import { UndoManager } from './UndoManager';
import { ViewportController } from './ViewportController';

export interface AquariumModules {
  tank?: ITankModule;
  environment?: IEnvironmentModule;
  hardscape?: IHardscapeModule;
  plants?: IPlantModule;
  fauna?: IFaunaModule;
  ui?: IUIModule;
}

export class AquariumApp {
  public readonly container: HTMLElement;
  public readonly uiRoot: HTMLElement;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly cameraController: CameraController;
  public readonly undoManager: UndoManager;
  public readonly viewport: ViewportController;
  public readonly context: AquariumContext;

  private studioEnv: StudioEnvironmentHandle;
  private currentSpec: TankSpec = TANK_PRESETS[DEFAULT_TANK_PRESET_ID];

  private tankModule: ITankModule | null = null;
  private envModule: IEnvironmentModule | null = null;
  private hardscapeModule: IHardscapeModule | null = null;
  private plantModule: IPlantModule | null = null;
  private faunaModule: IFaunaModule | null = null;
  private uiModule: IUIModule | null = null;

  private rafId = 0;
  private lastFrameTime = performance.now();
  private elapsedSeconds = 0;
  private growthDays = 0;
  private fpsFrameCount = 0;
  private fpsAccumTime = 0;
  private currentFps = 60;
  private statsSyncAccum = 0;
  private maxDeviceDpr = 1.35;
  private currentDpr = 1.35;
  private dprSampleFrames = 0;
  private dprSampleTime = 0;
  private dprHighStreak = 0;
  private shadowDirty = true;
  private shadowActiveUntil = 1.5;
  private shadowFrameTick = 0;
  private hardscapeModelsSettled = true;
  private pendingShowcaseModelRefresh = false;

  private customBackdropDataUrl: string | null = null;
  private readonly customModelCache = new Map<string, SerializedCustomModelAsset>();
  private language: LanguageId = AquariumApp.readInitialLanguage();
  private customLabelResolver:
    | ((kind: 'hardscape' | 'plant', id: string, lang: LanguageId) => string | undefined)
    | null = null;

  private static readInitialLanguage(): LanguageId {
    try {
      const saved = window.localStorage.getItem('aquarium_lang');
      if (saved === 'en' || saved === 'zh') return saved;
    } catch {
      // ignore storage errors
    }
    return 'en';
  }

  constructor(container: HTMLElement, uiRoot: HTMLElement) {
    this.container = container;
    this.uiRoot = uiRoot;

    // 1. Scene & Camera
    this.scene = new THREE.Scene();
    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    this.camera = new THREE.PerspectiveCamera(38, width / height, 0.015, 160);

    // 2. High-DPI Physically-Based WebGLRenderer (with Adaptive 60 FPS DPR)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.maxDeviceDpr = AquariumApp.computeMaxDpr(width, height);
    this.currentDpr = this.maxDeviceDpr;
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(width, height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.container.appendChild(this.renderer.domElement);

    // 3. Offline Procedural Studio PMREM Environment + Gallery Fill
    this.studioEnv = createStudioEnvironment(this.renderer, this.scene);
    this.studioEnv.updateForTank(this.currentSpec);

    // 4. OrbitControls & Smooth Preset Camera Controller
    this.cameraController = new CameraController(
      this.camera,
      this.renderer.domElement,
      this.currentSpec
    );

    // 5. Undo/Redo Stack
    this.undoManager = new UndoManager(80);
    this.undoManager.onChange(() => {
      this.markShadowDirty();
      this.pushRuntimeStats();
    });

    // 6. Interactive 3D Viewport Controller
    this.viewport = new ViewportController({
      scene: this.scene,
      camera: this.camera,
      domElement: this.renderer.domElement,
      cameraController: this.cameraController,
      undoManager: this.undoManager,
      getTankSpec: () => this.getTankSpec(),
      getLanguage: () => this.getLanguage(),
      resolveCatalogLabel: (kind, id, fallback) =>
        this.resolveCatalogLabel(kind, id, fallback),
      getHardscape: () => this.hardscapeModule,
      getPlants: () => this.plantModule,
      getFauna: () => this.faunaModule,
      getEnvironment: () => this.envModule,
      getUI: () => this.uiModule,
      onStateChanged: () => {
        this.markShadowDirty();
        this.pushRuntimeStats();
      },
    });

    // 7. Shared AquariumContext passed to all subsystems
    this.context = {
      scene: this.scene,
      camera: this.camera,
      renderer: this.renderer,
      getTankDimensions: () => this.getTankSpec(),
      getWaterState: () => this.getWaterState(),
      getSubstrateHeightAt: (x: number, z: number) =>
        this.hardscapeModule ? this.hardscapeModule.getSubstrateHeightAt(x, z) : 0.35,
      getHardscapeObstacles: (): HardscapeObstacle[] =>
        this.hardscapeModule ? this.hardscapeModule.getHardscapeObstacles() : [],
      getHardscapeById: (uid: string): PlacedHardscape | undefined => {
        if (!this.hardscapeModule) return undefined;
        if (this.hardscapeModule.getHardscapeById) {
          return this.hardscapeModule.getHardscapeById(uid);
        }
        return this.hardscapeModule.getPlacedHardscape().find((h) => h.uid === uid);
      },
      getLightFieldAt: (pos: THREE.Vector3): number =>
        this.envModule ? this.envModule.getLightFieldAt(pos) : 0.85,
      getCausticsTexture: (): THREE.Texture | null =>
        this.envModule?.getCausticsTexture ? this.envModule.getCausticsTexture() : null,
      registerUndo: (cmd: UndoCommand) => this.undoManager.push(cmd),
    };

    window.addEventListener('resize', this.handleWindowResize);
    window.addEventListener('orientationchange', this.handleOrientationChange);
    window.visualViewport?.addEventListener('resize', this.handleWindowResize);
    window.addEventListener('dragover', this.handleWindowDragOver);
    window.addEventListener('drop', this.handleWindowDrop);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
  }

  public attachModules(modules: AquariumModules): void {
    if (modules.tank) {
      this.tankModule = modules.tank;
      if (modules.tank.group && !modules.tank.group.parent) {
        this.scene.add(modules.tank.group);
      }
      this.currentSpec = modules.tank.getSpec();
    }
    if (modules.environment) {
      this.envModule = modules.environment;
      if (modules.environment.group && !modules.environment.group.parent) {
        this.scene.add(modules.environment.group);
      }
    }
    if (modules.hardscape) {
      this.hardscapeModule = modules.hardscape;
      if (modules.hardscape.group && !modules.hardscape.group.parent) {
        this.scene.add(modules.hardscape.group);
      }
      if (modules.hardscape.whenReady) {
        this.hardscapeModelsSettled = false;
        void modules.hardscape.whenReady().then(() => {
          this.hardscapeModelsSettled = true;
          if (
            this.pendingShowcaseModelRefresh &&
            !this.undoManager.canUndo() &&
            this.envModule &&
            this.hardscapeModule &&
            this.plantModule &&
            this.faunaModule
          ) {
            this.pendingShowcaseModelRefresh = false;
            buildShowcaseAquascape({
              spec: this.getTankSpec(),
              environment: this.envModule,
              hardscape: this.hardscapeModule,
              plants: this.plantModule,
              fauna: this.faunaModule,
            });
            this.syncUIFauna();
            this.pushRuntimeStats();
          } else {
            this.plantModule?.refreshHardscapeClearances?.();
          }
          this.markShadowDirty();
        });
      } else {
        this.hardscapeModelsSettled = true;
      }
    }
    if (modules.plants) {
      this.plantModule = modules.plants;
      if (modules.plants.group && !modules.plants.group.parent) {
        this.scene.add(modules.plants.group);
      }
    }
    if (modules.fauna) {
      this.faunaModule = modules.fauna;
      if (modules.fauna.group && !modules.fauna.group.parent) {
        this.scene.add(modules.fauna.group);
      }
    }
    if (modules.ui) {
      this.uiModule = modules.ui;
      if (modules.ui.getLanguage) {
        this.language = modules.ui.getLanguage();
      }
      const rightPx = modules.ui.getOccupiedRightPx ? modules.ui.getOccupiedRightPx() : 0;
      const bottomPx = modules.ui.getOccupiedBottomPx ? modules.ui.getOccupiedBottomPx() : 0;
      this.cameraController.setViewportInsets(rightPx, bottomPx, true);
      this.cameraController.applyPreset('iso45', true);
    }
    this.pushRuntimeStats();
  }

  public getLanguage(): LanguageId {
    if (this.uiModule?.getLanguage) {
      return this.uiModule.getLanguage();
    }
    return this.language;
  }

  public setLanguage(lang: LanguageId, notifyUI = true): void {
    this.language = lang;
    try {
      window.localStorage.setItem('aquarium_lang', lang);
    } catch {
      // ignore storage errors
    }
    if (notifyUI) {
      this.uiModule?.setLanguage?.(lang);
    }
    this.viewport.refreshSelectionLabel();
    this.pushRuntimeStats();
  }

  public setCatalogLabelResolver(
    resolver: (kind: 'hardscape' | 'plant', id: string, lang: LanguageId) => string | undefined
  ): void {
    this.customLabelResolver = resolver;
  }

  public resolveCatalogLabel(
    kind: 'hardscape' | 'plant',
    assetOrSpeciesId: string,
    fallback: string
  ): string {
    const lang = this.getLanguage();
    if (this.customLabelResolver) {
      const resolved = this.customLabelResolver(kind, assetOrSpeciesId, lang);
      if (resolved) return resolved;
    }
    if (lang === 'en') {
      if (kind === 'hardscape') {
        const def = this.hardscapeModule
          ?.getCatalog()
          .find((a) => a.id === assetOrSpeciesId);
        if (def?.enName) return def.enName;
      } else {
        const def = this.plantModule
          ?.getCatalog()
          .find((p) => p.id === assetOrSpeciesId);
        if (def?.scientificName) return def.scientificName;
      }
      return assetOrSpeciesId
        .split('_')
        .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
        .join(' ');
    }
    return fallback;
  }

  /* ==========================================================================
   * High-Level Actions (Wired to UI Callbacks & Keyboard Shortcuts)
   * ======================================================================== */

  public getTankSpec(): TankSpec {
    return this.tankModule ? this.tankModule.getSpec() : this.currentSpec;
  }

  public getWaterState(): WaterState {
    if (this.envModule) return this.envModule.getWaterState();
    const maxY = this.currentSpec.height * 0.88;
    return {
      filled: false,
      levelRatio: 0,
      fillProgress: 0,
      waterSurfaceY: 0,
      maxWaterY: maxY,
      flowStrength: 1.0,
      causticsIntensity: 1.0,
      tyndallIntensity: 1.0,
    };
  }

  public setTankPreset(id: TankPresetId, recordUndo = true): void {
    const prevId = this.currentSpec.id;
    if (prevId === id && this.tankModule?.getSpec().id === id) return;
    this.pendingShowcaseModelRefresh = false;

    const applyTank = (targetId: TankPresetId) => {
      const nextSpec = TANK_PRESETS[targetId];
      this.currentSpec = nextSpec;
      this.viewport.clearSelection();
      this.studioEnv.updateForTank(nextSpec);
      this.tankModule?.setTankPreset(targetId);
      this.envModule?.onTankChange(nextSpec);
      this.hardscapeModule?.onTankChange(nextSpec);
      this.plantModule?.onTankChange(nextSpec);
      this.faunaModule?.onTankChange(nextSpec);
      this.cameraController.onTankResize(nextSpec, 'iso45');
      this.uiModule?.setTankPreset?.(targetId);
      this.pushRuntimeStats();
    };

    applyTank(id);

    if (recordUndo && prevId !== id) {
      this.undoManager.push({
        label: `切换鱼缸规格至 ${TANK_PRESETS[id].label}`,
        undo: () => applyTank(prevId),
        redo: () => applyTank(id),
      });
    }
  }

  public async setBackdrop(mode: BackdropMode, customFile?: File | string): Promise<void> {
    if (mode === 'custom' && customFile) {
      if (typeof customFile === 'string') {
        this.customBackdropDataUrl = customFile;
      } else {
        try {
          this.customBackdropDataUrl = await fileToDataUrl(customFile);
        } catch {
          this.customBackdropDataUrl = null;
        }
      }
    } else if (mode !== 'custom') {
      this.customBackdropDataUrl = null;
    }
    await this.tankModule?.setBackdrop(mode, customFile);
    this.pushRuntimeStats();
  }

  public setImmersiveMode(immersive: boolean): void {
    if (immersive) {
      this.viewport.clearSelection();
      this.viewport.setActiveCatalogItem(null);
      this.uiModule?.setActiveCatalogItem?.(null);
      this.cameraController.setViewportInsets(0, 0);
    } else if (this.uiModule) {
      const rightPx = this.uiModule.getOccupiedRightPx ? this.uiModule.getOccupiedRightPx() : 0;
      const bottomPx = this.uiModule.getOccupiedBottomPx ? this.uiModule.getOccupiedBottomPx() : 0;
      this.cameraController.setViewportInsets(rightPx, bottomPx);
    }
    this.pushRuntimeStats();
  }

  public setViewportInsets(
    occupiedRightPx: number,
    occupiedBottomPx = 0,
    immediate = false
  ): void {
    this.cameraController.setViewportInsets(occupiedRightPx, occupiedBottomPx, immediate);
  }

  public setDrawerRightInset(occupiedRightPx: number, immediate = false): void {
    this.cameraController.setRightInsetPx(occupiedRightPx, immediate);
  }

  public setAppMode(mode: AppMode, autoFillOnView = true): void {
    this.viewport.setAppMode(mode);
    if (mode === 'view') {
      this.uiModule?.setToolMode?.('none');
      this.uiModule?.setActiveCatalogItem?.(null);
    }
    if (
      autoFillOnView &&
      mode === 'view' &&
      this.envModule &&
      !this.envModule.getWaterState().filled
    ) {
      this.envModule.setWaterFilled(true);
      this.uiModule?.setWaterFilled?.(true);
    }
    this.uiModule?.setAppMode?.(mode);
    this.pushRuntimeStats();
  }

  public cancelAllOperations(showToast = true): boolean {
    return this.viewport.cancelAllOperations(showToast);
  }

  public setToolMode(tool: ToolMode): void {
    this.viewport.setToolMode(tool);
    this.uiModule?.setToolMode?.(this.viewport.getToolMode());
    this.pushRuntimeStats();
  }

  public setActiveCatalogItem(item: CatalogItem | null): void {
    this.viewport.setActiveCatalogItem(item);
    this.uiModule?.setActiveCatalogItem?.(item);
  }

  public selectCatalogItem(
    item: CatalogItem | null,
    options?: {
      multiClump?: boolean;
      clumpCount?: number;
      spreadRadius?: number;
      useGlue?: boolean;
    }
  ): void {
    if (options) {
      if (typeof options.multiClump === 'boolean') {
        this.viewport.setPlantBrushConfig({
          multiClump: options.multiClump,
          clumpCount: options.clumpCount,
          spreadRadius: options.spreadRadius,
        });
      }
      if (options.useGlue) {
        this.viewport.setToolMode('glue');
        this.uiModule?.setToolMode?.('glue');
      }
    }
    this.viewport.setActiveCatalogItem(item);
  }

  public setPlantBrushMulti(multi: boolean): void {
    this.viewport.setPlantBrushMulti(multi);
  }

  public setPlantBrushConfig(cfg: {
    multiClump: boolean;
    clumpCount?: number;
    spreadRadius?: number;
  }): void {
    this.viewport.setPlantBrushConfig(cfg);
  }

  public quickDropHardscape(assetId: string): PlacedHardscape | null {
    if (!this.hardscapeModule) return null;
    const spec = this.getTankSpec();
    const assetDef = this.hardscapeModule.getCatalog().find((a) => a.id === assetId);
    const jitterX = (Math.random() - 0.5) * spec.width * 0.28;
    const jitterZ = (Math.random() - 0.5) * spec.depth * 0.24;
    const subY = this.hardscapeModule.getSubstrateHeightAt(jitterX, jitterZ);
    const isUpright = Boolean(assetDef?.uprightInSoil);
    const dropPos = new THREE.Vector3(
      jitterX,
      isUpright ? subY : Math.min(spec.height * 0.72, subY + 0.32),
      jitterZ
    );
    const rot = new THREE.Euler(0, Math.random() * Math.PI * 2, 0);
    const placed = this.hardscapeModule.addHardscape(assetId, dropPos, {
      rotation: rot,
    });
    if (!placed) return null;

    let trackedUid = placed.uid;
    const savedPos = placed.mesh.position.clone();
    const savedScale = placed.mesh.scale.clone();
    this.undoManager.push({
      label: `投放 ${placed.name}`,
      undo: () => {
        this.hardscapeModule?.removeHardscape(trackedUid);
        if (this.viewport.getSelection()?.uid === trackedUid) {
          this.viewport.clearSelection();
        }
      },
      redo: () => {
        const re = this.hardscapeModule?.addHardscape(assetId, savedPos.clone(), {
          rotation: rot.clone(),
          scale: savedScale.clone(),
          uid: trackedUid,
        });
        if (re) trackedUid = re.uid;
      },
    });
    const curTool = this.viewport.getToolMode();
    if (
      curTool === 'select' ||
      curTool === 'move' ||
      curTool === 'rotate' ||
      curTool === 'scale'
    ) {
      this.viewport.selectEntity(
        'hardscape',
        placed.uid,
        this.resolveCatalogLabel('hardscape', placed.assetId, placed.name)
      );
    }
    this.pushRuntimeStats();
    return placed;
  }

  public deleteSelected(): boolean {
    const ok = this.viewport.deleteSelected();
    this.pushRuntimeStats();
    return ok;
  }

  public setShovelConfig(patch: Partial<ShovelBrushConfig>): void {
    this.viewport.setShovelConfig(patch);
  }

  public setScissorsConfig(patch: Partial<ScissorsBrushConfig>): void {
    this.viewport.setScissorsConfig(patch);
  }

  public setSubstrateType(type: SubstrateTypeId): void {
    if (!this.hardscapeModule) return;
    const prev = this.hardscapeModule.getSubstrateType();
    if (prev === type) return;
    this.hardscapeModule.setSubstrateType(type);
    (this.uiModule as { syncSubstrate?: (id: SubstrateTypeId) => void } | null)?.syncSubstrate?.(type);
    this.undoManager.push({
      label: '更换底床材质',
      undo: () => {
        this.hardscapeModule?.setSubstrateType(prev);
        (this.uiModule as { syncSubstrate?: (id: SubstrateTypeId) => void } | null)?.syncSubstrate?.(prev);
      },
      redo: () => {
        this.hardscapeModule?.setSubstrateType(type);
        (this.uiModule as { syncSubstrate?: (id: SubstrateTypeId) => void } | null)?.syncSubstrate?.(type);
      },
    });
    this.pushRuntimeStats();
  }

  public applySlopePreset(preset: SlopePresetId): void {
    if (!this.hardscapeModule?.applySlopePreset) return;
    const before = this.hardscapeModule.exportHeightSnapshot?.();
    this.hardscapeModule.applySlopePreset(preset);
    this.plantModule?.onSubstrateChanged?.();
    const after = this.hardscapeModule.exportHeightSnapshot?.();

    if (before && after && this.hardscapeModule.importHeightSnapshot) {
      const bCopy = new Float32Array(before);
      const aCopy = new Float32Array(after);
      this.undoManager.push({
        label: '应用底床坡度预设',
        undo: () => {
          this.hardscapeModule?.importHeightSnapshot?.(new Float32Array(bCopy));
          this.plantModule?.onSubstrateChanged?.();
        },
        redo: () => {
          this.hardscapeModule?.importHeightSnapshot?.(new Float32Array(aCopy));
          this.plantModule?.onSubstrateChanged?.();
        },
      });
    }
  }

  public async importCustomModel(file: File): Promise<PlacedHardscape | null> {
    if (!this.hardscapeModule) return null;
    let cachedPayload: SerializedCustomModelAsset | null = null;
    try {
      cachedPayload = await fileToBase64Payload(file);
    } catch {
      cachedPayload = null;
    }
    const spec = this.getTankSpec();
    const dropPos = new THREE.Vector3(0, spec.height * 0.58, 0);
    const placed = await this.hardscapeModule.importCustomGLTF(file, dropPos);
    if (placed) {
      if (cachedPayload) {
        this.customModelCache.set(placed.uid, cachedPayload);
      }
      const en = this.getLanguage() === 'en';
      this.viewport.selectEntity('hardscape', placed.uid, placed.name);
      this.uiModule?.showToast?.(
        en
          ? `Imported custom 3D model "${placed.name}"`
          : `成功导入自定义 3D 模型「${placed.name}」`,
        'success'
      );
      this.pushRuntimeStats();
    }
    return placed;
  }

  public toggleWaterFill(): boolean {
    if (!this.envModule) return false;
    const targetFilled = this.envModule.toggleWaterFill();
    this.uiModule?.setWaterFilled?.(targetFilled);
    this.pushRuntimeStats();
    return targetFilled;
  }

  public setWaterFilled(filled: boolean, immediate = false): void {
    if (!this.envModule) return;
    this.envModule.setWaterFilled(filled, immediate);
    this.uiModule?.setWaterFilled?.(filled);
    this.pushRuntimeStats();
  }

  public setTimeAcceleration(speed: number): void {
    this.plantModule?.setTimeAcceleration(speed);
    this.uiModule?.setTimeAcceleration?.(speed);
    this.pushRuntimeStats();
  }

  public spawnFauna(speciesId: string, count = 1): void {
    if (!this.faunaModule) return;
    if (this.envModule && !this.envModule.getWaterState().filled) {
      const en = this.getLanguage() === 'en';
      this.envModule.setWaterFilled(true);
      this.uiModule?.setWaterFilled?.(true);
      this.uiModule?.showToast?.(
        en
          ? 'Water fill started automatically for aquatic fauna'
          : '已自动注水，生物即将游入生态水体',
        'info'
      );
    }
    const spawned = this.faunaModule.spawnFauna(speciesId, count);
    if (spawned.length > 0) {
      this.envModule?.triggerSurfaceRipple?.(0, 0, 0.7);
      const uids = spawned.map((s) => s.uid);
      this.undoManager.push({
        label: `投放水生生物 ×${spawned.length}`,
        undo: () => {
          for (const id of uids) this.faunaModule?.removeFauna(id);
          this.syncUIFauna();
        },
        redo: () => {
          const again = this.faunaModule?.spawnFauna(speciesId, count) ?? [];
          uids.length = 0;
          for (const s of again) uids.push(s.uid);
          this.syncUIFauna();
        },
      });
      this.syncUIFauna();
      this.pushRuntimeStats();
    }
  }

  public removeFaunaSpecies(speciesId: string): void {
    this.faunaModule?.removeBySpecies?.(speciesId);
    this.syncUIFauna();
    this.pushRuntimeStats();
  }

  public clearAllFauna(): void {
    this.faunaModule?.clearAllFauna();
    this.syncUIFauna();
    this.pushRuntimeStats();
  }

  private syncUIFauna(): void {
    if (!this.faunaModule || !this.uiModule) return;
    const uiWithPop = this.uiModule as IUIModule & {
      syncFaunaPopulation?: (list: ReturnType<IFaunaModule['getSpawnedFauna']>) => void;
    };
    uiWithPop.syncFaunaPopulation?.(this.faunaModule.getSpawnedFauna());
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraController.applyPreset(preset, false);
  }

  public updateMainLight(patch: Partial<MainLightConfig>): void {
    if (!this.envModule) return;
    this.envModule.updateMainLight(patch);
    this.markShadowDirty();
    this.uiModule?.syncMainLight?.(this.envModule.getMainLightConfig());
  }

  public addSpotlight(partial?: Partial<SpotlightConfig>): SpotlightConfig | null {
    if (!this.envModule) return null;
    const created = this.envModule.addSpotlight(partial);
    this.markShadowDirty();
    this.uiModule?.syncSpotlights?.(this.envModule.getSpotlights());
    return created;
  }

  public updateSpotlight(id: string, patch: Partial<SpotlightConfig>): void {
    if (!this.envModule) return;
    this.envModule.updateSpotlight(id, patch);
    this.markShadowDirty();
    this.uiModule?.syncSpotlights?.(this.envModule.getSpotlights());
  }

  public removeSpotlight(id: string): void {
    if (!this.envModule) return;
    this.envModule.removeSpotlight(id);
    this.markShadowDirty();
    this.uiModule?.syncSpotlights?.(this.envModule.getSpotlights());
  }

  public setAtmosphere(opts: {
    causticsIntensity?: number;
    tyndallIntensity?: number;
    flowStrength?: number;
  }): void {
    this.envModule?.setAtmosphere?.(opts);
    const uiWithAtm = this.uiModule as (IUIModule & {
      syncAtmosphere?: (atm: {
        causticsIntensity?: number;
        tyndallIntensity?: number;
        flowStrength?: number;
      }) => void;
    }) | null;
    uiWithAtm?.syncAtmosphere?.(opts);
  }

  public undo(): void {
    this.undoManager.undo();
    this.pushRuntimeStats();
  }

  public redo(): void {
    this.undoManager.redo();
    this.pushRuntimeStats();
  }

  public loadShowcaseAquascape(): void {
    if (
      !this.envModule ||
      !this.hardscapeModule ||
      !this.plantModule ||
      !this.faunaModule
    ) {
      return;
    }
    this.setTimeAcceleration(0);
    this.viewport.clearSelection();
    this.viewport.setActiveCatalogItem(null);
    this.uiModule?.setActiveCatalogItem?.(null);

    this.customModelCache.clear();
    this.growthDays = 0;
    this.pendingShowcaseModelRefresh = !this.hardscapeModelsSettled;

    buildShowcaseAquascape({
      spec: this.getTankSpec(),
      environment: this.envModule,
      hardscape: this.hardscapeModule,
      plants: this.plantModule,
      fauna: this.faunaModule,
    });

    this.undoManager.clear();
    this.uiModule?.syncGrowthDays?.(0);
    this.uiModule?.setWaterFilled?.(true, 1);
    (this.uiModule as { syncSubstrate?: (id: SubstrateTypeId) => void } | null)?.syncSubstrate?.(
      this.hardscapeModule.getSubstrateType()
    );
    this.uiModule?.syncMainLight?.(this.envModule.getMainLightConfig());
    this.uiModule?.syncSpotlights?.(this.envModule.getSpotlights());
    const ws = this.envModule.getWaterState();
    (
      this.uiModule as (IUIModule & {
        syncAtmosphere?: (atm: {
          causticsIntensity?: number;
          tyndallIntensity?: number;
          flowStrength?: number;
        }) => void;
      }) | null
    )?.syncAtmosphere?.({
      causticsIntensity: ws.causticsIntensity,
      tyndallIntensity: ws.tyndallIntensity,
      flowStrength: ws.flowStrength,
    });
    this.syncUIFauna();
    this.markShadowDirty();
    this.uiModule?.showToast?.(
      this.getLanguage() === 'en'
        ? 'Loaded Nature Aquarium Showcase Layout'
        : '已加载大师级自然风生态示范草缸',
      'success'
    );
    this.pushRuntimeStats();
  }

  public clearTank(): void {
    this.pendingShowcaseModelRefresh = false;
    this.setTimeAcceleration(0);
    this.viewport.clearSelection();
    this.viewport.setActiveCatalogItem(null);
    this.uiModule?.setActiveCatalogItem?.(null);

    this.customModelCache.clear();
    this.growthDays = 0;
    this.faunaModule?.clearAllFauna();
    this.plantModule?.clearAllPlants();
    this.hardscapeModule?.clearAllHardscape();
    this.hardscapeModule?.applySlopePreset?.('front_low_back_high');
    this.envModule?.setWaterFilled(false);
    this.uiModule?.setWaterFilled?.(false, 0);
    this.uiModule?.syncGrowthDays?.(0);

    this.undoManager.clear();
    this.syncUIFauna();
    this.markShadowDirty();
    this.uiModule?.showToast?.(
      this.getLanguage() === 'en'
        ? 'Tank cleared and water drained — ready for a new aquascape'
        : '已清空鱼缸并排空水体，可自由开始全新造景',
      'info'
    );
    this.pushRuntimeStats();
  }

  /* ==========================================================================
   * Aquascape + Fauna Save / Export & Import (.aquascape.json)
   * ======================================================================== */

  public serializeScene(): AquascapeSaveData {
    if (
      !this.tankModule ||
      !this.envModule ||
      !this.hardscapeModule ||
      !this.plantModule ||
      !this.faunaModule
    ) {
      throw new Error('子系统尚未初始化完成，无法序列化场景');
    }
    return serializeAquascapeScene({
      tank: this.tankModule,
      environment: this.envModule,
      hardscape: this.hardscapeModule,
      plants: this.plantModule,
      fauna: this.faunaModule,
      appMode: this.viewport.getAppMode(),
      growthDays: this.growthDays,
      cameraPosition: this.camera.position,
      cameraTarget: this.cameraController.controls.target,
      customBackdropDataUrl: this.customBackdropDataUrl,
      customModelCache: this.customModelCache,
    });
  }

  public exportAquascapeToFile(customFilename?: string): string {
    const lang = this.getLanguage();
    const en = lang === 'en';
    const saveData = this.serializeScene();
    const filename = triggerAquascapeDownload(saveData, customFilename, lang);
    this.uiModule?.showToast?.(
      en
        ? `Saved "${filename}" (Hardscape ${saveData.hardscape.length} · Plants ${saveData.plants.items.length} · Fauna ${saveData.fauna.length})`
        : `已导出存档「${filename}」（硬景 ${saveData.hardscape.length} · 水草 ${saveData.plants.items.length} · 生物 ${saveData.fauna.length}）`,
      'success'
    );
    return filename;
  }

  public async applyAquascapeSaveData(data: AquascapeSaveData): Promise<void> {
    if (
      !this.tankModule ||
      !this.envModule ||
      !this.hardscapeModule ||
      !this.plantModule ||
      !this.faunaModule
    ) {
      throw new Error('子系统尚未就绪');
    }

    // 1. Pause growth & clear current interaction state
    this.pendingShowcaseModelRefresh = false;
    if (this.hardscapeModule.whenReady) {
      await this.hardscapeModule.whenReady();
    }
    this.setTimeAcceleration(0);
    this.viewport.clearSelection();
    this.viewport.setActiveCatalogItem(null);
    this.uiModule?.setActiveCatalogItem?.(null);

    // 2. Clear existing entities before resizing tank so nothing gets auto-clamped unexpectedly
    this.faunaModule.clearAllFauna();
    this.plantModule.clearAllPlants();
    this.hardscapeModule.clearAllHardscape();
    this.customModelCache.clear();

    // 3. Restore Tank Preset & Backdrop (including custom base64 backdrop image!)
    const targetSpec = TANK_PRESETS[data.tank.presetId];
    this.currentSpec = targetSpec;
    this.studioEnv.updateForTank(targetSpec);
    this.tankModule.setTankPreset(data.tank.presetId);
    this.envModule.onTankChange(targetSpec);
    this.hardscapeModule.onTankChange(targetSpec);
    this.plantModule.onTankChange(targetSpec);
    this.faunaModule.onTankChange(targetSpec);
    this.cameraController.updateBoundsForTank(targetSpec);

    if (data.tank.backdropMode === 'custom' && data.tank.customBackdropDataUrl) {
      this.customBackdropDataUrl = data.tank.customBackdropDataUrl;
      await this.tankModule.setBackdrop('custom', data.tank.customBackdropDataUrl);
    } else {
      this.customBackdropDataUrl = null;
      await this.tankModule.setBackdrop(
        data.tank.backdropMode === 'custom' ? 'transparent' : data.tank.backdropMode
      );
    }

    // 4. Restore Substrate Material & Exact Sculpted Heightfield
    this.hardscapeModule.setSubstrateType(data.substrate.type);
    if (
      data.substrate.heightSnapshot.length > 0 &&
      this.hardscapeModule.importHeightSnapshot
    ) {
      this.hardscapeModule.importHeightSnapshot(
        new Float32Array(data.substrate.heightSnapshot)
      );
    }

    // 5. Restore Hardscape (parents first, then glued children, remapping custom GLTF UIDs)
    const uidRemap = new Map<string, string>();
    const parents = data.hardscape.filter((h) => !h.glueAnchor);
    const children = data.hardscape.filter((h) => Boolean(h.glueAnchor));

    const restoreOneHardscape = async (item: AquascapeSaveData['hardscape'][number]) => {
      const pos = tupleToVec3(item.position);
      const rot = new THREE.Euler(item.rotation[0], item.rotation[1], item.rotation[2]);
      const scl = tupleToVec3(item.scale);
      const glueAnchor = deserializeGlueAnchor(item.glueAnchor, uidRemap);

      if (item.isCustomModel && item.customModelPayload) {
        const reconstructedFile = base64PayloadToFile(item.customModelPayload);
        const placed = await this.hardscapeModule!.importCustomGLTF(reconstructedFile, pos);
        if (placed) {
          uidRemap.set(item.uid, placed.uid);
          this.customModelCache.set(placed.uid, item.customModelPayload);
          if (this.hardscapeModule!.updateHardscapeTransform) {
            this.hardscapeModule!.updateHardscapeTransform(placed.uid, {
              position: pos,
              rotation: rot,
              scale: scl,
              glueAnchor,
            });
          } else {
            placed.mesh.position.copy(pos);
            placed.mesh.rotation.copy(rot);
            placed.mesh.scale.copy(scl);
          }
        }
        return;
      }

      const placed = this.hardscapeModule!.addHardscape(item.assetId, pos, {
        rotation: rot,
        scale: scl,
        glueAnchor,
        skipDropPhysics: true,
        uid: item.uid,
      });
      if (placed) {
        uidRemap.set(item.uid, placed.uid);
      }
    };

    for (const p of parents) {
      await restoreOneHardscape(p);
    }
    for (const c of children) {
      await restoreOneHardscape(c);
    }

    // 6. Restore Water State, Atmosphere, Main WRGB Light & Multi-Spotlights
    this.envModule.setWaterFilled(data.water.filled, true);
    this.envModule.setAtmosphere?.({
      flowStrength: data.water.flowStrength,
      causticsIntensity: data.water.causticsIntensity,
      tyndallIntensity: data.water.tyndallIntensity,
    });
    this.envModule.updateMainLight(data.lighting.mainLight);

    for (const existing of [...this.envModule.getSpotlights()]) {
      this.envModule.removeSpotlight(existing.id);
    }
    for (const sp of data.lighting.spotlights) {
      this.envModule.addSpotlight(sp);
    }

    // 7. Restore All Planted & Glued Flora + Maturity / Reddening / Growth Days
    for (const p of data.plants.items) {
      const pos = tupleToVec3(p.position);
      const normal = p.normal ? tupleToVec3(p.normal) : undefined;
      const glueAnchor = deserializeGlueAnchor(p.glueAnchor, uidRemap);
      const restored = this.plantModule.addPlant(p.speciesId, pos, {
        uid: p.uid,
        rotationY: p.rotationY,
        scale: p.scale,
        maturity: p.maturity,
        trimHeightFactor: p.trimHeightFactor,
        normal,
        glueAnchor,
      });
      if (restored) {
        if (typeof p.colorFactor === 'number') {
          restored.colorFactor = p.colorFactor;
        }
        if (typeof p.trimHeightFactor === 'number') {
          restored.trimHeightFactor = p.trimHeightFactor;
        }
        if (typeof p.isRunnerChild === 'boolean') {
          restored.isRunnerChild = p.isRunnerChild;
        }
      }
    }
    this.plantModule.onSubstrateChanged?.();
    this.growthDays = data.plants.growthDays ?? 0;

    // 8. Restore All 69-Species Fauna at Saved Positions
    for (const f of data.fauna) {
      this.faunaModule.spawnFauna(f.speciesId, 1, tupleToVec3(f.position));
    }

    // 9. Restore App Mode & Camera Pose
    this.setAppMode(data.view.appMode, false);
    this.camera.position.set(
      data.view.cameraPosition[0],
      data.view.cameraPosition[1],
      data.view.cameraPosition[2]
    );
    this.cameraController.controls.target.set(
      data.view.cameraTarget[0],
      data.view.cameraTarget[1],
      data.view.cameraTarget[2]
    );
    this.cameraController.controls.update();

    // 10. Clear Undo Stack & Sync Every UI Control
    this.undoManager.clear();
    const uiExt = this.uiModule as (IUIModule & {
      syncBackdrop?: (mode: BackdropMode, previewUrl?: string) => void;
      syncSubstrate?: (typeId: SubstrateTypeId) => void;
      syncAtmosphere?: (opts: {
        causticsIntensity?: number;
        tyndallIntensity?: number;
        flowStrength?: number;
      }) => void;
    }) | null;

    uiExt?.setTankPreset?.(data.tank.presetId);
    uiExt?.syncBackdrop?.(
      this.tankModule.getBackdropMode(),
      this.customBackdropDataUrl ?? undefined
    );
    uiExt?.syncSubstrate?.(data.substrate.type);
    uiExt?.setWaterFilled?.(data.water.filled, data.water.filled ? 1 : 0);
    uiExt?.setTimeAcceleration?.(0);
    uiExt?.syncGrowthDays?.(this.growthDays);
    uiExt?.syncMainLight?.(this.envModule.getMainLightConfig());
    uiExt?.syncSpotlights?.(this.envModule.getSpotlights());
    uiExt?.syncAtmosphere?.({
      flowStrength: data.water.flowStrength,
      causticsIntensity: data.water.causticsIntensity,
      tyndallIntensity: data.water.tyndallIntensity,
    });
    this.syncUIFauna();
    this.pushRuntimeStats();
  }

  public async importAquascapeFromFile(file: File): Promise<boolean> {
    const lang = this.getLanguage();
    const en = lang === 'en';
    try {
      const text = await file.text();
      const validated = parseAndValidateAquascapeJson(text, lang);
      await this.applyAquascapeSaveData(validated);
      const stats = this.getRuntimeStats();
      this.uiModule?.showToast?.(
        en
          ? `Imported aquascape (${validated.tank.presetId}cm Tank · Hardscape ${stats.hardscapeCount} · Plants ${stats.plantCount} · Fauna ${stats.faunaCount})`
          : `已成功导入生态鱼缸存档（${TANK_PRESETS[validated.tank.presetId].label} · 硬景 ${stats.hardscapeCount} · 水草 ${stats.plantCount} · 生物 ${stats.faunaCount}）`,
        'success'
      );
      return true;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : en
            ? 'Unknown save file parse error'
            : '未知存档解析错误';
      this.uiModule?.showToast?.(
        en ? `Import failed: ${msg}` : `导入存档失败：${msg}`,
        'warn'
      );
      return false;
    }
  }

  /* ==========================================================================
   * Runtime Loop & Stats Synchronization
   * ======================================================================== */

  public getRuntimeStats(): AppRuntimeStats {
    const water = this.getWaterState();
    const sel = this.viewport.getSelection();
    return {
      fps: this.currentFps,
      hardscapeCount: this.hardscapeModule
        ? this.hardscapeModule.getPlacedHardscape().length
        : 0,
      plantCount: this.plantModule ? this.plantModule.getPlacedPlants().length : 0,
      faunaCount: this.faunaModule ? this.faunaModule.getSpawnedFauna().length : 0,
      waterPercent: Math.round((water.levelRatio ?? water.fillProgress ?? 0) * 100),
      waterFilled: water.filled,
      timeSpeed: this.plantModule ? this.plantModule.getTimeAcceleration() : 0,
      growthDays: this.growthDays,
      canUndo: this.undoManager.canUndo(),
      canRedo: this.undoManager.canRedo(),
      selectedUid: sel ? sel.uid : null,
      selectedKind: sel ? sel.kind : null,
      selectedLabel: sel ? sel.label : null,
    };
  }

  private static computeMaxDpr(width: number, height: number): number {
    const raw = window.devicePixelRatio || 1;
    const isMobileOrCoarse =
      width <= 768 ||
      height <= 500 ||
      Boolean(window.matchMedia?.('(pointer: coarse)').matches);
    if (isMobileOrCoarse) {
      return Math.min(raw, 1.5);
    }
    const cap = width * height > 1_100_000 ? 1.35 : 1.5;
    return Math.min(raw, cap);
  }

  public markShadowDirty(): void {
    this.shadowDirty = true;
    this.shadowActiveUntil = this.elapsedSeconds + 1.4;
  }

  public pushRuntimeStats(): void {
    this.uiModule?.syncStats?.(this.getRuntimeStats());
  }

  private handleOrientationChange = (): void => {
    this.handleWindowResize();
    window.setTimeout(this.handleWindowResize, 120);
  };

  private handleWindowResize = (): void => {
    const w = Math.max(
      1,
      this.container.clientWidth || Math.round(window.visualViewport?.width || 0) || window.innerWidth
    );
    const h = Math.max(
      1,
      this.container.clientHeight || Math.round(window.visualViewport?.height || 0) || window.innerHeight
    );
    this.maxDeviceDpr = AquariumApp.computeMaxDpr(w, h);
    this.currentDpr = Math.min(this.currentDpr, this.maxDeviceDpr);
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(w, h);
    if (this.uiModule) {
      const rightPx = this.uiModule.getOccupiedRightPx ? this.uiModule.getOccupiedRightPx() : 0;
      const bottomPx = this.uiModule.getOccupiedBottomPx ? this.uiModule.getOccupiedBottomPx() : 0;
      this.cameraController.setViewportInsets(rightPx, bottomPx, true);
    }
    this.viewport.updateGizmoSizeForViewport();
    this.cameraController.onViewportResize(w, h);
    this.markShadowDirty();
  };

  private handleWindowDragOver = (event: DragEvent): void => {
    if (event.dataTransfer?.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  };

  private handleWindowDrop = (event: DragEvent): void => {
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.json')) {
      event.preventDefault();
      void this.importAquascapeFromFile(file);
    } else if (lowerName.endsWith('.glb') || lowerName.endsWith('.gltf')) {
      event.preventDefault();
      void this.importCustomModel(file);
    }
  };

  private handleVisibilityChange = (): void => {
    if (!document.hidden) {
      this.lastFrameTime = performance.now();
    }
  };

  public start(): void {
    if (this.rafId !== 0) return;
    this.lastFrameTime = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const rawDt = Math.max(0, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;
      // Strictly clamp dt <= 0.05s (and decouple from plant timeSpeed) so tab-switches or 20x plant growth NEVER teleport fauna
      const dt = Math.min(rawDt, 0.05);
      this.elapsedSeconds += dt;

      // FPS meter smoothing & 2s rolling Adaptive DPR controller
      this.fpsFrameCount++;
      this.fpsAccumTime += rawDt;
      if (this.fpsAccumTime >= 0.5) {
        this.currentFps = Math.min(
          144,
          Math.max(1, Math.round(this.fpsFrameCount / this.fpsAccumTime))
        );
        this.fpsFrameCount = 0;
        this.fpsAccumTime = 0;
      }

      if (rawDt < 0.25) {
        this.dprSampleFrames++;
        this.dprSampleTime += rawDt;
        if (this.dprSampleTime >= 0.85) {
          const avgFps = this.dprSampleFrames / this.dprSampleTime;
          this.dprSampleFrames = 0;
          this.dprSampleTime = 0;

          let nextDpr = this.currentDpr;
          if (avgFps < 44 && this.currentDpr > 1.0) {
            this.dprHighStreak = 0;
            nextDpr = 1.0;
          } else if (avgFps < 54 && this.currentDpr > 1.0) {
            this.dprHighStreak = 0;
            nextDpr =
              this.currentDpr > 1.28
                ? Math.min(this.maxDeviceDpr, 1.22)
                : this.currentDpr > 1.13
                  ? Math.min(this.maxDeviceDpr, 1.1)
                  : 1.0;
          } else if (avgFps >= 58.8 && this.currentDpr < this.maxDeviceDpr) {
            this.dprHighStreak++;
            if (this.dprHighStreak >= 2) {
              this.dprHighStreak = 0;
              nextDpr =
                this.currentDpr < 1.18
                  ? Math.min(this.maxDeviceDpr, 1.2)
                  : this.maxDeviceDpr;
            }
          } else {
            this.dprHighStreak = 0;
          }
          if (Math.abs(nextDpr - this.currentDpr) > 0.02) {
            this.currentDpr = nextDpr;
            this.renderer.setPixelRatio(this.currentDpr);
            this.markShadowDirty();
          }
        }
      }

      const activeSpeed = this.plantModule ? this.plantModule.getTimeAcceleration() : 0;
      const plantCount = this.plantModule ? this.plantModule.getPlacedPlants().length : 0;
      if (activeSpeed > 0 && plantCount > 0) {
        this.growthDays += dt * activeSpeed * 0.08;
      }

      this.cameraController.update(dt);
      this.tankModule?.update(dt, this.elapsedSeconds);
      this.envModule?.update(dt, this.elapsedSeconds);
      this.hardscapeModule?.update(dt, this.elapsedSeconds);
      this.plantModule?.update(dt, this.elapsedSeconds);
      this.faunaModule?.update(dt, this.elapsedSeconds);
      this.viewport.update(dt, this.elapsedSeconds);

      this.statsSyncAccum += rawDt;
      if (this.statsSyncAccum >= 0.5) {
        this.statsSyncAccum = 0;
        this.pushRuntimeStats();
      }

      // Smart shadow-map refresh throttling: 60 Hz during active drag/sculpt/trim/fill/growth
      // or immediate scene mutation, and ~20 Hz (every 3rd frame) during calm viewing/orbiting
      this.shadowFrameTick++;
      const waterLevel = this.envModule ? this.envModule.getWaterState().levelRatio ?? 0 : 0;
      const isWaterTransitioning = waterLevel > 0.002 && waterLevel < 0.998;
      const isGrowing = activeSpeed > 0 && plantCount > 0;
      if (
        this.shadowDirty ||
        this.elapsedSeconds < this.shadowActiveUntil ||
        this.viewport.isActivelyEditing() ||
        isWaterTransitioning ||
        isGrowing ||
        this.shadowFrameTick % 3 === 0
      ) {
        this.renderer.shadowMap.needsUpdate = true;
        this.shadowDirty = false;
      }

      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stop(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleWindowResize);
    window.removeEventListener('orientationchange', this.handleOrientationChange);
    window.visualViewport?.removeEventListener('resize', this.handleWindowResize);
    window.removeEventListener('dragover', this.handleWindowDragOver);
    window.removeEventListener('drop', this.handleWindowDrop);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.viewport.dispose();
    this.cameraController.dispose();
    this.tankModule?.dispose?.();
    this.envModule?.dispose?.();
    this.hardscapeModule?.dispose?.();
    this.plantModule?.dispose?.();
    this.faunaModule?.dispose?.();
    this.uiModule?.dispose?.();
    this.studioEnv.dispose();
    this.renderer.dispose();
  }
}
