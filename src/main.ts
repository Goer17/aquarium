import './styles/main.css';
import { AquariumApp } from './core/AquariumApp';
import { EnvironmentManager } from './environment';
import { FaunaManager } from './fauna';
import { HardscapeManager } from './hardscape';
import { PlantManager } from './plants';
import { TankManager } from './tank';
import {
  DEFAULT_TANK_PRESET_ID,
  type IFaunaModule,
  type IHardscapeModule,
  type IPlantModule,
} from './types/aquarium';
import {
  detectLanguageByGeoIP,
  getLanguageMeta,
  getUIStrings,
  hasManualLanguagePreference,
  resolveInitialLanguage,
  resolveLocalizedItemName,
  UIManager,
} from './ui';

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const uiRoot = document.getElementById('ui-root');

  if (!canvasContainer || !uiRoot) {
    throw new Error('Missing #canvas-container or #ui-root mount elements in index.html');
  }

  // 1. Core 3D Engine, WebGLRenderer, Studio PMREM & Interactive Viewport
  const app = new AquariumApp(canvasContainer, uiRoot);

  // 2. Domain Subsystems wired against shared AquariumContext
  const tank = new TankManager(app.context, DEFAULT_TANK_PRESET_ID);
  const initialSpec = tank.getSpec();
  const environment = new EnvironmentManager(app.context, initialSpec);
  const hardscape = new HardscapeManager(app.context, initialSpec);
  const plants = new PlantManager(app.context, initialSpec);
  const fauna = new FaunaManager(app.context);

  const hardscapeCatalog = hardscape.getCatalog();
  const plantCatalog = plants.getCatalog();
  const faunaCatalog = fauna.getCatalog();

  app.setCatalogLabelResolver((_kind, id, lang) =>
    resolveLocalizedItemName(lang, {
      id,
      hardscapeCatalog,
      plantCatalog,
      faunaCatalog,
    })
  );

  // 3. Studio UI with 34 Hardscape, 55 Plants, 69 Fauna, 8-Language i18n & Location Auto-Detect
  const initialLanguage = resolveInitialLanguage('en');
  document.documentElement.lang = getLanguageMeta(initialLanguage).htmlLang;

  const ui = new UIManager({
    container: uiRoot,
    initialLanguage,
    hardscapeCatalog,
    plantCatalog,
    faunaCatalog,
    initialTankPreset: initialSpec.id,
    initialBackdrop: tank.getBackdropMode(),
    initialSubstrate: hardscape.getSubstrateType(),
    initialMainLight: environment.getMainLightConfig(),
    initialSpotlights: environment.getSpotlights(),
    initialAtmosphere: {
      causticsIntensity: environment.getWaterState().causticsIntensity ?? 1.0,
      tyndallIntensity: environment.getWaterState().tyndallIntensity ?? 1.0,
      flowStrength: environment.getWaterState().flowStrength ?? 1.0,
    },

    // Multi-Language (8 Languages + Auto Location) & Responsive Camera Shift
    onLanguageChange: (lang) => app.setLanguage(lang, false, false),
    onDrawerLayoutChange: (_isOpen, occupiedRightPx, occupiedBottomPx) =>
      app.setViewportInsets(occupiedRightPx, occupiedBottomPx ?? 0),
    onCancelAllOperations: () => {
      app.cancelAllOperations(true);
    },

    // Top Header & Mode Bar
    onAppModeChange: (mode) => app.setAppMode(mode),
    onToggleWater: (targetFilled) => {
      if (typeof targetFilled === 'boolean') {
        app.setWaterFilled(targetFilled);
      } else {
        app.toggleWaterFill();
      }
    },
    onTimeAccelerationChange: (speed) => app.setTimeAcceleration(speed),
    onCameraPresetChange: (preset) => app.setCameraPreset(preset),
    onLoadShowcase: (presetId) => app.loadShowcaseAquascape(presetId),
    onResetTank: () => app.clearTank(),
    onExportScene: () => {
      app.exportAquascapeToFile();
    },
    onImportScene: async (file) => {
      await app.importAquascapeFromFile(file);
    },
    onImmersiveChange: (immersive) => app.setImmersiveMode(immersive),

    // Bottom Floating Editing Toolbar
    onToolModeChange: (tool) => app.setToolMode(tool),
    onShovelConfigChange: (config) => app.setShovelConfig(config),
    onScissorsConfigChange: (config) => app.setScissorsConfig(config),
    onApplySlopePreset: (preset) => app.applySlopePreset(preset),
    onDeleteSelected: () => {
      app.deleteSelected();
    },
    onUndo: () => app.undo(),
    onRedo: () => app.redo(),

    // Tank & Backdrop
    onTankPresetChange: (presetId) => app.setTankPreset(presetId),
    onBackdropChange: (mode, customFile) => {
      void app.setBackdrop(mode, customFile);
    },

    // Substrate
    onSubstrateChange: (substrateId) => app.setSubstrateType(substrateId),

    // Hardscape & Plants Catalog Placement / Drop / GLTF Upload
    onSelectCatalogItem: (item, options) => app.selectCatalogItem(item, options),
    onQuickDropHardscape: (assetId) => {
      app.quickDropHardscape(assetId);
    },
    onImportCustomModel: (file) => {
      void app.importCustomModel(file);
    },
    onPlantBrushConfigChange: (config) => app.setPlantBrushConfig(config),

    // Fauna (69 species)
    onSpawnFauna: (speciesId, count) => app.spawnFauna(speciesId, count),
    onRemoveFaunaSpecies: (speciesId) => app.removeFaunaSpecies(speciesId),
    onClearFauna: () => app.clearAllFauna(),

    // Lighting & Water Atmosphere
    onMainLightChange: (patch) => app.updateMainLight(patch),
    onAddSpotlight: () => app.addSpotlight() ?? undefined,
    onUpdateSpotlight: (id, patch) => app.updateSpotlight(id, patch),
    onRemoveSpotlight: (id) => app.removeSpotlight(id),
    onAtmosphereChange: (opts) => app.setAtmosphere(opts),
  });

  // 4. Attach all 6 modules, build initial Showcase Nature Aquarium & start 60 FPS loop
  app.setShovelConfig(ui.getShovelConfig());
  app.setScissorsConfig(ui.getScissorsConfig());
  app.attachModules({
    tank,
    environment,
    hardscape,
    plants,
    fauna,
    ui,
  });

  // Wait (briefly) for CC0 & Sculta .glb asset loaders across hardscape, plants & fauna
  // so showcase epiphytes, rooted plants & creatures seat cleanly on finalized meshes.
  app.start();
  const hsModule: IHardscapeModule = hardscape;
  const plModule: IPlantModule = plants;
  const faModule: IFaunaModule = fauna;
  const preloadPromises: Promise<unknown>[] = [];
  if (hsModule.whenReady) preloadPromises.push(hsModule.whenReady().catch(() => undefined));
  if (plModule.whenReady) preloadPromises.push(plModule.whenReady().catch(() => undefined));
  if (faModule.whenReady) preloadPromises.push(faModule.whenReady().catch(() => undefined));
  const ready =
    preloadPromises.length > 0
      ? Promise.race([
          Promise.all(preloadPromises),
          new Promise<void>((resolve) => window.setTimeout(resolve, 3000)),
        ])
      : Promise.resolve();
  void ready.then(async () => {
    const restored = await app.restoreAutoSavedScene();
    if (!restored) {
      app.loadShowcaseAquascape('nature_valley', { silent: true, skipAutoSave: true });
    }
    app.enableAutoSave();
  });

  // Non-blocking async IP geolocation refinement (skipped if manual pref or URL override exists)
  void detectLanguageByGeoIP().then((detected) => {
    if (!detected || hasManualLanguagePreference()) return;
    const prevLang = app.getLanguage();
    app.setLanguage(detected.lang, true, false);
    if (detected.lang !== prevLang) {
      const meta = getLanguageMeta(detected.lang);
      ui.showToast?.(getUIStrings(detected.lang).toastLangAutoDetected(meta.nativeName), 'info');
    }
  });

  // Expose app handle on window for diagnostics & QA verification
  (window as unknown as { __AQUARIUM_APP__?: AquariumApp }).__AQUARIUM_APP__ = app;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
