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
  getSharedPlantTextures,
  syncPlantGlobalUniforms,
  type PlantGlobalUniforms,
} from './PlantMaterial';

export {
  PlantPearlingSystem,
  getSpeciesPearlingAffinity,
  type PearlingHostPlant,
} from './PlantPearlingSystem';

export { PlantManager } from './PlantManager';
