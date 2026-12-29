export { HardscapeManager, type HardscapeManagerOptions } from './HardscapeManager';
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
  disposeCachedHardscapePrototypes,
  getHardscapeMaterial,
  getHardscapePrototype,
  instantiateHardscapeMesh,
  type HardscapePrototype,
  type LocalColliderBox,
} from './ProceduralHardscape';
export {
  SHARED_WET_UNIFORMS,
  applyWetSubmergedShader,
  getEnvCausticsTexture,
  getHardscapeFamilyStyle,
  getHardscapeTextureBundle,
  getSubstrateTextureBundle,
  updateWetSubmergedUniforms,
  type BuiltinSubstrateId,
  type HardscapeMaterialFamily,
  type PBRTextureBundle,
} from './ProceduralTextures';
