import type {
  LanguageId,
  SubstrateTypeId,
  TankPresetId,
} from '../../types/aquarium';

export type { LanguageId };

export interface LanguageMeta {
  id: LanguageId;
  /** Native display name (e.g. 'English', '简体中文', '日本語') */
  nativeName: string;
  /** Compact 2-4 char code for tight pill triggers */
  shortCode: string;
  /** BCP-47 tag for document.documentElement.lang */
  htmlLang: string;
}

export const SUPPORTED_LANGUAGES: readonly LanguageMeta[] = [
  { id: 'en', nativeName: 'English', shortCode: 'EN', htmlLang: 'en' },
  { id: 'zh', nativeName: '简体中文', shortCode: '简中', htmlLang: 'zh-CN' },
  { id: 'zh-TW', nativeName: '繁體中文', shortCode: '繁中', htmlLang: 'zh-TW' },
  { id: 'ja', nativeName: '日本語', shortCode: 'JA', htmlLang: 'ja' },
  { id: 'ko', nativeName: '한국어', shortCode: 'KO', htmlLang: 'ko' },
  { id: 'es', nativeName: 'Español', shortCode: 'ES', htmlLang: 'es' },
  { id: 'de', nativeName: 'Deutsch', shortCode: 'DE', htmlLang: 'de' },
  { id: 'fr', nativeName: 'Français', shortCode: 'FR', htmlLang: 'fr' },
] as const;

export const SUPPORTED_LANGUAGE_IDS: readonly LanguageId[] = SUPPORTED_LANGUAGES.map(
  (l) => l.id
);

export type CoreMessageKey =
  | 'importModelSuccess'
  | 'autoFillForFauna'
  | 'showcaseLoaded'
  | 'tankCleared'
  | 'saveExported'
  | 'saveImported'
  | 'saveImportFailed'
  | 'saveUnknownError'
  | 'actionCancelled'
  | 'plantFallback'
  | 'thisPlantFallback'
  | 'glueReadyPlant'
  | 'gluePickHint'
  | 'bondedToHardscape'
  | 'rootedPlantOnly'
  | 'gluedOntoHardscape'
  | 'bondedToParent'
  | 'autoFillForCreatures'
  | 'scissorsScopeHint'
  | 'trimmedPlants'
  | 'errInvalidJson'
  | 'errSaveEmpty'
  | 'errBadFormat'
  | 'errMissingTank'
  | 'errUnsupportedTank'
  | 'errInvalidHeightfield'
  | 'errMissingHardscape'
  | 'errMissingPlants'
  | 'errMissingFauna'
  | 'errCorruptHardscape'
  | 'errCorruptPlant'
  | 'errCorruptFauna'
  | 'saveFilePrefix';

export interface UIStrings {
  docTitle: string;
  brandTitle: string;
  brandShort: string;
  brandSub: string;
  modeAria: string;
  scapeMode: string;
  scapeModeTip: string;
  viewMode: string;
  viewModeTip: string;
  waterBtnTip: string;
  waterFill: string;
  waterFilling: string;
  waterDraining: string;
  waterDrain: string;
  timeTip: string;
  timeRunningTip: string;
  timeLabel: string;
  timeRunningLabel: (spd: number) => string;
  timeOff: string;
  growthOpt2x: string;
  growthOpt5x: string;
  growthOpt10x: string;
  growthOpt20x: string;
  camMenuLabel: string;
  camMenuTip: string;
  sceneMenuLabel: string;
  sceneMenuTip: string;
  libraryBtnLabel: string;
  libraryBtnTip: string;
  menuLangLabel: string;
  advOpticsTitle: string;
  statShortHard: string;
  statShortPlant: string;
  statShortFauna: string;
  camAria: string;
  camFront: string;
  camFrontTip: string;
  camTop: string;
  camTopTip: string;
  camIso: string;
  camIsoTip: string;
  showcase: string;
  showcaseTip: string;
  reset: string;
  resetTip: string;
  saveArchive: string;
  saveArchiveTip: string;
  importArchive: string;
  importArchiveTip: string;
  immersive: string;
  immersiveTip: string;
  exitImmersive: string;
  langSwitchTip: string;
  langAutoOption: string;
  langAutoBadge: string;
  langDetectedTip: (region: string) => string;
  langRegionFallback: string;
  shadeLoverTag: string;
  custom3dLabel: string;

  // Telemetry
  statFpsTip: string;
  statTankTip: string;
  statHard: string;
  statPlant: string;
  statFauna: string;
  statWater: string;
  statGrowth: string;
  statGrowthUnit: (d: string) => string;
  statGrowthTip: string;

  // Bottom Dock & Sub-bars
  viewPillLabel: string;
  backToScape: string;
  toolMove: string;
  toolMoveTip: string;
  toolRotate: string;
  toolRotateTip: string;
  toolScale: string;
  toolScaleTip: string;
  toolShovel: string;
  toolShovelTip: string;
  toolScissors: string;
  toolScissorsTip: string;
  toolGlue: string;
  toolGlueTip: string;
  toolDelete: string;
  toolDeleteTip: string;
  toolUndo: string;
  toolUndoTip: string;
  toolRedo: string;
  toolRedoTip: string;

  shovelBarTitle: string;
  shovelRaise: string;
  shovelLower: string;
  shovelSmooth: string;
  scissorsBarTitle: string;
  scissorsStep: string;
  scissorsStepTip: string;
  scissorsLow: string;
  scissorsMid: string;
  scissorsLight: string;
  scissorsRadius: string;
  brushRadius: string;
  brushStrength: string;
  slopeBack: string;
  slopeBackTip: string;
  slopeIsland: string;
  slopeIslandTip: string;
  slopeTriangle: string;
  slopeFlat: string;
  slopeFlatFull: string;
  slopeFlatTip: string;

  glueBannerPrompt: string;
  glueActivePrefix: string;
  glueNoneSelected: string;

  placingPrefix: string;
  placingMulti: (n: number) => string;
  placingSingle: string;
  placingHint: string;
  cancelPlace: string;
  cancelOpLabel: string;
  cancelOpTip: string;
  closeSheetTip: string;
  selectedPrefix: string;

  // Right Drawer & Tabs
  drawerHandle: string;
  drawerHandleTip: string;
  tabTank: string;
  tabSubstrate: string;
  tabHardscape: string;
  tabPlants: string;
  tabFauna: string;
  tabLighting: string;

  // Tab 1: Tank & Language & Backdrop & Archive
  langSectionTitle: string;
  langSectionMeta: string;
  tankSectionTitle: string;
  tankSectionMeta: string;
  backdropTitle: string;
  backdropMeta: string;
  backdropClear: string;
  backdropBlack: string;
  backdropCustom: string;
  archiveTitle: string;
  archiveDesc: string;
  archiveExportBtn: string;
  archiveImportBtn: string;
  archiveTip: string;

  // Tab 2: Substrate
  subSectionTitle: string;
  subSectionMeta: (n: number) => string;
  subActiveBadge: string;
  slopeSectionTitle: string;
  slopeBackShort: string;
  slopeIslandShort: string;
  slopeTriangleShort: string;
  slopeFlatShort: string;
  slopeIslandFull: string;
  shovelSectionTitle: string;
  shovelBtnActive: string;
  shovelBtnIdle: string;
  shovelRadiusLabel: string;
  shovelStrengthLabel: string;

  // Tab 3: Hardscape
  gltfTitle: string;
  gltfDesc: string;
  gltfTip: string;
  hardSectionTitle: string;
  hardCountMeta: (n: number) => string;
  hardSearchPlaceholder: string;
  clearSearchTip: string;
  hardEmpty: string;
  hardGlueBadge: string;
  hardQuickDrop: string;
  hardQuickDropTip: string;
  hardSizeLabels: Record<string, string>;

  // Tab 4: Plants
  plantSectionTitle: string;
  speciesCountMeta: (n: number) => string;
  plantFg: string;
  plantMg: string;
  plantBg: string;
  plantSearchPlaceholder: string;
  plantSingle: string;
  plantSingleTip: string;
  plantMulti: (n: number) => string;
  plantMultiTip: string;
  plantGlueBtn: string;
  plantGlueBtnTip: string;
  plantEmpty: string;
  epiphyteBadge: string;
  plantQuickGlue: string;
  plantQuickGlueTip: string;
  plantHeight: (cm: number) => string;
  lightDemand: Record<string, string>;

  // Tab 5: Fauna
  faunaDryHint: string;
  faunaPopTitle: (n: number) => string;
  faunaClearBtn: string;
  faunaRemoveSpTip: string;
  faunaActiveSummary: (n: number) => string;
  faunaEmptyPopHint: string;
  faunaSectionTitle: string;
  faunaSearchPlaceholder: string;
  faunaFilters: {
    all: string;
    tetra: string;
    danio_barb: string;
    livebearer_cichlid: string;
    bottom_algae: string;
    shrimp: string;
    other: string;
  };
  faunaEmpty: string;
  faunaInTankBadge: (n: number) => string;
  faunaSpawn1: string;
  faunaSpawn5Fish: string;
  faunaSpawn5Other: string;

  // Tab 6: Lighting & Atmosphere
  mainLightTitle: string;
  mainLightPowerTip: string;
  presetNoon: string;
  presetWrgb: string;
  presetSunset: string;
  presetNight: string;
  mlHeight: string;
  mlIntensity: string;
  mlKelvin: string;
  mlTint: string;
  spotSectionTitle: (n: number) => string;
  addSpotBtn: string;
  spotEmpty: string;
  spotToggleTip: string;
  spotDelete: string;
  spotAimX: string;
  spotAimZ: string;
  spotCone: string;
  spotIntensity: string;
  spotColor: string;
  atmTitle: string;
  atmCaustics: string;
  atmTyndall: string;
  atmFlow: string;

  // Toasts
  toastCustomBackdrop: (name: string) => string;
  toastImportGltf: (name: string) => string;
  toastCancelPlace: string;
  toastCancelAction: string;
  toastSpeedOn: (spd: number) => string;
  toastSpeedOff: string;
  toastShowcase: string;
  toastReset: string;
  toastExportMissing: string;
  toastExportFail: string;
  toastImportMissing: string;
  toastBadFileType: (name: string) => string;
  toastImportCorrupt: string;
  toastSlopeApplied: string;
  toastTankSwitched: (label: string) => string;
  toastGlueArmed: (name: string) => string;
  toastFaunaCleared: string;
  toastLangSwitched: string;
  toastLangAutoDetected: (langName: string) => string;
  toastLangAutoReset: (langName: string) => string;
}

export interface LocalePack {
  meta: LanguageMeta;
  ui: UIStrings;
  core: Record<CoreMessageKey, string>;
  tankPresets: Record<
    TankPresetId,
    { label: string; shortBadge: string; subtitle: string }
  >;
  substrates: Record<SubstrateTypeId, { name: string; description: string }>;
  hardscapeSubcategories: Record<string, string>;
  hardscapeNames: Record<string, string>;
  hardscapeDescs: Record<string, string>;
  plantNames: Record<string, string>;
  faunaNames: Record<string, string>;
  faunaHabitTags: Record<string, string[]>;
  faunaDescs: Record<string, string>;
  /** Template with `{index}` placeholder, e.g. "Accent Spotlight #{index}" */
  spotlightDefaultName: string;
  spotlightNamed: {
    warmFocal: string;
    coolAccent: string;
  };
}
