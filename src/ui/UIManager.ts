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
  type ScissorsBrushConfig,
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
import {
  SHOWCASE_MODAL_TEXT,
  SHOWCASE_PRESETS,
  getShowcasePresetText,
  type ShowcasePresetId,
} from '../core/ShowcasePresets';
import { UI_ICONS } from './Icons';
import {
  FAUNA_NAME_EN,
  HARDSCAPE_DESC_EN,
  HARDSCAPE_SUBCATEGORY_EN,
  PLANT_NAME_EN,
  SUPPORTED_LANGUAGES,
  clearManualLanguage,
  detectLanguageByGeoIP,
  getFaunaDisplay,
  getHardscapeDisplay,
  getInitialStoredLanguage,
  getLanguageMeta,
  getLastDetectedRegion,
  getLocalePack,
  getPlantDisplay,
  getSubstrateDisplay,
  getTankPresetDisplay,
  getUIStrings,
  hasManualLanguagePreference,
  localizeSpotlightName,
  normalizeLanguageId,
  persistLanguage,
  resolveInitialLanguage,
  resolveLocalizedItemName,
  type LanguageId,
} from './i18n';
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
  // Language, Drawer Layout & Universal Cancel Sync
  onLanguageChange?: (lang: LanguageId) => void;
  onDrawerLayoutChange?: (
    isOpen: boolean,
    occupiedRightPx: number,
    occupiedBottomPx?: number
  ) => void;
  onCancelAllOperations?: () => void;

  // Top Islands & Mode Bar
  onAppModeChange?: (mode: AppMode) => void;
  onToggleWater?: (targetFilled?: boolean) => void;
  onTimeAccelerationChange?: (speedMultiplier: number) => void;
  onCameraPresetChange?: (preset: CameraPreset) => void;
  onLoadShowcase?: (presetId?: ShowcasePresetId) => void;
  onResetTank?: () => void;
  onImmersiveChange?: (immersive: boolean) => void;

  // Bottom Editing Toolbar, Shovel, Scissors, Glue, Delete, Undo/Redo
  onToolModeChange?: (tool: ToolMode) => void;
  onShovelConfigChange?: (config: ShovelBrushConfig) => void;
  onScissorsConfigChange?: (config: ScissorsBrushConfig) => void;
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
  initialLanguage?: LanguageId;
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

/** Occupied right width (316px drawer + 14px right margin + 6px breathing gap) */
const DRAWER_OCCUPIED_RIGHT_PX = 336;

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

  const meta = sp as unknown as Record<string, unknown>;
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
  private lang: LanguageId;

  // Catalogs
  private tankPresets: TankSpec[];
  private substrates: SubstrateDef[];
  private hardscapeCatalog: HardscapeAssetDef[];
  private plantCatalog: PlantSpeciesDef[];
  private faunaCatalog: FaunaSpeciesDef[];

  // Active Studio State (default to pure Viewing mode with no editing tool armed)
  private appMode: AppMode = 'view';
  private toolMode: ToolMode = 'none';
  private cameraPreset: CameraPreset = 'iso45';
  private activeTab: RightDrawerTabId = 'hardscape';
  private drawerCollapsed = false;
  private immersive = false;
  private openPopover: 'camera' | 'growth' | 'scene' | 'language' | null = null;
  private showcaseModalOpen = false;
  private activeShowcasePresetId: ShowcasePresetId | null = 'nature_valley';
  private lightAdvOpen = false;
  private faunaPopExpanded = false;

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
  private scissorsConfig: ScissorsBrushConfig = {
    mode: 'step',
    targetRatio: 0.55,
    radius: 0.75,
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
  private islandLeftEl!: HTMLElement;
  private topRightBarEl!: HTMLElement;
  private islandRightEl!: HTMLElement;
  private langIslandEl!: HTMLElement;
  private bottomClusterEl!: HTMLElement;
  private subbarSlotEl!: HTMLElement;
  private bottomDockEl!: HTMLElement;
  private rightDrawerEl!: HTMLElement;
  private sheetHeaderEl!: HTMLElement;
  private tabsNavEl!: HTMLElement;
  private drawerBodyEl!: HTMLElement;
  private drawerFooterEl!: HTMLElement;
  private immersiveRestoreEl!: HTMLElement;
  private showcaseModalEl!: HTMLElement;
  private toastStackEl!: HTMLElement;

  // Hidden file inputs
  private backdropFileInput!: HTMLInputElement;
  private gltfFileInput!: HTMLInputElement;
  private sceneFileInput!: HTMLInputElement;

  private boundKeyHandler: (e: KeyboardEvent) => void;
  private boundOutsidePointerHandler: (e: PointerEvent) => void;
  private boundContextMenuHandler: (e: MouseEvent) => void;
  private boundResizeHandler: () => void;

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
    this.lang = normalizeLanguageId(options.initialLanguage) ?? getInitialStoredLanguage('en');
    this.applyDocumentLanguage(false);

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

    if (this.hardscapeCatalog.length === 0 && this.plantCatalog.length === 0) {
      this.activeTab = 'tank';
    }

    // Auto-collapse library drawer on mobile portrait & compact landscape startup
    if (
      typeof window !== 'undefined' &&
      (window.innerWidth <= 768 || window.innerHeight <= 500)
    ) {
      this.drawerCollapsed = true;
    }

    this.buildShell();
    this.renderTopIslands();
    this.renderBottomCluster();
    this.renderTabsNav();
    this.renderActiveDrawerTab();
    this.renderDrawerFooter();
    this.syncStageLayoutOffset(true);

    this.boundKeyHandler = (e: KeyboardEvent) => this.handleGlobalKeyDown(e);
    this.boundOutsidePointerHandler = (e: PointerEvent) => {
      if (this.openPopover && !this.topRightBarEl.contains(e.target as Node)) {
        this.openPopover = null;
        this.renderTopRightControls();
      }
    };
    this.boundContextMenuHandler = (e: MouseEvent) => {
      if (this.openPopover) {
        e.preventDefault();
        this.openPopover = null;
        this.renderTopRightControls();
      }
    };
    this.boundResizeHandler = () => {
      this.syncStageLayoutOffset(true);
    };

    window.addEventListener('keydown', this.boundKeyHandler);
    window.addEventListener('pointerdown', this.boundOutsidePointerHandler, true);
    window.addEventListener('contextmenu', this.boundContextMenuHandler, true);
    window.addEventListener('resize', this.boundResizeHandler);
    window.addEventListener('orientationchange', this.boundResizeHandler);
    window.visualViewport?.addEventListener('resize', this.boundResizeHandler);
  }

  private get t() {
    return getUIStrings(this.lang);
  }

  private applyDocumentLanguage(persist = false): void {
    if (persist) {
      persistLanguage(this.lang);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = getLanguageMeta(this.lang).htmlLang;
      document.title = this.t.docTitle;
    }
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
    ];
    for (const evt of events) {
      el.addEventListener(evt, stop);
    }
    el.addEventListener('contextmenu', (e: MouseEvent) => {
      e.stopPropagation();
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      if (targetTag === 'INPUT' || targetTag === 'TEXTAREA') return;
      e.preventDefault();
      if (
        this.openPopover ||
        this.activeCatalogItem ||
        this.toolMode !== 'none' ||
        this.stats.selectedUid
      ) {
        this.triggerCancelAllOperations();
      }
    });
  }

  /**
   * Unified Cancel action (shared by touch one-tap Cancel pill and UI panel right-click)
   */
  public triggerCancelAllOperations(): void {
    const hadPopover = Boolean(this.openPopover);
    if (this.openPopover) {
      this.openPopover = null;
      this.renderTopRightControls();
    }

    if (this.cb.onCancelAllOperations) {
      this.cb.onCancelAllOperations();
      return;
    }

    let cancelled = hadPopover;
    if (this.activeCatalogItem) {
      this.setActiveCatalogItem(null);
      this.cb.onSelectCatalogItem?.(null);
      cancelled = true;
    }
    if (this.stats.selectedUid || this.stats.selectedLabel) {
      this.stats.selectedUid = null;
      this.stats.selectedKind = null;
      this.stats.selectedLabel = null;
      cancelled = true;
    }
    if (this.toolMode !== 'none') {
      this.setToolMode('none');
      this.cb.onToolModeChange?.('none');
      cancelled = true;
    }
    if (cancelled && this.appMode !== 'view') {
      this.setAppMode('view');
      this.cb.onAppModeChange?.('view');
    }
    this.renderSubbar();
    if (cancelled) {
      this.showToast(this.t.toastCancelAction, 'info');
    }
  }

  /** Attach graceful SVG fallback if a .webp thumbnail fails to load */
  private bindThumbFallbacks(container: HTMLElement): void {
    container.querySelectorAll<HTMLImageElement>('img[data-has-fallback]').forEach((img) => {
      img.addEventListener(
        'error',
        () => {
          img.classList.add('aq-hidden');
          const fb = img.nextElementSibling as HTMLElement | null;
          fb?.classList.remove('aq-hidden');
        },
        { once: true }
      );
    });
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
    this.rootEl.classList.remove('aq-ui-immersive', 'aq-mode-view', 'aq-sheet-open');
    this.rootEl.classList.toggle('aq-drawer-collapsed', this.drawerCollapsed);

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
      this.showToast(this.t.toastCustomBackdrop(file.name), 'success');
      if (this.activeTab === 'tank') this.renderActiveDrawerTab();
      this.backdropFileInput.value = '';
    });

    this.sceneFileInput = document.createElement('input');
    this.sceneFileInput.type = 'file';
    this.sceneFileInput.accept = '.aquascape.json,.json,application/json';
    this.sceneFileInput.className = 'aq-hidden';
    this.sceneFileInput.addEventListener('change', () => {
      const file = this.sceneFileInput.files?.[0];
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
      this.showToast(this.t.toastImportGltf(file.name), 'info');
      this.gltfFileInput.value = '';
    });

    // 1. Minimalist Top Floating Islands + Standalone Top-Right Language Switcher
    this.islandLeftEl = document.createElement('header');
    this.islandLeftEl.className = 'aq-island-left aq-interactive';
    this.isolatePanelEvents(this.islandLeftEl);

    this.topRightBarEl = document.createElement('div');
    this.topRightBarEl.className = 'aq-top-right-bar';

    this.islandRightEl = document.createElement('div');
    this.islandRightEl.className = 'aq-island-right aq-interactive';
    this.isolatePanelEvents(this.islandRightEl);

    this.langIslandEl = document.createElement('div');
    this.langIslandEl.className = 'aq-lang-island aq-interactive';
    this.isolatePanelEvents(this.langIslandEl);

    this.topRightBarEl.append(this.islandRightEl, this.langIslandEl);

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

    // 3. Slim Collapsible Right Panel (converts to iOS Bottom Sheet on <= 768px phones)
    this.rightDrawerEl = document.createElement('aside');
    this.rightDrawerEl.className = 'aq-right-drawer aq-interactive';
    this.isolatePanelEvents(this.rightDrawerEl);

    this.sheetHeaderEl = document.createElement('div');
    this.sheetHeaderEl.className = 'aq-sheet-header';
    this.renderSheetHeader();
    this.bindSheetSwipeToClose(this.sheetHeaderEl);

    this.tabsNavEl = document.createElement('nav');
    this.tabsNavEl.className = 'aq-tabs-nav';

    this.drawerBodyEl = document.createElement('div');
    this.drawerBodyEl.className = 'aq-drawer-body aq-scroll';

    this.drawerFooterEl = document.createElement('div');
    this.drawerFooterEl.className = 'aq-drawer-footer';

    this.rightDrawerEl.append(
      this.sheetHeaderEl,
      this.tabsNavEl,
      this.drawerBodyEl,
      this.drawerFooterEl
    );

    // 4. Immersive Restore Pill
    this.immersiveRestoreEl = document.createElement('div');
    this.immersiveRestoreEl.className = 'aq-immersive-restore aq-interactive';
    this.isolatePanelEvents(this.immersiveRestoreEl);
    this.renderImmersiveRestoreBtn();

    // 5. 8-Preset Showcase Aquascape Gallery Modal Overlay
    this.showcaseModalEl = document.createElement('div');
    this.showcaseModalEl.className = 'aq-modal-backdrop aq-interactive aq-hidden';
    this.showcaseModalEl.setAttribute('role', 'dialog');
    this.showcaseModalEl.setAttribute('aria-modal', 'true');
    this.isolatePanelEvents(this.showcaseModalEl);
    this.showcaseModalEl.addEventListener('click', (e: MouseEvent) => {
      if (e.target === this.showcaseModalEl) {
        this.closeShowcaseModal();
      }
    });
    this.showcaseModalEl.addEventListener('contextmenu', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.closeShowcaseModal();
    });

    // 6. Toast Stack
    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'aq-toast-stack';

    this.rootEl.append(
      this.backdropFileInput,
      this.gltfFileInput,
      this.sceneFileInput,
      this.islandLeftEl,
      this.topRightBarEl,
      this.bottomClusterEl,
      this.rightDrawerEl,
      this.immersiveRestoreEl,
      this.showcaseModalEl,
      this.toastStackEl
    );
  }

  private renderSheetHeader(): void {
    if (!this.sheetHeaderEl) return;
    this.sheetHeaderEl.innerHTML = `
      <button type="button" class="aq-sheet-grabber-btn" id="aq-sheet-grabber-btn" aria-label="${escapeHtml(this.t.closeSheetTip)}">
        <span class="aq-sheet-grabber"></span>
      </button>
      <button type="button" class="aq-sheet-close-btn" id="aq-sheet-close-btn" title="${escapeHtml(this.t.closeSheetTip)}" aria-label="${escapeHtml(this.t.closeSheetTip)}">
        ${UI_ICONS.closeX}
      </button>
    `;
    this.sheetHeaderEl
      .querySelector('#aq-sheet-grabber-btn')
      ?.addEventListener('click', () => this.setDrawerCollapsed(true));
    this.sheetHeaderEl
      .querySelector('#aq-sheet-close-btn')
      ?.addEventListener('click', () => this.setDrawerCollapsed(true));
  }

  private bindSheetSwipeToClose(headerEl: HTMLElement): void {
    let startY: number | null = null;
    headerEl.addEventListener('pointerdown', (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('#aq-sheet-close-btn')) return;
      startY = e.clientY;
    });
    headerEl.addEventListener('pointermove', (e: PointerEvent) => {
      if (startY === null) return;
      if (e.clientY - startY > 38) {
        startY = null;
        this.setDrawerCollapsed(true);
      }
    });
    const reset = () => {
      startY = null;
    };
    headerEl.addEventListener('pointerup', reset);
    headerEl.addEventListener('pointercancel', reset);
  }

  public isMobileBottomSheetMode(): boolean {
    if (typeof window === 'undefined') return false;
    return window.innerWidth <= 768 && window.innerHeight > 500;
  }

  public isCompactLandscapeMode(): boolean {
    if (typeof window === 'undefined') return false;
    return window.innerHeight <= 500;
  }

  /**
   * Occupied right pixel width of the open library drawer (0 on mobile bottom-sheet, collapsed, or immersive).
   */
  public getOccupiedRightPx(): number {
    if (this.drawerCollapsed || this.immersive) return 0;
    if (this.isMobileBottomSheetMode()) return 0;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    if (this.isCompactLandscapeMode()) {
      return vw > 480 ? 286 : 0;
    }
    return DRAWER_OCCUPIED_RIGHT_PX;
  }

  /**
   * Occupied bottom pixel height when mobile bottom-sheet library is open (0 on desktop or when collapsed).
   */
  public getOccupiedBottomPx(): number {
    if (this.drawerCollapsed || this.immersive) return 0;
    if (!this.isMobileBottomSheetMode()) return 0;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
    const measured = Math.round(this.rightDrawerEl?.getBoundingClientRect().height || 0);
    if (measured > 60) return measured;
    return Math.min(Math.round(vh * 0.56), 460);
  }

  public isDrawerOpen(): boolean {
    return !this.drawerCollapsed && !this.immersive;
  }

  private syncStageLayoutOffset(notify = true): void {
    const isOpen = this.isDrawerOpen();
    const sheetOpen = isOpen && this.isMobileBottomSheetMode();
    this.rootEl.classList.toggle('aq-sheet-open', sheetOpen);

    const occupiedRightPx = this.getOccupiedRightPx();
    const occupiedBottomPx = this.getOccupiedBottomPx();
    const offsetX = -Math.round(occupiedRightPx * 0.5);
    this.rootEl.style.setProperty('--aq-occupied-right-px', `${occupiedRightPx}px`);
    this.rootEl.style.setProperty('--aq-stage-offset-x', `${offsetX}px`);

    const drawerBtn = this.islandRightEl?.querySelector<HTMLElement>('#aq-drawer-toggle-btn');
    drawerBtn?.classList.toggle('active', !this.drawerCollapsed);

    if (notify) {
      this.cb.onDrawerLayoutChange?.(isOpen, occupiedRightPx, occupiedBottomPx);
    }
  }

  private renderImmersiveRestoreBtn(): void {
    if (!this.immersiveRestoreEl) return;
    this.immersiveRestoreEl.innerHTML = `
      <button type="button" class="aq-btn aqua" id="aq-exit-immersive-btn">
        ${UI_ICONS.exitFullscreen}
        <span>${escapeHtml(this.t.exitImmersive)}</span>
      </button>
    `;
    this.immersiveRestoreEl
      .querySelector('#aq-exit-immersive-btn')
      ?.addEventListener('click', () => this.setImmersive(false));
  }

  private handleGlobalKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      if (this.showcaseModalOpen) {
        this.closeShowcaseModal();
        return;
      }
      if (this.openPopover) {
        this.openPopover = null;
        this.renderTopRightControls();
        return;
      }
      if (this.immersive) {
        this.setImmersive(false);
        return;
      }
      if (this.activeCatalogItem) {
        this.setActiveCatalogItem(null);
        this.cb.onSelectCatalogItem?.(null);
        this.showToast(this.t.toastCancelPlace, 'info');
      }
    }
  }

  private resolveCatalogItemLabel(item: CatalogItem): string {
    return (
      resolveLocalizedItemName(this.lang, {
        id: item.id,
        rawLabel: item.name,
        hardscapeCatalog: this.hardscapeCatalog,
        plantCatalog: this.plantCatalog,
        faunaCatalog: this.faunaCatalog,
      }) || item.name
    );
  }

  /* ==========================================================================
   * 1. MINIMALIST TOP FLOATING ISLANDS (Left: Brand/Mode/Water · Right: 4 Pills)
   * ======================================================================== */

  private renderTopIslands(): void {
    this.renderLeftIsland();
    this.renderTopRightControls();
  }

  private renderTopRightControls(): void {
    this.renderRightIsland();
    this.renderLangIsland();
  }

  private formatGrowthDaysBadge(): string {
    const dStr = this.simulatedGrowthDays.toFixed(1);
    const unit = this.t.statGrowthUnit(dStr);
    return unit === dStr ? `${dStr}d` : unit;
  }

  private getWaterStatusLabel(pctRound: number): string {
    const t = this.t;
    return this.waterFilled
      ? pctRound < 96
        ? t.waterFilling
        : t.waterDrain
      : pctRound > 4
        ? t.waterDraining
        : t.waterFill;
  }

  private renderLeftIsland(): void {
    const t = this.t;
    const pct = Math.max(0, Math.min(100, Math.round(this.waterPercent)));
    const waterLabel = this.getWaterStatusLabel(pct);
    const isTransitioning = pct > 3 && pct < 97;

    this.islandLeftEl.innerHTML = `
      <div class="aq-brand-mini" title="${escapeHtml(t.brandTitle)}">
        <span class="aq-brand-icon"><img src="./logo.png" alt="Cyber Aquarium" class="aq-brand-logo-img" /></span>
        <span class="aq-brand-name">${escapeHtml(t.brandShort)}</span>
      </div>

      <div class="aq-segmented" role="tablist" aria-label="${escapeHtml(t.modeAria)}">
        <button type="button" class="aq-seg-btn ${this.appMode === 'scape' ? 'active' : ''}" data-app-mode="scape" title="${escapeHtml(t.scapeModeTip)}">
          <span>${escapeHtml(t.scapeMode)}</span>
        </button>
        <button type="button" class="aq-seg-btn ${this.appMode === 'view' ? 'active' : ''}" data-app-mode="view" title="${escapeHtml(t.viewModeTip)}">
          <span>${escapeHtml(t.viewMode)}</span>
        </button>
      </div>

      <button type="button" class="aq-btn aq-water-btn" id="aq-btn-water-toggle" title="${escapeHtml(t.waterBtnTip)}">
        <div class="aq-water-fill-bg" id="aq-water-fill-bg" style="height: ${pct}%"></div>
        <span class="aq-water-btn-content">
          <span id="aq-water-btn-icon" style="display:inline-flex;align-items:center">${this.waterFilled ? UI_ICONS.waterDrain : UI_ICONS.waterDrop}</span>
          <span id="aq-water-btn-label">${escapeHtml(waterLabel)}</span>
          <span class="aq-water-pct ${isTransitioning ? '' : 'aq-hidden'}" id="aq-water-btn-pct">${pct}%</span>
        </span>
      </button>
    `;

    this.islandLeftEl.querySelectorAll<HTMLButtonElement>('[data-app-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.appMode as AppMode;
        if (!mode) return;
        if (mode === 'view') {
          if (this.activeCatalogItem) {
            this.activeCatalogItem = null;
            this.cb.onSelectCatalogItem?.(null);
            this.refreshArmedCardsInDOM();
          }
          if (this.toolMode !== 'none') {
            this.setToolMode('none');
            this.cb.onToolModeChange?.('none');
          }
        }
        if (mode !== this.appMode) {
          this.setAppMode(mode);
          this.cb.onAppModeChange?.(mode);
        }
      });
    });

    this.islandLeftEl.querySelector('#aq-btn-water-toggle')?.addEventListener('click', () => {
      const next = !this.waterFilled;
      this.waterFilled = next;
      this.cb.onToggleWater?.(next);
      this.updateWaterButtonDOM();
    });
  }

  private renderGrowthLabelHtml(): string {
    if (this.timeSpeed <= 0) {
      return escapeHtml(this.t.timeLabel);
    }
    const spd = Math.round(this.timeSpeed);
    const full = this.t.timeRunningLabel(spd);
    const prefix = `${spd}x`;
    const rest = full.startsWith(prefix) ? full.slice(prefix.length) : ` ${full}`;
    return `<span class="aq-growth-short-spd">${escapeHtml(prefix)}</span><span class="aq-growth-running-word">${escapeHtml(rest)}</span>`;
  }

  private renderRightIsland(): void {
    const t = this.t;
    const isGrowing = this.timeSpeed > 0;
    const speedClass = isGrowing ? (this.timeSpeed >= 18 ? 'speed-20x' : 'speed-active') : '';
    const growthLabelHtml = this.renderGrowthLabelHtml();
    const growthTip = isGrowing ? t.timeRunningTip : t.timeTip;
    const showDays = isGrowing || this.simulatedGrowthDays >= 0.1;
    const daysText = this.formatGrowthDaysBadge();

    const fps = Math.max(0, Math.round(this.stats.fps || 60));
    const tankSpec = TANK_PRESETS[this.activeTankPresetId] ?? TANK_PRESETS['80'];
    const tankShort = getTankPresetDisplay(tankSpec, this.lang).shortBadge;

    this.islandRightEl.innerHTML = `
      <!-- 1. Camera & Immersive Popover -->
      <div class="aq-popover-wrap">
        <button type="button" class="aq-btn ghost ${this.openPopover === 'camera' ? 'active' : ''}" id="aq-cam-menu-btn" title="${escapeHtml(t.camMenuTip)}">
          ${UI_ICONS.cameraView}
          <span>${escapeHtml(t.camMenuLabel)}</span>
          <span class="aq-chevron-mini">${UI_ICONS.chevronDown}</span>
        </button>
        ${
          this.openPopover === 'camera'
            ? `<div class="aq-popover-menu" role="menu">
                <button type="button" class="aq-menu-item ${this.cameraPreset === 'front' ? 'active' : ''}" data-cam="front">
                  <span class="aq-menu-item-left">${UI_ICONS.camFront}<span>${escapeHtml(t.camFront)}</span></span>
                  ${this.cameraPreset === 'front' ? UI_ICONS.check : ''}
                </button>
                <button type="button" class="aq-menu-item ${this.cameraPreset === 'top' ? 'active' : ''}" data-cam="top">
                  <span class="aq-menu-item-left">${UI_ICONS.camTop}<span>${escapeHtml(t.camTop)}</span></span>
                  ${this.cameraPreset === 'top' ? UI_ICONS.check : ''}
                </button>
                <button type="button" class="aq-menu-item ${this.cameraPreset === 'iso45' ? 'active' : ''}" data-cam="iso45">
                  <span class="aq-menu-item-left">${UI_ICONS.camIso}<span>${escapeHtml(t.camIso)}</span></span>
                  ${this.cameraPreset === 'iso45' ? UI_ICONS.check : ''}
                </button>
                <div class="aq-menu-sep"></div>
                <button type="button" class="aq-menu-item" id="aq-btn-immersive" title="${escapeHtml(t.immersiveTip)}">
                  <span class="aq-menu-item-left">${UI_ICONS.fullscreen}<span>${escapeHtml(t.immersive)}</span></span>
                </button>
              </div>`
            : ''
        }
      </div>

      <!-- 2. Growth Button: Opens speed popover when OFF, stops immediately on 1 click when RUNNING -->
      <div class="aq-popover-wrap">
        <button type="button" class="aq-btn ghost aq-growth-btn ${speedClass} ${!isGrowing && this.openPopover === 'growth' ? 'active' : ''}" id="aq-growth-btn" title="${escapeHtml(growthTip)}">
          ${UI_ICONS.leafPulse}
          <span id="aq-growth-btn-label">${growthLabelHtml}</span>
          <span class="aq-growth-day-tag ${showDays ? '' : 'aq-hidden'}" id="aq-growth-btn-days">${escapeHtml(daysText)}</span>
          ${!isGrowing ? `<span class="aq-chevron-mini">${UI_ICONS.chevronDown}</span>` : ''}
        </button>
        ${
          !isGrowing && this.openPopover === 'growth'
            ? `<div class="aq-popover-menu" role="menu">
                <button type="button" class="aq-menu-item" data-growth-speed="2">
                  <span class="aq-menu-item-left">${UI_ICONS.leafPulse}<span>${escapeHtml(t.growthOpt2x)}</span></span>
                </button>
                <button type="button" class="aq-menu-item" data-growth-speed="5">
                  <span class="aq-menu-item-left">${UI_ICONS.leafPulse}<span>${escapeHtml(t.growthOpt5x)}</span></span>
                </button>
                <button type="button" class="aq-menu-item" data-growth-speed="10">
                  <span class="aq-menu-item-left">${UI_ICONS.leafPulse}<span>${escapeHtml(t.growthOpt10x)}</span></span>
                </button>
                <button type="button" class="aq-menu-item" data-growth-speed="20">
                  <span class="aq-menu-item-left">${UI_ICONS.leafPulse}<span>${escapeHtml(t.growthOpt20x)}</span></span>
                </button>
              </div>`
            : ''
        }
      </div>

      <!-- 3. Scene Menu (⋯) Popover -->
      <div class="aq-popover-wrap">
        <button type="button" class="aq-btn ghost ${this.openPopover === 'scene' ? 'active' : ''}" id="aq-scene-menu-btn" title="${escapeHtml(t.sceneMenuTip)}">
          ${UI_ICONS.dotsMenu}
          <span>${escapeHtml(t.sceneMenuLabel)}</span>
        </button>
        ${
          this.openPopover === 'scene'
            ? `<div class="aq-popover-menu wide" role="menu">
                <button type="button" class="aq-menu-item" id="aq-btn-showcase" title="${escapeHtml(t.showcaseTip)}">
                  <span class="aq-menu-item-left">${UI_ICONS.sparkles}<span>${escapeHtml(t.showcase)}</span></span>
                </button>
                <button type="button" class="aq-menu-item" id="aq-btn-export-scene" title="${escapeHtml(t.saveArchiveTip)}">
                  <span class="aq-menu-item-left">${UI_ICONS.download}<span>${escapeHtml(t.saveArchive)}</span></span>
                </button>
                <button type="button" class="aq-menu-item" id="aq-btn-import-scene" title="${escapeHtml(t.importArchiveTip)}">
                  <span class="aq-menu-item-left">${UI_ICONS.folderOpen}<span>${escapeHtml(t.importArchive)}</span></span>
                </button>
                <button type="button" class="aq-menu-item danger" id="aq-btn-reset" title="${escapeHtml(t.resetTip)}">
                  <span class="aq-menu-item-left">${UI_ICONS.resetTrash}<span>${escapeHtml(t.reset)}</span></span>
                </button>
                <div class="aq-menu-sep"></div>
                <div class="aq-menu-stats" id="aq-menu-stats-line">
                  <span id="aq-menu-fps">${fps}</span> FPS · ${escapeHtml(tankShort)} · ${escapeHtml(t.statShortHard)} <span id="aq-menu-hard">${this.stats.hardscapeCount}</span> · ${escapeHtml(t.statShortPlant)} <span id="aq-menu-plant">${this.stats.plantCount}</span> · ${escapeHtml(t.statShortFauna)} <span id="aq-menu-fauna">${this.stats.faunaCount}</span>
                </div>
              </div>`
            : ''
        }
      </div>

      <div class="aq-divider-v"></div>

      <!-- 4. Library Drawer Toggle -->
      <button type="button" class="aq-btn ghost ${!this.drawerCollapsed ? 'active' : ''}" id="aq-drawer-toggle-btn" title="${escapeHtml(t.libraryBtnTip)}">
        ${UI_ICONS.panelSidebar}
        <span>${escapeHtml(t.libraryBtnLabel)}</span>
      </button>
    `;

    // Popover Toggles
    this.islandRightEl.querySelector('#aq-cam-menu-btn')?.addEventListener('click', () => {
      this.openPopover = this.openPopover === 'camera' ? null : 'camera';
      this.renderTopRightControls();
    });

    this.islandRightEl.querySelector('#aq-scene-menu-btn')?.addEventListener('click', () => {
      this.openPopover = this.openPopover === 'scene' ? null : 'scene';
      this.renderTopRightControls();
    });

    // Camera Presets & Immersive inside Camera Popover
    this.islandRightEl.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.cam as CameraPreset;
        this.openPopover = null;
        this.setCameraPreset(preset);
        this.cb.onCameraPresetChange?.(preset);
      });
    });

    this.islandRightEl.querySelector('#aq-btn-immersive')?.addEventListener('click', () => {
      this.openPopover = null;
      this.renderTopRightControls();
      this.setImmersive(true);
    });

    // Growth Button: if running -> stop immediately in 1 click; if off -> toggle speed selection popover
    this.islandRightEl.querySelector('#aq-growth-btn')?.addEventListener('click', () => {
      if (this.timeSpeed > 0) {
        this.openPopover = null;
        this.setTimeAcceleration(0);
        this.cb.onTimeAccelerationChange?.(0);
        this.renderTopRightControls();
        this.showToast(this.t.toastSpeedOff, 'info');
      } else {
        this.openPopover = this.openPopover === 'growth' ? null : 'growth';
        this.renderTopRightControls();
      }
    });

    // Growth Speed Selection Options (2x / 5x / 10x / 20x)
    this.islandRightEl.querySelectorAll<HTMLButtonElement>('[data-growth-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number(btn.dataset.growthSpeed ?? 0);
        if (spd > 0) {
          this.openPopover = null;
          this.setTimeAcceleration(spd);
          this.cb.onTimeAccelerationChange?.(spd);
          this.renderTopRightControls();
          this.showToast(this.t.toastSpeedOn(spd), 'success');
        }
      });
    });

    // Scene Menu Actions
    this.islandRightEl.querySelector('#aq-btn-showcase')?.addEventListener('click', () => {
      this.openPopover = null;
      this.renderTopRightControls();
      this.openShowcaseModal();
    });

    this.islandRightEl.querySelector('#aq-btn-export-scene')?.addEventListener('click', () => {
      this.openPopover = null;
      this.renderTopRightControls();
      this.triggerExportScene();
    });

    this.islandRightEl.querySelector('#aq-btn-import-scene')?.addEventListener('click', () => {
      this.openPopover = null;
      this.renderTopRightControls();
      this.openImportSceneDialog();
    });

    this.islandRightEl.querySelector('#aq-btn-reset')?.addEventListener('click', () => {
      this.openPopover = null;
      this.activeShowcasePresetId = null;
      this.simulatedGrowthDays = 0;
      this.setTimeAcceleration(0);
      this.cb.onTimeAccelerationChange?.(0);
      this.faunaCountsBySpecies.clear();
      this.setActiveCatalogItem(null);
      this.cb.onResetTank?.();
      this.renderTopRightControls();
      this.renderDrawerFooter();
      if (this.activeTab === 'fauna') this.renderActiveDrawerTab();
      this.showToast(this.t.toastReset, 'warn');
    });

    // Right Drawer Toggle
    this.islandRightEl.querySelector('#aq-drawer-toggle-btn')?.addEventListener('click', () => {
      this.setDrawerCollapsed(!this.drawerCollapsed);
    });
  }

  private renderLangIsland(): void {
    if (!this.langIslandEl) return;
    const t = this.t;
    const meta = getLanguageMeta(this.lang);
    const isOpen = this.openPopover === 'language';
    const isAuto = !hasManualLanguagePreference();
    const regionInfo = getLastDetectedRegion();
    const regionLabel = regionInfo.countryCode || t.langRegionFallback;
    const autoDetail = isAuto ? `${regionLabel} · ${meta.shortCode}` : regionLabel;
    const btnTitle = isAuto
      ? `${t.menuLangLabel}: ${meta.nativeName} (${t.langDetectedTip(regionLabel)})`
      : `${t.menuLangLabel}: ${meta.nativeName} · ${t.langSwitchTip}`;

    this.langIslandEl.innerHTML = `
      <div class="aq-popover-wrap">
        <button
          type="button"
          class="aq-lang-trigger-btn ${isOpen ? 'active' : ''}"
          id="aq-lang-switcher-btn"
          aria-haspopup="menu"
          aria-expanded="${isOpen ? 'true' : 'false'}"
          aria-label="${escapeHtml(t.menuLangLabel)}"
          title="${escapeHtml(btnTitle)}"
        >
          <span class="aq-lang-trigger-icon" aria-hidden="true">${UI_ICONS.languages}</span>
          <span class="aq-lang-trigger-code">${escapeHtml(meta.shortCode)}</span>
          ${isAuto ? `<span class="aq-lang-auto-dot" aria-hidden="true"></span>` : ''}
          <span class="aq-chevron-mini">${UI_ICONS.chevronDown}</span>
        </button>
        ${
          isOpen
            ? `<div class="aq-popover-menu aq-lang-popover" role="menu" aria-label="${escapeHtml(t.menuLangLabel)}">
                <button
                  type="button"
                  class="aq-menu-item aq-lang-auto-item ${isAuto ? 'active' : ''}"
                  id="aq-lang-auto-btn"
                  role="menuitemradio"
                  aria-checked="${isAuto ? 'true' : 'false'}"
                  title="${escapeHtml(t.langDetectedTip(regionLabel))}"
                >
                  <span class="aq-menu-item-left">
                    ${UI_ICONS.globe}
                    <span class="aq-lang-auto-copy">
                      <span class="aq-lang-auto-title">${escapeHtml(t.langAutoOption)}</span>
                      <span class="aq-lang-auto-sub">${escapeHtml(autoDetail)}</span>
                    </span>
                  </span>
                  ${isAuto ? UI_ICONS.check : ''}
                </button>
                <div class="aq-menu-sep"></div>
                <div class="aq-lang-list">
                  ${SUPPORTED_LANGUAGES.map((item) => {
                    const isCurrent = item.id === this.lang;
                    return `
                      <button
                        type="button"
                        class="aq-menu-item aq-lang-option ${isCurrent ? 'active' : ''}"
                        data-lang-id="${item.id}"
                        role="menuitemradio"
                        aria-checked="${!isAuto && isCurrent ? 'true' : 'false'}"
                      >
                        <span class="aq-menu-item-left">
                          <span class="aq-lang-opt-code">${escapeHtml(item.shortCode)}</span>
                          <span class="aq-lang-opt-name">${escapeHtml(item.nativeName)}</span>
                        </span>
                        ${isCurrent ? UI_ICONS.check : ''}
                      </button>
                    `;
                  }).join('')}
                </div>
              </div>`
            : ''
        }
      </div>
    `;

    this.langIslandEl.querySelector('#aq-lang-switcher-btn')?.addEventListener('click', () => {
      this.openPopover = this.openPopover === 'language' ? null : 'language';
      this.renderTopRightControls();
    });

    this.langIslandEl.querySelector('#aq-lang-auto-btn')?.addEventListener('click', () => {
      this.handleAutoLanguageReset();
    });

    this.langIslandEl.querySelectorAll<HTMLButtonElement>('[data-lang-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = normalizeLanguageId(btn.dataset.langId);
        if (nextLang) {
          this.handleUserLanguageSelect(nextLang);
        }
      });
    });
  }

  private handleUserLanguageSelect(nextLang: LanguageId): void {
    const wasManual = hasManualLanguagePreference();
    const changed = nextLang !== this.lang;
    this.openPopover = null;
    this.setLanguage(nextLang, { persist: true });
    if (changed) {
      this.cb.onLanguageChange?.(nextLang);
    }
    if (changed || !wasManual) {
      this.showToast(this.t.toastLangSwitched, 'info');
    }
  }

  private handleAutoLanguageReset(): void {
    this.openPopover = null;
    clearManualLanguage();
    const resolved = resolveInitialLanguage('en');
    const changed = resolved !== this.lang;
    this.setLanguage(resolved, { persist: false });
    if (changed) {
      this.cb.onLanguageChange?.(resolved);
    }
    this.showToast(
      this.t.toastLangAutoReset(getLanguageMeta(resolved).nativeName),
      'info'
    );

    void detectLanguageByGeoIP({ force: true }).then((info) => {
      if (!info || hasManualLanguagePreference()) return;
      if (info.lang !== this.lang) {
        this.setLanguage(info.lang, { persist: false });
        this.cb.onLanguageChange?.(info.lang);
        this.showToast(
          this.t.toastLangAutoDetected(getLanguageMeta(info.lang).nativeName),
          'info'
        );
      } else {
        this.renderLangIsland();
      }
    });
  }

  /* ==========================================================================
   * 8-PRESET SHOWCASE AQUASCAPE GALLERY MODAL
   * ======================================================================== */

  public openShowcaseModal(): void {
    if (!this.showcaseModalEl) return;
    this.showcaseModalOpen = true;
    this.renderShowcaseModal();
    this.showcaseModalEl.classList.remove('aq-hidden');
  }

  public closeShowcaseModal(): void {
    if (!this.showcaseModalEl) return;
    this.showcaseModalOpen = false;
    this.showcaseModalEl.classList.add('aq-hidden');
  }

  public setActiveShowcasePreset(presetId: ShowcasePresetId | null): void {
    this.activeShowcasePresetId = presetId;
    if (this.showcaseModalOpen) {
      this.renderShowcaseModal();
    }
  }

  private renderShowcaseModal(): void {
    if (!this.showcaseModalEl) return;
    const modalText = SHOWCASE_MODAL_TEXT[this.lang] ?? SHOWCASE_MODAL_TEXT.en;

    this.showcaseModalEl.innerHTML = `
      <div class="aq-showcase-modal" role="document">
        <div class="aq-showcase-modal-header">
          <div class="aq-showcase-modal-title-wrap">
            <span class="aq-showcase-modal-icon" aria-hidden="true">${UI_ICONS.sparkles}</span>
            <div class="aq-showcase-modal-headings">
              <h2 class="aq-showcase-modal-title">${escapeHtml(modalText.title)}</h2>
              <p class="aq-showcase-modal-subtitle">${escapeHtml(modalText.subtitle)}</p>
            </div>
          </div>
          <button
            type="button"
            class="aq-showcase-close-btn"
            id="aq-showcase-close-btn"
            title="${escapeHtml(modalText.closeLabel)}"
            aria-label="${escapeHtml(modalText.closeLabel)}"
          >
            ${UI_ICONS.closeX}
          </button>
        </div>

        <div class="aq-showcase-modal-body aq-scroll">
          <div class="aq-showcase-grid">
            ${SHOWCASE_PRESETS.map((preset) => {
              const text = getShowcasePresetText(preset.id, this.lang);
              const isActive = this.activeShowcasePresetId === preset.id;
              const tankSpec = TANK_PRESETS[preset.tankPresetId];
              const sizeBadge = tankSpec
                ? getTankPresetDisplay(tankSpec, this.lang).shortBadge
                : `${preset.tankPresetId}cm`;
              return `
                <button
                  type="button"
                  class="aq-preset-card ${isActive ? 'active' : ''}"
                  data-showcase-preset="${escapeHtml(preset.id)}"
                  style="--aq-preset-accent: ${escapeHtml(preset.accentColor)}"
                >
                  <div class="aq-preset-thumb">
                    <img
                      src="./${escapeHtml(preset.thumbnail)}"
                      alt="${escapeHtml(text.name)}"
                      class="aq-preset-thumb-img"
                      loading="lazy"
                      decoding="async"
                      data-has-fallback="1"
                    />
                    <div class="aq-preset-thumb-fallback aq-hidden">
                      <span class="aq-preset-fallback-icon">${UI_ICONS.sparkles}</span>
                      <span class="aq-preset-fallback-label">${escapeHtml(text.name)}</span>
                    </div>
                    <span class="aq-preset-size-badge">${escapeHtml(sizeBadge)}</span>
                    ${
                      isActive
                        ? `<span class="aq-preset-active-badge">${escapeHtml(modalText.activeBadge)}</span>`
                        : ''
                    }
                  </div>
                  <div class="aq-preset-info">
                    <div class="aq-preset-name">${escapeHtml(text.name)}</div>
                    <div class="aq-preset-desc">${escapeHtml(text.subtitle)}</div>
                    <div class="aq-preset-footer">
                      <div class="aq-preset-tags">
                        <span class="aq-preset-tag"><span class="aq-preset-dot"></span>${escapeHtml(text.tags[0])}</span>
                        <span class="aq-preset-tag">${escapeHtml(text.tags[1])}</span>
                      </div>
                      <span class="aq-preset-load-cue">${escapeHtml(modalText.loadBtn)}</span>
                    </div>
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;

    this.bindThumbFallbacks(this.showcaseModalEl);

    this.showcaseModalEl
      .querySelector('#aq-showcase-close-btn')
      ?.addEventListener('click', () => this.closeShowcaseModal());

    this.showcaseModalEl
      .querySelectorAll<HTMLButtonElement>('[data-showcase-preset]')
      .forEach((card) => {
        card.addEventListener('click', () => {
          const presetId = card.dataset.showcasePreset as ShowcasePresetId;
          if (!presetId) return;
          this.activeShowcasePresetId = presetId;
          this.closeShowcaseModal();
          if (this.cb.onLoadShowcase) {
            this.cb.onLoadShowcase(presetId);
          } else {
            const presetText = getShowcasePresetText(presetId, this.lang);
            this.showToast(`${this.t.toastShowcase} · ${presetText.name}`, 'success');
          }
        });
      });
  }

  /* ==========================================================================
   * SAVE / EXPORT & IMPORT AQUASCAPE ARCHIVE (.aquascape.json)
   * ======================================================================== */

  private triggerExportScene(): void {
    if (!this.cb.onExportScene) {
      this.showToast(this.t.toastExportMissing, 'warn');
      return;
    }
    try {
      this.cb.onExportScene();
    } catch (err) {
      console.error('[UIManager] onExportScene failed', err);
      this.showToast(this.t.toastExportFail, 'warn');
    }
  }

  /** Open the hidden file picker for `.aquascape.json` archives */
  public openImportSceneDialog(): void {
    if (!this.cb.onImportScene) {
      this.showToast(this.t.toastImportMissing, 'warn');
      return;
    }
    this.sceneFileInput.click();
  }

  private handleSceneFileImport(file: File): void {
    if (!this.cb.onImportScene) return;
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      this.showToast(this.t.toastBadFileType(file.name), 'warn');
      return;
    }
    try {
      const result = this.cb.onImportScene(file);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch((err: unknown) => {
          console.error('[UIManager] onImportScene failed', err);
          this.showToast(this.t.toastImportCorrupt, 'warn');
        });
      }
    } catch (err) {
      console.error('[UIManager] onImportScene failed', err);
      this.showToast(this.t.toastImportCorrupt, 'warn');
    }
  }

  private updateWaterButtonDOM(): void {
    const fillBg = this.islandLeftEl.querySelector<HTMLElement>('#aq-water-fill-bg');
    const iconEl = this.islandLeftEl.querySelector<HTMLElement>('#aq-water-btn-icon');
    const labelEl = this.islandLeftEl.querySelector<HTMLElement>('#aq-water-btn-label');
    const pctEl = this.islandLeftEl.querySelector<HTMLElement>('#aq-water-btn-pct');
    const pct = Math.max(0, Math.min(100, Math.round(this.waterPercent)));
    const isTransitioning = pct > 3 && pct < 97;

    if (fillBg) fillBg.style.height = `${pct}%`;
    if (iconEl) iconEl.innerHTML = this.waterFilled ? UI_ICONS.waterDrain : UI_ICONS.waterDrop;
    if (pctEl) {
      pctEl.textContent = `${pct}%`;
      pctEl.classList.toggle('aq-hidden', !isTransitioning);
    }
    if (labelEl) {
      labelEl.textContent = this.getWaterStatusLabel(pct);
    }
  }

  private renderDrawerFooter(): void {
    if (!this.drawerFooterEl) return;
    const t = this.t;
    const fps = Math.max(0, Math.round(this.stats.fps || 60));
    const tankSpec = TANK_PRESETS[this.activeTankPresetId] ?? TANK_PRESETS['80'];
    const tankShort = getTankPresetDisplay(tankSpec, this.lang).shortBadge;

    this.drawerFooterEl.innerHTML = `
      <span><span id="aq-stat-fps">${fps}</span> FPS · <span id="aq-stat-tank">${escapeHtml(tankShort)}</span></span>
      <span>${escapeHtml(t.statShortHard)} <span id="aq-stat-hard">${this.stats.hardscapeCount}</span> · ${escapeHtml(t.statShortPlant)} <span id="aq-stat-plant">${this.stats.plantCount}</span> · ${escapeHtml(t.statShortFauna)} <span id="aq-stat-fauna">${this.stats.faunaCount}</span></span>
    `;
  }

  /* ==========================================================================
   * 2. MINIMAL BOTTOM EDITING TOOLBAR & SUB-BARS (Hidden in View Mode)
   * ======================================================================== */

  private renderBottomCluster(): void {
    this.renderSubbar();
    this.renderBottomDock();
  }

  private renderSubbar(): void {
    this.subbarSlotEl.innerHTML = '';
    const t = this.t;

    const cancelPillHtml = `<button type="button" class="aq-cancel-pill-btn" data-cancel-op="1" title="${escapeHtml(t.cancelOpTip)}">${UI_ICONS.closeX}<span>${escapeHtml(t.cancelOpLabel)}</span></button>`;

    // 1) Shovel Contextual Floating Sub-Bar
    if (this.toolMode === 'shovel') {
      const shovelBar = document.createElement('div');
      shovelBar.className = 'aq-subbar';
      shovelBar.innerHTML = `
        <span class="aq-subbar-label">${UI_ICONS.toolShovel} ${escapeHtml(t.shovelBarTitle)}</span>
        <div class="aq-segmented">
          <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'raise' ? 'active' : ''}" data-shovel-act="raise">${escapeHtml(t.shovelRaise)}</button>
          <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'lower' ? 'active' : ''}" data-shovel-act="lower">${escapeHtml(t.shovelLower)}</button>
          <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'smooth' ? 'active' : ''}" data-shovel-act="smooth">${escapeHtml(t.shovelSmooth)}</button>
        </div>
        <label class="aq-inline-slider">
          <span>${escapeHtml(t.brushRadius)}</span>
          <input type="range" class="aq-slider" id="aq-sub-radius" min="0.25" max="2.5" step="0.05" value="${this.shovelConfig.radius}" />
          <span id="aq-sub-radius-val">${Math.round(this.shovelConfig.radius * 10)}cm</span>
        </label>
        <label class="aq-inline-slider">
          <span>${escapeHtml(t.brushStrength)}</span>
          <input type="range" class="aq-slider" id="aq-sub-strength" min="0.05" max="1.0" step="0.05" value="${this.shovelConfig.strength}" />
          <span id="aq-sub-strength-val">${Math.round(this.shovelConfig.strength * 100)}%</span>
        </label>
        <div class="aq-glue-quick-chips">
          <button type="button" class="aq-mini-chip" data-slope="front_low_back_high" title="${escapeHtml(t.slopeBackTip)}">${escapeHtml(t.slopeBackShort)}</button>
          <button type="button" class="aq-mini-chip" data-slope="island_center" title="${escapeHtml(t.slopeIslandTip)}">${escapeHtml(t.slopeIslandShort)}</button>
          <button type="button" class="aq-mini-chip" data-slope="flat" title="${escapeHtml(t.slopeFlatTip)}">${escapeHtml(t.slopeFlatShort)}</button>
        </div>
        ${cancelPillHtml}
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
          this.showToast(this.t.toastSlopeApplied, 'success');
        });
      });

      this.subbarSlotEl.appendChild(shovelBar);
    }

    // 1b) Aquascape Scissors Height-Trimming Sub-Bar
    if (this.toolMode === 'scissors') {
      const scisBar = document.createElement('div');
      scisBar.className = 'aq-subbar';
      const isStep = this.scissorsConfig.mode === 'step';
      const curTarget = Math.round(this.scissorsConfig.targetRatio * 100);

      scisBar.innerHTML = `
        <span class="aq-subbar-label">${UI_ICONS.toolScissors} ${escapeHtml(t.scissorsBarTitle)}</span>
        <div class="aq-segmented">
          <button type="button" class="aq-seg-btn ${!isStep && curTarget === 35 ? 'active' : ''}" data-scis-preset="0.35">${escapeHtml(t.scissorsLow)}</button>
          <button type="button" class="aq-seg-btn ${!isStep && curTarget === 55 ? 'active' : ''}" data-scis-preset="0.55">${escapeHtml(t.scissorsMid)}</button>
          <button type="button" class="aq-seg-btn ${!isStep && curTarget === 75 ? 'active' : ''}" data-scis-preset="0.75">${escapeHtml(t.scissorsLight)}</button>
          <button type="button" class="aq-seg-btn ${isStep ? 'active' : ''}" data-scis-preset="step" title="${escapeHtml(t.scissorsStepTip)}">${escapeHtml(t.scissorsStep)}</button>
        </div>
        <label class="aq-inline-slider">
          <span>${escapeHtml(t.scissorsRadius)}</span>
          <input type="range" class="aq-slider" id="aq-scis-radius" min="0.3" max="2.0" step="0.05" value="${this.scissorsConfig.radius}" />
          <span id="aq-scis-radius-val">${Math.round(this.scissorsConfig.radius * 10)}cm</span>
        </label>
        ${cancelPillHtml}
      `;

      scisBar.querySelectorAll<HTMLButtonElement>('[data-scis-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.scisPreset!;
          if (val === 'step') {
            this.scissorsConfig.mode = 'step';
          } else {
            this.scissorsConfig.mode = 'target';
            this.scissorsConfig.targetRatio = parseFloat(val);
          }
          this.cb.onScissorsConfigChange?.({ ...this.scissorsConfig });
          this.renderSubbar();
        });
      });

      const scisRad = scisBar.querySelector<HTMLInputElement>('#aq-scis-radius');
      const scisRadVal = scisBar.querySelector<HTMLElement>('#aq-scis-radius-val');
      scisRad?.addEventListener('input', () => {
        this.scissorsConfig.radius = parseFloat(scisRad.value);
        if (scisRadVal) scisRadVal.textContent = `${Math.round(this.scissorsConfig.radius * 10)}cm`;
        this.cb.onScissorsConfigChange?.({ ...this.scissorsConfig });
      });

      this.subbarSlotEl.appendChild(scisBar);
    }

    // 2) Aquascape Glue Contextual Helper Banner
    if (this.toolMode === 'glue') {
      const glueBanner = document.createElement('div');
      glueBanner.className = 'aq-subbar aq-glue-banner';

      const epiphyteCandidates = this.getQuickGlueCandidates();
      const currentName = this.activeCatalogItem?.canGlue
        ? this.resolveCatalogItemLabel(this.activeCatalogItem)
        : t.glueNoneSelected;

      glueBanner.innerHTML = `
        <span class="aq-subbar-label" style="color: var(--aq-aqua-400)">
          ${UI_ICONS.toolGlue}
          <span>${escapeHtml(t.toolGlue)}</span>
        </span>
        <span class="aq-glue-selected-pill">${escapeHtml(currentName)}</span>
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
        ${cancelPillHtml}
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

    // 3) Active Placement Indicator Pill
    if (this.activeCatalogItem && this.toolMode !== 'glue') {
      const placeBar = document.createElement('div');
      placeBar.className = 'aq-subbar';
      const itemLabel = this.resolveCatalogItemLabel(this.activeCatalogItem);
      const modeDesc =
        this.activeCatalogItem.type === 'plant' && this.plantBrush.multiClump
          ? t.placingMulti(this.plantBrush.clumpCount)
          : t.placingSingle;
      placeBar.innerHTML = `
        <span class="aq-subbar-label">${escapeHtml(t.placingPrefix)}${escapeHtml(itemLabel)}</span>
        <span style="font-size:11px; color:var(--aq-text-secondary)">${escapeHtml(modeDesc)}</span>
        <button type="button" class="aq-cancel-pill-btn" id="aq-cancel-place-btn" data-cancel-op="1" title="${escapeHtml(t.cancelOpTip)}">${UI_ICONS.closeX}<span>${escapeHtml(t.cancelOpLabel)}</span></button>
      `;
      this.subbarSlotEl.appendChild(placeBar);
    } else if (
      this.stats.selectedLabel &&
      this.toolMode !== 'shovel' &&
      this.toolMode !== 'scissors' &&
      this.toolMode !== 'glue'
    ) {
      const selBar = document.createElement('div');
      selBar.className = 'aq-subbar';
      const localizedSel = resolveLocalizedItemName(this.lang, {
        rawLabel: this.stats.selectedLabel,
        hardscapeCatalog: this.hardscapeCatalog,
        plantCatalog: this.plantCatalog,
        faunaCatalog: this.faunaCatalog,
      });
      selBar.innerHTML = `
        <span style="font-size:11.5px; color:var(--aq-text-secondary)"><strong style="color:var(--aq-emerald-400)">${escapeHtml(localizedSel)}</strong></span>
        <button type="button" class="aq-mini-chip" id="aq-sub-del-sel" style="color:#fda4af; border-color:rgba(251,113,133,0.35)">${escapeHtml(t.toolDelete)}</button>
        ${cancelPillHtml}
      `;
      selBar.querySelector('#aq-sub-del-sel')?.addEventListener('click', () => {
        this.cb.onDeleteSelected?.();
      });
      this.subbarSlotEl.appendChild(selBar);
    } else if (this.toolMode !== 'none' && this.toolMode !== 'shovel' && this.toolMode !== 'scissors' && this.toolMode !== 'glue') {
      // Active transform/delete tool with no object selected yet: provide one-tap Cancel pill for touch users
      const toolBar = document.createElement('div');
      toolBar.className = 'aq-subbar';
      const activeToolLabel =
        this.toolMode === 'rotate'
          ? t.toolRotate
          : this.toolMode === 'scale'
            ? t.toolScale
            : this.toolMode === 'delete'
              ? t.toolDelete
              : t.toolMove;
      toolBar.innerHTML = `
        <span class="aq-subbar-label">${escapeHtml(activeToolLabel)}</span>
        ${cancelPillHtml}
      `;
      this.subbarSlotEl.appendChild(toolBar);
    }

    this.subbarSlotEl.querySelectorAll<HTMLButtonElement>('[data-cancel-op]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.triggerCancelAllOperations();
      });
    });
  }

  private getQuickGlueCandidates(): CatalogItem[] {
    const out: CatalogItem[] = [];
    for (const p of this.plantCatalog) {
      if (p.canGlue || p.epiphyte) {
        out.push({
          type: 'plant',
          id: p.id,
          name: getPlantDisplay(p, this.lang).name,
          category: p.category,
          canGlue: true,
        });
        if (out.length >= 4) break;
      }
    }
    for (const h of this.hardscapeCatalog) {
      if (h.canGlue) {
        out.push({
          type: 'hardscape',
          id: h.id,
          name: getHardscapeDisplay(h, this.lang).name,
          category: h.category,
          canGlue: true,
        });
        break;
      }
    }
    return out;
  }

  private renderBottomDock(): void {
    const t = this.t;
    const isMoveActive = this.toolMode === 'move' || this.toolMode === 'select';

    this.bottomDockEl.innerHTML = `
      <button type="button" class="aq-tool-btn ${isMoveActive ? 'active' : ''}" data-tool="move" title="${escapeHtml(t.toolMoveTip)}">
        ${UI_ICONS.toolMove}<span>${escapeHtml(t.toolMove)}</span>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'rotate' ? 'active' : ''}" data-tool="rotate" title="${escapeHtml(t.toolRotateTip)}">
        ${UI_ICONS.toolRotate}<span>${escapeHtml(t.toolRotate)}</span>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'scale' ? 'active' : ''}" data-tool="scale" title="${escapeHtml(t.toolScaleTip)}">
        ${UI_ICONS.toolScale}<span>${escapeHtml(t.toolScale)}</span>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'shovel' ? 'active' : ''}" data-tool="shovel" title="${escapeHtml(t.toolShovelTip)}">
        ${UI_ICONS.toolShovel}<span>${escapeHtml(t.toolShovel)}</span>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'scissors' ? 'active' : ''}" data-tool="scissors" title="${escapeHtml(t.toolScissorsTip)}">
        ${UI_ICONS.toolScissors}<span>${escapeHtml(t.toolScissors)}</span>
      </button>
      <button type="button" class="aq-tool-btn ${this.toolMode === 'glue' ? 'active' : ''}" data-tool="glue" title="${escapeHtml(t.toolGlueTip)}">
        ${UI_ICONS.toolGlue}<span>${escapeHtml(t.toolGlue)}</span>
      </button>
      <button type="button" class="aq-tool-btn danger ${this.toolMode === 'delete' ? 'active' : ''}" id="aq-tool-delete" title="${escapeHtml(t.toolDeleteTip)}">
        ${UI_ICONS.toolDelete}<span>${escapeHtml(t.toolDelete)}</span>
      </button>
      <div class="aq-divider-v"></div>
      <button type="button" class="aq-tool-btn" id="aq-tool-undo" ${this.stats.canUndo ? '' : 'disabled'} title="${escapeHtml(t.toolUndoTip)}">
        ${UI_ICONS.undo}<span>${escapeHtml(t.toolUndo)}</span>
      </button>
      <button type="button" class="aq-tool-btn" id="aq-tool-redo" ${this.stats.canRedo ? '' : 'disabled'} title="${escapeHtml(t.toolRedoTip)}">
        ${UI_ICONS.redo}<span>${escapeHtml(t.toolRedo)}</span>
      </button>
    `;

    this.bottomDockEl.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTool = btn.dataset.tool as ToolMode;
        const alreadyActive =
          nextTool === 'move'
            ? this.toolMode === 'move' || this.toolMode === 'select'
            : this.toolMode === nextTool;

        if (alreadyActive) {
          if (this.activeCatalogItem) {
            this.activeCatalogItem = null;
            this.cb.onSelectCatalogItem?.(null);
            this.refreshArmedCardsInDOM();
          }
          this.setToolMode('none');
          this.cb.onToolModeChange?.('none');
          if (this.appMode !== 'view') {
            this.setAppMode('view');
            this.cb.onAppModeChange?.('view');
          }
          return;
        }

        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }
        if ((nextTool === 'shovel' || nextTool === 'scissors') && this.activeCatalogItem) {
          this.activeCatalogItem = null;
          this.cb.onSelectCatalogItem?.(null);
          this.refreshArmedCardsInDOM();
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
      } else if (this.toolMode === 'delete') {
        this.setToolMode('none');
        this.cb.onToolModeChange?.('none');
        if (this.appMode !== 'view') {
          this.setAppMode('view');
          this.cb.onAppModeChange?.('view');
        }
      } else {
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }
        this.setToolMode('delete');
        this.cb.onToolModeChange?.('delete');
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
   * 3. SLIM COLLAPSIBLE RIGHT PANEL — 6 CLEAN TABS (No Badge Clutter)
   * ======================================================================== */

  private renderTabsNav(): void {
    const t = this.t;
    const tabs: Array<{
      id: RightDrawerTabId;
      label: string;
      icon: string;
    }> = [
      { id: 'tank', label: t.tabTank, icon: UI_ICONS.tabTank },
      { id: 'substrate', label: t.tabSubstrate, icon: UI_ICONS.tabSubstrate },
      { id: 'hardscape', label: t.tabHardscape, icon: UI_ICONS.tabHardscape },
      { id: 'plants', label: t.tabPlants, icon: UI_ICONS.tabPlants },
      { id: 'fauna', label: t.tabFauna, icon: UI_ICONS.tabFauna },
      { id: 'lighting', label: t.tabLighting, icon: UI_ICONS.tabLight },
    ];

    this.tabsNavEl.innerHTML = tabs
      .map(
        (tab) => `
        <button type="button" class="aq-tab-btn ${this.activeTab === tab.id ? 'active' : ''}" data-tab="${tab.id}">
          ${tab.icon}
          <span>${escapeHtml(tab.label)}</span>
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
   * TAB 1: 鱼缸 / Tank (Compact 5-Size List · 3-Btn Backdrop · Save/Import · Lang)
   * ------------------------------------------------------------------------ */
  private renderTankTab(): void {
    const t = this.t;
    const customDotStyle = this.customBackdropThumbUrl
      ? `style="background-image: url('${this.customBackdropThumbUrl}')"`
      : '';

    this.drawerBodyEl.innerHTML = `
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.tankSectionTitle)}</span>
        </div>
        <div class="aq-tank-list">
          ${this.tankPresets
            .map((spec) => {
              const { length, width, height } = spec.dimensionsCm;
              const isActive = spec.id === this.activeTankPresetId;
              const disp = getTankPresetDisplay(spec, this.lang);
              return `
                <button type="button" class="aq-tank-row ${isActive ? 'active' : ''}" data-tank-id="${spec.id}" title="${escapeHtml(`${disp.subtitle} (≈ ${spec.volumeLiters} L)`)}">
                  <span class="aq-tank-mini-svg">${renderTankPresetSvg(spec)}</span>
                  <span class="aq-tank-row-name">${escapeHtml(disp.label)}</span>
                  <span class="aq-tank-row-dims">${length}×${width}×${height}cm</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.backdropTitle)}</span>
        </div>
        <div class="aq-backdrop-grid">
          <button type="button" class="aq-backdrop-btn ${this.activeBackdrop === 'transparent' ? 'active' : ''}" data-backdrop="transparent">
            <span class="aq-bd-dot transparent"></span>
            <span>${escapeHtml(t.backdropClear)}</span>
          </button>
          <button type="button" class="aq-backdrop-btn ${this.activeBackdrop === 'black' ? 'active' : ''}" data-backdrop="black">
            <span class="aq-bd-dot black"></span>
            <span>${escapeHtml(t.backdropBlack)}</span>
          </button>
          <button type="button" class="aq-backdrop-btn ${this.activeBackdrop === 'custom' ? 'active' : ''}" data-backdrop="custom">
            <span class="aq-bd-dot custom" ${customDotStyle}></span>
            <span>${escapeHtml(t.backdropCustom)}</span>
          </button>
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.archiveTitle)}</span>
        </div>
        <div class="aq-preset-grid-2">
          <button type="button" class="aq-btn aqua" id="aq-tank-export-scene" title="${escapeHtml(t.saveArchiveTip)}">
            ${UI_ICONS.download}<span>${escapeHtml(t.archiveExportBtn)}</span>
          </button>
          <button type="button" class="aq-btn" id="aq-tank-import-scene" title="${escapeHtml(t.importArchiveTip)}">
            ${UI_ICONS.folderOpen}<span>${escapeHtml(t.archiveImportBtn)}</span>
          </button>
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
          this.renderDrawerFooter();
          const spec = TANK_PRESETS[id];
          const label = spec ? getTankPresetDisplay(spec, this.lang).label : id;
          this.showToast(this.t.toastTankSwitched(label), 'info');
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
   * TAB 2: 底砂 / Soil (Clean Swatch List · 4-Btn Slope Grid · Shovel)
   * ------------------------------------------------------------------------ */
  private renderSubstrateTab(): void {
    const t = this.t;
    this.drawerBodyEl.innerHTML = `
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.subSectionTitle)}</span>
        </div>
        <div class="aq-substrate-list">
          ${this.substrates
            .map((sub) => {
              const active = sub.id === this.activeSubstrateId;
              const disp = getSubstrateDisplay(sub, this.lang);
              return `
                <button type="button" class="aq-substrate-row ${active ? 'active' : ''}" data-sub-id="${sub.id}" title="${escapeHtml(disp.description)}">
                  <span class="aq-substrate-swatch">
                    <img src="./textures/sub_${escapeHtml(sub.id)}_albedo.webp" class="aq-sub-thumb-img" alt="${escapeHtml(disp.name)}" loading="lazy" decoding="async" data-has-fallback="1" />
                    <span class="aq-thumb-fallback aq-hidden">${renderSubstrateSwatchSvg(sub)}</span>
                  </span>
                  <span class="aq-tank-row-name">${escapeHtml(disp.name)}</span>
                  ${active ? `<span class="aq-fauna-count-badge">${escapeHtml(t.subActiveBadge)}</span>` : ''}
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.slopeSectionTitle)}</span>
        </div>
        <div class="aq-preset-grid-2">
          <button type="button" class="aq-btn" data-slope-preset="front_low_back_high">${escapeHtml(t.slopeBackShort)}</button>
          <button type="button" class="aq-btn" data-slope-preset="island_center">${escapeHtml(t.slopeIslandShort)}</button>
          <button type="button" class="aq-btn" data-slope-preset="triangle">${escapeHtml(t.slopeTriangleShort)}</button>
          <button type="button" class="aq-btn" data-slope-preset="flat">${escapeHtml(t.slopeFlatShort)}</button>
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.shovelSectionTitle)}</span>
        </div>
        <div class="aq-control-card">
          <button type="button" class="aq-btn ${this.toolMode === 'shovel' ? 'active' : 'primary'}" id="aq-activate-shovel-btn" style="width:100%">
            ${UI_ICONS.toolShovel}
            <span>${escapeHtml(this.toolMode === 'shovel' ? t.shovelBtnActive : t.shovelBtnIdle)}</span>
          </button>

          <div class="aq-segmented" style="width:100%; justify-content:space-between">
            <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'raise' ? 'active' : ''}" style="flex:1" data-panel-shovel="raise">${escapeHtml(t.shovelRaise)}</button>
            <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'lower' ? 'active' : ''}" style="flex:1" data-panel-shovel="lower">${escapeHtml(t.shovelLower)}</button>
            <button type="button" class="aq-seg-btn ${this.shovelConfig.action === 'smooth' ? 'active' : ''}" style="flex:1" data-panel-shovel="smooth">${escapeHtml(t.shovelSmooth)}</button>
          </div>

          <div class="aq-spot-grid-2">
            <div class="aq-control-row">
              <div class="aq-control-label">
                <span>${escapeHtml(t.shovelRadiusLabel)}</span>
                <span class="aq-control-val" id="aq-panel-rad-val">${Math.round(this.shovelConfig.radius * 10)}cm</span>
              </div>
              <input type="range" class="aq-slider" id="aq-panel-rad" min="0.25" max="2.5" step="0.05" value="${this.shovelConfig.radius}" />
            </div>

            <div class="aq-control-row">
              <div class="aq-control-label">
                <span>${escapeHtml(t.shovelStrengthLabel)}</span>
                <span class="aq-control-val" id="aq-panel-str-val">${Math.round(this.shovelConfig.strength * 100)}%</span>
              </div>
              <input type="range" class="aq-slider" id="aq-panel-str" min="0.05" max="1.0" step="0.05" value="${this.shovelConfig.strength}" />
            </div>
          </div>
        </div>
      </div>
    `;

    this.bindThumbFallbacks(this.drawerBodyEl);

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
        this.showToast(this.t.toastSlopeApplied, 'success');
      });
    });

    this.drawerBodyEl.querySelector('#aq-activate-shovel-btn')?.addEventListener('click', () => {
      if (this.toolMode === 'shovel') {
        this.setToolMode('none');
        this.cb.onToolModeChange?.('none');
        if (this.appMode !== 'view') {
          this.setAppMode('view');
          this.cb.onAppModeChange?.('view');
        }
        this.renderSubstrateTab();
        return;
      }
      if (this.appMode === 'view') {
        this.setAppMode('scape');
        this.cb.onAppModeChange?.('scape');
      }
      this.setToolMode('shovel');
      this.cb.onToolModeChange?.('shovel');
      this.renderSubstrateTab();
      if (this.isMobileBottomSheetMode()) {
        this.setDrawerCollapsed(true);
      }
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
      if (radVal) radVal.textContent = `${Math.round(this.shovelConfig.radius * 10)}cm`;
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
   * TAB 3: 硬景 / Scape (1-Line GLTF Import · Horizontal Chips · Clean 2-Col Grid)
   * ------------------------------------------------------------------------ */
  private renderHardscapeTab(): void {
    const t = this.t;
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
      <button type="button" class="aq-upload-row-btn" id="aq-gltf-upload-card" title="${escapeHtml(t.gltfTip)}">
        ${UI_ICONS.upload3D}
        <span>${escapeHtml(t.gltfTitle)}</span>
      </button>

      <div class="aq-search-wrap">
        <span class="aq-search-icon">${UI_ICONS.search}</span>
        <input type="text" class="aq-search-input" id="aq-hard-search" placeholder="${escapeHtml(t.hardSearchPlaceholder)}" value="${escapeHtml(this.hardscapeSearch)}" />
        <button type="button" class="aq-search-clear ${this.hardscapeSearch ? '' : 'aq-hidden'}" id="aq-hard-search-clear" title="${escapeHtml(t.clearSearchTip)}">×</button>
      </div>

      <div class="aq-chips-scroll" id="aq-hard-pills">
        ${filters
          .map((f) => {
            const subMap = getLocalePack(this.lang).hardscapeSubcategories;
            const label = subMap[f] ?? HARDSCAPE_SUBCATEGORY_EN[f] ?? f;
            return `
              <button type="button" class="aq-filter-pill ${this.hardscapeFilter === f ? 'active' : ''}" data-hard-filter="${f}">
                ${escapeHtml(label)}
              </button>
            `;
          })
          .join('')}
      </div>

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
    const t = this.t;

    const q = this.hardscapeSearch.trim().toLowerCase();
    const filtered = this.hardscapeCatalog.filter((item) => {
      if (!matchesHardscapeFilter(item, this.hardscapeFilter)) return false;
      if (!q) return true;
      const locDisp = getHardscapeDisplay(item, this.lang);
      const enDesc = HARDSCAPE_DESC_EN[item.id] ?? '';
      const enSub = item.subcategory ? HARDSCAPE_SUBCATEGORY_EN[item.subcategory] ?? '' : '';
      const hay = `${locDisp.name} ${locDisp.subcategory} ${locDisp.description} ${item.name} ${item.enName ?? ''} ${item.subcategory ?? ''} ${enSub} ${item.description ?? ''} ${enDesc} ${(item.tags ?? []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      slot.innerHTML = `<div class="aq-empty-state">${escapeHtml(t.hardEmpty)}</div>`;
      return;
    }

    slot.innerHTML = `
      <div class="aq-asset-grid">
        ${filtered
          .map((item) => {
            const isArmed =
              this.activeCatalogItem?.type === 'hardscape' && this.activeCatalogItem.id === item.id;
            const disp = getHardscapeDisplay(item, this.lang);
            return `
              <div class="aq-asset-card ${isArmed ? 'armed' : ''}" data-hard-card="${escapeHtml(item.id)}" draggable="true" title="${escapeHtml(disp.description)}">
                <div class="aq-asset-thumb">
                  ${item.canGlue ? `<span class="aq-glue-tag">${escapeHtml(t.hardGlueBadge)}</span>` : ''}
                  <img src="./thumbnails/hardscape/${escapeHtml(item.id)}.webp" loading="lazy" decoding="async" class="aq-item-thumb-img" alt="${escapeHtml(disp.name)}" data-has-fallback="1" />
                  <span class="aq-thumb-fallback aq-hidden">${renderHardscapePreviewSvg(item)}</span>
                  <button type="button" class="aq-quick-action-mini" data-hard-drop="${escapeHtml(item.id)}" title="${escapeHtml(t.hardQuickDropTip)}">${escapeHtml(t.hardQuickDrop)}</button>
                </div>
                <div class="aq-asset-title">
                  <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(disp.name)}</span>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    this.bindThumbFallbacks(slot);

    slot.querySelectorAll<HTMLElement>('[data-hard-card]').forEach((card) => {
      const assetId = card.dataset.hardCard!;
      const item = this.hardscapeCatalog.find((h) => h.id === assetId);
      if (!item) return;
      const disp = getHardscapeDisplay(item, this.lang);

      card.addEventListener('dragstart', (e: DragEvent) => {
        e.dataTransfer?.setData(
          'application/x-aquarium-item',
          JSON.stringify({ type: 'hardscape', id: item.id, name: disp.name, canGlue: item.canGlue })
        );
      });

      card.addEventListener('click', (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest('[data-hard-drop]')) return;
        const isSame =
          this.activeCatalogItem?.type === 'hardscape' && this.activeCatalogItem.id === item.id;
        if (isSame) {
          this.setActiveCatalogItem(null);
          this.cb.onSelectCatalogItem?.(null);
          if (this.toolMode === 'none' && this.appMode !== 'view') {
            this.setAppMode('view');
            this.cb.onAppModeChange?.('view');
          }
        } else {
          if (this.appMode === 'view') {
            this.setAppMode('scape');
            this.cb.onAppModeChange?.('scape');
          }
          const catItem: CatalogItem = {
            type: 'hardscape',
            id: item.id,
            name: disp.name,
            category: item.category,
            canGlue: Boolean(item.canGlue),
          };
          if (
            this.toolMode === 'shovel' ||
            this.toolMode === 'scissors' ||
            (this.toolMode === 'glue' && !item.canGlue)
          ) {
            this.setToolMode('none');
            this.cb.onToolModeChange?.('none');
          }
          this.setActiveCatalogItem(catItem);
          this.cb.onSelectCatalogItem?.(catItem, {
            useGlue: this.toolMode === 'glue' && Boolean(item.canGlue),
          });
          if (this.isMobileBottomSheetMode()) {
            this.setDrawerCollapsed(true);
          }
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
              name: getHardscapeDisplay(item, this.lang).name,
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
   * TAB 4: 水草 / Plants (3-Way Segmented · Search · 1-Line Brush · Clean 2-Col Grid)
   * ------------------------------------------------------------------------ */
  private renderPlantsTab(): void {
    const t = this.t;

    this.drawerBodyEl.innerHTML = `
      <div class="aq-subtabs" role="tablist">
        <button type="button" class="aq-subtab-btn ${this.plantSubTab === 'foreground' ? 'active' : ''}" data-plant-cat="foreground">${escapeHtml(t.plantFg)}</button>
        <button type="button" class="aq-subtab-btn ${this.plantSubTab === 'midground' ? 'active' : ''}" data-plant-cat="midground">${escapeHtml(t.plantMg)}</button>
        <button type="button" class="aq-subtab-btn ${this.plantSubTab === 'background' ? 'active' : ''}" data-plant-cat="background">${escapeHtml(t.plantBg)}</button>
      </div>

      <div class="aq-search-wrap">
        <span class="aq-search-icon">${UI_ICONS.search}</span>
        <input type="text" class="aq-search-input" id="aq-plant-search" placeholder="${escapeHtml(t.plantSearchPlaceholder)}" value="${escapeHtml(this.plantSearch)}" />
        <button type="button" class="aq-search-clear ${this.plantSearch ? '' : 'aq-hidden'}" id="aq-plant-search-clear" title="${escapeHtml(t.clearSearchTip)}">×</button>
      </div>

      <div class="aq-control-row-inline" style="gap:5px;">
        <div class="aq-segmented" style="flex:1">
          <button type="button" class="aq-seg-btn ${!this.plantBrush.multiClump ? 'active' : ''}" style="flex:1" data-plant-density="single" title="${escapeHtml(t.plantSingleTip)}">${escapeHtml(t.plantSingle)}</button>
          <button type="button" class="aq-seg-btn ${this.plantBrush.multiClump ? 'active' : ''}" style="flex:1" data-plant-density="multi" title="${escapeHtml(t.plantMultiTip)}">${escapeHtml(t.plantMulti(this.plantBrush.clumpCount))}</button>
        </div>
        <button type="button" class="aq-btn ${this.toolMode === 'glue' ? 'active' : ''}" id="aq-plant-glue-toggle" title="${escapeHtml(t.plantGlueBtnTip)}">
          ${UI_ICONS.toolGlue}
          <span>${escapeHtml(t.plantGlueBtn)}</span>
        </button>
      </div>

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
      if (this.toolMode === 'glue') {
        this.setToolMode('none');
        this.cb.onToolModeChange?.('none');
        if (!this.activeCatalogItem && this.appMode !== 'view') {
          this.setAppMode('view');
          this.cb.onAppModeChange?.('view');
        }
      } else {
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }
        this.setToolMode('glue');
        this.cb.onToolModeChange?.('glue');
      }
      this.drawerBodyEl
        .querySelector('#aq-plant-glue-toggle')
        ?.classList.toggle('active', this.toolMode === 'glue');
    });

    this.renderPlantGridOnly();
  }

  private renderPlantGridOnly(): void {
    const slot = this.drawerBodyEl.querySelector<HTMLElement>('#aq-plant-grid-slot');
    if (!slot) return;
    const t = this.t;

    const q = this.plantSearch.trim().toLowerCase();
    const filtered = this.plantCatalog.filter((p) => {
      if (!q && p.category !== this.plantSubTab) return false;
      if (!q) return true;
      const locName = getPlantDisplay(p, this.lang).name;
      const enName = PLANT_NAME_EN[p.id] ?? '';
      const hay = `${locName} ${p.name} ${enName} ${p.scientificName ?? ''} ${p.description ?? ''} ${(p.tags ?? []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      slot.innerHTML = `<div class="aq-empty-state">${escapeHtml(t.plantEmpty)}</div>`;
      return;
    }

    slot.innerHTML = `
      <div class="aq-asset-grid">
        ${filtered
          .map((plant) => {
            const isEpiphyte = Boolean(plant.canGlue || plant.epiphyte);
            const isArmed =
              this.activeCatalogItem?.type === 'plant' && this.activeCatalogItem.id === plant.id;
            const heightCm = Math.max(1, Math.round((plant.maxHeight || 0.5) * 10));
            const lightText = plant.lightDemand ? t.lightDemand[plant.lightDemand] ?? '' : '';
            const dotCol = plant.highLightColor || plant.matureColor || plant.baseColor;
            const disp = getPlantDisplay(plant, this.lang);
            const tip = `${disp.tooltip} · ${t.plantHeight(heightCm)}${lightText ? ` · ${lightText}` : ''}`;

            return `
              <div class="aq-asset-card ${isArmed ? 'armed' : ''}" data-plant-card="${escapeHtml(plant.id)}" draggable="true" title="${escapeHtml(tip)}">
                <div class="aq-asset-thumb">
                  ${isEpiphyte ? `<span class="aq-glue-tag">${escapeHtml(t.epiphyteBadge)}</span>` : ''}
                  <img src="./thumbnails/plants/${escapeHtml(plant.id)}.webp" loading="lazy" decoding="async" class="aq-item-thumb-img" alt="${escapeHtml(disp.name)}" data-has-fallback="1" />
                  <span class="aq-thumb-fallback aq-hidden">${renderPlantPreviewSvg(plant)}</span>
                  ${
                    isEpiphyte
                      ? `<button type="button" class="aq-quick-action-mini" data-plant-glue="${escapeHtml(plant.id)}" title="${escapeHtml(t.plantQuickGlueTip)}">${escapeHtml(t.plantQuickGlue)}</button>`
                      : ''
                  }
                </div>
                <div class="aq-asset-title">
                  <span style="overflow:hidden; text-overflow:ellipsis;">${escapeHtml(disp.name)}</span>
                  <span style="width:7px; height:7px; border-radius:50%; background:${dotCol}; flex-shrink:0; border:1px solid rgba(255,255,255,0.28)"></span>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    this.bindThumbFallbacks(slot);

    slot.querySelectorAll<HTMLElement>('[data-plant-card]').forEach((card) => {
      const plantId = card.dataset.plantCard!;
      const plant = this.plantCatalog.find((p) => p.id === plantId);
      if (!plant) return;
      const isEpiphyte = Boolean(plant.canGlue || plant.epiphyte);
      const disp = getPlantDisplay(plant, this.lang);

      card.addEventListener('dragstart', (e: DragEvent) => {
        e.dataTransfer?.setData(
          'application/x-aquarium-item',
          JSON.stringify({ type: 'plant', id: plant.id, name: disp.name, canGlue: isEpiphyte })
        );
      });

      card.addEventListener('click', (e: MouseEvent) => {
        if ((e.target as HTMLElement).closest('[data-plant-glue]')) return;

        const isSame =
          this.activeCatalogItem?.type === 'plant' && this.activeCatalogItem.id === plant.id;
        if (isSame) {
          this.setActiveCatalogItem(null);
          this.cb.onSelectCatalogItem?.(null);
          if (this.toolMode === 'none' && this.appMode !== 'view') {
            this.setAppMode('view');
            this.cb.onAppModeChange?.('view');
          }
        } else {
          if (this.appMode === 'view') {
            this.setAppMode('scape');
            this.cb.onAppModeChange?.('scape');
          }
          const catItem: CatalogItem = {
            type: 'plant',
            id: plant.id,
            name: disp.name,
            category: plant.category,
            canGlue: isEpiphyte,
          };
          if (
            this.toolMode === 'shovel' ||
            this.toolMode === 'scissors' ||
            (this.toolMode === 'glue' && !isEpiphyte)
          ) {
            this.setToolMode('none');
            this.cb.onToolModeChange?.('none');
          }
          this.setActiveCatalogItem(catItem);
          this.cb.onSelectCatalogItem?.(catItem, {
            ...this.plantBrush,
            useGlue: this.toolMode === 'glue' && isEpiphyte,
          });
          if (this.isMobileBottomSheetMode()) {
            this.setDrawerCollapsed(true);
          }
        }
      });
    });

    slot.querySelectorAll<HTMLButtonElement>('[data-plant-glue]').forEach((glueBtn) => {
      glueBtn.addEventListener('click', (e: MouseEvent) => {
        e.stopPropagation();
        const plantId = glueBtn.dataset.plantGlue!;
        const plant = this.plantCatalog.find((p) => p.id === plantId);
        if (!plant) return;
        const disp = getPlantDisplay(plant, this.lang);
        if (this.appMode === 'view') {
          this.setAppMode('scape');
          this.cb.onAppModeChange?.('scape');
        }
        const catItem: CatalogItem = {
          type: 'plant',
          id: plant.id,
          name: disp.name,
          category: plant.category,
          canGlue: true,
        };
        this.activeCatalogItem = catItem;
        this.setToolMode('glue');
        this.cb.onToolModeChange?.('glue');
        this.cb.onSelectCatalogItem?.(catItem, { ...this.plantBrush, useGlue: true });
        this.refreshArmedCardsInDOM();
        this.showToast(this.t.toastGlueArmed(disp.name), 'info');
        if (this.isMobileBottomSheetMode()) {
          this.setDrawerCollapsed(true);
        }
      });
    });
  }

  /* --------------------------------------------------------------------------
   * TAB 5: 生物 / Fauna (Horizontal Chips · Compact Summary · Clean 1-Row Items)
   * ------------------------------------------------------------------------ */
  private renderFaunaTab(): void {
    const t = this.t;
    const subFilters: Array<{ id: FaunaSubFilterId; label: string }> = [
      { id: 'all', label: t.faunaFilters.all },
      { id: 'tetra', label: t.faunaFilters.tetra },
      { id: 'danio_barb', label: t.faunaFilters.danio_barb },
      { id: 'livebearer_cichlid', label: t.faunaFilters.livebearer_cichlid },
      { id: 'bottom_algae', label: t.faunaFilters.bottom_algae },
      { id: 'shrimp', label: t.faunaFilters.shrimp },
      { id: 'other', label: t.faunaFilters.other },
    ];

    this.drawerBodyEl.innerHTML = `
      ${
        !this.waterFilled && this.waterPercent < 15
          ? `<div class="aq-hint-box" id="aq-fauna-dry-hint">
              <span>${escapeHtml(t.faunaDryHint)}</span>
              <button type="button" class="aq-mini-chip active" id="aq-fauna-fill-now">${escapeHtml(t.waterFill)}</button>
            </div>`
          : ''
      }

      <div id="aq-fauna-pop-slot"></div>

      <div class="aq-search-wrap">
        <span class="aq-search-icon">${UI_ICONS.search}</span>
        <input type="text" class="aq-search-input" id="aq-fauna-search" placeholder="${escapeHtml(t.faunaSearchPlaceholder)}" value="${escapeHtml(this.faunaSearch)}" />
        <button type="button" class="aq-search-clear ${this.faunaSearch ? '' : 'aq-hidden'}" id="aq-fauna-search-clear" title="${escapeHtml(t.clearSearchTip)}">×</button>
      </div>

      <div class="aq-chips-scroll">
        ${subFilters
          .map(
            (sf) => `
              <button type="button" class="aq-filter-pill ${this.faunaSubFilter === sf.id ? 'active' : ''}" data-fauna-filter="${sf.id}">
                ${escapeHtml(sf.label)}
              </button>
            `
          )
          .join('')}
      </div>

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
    const t = this.t;

    let trackedSum = 0;
    const activeEntries: Array<{ id: string; name: string; count: number }> = [];
    for (const [spId, count] of this.faunaCountsBySpecies.entries()) {
      if (count > 0) {
        trackedSum += count;
        const def = this.faunaCatalog.find((f) => f.id === spId);
        const dispName = def ? getFaunaDisplay(def, this.lang).name : spId;
        activeEntries.push({ id: spId, name: dispName, count });
      }
    }
    const totalCount = Math.max(this.stats.faunaCount, trackedSum);

    popSlot.innerHTML = `
      <details class="aq-pop-details" id="aq-pop-details-el" ${this.faunaPopExpanded ? 'open' : ''}>
        <summary class="aq-pop-summary">
          <span>${escapeHtml(t.faunaPopTitle(totalCount))} ${activeEntries.length > 0 ? '▾' : ''}</span>
          <button type="button" class="aq-mini-chip" id="aq-clear-fauna-btn" ${totalCount === 0 ? 'disabled style="opacity:0.35;cursor:not-allowed"' : 'style="color:#fda4af;border-color:rgba(251,113,133,0.3)"'}>${escapeHtml(t.faunaClearBtn)}</button>
        </summary>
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
                          ? `<button type="button" class="aq-pop-remove" data-remove-sp="${escapeHtml(e.id)}" title="${escapeHtml(t.faunaRemoveSpTip)}">×</button>`
                          : ''
                      }
                    </span>
                  `
                  )
                  .join('')}
              </div>`
            : ''
        }
      </details>
    `;

    const detailsEl = popSlot.querySelector<HTMLDetailsElement>('#aq-pop-details-el');
    detailsEl?.addEventListener('toggle', () => {
      this.faunaPopExpanded = detailsEl.open;
    });

    popSlot.querySelector<HTMLButtonElement>('#aq-clear-fauna-btn')?.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.stats.faunaCount === 0 && this.faunaCountsBySpecies.size === 0) return;
      this.faunaCountsBySpecies.clear();
      this.stats.faunaCount = 0;
      this.cb.onClearFauna?.();
      this.renderDrawerFooter();
      this.renderFaunaPopulationBox();
      this.renderFaunaListOnly();
      this.showToast(this.t.toastFaunaCleared, 'info');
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
    const t = this.t;

    const q = this.faunaSearch.trim().toLowerCase();
    const filtered = this.faunaCatalog.filter((sp) => {
      if (this.faunaSubFilter !== 'all' && classifyFaunaSubgroup(sp) !== this.faunaSubFilter) {
        return false;
      }
      if (!q) return true;
      const locDisp = getFaunaDisplay(sp, this.lang);
      const enEntry = FAUNA_NAME_EN[sp.id];
      const enText = enEntry ? `${enEntry.name} ${enEntry.habitTags.join(' ')}` : '';
      const hay = `${locDisp.name} ${locDisp.habitTags.join(' ')} ${sp.name} ${enText} ${sp.scientificName ?? ''} ${sp.habitTag} ${sp.description ?? ''}`.toLowerCase();
      return hay.includes(q);
    });

    if (filtered.length === 0) {
      slot.innerHTML = `<div class="aq-empty-state">${escapeHtml(t.faunaEmpty)}</div>`;
      return;
    }

    slot.innerHTML = `
      <div class="aq-fauna-list">
        ${filtered
          .map((sp) => {
            const disp = getFaunaDisplay(sp, this.lang);
            const curCount = this.faunaCountsBySpecies.get(sp.id) ?? 0;
            const firstTag = disp.habitTags[0] ?? '';

            return `
              <div class="aq-fauna-row" title="${escapeHtml(`${disp.tooltip}${disp.habitTags.length ? ` · ${disp.habitTags.join(' / ')}` : ''}`)}">
                <div class="aq-fauna-thumb">
                  <img src="./thumbnails/fauna/${escapeHtml(sp.id)}.webp" loading="lazy" decoding="async" class="aq-fauna-thumb-img" alt="${escapeHtml(disp.name)}" data-has-fallback="1" />
                  <span class="aq-thumb-fallback aq-hidden">${renderFaunaPreviewSvg(sp)}</span>
                </div>
                <div class="aq-fauna-meta">
                  <div class="aq-fauna-name-line">
                    <span class="aq-fauna-name">${escapeHtml(disp.name)}</span>
                    ${curCount > 0 ? `<span class="aq-fauna-count-badge">${escapeHtml(t.faunaInTankBadge(curCount))}</span>` : ''}
                  </div>
                  ${firstTag ? `<span class="aq-fauna-subtag">${escapeHtml(firstTag)}</span>` : ''}
                </div>
                <div class="aq-fauna-btns">
                  <button type="button" class="aq-spawn-pill" data-spawn-id="${escapeHtml(sp.id)}" data-spawn-cnt="1">${escapeHtml(t.faunaSpawn1)}</button>
                  <button type="button" class="aq-spawn-pill batch" data-spawn-id="${escapeHtml(sp.id)}" data-spawn-cnt="5">${escapeHtml(t.faunaSpawn5Fish)}</button>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    this.bindThumbFallbacks(slot);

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
   * TAB 6: 灯光 / Lights (Clean Main WRGB + Collapsible <details> Optics + Spotlights)
   * ------------------------------------------------------------------------ */
  private renderLightingTab(): void {
    const t = this.t;
    const tankSpec = TANK_PRESETS[this.activeTankPresetId] ?? TANK_PRESETS['80'];
    const halfW = Number((tankSpec.width * 0.48).toFixed(2));
    const halfD = Number((tankSpec.depth * 0.48).toFixed(2));

    this.drawerBodyEl.innerHTML = `
      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.mainLightTitle)}</span>
          <label class="aq-switch" title="${escapeHtml(t.mainLightPowerTip)}">
            <input type="checkbox" id="aq-mainlight-power" ${this.mainLight.enabled ? 'checked' : ''} />
            <span class="aq-switch-track"></span>
          </label>
        </div>

        <div class="aq-control-card">
          <div class="aq-preset-grid-2">
            <button type="button" class="aq-btn" data-light-preset="noon">${escapeHtml(t.presetNoon)}</button>
            <button type="button" class="aq-btn" data-light-preset="wrgb">${escapeHtml(t.presetWrgb)}</button>
            <button type="button" class="aq-btn" data-light-preset="sunset">${escapeHtml(t.presetSunset)}</button>
            <button type="button" class="aq-btn" data-light-preset="night">${escapeHtml(t.presetNight)}</button>
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>${escapeHtml(t.mlIntensity)}</span>
              <span class="aq-control-val" id="aq-ml-int-val">${Math.round(this.mainLight.intensity * 100)}%</span>
            </div>
            <input type="range" class="aq-slider" id="aq-ml-intensity" min="0" max="2.6" step="0.05" value="${this.mainLight.intensity}" />
          </div>

          <div class="aq-control-row">
            <div class="aq-control-label">
              <span>${escapeHtml(t.mlKelvin)}</span>
              <span style="display:inline-flex; align-items:center; gap:6px;">
                <span class="aq-control-val" id="aq-ml-kelvin-val">${Math.round(this.mainLight.colorTempK)}K</span>
                <input type="color" class="aq-color-input" id="aq-ml-color" value="${this.mainLight.colorHex}" title="${escapeHtml(t.mlTint)}" />
              </span>
            </div>
            <input type="range" class="aq-slider kelvin-track" id="aq-ml-kelvin" min="3000" max="10000" step="100" value="${this.mainLight.colorTempK}" />
          </div>

          <!-- Collapsible Advanced Fixture & Water Optics -->
          <details class="aq-adv-details" id="aq-light-adv-details" ${this.lightAdvOpen ? 'open' : ''}>
            <summary class="aq-adv-summary">${escapeHtml(t.advOpticsTitle)}</summary>
            <div class="aq-adv-body">
              <div class="aq-control-row">
                <div class="aq-control-label">
                  <span>${escapeHtml(t.mlHeight)}</span>
                  <span class="aq-control-val" id="aq-ml-height-val">${Math.round(this.mainLight.fixtureHeight * 10)} cm</span>
                </div>
                <input type="range" class="aq-slider" id="aq-ml-height" min="0.25" max="2.5" step="0.05" value="${this.mainLight.fixtureHeight}" />
              </div>

              <div class="aq-control-row">
                <div class="aq-control-label">
                  <span>${escapeHtml(t.atmCaustics)}</span>
                  <span class="aq-control-val" id="aq-atm-caustics-val">${Math.round(this.atmosphere.causticsIntensity * 100)}%</span>
                </div>
                <input type="range" class="aq-slider" id="aq-atm-caustics" min="0" max="1.8" step="0.05" value="${this.atmosphere.causticsIntensity}" />
              </div>

              <div class="aq-control-row">
                <div class="aq-control-label">
                  <span>${escapeHtml(t.atmTyndall)}</span>
                  <span class="aq-control-val" id="aq-atm-tyndall-val">${Math.round(this.atmosphere.tyndallIntensity * 100)}%</span>
                </div>
                <input type="range" class="aq-slider" id="aq-atm-tyndall" min="0" max="1.8" step="0.05" value="${this.atmosphere.tyndallIntensity}" />
              </div>

              <div class="aq-control-row">
                <div class="aq-control-label">
                  <span>${escapeHtml(t.atmFlow)}</span>
                  <span class="aq-control-val" id="aq-atm-flow-val">${Math.round(this.atmosphere.flowStrength * 100)}%</span>
                </div>
                <input type="range" class="aq-slider" id="aq-atm-flow" min="0" max="2.0" step="0.05" value="${this.atmosphere.flowStrength}" />
              </div>
            </div>
          </details>
        </div>
      </div>

      <div class="aq-section">
        <div class="aq-section-header">
          <span class="aq-section-title">${escapeHtml(t.spotSectionTitle(this.spotlights.length))}</span>
          <button type="button" class="aq-btn aqua" id="aq-add-spotlight-btn" style="padding:3.5px 8px; font-size:11px;">
            ${UI_ICONS.plus}<span>${escapeHtml(t.addSpotBtn)}</span>
          </button>
        </div>

        <div id="aq-spotlights-list" style="display:flex; flex-direction:column; gap:7px;">
          ${
            this.spotlights.length === 0
              ? `<div class="aq-empty-state">${escapeHtml(t.spotEmpty)}</div>`
              : this.spotlights
                  .map((sp, idx) => {
                    const tx = Math.max(-halfW, Math.min(halfW, sp.targetX ?? 0));
                    const tz = Math.max(-halfD, Math.min(halfD, sp.targetZ ?? 0));
                    const spotTitle = localizeSpotlightName(sp.name, idx, this.lang);
                    return `
                      <div class="aq-spotlight-card" data-spot-card="${escapeHtml(sp.id)}">
                        <div class="aq-spotlight-header">
                          <span class="aq-spotlight-title">
                            <input type="color" class="aq-color-input" data-spot-col="${escapeHtml(sp.id)}" value="${sp.colorHex}" title="${escapeHtml(t.spotColor)}" />
                            <span>${escapeHtml(spotTitle)}</span>
                          </span>
                          <div style="display:inline-flex; align-items:center; gap:6px;">
                            <label class="aq-switch" title="${escapeHtml(t.spotToggleTip)}">
                              <input type="checkbox" data-spot-enable="${escapeHtml(sp.id)}" ${sp.enabled ? 'checked' : ''} />
                              <span class="aq-switch-track"></span>
                            </label>
                            <button type="button" class="aq-mini-chip" data-spot-del="${escapeHtml(sp.id)}" style="color:#fda4af; border-color:rgba(251,113,133,0.3)">${escapeHtml(t.spotDelete)}</button>
                          </div>
                        </div>

                        <div class="aq-spot-grid-2">
                          <div class="aq-control-row">
                            <div class="aq-control-label">
                              <span>${escapeHtml(t.spotAimX)}</span>
                              <span class="aq-control-val" data-spot-tx-val="${escapeHtml(sp.id)}">${(tx * 10).toFixed(0)}cm</span>
                            </div>
                            <input type="range" class="aq-slider" data-spot-tx="${escapeHtml(sp.id)}" min="${-halfW}" max="${halfW}" step="0.05" value="${tx}" />
                          </div>

                          <div class="aq-control-row">
                            <div class="aq-control-label">
                              <span>${escapeHtml(t.spotAimZ)}</span>
                              <span class="aq-control-val" data-spot-tz-val="${escapeHtml(sp.id)}">${(tz * 10).toFixed(0)}cm</span>
                            </div>
                            <input type="range" class="aq-slider" data-spot-tz="${escapeHtml(sp.id)}" min="${-halfD}" max="${halfD}" step="0.05" value="${tz}" />
                          </div>

                          <div class="aq-control-row">
                            <div class="aq-control-label">
                              <span>${escapeHtml(t.spotCone)}</span>
                              <span class="aq-control-val" data-spot-cone-val="${escapeHtml(sp.id)}">${Math.round(sp.coneAngleDeg)}°</span>
                            </div>
                            <input type="range" class="aq-slider" data-spot-cone="${escapeHtml(sp.id)}" min="12" max="65" step="1" value="${sp.coneAngleDeg}" />
                          </div>

                          <div class="aq-control-row">
                            <div class="aq-control-label">
                              <span>${escapeHtml(t.spotIntensity)}</span>
                              <span class="aq-control-val" data-spot-int-val="${escapeHtml(sp.id)}">${sp.intensity.toFixed(1)}</span>
                            </div>
                            <input type="range" class="aq-slider" data-spot-int="${escapeHtml(sp.id)}" min="0.1" max="4.0" step="0.05" value="${sp.intensity}" />
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>
      </div>
    `;

    const advDetails = this.drawerBodyEl.querySelector<HTMLDetailsElement>('#aq-light-adv-details');
    advDetails?.addEventListener('toggle', () => {
      this.lightAdvOpen = advDetails.open;
    });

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

    mlKelvin?.addEventListener('input', () => {
      const k = parseInt(mlKelvin.value, 10);
      const hex = kelvinToHex(k);
      this.mainLight.colorTempK = k;
      this.mainLight.colorHex = hex;
      this.mainLight.useCustomColor = false;
      if (mlKelvinVal) mlKelvinVal.textContent = `${k}K`;
      if (mlColor) mlColor.value = hex;
      this.cb.onMainLightChange?.({ colorTempK: k, colorHex: hex, useCustomColor: false });
    });

    mlColor?.addEventListener('input', () => {
      this.mainLight.colorHex = mlColor.value;
      this.mainLight.useCustomColor = true;
      this.cb.onMainLightChange?.({ colorHex: mlColor.value, useCustomColor: true });
    });

    this.drawerBodyEl.querySelector('#aq-add-spotlight-btn')?.addEventListener('click', () => {
      const created = this.cb.onAddSpotlight?.();
      if (created && typeof created === 'object' && 'id' in created) {
        if (!this.spotlights.some((s) => s.id === created.id)) {
          this.spotlights.push({ ...created });
        }
        this.renderLightingTab();
      }
    });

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
        if (valEl) valEl.textContent = `${(targetX * 10).toFixed(0)}cm`;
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
        if (valEl) valEl.textContent = `${(targetZ * 10).toFixed(0)}cm`;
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
        if (valEl) valEl.textContent = intensity.toFixed(1);
        this.cb.onUpdateSpotlight?.(id, { intensity });
      });
    });

    this.drawerBodyEl.querySelectorAll<HTMLInputElement>('[data-spot-col]').forEach((picker) => {
      picker.addEventListener('input', () => {
        const id = picker.dataset.spotCol!;
        const colorHex = picker.value;
        const sp = this.spotlights.find((s) => s.id === id);
        if (sp) sp.colorHex = colorHex;
        this.cb.onUpdateSpotlight?.(id, { colorHex });
      });
    });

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
   * PUBLIC LANGUAGE, STATE SYNC & IUIModule IMPLEMENTATION
   * ======================================================================== */

  public getLanguage(): LanguageId {
    return this.lang;
  }

  public setLanguage(lang: LanguageId, options?: { persist?: boolean }): void {
    const normalized = normalizeLanguageId(lang) ?? 'en';
    this.lang = normalized;
    this.applyDocumentLanguage(Boolean(options?.persist));

    const prevScroll = this.drawerBodyEl ? this.drawerBodyEl.scrollTop : 0;
    this.renderSheetHeader();
    this.renderImmersiveRestoreBtn();
    this.renderTopIslands();
    this.renderBottomCluster();
    this.renderTabsNav();
    this.renderActiveDrawerTab();
    this.renderDrawerFooter();
    if (this.showcaseModalOpen) {
      this.renderShowcaseModal();
    }
    if (this.drawerBodyEl) {
      this.drawerBodyEl.scrollTop = prevScroll;
    }
  }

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
      this.simulatedGrowthDays = Math.max(0, stats.growthDays);
    } else if (stats.timeSpeed > 0 && stats.plantCount > 0) {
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

    const fpsRound = Math.max(0, Math.round(stats.fps));

    // Drawer 1-line footer stats
    const fpsEl = this.drawerFooterEl?.querySelector<HTMLElement>('#aq-stat-fps');
    const hardEl = this.drawerFooterEl?.querySelector<HTMLElement>('#aq-stat-hard');
    const plantEl = this.drawerFooterEl?.querySelector<HTMLElement>('#aq-stat-plant');
    const faunaEl = this.drawerFooterEl?.querySelector<HTMLElement>('#aq-stat-fauna');
    if (fpsEl) fpsEl.textContent = `${fpsRound}`;
    if (hardEl) hardEl.textContent = `${stats.hardscapeCount}`;
    if (plantEl) plantEl.textContent = `${stats.plantCount}`;
    if (faunaEl) faunaEl.textContent = `${stats.faunaCount}`;

    // Scene menu stats (if open)
    if (this.openPopover === 'scene') {
      const mFps = this.islandRightEl.querySelector<HTMLElement>('#aq-menu-fps');
      const mHard = this.islandRightEl.querySelector<HTMLElement>('#aq-menu-hard');
      const mPlant = this.islandRightEl.querySelector<HTMLElement>('#aq-menu-plant');
      const mFauna = this.islandRightEl.querySelector<HTMLElement>('#aq-menu-fauna');
      if (mFps) mFps.textContent = `${fpsRound}`;
      if (mHard) mHard.textContent = `${stats.hardscapeCount}`;
      if (mPlant) mPlant.textContent = `${stats.plantCount}`;
      if (mFauna) mFauna.textContent = `${stats.faunaCount}`;
    }

    // Growth button day tag
    this.updateGrowthDayTagDOM();
    this.updateWaterButtonDOM();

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

  private updateGrowthDayTagDOM(): void {
    const daysEl = this.islandRightEl?.querySelector<HTMLElement>('#aq-growth-btn-days');
    if (!daysEl) return;
    const showDays = this.timeSpeed > 0 || this.simulatedGrowthDays >= 0.1;
    const txt = this.formatGrowthDaysBadge();
    if (daysEl.textContent !== txt) {
      daysEl.textContent = txt;
    }
    daysEl.classList.toggle('aq-hidden', !showDays);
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
    this.renderDrawerFooter();
    if (this.activeTab === 'fauna') {
      this.renderFaunaPopulationBox();
      this.renderFaunaListOnly();
    }
  }

  public setAppMode(mode: AppMode): void {
    if (this.appMode === mode) return;
    this.appMode = mode;
    this.islandLeftEl.querySelectorAll<HTMLButtonElement>('[data-app-mode]').forEach((btn) => {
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
    this.renderDrawerFooter();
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
    const prevRunning = this.timeSpeed > 0;
    this.timeSpeed = Math.max(0, Number.isFinite(speed) ? speed : 0);
    const nowRunning = this.timeSpeed > 0;
    if (nowRunning && this.openPopover === 'growth') {
      this.openPopover = null;
    }

    if (prevRunning !== nowRunning && this.islandRightEl) {
      this.renderRightIsland();
      return;
    }

    const btn = this.islandRightEl?.querySelector<HTMLButtonElement>('#aq-growth-btn');
    const lbl = this.islandRightEl?.querySelector<HTMLElement>('#aq-growth-btn-label');
    if (btn) {
      btn.classList.toggle('speed-active', nowRunning && this.timeSpeed < 18);
      btn.classList.toggle('speed-20x', this.timeSpeed >= 18);
      btn.title = nowRunning ? this.t.timeRunningTip : this.t.timeTip;
    }
    if (lbl) {
      lbl.innerHTML = this.renderGrowthLabelHtml();
    }
    this.updateGrowthDayTagDOM();
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = preset;
    if (this.openPopover === 'camera') {
      this.renderRightIsland();
    }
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

  public syncScissorsConfig(config: Partial<ScissorsBrushConfig>): void {
    this.scissorsConfig = { ...this.scissorsConfig, ...config };
    if (this.toolMode === 'scissors') this.renderSubbar();
  }

  public getScissorsConfig(): ScissorsBrushConfig {
    return { ...this.scissorsConfig };
  }

  public getPlantBrushConfig(): PlantBrushConfig {
    return { ...this.plantBrush };
  }

  public setDrawerCollapsed(collapsed: boolean): void {
    this.drawerCollapsed = collapsed;
    this.rootEl.classList.toggle('aq-drawer-collapsed', collapsed);
    this.syncStageLayoutOffset(true);
  }

  public setImmersive(immersive: boolean): void {
    this.immersive = immersive;
    if (immersive) {
      this.openPopover = null;
      this.closeShowcaseModal();
      this.renderTopRightControls();
    }
    this.rootEl.classList.toggle('aq-ui-immersive', immersive);
    this.syncStageLayoutOffset(true);
    this.cb.onImmersiveChange?.(immersive);
  }

  public isImmersive(): boolean {
    return this.immersive;
  }

  /** Restore the displayed growth days badge (e.g. after importing an archive) */
  public syncGrowthDays(days: number): void {
    this.simulatedGrowthDays = Number.isFinite(days) ? Math.max(0, days) : 0;
    this.lastGrowthTickMs = performance.now();
    this.updateGrowthDayTagDOM();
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
    window.removeEventListener('pointerdown', this.boundOutsidePointerHandler, true);
    window.removeEventListener('contextmenu', this.boundContextMenuHandler, true);
    window.removeEventListener('resize', this.boundResizeHandler);
    window.removeEventListener('orientationchange', this.boundResizeHandler);
    window.visualViewport?.removeEventListener('resize', this.boundResizeHandler);
    if (this.customBackdropThumbUrl) {
      URL.revokeObjectURL(this.customBackdropThumbUrl);
      this.customBackdropThumbUrl = null;
    }
    this.rootEl.innerHTML = '';
  }
}
