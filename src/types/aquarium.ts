import type * as THREE from 'three';

/**
 * Shared unit & coordinate convention across all modules:
 * - 1 world unit = 10 cm (0.1 m)
 * - Inner tank bottom glass center is (0, 0, 0)
 * - X in [-width/2, +width/2] (tank length L)
 * - Y in [0, height] (tank height H)
 * - Z in [-depth/2, +depth/2] (+Z = front viewing glass, -Z = backplate)
 */
export const CM_PER_WORLD_UNIT = 10;

export type ShowcasePresetId =
  | 'nature_valley'
  | 'iwagumi_peaks'
  | 'dragon_canyon'
  | 'volcanic_arch'
  | 'bonsai_forest'
  | 'amazon_biotope'
  | 'dutch_garden'
  | 'nano_zen_cube';

export type TankPresetId = '15' | '30' | '80' | '100' | '160';

export interface TankSpec {
  id: TankPresetId;
  label: string;
  subtitle: string;
  dimensionsCm: {
    length: number;
    width: number;
    height: number;
  };
  /** Inner X span in world units (1 unit = 10 cm) */
  width: number;
  /** Inner Y span in world units (1 unit = 10 cm) */
  height: number;
  /** Inner Z span in world units (1 unit = 10 cm) */
  depth: number;
  /** Glass wall thickness in world units */
  glassThickness: number;
  /** Approximate water capacity in Liters */
  volumeLiters: number;
}

export const DEFAULT_TANK_PRESET_ID: TankPresetId = '80';

export const TANK_PRESETS: Record<TankPresetId, TankSpec> = {
  '15': {
    id: '15',
    label: '15 缸',
    subtitle: '15 × 15 × 15 cm 桌面微景方缸',
    dimensionsCm: { length: 15, width: 15, height: 15 },
    width: 1.5,
    height: 1.5,
    depth: 1.5,
    glassThickness: 0.05,
    volumeLiters: 3.4,
  },
  '30': {
    id: '30',
    label: '30 缸',
    subtitle: '30 × 30 × 30 cm 经典纳米方缸',
    dimensionsCm: { length: 30, width: 30, height: 30 },
    width: 3.0,
    height: 3.0,
    depth: 3.0,
    glassThickness: 0.06,
    volumeLiters: 27.0,
  },
  '80': {
    id: '80',
    label: '80 缸',
    subtitle: '80 × 40 × 40 cm 黄金比例标准草缸',
    dimensionsCm: { length: 80, width: 40, height: 40 },
    width: 8.0,
    height: 4.0,
    depth: 4.0,
    glassThickness: 0.08,
    volumeLiters: 128.0,
  },
  '100': {
    id: '100',
    label: '100 缸',
    subtitle: '100 × 45 × 45 cm 宽景生态造景缸',
    dimensionsCm: { length: 100, width: 45, height: 45 },
    width: 10.0,
    height: 4.5,
    depth: 4.5,
    glassThickness: 0.1,
    volumeLiters: 202.5,
  },
  '160': {
    id: '160',
    label: '160 缸',
    subtitle: '160 × 60 × 60 cm 旗舰展览级巨缸',
    dimensionsCm: { length: 160, width: 60, height: 60 },
    width: 16.0,
    height: 6.0,
    depth: 6.0,
    glassThickness: 0.12,
    volumeLiters: 576.0,
  },
};

export const TANK_PRESET_LIST: TankSpec[] = [
  TANK_PRESETS['15'],
  TANK_PRESETS['30'],
  TANK_PRESETS['80'],
  TANK_PRESETS['100'],
  TANK_PRESETS['160'],
];

export type BackdropMode = 'transparent' | 'black' | 'custom';

export type LanguageId = 'en' | 'zh' | 'zh-TW' | 'ja' | 'ko' | 'es' | 'de' | 'fr';

export type AppMode = 'scape' | 'view';

export type ToolMode =
  | 'none'
  | 'select'
  | 'move'
  | 'rotate'
  | 'scale'
  | 'shovel'
  | 'scissors'
  | 'glue'
  | 'delete';

export type ShovelAction = 'raise' | 'lower' | 'smooth';

export type SlopePresetId = 'front_low_back_high' | 'island_center' | 'triangle' | 'flat';

export type CameraPreset = 'front' | 'top' | 'iso45';

export type SubstrateTypeId =
  | 'aqua_soil'
  | 'stream_sand'
  | 'pebbles'
  | 'cosmetic_sand'
  | 'lava_grit';

export interface SubstrateDef {
  id: SubstrateTypeId;
  name: string;
  description: string;
  colorHex: string;
  secondaryColorHex?: string;
  roughness?: number;
}

export const SUBSTRATE_DEFS: SubstrateDef[] = [
  {
    id: 'aqua_soil',
    name: '水草泥',
    description: '富含腐殖酸黑褐色颗粒泥，适合绝大多数水草扎根发色',
    colorHex: '#2b241f',
    secondaryColorHex: '#3d322a',
    roughness: 0.9,
  },
  {
    id: 'stream_sand',
    name: '溪流沙',
    description: '温暖原生态河床粗细混合矿砂，呈现自然南美/原生溪流质感',
    colorHex: '#b89b72',
    secondaryColorHex: '#8d714c',
    roughness: 0.82,
  },
  {
    id: 'pebbles',
    name: '鹅卵石底床',
    description: '多色调圆润河滩细卵石与砾石混合，富有立体颗粒层次',
    colorHex: '#7d7a72',
    secondaryColorHex: '#a39c8e',
    roughness: 0.68,
  },
  {
    id: 'cosmetic_sand',
    name: '明亮化妆沙',
    description: '细腻洁白石英化妆沙，常用于前景河道留白与光影焦散表现',
    colorHex: '#dfd8c8',
    secondaryColorHex: '#f0ece1',
    roughness: 0.76,
  },
  {
    id: 'lava_grit',
    name: '火山砂',
    description: '多孔暗红褐黑玄武火山碎砂，透气培菌且色彩对比强烈',
    colorHex: '#3b201c',
    secondaryColorHex: '#592c24',
    roughness: 0.94,
  },
];

export interface ShovelBrushConfig {
  action: ShovelAction;
  /** World units radius (e.g. 0.3 .. 2.5) */
  radius: number;
  /** Strength factor 0..1 */
  strength: number;
}

export interface ScissorsBrushConfig {
  mode: 'step' | 'target';
  /** Target height ratio (0.22 .. 1.0, e.g. 0.35 / 0.55 / 0.75) when mode === 'target' */
  targetRatio: number;
  /** World units pruning brush radius (e.g. 0.3 .. 2.0) */
  radius: number;
}

export type HardscapeCategory = 'rock' | 'driftwood' | 'custom';

export interface HardscapeAssetDef {
  id: string;
  name: string;
  enName?: string;
  category: HardscapeCategory;
  subcategory?: string;
  description?: string;
  /** Suggested default world scale or size multiplier */
  defaultScale?: number;
  sizeClass?: 'small' | 'medium' | 'large' | 'xl';
  /** True if small enough to be bonded onto another rock/wood with aquascape glue */
  canGlue?: boolean;
  /** True if this asset plants/stands upright directly in the substrate soil on placement */
  uprightInSoil?: boolean;
  /** Depth (world units) its base sinks into substrate when planted upright */
  soilEmbedDepth?: number;
  previewColor?: string;
  accentColor?: string;
  seed?: number;
  tags?: string[];
}

export interface GlueAnchor {
  parentHardscapeId: string;
  localPosition: THREE.Vector3;
  localNormal: THREE.Vector3;
}

export interface PlacedHardscape {
  uid: string;
  assetId: string;
  name: string;
  category: HardscapeCategory;
  mesh: THREE.Object3D;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  scale: THREE.Vector3;
  glueAnchor?: GlueAnchor;
  isCustomModel?: boolean;
}

export interface HardscapeObstacle {
  id: string;
  category?: HardscapeCategory;
  position: THREE.Vector3;
  radius: number;
  boundingBox: THREE.Box3;
  mesh: THREE.Object3D;
  /** Sheltered points near rock crevices or beneath wood arches (for Chili Crab / shade fish) */
  crevicePoints?: THREE.Vector3[];
  /** Overhang / shaded points beneath branches or ledges */
  overhangPoints?: THREE.Vector3[];
  /** Top/side grazing points where shrimp or snails can perch */
  perchPoints?: THREE.Vector3[];
}

export type PlantCategory = 'foreground' | 'midground' | 'background';

export interface PlantSpeciesDef {
  id: string;
  name: string;
  scientificName?: string;
  category: PlantCategory;
  archetype?: string;
  description?: string;
  /** Whether this plant is an epiphyte/moss that can be glued directly onto hardscape */
  canGlue: boolean;
  /** Alias for epiphyte affinity */
  epiphyte?: boolean;
  baseColor: string;
  matureColor?: string;
  highLightColor?: string;
  minHeight?: number;
  maxHeight: number;
  spreadRadius?: number;
  growthRate: number;
  lightDemand?: 'low' | 'medium' | 'high';
  tags?: string[];
}

export interface PlacedPlant {
  uid: string;
  speciesId: string;
  category: PlantCategory;
  position: THREE.Vector3;
  normal?: THREE.Vector3;
  rotationY: number;
  scale: number;
  /** Growth maturity 0..1+ */
  maturity: number;
  /** Reddening / high-light coloration progress 0..1 */
  colorFactor?: number;
  /** Aquascape scissors pruned height multiplier (0.22..1.0, default 1.0) */
  trimHeightFactor?: number;
  glueAnchor?: GlueAnchor;
  isRunnerChild?: boolean;
}

export type FaunaCategory = 'fish' | 'shrimp' | 'other';

export interface FaunaSpeciesDef {
  id: string;
  name: string;
  scientificName?: string;
  category: FaunaCategory;
  subcategory?: string;
  habitTag: string;
  description?: string;
  /** Body length in world units (1 unit = 10 cm) */
  bodyLength: number;
  cruiseSpeed: number;
  /** Normalized water column height range [minRatio, maxRatio] within [0, 1] */
  preferredDepthRange?: [number, number];
  schoolingWeight?: number;
  prefersShade?: boolean;
  previewColor?: string;
  accentColor?: string;
  tags?: string[];
}

export interface SpawnedFauna {
  uid: string;
  speciesId: string;
  category: FaunaCategory;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  state: string;
}

export interface MainLightConfig {
  enabled: boolean;
  /** Brightness / intensity multiplier (e.g. 0 .. 3, default ~1.35) */
  intensity: number;
  /** Kelvin color temperature 3000K .. 10000K */
  colorTempK: number;
  /** RGB hex tint override or computed WRGB tint */
  colorHex: string;
  /** Whether colorHex overrides Kelvin colorTempK */
  useCustomColor?: boolean;
  /** Suspension height above tank top rim in world units */
  fixtureHeight: number;
}

export interface SpotlightConfig {
  id: string;
  name?: string;
  enabled: boolean;
  /** Mount position along rim X in normalized [-1, 1] or world X */
  mountX: number;
  /** Mount depth along rim Z (defaults near back rim -depth/2) */
  mountZ?: number;
  /** Aim target X in world space (or normalized) */
  targetX: number;
  /** Aim target Z in world space */
  targetZ: number;
  /** Optional azimuth angle in degrees */
  azimuthDeg?: number;
  /** Optional tilt angle from vertical in degrees */
  tiltDeg?: number;
  /** Spotlight cone angle in degrees (e.g. 15 .. 65) */
  coneAngleDeg: number;
  /** Spotlight intensity (e.g. 0 .. 5) */
  intensity: number;
  /** RGB hex color */
  colorHex: string;
}

export interface WaterState {
  /** Target toggle: true when filling or filled, false when draining or dry */
  filled: boolean;
  /** Current animated water fill ratio 0..1 */
  levelRatio: number;
  /** Alias for levelRatio (0..1) */
  fillProgress: number;
  /** Current water surface Y coordinate in world units (0 when dry, ~0.88 * H when full) */
  waterSurfaceY: number;
  /** Maximum target water surface Y for current tank height */
  maxWaterY: number;
  /** Current water flow / wave strength (0..2, default 1.0) */
  flowStrength: number;
  /** Caustics projection intensity (0..2, default 1.0) */
  causticsIntensity: number;
  /** Underwater Tyndall volumetric god-ray intensity (0..2, default 1.0) */
  tyndallIntensity: number;
}

export type CatalogItemType = 'hardscape' | 'plant' | 'fauna' | 'substrate';

export interface CatalogItem {
  type: CatalogItemType;
  id: string;
  name: string;
  category?: string;
  canGlue?: boolean;
}

export interface UndoCommand {
  label: string;
  undo: () => void;
  redo: () => void;
}

export interface RaycastHitInfo {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  surface: 'substrate' | 'hardscape' | 'floor';
  hardscapeUid?: string;
  object?: THREE.Object3D;
}

export interface AppRuntimeStats {
  fps: number;
  hardscapeCount: number;
  plantCount: number;
  faunaCount: number;
  waterPercent: number;
  waterFilled: boolean;
  timeSpeed: number;
  growthDays?: number;
  canUndo: boolean;
  canRedo: boolean;
  selectedUid: string | null;
  selectedKind: 'hardscape' | 'plant' | null;
  selectedLabel: string | null;
}

export type SerializedVec3 = [number, number, number];

export interface SerializedGlueAnchor {
  parentHardscapeId: string;
  localPosition: SerializedVec3;
  localNormal: SerializedVec3;
}

export interface SerializedCustomModelAsset {
  fileName: string;
  mimeType: string;
  base64: string;
}

export interface SerializedHardscapeItem {
  uid: string;
  assetId: string;
  name: string;
  category: HardscapeCategory;
  position: SerializedVec3;
  rotation: SerializedVec3;
  scale: SerializedVec3;
  glueAnchor?: SerializedGlueAnchor;
  isCustomModel?: boolean;
  customModelPayload?: SerializedCustomModelAsset;
}

export interface SerializedPlantItem {
  uid: string;
  speciesId: string;
  category: PlantCategory;
  position: SerializedVec3;
  normal?: SerializedVec3;
  rotationY: number;
  scale: number;
  maturity: number;
  colorFactor?: number;
  trimHeightFactor?: number;
  glueAnchor?: SerializedGlueAnchor;
  isRunnerChild?: boolean;
}

export interface SerializedFaunaItem {
  speciesId: string;
  category: FaunaCategory;
  position: SerializedVec3;
}

export interface AquascapeSaveData {
  format: 'fish-tank-aquascape';
  version: 1;
  exportedAt: string;
  tank: {
    presetId: TankPresetId;
    backdropMode: BackdropMode;
    customBackdropDataUrl?: string | null;
  };
  substrate: {
    type: SubstrateTypeId;
    heightSnapshot: number[];
  };
  hardscape: SerializedHardscapeItem[];
  plants: {
    growthDays: number;
    items: SerializedPlantItem[];
  };
  fauna: SerializedFaunaItem[];
  water: {
    filled: boolean;
    flowStrength: number;
    causticsIntensity: number;
    tyndallIntensity: number;
  };
  lighting: {
    mainLight: MainLightConfig;
    spotlights: SpotlightConfig[];
  };
  view: {
    appMode: AppMode;
    cameraPosition: SerializedVec3;
    cameraTarget: SerializedVec3;
  };
  /** Currently active showcase preset (optional, preserved across auto-save reloads) */
  activeShowcasePresetId?: ShowcasePresetId | null;
}

export interface AquariumContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  getTankDimensions: () => TankSpec;
  getWaterState: () => WaterState;
  getSubstrateHeightAt: (x: number, z: number) => number;
  getHardscapeObstacles: () => HardscapeObstacle[];
  getHardscapeById?: (uid: string) => PlacedHardscape | undefined;
  /** Normalized 0..1+ local illuminance combining main WRGB light + spotlights */
  getLightFieldAt: (pos: THREE.Vector3) => number;
  getCausticsTexture?: () => THREE.Texture | null;
  registerUndo: (cmd: UndoCommand) => void;
}

/* ============================================================================
 * Module Interfaces (flexible contracts implemented by each subsystem)
 * ========================================================================== */

export interface ITankModule {
  readonly group?: THREE.Group;
  getSpec(): TankSpec;
  setTankPreset(id: TankPresetId): void;
  setBackdrop(mode: BackdropMode, customTextureOrUrl?: THREE.Texture | string | File): void | Promise<void>;
  getBackdropMode(): BackdropMode;
  onTankChange(spec: TankSpec): void;
  update(dt: number, elapsed: number): void;
  dispose?(): void;
}

export interface IEnvironmentModule {
  readonly group?: THREE.Group;
  getWaterState(): WaterState;
  setWaterFilled(filled: boolean, immediate?: boolean): void;
  toggleWaterFill(): boolean;
  triggerSurfaceRipple?(x: number, z: number, strength?: number): void;
  getMainLightConfig(): MainLightConfig;
  updateMainLight(patch: Partial<MainLightConfig>): void;
  getSpotlights(): SpotlightConfig[];
  addSpotlight(partial?: Partial<SpotlightConfig>): SpotlightConfig;
  updateSpotlight(id: string, patch: Partial<SpotlightConfig>): void;
  removeSpotlight(id: string): void;
  setAtmosphere?(opts: {
    causticsIntensity?: number;
    tyndallIntensity?: number;
    flowStrength?: number;
  }): void;
  getLightFieldAt(pos: THREE.Vector3): number;
  getCausticsTexture?(): THREE.Texture | null;
  onTankChange(spec: TankSpec): void;
  update(dt: number, elapsed: number): void;
  dispose?(): void;
}

export interface IHardscapeModule {
  readonly group?: THREE.Group;
  getCatalog(): HardscapeAssetDef[];
  getSubstrateType(): SubstrateTypeId;
  setSubstrateType(type: SubstrateTypeId): void;
  getSubstrateHeightAt(x: number, z: number): number;
  getSubstrateMesh(): THREE.Object3D;
  sculptSubstrate(
    x: number,
    z: number,
    action: ShovelAction,
    radius: number,
    strength: number,
    dt?: number
  ): void;
  applySlopePreset?(preset: SlopePresetId): void;
  exportHeightSnapshot?(): Float32Array;
  importHeightSnapshot?(snapshot: Float32Array): void;
  addHardscape(
    assetId: string,
    position: THREE.Vector3,
    options?: {
      rotation?: THREE.Euler;
      scale?: THREE.Vector3 | number;
      glueAnchor?: GlueAnchor;
      skipDropPhysics?: boolean;
      uid?: string;
    }
  ): PlacedHardscape | null;
  importCustomGLTF(
    file: File,
    dropPosition?: THREE.Vector3
  ): Promise<PlacedHardscape | null>;
  removeHardscape(uid: string): boolean;
  getPlacedHardscape(): PlacedHardscape[];
  getHardscapeById?(uid: string): PlacedHardscape | undefined;
  setDragging?(uid: string, dragging: boolean): void;
  updateHardscapeTransform?(
    uid: string,
    transform: {
      position?: THREE.Vector3;
      rotation?: THREE.Euler;
      scale?: THREE.Vector3;
      glueAnchor?: GlueAnchor;
    }
  ): void;
  getHardscapeObstacles(): HardscapeObstacle[];
  hasPlantClearance?(
    worldPos: THREE.Vector3,
    radius?: number,
    height?: number,
    ignoreUid?: string
  ): boolean;
  whenReady?(): Promise<void>;
  setGluePreview?(point: THREE.Vector3 | null, normal?: THREE.Vector3): void;
  clearAllHardscape(): void;
  onTankChange(spec: TankSpec): void;
  update(dt: number, elapsed: number): void;
  dispose?(): void;
}

export interface IPlantModule {
  readonly group?: THREE.Group;
  getCatalog(): PlantSpeciesDef[];
  addPlant(
    speciesId: string,
    position: THREE.Vector3,
    options?: {
      glueAnchor?: GlueAnchor;
      normal?: THREE.Vector3;
      scale?: number;
      rotationY?: number;
      maturity?: number;
      trimHeightFactor?: number;
      uid?: string;
    }
  ): PlacedPlant | null;
  trimPlant?(
    uid: string,
    targetRatio?: number
  ): { prevRatio: number; nextRatio: number } | null;
  trimPlantsInRadius?(
    worldCenter: THREE.Vector3,
    radius: number,
    targetRatio?: number
  ): Array<{ uid: string; prevRatio: number; nextRatio: number }>;
  plantBrush?(
    speciesId: string,
    center: THREE.Vector3,
    count?: number,
    radius?: number
  ): PlacedPlant[];
  removePlant(uid: string): boolean;
  getPlacedPlants(): PlacedPlant[];
  getPlantById?(uid: string): PlacedPlant | undefined;
  updatePlantTransform?(
    uid: string,
    transform: {
      position?: THREE.Vector3;
      rotationY?: number;
      scale?: number;
    }
  ): void;
  onSubstrateChanged?(): void;
  onHardscapeRemoved?(hardscapeUid: string): void;
  refreshHardscapeClearances?(): void;
  whenReady?(): Promise<void>;
  setTimeAcceleration(multiplier: number): void;
  getTimeAcceleration(): number;
  clearAllPlants(): void;
  onTankChange(spec: TankSpec): void;
  update(dt: number, elapsed: number): void;
  dispose?(): void;
}

export interface IFaunaModule {
  readonly group?: THREE.Group;
  getCatalog(): FaunaSpeciesDef[];
  spawnFauna(speciesId: string, count?: number, position?: THREE.Vector3): SpawnedFauna[];
  removeFauna(uid: string): boolean;
  removeBySpecies?(speciesId: string): void;
  getSpawnedFauna(): SpawnedFauna[];
  triggerStartleNear(worldPoint: THREE.Vector3, radius?: number): void;
  clearAllFauna(): void;
  whenReady?(): Promise<void>;
  onTankChange(spec: TankSpec): void;
  update(dt: number, elapsed: number): void;
  dispose?(): void;
}

export interface IUIModule {
  getLanguage?(): LanguageId;
  setLanguage?(lang: LanguageId, options?: { persist?: boolean }): void;
  getOccupiedRightPx?(): number;
  getOccupiedBottomPx?(): number;
  syncStats?(stats: AppRuntimeStats): void;
  setAppMode?(mode: AppMode): void;
  setToolMode?(tool: ToolMode): void;
  setActiveCatalogItem?(item: CatalogItem | null): void;
  setActiveShowcasePreset?(id: ShowcasePresetId | null): void;
  setTankPreset?(id: TankPresetId): void;
  setWaterFilled?(filled: boolean, ratio?: number): void;
  setTimeAcceleration?(speed: number): void;
  syncGrowthDays?(days: number): void;
  syncSpotlights?(spotlights: SpotlightConfig[]): void;
  syncMainLight?(config: MainLightConfig): void;
  showToast?(message: string, kind?: 'info' | 'success' | 'warn'): void;
  dispose?(): void;
}
