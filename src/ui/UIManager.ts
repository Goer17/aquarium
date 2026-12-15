import '../styles/ui.css';
import {
  DEFAULT_TANK_PRESET_ID,
  SUBSTRATE_DEFS,
  TANK_PRESETS,
  TANK_PRESET_LIST,
  type AppMode,
  type AppRuntimeStats,
  type BackdropMode,
  type CameraPreset,
  type CatalogItem,
  type FaunaSpeciesDef,
  type HardscapeAssetDef,
  type IUIModule,
  type MainLightConfig,
  type PlantCategory,
  type PlantSpeciesDef,
  type ShovelAction,
  type ShovelBrushConfig,
  type SlopePresetId,
  type SpawnedFauna,
  type SpotlightConfig,
  type SubstrateDef,
  type SubstrateTypeId,
  type TankPresetId,
  type TankSpec,
  type ToolMode,
} from '../types/aquarium';
import { UI_ICONS } from './Icons';
import {
  renderFaunaPreviewSvg,
  renderHardscapePreviewSvg,
  renderPlantPreviewSvg,
  renderSubstrateSwatchSvg,
  renderTankPresetSvg,
} from './PreviewIcons';

export type RightDrawerTabId =
  | 'tank'
  | 'substrate'
  | 'hardscape'
  | 'plants'
  | 'fauna'
  | 'lighting';

export type HardscapeFilterId =
  | 'all'
  | '青龙石'
  | '松皮石'
  | '火山石'
  | '特色石材'
  | '杜鹃根'
  | '流木/蜘蛛木';

export type FaunaSubFilterId =
  | 'all'
  | 'tetra'
  | 'danio_barb'
  | 'livebearer_cichlid'
  | 'bottom_algae'
  | 'shrimp'
  | 'other';

export interface PlantBrushConfig {
  multiClump: boolean;
  clumpCount: number;
  spreadRadius: number;
}

export interface AtmosphereSettings {
  causticsIntensity: number;
  tyndallIntensity: number;
  flowStrength: number;
}

export interface UICallbacks {
  // Top Header & Mode Bar
  onAppModeChange?: (mode: AppMode) => void;
  onToggleWater?: (targetFilled?: boolean) => void;
  onTimeAccelerationChange?: (speedMultiplier: number) => void;
  onCameraPresetChange?: (preset: CameraPreset) => void;
  onLoadShowcase?: () => void;
  onResetTank?: () => void;
  onImmersiveChange?: (immersive: boolean) => void;

  // Bottom Editing Toolbar, Shovel, Glue, Delete, Undo/Redo
  onToolModeChange?: (tool: ToolMode) => void;
  onShovelConfigChange?: (config: ShovelBrushConfig) => void;
  onApplySlopePreset?: (preset: SlopePresetId) => void;
  onDeleteSelected?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;

  // Tank & Backdrop
  onTankPresetChange?: (presetId: TankPresetId) => void;
  onBackdropChange?: (mode: BackdropMode, customFile?: File) => void;

  // Substrate
  onSubstrateChange?: (substrateId: SubstrateTypeId) => void;

  // Hardscape & Plants Catalog Placement / Drop / Custom GLTF
  onSelectCatalogItem?: (
    item: CatalogItem | null,
    options?: {
      multiClump?: boolean;
      clumpCount?: number;
      spreadRadius?: number;
      useGlue?: boolean;
    }
  ) => void;
  onQuickDropHardscape?: (assetId: string) => void;
  onImportCustomModel?: (file: File) => void;

  // Save / Export & Import Aquascape Archive (.aquascape.json)
  onExportScene?: () => void;
  onImportScene?: (file: File) => void | Promise<void>;
  onPlantBrushConfigChange?: (config: PlantBrushConfig) => void;

  // Fauna
  onSpawnFauna?: (speciesId: string, count: number) => void;
  onRemoveFaunaSpecies?: (speciesId: string) => void;
  onClearFauna?: () => void;

  // Lighting & Environment
  onMainLightChange?: (patch: Partial<MainLightConfig>) => void;
  onAddSpotlight?: () => SpotlightConfig | void;
  onUpdateSpotlight?: (id: string, patch: Partial<SpotlightConfig>) => void;
  onRemoveSpotlight?: (id: string) => void;
  onAtmosphereChange?: (opts: Partial<AtmosphereSettings>) => void;
}

export interface UIManagerOptions extends UICallbacks {
  container?: HTMLElement | string;
  hardscapeCatalog?: HardscapeAssetDef[];
  plantCatalog?: PlantSpeciesDef[];
  faunaCatalog?: FaunaSpeciesDef[];
  substrates?: SubstrateDef[];
  tankPresets?: TankSpec[];
  initialTankPreset?: TankPresetId;
  initialBackdrop?: BackdropMode;
  initialSubstrate?: SubstrateTypeId;
  initialMainLight?: MainLightConfig;
  initialSpotlights?: SpotlightConfig[];
  initialAtmosphere?: Partial<AtmosphereSettings>;
  callbacks?: UICallbacks;
}

/** Convert physical Kelvin temperature (3000K..10000K) to hex RGB */
export function kelvinToHex(kelvin: number): string {
  const temp = Math.max(1500, Math.min(15000, kelvin)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const toHex = (n: number) => clampByte(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Classify 60+ Fauna species cleanly into 6 ergonomic sub-filter groups */
function classifyFaunaSubgroup(sp: FaunaSpeciesDef): Exclude<FaunaSubFilterId, 'all'> {
  if (sp.category === 'shrimp') return 'shrimp';
  if (sp.category === 'other') return 'other';

  const meta = (sp as unknown as Record<string, unknown>);
  const hint = `${meta.subcategory ?? ''} ${meta.group ?? ''} ${sp.id} ${sp.name} ${sp.scientificName ?? ''} ${sp.habitTag}`.toLowerCase();

  if (/鼠|精灵|胡子|异型|飞狐|青苔|鳅|cory|oto|pleco|loach|kuhli|sae|除藻|吸附/.test(hint)) {
    return 'bottom_algae';
  }
  if (/斑马|白云金丝|虎皮|三角灯|银河|火翅|danio|barb|rasbora|minnow/.test(hint)) {
    return 'danio_barb';
  }
  if (/孔雀|剑尾|米奇|玛丽|斗鱼|马甲|丽丽|神仙|燕鱼|七彩|凤凰|短鲷|guppy|sword|platy|molly|betta|gourami|angel|discus|ram|cichlid/.test(hint)) {
    return 'livebearer_cichlid';
  }
  return 'tetra';
}

/** Classify 30+ Hardscape assets into the 6 filter pills */
function matchesHardscapeFilter(item: HardscapeAssetDef, filter: HardscapeFilterId): boolean {
  if (filter === 'all') return true;
  if (item.subcategory === filter) return true;

  const text = `${item.id} ${item.name} ${item.subcategory ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
  switch (filter) {
    case '青龙石':
      return /青龙|seiryu/.test(text);
    case '松皮石':
      return /松皮|ohko|dragon/.test(text);
    case '火山石':
      return /火山|lava/.test(text);
    case '特色石材':
      return item.category === 'rock' && !/青龙|seiryu|松皮|ohko|dragon|火山|lava/.test(text);
    case '杜鹃根':
      return /杜鹃|azalea/.test(text);
    case '流木/蜘蛛木':
      return item.category === 'driftwood' && !/杜鹃|azalea/.test(text);
    default:
      return true;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class UIManager implements IUIModule {
  private rootEl: HTMLElement;
  private cb: UICallbacks;

  // Catalogs
  private tankPresets: TankSpec[];
  private substrates: SubstrateDef[];
  private hardscapeCatalog: HardscapeAssetDef[];
  private plantCatalog: PlantSpeciesDef[];
  private faunaCatalog: FaunaSpeciesDef[];

  // Active Studio State
  private appMode: AppMode = 'scape';
  private toolMode: ToolMode = 'move';
  private cameraPreset: CameraPreset = 'iso45';
  private activeTab: RightDrawerTabId = 'hardscape';
  private drawerCollapsed = false;
  private immersive = false;

  // Tank & Substrate State
  private activeTankPresetId: TankPresetId;
  private activeBackdrop: BackdropMode;
  private customBackdropThumbUrl: string | null = null;
  private activeSubstrateId: SubstrateTypeId;

  // Water & Growth State
  private waterFilled = false;
  private waterPercent = 0;
  private timeSpeed = 0;
  private simulatedGrowthDays = 0;
  private lastGrowthTickMs = performance.now();

  // Editing Tool Configurations
  private activeCatalogItem: CatalogItem | null = null;
  private shovelConfig: ShovelBrushConfig = {
    action: 'raise',
    radius: 0.9,
    strength: 0.45,
  };
  private plantBrush: PlantBrushConfig = {
    multiClump: false,
    clumpCount: 5,
    spreadRadius: 0.42,
  };

  // Search & Sub-tab Filters
  private hardscapeFilter: HardscapeFilterId = 'all';
  private hardscapeSearch = '';
  private plantSubTab: PlantCategory = 'foreground';
  private plantSearch = '';
  private faunaSubFilter: FaunaSubFilterId = 'all';
  private faunaSearch = '';

  // Fauna Population Counts
  private faunaCountsBySpecies = new Map<string, number>();

  // Lighting & Atmosphere State
  private mainLight: MainLightConfig;
  private spotlights: SpotlightConfig[] = [];
  private atmosphere: AtmosphereSettings = {
    causticsIntensity: 1.0,
    tyndallIntensity: 1.0,
    flowStrength: 1.0,
  };

  // Runtime Stats
  private stats: AppRuntimeStats = {
    fps: 60,
    hardscapeCount: 0,
    plantCount: 0,
    faunaCount: 0,
    waterPercent: 0,
    waterFilled: false,
    timeSpeed: 0,
    canUndo: false,
    canRedo: false,
    selectedUid: null,
    selectedKind: null,
    selectedLabel: null,
  };

  // Persistent DOM references
  private topbarEl!: HTMLElement;
  private telemetryEl!: HTMLElement;
  private bottomClusterEl!: HTMLElement;
  private subbarSlotEl!: HTMLElement;
  private bottomDockEl!: HTMLElement;
  private rightDrawerEl!: HTMLElement;
  private tabsNavEl!: HTMLElement;
  private drawerBodyEl!: HTMLElement;
  private immersiveRestoreEl!: HTMLElement;
  private toastStackEl!: HTMLElement;

  // Hidden file inputs
  private backdropFileInput!: HTMLInputElement;
  private gltfFileInput!: HTMLInputElement;
  private sceneFileInput!: HTMLInputElement;

  private boundKeyHandler: (e: KeyboardEvent) => void;

  constructor(options: UIManagerOptions = {}) {
    if (typeof options.container === 'string') {
      const found = document.querySelector<HTMLElement>(options.container);
      this.rootEl = found ?? this.ensureDefaultRoot();
    } else if (options.container instanceof HTMLElement) {
      this.rootEl = options.container;
    } else {
      this.rootEl = this.ensureDefaultRoot();
    }

    this.cb = { ...options, ...(options.callbacks ?? {}) };

    this.tankPresets = options.tankPresets?.length ? options.tankPresets : TANK_PRESET_LIST;
    this.substrates = options.substrates?.length ? options.substrates : SUBSTRATE_DEFS;
    this.hardscapeCatalog = options.hardscapeCatalog ?? [];
    this.plantCatalog = options.plantCatalog ?? [];
    this.faunaCatalog = options.faunaCatalog ?? [];

    this.activeTankPresetId = options.initialTankPreset ?? DEFAULT_TANK_PRESET_ID;
    this.activeBackdrop = options.initialBackdrop ?? 'transparent';
    this.activeSubstrateId = options.initialSubstrate ?? 'aqua_soil';

    this.mainLight = options.initialMainLight
      ? { ...options.initialMainLight }
      : {
          enabled: true,
          intensity: 1.35,
          colorTempK: 6500,
          colorHex: '#f5faff',
          useCustomColor: false,
          fixtureHeight: 0.85,
        };

    if (options.initialSpotlights) {
      this.spotlights = options.initialSpotlights.map((s) => ({ ...s }));
    }
    if (options.initialAtmosphere) {
      this.atmosphere = { ...this.atmosphere, ...options.initialAtmosphere };
    }

    // Default to tank tab if catalogs aren't populated yet, otherwise hardscape
    if (this.hardscapeCatalog.length === 0 && this.plantCatalog.length === 0) {
      this.activeTab = 'tank';
    }

    this.buildShell();
    this.renderTopbar();
    this.renderTelemetry();
    this.renderBottomCluster();
    this.renderTabsNav();
    this.renderActiveDrawerTab();

    this.boundKeyHandler = (e: KeyboardEvent) => this.handleGlobalKeyDown(e);
    window.addEventListener('keydown', this.boundKeyHandler);
  }

  private ensureDefaultRoot(): HTMLElement {
    let el = document.getElementById('ui-root');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ui-root';
      document.body.appendChild(el);
    }
    return el;
  }

  /** Stop pointer/wheel/touch events on UI panels from leaking into the 3D canvas */
  private isolatePanelEvents(el: HTMLElement): void {
    const stop = (e: Event) => e.stopPropagation();
    const events = [
      'pointerdown',
      'mousedown',
      'mouseup',
      'wheel',
      'touchstart',
      'touchmove',
      'dblclick',
      'contextmenu',
    ];
    for (const evt of events) {
      el.addEventListener(evt, stop);
    }
  }

  /** Stop keyboard shortcuts while user is typing in search/number inputs */
  private isolateInputKeys(inputEl: HTMLElement, onEscape?: () => void): void {
    inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onEscape?.();
        (inputEl as HTMLInputElement).blur();
      }
      e.stopPropagation();
    });
    inputEl.addEventListener('keyup', (e: KeyboardEvent) => e.stopPropagation());
  }

  private buildShell(): void {
    this.rootEl.innerHTML = '';
    this.rootEl.classList.remove('aq-drawer-collapsed', 'aq-ui-immersive');

    // Hidden file upload inputs
    this.backdropFileInput = document.createElement('input');
    this.backdropFileInput.type = 'file';
    this.backdropFileInput.accept = 'image/*';
    this.backdropFileInput.className = 'aq-hidden';
    this.backdropFileInput.addEventListener('change', () => {
      const file = this.backdropFileInput.files?.[0];
      if (!file) return;
      if (this.customBackdropThumbUrl) {
        URL.revokeObjectURL(this.customBackdropThumbUrl);
      }
      this.customBackdropThumbUrl = URL.createObjectURL(file);
      this.activeBackdrop = 'custom';
      this.cb.onBackdropChange?.('custom', file);
      this.showToast(`已载入自定义背板图：${file.name}`, 'success');
      if (this.activeTab === 'tank') this.renderActiveDrawerTab();
      this.backdropFileInput.value = '';
    });

    this.sceneFileInput = document.createElement('input');
    this.sceneFileInput.type = 'file';
    this.sceneFileInput.accept = '.aquascape.json,.json,application/json';
    this.sceneFileInput.className = 'aq-hidden';
    this.sceneFileInput.addEventListener('change', () => {
      const file = this.sceneFileInput.files?.[0];
      // Reset immediately so the same archive can be re-imported repeatedly
      this.sceneFileInput.value = '';
      if (!file) return;
      this.handleSceneFileImport(file);
    });

    this.gltfFileInput = document.createElement('input');
    this.gltfFileInput.type = 'file';
    this.gltfFileInput.accept = '.glb,.gltf';
    this.gltfFileInput.className = 'aq-hidden';
    this.gltfFileInput.addEventListener('change', () => {
      const file = this.gltfFileInput.files?.[0];
      if (!file) return;
      this.cb.onImportCustomModel?.(file);
      this.showToast(`正在导入 3D 硬景模型：${file.name}`, 'info');
      this.gltfFileInput.value = '';
    });

    // 1. Top Header Bar
    this.topbarEl = document.createElement('header');
    this.topbarEl.className = 'aq-topbar aq-interactive';
    this.isolatePanelEvents(this.topbarEl);

    // Telemetry Bar
    this.telemetryEl = document.createElement('div');
    this.telemetryEl.className = 'aq-telemetry-bar aq-interactive';
    this.isolatePanelEvents(this.telemetryEl);

    // 2. Bottom Editing Cluster
    this.bottomClusterEl = document.createElement('div');
    this.bottomClusterEl.className = 'aq-bottom-cluster aq-interactive';
    this.isolatePanelEvents(this.bottomClusterEl);

    this.subbarSlotEl = document.createElement('div');
    this.subbarSlotEl.style.display = 'flex';
    this.subbarSlotEl.style.flexDirection = 'column';
    this.subbarSlotEl.style.alignItems = 'center';
    this.subbarSlotEl.style.gap = '6px';

    this.bottomDockEl = document.createElement('div');
    this.bottomDockEl.className = 'aq-bottom-dock';
    this.bottomClusterEl.append(this.subbarSlotEl, this.bottomDockEl);

    // 3. Collapsible Right Panel
    this.rightDrawerEl = document.createElement('aside');
    this.rightDrawerEl.className = 'aq-right-drawer aq-interactive';
    this.isolatePanelEvents(this.rightDrawerEl);

    const handleBtn = document.createElement('button');
    handleBtn.type = 'button';
    handleBtn.className = 'aq-drawer-handle';
    handleBtn.title = '收起 / 展开右侧造景物品栏';
    handleBtn.innerHTML = `${UI_ICONS.chevronRight}<span class="aq-drawer-handle-text">面板</span>`;
    handleBtn.addEventListener('click', () => {
      this.setDrawerCollapsed(!this.drawerCollapsed);
    });

    this.tabsNavEl = document.createElement('nav');
    this.tabsNavEl.className = 'aq-tabs-nav';

    this.drawerBodyEl = document.createElement('div');
    this.drawerBodyEl.className = 'aq-drawer-body aq-scroll';

    this.rightDrawerEl.append(handleBtn, this.tabsNavEl, this.drawerBodyEl);

    // 4. Immersive Restore Pill
    this.immersiveRestoreEl = document.createElement('div');
    this.immersiveRestoreEl.className = 'aq-immersive-restore aq-interactive';
    this.isolatePanelEvents(this.immersiveRestoreEl);
    this.immersiveRestoreEl.innerHTML = `
      <button type="button" class="aq-btn aqua" id="aq-exit-immersive-btn">
        ${UI_ICONS.exitFullscreen}
        <span>退出沉浸观赏 (Esc)</span>
      </button>
    `;
    this.immersiveRestoreEl
      .querySelector('#aq-exit-immersive-btn')
      ?.addEventListener('click', () => this.setImmersive(false));

    // 5. Toast Stack
    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'aq-toast-stack';

    this.rootEl.append(
      this.backdropFileInput,
      this.gltfFileInput,
      this.sceneFileInput,
      this.topbarEl,
      this.telemetryEl,
      this.bottomClusterEl,
      this.rightDrawerEl,
      this.immersiveRestoreEl,
      this.toastStackEl
    );
  }

  private handleGlobalKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (this.immersive) {
        this.setImmersive(false);
        return;
      }
      if (this.activeCatalogItem) {
        this.setActiveCatalogItem(null);
        this.cb.onSelectCatalogItem?.(null);
        this.showToast('已取消物品放置', 'info');
      }
    }
  }

  /* ==========================================================================
   * 1. TOP HEADER & TELEMETRY RENDERING
   * ======================================================================== */

  private renderTopbar(): void {
    const waterPctRound = Math.round(this.waterPercent);
    const waterLabel = this.waterFilled
      ? waterPctRound < 96
        ? '注水中...'
        : '排空水体'
      : waterPctRound > 4
        ? '排空中...'
        : '一键注水';

    const speedClass =
      this.timeSpeed >= 15 ? 'speed-20x' : this.timeSpeed >= 2 ? 'speed-5x' : '';
    const activeSpeedNorm = this.timeSpeed >= 15 ? 20 : this.timeSpeed >= 2 ? 5 : 0;

    this.topbarEl.innerHTML = `
      <!-- Brand -->
      <div class="aq-brand-group">
        <div class="aq-brand-logo">${UI_ICONS.brandLogo}</div>
        <div class="aq-brand-title-wrap">
          <div class="aq-brand-title">3D 生态鱼缸造景沙盒</div>
          <div class="aq-brand-sub">NATURE AQUARIUM STUDIO</div>
        </div>
      </div>

      <!-- Center Controls: Mode Switch + Water Fill + Time Accel + Camera Presets -->
      <div class="aq-topbar-center">
        <!-- Segmented Mode Switch -->
        <div class="aq-segmented" role="tablist" aria-label="模式切换">
          <button type="button" class="aq-seg-btn ${this.appMode === 'scape' ? 'active' : ''}" data-app-mode="scape" title="干景/水下自由编辑与地形塑形">
            ${UI_ICONS.scapeMode}
            <span>造景模式</span>
          </button>
          <button type="button" class="aq-seg-btn ${this.appMode === 'view' ? 'active' : ''}" data-app-mode="view" title="纯净注水生态观赏模式">
            ${UI_ICONS.viewMode}
            <span>注水观赏模式</span>
          </button>
        </div>

        <!-- One-Click Water Fill / Drain -->
        <button type="button" class="aq-btn aq-water-btn" id="aq-btn-water-toggle" title="一键平滑注水 / 排空水体，激活水面波纹、焦散与丁达尔光束">
          <div class="aq-water-fill-bg" id="aq-water-fill-bg" style="height: ${Math.max(0, Math.min(100, waterPctRound))}%"></div>
          <span class="aq-water-btn-content">
            ${this.waterFilled ? UI_ICONS.waterDrain : UI_ICONS.waterDrop}
            <span id="aq-water-btn-label">${waterLabel}</span>
            <span class="aq-water-pct" id="aq-water-btn-pct">${waterPctRound}%</span>
          </span>
        </button>

        <!-- Time Acceleration Growth Switch -->
        <div class="aq-time-group ${speedClass}" id="aq-time-group" title="时间加速生长：观察前景草匍匐成坪、后景草向水面拔高并泛红发色">
          <span class="aq-leaf-indicator">${UI_ICONS.leafPulse}</span>
          <span class="aq-time-label">时间加速生长</span>
          <button type="button" class="aq-speed-btn ${activeSpeedNorm === 0 ? 'active' : ''}" data-speed="0">关</button>
          <button type="button" class="aq-speed-btn ${activeSpeedNorm === 5 ? 'active' : ''}" data-speed="5">5x</button>
          <button type="button" class="aq-speed-btn ${activeSpeedNorm === 20 ? 'active' : ''}" data-speed="20">20x</button>
        </div>

        <!-- Camera Presets -->
        <div class="aq-cam-group" aria-label="预设机位">
          <button type="button" class="aq-cam-btn ${this.cameraPreset === 'front' ? 'active' : ''}" data-cam="front" title="正视主观赏面 (Front)">
            ${UI_ICONS.camFront}<span>正视</span>
          </button>
          <button type="button" class="aq-cam-btn ${this.cameraPreset === 'top' ? 'active' : ''}" data-cam="top" title="俯视造景构图 (Top)">
            ${UI_ICONS.camTop}<span>俯视</span>
          </button>
          <button type="button" class="aq-cam-btn ${this.cameraPreset === 'iso45' ? 'active' : ''}" data-cam="iso45" title="45° 经典黄金赏景视角 (45° Scenic)">
            ${UI_ICONS.camIso}<span>45° 赏景</span>
          </button>
        </div>
      </div>

      <!-- Right Quick Actions -->
      <div class="aq-topbar-right">
        <button type="button" class="aq-btn primary" id="aq-btn-showcase" title="一键生成大师级自然水草造景示范缸">
          ${UI_ICONS.sparkles}
          <span>示范草缸</span>
        </button>
        <button type="button" class="aq-btn danger-ghost" id="aq-btn-reset" title="清空硬景、水草与生物重新造景">
          ${UI_ICONS.resetTrash}
          <span>清空重造</span>
        </button>
        <div class="aq-divider-v"></div>
        <button type="button" class="aq-btn aqua" id="aq-btn-export-scene" title="导出当前鱼缸造景、灯光与生物为存档文件 (.aquascape.json)">
          ${UI_ICONS.download}
          <span>保存存档</span>
        </button>
        <button type="button" class="aq-btn" id="aq-btn-import-scene" title="导入本地鱼缸造景与生物存档文件 (.aquascape.json)，也可直接将文件拖入窗口">
          ${UI_ICONS.folderOpen}
          <span>导入存档</span>
        </button>
        <div class="aq-divider-v"></div>
        <button type="button" class="aq-btn" id="aq-btn-immersive" title="隐藏全部 UI 界面进入纯净全屏沉浸观赏 (Esc 恢复)">
          ${UI_ICONS.fullscreen}
          <span>沉浸观赏</span>
        </button>
      </div>
    `;

    // Bind Mode Switch
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-app-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.appMode as AppMode;
        if (mode && mode !== this.appMode) {
          this.setAppMode(mode);
          this.cb.onAppModeChange?.(mode);
        }
      });
    });

    // Bind Water Fill / Drain
    this.topbarEl.querySelector('#aq-btn-water-toggle')?.addEventListener('click', () => {
      const next = !this.waterFilled;
      this.waterFilled = next;
      this.cb.onToggleWater?.(next);
      this.updateWaterButtonDOM();
    });

    // Bind Time Acceleration
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number(btn.dataset.speed ?? 0);
        this.setTimeAcceleration(spd);
        this.cb.onTimeAccelerationChange?.(spd);
        if (spd > 0) {
          this.showToast(`已开启 ${spd}x 时间加速生长：水草正在蔓延发色`, 'success');
        }
      });
    });

    // Bind Camera Presets
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.cam as CameraPreset;
        this.setCameraPreset(preset);
        this.cb.onCameraPresetChange?.(preset);
      });
    });

    // Bind Quick Actions
    this.topbarEl.querySelector('#aq-btn-showcase')?.addEventListener('click', () => {
      this.cb.onLoadShowcase?.();
      this.showToast('已载入自然水草示范造景缸', 'success');
    });

    this.topbarEl.querySelector('#aq-btn-reset')?.addEventListener('click', () => {
      this.simulatedGrowthDays = 0;
      this.faunaCountsBySpecies.clear();
      this.setActiveCatalogItem(null);
      this.cb.onResetTank?.();
      this.renderTelemetry();
      if (this.activeTab === 'fauna') this.renderActiveDrawerTab();
      this.showToast('已清空鱼缸，可重新开始造景', 'warn');
    });

    this.topbarEl.querySelector('#aq-btn-immersive')?.addEventListener('click', () => {
      this.setImmersive(true);
    });

    this.topbarEl.querySelector('#aq-btn-export-scene')?.addEventListener('click', () => {
      this.triggerExportScene();
    });

    this.topbarEl.querySelector('#aq-btn-import-scene')?.addEventListener('click', () => {
      this.openImportSceneDialog();
    });
  }

  /* ==========================================================================
   * SAVE / EXPORT & IMPORT AQUASCAPE ARCHIVE (.aquascape.json)
   * ======================================================================== */

  private triggerExportScene(): void {
    if (!this.cb.onExportScene) {
      this.showToast('存档导出功能尚未接入', 'warn');
      return;
    }
    try {
      this.cb.onExportScene();
    } catch (err) {
      console.error('[UIManager] onExportScene failed', err);
      this.showToast('导出存档失败，请重试', 'warn');
    }
  }

  /** Open the hidden file picker for `.aquascape.json` archives */
  public openImportSceneDialog(): void {
    if (!this.cb.onImportScene) {
      this.showToast('存档导入功能尚未接入', 'warn');
      return;
    }
    this.sceneFileInput.click();
  }

  private handleSceneFileImport(file: File): void {
    if (!this.cb.onImportScene) return;
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      this.showToast(`不支持的文件类型：${file.name}（请选择 .aquascape.json）`, 'warn');
      return;
    }
    try {
      const result = this.cb.onImportScene(file);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch((err: unknown) => {
          console.error('[UIManager] onImportScene failed', err);
          this.showToast('导入存档失败：文件已损坏或格式不正确', 'warn');
        });
      }
    } catch (err) {
      console.error('[UIManager] onImportScene failed', err);
      this.showToast('导入存档失败：文件已损坏或格式不正确', 'warn');
    }
  }

  private updateWaterButtonDOM(): void {
    const fillBg = this.topbarEl.querySelector<HTMLElement>('#aq-water-fill-bg');
    const labelEl = this.topbarEl.querySelector<HTMLElement>('#aq-water-btn-label');
    const pctEl = this.topbarEl.querySelector<HTMLElement>('#aq-water-btn-pct');
    const pct = Math.max(0, Math.min(100, Math.round(this.waterPercent)));

    if (fillBg) fillBg.style.height = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (labelEl) {
      labelEl.textContent = this.waterFilled
        ? pct < 96
          ? '注水中...'
          : '排空水体'
        : pct > 4
          ? '排空中...'
          : '一键注水';
    }
  }

  private renderTelemetry(): void {
    const fps = Math.max(0, Math.round(this.stats.fps || 60));
    const lowFps = fps < 28;
    const tankSpec = TANK_PRESETS[this.activeTankPresetId] ?? TANK_PRESETS['80'];

    this.telemetryEl.innerHTML = `
      <span class="aq-stat-chip" title="实时渲染帧率">
        <span class="aq-stat-dot ${lowFps ? 'warn' : ''}"></span>
        <strong id="aq-stat-fps">${fps}</strong> FPS
      </span>
      <span class="aq-stat-sep">·</span>
      <span class="aq-stat-chip" title="当前鱼缸规格">
        <strong id="aq-stat-tank">${escapeHtml(tankSpec.label)}</strong>
      </span>
      <span class="aq-stat-sep">·</span>
      <span class="aq-stat-chip">硬景 <strong id="aq-stat-hard">${this.stats.hardscapeCount}</strong></span>
      <span class="aq-stat-sep">·</span>
      <span class="aq-stat-chip">水草 <strong id="aq-stat-plant">${this.stats.plantCount}</strong></span>
      <span class="aq-stat-sep">·</span>
      <span class="aq-stat-chip">生物 <strong id="aq-stat-fauna">${this.stats.faunaCount}</strong></span>
      <span class="aq-stat-sep">·</span>
      <span class="aq-stat-chip">水位 <strong id="aq-stat-water">${Math.round(this.waterPercent)}%</strong></span>
      <span class="aq-stat-sep">·</span>
      <span class="aq-stat-chip" title="累计生态生长模拟周期">生长 <strong id="aq-stat-growth">${this.simulatedGrowthDays.toFixed(1)}天</strong></span>
    `;
  }

  /* ==========================================================================
   * 2. BOTTOM FLOATING EDITING TOOLBAR & CONTEXTUAL SUB-BARS
   * ======================================================================== */

  private renderBottomCluster(): void {
    this.renderSubbar();
    this.renderBottomDock();
  }

  private renderSubbar(): void {
    this.subbarSlotEl.innerHTML = '';
    if (this.appMode === 'view') return;

    // 1) Shovel Contextual Floating Sub-Bar
    if (this.toolMode === 'shovel') {
      const shovelBar = document.createElement('div');
      shovelBar.className = 'aq-subbar';
      shovelBar.innerHTML = `
        <span class="aq-subbar-label">${UI_ICONS.toolShovel} 铲子地形塑形</span>
        <div class="aq-segmented">
          <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'raise' ? 'active' : ''}" data-shovel-act="raise">抬高</button>
          <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'lower' ? 'active' : ''}" data-shovel-act="lower">压低</button>
          <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'smooth' ? 'active' : ''}" data-shovel-act="smooth">抹平</button>
        </div>
        <label class="aq-inline-slider">
          <span>笔刷半径</span>
          <input type="range" class="aq-slider" id="aq-sub-radius" min="0.25" max="2.5" step="0.05" value="${this.shovelConfig.radius}" />
          <span id="aq-sub-radius-val">${Math.round(this.shovelConfig.radius * 10)}cm</span>
        </label>
        <label class="aq-inline-slider">
          <span>力度</span>
          <input type="range" class="aq-slider" id="aq-sub-strength" min="0.05" max="1.0" step="0.05" value="${this.shovelConfig.strength}" />
          <span id="aq-sub-strength-val">${Math.round(this.shovelConfig.strength * 100)}%</span>
        </label>
        <div class="aq-divider-v"></div>
        <div class="aq-glue-quick-chips">
          <button type="button" class="aq-mini-chip" data-slope="front_low_back_high" title="经典前低后高景深坡度">前低后高坡度</button>
          <button type="button" class="aq-mini-chip" data-slope="island_center" title="中央岛式隆起构图">中央岛式</button>
          <button type="button" class="aq-mini-chip" data-slope="flat" title="抚平全部底砂">抚平</button>
        </div>
      `;

      shovelBar.querySelectorAll<HTMLButtonElement>('[data-shovel-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.shovelConfig.action = btn.dataset.shovelAct as ShovelAction;
          this.cb.onShovelConfigChange?.({ ...this.shovelConfig });
          this.renderSubbar();
          if (this.activeTab === 'substrate') this.renderActiveDrawerTab();
        });
      });

      const radSlider = shovelBar.querySelector<HTMLInputElement>('#aq-sub-radius');
      const radVal = shovelBar.querySelector<HTMLElement>('#aq-sub-radius-val');
      radSlider?.addEventListener('input', () => {
        this.shovelConfig.radius = parseFloat(radSlider.value);
        if (radVal) radVal.textContent = `${Math.round(this.shovelConfig.radius * 10)}cm`;
        this.cb.onShovelConfigChange?.({ ...this.shovelConfig });
      });

      const strSlider = shovelBar.querySelector<HTMLInputElement>('#aq-sub-strength');
      const strVal = shovelBar.querySelector<HTMLElement>('#aq-sub-strength-val');
      strSlider?.addEventListener('input', () => {
        this.shovelConfig.strength = parseFloat(strSlider.value);
        if (strVal) strVal.textContent = `${Math.round(this.shovelConfig.strength * 100)}%`;
        this.cb.onShovelConfigChange?.({ ...this.shovelConfig });
      });

      shovelBar.querySelectorAll<HTMLButtonElement>('[data-slope]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = btn.dataset.slope as SlopePresetId;
          this.cb.onApplySlopePreset?.(preset);
          this.showToast('已应用底床坡度预设', 'success');
        });
      });

      this.subbarSlotEl.appendChild(shovelBar);
    }

    // 2) Aquascape Glue Contextual Helper Banner
    if (this.toolMode === 'glue') {
      const glueBanner = document.createElement('div');
      glueBanner.className = 'aq-subbar aq-glue-banner';

      const epiphyteCandidates = this.getQuickGlueCandidates();
      const currentName = this.activeCatalogItem?.canGlue
        ? this.activeCatalogItem.name
        : '未选定（请从下方或水草/硬景栏点选附生水草或小添石）';

      glueBanner.innerHTML = `
        <span class="aq-subbar-label" style="color: var(--aq-aqua-400)">
          ${UI_ICONS.toolGlue}
          <span>造景胶：点击水草或小石块粘合固定在石头/沉木表面</span>
        </span>
        <span class="aq-glue-selected-pill">当前粘合：${escapeHtml(currentName)}</span>
        ${
          epiphyteCandidates.length > 0
            ? `<div class="aq-glue-quick-chips">
                ${epiphyteCandidates
                  .map(
                    (c) =>
                      `<button type="button" class="aq-mini-chip ${this.activeCatalogItem?.id === c.id ? 'active' : ''}" data-quick-glue="${escapeHtml(c.id)}" data-quick-glue-type="${c.type}">${escapeHtml(c.name)}</button>`
                  )
                  .join('')}
              </div>`
            : ''
        }
      `;

      glueBanner.querySelectorAll<HTMLButtonElement>('[data-quick-glue]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.quickGlue!;
          const type = btn.dataset.quickGlueType as 'plant' | 'hardscape';
          const cand = epiphyteCandidates.find((c) => c.id === id && c.type === type);
          if (cand) {
            this.activeCatalogItem = cand;
            this.cb.onSelectCatalogItem?.(cand, { useGlue: true });
            this.renderSubbar();
            if (this.activeTab === 'plants' || this.activeTab === 'hardscape') {
              this.refreshArmedCardsInDOM();
            }
          }
        });
      });

      this.subbarSlotEl.appendChild(glueBanner);
    }

    // 3) Active Placement Indicator Pill (when placing standard hardscape or plant)
    if (this.activeCatalogItem && this.toolMode !== 'glue') {
      const placeBar = document.createElement('div');
      placeBar.className = 'aq-subbar';
      const modeDesc =
        this.activeCatalogItem.type === 'plant' && this.plantBrush.multiClump
          ? `丛植密种 (${this.plantBrush.clumpCount}株/次)`
          : '点击缸内位置摆放';
      placeBar.innerHTML = `
        <span class="aq-subbar-label">正在放置：${escapeHtml(this.activeCatalogItem.name)}</span>
        <span style="font-size:11px; color:var(--aq-text-secondary)">${modeDesc} · 右键或 Esc 退出放置</span>
        <button type="button" class="aq-mini-chip" id="aq-cancel-place-btn">取消放置</button>
      `;
      placeBar.querySelector('#aq-cancel-place-btn')?.addEventListener('click', () => {
        this.setActiveCatalogItem(null);
        this.cb.onSelectCatalogItem?.(null);
      });
      this.subbarSlotEl.appendChild(placeBar);
    } else if (this.stats.selectedLabel && this.toolMode !== 'shovel' && this.toolMode !== 'glue') {
      const selBar = document.createElement('div');
      selBar.className = 'aq-subbar';
      selBar.innerHTML = `
        <span style="font-size:11.5px; color:var(--aq-text-secondary)">当前选中：<strong style="color:var(--aq-emerald-400)">${escapeHtml(this.stats.selectedLabel)}</strong></span>
        <button type="button" class="aq-mini-chip" id="aq-sub-del-sel" style="color:#fda4af; border-color:rgba(251,113,133,0.35)">删除选中</button>
      `;
      selBar.querySelector('#aq-sub-del-sel')?.addEventListener('click', () => {
        this.cb.onDeleteSelected?.();
      });
      this.subbarSlotEl.appendChild(selBar);
    }
  }

  private getQuickGlueCandidates(): CatalogItem[] {
    const out: CatalogItem[] = [];
    for (const p of this.plantCatalog) {
      if (p.canGlue || p.epiphyte) {
        out.push({ type: 'plant', id: p.id, name: p.name, category: p.category, canGlue: true });
        if (out.length >= 4) break;
      }
    }
    for (const h of this.hardscapeCatalog) {
      if (h.canGlue) {
        out.push({ type: 'hardscape', id: h.id, name: h.name, category: h.category, canGlue: true });
        break;
      }
    }
    return out;
  }

  private renderBottomDock(): void {
    if (this.appMode === 'view') {
      this.bottomDockEl.classList.add('view-minimized');
      this.bottomDockEl.innerHTML = `
        <span style="font-size:11.5px; color:var(--aq-aqua-400); display:inline-flex; align-items:center; gap:5px; padding:0 4px;">
          ${UI_ICONS.viewMode}
          <span class="aq-view-pill-label">注水生态观赏中</span>
        </span>
        <button type="button" class="aq-mini-chip" id="aq-back-to-scape-btn">切回造景工具栏</button>
      `;
      this.bottomDockEl.querySelector('#aq-back-to-scape-btn')?.addEventListener('click', () => {
        this.setAppMode('scape');
        this.cb.onAppModeChange?.('scape');
      });
      return;
    }

    this.bottomDockEl.classList.remove('view-minimized');
    const isMoveActive = this.toolMode === 'move' || this.toolMode === 'select';

    this.bottomDockEl.innerHTML = `
      <button type="button" class="aq-tool-btn ${isMoveActive ? 'active' : ''}" data-tool="move" title="选择与平移移动物体 (快捷键 W)">
        ${UI_ICONS.toolMove}<span>选择/移动</span><kbd class="aq-kbd">W</kbd>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'rotate' ? 'active' : ''}" data-tool="rotate" title="旋转选中硬景或水草角度 (快捷键 E)">
        ${UI_ICONS.toolRotate}<span>旋转</span><kbd class="aq-kbd">E</kbd>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'scale' ? 'active' : ''}" data-tool="scale" title="等比缩放选中硬景或水草尺寸 (快捷键 R)">
        ${UI_ICONS.toolScale}<span>缩放</span><kbd class="aq-kbd">R</kbd>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'shovel' ? 'active' : ''}" data-tool="shovel" title="铲子底砂塑形：拖拽抬高、压低或抹平底床坡度 (快捷键 S)">
        ${UI_ICONS.toolShovel}<span>铲子</span><kbd class="aq-kbd">S</kbd>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'glue' ? 'active' : ''}" data-tool="glue" title="造景胶：将莫斯、水榕、辣椒榕或小石块粘合固定在石头/沉木表面 (快捷键 G)">
        ${UI_ICONS.toolGlue}<span>造景胶</span><kbd class="aq-kbd">G</kbd>
      </button>
      <div class="aq-divider-v"></div>
      <button type="button" class="aq-tool-btn danger ${this.toolMode === 'delete' ? 'active' : ''}" id="aq-tool-delete" title="删除当前选中对象或切换点击删除模式 (Delete)">
        ${UI_ICONS.toolDelete}<span>删除选中</span><kbd class="aq-kbd">Del</kbd>
      </button>
      <div class="aq-divider-v"></div>
      <button type="button" class="aq-tool-btn" id="aq-tool-undo" ${this.stats.canUndo ? '' : 'disabled'} title="撤销上一步造景操作 (Ctrl/Cmd + Z)">
        ${UI_ICONS.undo}<span>撤销</span>
      </button>
      <button type="button" class="aq-tool-btn" id="aq-tool-redo" ${this.stats.canRedo ? '' : 'disabled'} title="重做造景操作 (Ctrl/Cmd + Shift + Z)">
        ${UI_ICONS.redo}<span>重做</span>
      </button>
    `;

    this.bottomDockEl.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTool = btn.dataset.tool as ToolMode;
        if (nextTool === 'shovel' && this.activeCatalogItem) {
          this.activeCatalogItem = null;
          this.cb.onSelectCatalogItem?.(null);
        }
        if (nextTool === 'glue' && (!this.activeCatalogItem || !this.activeCatalogItem.canGlue)) {
          const firstGlue = this.getQuickGlueCandidates()[0] ?? null;
          if (firstGlue) {
            this.activeCatalogItem = firstGlue;
            this.cb.onSelectCatalogItem?.(firstGlue, { useGlue: true });
          }
        }
        this.setToolMode(nextTool);
        this.cb.onToolModeChange?.(nextTool);
      });
    });

    this.bottomDockEl.querySelector('#aq-tool-delete')?.addEventListener('click', () => {
      if (this.stats.selectedUid) {
        this.cb.onDeleteSelected?.();
      } else {
        const nextTool: ToolMode = this.toolMode === 'delete' ? 'move' : 'delete';
        this.setToolMode(nextTool);
        this.cb.onToolModeChange?.(nextTool);
      }
    });

    this.bottomDockEl.querySelector('#aq-tool-undo')?.addEventListener('click', () => {
      this.cb.onUndo?.();
    });

    this.bottomDockEl.querySelector('#aq-tool-redo')?.addEventListener('click', () => {
      this.cb.onRedo?.();
    });
  }

  /* ==========================================================================
   * 3. COLLAPSIBLE RIGHT PANEL — 6 CATEGORIZED TABS
   * ======================================================================== */

  private renderTabsNav(): void {
    const hardCount = this.hardscapeCatalog.length;
    const plantCount = this.plantCatalog.length;
    const faunaCount = this.faunaCatalog.length;

    const tabs: Array<{
      id: RightDrawerTabId;
      label: string;
      icon: string;
      badge?: string;
    }> = [
      { id: 'tank', label: '缸体', icon: UI_ICONS.tabTank },
      { id: 'substrate', label: '底砂', icon: UI_ICONS.tabSubstrate },
      {
        id: 'hardscape',
        label: '硬景',
        icon: UI_ICONS.tabHardscape,
        badge: hardCount > 0 ? `${hardCount}` : undefined,
      },
      {
        id: 'plants',
        label: '水草',
        icon: UI_ICONS.tabPlants,
        badge: plantCount > 0 ? `${plantCount}` : undefined,
      },
      {
        id: 'fauna',
        label: '生物',
        icon: UI_ICONS.tabFauna,
        badge: faunaCount > 0 ? `${faunaCount}` : undefined,
      },
      { id: 'lighting', label: '灯光', icon: UI_ICONS.tabLight },
    ];

    this.tabsNavEl.innerHTML = tabs
      .map(
        (t) => `
        <button type="button" class="aq-tab-btn ${this.activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">
          ${t.badge ? `<span class="aq-tab-badge">${t.badge}</span>` : ''}
          ${t.icon}
          <span>${t.label}</span>
        </button>
      `
      )
      .join('');

    this.tabsNavEl.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab as RightDrawerTabId;
        if (tab && tab !== this.activeTab) {
          this.activeTab = tab;
          this.renderTabsNav();
          this.renderActiveDrawerTab();
        }
      });
    });
  }

  private renderActiveDrawerTab(): void {
    this.drawerBodyEl.innerHTML = '';
    switch (this.activeTab) {
      case 'tank':
        this.renderTankTab();
        break;
      case 'substrate':
        this.renderSubstrateTab();
        break;
      case 'hardscape':
        this.renderHardscapeTab();
        break;
      case 'plants':
        this.renderPlantsTab();
        break;
      case 'fauna':
        this.renderFaunaTab();
        break;
      case 'lighting':
        this.renderLightingTab();
        break;
    }
  }

  /* --------------------------------------------------------------------------
   * TAB 1: 鱼缸 (缸体尺寸预设 & 背板设置)
   * ------------------------------------------------------------------------ */
  private renderTankTab(): void {
    const customStyle = this.customBackdropThumbUrl
      ? `style="background-image: url('${this.customBackdropThumbUrl}')"`
      : '';

    this.drawerBodyEl.innerHTML = `
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">超白玻璃鱼缸规格预设</span>
          <span class="aq-section-meta">5 种真实比例</span>
        </div>
        <div class="aq-tank-list">
          ${this.tankPresets
            .map((spec) => {
              const { length, width, height } = spec.dimensionsCm;
              const isActive = spec.id === this.activeTankPresetId;
              return `
                <button type="button" class="aq-tank-card ${isActive ? 'active' : ''}" data-tank-id="${spec.id}">
                  <div class="aq-tank-preview">${renderTankPresetSvg(spec)}</div>
                  <div class="aq-tank-info">
                    <div class="aq-tank-name-row">
                      <span class="aq-tank-name">${escapeHtml(spec.label)}</span>
                      <span class="aq-tank-vol">≈ ${spec.volumeLiters} L</span>
                    </div>
                    <div class="aq-tank-dims">${length} × ${width} × ${height} cm</div>
                    <div class="aq-tank-desc">${escapeHtml(spec.subtitle)}</div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">背板设置</span>
          <span class="aq-section-meta">超白四面通透 / 背景</span>
        </div>
        <div class="aq-backdrop-grid">
          <button type="button" class="aq-backdrop-card ${this.activeBackdrop === 'transparent' ? 'active' : ''}" data-backdrop="transparent">
            <div class="aq-backdrop-swatch transparent"></div>
            <span class="aq-backdrop-label">透明超白</span>
          </button>
          <button type="button" class="aq-backdrop-card ${this.activeBackdrop === 'black' ? 'active' : ''}" data-backdrop="black">
            <div class="aq-backdrop-swatch black"></div>
            <span class="aq-backdrop-label">纯黑背景</span>
          </button>
          <button type="button" class="aq-backdrop-card ${this.activeBackdrop === 'custom' ? 'active' : ''}" data-backdrop="custom">
            <div class="aq-backdrop-swatch custom" ${customStyle}>
              ${this.customBackdropThumbUrl ? '' : UI_ICONS.uploadImage}
            </div>
            <span class="aq-backdrop-label">上传背景图</span>
          </button>
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">造景与生态存档 (.aquascape.json)</span>
        </div>
        <div class="aq-control-card aq-archive-card">
          <div class="aq-archive-desc">
            一键保存缸体规格、背板、底床地形、硬景（含自定义模型）、水草生长状态、全部鱼虾蟹螺与灯光水体参数，下次导入即可完整还原。
          </div>
          <div class="aq-preset-grid-2">
            <button type="button" class="aq-btn aqua" id="aq-tank-export-scene" title="导出当前鱼缸造景、灯光与生物为存档文件 (.aquascape.json)">
              ${UI_ICONS.download}<span>导出造景与鱼群文件</span>
            </button>
            <button type="button" class="aq-btn" id="aq-tank-import-scene" title="选择本地 .aquascape.json 存档文件导入">
              ${UI_ICONS.folderOpen}<span>导入本地存档文件</span>
            </button>
          </div>
          <div class="aq-archive-tip">提示：也可直接将 .aquascape.json / .json 存档文件拖入浏览器窗口导入</div>
        </div>
      </div>
    `;

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-tank-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.tankId as TankPresetId;
        if (id && id !== this.activeTankPresetId) {
          this.activeTankPresetId = id;
          this.cb.onTankPresetChange?.(id);
          this.renderTankTab();
          this.renderTelemetry();
          this.showToast(`已切换至 ${TANK_PRESETS[id]?.label ?? id}`, 'info');
        }
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-backdrop]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.backdrop as BackdropMode;
        if (mode === 'custom') {
          this.backdropFileInput.click();
          return;
        }
        this.activeBackdrop = mode;
        this.cb.onBackdropChange?.(mode);
        this.renderTankTab();
      });
    });

    this.drawerBodyEl.querySelector('#aq-tank-export-scene')?.addEventListener('click', () => {
      this.triggerExportScene();
    });
    this.drawerBodyEl.querySelector('#aq-tank-import-scene')?.addEventListener('click', () => {
      this.openImportSceneDialog();
    });
  }

  /* --------------------------------------------------------------------------
   * TAB 2: 底砂 (PBR 颗粒底床材质 & 铲子坡度塑形)
   * ------------------------------------------------------------------------ */
  private renderSubstrateTab(): void {
    this.drawerBodyEl.innerHTML = `
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">底床颗粒 PBR 材质</span>
          <span class="aq-section-meta">${this.substrates.length} 种质感</span>
        </div>
        <div class="aq-substrate-list">
          ${this.substrates
            .map((sub) => {
              const active = sub.id === this.activeSubstrateId;
              return `
                <button type="button" class="aq-substrate-card ${active ? 'active' : ''}" data-sub-id="${sub.id}">
                  <div class="aq-substrate-swatch">${renderSubstrateSwatchSvg(sub)}</div>
                  <div class="aq-tank-info">
                    <div class="aq-tank-name-row">
                      <span class="aq-tank-name">${escapeHtml(sub.name)}</span>
                      ${active ? '<span class="aq-tank-vol">当前使用</span>' : ''}
                    </div>
                    <div class="aq-tank-desc" style="white-space:normal; margin-top:3px;">${escapeHtml(sub.description)}</div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">快速构图地形坡度预设</span>
        </div>
        <div class="aq-preset-grid-2">
          <button type="button" class="aq-btn" data-slope-preset="front_low_back_high">前低后高坡度</button>
          <button type="button" class="aq-btn" data-slope-preset="island_center">中央岛式隆起</button>
          <button type="button" class="aq-btn" data-slope-preset="triangle">三角黄金坡度</button>
          <button type="button" class="aq-btn" data-slope-preset="flat">抚平底床</button>
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">铲子手工地形塑形</span>
        </div>
        <div class="aq-control-card">
          <button type="button" class="aq-btn ${this.toolMode === 'shovel' ? 'active' : 'primary'}" id="aq-activate-shovel-btn" style="width:100%">
            ${UI_ICONS.toolShovel}
            <span>${this.toolMode === 'shovel' ? '铲子塑形已激活（在底床上拖拽鼠标）' : '启用铲子塑形工具'}</span>
          </button>

          <div class="aq-segmented" style="width:100%; justify-content:space-between">
            <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'raise' ? 'active' : ''}" style="flex:1; justify-content:center" data-panel-shovel="raise">抬高</button>
            <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'lower' ? 'active' : ''}" style="flex:1; justify-content:center" data-panel-shovel="lower">压低</button>
            <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'smooth' ? 'active' : ''}" style="flex:1; justify-content:center" data-panel-shovel="smooth">抹平</button>
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>笔刷半径 (Radius)</span>
              <span class="aq-control-val" id="aq-panel-rad-val">${Math.round(this.shovelConfig.radius * 10)} cm</span>
            </div>
            <input type="range" class="aq-slider" id="aq-panel-rad" min="0.25" max="2.5" step="0.05" value="${this.shovelConfig.radius}" />
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>塑形力度 (Strength)</span>
              <span class="aq-control-val" id="aq-panel-str-val">${Math.round(this.shovelConfig.strength * 100)}%</span>
            </div>
            <input type="range" class="aq-slider" id="aq-panel-str" min="0.05" max="1.0" step="0.05" value="${this.shovelConfig.strength}" />
          </div>
        </div>
      </div>
    `;

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-sub-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const subId = btn.dataset.subId as SubstrateTypeId;
        this.activeSubstrateId = subId;
        this.cb.onSubstrateChange?.(subId);
        this.renderSubstrateTab();
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-slope-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.slopePreset as SlopePresetId;
        this.cb.onApplySlopePreset?.(preset);
        this.showToast('已更新底床地形坡度', 'success');
      });
    });

    this.drawerBodyEl.querySelector('#aq-activate-shovel-btn')?.addEventListener('click', () => {
      if (this.appMode === 'view') {
        this.setAppMode('scape');
        this.cb.onAppModeChange?.('scape');
      }
      this.setToolMode('shovel');
      this.cb.onToolModeChange?.('shovel');
      this.renderSubstrateTab();
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-panel-shovel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.shovelConfig.action = btn.dataset.panelShovel as ShovelAction;
        if (this.toolMode !== 'shovel') {
          this.setToolMode('shovel');
          this.cb.onToolModeChange?.('shovel');
        }
        this.cb.onShovelConfigChange?.({ ...this.shovelConfig });
        this.renderSubbar();
        this.renderSubstrateTab();
      });
    });

    const radSlider = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-panel-rad');
    const radVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-panel-rad-val');
    radSlider?.addEventListener('input', () => {
      this.shovelConfig.radius = parseFloat(radSlider.value);
      if (radVal) radVal.textContent = `${Math.round(this.shovelConfig.radius * 10)} cm`;
      this.cb.onShovelConfigChange?.({ ...this.shovelConfig });
      this.renderSubbar();
    });

    const strSlider = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-panel-str');
    const strVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-panel-str-val');
    strSlider?.addEventListener('input', () => {
      this.shovelConfig.strength = parseFloat(strSlider.value);
      if (strVal) strVal.textContent = `${Math.round(this.shovelConfig.strength * 100)}%`;
      this.cb.onShovelConfigChange?.({ ...this.shovelConfig });
      this.renderSubbar();
    });
  }

  /* --------------------------------------------------------------------------
   * TAB 3: 硬景 (30+ 造景石/沉木 + 分类检索 + 自定义 .glb/.gltf 导入)
   * ------------------------------------------------------------------------ */
  private renderHardscapeTab(): void {
    const filters: HardscapeFilterId[] = [
      'all',
      '青龙石',
      '松皮石',
      '火山石',
      '特色石材',
      '杜鹃根',
      '流木/蜘蛛木',
    ];

    this.drawerBodyEl.innerHTML = `
      <!-- Custom GLB / GLTF Upload Card -->
      <div class="aq-upload-card" id="aq-gltf-upload-card" role="button" tabindex="0" title="上传本地 .glb 或 .gltf 3D 硬景模型并自动创建物理碰撞">
        <div class="aq-upload-icon">${UI_ICONS.upload3D}</div>
        <div class="aq-upload-text">
          <div class="aq-upload-title">导入自定义 3D 模型 (.glb / .gltf)</div>
          <div class="aq-upload-desc">自动居中底座 · 智能适配鱼缸尺寸与物理堆叠</div>
        </div>
      </div>

      <!-- Search & Filter Controls -->
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">天然石材与沉木素材库</span>
          <span class="aq-section-meta" id="aq-hard-count-meta">共 ${this.hardscapeCatalog.length} 款</span>
        </div>

        <div class="aq-search-wrap">
          <span class="aq-search-icon">${UI_ICONS.search}</span>
          <input type="text" class="aq-search-input" id="aq-hard-search" placeholder="搜索青龙石、松皮石、杜鹃根、蜘蛛木..." value="${escapeHtml(this.hardscapeSearch)}" />
          <button type="button" class="aq-search-clear ${this.hardscapeSearch ? '' : 'aq-hidden'}" id="aq-hard-search-clear" title="清除搜索">×</button>
        </div>

        <div class="aq-pills-row" id="aq-hard-pills">
          ${filters
            .map((f) => {
              const label = f === 'all' ? '全部' : f;
              const cnt = this.hardscapeCatalog.filter((it) => matchesHardscapeFilter(it, f)).length;
              return `
                <button type="button" class="aq-filter-pill ${this.hardscapeFilter === f ? 'active' : ''}" data-hard-filter="${f}">
                  <span>${label}</span>
                  <span class="aq-pill-count">${cnt}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- Results Grid Slot (updated without losing search input focus) -->
      <div id="aq-hard-grid-slot"></div>
    `;

    this.drawerBodyEl.querySelector('#aq-gltf-upload-card')?.addEventListener('click', () => {
      this.gltfFileInput.click();
    });

    const searchInput = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-hard-search');
    const clearBtn = this.drawerBodyEl.querySelector<HTMLButtonElement>('#aq-hard-search-clear');
    if (searchInput) {
      this.isolateInputKeys(searchInput, () => {
        this.hardscapeSearch = '';
        searchInput.value = '';
        clearBtn?.classList.add('aq-hidden');
        this.renderHardscapeGridOnly();
      });
      searchInput.addEventListener('input', () => {
        this.hardscapeSearch = searchInput.value;
        clearBtn?.classList.toggle('aq-hidden', !this.hardscapeSearch);
        this.renderHardscapeGridOnly();
      });
    }

    clearBtn?.addEventListener('click', () => {
      this.hardscapeSearch = '';
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      clearBtn.classList.add('aq-hidden');
      this.renderHardscapeGridOnly();
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-hard-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.hardscapeFilter = btn.dataset.hardFilter as HardscapeFilterId;
        this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-hard-filter]').forEach((b) => {
          b.classList.toggle('active', b.dataset.hardFilter === this.hardscapeFilter);
        });
        this.renderHardscapeGridOnly();
      });
    });

    this.renderHardscapeGridOnly();
  }

  private renderHardscapeGridOnly(): void {
    const slot = this.drawerBodyEl.querySelector<HTMLElement>('#aq-hard-grid-slot');
    if (!slot) return;

    const q = this.hardscapeSearch.trim().toLowerCase();
    const filtered = this.hardscapeCatalog.filter((item) => {
      if (!matchesHardscapeFilter(item, this.hardscapeFilter)) return false;
      if (!q) return true;
      const hay = `${item.name} ${item.enName ?? ''} ${item.subcategory ?? ''} ${item.description ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      slot.innerHTML = `<div class="aq-empty-state">未找到匹配的硬景素材，请尝试其他关键词或分类</div>`;
      return;
    }

    const sizeLabels: Record<string, string> = {
      xl: '主峰巨石/主木',
      large: '大型骨架',
      medium: '中型副石/枝',
      small: '小型添石/细枝',
    };

    slot.innerHTML = `
      <div class="aq-asset-grid">
        ${filtered
          .map((item) => {
            const isArmed =
              this.activeCatalogItem?.type === 'hardscape' && this.activeCatalogItem.id === item.id;
            const sizeText = item.sizeClass ? sizeLabels[item.sizeClass] ?? item.sizeClass : item.subcategory ?? '';
            return `
              <div class="aq-asset-card ${isArmed ? 'armed' : ''}" data-hard-card="${escapeHtml(item.id)}" draggable="true" title="${escapeHtml(item.description || item.name)}">
                <div class="aq-asset-thumb">
                  ${item.canGlue ? '<span class="aq-epiphyte-badge">可造景胶粘合</span>' : ''}
                  ${renderHardscapePreviewSvg(item)}
                  <button type="button" class="aq-quick-action-mini" data-hard-drop="${escapeHtml(item.id)}" title="直接物理落入鱼缸中央">直接投入</button>
                </div>
                <div class="aq-asset-title">${escapeHtml(item.name)}</div>
                <div class="aq-asset-sub">
                  <span>${escapeHtml(item.subcategory || (item.category === 'rock' ? '造景石' : '沉木'))}</span>
                  <span>${escapeHtml(sizeText)}</span>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    slot.querySelectorAll<HTMLElement>('[data-hard-card]').forEach((card) => {
      const assetId = card.dataset.hardCard!;
      const item = this.hardscapeCatalog.find((h) => h.id === assetId);
      if (!item) return;

      card.addEventListener('dragstart', (e: DragEvent) => {
        e.dataTransfer?.setData(
          'application/x-aquarium-item',
          JSON.stringify({ type: 'hardscape', id: item.id, name: item.name, canGlue: item.canGlue })
        );
      });

      card.addEventListener('click', (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest('[data-hard-drop]')) return;
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }

        const isSame =
          this.activeCatalogItem?.type === 'hardscape' && this.activeCatalogItem.id === item.id;
        if (isSame) {
          this.setActiveCatalogItem(null);
          this.cb.onSelectCatalogItem?.(null);
        } else {
          const catItem: CatalogItem = {
            type: 'hardscape',
            id: item.id,
            name: item.name,
            category: item.category,
            canGlue: Boolean(item.canGlue),
          };
          if (this.toolMode === 'shovel' || (this.toolMode === 'glue' && !item.canGlue)) {
            this.setToolMode('move');
            this.cb.onToolModeChange?.('move');
          }
          this.setActiveCatalogItem(catItem);
          this.cb.onSelectCatalogItem?.(catItem, {
            useGlue: this.toolMode === 'glue' && Boolean(item.canGlue),
          });
        }
      });
    });

    slot.querySelectorAll<HTMLButtonElement>('[data-hard-drop]').forEach((dropBtn) => {
      dropBtn.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        const assetId = dropBtn.dataset.hardDrop!;
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }
        if (this.cb.onQuickDropHardscape) {
          this.cb.onQuickDropHardscape(assetId);
        } else {
          const item = this.hardscapeCatalog.find((h) => h.id === assetId);
          if (item) {
            const catItem: CatalogItem = {
              type: 'hardscape',
              id: item.id,
              name: item.name,
              category: item.category,
              canGlue: Boolean(item.canGlue),
            };
            this.setActiveCatalogItem(catItem);
            this.cb.onSelectCatalogItem?.(catItem);
          }
        }
      });
    });
  }

  /* --------------------------------------------------------------------------
   * TAB 4: 水草 (50+ 水草 · 前景草 / 中景草 / 后景草 子标签 + 密度笔刷 + 可粘附硬景)
   * ------------------------------------------------------------------------ */
  private renderPlantsTab(): void {
    const fgCount = this.plantCatalog.filter((p) => p.category === 'foreground').length;
    const mgCount = this.plantCatalog.filter((p) => p.category === 'midground').length;
    const bgCount = this.plantCatalog.filter((p) => p.category === 'background').length;

    this.drawerBodyEl.innerHTML = `
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">水草植物图鉴与种植</span>
          <span class="aq-section-meta">共 ${this.plantCatalog.length} 种</span>
        </div>

        <!-- Explicit Sub-tabs: 前景草 / 中景草 / 后景草 -->
        <div class="aq-subtabs" role="tablist">
          <button type="button" class="aq-subtab-btn ${this.plantSubTab === 'foreground' ? 'active' : ''}" data-plant-cat="foreground">
            <span>前景草</span>
            <span class="aq-subtab-count">${fgCount}</span>
          </button>
          <button type="button" class="aq-subtab-btn ${this.plantSubTab === 'midground' ? 'active' : ''}" data-plant-cat="midground">
            <span>中景草</span>
            <span class="aq-subtab-count">${mgCount}</span>
          </button>
          <button type="button" class="aq-subtab-btn ${this.plantSubTab === 'background' ? 'active' : ''}" data-plant-cat="background">
            <span>后景草</span>
            <span class="aq-subtab-count">${bgCount}</span>
          </button>
        </div>

        <!-- Search Input -->
        <div class="aq-search-wrap">
          <span class="aq-search-icon">${UI_ICONS.search}</span>
          <input type="text" class="aq-search-input" id="aq-plant-search" placeholder="搜索矮珍珠、莫斯、辣椒榕、宫廷、水兰..." value="${escapeHtml(this.plantSearch)}" />
          <button type="button" class="aq-search-clear ${this.plantSearch ? '' : 'aq-hidden'}" id="aq-plant-search-clear" title="清除搜索">×</button>
        </div>

        <!-- Density Brush & Epiphyte Glue Controls -->
        <div class="aq-control-row-inline" style="gap:5px; flex-wrap:wrap;">
          <div class="aq-segmented" style="flex:1">
            <button type="button" class="aq-seg-btn ${!this.plantBrush.multiClump ? 'active' : ''}" style="flex:1; justify-content:center" data-plant-density="single" title="每次点击精细栽种 1 丛">单株点种</button>
            <button type="button" class="aq-seg-btn ${this.plantBrush.multiClump ? 'active' : ''}" style="flex:1; justify-content:center" data-plant-density="multi" title="每次点击自然随机成片栽种多丛，适合快速铺前景草坪">丛植笔刷 (${this.plantBrush.clumpCount}丛)</button>
          </div>
          <button type="button" class="aq-btn ${this.toolMode === 'glue' ? 'active' : ''}" id="aq-plant-glue-toggle" title="开启造景胶将莫斯/水榕/辣椒榕/铁皇冠粘在沉木与石头上">
            ${UI_ICONS.toolGlue}
            <span>造景胶</span>
          </button>
        </div>
      </div>

      <!-- Plant Cards Slot -->
      <div id="aq-plant-grid-slot"></div>
    `;

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-plant-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.plantSubTab = btn.dataset.plantCat as PlantCategory;
        this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-plant-cat]').forEach((b) => {
          b.classList.toggle('active', b.dataset.plantCat === this.plantSubTab);
        });
        this.renderPlantGridOnly();
      });
    });

    const searchInput = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-plant-search');
    const clearBtn = this.drawerBodyEl.querySelector<HTMLButtonElement>('#aq-plant-search-clear');
    if (searchInput) {
      this.isolateInputKeys(searchInput, () => {
        this.plantSearch = '';
        searchInput.value = '';
        clearBtn?.classList.add('aq-hidden');
        this.renderPlantGridOnly();
      });
      searchInput.addEventListener('input', () => {
        this.plantSearch = searchInput.value;
        clearBtn?.classList.toggle('aq-hidden', !this.plantSearch);
        this.renderPlantGridOnly();
      });
    }

    clearBtn?.addEventListener('click', () => {
      this.plantSearch = '';
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      clearBtn.classList.add('aq-hidden');
      this.renderPlantGridOnly();
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-plant-density]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.plantBrush.multiClump = btn.dataset.plantDensity === 'multi';
        this.cb.onPlantBrushConfigChange?.({ ...this.plantBrush });
        if (this.activeCatalogItem?.type === 'plant') {
          this.cb.onSelectCatalogItem?.(this.activeCatalogItem, {
            ...this.plantBrush,
            useGlue: this.toolMode === 'glue',
          });
        }
        this.drawerBodyEl
          .querySelectorAll<HTMLButtonElement>('[data-plant-density]')
          .forEach((b) => {
            b.classList.toggle(
              'active',
              (b.dataset.plantDensity === 'multi') === this.plantBrush.multiClump
            );
          });
        this.renderSubbar();
      });
    });

    this.drawerBodyEl.querySelector('#aq-plant-glue-toggle')?.addEventListener('click', () => {
      const next: ToolMode = this.toolMode === 'glue' ? 'move' : 'glue';
      this.setToolMode(next);
      this.cb.onToolModeChange?.(next);
      this.drawerBodyEl
        .querySelector('#aq-plant-glue-toggle')
        ?.classList.toggle('active', next === 'glue');
    });

    this.renderPlantGridOnly();
  }

  private renderPlantGridOnly(): void {
    const slot = this.drawerBodyEl.querySelector<HTMLElement>('#aq-plant-grid-slot');
    if (!slot) return;

    const q = this.plantSearch.trim().toLowerCase();
    const filtered = this.plantCatalog.filter((p) => {
      // When searching by keyword, search across all 50+ species or within subtab?
      // Searching across current subtab when q is empty, and across ALL categories when typing a query is super ergonomic!
      if (!q && p.category !== this.plantSubTab) return false;
      if (!q) return true;
      const hay = `${p.name} ${p.scientificName ?? ''} ${p.description ?? ''} ${(p.tags ?? []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      slot.innerHTML = `<div class="aq-empty-state">未找到匹配的水草品种</div>`;
      return;
    }

    const lightLabels: Record<string, string> = {
      low: '弱光耐阴',
      medium: '中光易养',
      high: '强光发色',
    };

    slot.innerHTML = `
      <div class="aq-asset-grid">
        ${filtered
          .map((plant) => {
            const isEpiphyte = Boolean(plant.canGlue || plant.epiphyte);
            const isArmed =
              this.activeCatalogItem?.type === 'plant' && this.activeCatalogItem.id === plant.id;
            const heightCm = Math.max(1, Math.round((plant.maxHeight || 0.5) * 10));
            const lightText = plant.lightDemand ? lightLabels[plant.lightDemand] ?? '' : '';
            const dotCol = plant.highLightColor || plant.matureColor || plant.baseColor;

            return `
              <div class="aq-asset-card ${isArmed ? 'armed' : ''}" data-plant-card="${escapeHtml(plant.id)}" draggable="true" title="${escapeHtml(plant.description || `${plant.name} ${plant.scientificName ?? ''}`)}">
                <div class="aq-asset-thumb">
                  ${isEpiphyte ? '<span class="aq-epiphyte-badge">可粘附硬景</span>' : ''}
                  ${renderPlantPreviewSvg(plant)}
                  ${
                    isEpiphyte
                      ? `<button type="button" class="aq-quick-action-mini" data-plant-glue="${escapeHtml(plant.id)}" title="使用造景胶直接粘附到沉木或石头上">胶粘硬景</button>`
                      : ''
                  }
                </div>
                <div class="aq-asset-title" style="display:flex; align-items:center; justify-content:space-between; gap:4px;">
                  <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(plant.name)}</span>
                  <span style="width:8px; height:8px; border-radius:50%; background:${dotCol}; flex-shrink:0; border:1px solid rgba(255,255,255,0.3)"></span>
                </div>
                <div class="aq-asset-sub">
                  <span>株高 ~${heightCm}cm</span>
                  <span>${escapeHtml(lightText)}</span>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    slot.querySelectorAll<HTMLElement>('[data-plant-card]').forEach((card) => {
      const plantId = card.dataset.plantCard!;
      const plant = this.plantCatalog.find((p) => p.id === plantId);
      if (!plant) return;
      const isEpiphyte = Boolean(plant.canGlue || plant.epiphyte);

      card.addEventListener('dragstart', (e: DragEvent) => {
        e.dataTransfer?.setData(
          'application/x-aquarium-item',
          JSON.stringify({ type: 'plant', id: plant.id, name: plant.name, canGlue: isEpiphyte })
        );
      });

      card.addEventListener('click', (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest('[data-plant-glue]')) return;
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }

        const isSame =
          this.activeCatalogItem?.type === 'plant' && this.activeCatalogItem.id === plant.id;
        if (isSame) {
          this.setActiveCatalogItem(null);
          this.cb.onSelectCatalogItem?.(null);
        } else {
          const catItem: CatalogItem = {
            type: 'plant',
            id: plant.id,
            name: plant.name,
            category: plant.category,
            canGlue: isEpiphyte,
          };
          if (this.toolMode === 'shovel' || (this.toolMode === 'glue' && !isEpiphyte)) {
            this.setToolMode('move');
            this.cb.onToolModeChange?.('move');
          }
          this.setActiveCatalogItem(catItem);
          this.cb.onSelectCatalogItem?.(catItem, {
            ...this.plantBrush,
            useGlue: this.toolMode === 'glue' && isEpiphyte,
          });
        }
      });
    });

    slot.querySelectorAll<HTMLButtonElement>('[data-plant-glue]').forEach((glueBtn) => {
      glueBtn.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        const plantId = glueBtn.dataset.plantGlue!;
        const plant = this.plantCatalog.find((p) => p.id === plantId);
        if (!plant) return;
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }
        const catItem: CatalogItem = {
          type: 'plant',
          id: plant.id,
          name: plant.name,
          category: plant.category,
          canGlue: true,
        };
        this.activeCatalogItem = catItem;
        this.setToolMode('glue');
        this.cb.onToolModeChange?.('glue');
        this.cb.onSelectCatalogItem?.(catItem, { ...this.plantBrush, useGlue: true });
        this.refreshArmedCardsInDOM();
        this.showToast(`造景胶已选定「${plant.name}」，请点击石头或沉木表面粘附`, 'info');
      });
    });
  }

  /* --------------------------------------------------------------------------
   * TAB 5: 生物 (60+ 观赏鱼、虾类、蟹螺奇趣 · 搜索 + 7 分类过滤 + 习性标签 + 种群管理)
   * ------------------------------------------------------------------------ */
  private renderFaunaTab(): void {
    const subFilters: Array<{ id: FaunaSubFilterId; label: string }> = [
      { id: 'all', label: '全部' },
      { id: 'tetra', label: '灯鱼群游' },
      { id: 'danio_barb', label: '斑马/虎皮' },
      { id: 'livebearer_cichlid', label: '孔雀/神仙/斗鱼' },
      { id: 'bottom_algae', label: '鼠鱼/除藻' },
      { id: 'shrimp', label: '观赏虾类' },
      { id: 'other', label: '蟹/螺/奇趣' },
    ];

    this.drawerBodyEl.innerHTML = `
      ${
        !this.waterFilled && this.waterPercent < 15
          ? `<div class="aq-hint-box" id="aq-fauna-dry-hint">
              <span>提示：当前尚未注水，注水后鱼群与虾蟹即可畅游</span>
              <button type="button" class="aq-mini-chip active" id="aq-fauna-fill-now">一键注水</button>
            </div>`
          : ''
      }

      <!-- Active Population Box -->
      <div class="aq-population-box" id="aq-fauna-pop-slot"></div>

      <!-- Search & 60+ Sub-category Filter Pills -->
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">水生生物图鉴与生态投放</span>
          <span class="aq-section-meta">共 ${this.faunaCatalog.length} 种</span>
        </div>

        <div class="aq-search-wrap">
          <span class="aq-search-icon">${UI_ICONS.search}</span>
          <input type="text" class="aq-search-input" id="aq-fauna-search" placeholder="搜索宝莲灯、虎皮、孔雀、水晶虾、辣椒蟹、斑马螺..." value="${escapeHtml(this.faunaSearch)}" />
          <button type="button" class="aq-search-clear ${this.faunaSearch ? '' : 'aq-hidden'}" id="aq-fauna-search-clear" title="清除搜索">×</button>
        </div>

        <div class="aq-pills-row">
          ${subFilters
            .map((sf) => {
              const cnt =
                sf.id === 'all'
                  ? this.faunaCatalog.length
                  : this.faunaCatalog.filter((sp) => classifyFaunaSubgroup(sp) === sf.id).length;
              return `
                <button type="button" class="aq-filter-pill ${this.faunaSubFilter === sf.id ? 'active' : ''}" data-fauna-filter="${sf.id}">
                  <span>${sf.label}</span>
                  <span class="aq-pill-count">${cnt}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- Fauna Species List Slot -->
      <div id="aq-fauna-list-slot"></div>
    `;

    this.drawerBodyEl.querySelector('#aq-fauna-fill-now')?.addEventListener('click', () => {
      this.waterFilled = true;
      this.cb.onToggleWater?.(true);
      this.updateWaterButtonDOM();
      this.drawerBodyEl.querySelector('#aq-fauna-dry-hint')?.remove();
    });

    const searchInput = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-fauna-search');
    const clearBtn = this.drawerBodyEl.querySelector<HTMLButtonElement>('#aq-fauna-search-clear');
    if (searchInput) {
      this.isolateInputKeys(searchInput, () => {
        this.faunaSearch = '';
        searchInput.value = '';
        clearBtn?.classList.add('aq-hidden');
        this.renderFaunaListOnly();
      });
      searchInput.addEventListener('input', () => {
        this.faunaSearch = searchInput.value;
        clearBtn?.classList.toggle('aq-hidden', !this.faunaSearch);
        this.renderFaunaListOnly();
      });
    }

    clearBtn?.addEventListener('click', () => {
      this.faunaSearch = '';
      if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
      }
      clearBtn.classList.add('aq-hidden');
      this.renderFaunaListOnly();
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-fauna-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.faunaSubFilter = btn.dataset.faunaFilter as FaunaSubFilterId;
        this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-fauna-filter]').forEach((b) => {
          b.classList.toggle('active', b.dataset.faunaFilter === this.faunaSubFilter);
        });
        this.renderFaunaListOnly();
      });
    });

    this.renderFaunaPopulationBox();
    this.renderFaunaListOnly();
  }

  private renderFaunaPopulationBox(): void {
    const popSlot = this.drawerBodyEl.querySelector<HTMLElement>('#aq-fauna-pop-slot');
    if (!popSlot) return;

    let trackedSum = 0;
    const activeEntries: Array<{ id: string; name: string; count: number }> = [];
    for (const [spId, count] of this.faunaCountsBySpecies.entries()) {
      if (count > 0) {
        trackedSum += count;
        const def = this.faunaCatalog.find((f) => f.id === spId);
        activeEntries.push({ id: spId, name: def?.name ?? spId, count });
      }
    }
    const totalCount = Math.max(this.stats.faunaCount, trackedSum);

    popSlot.innerHTML = `
      <div class="aq-section-header">
        <span class="aq-section-title">缸内活跃生物群落 (${totalCount})</span>
        <button type="button" class="aq-mini-chip" id="aq-clear-fauna-btn" ${totalCount === 0 ? 'disabled style="opacity:0.4;cursor:not-allowed"' : 'style="color:#fda4af;border-color:rgba(251,113,133,0.3)"'}>清空生物</button>
      </div>
      ${
        activeEntries.length > 0
          ? `<div class="aq-pop-chips">
              ${activeEntries
                .map(
                  (e) => `
                  <span class="aq-pop-chip">
                    <span>${escapeHtml(e.name)} ×${e.count}</span>
                    ${
                      this.cb.onRemoveFaunaSpecies
                        ? `<button type="button" class="aq-pop-remove" data-remove-sp="${escapeHtml(e.id)}" title="移除该物种">×</button>`
                        : ''
                    }
                  </span>
                `
                )
                .join('')}
            </div>`
          : `<div style="font-size:11px; color:var(--aq-text-muted)">${
              totalCount > 0
                ? `当前缸内共有 ${totalCount} 只生态生物正在栖息游动`
                : '暂未投放生物，点击下方「+1 投放」或「+5 群游投放」构建生态群落'
            }</div>`
      }
    `;

    popSlot.querySelector('#aq-clear-fauna-btn')?.addEventListener('click', () => {
      if (totalCount === 0) return;
      this.faunaCountsBySpecies.clear();
      this.stats.faunaCount = 0;
      this.cb.onClearFauna?.();
      this.renderTelemetry();
      this.renderFaunaPopulationBox();
      this.renderFaunaListOnly();
      this.showToast('已清空鱼缸内全部生物', 'info');
    });

    popSlot.querySelectorAll<HTMLButtonElement>('[data-remove-sp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spId = btn.dataset.removeSp!;
        this.faunaCountsBySpecies.delete(spId);
        this.cb.onRemoveFaunaSpecies?.(spId);
        this.renderFaunaPopulationBox();
        this.renderFaunaListOnly();
      });
    });
  }

  private renderFaunaListOnly(): void {
    const slot = this.drawerBodyEl.querySelector<HTMLElement>('#aq-fauna-list-slot');
    if (!slot) return;

    const q = this.faunaSearch.trim().toLowerCase();
    const filtered = this.faunaCatalog.filter((sp) => {
      if (this.faunaSubFilter !== 'all' && classifyFaunaSubgroup(sp) !== this.faunaSubFilter) {
        return false;
      }
      if (!q) return true;
      const hay = `${sp.name} ${sp.scientificName ?? ''} ${sp.habitTag} ${sp.description ?? ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      slot.innerHTML = `<div class="aq-empty-state">未找到匹配的水生生物</div>`;
      return;
    }

    slot.innerHTML = `
      <div class="aq-fauna-list">
        ${filtered
          .map((sp) => {
            const tags = (sp.habitTag || '')
              .split(/[·、,/|]+/)
              .map((s) => s.trim())
              .filter(Boolean);
            if (sp.prefersShade && !tags.some((t) => t.includes('弱光'))) {
              tags.push('喜弱光林荫');
            }
            const curCount = this.faunaCountsBySpecies.get(sp.id) ?? 0;
            const batchLabel = sp.category === 'fish' ? '+5 群游投放' : '+5 批量投放';

            return `
              <div class="aq-fauna-card" title="${escapeHtml(sp.description || sp.name)}">
                <div class="aq-fauna-top">
                  <div class="aq-fauna-thumb">${renderFaunaPreviewSvg(sp)}</div>
                  <div class="aq-fauna-info">
                    <div class="aq-fauna-title-row">
                      <span class="aq-fauna-name">${escapeHtml(sp.name)}</span>
                      ${curCount > 0 ? `<span class="aq-fauna-count-badge">已投 ${curCount}</span>` : `<span class="aq-section-meta">~${(sp.bodyLength * 10).toFixed(1)}cm</span>`}
                    </div>
                    <div class="aq-habit-tags">
                      ${tags
                        .slice(0, 3)
                        .map((tag) => `<span class="aq-habit-tag">${escapeHtml(tag)}</span>`)
                        .join('')}
                    </div>
                  </div>
                </div>
                <div class="aq-fauna-actions">
                  <button type="button" class="aq-btn" data-spawn-id="${escapeHtml(sp.id)}" data-spawn-cnt="1">
                    ${UI_ICONS.plus}<span>+1 投放</span>
                  </button>
                  <button type="button" class="aq-btn primary" data-spawn-id="${escapeHtml(sp.id)}" data-spawn-cnt="5">
                    ${UI_ICONS.plus}<span>${batchLabel}</span>
                  </button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    slot.querySelectorAll<HTMLButtonElement>('[data-spawn-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spId = btn.dataset.spawnId!;
        const cnt = parseInt(btn.dataset.spawnCnt ?? '1', 10);
        const prev = this.faunaCountsBySpecies.get(spId) ?? 0;
        this.faunaCountsBySpecies.set(spId, prev + cnt);
        this.cb.onSpawnFauna?.(spId, cnt);
        this.renderFaunaPopulationBox();
        this.renderFaunaListOnly();
      });
    });
  }

  /* --------------------------------------------------------------------------
   * TAB 6: 灯光与环境 (水草主灯 WRGB · 多射灯扩展 · 焦散/丁达尔体积光/水流)
   * ------------------------------------------------------------------------ */
  private renderLightingTab(): void {
    const tankSpec = TANK_PRESETS[this.activeTankPresetId] ?? TANK_PRESETS['80'];
    const halfW = Number((tankSpec.width * 0.48).toFixed(2));
    const halfD = Number((tankSpec.depth * 0.48).toFixed(2));

    this.drawerBodyEl.innerHTML = `
      <!-- 1. 水草主灯 (Main WRGB Fixture) -->
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">水草主灯 (WRGB 全光谱吊灯)</span>
          <label class="aq-switch" title="主灯电源开关">
            <input type="checkbox" id="aq-mainlight-power" ${this.mainLight.enabled ? 'checked' : ''} />
            <span class="aq-switch-track"></span>
          </label>
        </div>

        <div class="aq-control-card">
          <!-- Quick Lighting Presets -->
          <div class="aq-preset-grid-2">
            <button type="button" class="aq-btn" data-light-preset="noon">正午草缸 6500K</button>
            <button type="button" class="aq-btn" data-light-preset="wrgb">发色增艳 WRGB</button>
            <button type="button" class="aq-btn" data-light-preset="sunset">夕阳暖光</button>
            <button type="button" class="aq-btn" data-light-preset="night">静谧蓝夜</button>
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>灯架悬挂高度</span>
              <span class="aq-control-val" id="aq-ml-height-val">${Math.round(this.mainLight.fixtureHeight * 10)} cm</span>
            </div>
            <input type="range" class="aq-slider" id="aq-ml-height" min="0.25" max="2.5" step="0.05" value="${this.mainLight.fixtureHeight}" />
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>主灯亮度强度</span>
              <span class="aq-control-val" id="aq-ml-int-val">${Math.round(this.mainLight.intensity * 100)}%</span>
            </div>
            <input type="range" class="aq-slider" id="aq-ml-intensity" min="0" max="2.6" step="0.05" value="${this.mainLight.intensity}" />
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>色温调节 (3000K – 10000K)</span>
              <span class="aq-control-val" id="aq-ml-kelvin-val">${Math.round(this.mainLight.colorTempK)}K</span>
            </div>
            <input type="range" class="aq-slider kelvin-track" id="aq-ml-kelvin" min="3000" max="10000" step="100" value="${this.mainLight.colorTempK}" />
          </div>

          <div class="aq-control-row-inline">
            <span class="aq-control-label">WRGB 光谱色调微调</span>
            <label class="aq-color-picker-wrap">
              <input type="color" class="aq-color-input" id="aq-ml-color" value="${this.mainLight.colorHex}" />
              <span class="aq-color-hex" id="aq-ml-color-hex">${escapeHtml(this.mainLight.colorHex)}</span>
            </label>
          </div>
        </div>
      </div>

      <!-- 2. 射灯扩展 (Multi-Spotlight Expansion) -->
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">射灯扩展 (${this.spotlights.length})</span>
          <button type="button" class="aq-btn aqua" id="aq-add-spotlight-btn" style="padding:4px 9px; font-size:11.5px;">
            ${UI_ICONS.plus}<span>添加射灯</span>
          </button>
        </div>

        <div id="aq-spotlights-list" style="display:flex; flex-direction:column; gap:8px;">
          ${
            this.spotlights.length === 0
              ? `<div class="aq-empty-state">暂无扩展聚光射灯，点击「+ 添加射灯」营造局部焦点丁达尔光束</div>`
              : this.spotlights
                  .map((sp, idx) => {
                    const tx = Math.max(-halfW, Math.min(halfW, sp.targetX ?? 0));
                    const tz = Math.max(-halfD, Math.min(halfD, sp.targetZ ?? 0));
                    return `
                      <div class="aq-spotlight-card" data-spot-card="${escapeHtml(sp.id)}">
                        <div class="aq-spotlight-header">
                          <span class="aq-spotlight-title">
                            <span class="aq-spot-dot" style="background:${sp.colorHex}; color:${sp.colorHex}"></span>
                            <span>${escapeHtml(sp.name || `聚光射灯 #${idx + 1}`)}</span>
                          </span>
                          <div style="display:inline-flex; align-items:center; gap:6px;">
                            <label class="aq-switch" title="射灯开关">
                              <input type="checkbox" data-spot-enable="${escapeHtml(sp.id)}" ${sp.enabled ? 'checked' : ''} />
                              <span class="aq-switch-track"></span>
                            </label>
                            <button type="button" class="aq-mini-chip" data-spot-del="${escapeHtml(sp.id)}" style="color:#fda4af; border-color:rgba(251,113,133,0.3)">删除</button>
                          </div>
                        </div>

                        <div class="aq-control-row">
                          <div class="aq-control-label">
                            <span>照射角度 (横向落点 X)</span>
                            <span class="aq-control-val" data-spot-tx-val="${escapeHtml(sp.id)}">${(tx * 10).toFixed(0)} cm</span>
                          </div>
                          <input type="range" class="aq-slider" data-spot-tx="${escapeHtml(sp.id)}" min="${-halfW}" max="${halfW}" step="0.05" value="${tx}" />
                        </div>

                        <div class="aq-control-row">
                          <div class="aq-control-label">
                            <span>照射倾角 (景深落点 Z)</span>
                            <span class="aq-control-val" data-spot-tz-val="${escapeHtml(sp.id)}">${(tz * 10).toFixed(0)} cm</span>
                          </div>
                          <input type="range" class="aq-slider" data-spot-tz="${escapeHtml(sp.id)}" min="${-halfD}" max="${halfD}" step="0.05" value="${tz}" />
                        </div>

                        <div class="aq-control-row">
                          <div class="aq-control-label">
                            <span>光束范围 (Cone Angle)</span>
                            <span class="aq-control-val" data-spot-cone-val="${escapeHtml(sp.id)}">${Math.round(sp.coneAngleDeg)}°</span>
                          </div>
                          <input type="range" class="aq-slider" data-spot-cone="${escapeHtml(sp.id)}" min="12" max="65" step="1" value="${sp.coneAngleDeg}" />
                        </div>

                        <div class="aq-control-row">
                          <div class="aq-control-label">
                            <span>射灯强度</span>
                            <span class="aq-control-val" data-spot-int-val="${escapeHtml(sp.id)}">${sp.intensity.toFixed(2)}</span>
                          </div>
                          <input type="range" class="aq-slider" data-spot-int="${escapeHtml(sp.id)}" min="0.1" max="4.0" step="0.05" value="${sp.intensity}" />
                        </div>

                        <div class="aq-control-row-inline">
                          <span class="aq-control-label">光束颜色</span>
                          <label class="aq-color-picker-wrap">
                            <input type="color" class="aq-color-input" data-spot-col="${escapeHtml(sp.id)}" value="${sp.colorHex}" />
                            <span class="aq-color-hex" data-spot-col-hex="${escapeHtml(sp.id)}">${escapeHtml(sp.colorHex)}</span>
                          </label>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </div>

      <!-- 3. 环境与水体氛围 -->
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">环境与水体光学氛围</span>
        </div>
        <div class="aq-control-card">
          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>水面焦散强度 (Caustics)</span>
              <span class="aq-control-val" id="aq-atm-caustics-val">${Math.round(this.atmosphere.causticsIntensity * 100)}%</span>
            </div>
            <input type="range" class="aq-slider" id="aq-atm-caustics" min="0" max="1.8" step="0.05" value="${this.atmosphere.causticsIntensity}" />
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>丁达尔体积光 (Tyndall Rays)</span>
              <span class="aq-control-val" id="aq-atm-tyndall-val">${Math.round(this.atmosphere.tyndallIntensity * 100)}%</span>
            </div>
            <input type="range" class="aq-slider" id="aq-atm-tyndall" min="0" max="1.8" step="0.05" value="${this.atmosphere.tyndallIntensity}" />
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>水流强度与水草摇曳</span>
              <span class="aq-control-val" id="aq-atm-flow-val">${Math.round(this.atmosphere.flowStrength * 100)}%</span>
            </div>
            <input type="range" class="aq-slider" id="aq-atm-flow" min="0" max="2.0" step="0.05" value="${this.atmosphere.flowStrength}" />
          </div>
        </div>
      </div>
    `;

    // Bind Main Light Controls
    const powerChk = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-mainlight-power');
    powerChk?.addEventListener('change', () => {
      this.mainLight.enabled = powerChk.checked;
      this.cb.onMainLightChange?.({ enabled: this.mainLight.enabled });
    });

    const presets: Record<string, Partial<MainLightConfig>> = {
      noon: {
        enabled: true,
        colorTempK: 6500,
        colorHex: '#f5faff',
        useCustomColor: false,
        intensity: 1.35,
      },
      wrgb: {
        enabled: true,
        colorTempK: 7800,
        colorHex: '#ffd9ec',
        useCustomColor: true,
        intensity: 1.55,
      },
      sunset: {
        enabled: true,
        colorTempK: 3400,
        colorHex: '#ffb36b',
        useCustomColor: true,
        intensity: 1.05,
      },
      night: {
        enabled: true,
        colorTempK: 9800,
        colorHex: '#3b82f6',
        useCustomColor: true,
        intensity: 0.45,
      },
    };

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-light-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = presets[btn.dataset.lightPreset!];
        if (!p) return;
        this.mainLight = { ...this.mainLight, ...p };
        this.cb.onMainLightChange?.(p);
        this.renderLightingTab();
      });
    });

    const mlHeight = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-ml-height');
    const mlHeightVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-ml-height-val');
    mlHeight?.addEventListener('input', () => {
      this.mainLight.fixtureHeight = parseFloat(mlHeight.value);
      if (mlHeightVal) mlHeightVal.textContent = `${Math.round(this.mainLight.fixtureHeight * 10)} cm`;
      this.cb.onMainLightChange?.({ fixtureHeight: this.mainLight.fixtureHeight });
    });

    const mlInt = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-ml-intensity');
    const mlIntVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-ml-int-val');
    mlInt?.addEventListener('input', () => {
      this.mainLight.intensity = parseFloat(mlInt.value);
      if (mlIntVal) mlIntVal.textContent = `${Math.round(this.mainLight.intensity * 100)}%`;
      this.cb.onMainLightChange?.({ intensity: this.mainLight.intensity });
    });

    const mlKelvin = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-ml-kelvin');
    const mlKelvinVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-ml-kelvin-val');
    const mlColor = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-ml-color');
    const mlColorHex = this.drawerBodyEl.querySelector<HTMLElement>('#aq-ml-color-hex');

    mlKelvin?.addEventListener('input', () => {
      const k = parseInt(mlKelvin.value, 10);
      const hex = kelvinToHex(k);
      this.mainLight.colorTempK = k;
      this.mainLight.colorHex = hex;
      this.mainLight.useCustomColor = false;
      if (mlKelvinVal) mlKelvinVal.textContent = `${k}K`;
      if (mlColor) mlColor.value = hex;
      if (mlColorHex) mlColorHex.textContent = hex;
      this.cb.onMainLightChange?.({ colorTempK: k, colorHex: hex, useCustomColor: false });
    });

    mlColor?.addEventListener('input', () => {
      this.mainLight.colorHex = mlColor.value;
      this.mainLight.useCustomColor = true;
      if (mlColorHex) mlColorHex.textContent = mlColor.value;
      this.cb.onMainLightChange?.({ colorHex: mlColor.value, useCustomColor: true });
    });

    // Bind Add Spotlight
    this.drawerBodyEl.querySelector('#aq-add-spotlight-btn')?.addEventListener('click', () => {
      const created = this.cb.onAddSpotlight?.();
      if (created && typeof created === 'object' && 'id' in created) {
        if (!this.spotlights.some((s) => s.id === created.id)) {
          this.spotlights.push({ ...created });
        }
        this.renderLightingTab();
      }
    });

    // Bind Per-Spotlight Controls
    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-enable]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.spotEnable!;
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) sp.enabled = chk.checked;
        this.cb.onUpdateSpotlight?.(id, { enabled: chk.checked });
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLButtonElement>('[data-spot-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.spotDel!;
        this.spotlights = this.spotlights.filter((s) => s.id !== id);
        this.cb.onRemoveSpotlight?.(id);
        this.renderLightingTab();
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-tx]').forEach((slider) => {
      slider.addEventListener('input', () => {
        const id = slider.dataset.spotTx!;
        const targetX = parseFloat(slider.value);
        const azimuthDeg = (targetX / Math.max(0.5, halfW)) * 45;
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) {
          sp.targetX = targetX;
          sp.azimuthDeg = azimuthDeg;
        }
        const valEl = this.drawerBodyEl.querySelector<HTMLElement>(`[data-spot-tx-val="${id}"]`);
        if (valEl) valEl.textContent = `${(targetX * 10).toFixed(0)} cm`;
        this.cb.onUpdateSpotlight?.(id, { targetX, azimuthDeg });
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-tz]').forEach((slider) => {
      slider.addEventListener('input', () => {
        const id = slider.dataset.spotTz!;
        const targetZ = parseFloat(slider.value);
        const tiltDeg = (targetZ / Math.max(0.5, halfD)) * 35;
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) {
          sp.targetZ = targetZ;
          sp.tiltDeg = tiltDeg;
        }
        const valEl = this.drawerBodyEl.querySelector<HTMLElement>(`[data-spot-tz-val="${id}"]`);
        if (valEl) valEl.textContent = `${(targetZ * 10).toFixed(0)} cm`;
        this.cb.onUpdateSpotlight?.(id, { targetZ, tiltDeg });
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-cone]').forEach((slider) => {
      slider.addEventListener('input', () => {
        const id = slider.dataset.spotCone!;
        const coneAngleDeg = parseFloat(slider.value);
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) sp.coneAngleDeg = coneAngleDeg;
        const valEl = this.drawerBodyEl.querySelector<HTMLElement>(`[data-spot-cone-val="${id}"]`);
        if (valEl) valEl.textContent = `${Math.round(coneAngleDeg)}°`;
        this.cb.onUpdateSpotlight?.(id, { coneAngleDeg });
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-int]').forEach((slider) => {
      slider.addEventListener('input', () => {
        const id = slider.dataset.spotInt!;
        const intensity = parseFloat(slider.value);
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) sp.intensity = intensity;
        const valEl = this.drawerBodyEl.querySelector<HTMLElement>(`[data-spot-int-val="${id}"]`);
        if (valEl) valEl.textContent = intensity.toFixed(2);
        this.cb.onUpdateSpotlight?.(id, { intensity });
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-col]').forEach((picker) => {
      picker.addEventListener('input', () => {
        const id = picker.dataset.spotCol!;
        const colorHex = picker.value;
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) sp.colorHex = colorHex;
        const hexEl = this.drawerBodyEl.querySelector<HTMLElement>(`[data-spot-col-hex="${id}"]`);
        if (hexEl) hexEl.textContent = colorHex;
        const dotEl = this.drawerBodyEl.querySelector<HTMLElement>(
          `[data-spot-card="${id}"] .aq-spot-dot`
        );
        if (dotEl) {
          dotEl.style.background = colorHex;
          dotEl.style.color = colorHex;
        }
        this.cb.onUpdateSpotlight?.(id, { colorHex });
      });
    });

    // Bind Atmosphere Sliders
    const causticsSlider = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-atm-caustics');
    const causticsVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-atm-caustics-val');
    causticsSlider?.addEventListener('input', () => {
      this.atmosphere.causticsIntensity = parseFloat(causticsSlider.value);
      if (causticsVal) {
        causticsVal.textContent = `${Math.round(this.atmosphere.causticsIntensity * 100)}%`;
      }
      this.cb.onAtmosphereChange?.({ causticsIntensity: this.atmosphere.causticsIntensity });
    });

    const tyndallSlider = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-atm-tyndall');
    const tyndallVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-atm-tyndall-val');
    tyndallSlider?.addEventListener('input', () => {
      this.atmosphere.tyndallIntensity = parseFloat(tyndallSlider.value);
      if (tyndallVal) {
        tyndallVal.textContent = `${Math.round(this.atmosphere.tyndallIntensity * 100)}%`;
      }
      this.cb.onAtmosphereChange?.({ tyndallIntensity: this.atmosphere.tyndallIntensity });
    });

    const flowSlider = this.drawerBodyEl.querySelector<HTMLInputElement>('#aq-atm-flow');
    const flowVal = this.drawerBodyEl.querySelector<HTMLElement>('#aq-atm-flow-val');
    flowSlider?.addEventListener('input', () => {
      this.atmosphere.flowStrength = parseFloat(flowSlider.value);
      if (flowVal) {
        flowVal.textContent = `${Math.round(this.atmosphere.flowStrength * 100)}%`;
      }
      this.cb.onAtmosphereChange?.({ flowStrength: this.atmosphere.flowStrength });
    });
  }

  private refreshArmedCardsInDOM(): void {
    this.drawerBodyEl.querySelectorAll<HTMLElement>('[data-hard-card]').forEach((el) => {
      const armed =
        this.activeCatalogItem?.type === 'hardscape' &&
        this.activeCatalogItem.id === el.dataset.hardCard;
      el.classList.toggle('armed', armed);
    });
    this.drawerBodyEl.querySelectorAll<HTMLElement>('[data-plant-card]').forEach((el) => {
      const armed =
        this.activeCatalogItem?.type === 'plant' &&
        this.activeCatalogItem.id === el.dataset.plantCard;
      el.classList.toggle('armed', armed);
    });
  }

  /* ==========================================================================
   * PUBLIC STATE SYNC & IUIModule IMPLEMENTATION
   * ======================================================================== */

  public setCatalogs(data: {
    hardscapeCatalog?: HardscapeAssetDef[];
    plantCatalog?: PlantSpeciesDef[];
    faunaCatalog?: FaunaSpeciesDef[];
    substrates?: SubstrateDef[];
    tankPresets?: TankSpec[];
  }): void {
    if (data.hardscapeCatalog) this.hardscapeCatalog = data.hardscapeCatalog;
    if (data.plantCatalog) this.plantCatalog = data.plantCatalog;
    if (data.faunaCatalog) this.faunaCatalog = data.faunaCatalog;
    if (data.substrates?.length) this.substrates = data.substrates;
    if (data.tankPresets?.length) this.tankPresets = data.tankPresets;

    this.renderTabsNav();
    this.renderActiveDrawerTab();
    this.renderSubbar();
  }

  public syncStats(stats: AppRuntimeStats & { growthDays?: number }): void {
    const now = performance.now();
    const dtSec = Math.min(0.25, Math.max(0, (now - this.lastGrowthTickMs) / 1000));
    this.lastGrowthTickMs = now;

    if (typeof stats.growthDays === 'number' && Number.isFinite(stats.growthDays)) {
      // Authoritative override (e.g. after importing a grown aquascape archive)
      this.simulatedGrowthDays = Math.max(0, stats.growthDays);
    } else if (stats.timeSpeed > 0 && stats.plantCount > 0) {
      // Advance simulated ecological growth days smoothly when time acceleration is on
      this.simulatedGrowthDays += dtSec * stats.timeSpeed * 0.08;
    }

    const prevUndo = this.stats.canUndo;
    const prevRedo = this.stats.canRedo;
    const prevSelected = this.stats.selectedUid;
    const prevSelLabel = this.stats.selectedLabel;
    const prevFaunaCount = this.stats.faunaCount;

    this.stats = { ...stats };
    this.waterFilled = stats.waterFilled;
    this.waterPercent = stats.waterPercent;

    if (stats.timeSpeed !== this.timeSpeed) {
      this.setTimeAcceleration(stats.timeSpeed);
    }

    // Fast targeted DOM updates for 60 FPS zero-jank telemetry
    const fpsEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-fps');
    const dotEl = this.telemetryEl.querySelector<HTMLElement>('.aq-stat-dot');
    const hardEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-hard');
    const plantEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-plant');
    const faunaEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-fauna');
    const waterEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-water');
    const growthEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-growth');

    const fpsRound = Math.max(0, Math.round(stats.fps));
    if (fpsEl) fpsEl.textContent = `${fpsRound}`;
    if (dotEl) dotEl.classList.toggle('warn', fpsRound < 28);
    if (hardEl) hardEl.textContent = `${stats.hardscapeCount}`;
    if (plantEl) plantEl.textContent = `${stats.plantCount}`;
    if (faunaEl) faunaEl.textContent = `${stats.faunaCount}`;
    if (waterEl) waterEl.textContent = `${Math.round(stats.waterPercent)}%`;
    if (growthEl) growthEl.textContent = `${this.simulatedGrowthDays.toFixed(1)}天`;

    this.updateWaterButtonDOM();

    // Update Undo/Redo disabled states without rebuilding dock unless changed
    if (prevUndo !== stats.canUndo || prevRedo !== stats.canRedo) {
      const undoBtn = this.bottomDockEl.querySelector<HTMLButtonElement>('#aq-tool-undo');
      const redoBtn = this.bottomDockEl.querySelector<HTMLButtonElement>('#aq-tool-redo');
      if (undoBtn) undoBtn.disabled = !stats.canUndo;
      if (redoBtn) redoBtn.disabled = !stats.canRedo;
    }

    if (prevSelected !== stats.selectedUid || prevSelLabel !== stats.selectedLabel) {
      this.renderSubbar();
    }

    if (prevFaunaCount !== stats.faunaCount && this.activeTab === 'fauna') {
      if (stats.faunaCount === 0) this.faunaCountsBySpecies.clear();
      this.renderFaunaPopulationBox();
    }
  }

  public syncFaunaPopulation(spawned: SpawnedFauna[] | Record<string, number>): void {
    this.faunaCountsBySpecies.clear();
    if (Array.isArray(spawned)) {
      for (const f of spawned) {
        this.faunaCountsBySpecies.set(
          f.speciesId,
          (this.faunaCountsBySpecies.get(f.speciesId) ?? 0) + 1
        );
      }
      this.stats.faunaCount = spawned.length;
    } else {
      let sum = 0;
      for (const [k, v] of Object.entries(spawned)) {
        if (v > 0) {
          this.faunaCountsBySpecies.set(k, v);
          sum += v;
        }
      }
      this.stats.faunaCount = sum;
    }
    if (this.activeTab === 'fauna') {
      this.renderFaunaPopulationBox();
      this.renderFaunaListOnly();
    }
  }

  public setAppMode(mode: AppMode): void {
    if (this.appMode === mode) return;
    this.appMode = mode;
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-app-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.appMode === mode);
    });
    this.renderBottomCluster();
  }

  public setToolMode(tool: ToolMode): void {
    this.toolMode = tool;
    this.renderBottomCluster();
    if (this.activeTab === 'substrate' || this.activeTab === 'plants') {
      const glueBtn = this.drawerBodyEl.querySelector('#aq-plant-glue-toggle');
      glueBtn?.classList.toggle('active', tool === 'glue');
    }
  }

  public setActiveCatalogItem(item: CatalogItem | null): void {
    this.activeCatalogItem = item;
    this.refreshArmedCardsInDOM();
    this.renderSubbar();
  }

  public setTankPreset(id: TankPresetId): void {
    this.activeTankPresetId = id;
    this.renderTelemetry();
    if (this.activeTab === 'tank' || this.activeTab === 'lighting') {
      this.renderActiveDrawerTab();
    }
  }

  public syncBackdrop(mode: BackdropMode, previewUrl?: string): void {
    this.activeBackdrop = mode;
    if (previewUrl) this.customBackdropThumbUrl = previewUrl;
    if (this.activeTab === 'tank') this.renderTankTab();
  }

  public syncSubstrate(typeId: SubstrateTypeId): void {
    this.activeSubstrateId = typeId;
    if (this.activeTab === 'substrate') this.renderSubstrateTab();
  }

  public setWaterFilled(filled: boolean, ratio?: number): void {
    this.waterFilled = filled;
    if (typeof ratio === 'number') {
      this.waterPercent = ratio <= 1 ? ratio * 100 : ratio;
    }
    this.updateWaterButtonDOM();
    if (this.activeTab === 'fauna' && filled) {
      this.drawerBodyEl.querySelector('#aq-fauna-dry-hint')?.remove();
    }
  }

  public setTimeAcceleration(speed: number): void {
    this.timeSpeed = speed;
    const norm = speed >= 15 ? 20 : speed >= 2 ? 5 : 0;
    const grp = this.topbarEl.querySelector<HTMLElement>('#aq-time-group');
    if (grp) {
      grp.classList.toggle('speed-5x', norm === 5);
      grp.classList.toggle('speed-20x', norm === 20);
    }
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.speed) === norm);
    });
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = preset;
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cam === preset);
    });
  }

  public syncMainLight(config: MainLightConfig): void {
    this.mainLight = { ...config };
    if (this.activeTab === 'lighting') this.renderLightingTab();
  }

  public syncSpotlights(spotlights: SpotlightConfig[]): void {
    this.spotlights = spotlights.map((s) => ({ ...s }));
    if (this.activeTab === 'lighting') this.renderLightingTab();
  }

  public syncAtmosphere(opts: Partial<AtmosphereSettings>): void {
    this.atmosphere = { ...this.atmosphere, ...opts };
    if (this.activeTab === 'lighting') this.renderLightingTab();
  }

  public syncShovelConfig(config: Partial<ShovelBrushConfig>): void {
    this.shovelConfig = { ...this.shovelConfig, ...config };
    if (this.toolMode === 'shovel') this.renderSubbar();
    if (this.activeTab === 'substrate') this.renderSubstrateTab();
  }

  public getShovelConfig(): ShovelBrushConfig {
    return { ...this.shovelConfig };
  }

  public getPlantBrushConfig(): PlantBrushConfig {
    return { ...this.plantBrush };
  }

  public setDrawerCollapsed(collapsed: boolean): void {
    this.drawerCollapsed = collapsed;
    this.rootEl.classList.toggle('aq-drawer-collapsed', collapsed);
  }

  public setImmersive(immersive: boolean): void {
    this.immersive = immersive;
    this.rootEl.classList.toggle('aq-ui-immersive', immersive);
    this.cb.onImmersiveChange?.(immersive);
  }

  public isImmersive(): boolean {
    return this.immersive;
  }

  /** Restore the displayed 「生长 X.X天」 badge (e.g. after importing an archive) */
  public syncGrowthDays(days: number): void {
    this.simulatedGrowthDays = Number.isFinite(days) ? Math.max(0, days) : 0;
    this.lastGrowthTickMs = performance.now();
    const growthEl = this.telemetryEl.querySelector<HTMLElement>('#aq-stat-growth');
    if (growthEl) growthEl.textContent = `${this.simulatedGrowthDays.toFixed(1)}天`;
  }

  /** Current displayed simulated growth days (for saving into .aquascape.json) */
  public getGrowthDays(): number {
    return this.simulatedGrowthDays;
  }

  public selectTab(tab: RightDrawerTabId): void {
    this.activeTab = tab;
    if (this.drawerCollapsed) this.setDrawerCollapsed(false);
    this.renderTabsNav();
    this.renderActiveDrawerTab();
  }

  public showToast(message: string, kind: 'info' | 'success' | 'warn' = 'info'): void {
    const el = document.createElement('div');
    el.className = `aq-toast ${kind}`;
    el.textContent = message;
    this.toastStackEl.appendChild(el);
    window.setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      window.setTimeout(() => el.remove(), 260);
    }, 2400);
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.boundKeyHandler);
    if (this.customBackdropThumbUrl) {
      URL.revokeObjectURL(this.customBackdropThumbUrl);
      this.customBackdropThumbUrl = null;
    }
    this.rootEl.innerHTML = '';
  }
}
