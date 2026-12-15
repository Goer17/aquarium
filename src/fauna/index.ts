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
  getSpeciesRenderAsset,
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
