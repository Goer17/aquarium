export {
  HardscapeManager,
  type HardscapeManagerOptions,
  type WorldEpiphyteAnchor,
} from './HardscapeManager';
export {
  HARDSCAPE_CATALOG,
  HARDSCAPE_SPEC_MAP,
  HARDSCAPE_SUBSTRATES,
  getSubstrateDef,
  type DriftwoodArchetype,
  type HardscapeProceduralSpec,
  type RockArchetype,
} from './HardscapeCatalog';
export { SubstrateSystem } from './SubstrateSystem';
export {
  PhysicsManager,
  computeSoilInsertionY,
  type PhysicsBodyRecord,
} from './PhysicsManager';
export { GlueSystem, type HardscapeGlueHit } from './GlueSystem';
export { CustomModelImporter, type ImportedCustomPrototype } from './CustomModelImporter';
export {
  buildLocalOccupancyGrid,
  disposeCachedHardscapePrototypes,
  getHardscapeMaterial,
  getHardscapePrototype,
  instantiateHardscapeMesh,
  onPhotogrammetryPrototypesUpdated,
  preloadPhotogrammetryHardscapeModels,
  queryLocalOccupancyClearance,
  type EpiphyteSurfaceAnchor,
  type HardscapePrototype,
  type LocalColliderBox,
  type LocalOccupancyGrid,
} from './ProceduralHardscape';
export {
  SHARED_WET_UNIFORMS,
  applyWetSubmergedShader,
  getEnvCausticsTexture,
  getHardscapeFamilyStyle,
  getHardscapeTextureBundle,
  getSubstrateTextureBundle,
  updateWetSubmergedUniforms,
  whenHardscapeTexturesSettled,
  type BuiltinSubstrateId,
  type HardscapeMaterialFamily,
  type PBRTextureBundle,
} from './ProceduralTextures';
