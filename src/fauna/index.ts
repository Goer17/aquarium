export { FaunaManager } from './FaunaManager';
export {
  FAUNA_CATALOG,
  FAUNA_SUBCATEGORIES,
  getFaunaByCategory,
  getFaunaBySubcategory,
  getFaunaSpeciesDef,
  type ExtendedFaunaSpeciesDef,
  type FaunaArchetypeId,
  type FaunaBehaviorRole,
  type FaunaModelParams,
  type FaunaSubcategory,
  type FaunaTextureRecipe,
} from './FaunaCatalog';
export {
  disposeSpeciesRenderAssets,
  getLoadedScultaArchetypeKeys,
  getSpeciesRenderAsset,
  onScultaFaunaReady,
  preloadScultaFaunaArchetypes,
  rebuildCachedFaunaGeometries,
  registerScultaArchetypeGeometry,
  whenScultaFaunaReady,
  type ScultaFaunaArchetypeKey,
  type SpeciesRenderAsset,
} from './FaunaModels';
export {
  disposeSpeciesTextures,
  getSpeciesTextures,
  type SpeciesTextureBundle,
} from './FaunaTextures';
export {
  EcologicalAISimulator,
  getFishBottomClearance,
  getFishVerticalHalfExtent,
  getHorizontalWallClearance,
  sampleSubstrateNormal,
  type FaunaAgent,
  type GlassWallId,
} from './EcologicalAI';
