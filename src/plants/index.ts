export {
  PLANT_CATALOG,
  getPlantSpeciesById,
  getPlantsByCategory,
  type LeafSubShape,
  type LeafVariegation,
  type PlantArchetype,
  type PlantBotanicalSpec,
  type PlantSpreadHabit,
} from './PlantCatalog';

export {
  buildSpeciesGeometryLod,
  disposeAllPlantGeometries,
  getOrCreateSpeciesGeometries,
  type PlantGeometryPair,
  type PlantLodLevel,
} from './PlantGeometryBuilder';

export {
  createPlantGlobalUniforms,
  createSharedPlantDepthMaterial,
  createSpeciesPlantMaterial,
  syncPlantGlobalUniforms,
  type PlantGlobalUniforms,
} from './PlantMaterial';

export { PlantManager } from './PlantManager';
