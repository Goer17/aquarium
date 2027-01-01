import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type {
  AppMode,
  CatalogItem,
  GlueAnchor,
  HardscapeAssetDef,
  IEnvironmentModule,
  IFaunaModule,
  IHardscapeModule,
  IPlantModule,
  IUIModule,
  LanguageId,
  PlacedHardscape,
  PlacedPlant,
  PlantSpeciesDef,
  RaycastHitInfo,
  ScissorsBrushConfig,
  ShovelBrushConfig,
  TankSpec,
  ToolMode,
  UndoCommand,
} from '../types/aquarium';
import type { CameraController } from './CameraController';
import type { UndoManager } from './UndoManager';

export interface SelectionState {
  kind: 'hardscape' | 'plant';
  uid: string;
  label: string;
}

interface GluePulseFx {
  mesh: THREE.Mesh;
  age: number;
  duration: number;
}

interface LeafClippingFx {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  age: number;
  duration: number;
}

export interface ViewportControllerDeps {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  domElement: HTMLElement;
  cameraController: CameraController;
  undoManager: UndoManager;
  getTankSpec: () => TankSpec;
  getLanguage: () => LanguageId;
  resolveCatalogLabel: (
    kind: 'hardscape' | 'plant',
    assetOrSpeciesId: string,
    fallback: string
  ) => string;
  getHardscape: () => IHardscapeModule | null;
  getPlants: () => IPlantModule | null;
  getFauna: () => IFaunaModule | null;
  getEnvironment: () => IEnvironmentModule | null;
  getUI: () => IUIModule | null;
  onStateChanged: () => void;
}

export class ViewportController {
  private readonly deps: ViewportControllerDeps;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();

  private appMode: AppMode = 'view';
  private toolMode: ToolMode = 'none';
  private activeCatalogItem: CatalogItem | null = null;
  private plantBrushMulti = false;
  private plantBrushCount = 4;
  private plantBrushRadius = 0.38;
  private shovelConfig: ShovelBrushConfig = {
    action: 'raise',
    radius: 0.75,
    strength: 0.55,
  };
  private scissorsConfig: ScissorsBrushConfig = {
    mode: 'target',
    targetRatio: 0.55,
    radius: 0.72,
  };

  private selection: SelectionState | null = null;
  private readonly selectionProxy = new THREE.Object3D();
  private readonly transformControls: TransformControls;

  // Visual helpers in 3D
  private readonly overlayGroup = new THREE.Group();
  private readonly shovelRing: THREE.LineLoop;
  private readonly shovelDisc: THREE.Mesh;
  private readonly shovelRingSegments = 48;
  private readonly scissorsRing: THREE.LineLoop;
  private readonly scissorsDisc: THREE.Mesh;
  private readonly leafClippingGeo: THREE.BufferGeometry;
  private readonly placementCursor: THREE.Group;
  private readonly placementRingMat: THREE.MeshBasicMaterial;
  private readonly selectionHalo: THREE.Mesh;
  private readonly gluePulses: GluePulseFx[] = [];
  private readonly leafClippings: LeafClippingFx[] = [];

  // Pointer & drag state
  private isPointerDown = false;
  private pointerDownPos = new THREE.Vector2();
  private pointerDownTimeMs = 0;
  private lastPointerType = 'mouse';
  private readonly activeTouchPointerIds = new Set<number>();
  private multiTouchActive = false;
  private pendingTouchTapAction: 'ripple' | 'place_hardscape' | 'place_fauna' | null = null;
  private isRightDown = false;
  private rightDownPos = new THREE.Vector2();
  private isShovelStroking = false;
  private shovelBeforeSnapshot: Float32Array | null = null;
  private lastShovelPoint: THREE.Vector3 | null = null;

  private isScissorsStroking = false;
  private scissorsStrokeRecords = new Map<string, { prevRatio: number; nextRatio: number }>();
  private scissorsTouchedForegroundOnly = false;

  private isDirectDragging = false;
  private directDragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private directDragOffset = new THREE.Vector3();

  // Transform snapshot for Undo
  private gizmoStartPos = new THREE.Vector3();
  private gizmoStartRot = new THREE.Euler();
  private gizmoStartScale = new THREE.Vector3(1, 1, 1);

  // Plant stroke coalescing
  private isPlantPainting = false;
  private lastPlantedPos = new THREE.Vector3(999, 999, 999);
  private strokePlantedItems: Array<{
    uid: string;
    speciesId: string;
    position: THREE.Vector3;
    rotationY: number;
    scale: number;
    maturity: number;
    glueAnchor?: GlueAnchor;
    normal?: THREE.Vector3;
  }> = [];

  constructor(deps: ViewportControllerDeps) {
    this.deps = deps;

    this.overlayGroup.name = 'ViewportInteractionOverlays';
    this.deps.scene.add(this.overlayGroup);

    this.selectionProxy.name = 'SelectionTransformProxy';
    this.deps.scene.add(this.selectionProxy);

    // TransformControls (Three r170 attaches via getHelper())
    this.transformControls = new TransformControls(this.deps.camera, this.deps.domElement);
    this.updateGizmoSizeForViewport();
    const tcHelper = this.transformControls.getHelper();
    tcHelper.renderOrder = 999;
    this.deps.scene.add(tcHelper);

    this.setupTransformControlsEvents();

    // 1. Shovel terrain-conforming ring + soft fill disc
    const ringPositions = new Float32Array(this.shovelRingSegments * 3);
    const ringGeo = new THREE.BufferGeometry();
    ringGeo.setAttribute('position', new THREE.BufferAttribute(ringPositions, 3));
    const ringMat = new THREE.LineBasicMaterial({
      color: 0x2ee59d,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    this.shovelRing = new THREE.LineLoop(ringGeo, ringMat);
    this.shovelRing.visible = false;
    this.shovelRing.renderOrder = 950;
    this.overlayGroup.add(this.shovelRing);

    const discGeo = new THREE.RingGeometry(0.05, 1.0, 40);
    discGeo.rotateX(-Math.PI / 2);
    const discMat = new THREE.MeshBasicMaterial({
      color: 0x2ee59d,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shovelDisc = new THREE.Mesh(discGeo, discMat);
    this.shovelDisc.visible = false;
    this.shovelDisc.renderOrder = 949;
    this.overlayGroup.add(this.shovelDisc);

    // 1b. Aquascape Scissors canopy pruning halo + leaf clipping geometry
    const scPositions = new Float32Array(this.shovelRingSegments * 3);
    const scRingGeo = new THREE.BufferGeometry();
    scRingGeo.setAttribute('position', new THREE.BufferAttribute(scPositions, 3));
    const scRingMat = new THREE.LineBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
    });
    this.scissorsRing = new THREE.LineLoop(scRingGeo, scRingMat);
    this.scissorsRing.visible = false;
    this.scissorsRing.renderOrder = 955;
    this.overlayGroup.add(this.scissorsRing);

    const scDiscGeo = new THREE.RingGeometry(0.06, 1.0, 40);
    scDiscGeo.rotateX(-Math.PI / 2);
    const scDiscMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.13,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.scissorsDisc = new THREE.Mesh(scDiscGeo, scDiscMat);
    this.scissorsDisc.visible = false;
    this.scissorsDisc.renderOrder = 954;
    this.overlayGroup.add(this.scissorsDisc);

    const clipGeo = new THREE.PlaneGeometry(0.055, 0.024);
    this.leafClippingGeo = clipGeo;

    // 2. Placement & Glue surface normal cursor
    this.placementCursor = new THREE.Group();
    this.placementCursor.visible = false;
    const cursorRingGeo = new THREE.RingGeometry(0.11, 0.16, 32);
    cursorRingGeo.rotateX(-Math.PI / 2);
    this.placementRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const cursorRing = new THREE.Mesh(cursorRingGeo, this.placementRingMat);
    cursorRing.renderOrder = 960;
    this.placementCursor.add(cursorRing);

    const stemGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.24, 8);
    stemGeo.translate(0, 0.12, 0);
    const stemMesh = new THREE.Mesh(stemGeo, this.placementRingMat);
    stemMesh.renderOrder = 960;
    this.placementCursor.add(stemMesh);
    this.overlayGroup.add(this.placementCursor);

    // 3. Selection ground halo
    const haloGeo = new THREE.RingGeometry(0.32, 0.38, 48);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.selectionHalo = new THREE.Mesh(haloGeo, haloMat);
    this.selectionHalo.visible = false;
    this.selectionHalo.renderOrder = 940;
    this.overlayGroup.add(this.selectionHalo);

    this.bindDOMEvents();
  }

  private setupTransformControlsEvents(): void {
    this.transformControls.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean(event.value);
      this.deps.cameraController.setOrbitEnabled(!dragging);
      if (!this.selection) return;

      const hardscape = this.deps.getHardscape();
      if (this.selection.kind === 'hardscape') {
        hardscape?.setDragging?.(this.selection.uid, dragging);
      }

      if (dragging) {
        this.gizmoStartPos.copy(this.selectionProxy.position);
        this.gizmoStartRot.copy(this.selectionProxy.rotation);
        this.gizmoStartScale.copy(this.selectionProxy.scale);
      } else {
        this.commitGizmoTransformUndo();
      }
    });

    this.transformControls.addEventListener('objectChange', () => {
      if (!this.selection) return;
      this.clampProxyToTank();
      this.applyProxyToSelectedEntity();
      this.syncSelectionHalo();
    });
  }

  private clampProxyToTank(): void {
    const spec = this.deps.getTankSpec();
    const pad = 0.08;
    const halfW = Math.max(0.2, spec.width / 2 - pad);
    const halfD = Math.max(0.2, spec.depth / 2 - pad);

    this.selectionProxy.position.x = THREE.MathUtils.clamp(
      this.selectionProxy.position.x,
      -halfW,
      halfW
    );
    this.selectionProxy.position.z = THREE.MathUtils.clamp(
      this.selectionProxy.position.z,
      -halfD,
      halfD
    );
    this.selectionProxy.position.y = THREE.MathUtils.clamp(
      this.selectionProxy.position.y,
      0.03,
      spec.height * 1.15
    );

    this.selectionProxy.scale.x = THREE.MathUtils.clamp(this.selectionProxy.scale.x, 0.2, 3.6);
    this.selectionProxy.scale.y = THREE.MathUtils.clamp(this.selectionProxy.scale.y, 0.2, 3.6);
    this.selectionProxy.scale.z = THREE.MathUtils.clamp(this.selectionProxy.scale.z, 0.2, 3.6);
  }

  private applyProxyToSelectedEntity(): void {
    if (!this.selection) return;
    if (this.selection.kind === 'hardscape') {
      const hardscape = this.deps.getHardscape();
      if (!hardscape) return;
      if (hardscape.updateHardscapeTransform) {
        hardscape.updateHardscapeTransform(this.selection.uid, {
          position: this.selectionProxy.position.clone(),
          rotation: this.selectionProxy.rotation.clone(),
          scale: this.selectionProxy.scale.clone(),
        });
      } else {
        const item = this.findHardscapeByUid(this.selection.uid);
        if (item) {
          item.mesh.position.copy(this.selectionProxy.position);
          item.mesh.rotation.copy(this.selectionProxy.rotation);
          item.mesh.scale.copy(this.selectionProxy.scale);
          item.position.copy(this.selectionProxy.position);
          item.rotation.copy(this.selectionProxy.rotation);
          item.scale.copy(this.selectionProxy.scale);
        }
      }
    } else if (this.selection.kind === 'plant') {
      const plants = this.deps.getPlants();
      if (!plants) return;
      const uniformScale =
        (this.selectionProxy.scale.x +
          this.selectionProxy.scale.y +
          this.selectionProxy.scale.z) /
        3;
      plants.updatePlantTransform?.(this.selection.uid, {
        position: this.selectionProxy.position.clone(),
        rotationY: this.selectionProxy.rotation.y,
        scale: uniformScale,
      });
    }
  }

  private commitGizmoTransformUndo(): void {
    if (!this.selection) return;
    const endPos = this.selectionProxy.position.clone();
    const endRot = this.selectionProxy.rotation.clone();
    const endScale = this.selectionProxy.scale.clone();

    const moved =
      endPos.distanceToSquared(this.gizmoStartPos) > 1e-6 ||
      Math.abs(endRot.x - this.gizmoStartRot.x) > 1e-5 ||
      Math.abs(endRot.y - this.gizmoStartRot.y) > 1e-5 ||
      Math.abs(endRot.z - this.gizmoStartRot.z) > 1e-5 ||
      endScale.distanceToSquared(this.gizmoStartScale) > 1e-6;

    if (!moved) return;

    const startPos = this.gizmoStartPos.clone();
    const startRot = this.gizmoStartRot.clone();
    const startScale = this.gizmoStartScale.clone();
    const sel = { ...this.selection };

    const applyTransform = (pos: THREE.Vector3, rot: THREE.Euler, scl: THREE.Vector3) => {
      if (sel.kind === 'hardscape') {
        const hardscape = this.deps.getHardscape();
        if (hardscape?.updateHardscapeTransform) {
          hardscape.updateHardscapeTransform(sel.uid, {
            position: pos.clone(),
            rotation: rot.clone(),
            scale: scl.clone(),
          });
        } else {
          const item = this.findHardscapeByUid(sel.uid);
          if (item) {
            item.mesh.position.copy(pos);
            item.mesh.rotation.copy(rot);
            item.mesh.scale.copy(scl);
          }
        }
      } else {
        const plants = this.deps.getPlants();
        plants?.updatePlantTransform?.(sel.uid, {
          position: pos.clone(),
          rotationY: rot.y,
          scale: (scl.x + scl.y + scl.z) / 3,
        });
      }
      if (this.selection && this.selection.uid === sel.uid) {
        this.selectionProxy.position.copy(pos);
        this.selectionProxy.rotation.copy(rot);
        this.selectionProxy.scale.copy(scl);
        this.syncSelectionHalo();
      }
    };

    this.deps.undoManager.push({
      label: `调整 ${sel.label}`,
      undo: () => applyTransform(startPos, startRot, startScale),
      redo: () => applyTransform(endPos, endRot, endScale),
    });
    this.deps.onStateChanged();
  }

  /* ==========================================================================
   * Public State Controls
   * ======================================================================== */

  public setAppMode(mode: AppMode): void {
    this.appMode = mode;
    if (mode === 'view') {
      this.toolMode = 'none';
      this.activeCatalogItem = null;
      this.selection = null;
      this.selectionHalo.visible = false;
      this.shovelRing.visible = false;
      this.shovelDisc.visible = false;
      this.scissorsRing.visible = false;
      this.scissorsDisc.visible = false;
      this.placementCursor.visible = false;
      this.deps.getHardscape()?.setGluePreview?.(null);
    }
    this.refreshTransformGizmo();
    this.deps.onStateChanged();
  }

  public getAppMode(): AppMode {
    return this.appMode;
  }

  public setToolMode(tool: ToolMode): void {
    if (tool === 'delete') {
      if (this.selection) {
        this.deleteSelected();
        return;
      }
    }
    this.toolMode = tool;
    if (tool === 'none') {
      this.activeCatalogItem = null;
      this.selection = null;
      this.selectionHalo.visible = false;
      this.placementCursor.visible = false;
      this.shovelRing.visible = false;
      this.shovelDisc.visible = false;
      this.scissorsRing.visible = false;
      this.scissorsDisc.visible = false;
      this.deps.getHardscape()?.setGluePreview?.(null);
      this.deps.getUI()?.setActiveCatalogItem?.(null);
      this.refreshTransformGizmo();
      this.deps.onStateChanged();
      return;
    }

    if (this.appMode === 'view') {
      this.appMode = 'scape';
      this.deps.getUI()?.setAppMode?.('scape');
    }
    if (tool === 'shovel' || tool === 'scissors') {
      this.activeCatalogItem = null;
      this.deps.getUI()?.setActiveCatalogItem?.(null);
    }
    if (tool !== 'glue') {
      this.deps.getHardscape()?.setGluePreview?.(null);
    }
    if (tool !== 'shovel') {
      this.shovelRing.visible = false;
      this.shovelDisc.visible = false;
    }
    if (tool !== 'scissors') {
      this.scissorsRing.visible = false;
      this.scissorsDisc.visible = false;
    }
    this.refreshTransformGizmo();
    this.deps.onStateChanged();
  }

  /**
   * Universal right-click / Escape cancel: aborts any active placement, selection,
   * transform gizmo, shovel/scissors/glue tool, and returns cleanly to default
   * 'view' + 'none' state without hiding the bottom dock or right drawer.
   */
  public cancelAllOperations(showToastIfActive = true): boolean {
    const hadActive =
      this.activeCatalogItem !== null ||
      this.selection !== null ||
      this.toolMode !== 'none' ||
      this.appMode !== 'view' ||
      this.isShovelStroking ||
      this.isScissorsStroking ||
      this.isPlantPainting ||
      this.isDirectDragging;

    if (this.isShovelStroking) {
      this.isShovelStroking = false;
      this.lastShovelPoint = null;
      this.shovelBeforeSnapshot = null;
    }
    if (this.isScissorsStroking) {
      this.isScissorsStroking = false;
      this.scissorsStrokeRecords.clear();
      this.scissorsTouchedForegroundOnly = false;
    }
    if (this.isPlantPainting) {
      this.isPlantPainting = false;
      this.commitPlantStrokeUndo();
    }
    if (this.isDirectDragging && this.selection?.kind === 'hardscape') {
      this.isDirectDragging = false;
      this.deps.getHardscape()?.setDragging?.(this.selection.uid, false);
    }
    this.isPointerDown = false;
    this.deps.cameraController.setOrbitEnabled(true);

    this.activeCatalogItem = null;
    this.selection = null;
    this.toolMode = 'none';
    this.appMode = 'view';

    this.selectionHalo.visible = false;
    this.shovelRing.visible = false;
    this.shovelDisc.visible = false;
    this.scissorsRing.visible = false;
    this.scissorsDisc.visible = false;
    this.placementCursor.visible = false;
    this.deps.getHardscape()?.setGluePreview?.(null);
    this.refreshTransformGizmo();

    const ui = this.deps.getUI();
    ui?.setActiveCatalogItem?.(null);
    ui?.setToolMode?.('none');
    ui?.setAppMode?.('view');

    if (hadActive && showToastIfActive) {
      const en = this.deps.getLanguage() === 'en';
      ui?.showToast?.(en ? 'Action cancelled' : '已取消操作', 'info');
    }

    this.deps.onStateChanged();
    return hadActive;
  }

  public getToolMode(): ToolMode {
    return this.toolMode;
  }

  public isActivelyEditing(): boolean {
    return (
      Boolean((this.transformControls as unknown as { dragging?: boolean }).dragging) ||
      this.isDirectDragging ||
      this.isShovelStroking ||
      this.isScissorsStroking ||
      this.isPlantPainting
    );
  }

  public updateGizmoSizeForViewport(): void {
    const isCoarseOrNarrow =
      typeof window !== 'undefined' &&
      (window.innerWidth <= 820 ||
        window.innerHeight <= 520 ||
        Boolean(window.matchMedia?.('(pointer: coarse)').matches));
    this.transformControls.setSize(isCoarseOrNarrow ? 1.15 : 0.82);
  }

  public setActiveCatalogItem(item: CatalogItem | null): void {
    this.activeCatalogItem = item;
    if (item) {
      if (this.appMode === 'view' && item.type !== 'fauna') {
        this.appMode = 'scape';
        this.deps.getUI()?.setAppMode?.('scape');
      }
      if (
        this.toolMode === 'shovel' ||
        this.toolMode === 'scissors' ||
        this.toolMode === 'delete'
      ) {
        this.toolMode = item.canGlue ? 'glue' : 'select';
        this.deps.getUI()?.setToolMode?.(this.toolMode);
      }
    } else {
      this.placementCursor.visible = false;
      this.deps.getHardscape()?.setGluePreview?.(null);
    }
    this.refreshTransformGizmo();
    this.deps.onStateChanged();
  }

  public getActiveCatalogItem(): CatalogItem | null {
    return this.activeCatalogItem;
  }

  public setPlantBrushMulti(multi: boolean): void {
    this.plantBrushMulti = multi;
  }

  public setPlantBrushConfig(cfg: {
    multiClump: boolean;
    clumpCount?: number;
    spreadRadius?: number;
  }): void {
    this.plantBrushMulti = cfg.multiClump;
    if (typeof cfg.clumpCount === 'number' && cfg.clumpCount >= 1) {
      this.plantBrushCount = Math.round(cfg.clumpCount);
    }
    if (typeof cfg.spreadRadius === 'number' && cfg.spreadRadius > 0) {
      this.plantBrushRadius = cfg.spreadRadius;
    }
  }

  public setShovelConfig(patch: Partial<ShovelBrushConfig>): void {
    this.shovelConfig = { ...this.shovelConfig, ...patch };
    const colorHex =
      this.shovelConfig.action === 'raise'
        ? 0x2ee59d
        : this.shovelConfig.action === 'lower'
          ? 0xffb347
          : 0x38bdf8;
    (this.shovelRing.material as THREE.LineBasicMaterial).color.setHex(colorHex);
    (this.shovelDisc.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
  }

  public getShovelConfig(): ShovelBrushConfig {
    return { ...this.shovelConfig };
  }

  public setScissorsConfig(patch: Partial<ScissorsBrushConfig>): void {
    this.scissorsConfig = { ...this.scissorsConfig, ...patch };
  }

  public getScissorsConfig(): ScissorsBrushConfig {
    return { ...this.scissorsConfig };
  }

  public getSelection(): SelectionState | null {
    return this.selection ? { ...this.selection } : null;
  }

  public clearSelection(): void {
    this.selection = null;
    this.selectionHalo.visible = false;
    this.refreshTransformGizmo();
    this.deps.onStateChanged();
  }

  public selectEntity(kind: 'hardscape' | 'plant', uid: string, label: string): void {
    this.selection = { kind, uid, label };
    this.refreshSelectionLabel();
    this.syncProxyFromSelectedEntity();
    this.refreshTransformGizmo();
    this.syncSelectionHalo();
    this.deps.onStateChanged();
  }

  public refreshSelectionLabel(): void {
    if (!this.selection) return;
    const en = this.deps.getLanguage() === 'en';
    if (this.selection.kind === 'hardscape') {
      const hItem = this.findHardscapeByUid(this.selection.uid);
      if (hItem) {
        this.selection.label = hItem.isCustomModel
          ? hItem.name
          : this.deps.resolveCatalogLabel('hardscape', hItem.assetId, hItem.name);
      }
    } else {
      const pItem = this.findPlantByUid(this.selection.uid);
      if (pItem) {
        const pDef = this.findPlantDef(pItem.speciesId);
        this.selection.label = this.deps.resolveCatalogLabel(
          'plant',
          pItem.speciesId,
          pDef?.name ?? (en ? 'Plant' : '水草')
        );
      }
    }
  }

  public deleteSelected(): boolean {
    if (!this.selection) return false;
    const sel = { ...this.selection };

    if (sel.kind === 'hardscape') {
      const hardscape = this.deps.getHardscape();
      const item = this.findHardscapeByUid(sel.uid);
      if (!hardscape || !item) {
        this.clearSelection();
        return false;
      }
      const savedAssetId = item.assetId;
      const savedPos = item.mesh.position.clone();
      const savedRot = item.mesh.rotation.clone();
      const savedScale = item.mesh.scale.clone();
      const savedGlue = item.glueAnchor
        ? {
            parentHardscapeId: item.glueAnchor.parentHardscapeId,
            localPosition: item.glueAnchor.localPosition.clone(),
            localNormal: item.glueAnchor.localNormal.clone(),
          }
        : undefined;
      let currentUid = item.uid;
      const isCustom = Boolean(item.isCustomModel);

      this.clearSelection();
      hardscape.removeHardscape(currentUid);
      this.deps.getPlants()?.onHardscapeRemoved?.(currentUid);

      if (!isCustom) {
        this.deps.undoManager.push({
          label: `删除 ${sel.label}`,
          undo: () => {
            const restored = hardscape.addHardscape(savedAssetId, savedPos.clone(), {
              rotation: savedRot.clone(),
              scale: savedScale.clone(),
              glueAnchor: savedGlue,
              skipDropPhysics: true,
              uid: currentUid,
            });
            if (restored) currentUid = restored.uid;
          },
          redo: () => {
            hardscape.removeHardscape(currentUid);
          },
        });
      }
      this.deps.onStateChanged();
      return true;
    }

    if (sel.kind === 'plant') {
      const plants = this.deps.getPlants();
      const item = this.findPlantByUid(sel.uid);
      if (!plants || !item) {
        this.clearSelection();
        return false;
      }
      const savedSpecies = item.speciesId;
      const savedPos = item.position.clone();
      const savedRotY = item.rotationY;
      const savedScale = item.scale;
      const savedMaturity = item.maturity;
      const savedNormal = item.normal?.clone();
      const savedGlue = item.glueAnchor
        ? {
            parentHardscapeId: item.glueAnchor.parentHardscapeId,
            localPosition: item.glueAnchor.localPosition.clone(),
            localNormal: item.glueAnchor.localNormal.clone(),
          }
        : undefined;
      let currentUid = item.uid;

      this.clearSelection();
      plants.removePlant(currentUid);

      this.deps.undoManager.push({
        label: `移除 ${sel.label}`,
        undo: () => {
          const restored = plants.addPlant(savedSpecies, savedPos.clone(), {
            rotationY: savedRotY,
            scale: savedScale,
            maturity: savedMaturity,
            normal: savedNormal,
            glueAnchor: savedGlue,
            uid: currentUid,
          });
          if (restored) currentUid = restored.uid;
        },
        redo: () => {
          plants.removePlant(currentUid);
        },
      });
      this.deps.onStateChanged();
      return true;
    }

    return false;
  }

  /* ==========================================================================
   * Helpers & Raycasting
   * ======================================================================== */

  private findHardscapeByUid(uid: string): PlacedHardscape | undefined {
    const hardscape = this.deps.getHardscape();
    if (!hardscape) return undefined;
    if (hardscape.getHardscapeById) return hardscape.getHardscapeById(uid);
    return hardscape.getPlacedHardscape().find((h) => h.uid === uid);
  }

  private findPlantByUid(uid: string): PlacedPlant | undefined {
    const plants = this.deps.getPlants();
    if (!plants) return undefined;
    if (plants.getPlantById) return plants.getPlantById(uid);
    return plants.getPlacedPlants().find((p) => p.uid === uid);
  }

  private findPlantDef(speciesId: string): PlantSpeciesDef | undefined {
    return this.deps.getPlants()?.getCatalog().find((s) => s.id === speciesId);
  }

  private findHardscapeDef(assetId: string): HardscapeAssetDef | undefined {
    return this.deps.getHardscape()?.getCatalog().find((a) => a.id === assetId);
  }

  private syncProxyFromSelectedEntity(): void {
    if (!this.selection) return;
    if (this.selection.kind === 'hardscape') {
      const item = this.findHardscapeByUid(this.selection.uid);
      if (!item) {
        this.selection = null;
        return;
      }
      this.selectionProxy.position.copy(item.mesh.position);
      this.selectionProxy.rotation.copy(item.mesh.rotation);
      this.selectionProxy.scale.copy(item.mesh.scale);
    } else {
      const plant = this.findPlantByUid(this.selection.uid);
      if (!plant) {
        this.selection = null;
        return;
      }
      this.selectionProxy.position.copy(plant.position);
      this.selectionProxy.rotation.set(0, plant.rotationY, 0);
      this.selectionProxy.scale.setScalar(plant.scale || 1);
    }
  }

  private syncSelectionHalo(): void {
    if (!this.selection || this.appMode === 'view') {
      this.selectionHalo.visible = false;
      return;
    }
    this.syncProxyFromSelectedEntity();
    if (!this.selection) {
      this.selectionHalo.visible = false;
      return;
    }
    this.selectionHalo.visible = true;
    const hardscape = this.deps.getHardscape();
    const pos = this.selectionProxy.position;
    const groundY = hardscape
      ? hardscape.getSubstrateHeightAt(pos.x, pos.z)
      : 0.2;
    this.selectionHalo.position.set(pos.x, Math.max(groundY + 0.02, pos.y - 0.05), pos.z);
    const radiusScale =
      this.selection.kind === 'hardscape'
        ? Math.max(0.85, (this.selectionProxy.scale.x + this.selectionProxy.scale.z) * 0.65)
        : 0.55;
    this.selectionHalo.scale.setScalar(radiusScale);
  }

  private refreshTransformGizmo(): void {
    const canShowGizmo =
      this.appMode === 'scape' &&
      this.selection !== null &&
      !this.activeCatalogItem &&
      (this.toolMode === 'select' ||
        this.toolMode === 'move' ||
        this.toolMode === 'rotate' ||
        this.toolMode === 'scale');

    if (!canShowGizmo) {
      this.transformControls.detach();
      this.transformControls.enabled = false;
      this.selectionHalo.visible = this.selection !== null && this.appMode === 'scape';
      return;
    }

    this.syncProxyFromSelectedEntity();
    if (!this.selection) {
      this.transformControls.detach();
      this.transformControls.enabled = false;
      return;
    }

    this.transformControls.enabled = true;
    if (this.toolMode === 'rotate') {
      this.transformControls.setMode('rotate');
    } else if (this.toolMode === 'scale') {
      this.transformControls.setMode('scale');
    } else {
      this.transformControls.setMode('translate');
    }
    this.transformControls.attach(this.selectionProxy);
    this.syncSelectionHalo();
  }

  private updatePointerNDC(event: PointerEvent): void {
    const rect = this.deps.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNDC.y = -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  }

  /**
   * Raycasts specifically against interior hardscape meshes and substrate
   * (bypassing outer glass walls and water surface so interior picking is effortless).
   */
  public raycastTankInterior(options?: {
    includeHardscape?: boolean;
    excludeHardscapeUid?: string;
  }): RaycastHitInfo | null {
    this.raycaster.setFromCamera(this.pointerNDC, this.deps.camera);
    const hardscape = this.deps.getHardscape();
    const spec = this.deps.getTankSpec();
    const includeHardscape = options?.includeHardscape ?? true;

    let bestHit: RaycastHitInfo | null = null;
    let bestDist = Infinity;

    // 1. Test placed hardscape meshes
    if (hardscape && includeHardscape) {
      const placed = hardscape.getPlacedHardscape();
      for (const item of placed) {
        if (options?.excludeHardscapeUid && item.uid === options.excludeHardscapeUid) {
          continue;
        }
        const hits = this.raycaster.intersectObject(item.mesh, true);
        if (hits.length > 0 && hits[0].distance < bestDist) {
          const h = hits[0];
          const worldNormal = new THREE.Vector3(0, 1, 0);
          if (h.face) {
            worldNormal
              .copy(h.face.normal)
              .transformDirection(h.object.matrixWorld)
              .normalize();
          }
          bestDist = h.distance;
          bestHit = {
            point: h.point.clone(),
            normal: worldNormal,
            surface: 'hardscape',
            hardscapeUid: item.uid,
            object: item.mesh,
          };
        }
      }
    }

    // 2. Test substrate mesh
    if (hardscape) {
      const subMesh = hardscape.getSubstrateMesh();
      if (subMesh) {
        const subHits = this.raycaster.intersectObject(subMesh, true);
        for (const h of subHits) {
          // Prefer top-facing substrate surface inside tank cavity
          const worldNormal = new THREE.Vector3(0, 1, 0);
          if (h.face) {
            worldNormal
              .copy(h.face.normal)
              .transformDirection(h.object.matrixWorld)
              .normalize();
          }
          if (worldNormal.y > 0.15 && h.distance < bestDist) {
            bestDist = h.distance;
            bestHit = {
              point: h.point.clone(),
              normal: worldNormal,
              surface: 'substrate',
              object: subMesh,
            };
            break;
          }
        }
      }
    }

    // 3. Fallback analytical plane intersection at average substrate height
    if (!bestHit) {
      const fallbackY = hardscape ? hardscape.getSubstrateHeightAt(0, 0) : 0.35;
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -fallbackY);
      const target = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(plane, target)) {
        const halfW = spec.width / 2;
        const halfD = spec.depth / 2;
        if (
          Math.abs(target.x) <= halfW * 1.05 &&
          Math.abs(target.z) <= halfD * 1.05
        ) {
          const clampedX = THREE.MathUtils.clamp(target.x, -halfW + 0.04, halfW - 0.04);
          const clampedZ = THREE.MathUtils.clamp(target.z, -halfD + 0.04, halfD - 0.04);
          const exactY = hardscape
            ? hardscape.getSubstrateHeightAt(clampedX, clampedZ)
            : fallbackY;
          bestHit = {
            point: new THREE.Vector3(clampedX, exactY, clampedZ),
            normal: new THREE.Vector3(0, 1, 0),
            surface: 'floor',
          };
        }
      }
    }

    return bestHit;
  }

  /**
   * Finds closest placed plant clump along the current camera ray (works seamlessly
   * with InstancedMesh plant architectures).
   */
  private pickNearestPlantAlongRay(maxDistToSurface: number): PlacedPlant | null {
    const plants = this.deps.getPlants();
    if (!plants) return null;

    this.raycaster.setFromCamera(this.pointerNDC, this.deps.camera);
    const ray = this.raycaster.ray;
    const allPlants = plants.getPlacedPlants();

    let bestPlant: PlacedPlant | null = null;
    let bestRayDist = Infinity;
    const centerTmp = new THREE.Vector3();

    const touchBoost = this.lastPointerType === 'touch' ? 1.35 : 1.0;
    for (const p of allPlants) {
      const hitRadius = Math.max(0.18, 0.24 * (p.scale || 1)) * touchBoost;
      centerTmp.copy(p.position);
      centerTmp.y += hitRadius * 0.65;
      const distSq = ray.distanceSqToPoint(centerTmp);
      if (distSq <= hitRadius * hitRadius) {
        const alongRay = centerTmp.distanceTo(ray.origin);
        if (alongRay <= maxDistToSurface + 0.45 && alongRay < bestRayDist) {
          bestRayDist = alongRay;
          bestPlant = p;
        }
      }
    }
    return bestPlant;
  }

  private computeGlueAnchor(
    parentHardscapeUid: string,
    worldPoint: THREE.Vector3,
    worldNormal: THREE.Vector3
  ): GlueAnchor | null {
    const parent = this.findHardscapeByUid(parentHardscapeUid);
    if (!parent) return null;
    parent.mesh.updateMatrixWorld(true);
    const localPosition = parent.mesh.worldToLocal(worldPoint.clone());
    const worldQuat = new THREE.Quaternion();
    parent.mesh.getWorldQuaternion(worldQuat);
    const localNormal = worldNormal
      .clone()
      .normalize()
      .applyQuaternion(worldQuat.invert())
      .normalize();
    return {
      parentHardscapeId: parentHardscapeUid,
      localPosition,
      localNormal,
    };
  }

  private spawnGlueBondPulse(point: THREE.Vector3, normal: THREE.Vector3): void {
    const geo = new THREE.RingGeometry(0.04, 0.09, 28);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x38f8d4,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.position.copy(point).addScaledVector(normal, 0.015);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      normal.clone().normalize()
    );
    ring.quaternion.copy(quat);
    ring.renderOrder = 980;
    this.overlayGroup.add(ring);
    this.gluePulses.push({ mesh: ring, age: 0, duration: 0.55 });
  }

  /* ==========================================================================
   * DOM Pointer & Keyboard Events
   * ======================================================================== */

  private bindDOMEvents(): void {
    const el = this.deps.domElement;
    el.addEventListener('pointerdown', this.handlePointerDown);
    el.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerCancel);
    window.addEventListener('keydown', this.handleKeyDown);
  }

  private abortSingleTouchStrokeOnPinch(): void {
    const hardscape = this.deps.getHardscape();
    const plants = this.deps.getPlants();

    if (this.isShovelStroking) {
      if (this.shovelBeforeSnapshot && hardscape?.importHeightSnapshot) {
        hardscape.importHeightSnapshot(new Float32Array(this.shovelBeforeSnapshot));
        plants?.onSubstrateChanged?.();
      }
      this.isShovelStroking = false;
      this.shovelBeforeSnapshot = null;
      this.lastShovelPoint = null;
      this.shovelRing.visible = false;
      this.shovelDisc.visible = false;
    }

    if (this.isScissorsStroking) {
      for (const [uid, rec] of this.scissorsStrokeRecords) {
        plants?.trimPlant?.(uid, rec.prevRatio);
      }
      this.scissorsStrokeRecords.clear();
      this.scissorsTouchedForegroundOnly = false;
      this.isScissorsStroking = false;
      this.scissorsRing.visible = false;
      this.scissorsDisc.visible = false;
    }

    if (this.isPlantPainting) {
      if (performance.now() - this.pointerDownTimeMs < 260) {
        for (const item of this.strokePlantedItems) {
          plants?.removePlant(item.uid);
        }
        this.strokePlantedItems = [];
      } else {
        this.commitPlantStrokeUndo();
      }
      this.isPlantPainting = false;
    }

    if (this.isDirectDragging && this.selection?.kind === 'hardscape') {
      this.selectionProxy.position.copy(this.gizmoStartPos);
      this.applyProxyToSelectedEntity();
      this.syncSelectionHalo();
      hardscape?.setDragging?.(this.selection.uid, false);
      this.isDirectDragging = false;
    }

    this.pendingTouchTapAction = null;
    this.isPointerDown = false;
    this.placementCursor.visible = false;
    hardscape?.setGluePreview?.(null);
    this.deps.cameraController.setOrbitEnabled(true);
  }

  private handlePointerCancel = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      this.activeTouchPointerIds.delete(event.pointerId);
      if (this.activeTouchPointerIds.size === 0) {
        this.multiTouchActive = false;
      }
    }
    if (
      this.isShovelStroking ||
      this.isScissorsStroking ||
      this.isPlantPainting ||
      this.isDirectDragging
    ) {
      this.abortSingleTouchStrokeOnPinch();
    } else {
      this.pendingTouchTapAction = null;
      this.isPointerDown = false;
      this.deps.cameraController.setOrbitEnabled(true);
    }
  };

  private handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button === 2) {
      this.isRightDown = true;
      this.rightDownPos.set(event.clientX, event.clientY);
      // If user right-clicks while actively dragging a left-button tool/gizmo, cancel immediately
      if (
        this.isShovelStroking ||
        this.isScissorsStroking ||
        this.isPlantPainting ||
        this.isDirectDragging ||
        this.transformControls.dragging
      ) {
        this.isRightDown = false;
        this.cancelAllOperations(true);
      }
      return;
    }

    if (event.button !== 0) return;
    this.lastPointerType = event.pointerType || 'mouse';

    // Track multi-touch pointers: if 2+ fingers touch down (pinch-zoom / 2-finger pan),
    // immediately abort any single-finger tool stroke and yield cleanly to OrbitControls!
    if (event.pointerType === 'touch') {
      this.activeTouchPointerIds.add(event.pointerId);
      if (this.activeTouchPointerIds.size >= 2) {
        this.multiTouchActive = true;
        this.abortSingleTouchStrokeOnPinch();
        return;
      }
      this.multiTouchActive = false;
    }

    // Ignore if TransformControls gizmo axis is currently active
    if (this.transformControls.axis !== null) return;

    this.updatePointerNDC(event);
    this.isPointerDown = true;
    this.pointerDownPos.set(event.clientX, event.clientY);
    this.pointerDownTimeMs = performance.now();
    this.pendingTouchTapAction = null;
    const isTouch = event.pointerType === 'touch';

    // 1. Default Viewing / No-Tool Mode: ripple water & trigger shrimp startle reflex without attaching gizmos!
    if (
      (this.appMode === 'view' || this.toolMode === 'none') &&
      !this.activeCatalogItem
    ) {
      if (isTouch) {
        // Defer ripple to clean tap on pointerup so 1-finger camera orbit drags don't splash water
        this.pendingTouchTapAction = 'ripple';
        return;
      }
      const hit = this.raycastTankInterior({ includeHardscape: true });
      if (hit) {
        this.deps.getEnvironment()?.triggerSurfaceRipple?.(hit.point.x, hit.point.z, 0.75);
        this.deps.getFauna()?.triggerStartleNear(hit.point, 1.35);
      }
      return;
    }

    // 2. Shovel Terrain Sculpting Mode
    if (this.toolMode === 'shovel' && !this.activeCatalogItem) {
      const hit = this.raycastTankInterior({ includeHardscape: false });
      const hardscape = this.deps.getHardscape();
      if (hit && hardscape) {
        this.isShovelStroking = true;
        this.deps.cameraController.setOrbitEnabled(false);
        this.shovelBeforeSnapshot = hardscape.exportHeightSnapshot
          ? hardscape.exportHeightSnapshot()
          : null;
        this.applyShovelAt(hit.point.x, hit.point.z);
        this.updateShovelOverlay(hit.point.x, hit.point.z);
      }
      return;
    }

    // 2b. Aquascape Scissors Height-Trimming Mode
    if (this.toolMode === 'scissors' && !this.activeCatalogItem) {
      const targetPt = this.resolveScissorsCenter();
      if (targetPt) {
        this.isScissorsStroking = true;
        this.scissorsStrokeRecords.clear();
        this.scissorsTouchedForegroundOnly = false;
        this.deps.cameraController.setOrbitEnabled(false);
        this.applyScissorsAt(targetPt);
        this.updateScissorsOverlay(targetPt.x, targetPt.z);
      }
      return;
    }

    // 3. Active Catalog Item Placement (Hardscape / Plant / Fauna)
    if (this.activeCatalogItem) {
      const item = this.activeCatalogItem;
      if (item.type === 'plant') {
        const hit = this.raycastTankInterior({ includeHardscape: true });
        if (hit) {
          this.isPlantPainting = true;
          this.strokePlantedItems = [];
          this.deps.cameraController.setOrbitEnabled(false);
          this.placePlantAtHit(item.id, hit);
          this.lastPlantedPos.copy(hit.point);
        }
        return;
      }

      if (item.type === 'hardscape') {
        if (isTouch) {
          // Defer single-item drop to clean tap (< 11px) so 1-finger orbit & 2-finger pinch never accidentally drop rocks!
          this.pendingTouchTapAction = 'place_hardscape';
          return;
        }
        const hit = this.raycastTankInterior({ includeHardscape: true });
        if (hit) {
          this.placeHardscapeAtHit(item.id, hit, event.shiftKey);
        }
        return;
      }

      if (item.type === 'fauna') {
        if (isTouch) {
          this.pendingTouchTapAction = 'place_fauna';
          return;
        }
        const hit = this.raycastTankInterior({ includeHardscape: false });
        if (hit) {
          this.spawnFaunaAtHit(item.id, hit);
        }
        return;
      }
    }

    // 4. Aquascape Glue Mode (without armed catalog item: re-attach selected plant/rock onto hardscape)
    if (this.toolMode === 'glue') {
      const hit = this.raycastTankInterior({
        includeHardscape: true,
        excludeHardscapeUid:
          this.selection?.kind === 'hardscape' ? this.selection.uid : undefined,
      });
      const nearPlant = this.pickNearestPlantAlongRay(
        hit ? hit.point.distanceTo(this.deps.camera.position) : 99
      );

      // If user clicked a plant first, select it as the epiphyte to glue
      if (nearPlant && (!hit || hit.surface !== 'hardscape')) {
        const en = this.deps.getLanguage() === 'en';
        const def = this.findPlantDef(nearPlant.speciesId);
        const plantLabel = this.deps.resolveCatalogLabel(
          'plant',
          nearPlant.speciesId,
          def?.name ?? (en ? 'Plant' : '水草')
        );
        this.selectEntity('plant', nearPlant.uid, plantLabel);
        this.deps
          .getUI()
          ?.showToast?.(
            en
              ? `Aquascape Glue ready: click a rock or driftwood surface to attach "${plantLabel}"`
              : `已蘸取造景胶：点击目标石头或沉木表面即可粘合「${plantLabel}」`,
            'info'
          );
        return;
      }

      if (hit && hit.surface === 'hardscape' && hit.hardscapeUid) {
        if (this.selection) {
          this.glueSelectedOntoHardscape(hit);
          return;
        }
        // Helpful prompt if no plant/small rock was chosen yet
        const en = this.deps.getLanguage() === 'en';
        this.deps
          .getUI()
          ?.showToast?.(
            en
              ? 'Select an epiphyte (Moss / Anubias / Buce) in the Plants tab, or click a plant first to glue onto hardscape'
              : '请在右侧【水草】栏选择莫斯/水榕/辣椒榕，或先点选一株水草再粘合到硬景表面',
            'info'
          );
        return;
      }
    }

    // 5. Select / Move / Rotate / Scale / Delete existing objects in tank
    const hit = this.raycastTankInterior({ includeHardscape: true });
    const surfaceDist = hit
      ? hit.point.distanceTo(this.deps.camera.position)
      : 100;
    const pickedPlant = this.pickNearestPlantAlongRay(surfaceDist);

    if (pickedPlant) {
      const en = this.deps.getLanguage() === 'en';
      const pDef = this.findPlantDef(pickedPlant.speciesId);
      const plantLabel = this.deps.resolveCatalogLabel(
        'plant',
        pickedPlant.speciesId,
        pDef?.name ?? (en ? 'Plant' : '水草')
      );
      this.selectEntity('plant', pickedPlant.uid, plantLabel);
      if (this.toolMode === 'delete') {
        this.deleteSelected();
      }
      return;
    }

    if (hit && hit.surface === 'hardscape' && hit.hardscapeUid) {
      const hItem = this.findHardscapeByUid(hit.hardscapeUid);
      if (hItem) {
        const hLabel = hItem.isCustomModel
          ? hItem.name
          : this.deps.resolveCatalogLabel('hardscape', hItem.assetId, hItem.name);
        this.selectEntity('hardscape', hItem.uid, hLabel);
        if (this.toolMode === 'delete') {
          this.deleteSelected();
          return;
        }
        // Prepare potential direct drag if in select/move mode
        if (this.toolMode === 'select' || this.toolMode === 'move') {
          this.directDragPlane.setFromNormalAndCoplanarPoint(
            new THREE.Vector3(0, 1, 0),
            hItem.mesh.position
          );
          const intersectPt = new THREE.Vector3();
          this.raycaster.setFromCamera(this.pointerNDC, this.deps.camera);
          if (this.raycaster.ray.intersectPlane(this.directDragPlane, intersectPt)) {
            this.directDragOffset.copy(hItem.mesh.position).sub(intersectPt);
          }
          this.gizmoStartPos.copy(hItem.mesh.position);
          this.gizmoStartRot.copy(hItem.mesh.rotation);
          this.gizmoStartScale.copy(hItem.mesh.scale);
        }
        return;
      }
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.multiTouchActive || this.activeTouchPointerIds.size >= 2) {
      return;
    }
    if (event.pointerType) {
      this.lastPointerType = event.pointerType;
    }
    this.updatePointerNDC(event);

    // 1. Active Shovel Dragging
    if (this.isShovelStroking) {
      const hit = this.raycastTankInterior({ includeHardscape: false });
      if (hit) {
        this.applyShovelAt(hit.point.x, hit.point.z);
        this.updateShovelOverlay(hit.point.x, hit.point.z);
      }
      return;
    }

    // 1b. Active Scissors Pruning Sweep
    if (this.isScissorsStroking) {
      const targetPt = this.resolveScissorsCenter();
      if (targetPt) {
        this.applyScissorsAt(targetPt);
        this.updateScissorsOverlay(targetPt.x, targetPt.z);
      }
      return;
    }

    // 2. Active Plant Brush Painting
    if (this.isPlantPainting && this.activeCatalogItem?.type === 'plant') {
      const hit = this.raycastTankInterior({ includeHardscape: true });
      if (hit && hit.point.distanceTo(this.lastPlantedPos) >= 0.34) {
        this.placePlantAtHit(this.activeCatalogItem.id, hit);
        this.lastPlantedPos.copy(hit.point);
      }
      this.updateHoverIndicators();
      return;
    }

    // 3. Direct XZ Dragging of selected hardscape in select/move mode
    if (
      this.isPointerDown &&
      this.transformControls.axis === null &&
      this.selection?.kind === 'hardscape' &&
      (this.toolMode === 'select' || this.toolMode === 'move') &&
      !this.activeCatalogItem
    ) {
      const movePx = Math.hypot(
        event.clientX - this.pointerDownPos.x,
        event.clientY - this.pointerDownPos.y
      );
      const dragThreshold = this.lastPointerType === 'touch' ? 10 : 6;
      if (!this.isDirectDragging && movePx > dragThreshold) {
        // Only start direct drag if pointer originally started on that selected hardscape
        const hit = this.raycastTankInterior({ includeHardscape: true });
        if (hit?.hardscapeUid === this.selection.uid) {
          this.isDirectDragging = true;
          this.deps.cameraController.setOrbitEnabled(false);
          this.deps.getHardscape()?.setDragging?.(this.selection.uid, true);
        }
      }
      if (this.isDirectDragging) {
        this.raycaster.setFromCamera(this.pointerNDC, this.deps.camera);
        const planeHit = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(this.directDragPlane, planeHit)) {
          const targetPos = planeHit.add(this.directDragOffset);
          const hardscape = this.deps.getHardscape();
          if (hardscape) {
            const startSubY = hardscape.getSubstrateHeightAt(
              this.gizmoStartPos.x,
              this.gizmoStartPos.z
            );
            const relOffsetY = this.gizmoStartPos.y - startSubY;
            const subY = hardscape.getSubstrateHeightAt(targetPos.x, targetPos.z);
            targetPos.y = Math.max(0.015, subY + relOffsetY);
          }
          this.selectionProxy.position.copy(targetPos);
          this.clampProxyToTank();
          this.applyProxyToSelectedEntity();
          this.syncSelectionHalo();
        }
        return;
      }
    }

    // 4. Hover visual cursors (Shovel ring, Placement cursor, Glue surface normal — mouse/pen hover only)
    if (event.pointerType !== 'touch') {
      this.updateHoverIndicators();
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      this.activeTouchPointerIds.delete(event.pointerId);
      if (this.multiTouchActive) {
        if (this.activeTouchPointerIds.size === 0) {
          this.multiTouchActive = false;
        }
        this.pendingTouchTapAction = null;
        this.isPointerDown = false;
        return;
      }
    }

    if (event.button === 2) {
      if (this.isRightDown) {
        this.isRightDown = false;
        const rightDragDist = Math.hypot(
          event.clientX - this.rightDownPos.x,
          event.clientY - this.rightDownPos.y
        );
        // Short right-click (< 6px) universally cancels any active tool/placement/selection;
        // right-drag (>= 6px) preserves OrbitControls camera panning!
        if (rightDragDist < 6) {
          this.cancelAllOperations(true);
        }
      }
      return;
    }

    const isTouch = event.pointerType === 'touch' || this.lastPointerType === 'touch';
    const tapTolerance = isTouch ? 11 : 5;
    const clickDist = Math.hypot(
      event.clientX - this.pointerDownPos.x,
      event.clientY - this.pointerDownPos.y
    );

    if (this.pendingTouchTapAction && this.isPointerDown) {
      const action = this.pendingTouchTapAction;
      this.pendingTouchTapAction = null;
      if (clickDist <= tapTolerance) {
        this.updatePointerNDC(event);
        if (action === 'ripple') {
          const hit = this.raycastTankInterior({ includeHardscape: true });
          if (hit) {
            this.deps.getEnvironment()?.triggerSurfaceRipple?.(hit.point.x, hit.point.z, 0.75);
            this.deps.getFauna()?.triggerStartleNear(hit.point, 1.35);
          }
        } else if (action === 'place_hardscape' && this.activeCatalogItem?.type === 'hardscape') {
          const hit = this.raycastTankInterior({ includeHardscape: true });
          if (hit) {
            this.placeHardscapeAtHit(this.activeCatalogItem.id, hit, false);
          }
        } else if (action === 'place_fauna' && this.activeCatalogItem?.type === 'fauna') {
          const hit = this.raycastTankInterior({ includeHardscape: false });
          if (hit) {
            this.spawnFaunaAtHit(this.activeCatalogItem.id, hit);
          }
        }
      }
      this.isPointerDown = false;
      return;
    }
    this.pendingTouchTapAction = null;

    if (this.isShovelStroking) {
      this.isShovelStroking = false;
      this.lastShovelPoint = null;
      this.deps.cameraController.setOrbitEnabled(true);
      const hardscape = this.deps.getHardscape();
      const afterSnap = hardscape?.exportHeightSnapshot
        ? hardscape.exportHeightSnapshot()
        : null;
      if (hardscape && this.shovelBeforeSnapshot && afterSnap && hardscape.importHeightSnapshot) {
        const beforeCopy = new Float32Array(this.shovelBeforeSnapshot);
        const afterCopy = new Float32Array(afterSnap);
        this.deps.undoManager.push({
          label: '铲子塑形底床',
          undo: () => {
            hardscape.importHeightSnapshot?.(new Float32Array(beforeCopy));
            this.deps.getPlants()?.onSubstrateChanged?.();
          },
          redo: () => {
            hardscape.importHeightSnapshot?.(new Float32Array(afterCopy));
            this.deps.getPlants()?.onSubstrateChanged?.();
          },
        });
      }
      this.shovelBeforeSnapshot = null;
      this.deps.onStateChanged();
    }

    if (this.isScissorsStroking) {
      this.isScissorsStroking = false;
      this.deps.cameraController.setOrbitEnabled(true);
      this.commitScissorsStrokeUndo();
    }

    if (this.isPlantPainting) {
      this.isPlantPainting = false;
      this.deps.cameraController.setOrbitEnabled(true);
      this.commitPlantStrokeUndo();
    }

    if (this.isDirectDragging && this.selection?.kind === 'hardscape') {
      this.isDirectDragging = false;
      this.deps.cameraController.setOrbitEnabled(true);
      this.deps.getHardscape()?.setDragging?.(this.selection.uid, false);
      this.commitGizmoTransformUndo();
    } else if (
      this.isPointerDown &&
      clickDist <= tapTolerance &&
      !this.activeCatalogItem &&
      this.toolMode !== 'shovel' &&
      this.toolMode !== 'scissors' &&
      this.toolMode !== 'glue' &&
      this.transformControls.axis === null
    ) {
      // Deselect when clicking empty substrate / outside objects
      const rect = this.deps.domElement.getBoundingClientRect();
      const insideCanvas =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom &&
        event.target === this.deps.domElement;
      if (insideCanvas) {
        const hit = this.raycastTankInterior({ includeHardscape: true });
        const surfDist = hit ? hit.point.distanceTo(this.deps.camera.position) : 100;
        const pickedPlant = this.pickNearestPlantAlongRay(surfDist);
        if (!pickedPlant && (!hit || hit.surface !== 'hardscape')) {
          this.clearSelection();
        }
      }
    }

    this.isPointerDown = false;
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        this.deps.undoManager.redo();
      } else {
        this.deps.undoManager.undo();
      }
      this.syncSelectionHalo();
      this.deps.onStateChanged();
      return;
    }
    if (mod && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      this.deps.undoManager.redo();
      this.syncSelectionHalo();
      this.deps.onStateChanged();
      return;
    }

    if (event.key === 'Escape') {
      this.cancelAllOperations(true);
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (this.selection) {
        event.preventDefault();
        this.deleteSelected();
      }
      return;
    }

    if (!mod) {
      const k = event.key.toLowerCase();
      if (k === 'v' || k === '1') {
        this.setToolMode('select');
        this.deps.getUI()?.setToolMode?.('select');
      } else if (k === 'w' || k === '2') {
        this.setToolMode('move');
        this.deps.getUI()?.setToolMode?.('move');
      } else if (k === 'e' || k === '3') {
        this.setToolMode('rotate');
        this.deps.getUI()?.setToolMode?.('rotate');
      } else if (k === 'r' || k === '4') {
        this.setToolMode('scale');
        this.deps.getUI()?.setToolMode?.('scale');
      } else if (k === 'b' || k === '5') {
        this.setToolMode('shovel');
        this.deps.getUI()?.setToolMode?.('shovel');
      } else if (k === 'c' || k === '7') {
        this.setToolMode('scissors');
        this.deps.getUI()?.setToolMode?.('scissors');
      } else if (k === 'g' || k === '6') {
        this.setToolMode('glue');
        this.deps.getUI()?.setToolMode?.('glue');
      }
    }
  };

  /* ==========================================================================
   * Placement, Shovel & Glue Execution
   * ======================================================================== */

  private applyShovelAt(x: number, z: number): void {
    const hardscape = this.deps.getHardscape();
    if (!hardscape) return;
    if (
      this.lastShovelPoint &&
      Math.hypot(x - this.lastShovelPoint.x, z - this.lastShovelPoint.z) < 0.03
    ) {
      return;
    }
    if (!this.lastShovelPoint) {
      this.lastShovelPoint = new THREE.Vector3(x, 0, z);
    } else {
      this.lastShovelPoint.set(x, 0, z);
    }
    hardscape.sculptSubstrate(
      x,
      z,
      this.shovelConfig.action,
      this.shovelConfig.radius,
      this.shovelConfig.strength,
      0.016
    );
    this.deps.getPlants()?.onSubstrateChanged?.();
  }

  private updateShovelOverlay(centerX: number, centerZ: number): void {
    const hardscape = this.deps.getHardscape();
    const spec = this.deps.getTankSpec();
    if (!hardscape) return;

    const r = this.shovelConfig.radius;
    const posAttr = this.shovelRing.geometry.attributes.position as THREE.BufferAttribute;
    const halfW = spec.width / 2 - 0.02;
    const halfD = spec.depth / 2 - 0.02;

    for (let i = 0; i < this.shovelRingSegments; i++) {
      const angle = (i / this.shovelRingSegments) * Math.PI * 2;
      const sx = THREE.MathUtils.clamp(centerX + Math.cos(angle) * r, -halfW, halfW);
      const sz = THREE.MathUtils.clamp(centerZ + Math.sin(angle) * r, -halfD, halfD);
      const sy = hardscape.getSubstrateHeightAt(sx, sz) + 0.028;
      posAttr.setXYZ(i, sx, sy, sz);
    }
    posAttr.needsUpdate = true;
    this.shovelRing.visible = true;

    const centerY = hardscape.getSubstrateHeightAt(centerX, centerZ) + 0.022;
    this.shovelDisc.position.set(centerX, centerY, centerZ);
    this.shovelDisc.scale.setScalar(r);
    this.shovelDisc.visible = true;
  }

  private updateHoverIndicators(): void {
    const hardscape = this.deps.getHardscape();
    if (this.appMode === 'view' && !this.activeCatalogItem) {
      this.shovelRing.visible = false;
      this.shovelDisc.visible = false;
      this.scissorsRing.visible = false;
      this.scissorsDisc.visible = false;
      this.placementCursor.visible = false;
      hardscape?.setGluePreview?.(null);
      return;
    }

    if (this.toolMode === 'scissors' && !this.activeCatalogItem) {
      this.shovelRing.visible = false;
      this.shovelDisc.visible = false;
      this.placementCursor.visible = false;
      hardscape?.setGluePreview?.(null);
      const pt = this.resolveScissorsCenter();
      if (pt) {
        this.updateScissorsOverlay(pt.x, pt.z);
      } else {
        this.scissorsRing.visible = false;
        this.scissorsDisc.visible = false;
      }
      return;
    }

    this.scissorsRing.visible = false;
    this.scissorsDisc.visible = false;

    if (this.toolMode === 'shovel' && !this.activeCatalogItem) {
      this.placementCursor.visible = false;
      hardscape?.setGluePreview?.(null);
      const hit = this.raycastTankInterior({ includeHardscape: false });
      if (hit) {
        this.updateShovelOverlay(hit.point.x, hit.point.z);
      } else {
        this.shovelRing.visible = false;
        this.shovelDisc.visible = false;
      }
      return;
    }

    this.shovelRing.visible = false;
    this.shovelDisc.visible = false;

    const wantsCursor =
      this.activeCatalogItem !== null || this.toolMode === 'glue';
    if (!wantsCursor) {
      this.placementCursor.visible = false;
      hardscape?.setGluePreview?.(null);
      return;
    }

    const hit = this.raycastTankInterior({
      includeHardscape: true,
      excludeHardscapeUid:
        !this.activeCatalogItem && this.selection?.kind === 'hardscape'
          ? this.selection.uid
          : undefined,
    });

    if (!hit) {
      this.placementCursor.visible = false;
      hardscape?.setGluePreview?.(null);
      return;
    }

    this.placementCursor.visible = true;
    this.placementCursor.position.copy(hit.point).addScaledVector(hit.normal, 0.012);
    const upQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      hit.normal.clone().normalize()
    );
    this.placementCursor.quaternion.copy(upQuat);

    const isGlueSurface =
      hit.surface === 'hardscape' &&
      (this.toolMode === 'glue' || Boolean(this.activeCatalogItem?.canGlue));

    if (isGlueSurface) {
      this.placementRingMat.color.setHex(0x38f8d4);
      hardscape?.setGluePreview?.(hit.point, hit.normal);
    } else {
      this.placementRingMat.color.setHex(0x38bdf8);
      hardscape?.setGluePreview?.(null);
    }
  }

  private placeHardscapeAtHit(
    assetId: string,
    hit: RaycastHitInfo,
    keepArmed: boolean
  ): void {
    const hardscape = this.deps.getHardscape();
    if (!hardscape) return;

    const assetDef = this.findHardscapeDef(assetId);
    const shouldGlue =
      hit.surface === 'hardscape' &&
      Boolean(hit.hardscapeUid) &&
      this.toolMode === 'glue';

    let glueAnchor: GlueAnchor | undefined;
    const spawnPos = hit.point.clone();

    if (shouldGlue && hit.hardscapeUid) {
      glueAnchor = this.computeGlueAnchor(hit.hardscapeUid, hit.point, hit.normal) ?? undefined;
      this.spawnGlueBondPulse(hit.point, hit.normal);
    } else if (hit.surface !== 'hardscape' && assetDef?.uprightInSoil) {
      // Plant upright soil-insertable items (Moss Tree, upright driftwood, standing stones) directly at substrate height
      spawnPos.y = hardscape.getSubstrateHeightAt(spawnPos.x, spawnPos.z);
    } else if (hit.surface === 'hardscape') {
      // Resting/stacking onto an existing elevated rock or wood
      spawnPos.y += 0.05;
    } else {
      // Loose rubble / flat cobbles settle naturally from a short drop onto terrain
      spawnPos.y += 0.22;
    }

    const randomRotY = Math.random() * Math.PI * 2;
    const initialRot = new THREE.Euler(0, randomRotY, 0);
    const placed = hardscape.addHardscape(assetId, spawnPos, {
      rotation: initialRot,
      glueAnchor,
      skipDropPhysics: Boolean(glueAnchor),
    });

    if (!placed) return;

    let trackedUid = placed.uid;
    const savedPos = placed.mesh.position.clone();
    const savedRot = placed.mesh.rotation.clone();
    const savedScale = placed.mesh.scale.clone();

    this.deps.undoManager.push({
      label: `放置 ${placed.name}`,
      undo: () => {
        hardscape.removeHardscape(trackedUid);
        if (this.selection?.uid === trackedUid) {
          this.clearSelection();
        }
      },
      redo: () => {
        const re = hardscape.addHardscape(assetId, savedPos.clone(), {
          rotation: savedRot.clone(),
          scale: savedScale.clone(),
          glueAnchor,
          skipDropPhysics: true,
          uid: trackedUid,
        });
        if (re) trackedUid = re.uid;
      },
    });

    const en = this.deps.getLanguage() === 'en';
    const placedLabel = this.deps.resolveCatalogLabel('hardscape', placed.assetId, placed.name);
    // Only auto-select with gizmo if an active transform tool (select/move/rotate/scale) is open
    if (
      this.toolMode === 'select' ||
      this.toolMode === 'move' ||
      this.toolMode === 'rotate' ||
      this.toolMode === 'scale'
    ) {
      this.selectEntity('hardscape', placed.uid, placedLabel);
    }

    if (glueAnchor) {
      this.deps
        .getUI()
        ?.showToast?.(
          en
            ? `Bonded "${placedLabel}" onto hardscape surface`
            : `造景胶已将「${placedLabel}」牢固粘合至硬景表面`,
          'success'
        );
    }

    if (!keepArmed && this.toolMode !== 'glue') {
      this.setActiveCatalogItem(null);
      this.deps.getUI()?.setActiveCatalogItem?.(null);
    }
    this.deps.onStateChanged();
  }

  /**
   * Tests whether a candidate substrate-rooted plant position `(px, py, pz)` is buried
   * inside or closely colliding with any placed rock / driftwood 3D mesh.
   */
  private hasRootedPlantClearance(
    px: number,
    py: number,
    pz: number,
    radius: number,
    height: number
  ): boolean {
    const hardscape = this.deps.getHardscape();
    if (!hardscape) return true;

    const testPos = new THREE.Vector3(px, py, pz);
    if (hardscape.hasPlantClearance) {
      if (!hardscape.hasPlantClearance(testPos, radius, height)) {
        return false;
      }
    }

    const placed = hardscape.getPlacedHardscape();
    if (placed.length === 0) return true;

    const obstacles = hardscape.getHardscapeObstacles();
    const probeRay = new THREE.Raycaster();
    const upDir = new THREE.Vector3(0, 1, 0);
    const radDir = new THREE.Vector3();

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const box = obs.boundingBox;
      if (
        px < box.min.x - radius ||
        px > box.max.x + radius ||
        pz < box.min.z - radius ||
        pz > box.max.z + radius ||
        py + height < box.min.y - 0.04 ||
        py - 0.08 > box.max.y
      ) {
        continue;
      }

      // 1. Vertical stem column check through this obstacle's 3D mesh
      probeRay.set(new THREE.Vector3(px, py - 0.22, pz), upDir);
      probeRay.near = 0.01;
      probeRay.far = Math.max(height + 0.4, 0.85);
      if (probeRay.intersectObject(obs.mesh, true).length > 0) {
        return false;
      }

      // 2. 4-cardinal horizontal leaf-spread check against adjacent stone/bark walls
      for (let d = 0; d < 4; d++) {
        const ang = d * Math.PI * 0.5;
        radDir.set(Math.cos(ang), 0, Math.sin(ang));
        probeRay.set(new THREE.Vector3(px, py + Math.max(0.04, height * 0.35), pz), radDir);
        probeRay.near = 0.008;
        probeRay.far = radius;
        if (probeRay.intersectObject(obs.mesh, true).length > 0) {
          return false;
        }
      }
    }

    return true;
  }

  private placePlantAtHit(speciesId: string, hit: RaycastHitInfo): void {
    const plants = this.deps.getPlants();
    const hardscape = this.deps.getHardscape();
    if (!plants) return;

    const species = this.findPlantDef(speciesId);
    const canGluePlant = Boolean(species?.canGlue || species?.epiphyte);

    // Epiphyte glued onto rock or driftwood!
    if (hit.surface === 'hardscape' && hit.hardscapeUid) {
      if (!canGluePlant && this.toolMode !== 'glue') {
        const en = this.deps.getLanguage() === 'en';
        const spLabel = this.deps.resolveCatalogLabel(
          'plant',
          speciesId,
          species?.name ?? (en ? 'This plant' : '该水草')
        );
        this.deps
          .getUI()
          ?.showToast?.(
            en
              ? `"${spLabel}" is a substrate-rooted plant — plant on soil/sand, or pick an epiphyte to glue onto hardscape`
              : `「${spLabel}」属于底床扎根水草，请种植在底砂上（或选择莫斯/水榕/辣椒榕粘附硬景）`,
            'warn'
          );
        return;
      }

      // Smooth attachment normal across neighboring micro-samples on rough faceted rocks
      // and seat slightly outward (+0.01u) so rhizomes never pierce into concave facets!
      const smoothedNormal = hit.normal.clone().normalize();
      const parentItem = this.findHardscapeByUid(hit.hardscapeUid);
      if (parentItem) {
        parentItem.mesh.updateMatrixWorld(true);
        const ref = new THREE.Vector3(
          Math.abs(smoothedNormal.y) < 0.9 ? 0 : 1,
          Math.abs(smoothedNormal.y) < 0.9 ? 1 : 0,
          0
        );
        const tu = new THREE.Vector3().crossVectors(ref, smoothedNormal).normalize();
        const tv = new THREE.Vector3().crossVectors(smoothedNormal, tu).normalize();
        const sRay = new THREE.Raycaster();
        const negN = smoothedNormal.clone().negate();
        const accumN = smoothedNormal.clone().multiplyScalar(2.0);
        for (const tDir of [tu, tu.clone().negate(), tv, tv.clone().negate()]) {
          const orig = hit.point
            .clone()
            .addScaledVector(smoothedNormal, 0.08)
            .addScaledVector(tDir, 0.045);
          sRay.set(orig, negN);
          sRay.near = 0.005;
          sRay.far = 0.18;
          const nHits = sRay.intersectObject(parentItem.mesh, true);
          if (nHits.length > 0 && nHits[0].face) {
            const fn = nHits[0].face.normal
              .clone()
              .transformDirection(nHits[0].object.matrixWorld)
              .normalize();
            if (fn.dot(smoothedNormal) > 0.2) {
              accumN.add(fn);
            }
          }
        }
        if (accumN.lengthSq() > 1e-4) {
          smoothedNormal.copy(accumN).normalize();
        }
      }

      const attachPoint = hit.point.clone().addScaledVector(smoothedNormal, 0.01);
      const glueAnchor = this.computeGlueAnchor(hit.hardscapeUid, attachPoint, smoothedNormal);
      if (!glueAnchor) return;

      const rotY = Math.random() * Math.PI * 2;
      const scale = 0.88 + Math.random() * 0.24;
      const maturity = 0.55 + Math.random() * 0.25;
      const planted = plants.addPlant(speciesId, attachPoint, {
        glueAnchor,
        normal: smoothedNormal.clone(),
        rotationY: rotY,
        scale,
        maturity,
      });
      if (planted) {
        this.spawnGlueBondPulse(attachPoint, smoothedNormal);
        this.strokePlantedItems.push({
          uid: planted.uid,
          speciesId,
          position: planted.position.clone(),
          rotationY: rotY,
          scale,
          maturity,
          glueAnchor,
          normal: smoothedNormal.clone(),
        });
      }
      this.deps.onStateChanged();
      return;
    }

    // Substrate planting (single clump or multi-clump scatter brush) with 3D rock/wood collision avoidance
    const spec = this.deps.getTankSpec();
    const halfW = spec.width / 2 - 0.1;
    const halfD = spec.depth / 2 - 0.1;
    const count = this.plantBrushMulti ? Math.max(2, this.plantBrushCount) : 1;
    const scatterRadius = this.plantBrushMulti ? this.plantBrushRadius : 0;
    const plantRadius = Math.max(
      0.11,
      species?.spreadRadius
        ? species.spreadRadius * 0.72
        : species?.category === 'midground'
          ? 0.18
          : 0.13
    );
    const plantHeight = Math.max(0.2, (species?.maxHeight ?? 0.6) * 0.75);

    let anyPlaced = false;
    for (let i = 0; i < count; i++) {
      let chosenPos: THREE.Vector3 | null = null;
      const maxAttempts = i === 0 ? 9 : 6;

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        let px: number;
        let pz: number;
        if (i === 0 && attempt === 0) {
          px = THREE.MathUtils.clamp(hit.point.x, -halfW, halfW);
          pz = THREE.MathUtils.clamp(hit.point.z, -halfD, halfD);
        } else if (i === 0) {
          // Gently slide a single click right beside a rock's buried skirt out onto open adjacent soil
          const nudgeAngle = ((attempt - 1) / 8) * Math.PI * 2;
          const nudgeDist = plantRadius * (attempt <= 4 ? 0.85 : 1.35);
          px = THREE.MathUtils.clamp(hit.point.x + Math.cos(nudgeAngle) * nudgeDist, -halfW, halfW);
          pz = THREE.MathUtils.clamp(hit.point.z + Math.sin(nudgeAngle) * nudgeDist, -halfD, halfD);
        } else {
          const angle = Math.random() * Math.PI * 2;
          const dist = Math.sqrt(Math.random()) * scatterRadius;
          px = THREE.MathUtils.clamp(hit.point.x + Math.cos(angle) * dist, -halfW, halfW);
          pz = THREE.MathUtils.clamp(hit.point.z + Math.sin(angle) * dist, -halfD, halfD);
        }
        const py = hardscape ? hardscape.getSubstrateHeightAt(px, pz) : hit.point.y;
        if (this.hasRootedPlantClearance(px, py, pz, plantRadius, plantHeight)) {
          chosenPos = new THREE.Vector3(px, py, pz);
          break;
        }
      }

      if (!chosenPos) continue;

      const rotY = Math.random() * Math.PI * 2;
      const scale = 0.86 + Math.random() * 0.28;
      const maturity = 0.48 + Math.random() * 0.22;

      const planted = plants.addPlant(speciesId, chosenPos, {
        rotationY: rotY,
        scale,
        maturity,
      });
      if (planted) {
        anyPlaced = true;
        this.strokePlantedItems.push({
          uid: planted.uid,
          speciesId,
          position: chosenPos.clone(),
          rotationY: rotY,
          scale,
          maturity,
        });
      }
    }

    if (anyPlaced) {
      this.deps.onStateChanged();
    }
  }

  private commitPlantStrokeUndo(): void {
    const plants = this.deps.getPlants();
    if (!plants || this.strokePlantedItems.length === 0) return;

    const batch = this.strokePlantedItems.map((entry) => ({ ...entry }));
    this.strokePlantedItems = [];
    const speciesDef = this.findPlantDef(batch[0].speciesId);
    const label = `种植 ${speciesDef?.name ?? '水草'} ×${batch.length}`;

    this.deps.undoManager.push({
      label,
      undo: () => {
        for (const item of batch) {
          plants.removePlant(item.uid);
        }
      },
      redo: () => {
        for (const item of batch) {
          const restored = plants.addPlant(item.speciesId, item.position.clone(), {
            rotationY: item.rotationY,
            scale: item.scale,
            maturity: item.maturity,
            glueAnchor: item.glueAnchor,
            normal: item.normal?.clone(),
            uid: item.uid,
          });
          if (restored) {
            item.uid = restored.uid;
          }
        }
      },
    });
    this.deps.onStateChanged();
  }

  private glueSelectedOntoHardscape(hit: RaycastHitInfo): void {
    if (!this.selection || !hit.hardscapeUid) return;
    const glueAnchor = this.computeGlueAnchor(hit.hardscapeUid, hit.point, hit.normal);
    if (!glueAnchor) return;

    if (this.selection.kind === 'plant') {
      const plants = this.deps.getPlants();
      const oldPlant = this.findPlantByUid(this.selection.uid);
      if (!plants || !oldPlant) return;

      const oldPos = oldPlant.position.clone();
      const oldNormal = oldPlant.normal?.clone();
      const oldGlue = oldPlant.glueAnchor;
      const speciesId = oldPlant.speciesId;
      const rotY = oldPlant.rotationY;
      const scale = oldPlant.scale;
      const maturity = oldPlant.maturity;
      let currentUid = oldPlant.uid;

      plants.removePlant(currentUid);
      const glued = plants.addPlant(speciesId, hit.point.clone(), {
        glueAnchor,
        normal: hit.normal.clone(),
        rotationY: rotY,
        scale,
        maturity,
        uid: currentUid,
      });
      if (glued) {
        currentUid = glued.uid;
        const en = this.deps.getLanguage() === 'en';
        this.spawnGlueBondPulse(hit.point, hit.normal);
        this.selectEntity('plant', currentUid, this.selection.label);
        this.deps
          .getUI()
          ?.showToast?.(
            en
              ? `Glued "${this.selection.label}" onto hardscape surface`
              : `造景胶已将「${this.selection.label}」粘合固定至硬景表面`,
            'success'
          );

        const newPt = hit.point.clone();
        const newNorm = hit.normal.clone();
        this.deps.undoManager.push({
          label: `造景胶粘合 ${this.selection.label}`,
          undo: () => {
            plants.removePlant(currentUid);
            const r = plants.addPlant(speciesId, oldPos.clone(), {
              glueAnchor: oldGlue,
              normal: oldNormal?.clone(),
              rotationY: rotY,
              scale,
              maturity,
              uid: currentUid,
            });
            if (r) currentUid = r.uid;
          },
          redo: () => {
            plants.removePlant(currentUid);
            const r = plants.addPlant(speciesId, newPt.clone(), {
              glueAnchor,
              normal: newNorm.clone(),
              rotationY: rotY,
              scale,
              maturity,
              uid: currentUid,
            });
            if (r) currentUid = r.uid;
          },
        });
      }
      this.deps.onStateChanged();
      return;
    }

    if (this.selection.kind === 'hardscape' && this.selection.uid !== hit.hardscapeUid) {
      const hardscape = this.deps.getHardscape();
      const item = this.findHardscapeByUid(this.selection.uid);
      if (!hardscape || !item) return;

      const oldPos = item.mesh.position.clone();
      const newPos = hit.point.clone().addScaledVector(hit.normal, 0.08);
      hardscape.updateHardscapeTransform?.(item.uid, {
        position: newPos,
        glueAnchor,
      });
      const en = this.deps.getLanguage() === 'en';
      const itemLabel = item.isCustomModel
        ? item.name
        : this.deps.resolveCatalogLabel('hardscape', item.assetId, item.name);
      this.spawnGlueBondPulse(hit.point, hit.normal);
      this.syncProxyFromSelectedEntity();
      this.syncSelectionHalo();
      this.deps
        .getUI()
        ?.showToast?.(
          en
            ? `Bonded "${itemLabel}" onto parent hardscape`
            : `造景胶已将「${itemLabel}」粘合固定至母石/沉木`,
          'success'
        );

      const uid = item.uid;
      this.deps.undoManager.push({
        label: `造景胶固定 ${item.name}`,
        undo: () => {
          hardscape.updateHardscapeTransform?.(uid, { position: oldPos.clone() });
        },
        redo: () => {
          hardscape.updateHardscapeTransform?.(uid, {
            position: newPos.clone(),
            glueAnchor,
          });
        },
      });
      this.deps.onStateChanged();
    }
  }

  private spawnFaunaAtHit(speciesId: string, hit: RaycastHitInfo): void {
    const fauna = this.deps.getFauna();
    const env = this.deps.getEnvironment();
    if (!fauna) return;

    // Auto-fill water if user drops fish into dry tank so creatures swim safely!
    if (env && !env.getWaterState().filled) {
      const en = this.deps.getLanguage() === 'en';
      env.setWaterFilled(true);
      this.deps.getUI()?.setWaterFilled?.(true);
      this.deps
        .getUI()
        ?.showToast?.(
          en
            ? 'Water fill started automatically for aquatic creatures'
            : '已自动开启注水以供水生生物游弋',
          'info'
        );
    }

    const spec = this.deps.getTankSpec();
    const spawnPos = new THREE.Vector3(
      hit.point.x,
      Math.min(spec.height * 0.65, hit.point.y + spec.height * 0.25),
      hit.point.z
    );
    const spawned = fauna.spawnFauna(speciesId, 1, spawnPos);
    if (spawned.length > 0) {
      this.deps.getEnvironment()?.triggerSurfaceRipple?.(spawnPos.x, spawnPos.z, 0.6);
      const uids = spawned.map((s) => s.uid);
      this.deps.undoManager.push({
        label: '投放水生生物',
        undo: () => {
          for (const id of uids) fauna.removeFauna(id);
        },
        redo: () => {
          const again = fauna.spawnFauna(speciesId, 1, spawnPos);
          uids.length = 0;
          for (const s of again) uids.push(s.uid);
        },
      });
      this.deps.onStateChanged();
    }
  }

  /* ==========================================================================
   * Aquascape Scissors Canopy Pruning, Particles & Grouped Undo
   * ======================================================================== */

  private resolveScissorsCenter(): THREE.Vector3 | null {
    const plants = this.deps.getPlants();
    this.raycaster.setFromCamera(this.pointerNDC, this.deps.camera);
    const ray = this.raycaster.ray;

    // 1. Test midground/background plant canopies along the ray first so aiming at tall stems works!
    if (plants) {
      const all = plants.getPlacedPlants();
      let bestPlant: PlacedPlant | null = null;
      let bestRayDist = Infinity;
      const samplePt = new THREE.Vector3();

      for (const p of all) {
        if (p.category !== 'midground' && p.category !== 'background') continue;
        const sp = this.findPlantDef(p.speciesId);
        const trim = p.trimHeightFactor ?? 1.0;
        const maxH = (sp?.maxHeight ?? 1.2) * (p.scale || 1) * trim;
        // Sample lower-mid and upper canopy centers
        for (const frac of [0.35, 0.72]) {
          samplePt.set(p.position.x, p.position.y + maxH * frac, p.position.z);
          const pickR = Math.max(0.24, 0.34 * (p.scale || 1));
          if (ray.distanceSqToPoint(samplePt) <= pickR * pickR) {
            const d = samplePt.distanceTo(ray.origin);
            if (d < bestRayDist) {
              bestRayDist = d;
              bestPlant = p;
            }
          }
        }
      }
      if (bestPlant) {
        return bestPlant.position.clone();
      }
    }

    // 2. Fallback to interior substrate / hardscape raycast hit
    const hit = this.raycastTankInterior({ includeHardscape: true });
    return hit ? hit.point.clone() : null;
  }

  private updateScissorsOverlay(centerX: number, centerZ: number): void {
    const hardscape = this.deps.getHardscape();
    const spec = this.deps.getTankSpec();
    if (!hardscape) return;

    const r = this.scissorsConfig.radius;
    const posAttr = this.scissorsRing.geometry.attributes.position as THREE.BufferAttribute;
    const halfW = spec.width / 2 - 0.02;
    const halfD = spec.depth / 2 - 0.02;
    const targetH =
      this.scissorsConfig.mode === 'target'
        ? 0.25 + this.scissorsConfig.targetRatio * 0.85
        : 0.65;

    for (let i = 0; i < this.shovelRingSegments; i++) {
      const angle = (i / this.shovelRingSegments) * Math.PI * 2;
      const sx = THREE.MathUtils.clamp(centerX + Math.cos(angle) * r, -halfW, halfW);
      const sz = THREE.MathUtils.clamp(centerZ + Math.sin(angle) * r, -halfD, halfD);
      const sy = Math.min(
        spec.height * 0.86,
        hardscape.getSubstrateHeightAt(sx, sz) + targetH
      );
      posAttr.setXYZ(i, sx, sy, sz);
    }
    posAttr.needsUpdate = true;
    this.scissorsRing.visible = true;

    const centerY = Math.min(
      spec.height * 0.86,
      hardscape.getSubstrateHeightAt(centerX, centerZ) + targetH
    );
    this.scissorsDisc.position.set(centerX, centerY, centerZ);
    this.scissorsDisc.scale.setScalar(r);
    this.scissorsDisc.visible = true;
  }

  private spawnLeafClippingBurst(origin: THREE.Vector3, count = 4): void {
    const colors = [0x4ade80, 0x86efac, 0x22c55e, 0xa3e635];
    for (let i = 0; i < count; i++) {
      if (this.leafClippings.length > 90) break;
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i % colors.length],
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.leafClippingGeo, mat);
      mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.22,
        origin.y + 0.18 + Math.random() * 0.35,
        origin.z + (Math.random() - 0.5) * 0.22
      );
      mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI
      );
      mesh.renderOrder = 975;
      this.overlayGroup.add(mesh);
      this.leafClippings.push({
        mesh,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 0.22,
          0.26 + Math.random() * 0.24,
          (Math.random() - 0.5) * 0.22
        ),
        spin: new THREE.Vector3(
          (Math.random() - 0.5) * 5,
          (Math.random() - 0.5) * 5,
          (Math.random() - 0.5) * 5
        ),
        age: 0,
        duration: 0.75 + Math.random() * 0.35,
      });
    }
  }

  private applyScissorsAt(center: THREE.Vector3): void {
    const plants = this.deps.getPlants();
    if (!plants) return;

    const r = this.scissorsConfig.radius;
    const isStep = this.scissorsConfig.mode === 'step';
    const targetRatio = isStep ? undefined : this.scissorsConfig.targetRatio;

    let trimmedBatch: Array<{ uid: string; prevRatio: number; nextRatio: number }> = [];

    if (isStep && plants.trimPlant) {
      // In step mode, trim each plant at most once per continuous drag sweep so 1 pass = 1 clean step cut
      const rSq = r * r;
      for (const p of plants.getPlacedPlants()) {
        if (p.category !== 'midground' && p.category !== 'background') continue;
        if (this.scissorsStrokeRecords.has(p.uid)) continue;
        const dx = p.position.x - center.x;
        const dz = p.position.z - center.z;
        if (dx * dx + dz * dz <= rSq) {
          const res = plants.trimPlant(p.uid, undefined);
          if (res) {
            trimmedBatch.push({ uid: p.uid, ...res });
          }
        }
      }
    } else if (plants.trimPlantsInRadius) {
      trimmedBatch = plants.trimPlantsInRadius(center, r, targetRatio);
    } else if (plants.trimPlant) {
      const rSq = r * r;
      for (const p of plants.getPlacedPlants()) {
        if (p.category !== 'midground' && p.category !== 'background') continue;
        const dx = p.position.x - center.x;
        const dz = p.position.z - center.z;
        if (dx * dx + dz * dz <= rSq) {
          const res = plants.trimPlant(p.uid, targetRatio);
          if (res) {
            trimmedBatch.push({ uid: p.uid, ...res });
          }
        }
      }
    }

    let cutCount = 0;
    for (const item of trimmedBatch) {
      if (Math.abs(item.nextRatio - item.prevRatio) < 0.004) continue;
      const existing = this.scissorsStrokeRecords.get(item.uid);
      if (existing) {
        existing.nextRatio = item.nextRatio;
      } else {
        this.scissorsStrokeRecords.set(item.uid, {
          prevRatio: item.prevRatio,
          nextRatio: item.nextRatio,
        });
        const pObj = this.findPlantByUid(item.uid);
        if (pObj) {
          this.spawnLeafClippingBurst(pObj.position, 3);
        }
      }
      cutCount++;
    }

    if (cutCount === 0 && this.scissorsStrokeRecords.size === 0) {
      // Check if user clicked on foreground carpet so we can show a gentle hint on release
      const rSq = (r + 0.15) * (r + 0.15);
      for (const p of plants.getPlacedPlants()) {
        if (p.category === 'foreground') {
          const dx = p.position.x - center.x;
          const dz = p.position.z - center.z;
          if (dx * dx + dz * dz <= rSq) {
            this.scissorsTouchedForegroundOnly = true;
            break;
          }
        }
      }
    } else if (cutCount > 0) {
      this.deps.onStateChanged();
    }
  }

  private commitScissorsStrokeUndo(): void {
    const plants = this.deps.getPlants();
    if (!plants) return;

    if (this.scissorsStrokeRecords.size === 0) {
      if (this.scissorsTouchedForegroundOnly) {
        const en = this.deps.getLanguage() === 'en';
        this.deps
          .getUI()
          ?.showToast?.(
            en
              ? 'Aquascape Scissors trim midground & background plants'
              : '水草剪刀仅修剪中景草与后景草高度',
            'info'
          );
      }
      this.scissorsTouchedForegroundOnly = false;
      return;
    }

    const records = Array.from(this.scissorsStrokeRecords.entries()).map(
      ([uid, rec]) => ({
        uid,
        prevRatio: rec.prevRatio,
        nextRatio: rec.nextRatio,
      })
    );
    this.scissorsStrokeRecords.clear();
    this.scissorsTouchedForegroundOnly = false;

    const en = this.deps.getLanguage() === 'en';
    this.deps.undoManager.push({
      label: en
        ? `Trimmed ${records.length} plants`
        : `修剪水草 ×${records.length}`,
      undo: () => {
        for (const r of records) {
          plants.trimPlant?.(r.uid, r.prevRatio);
        }
      },
      redo: () => {
        for (const r of records) {
          plants.trimPlant?.(r.uid, r.nextRatio);
        }
      },
    });
    this.deps.onStateChanged();
  }

  public update(dt: number, elapsed: number): void {
    // Animate floating pruned leaf clippings
    const waterY = this.deps.getEnvironment()?.getWaterState().waterSurfaceY ?? 0;
    for (let i = this.leafClippings.length - 1; i >= 0; i--) {
      const fx = this.leafClippings[i];
      fx.age += dt;
      const t = Math.min(1, fx.age / fx.duration);
      fx.mesh.position.addScaledVector(fx.vel, dt);
      fx.mesh.position.x += Math.sin(elapsed * 7 + i) * 0.08 * dt;
      if (waterY > 0.2 && fx.mesh.position.y > waterY - 0.03) {
        fx.mesh.position.y = waterY - 0.03;
      }
      fx.mesh.rotation.x += fx.spin.x * dt;
      fx.mesh.rotation.y += fx.spin.y * dt;
      fx.mesh.rotation.z += fx.spin.z * dt;
      (fx.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t * t) * 0.92;
      if (t >= 1) {
        this.overlayGroup.remove(fx.mesh);
        (fx.mesh.material as THREE.Material).dispose();
        this.leafClippings.splice(i, 1);
      }
    }
    // Animate glue bond pulses
    for (let i = this.gluePulses.length - 1; i >= 0; i--) {
      const fx = this.gluePulses[i];
      fx.age += dt;
      const t = Math.min(1, fx.age / fx.duration);
      const scale = 1 + t * 3.2;
      fx.mesh.scale.setScalar(scale);
      (fx.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
      if (t >= 1) {
        this.overlayGroup.remove(fx.mesh);
        fx.mesh.geometry.dispose();
        (fx.mesh.material as THREE.Material).dispose();
        this.gluePulses.splice(i, 1);
      }
    }

    // Subtle breathing animation on selection halo
    if (this.selectionHalo.visible) {
      const mat = this.selectionHalo.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.58 + 0.28 * Math.sin(elapsed * 4.0);
    }
  }

  public dispose(): void {
    const el = this.deps.domElement;
    el.removeEventListener('pointerdown', this.handlePointerDown);
    el.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerCancel);
    window.removeEventListener('keydown', this.handleKeyDown);
    this.leafClippingGeo.dispose();
    this.transformControls.dispose();
  }
}
