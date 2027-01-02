import * as THREE from 'three';
import {
  DEFAULT_TANK_PRESET_ID,
  TANK_PRESETS,
  type AquariumContext,
  type GlueAnchor,
  type HardscapeObstacle,
  type IPlantModule,
  type PlacedPlant,
  type PlantSpeciesDef,
  type TankSpec,
  type WaterState,
} from '../types/aquarium';
import {
  PLANT_CATALOG,
  getPlantSpeciesById,
  type PlantBotanicalSpec,
} from './PlantCatalog';
import {
  disposeAllPlantGeometries,
  getOrCreateSpeciesGeometries,
  rebuildCachedSpeciesGeometry,
  speciesUsesScultaAssets,
  type PlantGeometryPair,
  type PlantLodLevel,
} from './PlantGeometryBuilder';
import { preloadScultaPlantModels } from './ScultaPlantModels';
import {
  createPlantGlobalUniforms,
  createSharedPlantDepthMaterial,
  createSpeciesPlantMaterial,
  syncPlantGlobalUniforms,
  type PlantGlobalUniforms,
} from './PlantMaterial';
import { PlantPearlingSystem } from './PlantPearlingSystem';

interface InternalPlantRecord extends PlacedPlant {
  spec: PlantBotanicalSpec;
  colorFactor: number;
  trimHeightFactor: number;
  /** Random wave phase 0..2PI */
  phase: number;
  /** Accumulated runner reproduction progress 0..1+ */
  runnerEnergy: number;
  /** True once surrounding substrate within spreadRadius is saturated */
  runnerSaturated: boolean;
  /** Cooldown timer before re-checking saturation */
  saturationCooldown: number;
  /** Last assigned LOD ('high' | 'low') for hysteresis stability */
  currentLod: PlantLodLevel;
  /** Cached orientation normal in world space */
  worldNormal: THREE.Vector3;
  /** Cached vertical elongation multiplier */
  heightGrowthMul: number;
  /** Cached horizontal bushiness multiplier */
  bushGrowthMul: number;
  /** Cached water-surface draping bend 0..1 */
  surfaceBend: number;
  /** Original placement scale & tank span for non-destructive proportional nano-tank resizing */
  originScale: number;
  originTankSpan: number;
  normX: number;
  normZ: number;
  /** Throttled light-field cache (0.5s TTL shared between growth & pearling) */
  cachedLight: number;
  nextLightQueryTime: number;
  /** Per-instance organic genetic stature, personal water-surface clearance & outward bouquet lean */
  heightHash: number;
  ceilingHash: number;
  bushHash: number;
  leanDirX: number;
  leanDirZ: number;
  leanStrength: number;
  /** Outward surface-normal clearance lift for glued epiphytes so rhizomes never clip neighboring rock ridges */
  glueClearanceOffset: number;
}

interface InstancedLodSlot {
  mesh: THREE.InstancedMesh;
  wrapperGeo: THREE.BufferGeometry;
  stateAttr: THREE.InstancedBufferAttribute;
  capacity: number;
  instanceUids: string[];
}

interface SpeciesBatch {
  spec: PlantBotanicalSpec;
  geoPair: PlantGeometryPair;
  material: THREE.MeshStandardMaterial;
  high: InstancedLodSlot;
  low: InstancedLodSlot;
  records: InternalPlantRecord[];
  dirty: boolean;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const FALLBACK_WATER_STATE: WaterState = {
  filled: false,
  levelRatio: 0,
  fillProgress: 0,
  waterSurfaceY: 0,
  maxWaterY: 3.52,
  flowStrength: 1.0,
  causticsIntensity: 1.0,
  tyndallIntensity: 1.0,
};

function isAquariumContext(obj: unknown): obj is AquariumContext {
  return (
    typeof obj === 'object' &&
    obj !== null &&
    'scene' in obj &&
    'getTankDimensions' in obj
  );
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Lightweight BufferGeometry wrapper sharing base vertex attributes while owning its own
 * per-mesh aInstanceState InstancedBufferAttribute (zero vertex buffer duplication).
 */
function createInstancedGeometryWrapper(
  sharedBase: THREE.BufferGeometry,
  capacity: number
): { wrapperGeo: THREE.BufferGeometry; stateAttr: THREE.InstancedBufferAttribute } {
  const wrapperGeo = new THREE.BufferGeometry();
  for (const name of Object.keys(sharedBase.attributes)) {
    wrapperGeo.setAttribute(name, sharedBase.attributes[name]);
  }
  if (sharedBase.index) {
    wrapperGeo.setIndex(sharedBase.index);
  }
  wrapperGeo.boundingBox = sharedBase.boundingBox ? sharedBase.boundingBox.clone() : null;
  wrapperGeo.boundingSphere = sharedBase.boundingSphere
    ? sharedBase.boundingSphere.clone()
    : null;

  const stateArray = new Float32Array(capacity * 4);
  const stateAttr = new THREE.InstancedBufferAttribute(stateArray, 4);
  stateAttr.setUsage(THREE.DynamicDrawUsage);
  wrapperGeo.setAttribute('aInstanceState', stateAttr);

  return { wrapperGeo, stateAttr };
}

export class PlantManager implements IPlantModule {
  public readonly group: THREE.Group;

  private ctx: AquariumContext | null = null;
  private tankSpec: TankSpec;
  private readonly globals: PlantGlobalUniforms;
  private readonly sharedDepthMaterial: THREE.MeshDepthMaterial;
  private readonly pearlingSystem: PlantPearlingSystem;

  private readonly batches = new Map<string, SpeciesBatch>();
  private readonly plantsByUid = new Map<string, InternalPlantRecord>();
  private readonly orderedPlants: InternalPlantRecord[] = [];

  /** Fast 2D spatial hash cell -> substrate plant records for O(1) runner collision checks */
  private readonly spatialGrid = new Map<number, InternalPlantRecord[]>();
  private readonly gridCellSize = 0.35;

  private timeAcceleration = 0;
  private uidCounter = 1;
  private selectedUid: string | null = null;
  private hoveredUid: string | null = null;

  private readonly lastLodCameraPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private substratePollCursor = 0;
  private substrateDirty = false;
  private substratePollRemaining = 0;

  /** Grouped epiphyte records & cached parent matrixWorld snapshots for O(1) idle glue skipping */
  private readonly gluedByHardscape = new Map<string, Set<InternalPlantRecord>>();
  private readonly hardscapeMatrixCache = new Map<string, Float32Array>();

  // Reusable scratch math objects (zero per-frame heap allocations)
  private readonly _tmpPos = new THREE.Vector3();
  private readonly _tmpNormal = new THREE.Vector3();
  private readonly _tmpAlignUp = new THREE.Vector3();
  private readonly _tmpScale = new THREE.Vector3();
  private readonly _tmpQuatAlign = new THREE.Quaternion();
  private readonly _tmpQuatSpin = new THREE.Quaternion();
  private readonly _tmpQuatFinal = new THREE.Quaternion();
  private readonly _tmpMat4 = new THREE.Matrix4();
  private readonly _tmpInvMat4 = new THREE.Matrix4();
  private readonly _tmpCandidate = new THREE.Vector3();
  private readonly _tmpRaycaster = new THREE.Raycaster();
  private readonly _tmpRayOrigin = new THREE.Vector3();
  private readonly _tmpRayDir = new THREE.Vector3();
  private readonly _tmpTangentA = new THREE.Vector3();
  private readonly _tmpTangentB = new THREE.Vector3();
  private readonly _tmpAccumN = new THREE.Vector3();
  private readonly _tmpFaceN = new THREE.Vector3();
  private readonly _tmpHits: THREE.Intersection[] = [];
  private readonly scultaReadyPromise: Promise<void>;
  private scultaUpgraded = false;

  constructor(
    contextOrScene?: AquariumContext | THREE.Scene,
    initialSpec?: TankSpec
  ) {
    this.group = new THREE.Group();
    this.group.name = 'AquaticPlantsGroup';

    this.globals = createPlantGlobalUniforms();
    this.sharedDepthMaterial = createSharedPlantDepthMaterial(this.globals);
    this.pearlingSystem = new PlantPearlingSystem();
    this.group.add(this.pearlingSystem.mesh);

    if (isAquariumContext(contextOrScene)) {
      this.ctx = contextOrScene;
      this.tankSpec = initialSpec ?? contextOrScene.getTankDimensions();
      contextOrScene.scene.add(this.group);
    } else {
      this.tankSpec = initialSpec ?? TANK_PRESETS[DEFAULT_TANK_PRESET_ID];
      if (contextOrScene instanceof THREE.Scene) {
        contextOrScene.add(this.group);
      }
    }

    this.scultaReadyPromise = preloadScultaPlantModels().then(() => {
      this.upgradeBatchesToScultaGeometries();
    });
  }

  /**
   * Resolves once all 8 Sculta watertight botanical .glb archetypes have finished loading
   * and any already-placed plant batches have been upgraded in-place.
   */
  public whenReady(): Promise<void> {
    return this.scultaReadyPromise;
  }

  private upgradeBatchesToScultaGeometries(): void {
    if (this.scultaUpgraded) return;
    this.scultaUpgraded = true;

    for (const batch of this.batches.values()) {
      if (!speciesUsesScultaAssets(batch.spec)) continue;
      const upgradedPair = rebuildCachedSpeciesGeometry(batch.spec);
      batch.geoPair = upgradedPair;

      const highGeo = batch.high.wrapperGeo;
      for (const name of Object.keys(highGeo.attributes)) {
        if (name !== 'aInstanceState') {
          highGeo.deleteAttribute(name);
        }
      }
      for (const name of Object.keys(upgradedPair.high.attributes)) {
        highGeo.setAttribute(name, upgradedPair.high.attributes[name]);
      }
      if (upgradedPair.high.index) {
        highGeo.setIndex(upgradedPair.high.index);
      }
      highGeo.boundingBox = upgradedPair.high.boundingBox
        ? upgradedPair.high.boundingBox.clone()
        : null;
      highGeo.boundingSphere = upgradedPair.high.boundingSphere
        ? upgradedPair.high.boundingSphere.clone()
        : null;
      batch.dirty = true;
    }
  }

  public setContext(ctx: AquariumContext): void {
    this.ctx = ctx;
    this.tankSpec = ctx.getTankDimensions();
    if (!this.group.parent) {
      ctx.scene.add(this.group);
    }
    this.onSubstrateChanged();
  }

  public getCatalog(): PlantSpeciesDef[] {
    return PLANT_CATALOG;
  }

  public getBotanicalCatalog(): PlantBotanicalSpec[] {
    return PLANT_CATALOG;
  }

  public getSpeciesDef(speciesId: string): PlantBotanicalSpec | undefined {
    return getPlantSpeciesById(speciesId);
  }

  /**
   * Utility helper to construct a parent-local GlueAnchor from a world-space raycast hit on hardscape.
   */
  public createGlueAnchor(
    parentHardscapeId: string,
    worldPoint: THREE.Vector3,
    worldNormal: THREE.Vector3
  ): GlueAnchor | null {
    const parentObj = this.findHardscapeObject(parentHardscapeId);
    if (!parentObj) {
      return {
        parentHardscapeId,
        localPosition: worldPoint.clone(),
        localNormal: worldNormal.clone().normalize(),
      };
    }
    parentObj.updateWorldMatrix(true, false);
    this._tmpInvMat4.copy(parentObj.matrixWorld).invert();
    const localPosition = worldPoint.clone().applyMatrix4(this._tmpInvMat4);
    const localNormal = worldNormal
      .clone()
      .transformDirection(this._tmpInvMat4)
      .normalize();
    return {
      parentHardscapeId,
      localPosition,
      localNormal,
    };
  }

  public addPlant(
    speciesId: string,
    position: THREE.Vector3,
    options?: {
      glueAnchor?: GlueAnchor;
      normal?: THREE.Vector3;
      scale?: number;
      rotationY?: number;
      maturity?: number;
      colorFactor?: number;
      trimHeightFactor?: number;
      isRunnerChild?: boolean;
      uid?: string;
    }
  ): PlacedPlant | null {
    const spec = getPlantSpeciesById(speciesId);
    if (!spec) return null;

    const uid = options?.uid ?? `plant_${spec.id}_${this.uidCounter++}`;
    if (this.plantsByUid.has(uid)) {
      this.removePlant(uid);
    }

    const pos = position.clone();
    const worldNormal = options?.normal
      ? options.normal.clone().normalize()
      : new THREE.Vector3(0, 1, 0);

    let glueAnchor: GlueAnchor | undefined;
    if (options?.glueAnchor) {
      glueAnchor = {
        parentHardscapeId: options.glueAnchor.parentHardscapeId,
        localPosition: options.glueAnchor.localPosition.clone(),
        localNormal: options.glueAnchor.localNormal.clone().normalize(),
      };
      this.syncGluedWorldPose(glueAnchor, pos, worldNormal);
    } else {
      const margin = this.getWallMargin(spec);
      const halfW = Math.max(0.1, this.tankSpec.width * 0.5 - margin);
      const halfD = Math.max(0.1, this.tankSpec.depth * 0.5 - margin);
      pos.x = clamp(pos.x, -halfW, halfW);
      pos.z = clamp(pos.z, -halfD, halfD);
      pos.y = this.sampleSubstrateY(pos.x, pos.z);
      this.sampleSubstrateNormal(pos.x, pos.z, worldNormal);
    }

    const mound = glueAnchor
      ? { scaleMul: 1.0, maturityBase: 0.78 }
      : this.computeSpatialMoundFactor(pos.x, pos.z, spec.category);
    const defaultMaturity = options?.isRunnerChild ? 0.2 : mound.maturityBase;
    const maturity = clamp(options?.maturity ?? defaultMaturity, 0.12, 2.0);
    const trimHeightFactor = clamp(options?.trimHeightFactor ?? 1.0, 0.22, 1.0);
    const tankSpan = Math.min(this.tankSpec.width, this.tankSpec.depth, this.tankSpec.height);
    const maxTankScale = this.computeMaxTankFitScale(spec, this.tankSpec);
    const rawScale =
      options?.scale ?? mound.scaleMul * (0.91 + Math.random() * 0.18);
    const baseScale = clamp(
      Math.min(rawScale, maxTankScale),
      0.18,
      3.5
    );
    const rotationY = options?.rotationY ?? Math.random() * Math.PI * 2;
    let glueClearanceOffset = -0.0025 * baseScale;

    if (glueAnchor) {
      glueClearanceOffset = this.computeEpiphyteSurfaceClearance(
        glueAnchor,
        pos,
        worldNormal,
        spec,
        baseScale
      );
    } else {
      const margin = this.getWallMargin(spec, baseScale);
      const halfW = Math.max(0.06, this.tankSpec.width * 0.5 - margin);
      const halfD = Math.max(0.06, this.tankSpec.depth * 0.5 - margin);
      pos.x = clamp(pos.x, -halfW, halfW);
      pos.z = clamp(pos.z, -halfD, halfD);
      pos.y = this.sampleSlopeGroundedSubstrateY(pos.x, pos.z, spec, baseScale);

      const obstacles = this.ctx ? this.ctx.getHardscapeObstacles() : [];
      if (obstacles.length > 0) {
        const clearanceR = this.computeHardscapeClearanceRadius(spec, baseScale);
        const crownH = this.computeHardscapeClearanceHeight(spec, baseScale);
        if (this.isBlockedByHardscape(pos.x, pos.y, pos.z, clearanceR, crownH, obstacles)) {
          if (options?.isRunnerChild) {
            return null;
          }
          this.resolveNearestClearSubstrateSpot(
            pos,
            clearanceR,
            crownH,
            halfW,
            halfD,
            obstacles
          );
          pos.y = this.sampleSlopeGroundedSubstrateY(pos.x, pos.z, spec, baseScale);
        }
      }
      this.sampleSubstrateNormal(pos.x, pos.z, worldNormal);
    }

    // Initial colorFactor reflects species innate coloration + optional override
    const initialFlush =
      options?.colorFactor ??
      (spec.reddeningSensitivity > 0.75 ? 0.36 : spec.reddeningSensitivity * 0.22);

    const phase = Math.random() * Math.PI * 2;
    const fractHash = (x: number): number => {
      const s = Math.sin(x) * 43758.5453123;
      return s - Math.floor(s);
    };
    const heightHash = fractHash(phase * 19.131 + pos.x * 3.71 + 1.37);
    const ceilingHash = fractHash(phase * 47.713 + pos.z * 5.13 + 7.91);
    const bushHash = fractHash(phase * 83.271 + pos.x * 2.19 - pos.z * 1.83 + 3.17);
    const normX = clamp(pos.x / Math.max(0.5, this.tankSpec.width * 0.5), -0.96, 0.96);
    const normZ = clamp(pos.z / Math.max(0.5, this.tankSpec.depth * 0.5), -0.96, 0.96);
    const leanVec = this.computeOutwardCanopyLean(pos.x, pos.z, normX, normZ, phase);

    const record: InternalPlantRecord = {
      uid,
      speciesId: spec.id,
      category: spec.category,
      position: pos,
      normal: worldNormal.clone(),
      rotationY,
      scale: baseScale,
      maturity,
      colorFactor: clamp(initialFlush, 0, 1),
      trimHeightFactor,
      glueAnchor,
      isRunnerChild: options?.isRunnerChild ?? false,
      spec,
      phase,
      runnerEnergy: Math.random() * 0.35,
      runnerSaturated: false,
      saturationCooldown: 0,
      currentLod: 'high',
      worldNormal,
      heightGrowthMul: 1,
      bushGrowthMul: 1,
      surfaceBend: 0,
      originScale: baseScale,
      originTankSpan: Math.max(1.0, tankSpan),
      normX,
      normZ,
      cachedLight: 0.9,
      nextLightQueryTime: 0,
      heightHash,
      ceilingHash,
      bushHash,
      leanDirX: leanVec.x,
      leanDirZ: leanVec.z,
      leanStrength:
        spec.category === 'background'
          ? 0.11 + 0.15 * fractHash(phase * 31.7 + 2.5)
          : spec.archetype === 'whorled_stem'
            ? 0.09 + 0.11 * fractHash(phase * 31.7 + 2.5)
            : 0.04 + 0.06 * fractHash(phase * 31.7 + 2.5),
      glueClearanceOffset,
    };

    this.computeGrowthMultipliers(record);

    const batch = this.getOrCreateBatch(spec);
    batch.records.push(record);
    batch.dirty = true;

    this.plantsByUid.set(uid, record);
    this.orderedPlants.push(record);

    if (record.glueAnchor) {
      this.registerGluedRecord(record);
    } else {
      this.insertIntoSpatialGrid(record);
    }

    return record;
  }

  /**
   * Multi-clump brush planting for lush carpet patches or background stem groups.
   */
  public plantBrush(
    speciesId: string,
    center: THREE.Vector3,
    count?: number,
    radius?: number
  ): PlacedPlant[] {
    const spec = getPlantSpeciesById(speciesId);
    if (!spec) return [];

    const clumpCount = clamp(
      count ?? (spec.category === 'foreground' ? 5 : 3),
      1,
      24
    );
    const brushRadius =
      radius ??
      (spec.category === 'foreground'
        ? Math.max(0.32, spec.spreadRadius * 1.25)
        : Math.max(0.42, spec.clumpRadius * 1.15));

    const planted: PlacedPlant[] = [];
    const goldenAngle = 2.39996323;
    const obstacles = this.ctx ? this.ctx.getHardscapeObstacles() : [];

    for (let i = 0; i < clumpCount; i++) {
      let px = center.x;
      let pz = center.z;

      if (i > 0) {
        const frac = Math.sqrt(i / clumpCount);
        const angle = i * goldenAngle + (Math.random() - 0.5) * 0.45;
        const dist = brushRadius * frac * (0.75 + 0.35 * Math.random());
        px = center.x + Math.cos(angle) * dist;
        pz = center.z + Math.sin(angle) * dist;
      }

      const margin = this.getWallMargin(spec);
      const halfW = this.tankSpec.width * 0.5 - margin;
      const halfD = this.tankSpec.depth * 0.5 - margin;
      if (Math.abs(px) > halfW || Math.abs(pz) > halfD) {
        if (i === 0) {
          px = clamp(px, -halfW, halfW);
          pz = clamp(pz, -halfD, halfD);
        } else {
          continue;
        }
      }

      const py = this.sampleSubstrateY(px, pz);
      const clearanceR = this.computeHardscapeClearanceRadius(spec, 1.0);
      const crownH = this.computeHardscapeClearanceHeight(spec, 1.0);
      if (i > 0 && this.isBlockedByHardscape(px, py, pz, clearanceR, crownH, obstacles)) {
        continue;
      }

      const radialFrac = clumpCount <= 1 ? 0 : Math.sqrt(i / clumpCount);
      const mound = this.computeSpatialMoundFactor(px, pz, spec.category);
      // Center-tall / edge-short dome falloff so brush strokes sculpt rounded botanical hills!
      const domeScale = (1.14 - 0.34 * radialFrac) * mound.scaleMul * (0.93 + Math.random() * 0.14);
      const domeMaturity = clamp(
        (0.92 - 0.3 * radialFrac) * (0.7 + 0.35 * mound.maturityBase) + (Math.random() - 0.5) * 0.08,
        0.35,
        1.15
      );

      const created = this.addPlant(spec.id, new THREE.Vector3(px, py, pz), {
        scale: domeScale,
        rotationY: Math.random() * Math.PI * 2,
        maturity: domeMaturity,
      });
      if (created) planted.push(created);
    }

    return planted;
  }

  /**
   * Aquascape Scissors single-plant height trim (restricted to midground & background plants).
   * Supports both step-down pruning (when targetRatio is omitted) and direct target/undo height setting.
   */
  public trimPlant(
    uid: string,
    targetRatio?: number
  ): { prevRatio: number; nextRatio: number } | null {
    const rec = this.plantsByUid.get(uid);
    if (!rec) return null;
    if (rec.category !== 'midground' && rec.category !== 'background') {
      return null;
    }

    const prevRatio = rec.trimHeightFactor;
    const nextRatio =
      targetRatio === undefined
        ? clamp(Math.max(0.26, prevRatio * 0.72), 0.22, 1.0)
        : clamp(targetRatio, 0.22, 1.0);

    if (Math.abs(nextRatio - prevRatio) < 1e-4) {
      return null;
    }

    rec.trimHeightFactor = nextRatio;
    this.computeGrowthMultipliers(rec);
    const batch = this.batches.get(rec.speciesId);
    if (batch) batch.dirty = true;

    return { prevRatio, nextRatio };
  }

  /**
   * Aquascape Scissors brush-radius pruning across midground & background plants,
   * adding subtle ±4% organic dome micro-variation so trimmed stems form a natural contoured canopy.
   */
  public trimPlantsInRadius(
    worldCenter: THREE.Vector3,
    radius: number,
    targetRatio?: number
  ): Array<{ uid: string; prevRatio: number; nextRatio: number }> {
    const trimmed: Array<{ uid: string; prevRatio: number; nextRatio: number }> = [];
    const safeRadius = Math.max(0.08, radius);

    for (let i = 0; i < this.orderedPlants.length; i++) {
      const rec = this.orderedPlants[i];
      if (rec.category !== 'midground' && rec.category !== 'background') {
        continue;
      }

      const dx = rec.position.x - worldCenter.x;
      const dz = rec.position.z - worldCenter.z;
      const distXZ = Math.hypot(dx, dz);
      const effRadius = safeRadius + rec.spec.clumpRadius * 0.35 * rec.scale;
      if (distXZ > effRadius) continue;

      const prevRatio = rec.trimHeightFactor;
      let nextRatio: number;

      if (targetRatio === undefined) {
        nextRatio = clamp(Math.max(0.26, prevRatio * 0.74), 0.22, 1.0);
        if (prevRatio - nextRatio < 0.008) continue;
      } else {
        const radialT = clamp(distXZ / Math.max(0.1, effRadius), 0, 1);
        const domeMicro = (0.5 - radialT) * 0.04 + Math.sin(rec.phase * 3.7) * 0.022;
        const candidate = clamp(targetRatio + domeMicro, 0.22, 1.0);
        // Only trim taller plants down during a target-preset brush pass
        if (prevRatio <= candidate + 0.008) continue;
        nextRatio = candidate;
      }

      rec.trimHeightFactor = nextRatio;
      this.computeGrowthMultipliers(rec);
      const batch = this.batches.get(rec.speciesId);
      if (batch) batch.dirty = true;

      trimmed.push({ uid: rec.uid, prevRatio, nextRatio });
    }

    return trimmed;
  }

  public removePlant(uid: string): boolean {
    const rec = this.plantsByUid.get(uid);
    if (!rec) return false;

    this.plantsByUid.delete(uid);

    const ordIdx = this.orderedPlants.indexOf(rec);
    if (ordIdx !== -1) {
      this.orderedPlants.splice(ordIdx, 1);
    }

    if (rec.glueAnchor) {
      this.unregisterGluedRecord(rec);
    } else {
      this.removeFromSpatialGrid(rec);
    }

    const batch = this.batches.get(rec.speciesId);
    if (batch) {
      const bIdx = batch.records.indexOf(rec);
      if (bIdx !== -1) {
        batch.records.splice(bIdx, 1);
      }
      batch.dirty = true;
    }

    if (this.selectedUid === uid) this.selectedUid = null;
    if (this.hoveredUid === uid) this.hoveredUid = null;

    return true;
  }

  public getPlacedPlants(): PlacedPlant[] {
    return this.orderedPlants;
  }

  public getPlantById(uid: string): PlacedPlant | undefined {
    return this.plantsByUid.get(uid);
  }

  public updatePlantTransform(
    uid: string,
    transform: {
      position?: THREE.Vector3;
      rotationY?: number;
      scale?: number;
      glueAnchor?: GlueAnchor | null;
      normal?: THREE.Vector3;
    }
  ): void {
    const rec = this.plantsByUid.get(uid);
    if (!rec) return;

    const wasSubstrate = !rec.glueAnchor;
    if (!wasSubstrate && transform.glueAnchor !== undefined) {
      this.unregisterGluedRecord(rec);
    }
    if (wasSubstrate && (transform.position || transform.glueAnchor)) {
      this.removeFromSpatialGrid(rec);
    }

    if (transform.glueAnchor === null) {
      rec.glueAnchor = undefined;
    } else if (transform.glueAnchor !== undefined) {
      rec.glueAnchor = {
        parentHardscapeId: transform.glueAnchor.parentHardscapeId,
        localPosition: transform.glueAnchor.localPosition.clone(),
        localNormal: transform.glueAnchor.localNormal.clone().normalize(),
      };
      this.registerGluedRecord(rec);
    }

    if (transform.position) {
      rec.position.copy(transform.position);
      if (!rec.glueAnchor) {
        const margin = this.getWallMargin(rec.spec);
        const halfW = Math.max(0.1, this.tankSpec.width * 0.5 - margin);
        const halfD = Math.max(0.1, this.tankSpec.depth * 0.5 - margin);
        rec.position.x = clamp(rec.position.x, -halfW, halfW);
        rec.position.z = clamp(rec.position.z, -halfD, halfD);
        rec.position.y = this.sampleSubstrateY(rec.position.x, rec.position.z);
        this.sampleSubstrateNormal(rec.position.x, rec.position.z, rec.worldNormal);
        rec.normal = rec.worldNormal.clone();
      }
    }

    if (transform.normal) {
      rec.worldNormal.copy(transform.normal).normalize();
      rec.normal = rec.worldNormal.clone();
    }

    if (rec.glueAnchor) {
      this.syncGluedWorldPose(rec.glueAnchor, rec.position, rec.worldNormal);
      rec.glueClearanceOffset = this.computeEpiphyteSurfaceClearance(
        rec.glueAnchor,
        rec.position,
        rec.worldNormal,
        rec.spec,
        rec.scale
      );
      rec.normal = rec.worldNormal.clone();
    } else if (wasSubstrate && transform.position) {
      this.insertIntoSpatialGrid(rec);
    } else if (!wasSubstrate && !rec.glueAnchor) {
      this.insertIntoSpatialGrid(rec);
    }

    if (transform.rotationY !== undefined) {
      rec.rotationY = transform.rotationY;
    }
    if (transform.scale !== undefined) {
      rec.scale = clamp(transform.scale, 0.18, 4.0);
      rec.originScale = rec.scale;
      rec.originTankSpan = Math.max(
        1.0,
        Math.min(this.tankSpec.width, this.tankSpec.depth, this.tankSpec.height)
      );
    }

    if (transform.position && !rec.glueAnchor) {
      const margin = this.getWallMargin(rec.spec, rec.scale);
      const halfW = Math.max(0.06, this.tankSpec.width * 0.5 - margin);
      const halfD = Math.max(0.06, this.tankSpec.depth * 0.5 - margin);
      rec.position.x = clamp(rec.position.x, -halfW, halfW);
      rec.position.z = clamp(rec.position.z, -halfD, halfD);
      rec.position.y = this.sampleSubstrateY(rec.position.x, rec.position.z);

      const obstacles = this.ctx ? this.ctx.getHardscapeObstacles() : [];
      if (obstacles.length > 0) {
        const clearanceR = this.computeHardscapeClearanceRadius(rec.spec, rec.scale);
        const crownH = this.computeHardscapeClearanceHeight(rec.spec, rec.scale);
        if (
          this.isBlockedByHardscape(
            rec.position.x,
            rec.position.y,
            rec.position.z,
            clearanceR,
            crownH,
            obstacles
          )
        ) {
          this.resolveNearestClearSubstrateSpot(
            rec.position,
            clearanceR,
            crownH,
            halfW,
            halfD,
            obstacles
          );
          this.sampleSubstrateNormal(rec.position.x, rec.position.z, rec.worldNormal);
          rec.normal = rec.worldNormal.clone();
        }
      }
      rec.normX = clamp(rec.position.x / Math.max(0.5, this.tankSpec.width * 0.5), -0.96, 0.96);
      rec.normZ = clamp(rec.position.z / Math.max(0.5, this.tankSpec.depth * 0.5), -0.96, 0.96);
    }

    this.computeGrowthMultipliers(rec);
    const batch = this.batches.get(rec.speciesId);
    if (batch) batch.dirty = true;
  }

  public setSelectedPlant(uid: string | null): void {
    if (this.selectedUid === uid) return;
    const prev = this.selectedUid ? this.plantsByUid.get(this.selectedUid) : undefined;
    const next = uid ? this.plantsByUid.get(uid) : undefined;
    this.selectedUid = uid;
    if (prev) {
      const b = this.batches.get(prev.speciesId);
      if (b) b.dirty = true;
    }
    if (next) {
      const b = this.batches.get(next.speciesId);
      if (b) b.dirty = true;
    }
  }

  public setHoveredPlant(uid: string | null): void {
    if (this.hoveredUid === uid) return;
    const prev = this.hoveredUid ? this.plantsByUid.get(this.hoveredUid) : undefined;
    const next = uid ? this.plantsByUid.get(uid) : undefined;
    this.hoveredUid = uid;
    if (prev) {
      const b = this.batches.get(prev.speciesId);
      if (b) b.dirty = true;
    }
    if (next) {
      const b = this.batches.get(next.speciesId);
      if (b) b.dirty = true;
    }
  }

  /**
   * Resolves a Three.js Raycaster intersection against any PlantManager InstancedMesh into its PlacedPlant.
   */
  public resolveRaycastHit(hit: THREE.Intersection): PlacedPlant | null {
    if (hit.instanceId === undefined) return null;
    const ud = hit.object.userData as {
      isPlantInstancedMesh?: boolean;
      instanceUids?: string[];
    };
    if (!ud?.isPlantInstancedMesh || !ud.instanceUids) return null;
    const uid = ud.instanceUids[hit.instanceId];
    return uid ? this.plantsByUid.get(uid) ?? null : null;
  }

  /**
   * Raycasts against all placed plants (combining exact mesh hits with generous clump-volume fallback for fine grass/moss).
   */
  public pickPlant(
    raycaster: THREE.Raycaster
  ): { plant: PlacedPlant; point: THREE.Vector3; distance: number } | null {
    // Ensure dirty batches are flushed before raycasting
    this.flushDirtyBatches();

    const hits = raycaster.intersectObject(this.group, true);
    for (const hit of hits) {
      const plant = this.resolveRaycastHit(hit);
      if (plant) {
        return { plant, point: hit.point.clone(), distance: hit.distance };
      }
    }

    // Fallback tight bounding-sphere pick for ultra-fine acicular blades (e.g. Eleocharis / Wallichii)
    let bestPlant: InternalPlantRecord | null = null;
    let bestDist = Infinity;
    const bestPoint = new THREE.Vector3();
    const sphere = new THREE.Sphere();
    const hitPt = new THREE.Vector3();

    for (const rec of this.orderedPlants) {
      const h =
        rec.spec.maxHeight *
        0.45 *
        rec.scale *
        rec.heightGrowthMul *
        rec.trimHeightFactor;
      sphere.center.copy(rec.position).addScaledVector(rec.worldNormal, h * 0.65);
      sphere.radius = Math.max(0.11, rec.spec.clumpRadius * 0.55 * rec.scale * rec.bushGrowthMul);
      if (raycaster.ray.intersectSphere(sphere, hitPt)) {
        const d = raycaster.ray.origin.distanceTo(hitPt);
        if (d < bestDist) {
          bestDist = d;
          bestPlant = rec;
          bestPoint.copy(hitPt);
        }
      }
    }

    return bestPlant ? { plant: bestPlant, point: bestPoint, distance: bestDist } : null;
  }

  /**
   * Called when substrate terrain is sculpted with the Shovel tool or slope preset.
   */
  public onSubstrateChanged(): void {
    if (this.orderedPlants.length === 0) {
      this.substrateDirty = false;
      this.substratePollRemaining = 0;
      return;
    }
    this.substrateDirty = true;
    this.substratePollRemaining = this.orderedPlants.length;
    this.substratePollCursor = 0;
    // Immediately sync up to 360 plants synchronously; giant carpets finish remaining slices over 1-2 frames
    this.pollSubstrateHeightsSlice(360);
  }

  /**
   * Re-evaluates glued epiphyte 3D surface clearance & substrate plant hardscape-obstacle avoidance/lean
   * (e.g. after async CC0 photogrammetry .glb rock meshes finish swapping or hardscape transforms settle).
   */
  public refreshHardscapeClearances(): void {
    const obstacles = this.ctx ? this.ctx.getHardscapeObstacles() : [];
    this.hardscapeMatrixCache.clear();

    for (let i = 0; i < this.orderedPlants.length; i++) {
      const rec = this.orderedPlants[i];
      if (rec.glueAnchor) {
        this.syncGluedWorldPose(rec.glueAnchor, rec.position, rec.worldNormal);
        rec.glueClearanceOffset = this.computeEpiphyteSurfaceClearance(
          rec.glueAnchor,
          rec.position,
          rec.worldNormal,
          rec.spec,
          rec.scale
        );
        if (rec.normal) rec.normal.copy(rec.worldNormal);
      } else if (obstacles.length > 0) {
        const margin = this.getWallMargin(rec.spec, rec.scale);
        const halfW = Math.max(0.06, this.tankSpec.width * 0.5 - margin);
        const halfD = Math.max(0.06, this.tankSpec.depth * 0.5 - margin);
        const clearanceR = this.computeHardscapeClearanceRadius(rec.spec, rec.scale);
        const crownH = this.computeHardscapeClearanceHeight(rec.spec, rec.scale);

        if (
          this.isBlockedByHardscape(
            rec.position.x,
            rec.position.y,
            rec.position.z,
            clearanceR,
            crownH,
            obstacles
          )
        ) {
          this.removeFromSpatialGrid(rec);
          this.resolveNearestClearSubstrateSpot(
            rec.position,
            clearanceR,
            crownH,
            halfW,
            halfD,
            obstacles
          );
          this.sampleSubstrateNormal(rec.position.x, rec.position.z, rec.worldNormal);
          if (rec.normal) rec.normal.copy(rec.worldNormal);
          rec.normX = clamp(rec.position.x / Math.max(0.5, this.tankSpec.width * 0.5), -0.96, 0.96);
          rec.normZ = clamp(rec.position.z / Math.max(0.5, this.tankSpec.depth * 0.5), -0.96, 0.96);
          this.insertIntoSpatialGrid(rec);
        }

        if (rec.category !== 'foreground') {
          const lean = this.computeOutwardCanopyLean(
            rec.position.x,
            rec.position.z,
            rec.normX,
            rec.normZ,
            rec.phase,
            rec.uid
          );
          rec.leanDirX = lean.x;
          rec.leanDirZ = lean.z;
        }
      }

      this.computeGrowthMultipliers(rec);
      const batch = this.batches.get(rec.speciesId);
      if (batch) batch.dirty = true;
    }
  }

  /**
   * Removes any epiphyte plants bonded onto a deleted rock or driftwood piece.
   */
  public onHardscapeRemoved(hardscapeUid: string): void {
    this.hardscapeMatrixCache.delete(hardscapeUid);
    const toRemove: string[] = [];
    for (const rec of this.orderedPlants) {
      if (rec.glueAnchor?.parentHardscapeId === hardscapeUid) {
        toRemove.push(rec.uid);
      }
    }
    for (const uid of toRemove) {
      this.removePlant(uid);
    }
  }

  public setTimeAcceleration(multiplier: number): void {
    this.timeAcceleration = Math.max(0, Number.isFinite(multiplier) ? multiplier : 0);
  }

  public getTimeAcceleration(): number {
    return this.timeAcceleration;
  }

  public clearAllPlants(): void {
    this.plantsByUid.clear();
    this.orderedPlants.length = 0;
    this.spatialGrid.clear();
    this.gluedByHardscape.clear();
    this.hardscapeMatrixCache.clear();
    this.substrateDirty = false;
    this.substratePollRemaining = 0;
    this.selectedUid = null;
    this.hoveredUid = null;
    this.pearlingSystem.clear();

    for (const batch of this.batches.values()) {
      batch.records.length = 0;
      batch.high.mesh.count = 0;
      batch.high.mesh.visible = false;
      batch.high.instanceUids.length = 0;
      batch.low.mesh.count = 0;
      batch.low.mesh.visible = false;
      batch.low.instanceUids.length = 0;
      batch.dirty = false;
    }
  }

  public onTankChange(spec: TankSpec): void {
    this.tankSpec = spec;
    this.hardscapeMatrixCache.clear();
    this.lastLodCameraPos.set(Infinity, Infinity, Infinity);
    const newSpan = Math.max(
      1.0,
      Math.min(spec.width, spec.depth, spec.height)
    );
    const waterState = this.ctx ? this.ctx.getWaterState() : FALLBACK_WATER_STATE;
    syncPlantGlobalUniforms(this.globals, this.globals.uTime.value, waterState, spec);

    for (const rec of this.orderedPlants) {
      // Proportionally adapt scale across 15..160cm tanks (both glued epiphytes and substrate plants!)
      const ratio = newSpan / Math.max(1.0, rec.originTankSpan);
      const maxFitScale = this.computeMaxTankFitScale(rec.spec, spec);
      rec.scale = clamp(
        Math.min(rec.originScale * Math.pow(ratio, 0.85), maxFitScale),
        0.18,
        2.5
      );

      if (rec.glueAnchor) {
        this.syncGluedWorldPose(rec.glueAnchor, rec.position, rec.worldNormal);
        rec.glueClearanceOffset = this.computeEpiphyteSurfaceClearance(
          rec.glueAnchor,
          rec.position,
          rec.worldNormal,
          rec.spec,
          rec.scale
        );
        if (rec.normal) rec.normal.copy(rec.worldNormal);
      } else {
        const margin = this.getWallMargin(rec.spec, rec.scale);
        const halfW = Math.max(0.06, spec.width * 0.5 - margin);
        const halfD = Math.max(0.06, spec.depth * 0.5 - margin);
        rec.position.x = clamp(rec.normX * (spec.width * 0.5), -halfW, halfW);
        rec.position.z = clamp(rec.normZ * (spec.depth * 0.5), -halfD, halfD);
        rec.position.y = this.sampleSubstrateY(rec.position.x, rec.position.z);
        this.sampleSubstrateNormal(rec.position.x, rec.position.z, rec.worldNormal);
        rec.normal = rec.worldNormal.clone();
        rec.runnerSaturated = false;
      }

      this.computeGrowthMultipliers(rec);
      const batch = this.batches.get(rec.speciesId);
      if (batch) batch.dirty = true;
    }

    this.rebuildSpatialGrid();
  }

  public update(dt: number, elapsed: number): void {
    const safeDt = clamp(dt, 0, 0.1);
    const waterState = this.ctx ? this.ctx.getWaterState() : FALLBACK_WATER_STATE;
    if (this.ctx) {
      this.tankSpec = this.ctx.getTankDimensions();
    }

    // 1. Update shared underwater sway, SSS, buoyancy & inner-glass containment uniforms
    syncPlantGlobalUniforms(this.globals, elapsed, waterState, this.tankSpec);

    // 2. Track glued epiphytes ONLY when a parent hardscape's world matrix changed
    this.syncGluedPlants();

    // 3. Follow substrate height ONLY when onSubstrateChanged() flagged dirty terrain
    if (this.substrateDirty) {
      this.pollSubstrateHeightsSlice(240);
    }

    // 4. Time-accelerated ecological growth simulation (铺满成坪 + 中景丰满 + 后景长高发色)
    if (this.timeAcceleration > 0 && safeDt > 0) {
      this.stepEcologicalGrowth(safeDt, elapsed, waterState);
    }

    // 5. Re-evaluate distance LOD partition ONLY when camera moved > 0.22 units (0.22^2 = 0.0484)
    if (this.ctx) {
      const camPos = this.ctx.camera.position;
      if (camPos.distanceToSquared(this.lastLodCameraPos) > 0.0484) {
        this.lastLodCameraPos.copy(camPos);
        this.updateLodPartition(camPos);
      }
    }

    // 6. Flush dirty InstancedMesh High/Low LOD buffers
    this.flushDirtyBatches();

    // 7. Update photosynthetic oxygen pearling micro-bubbles on illuminated foliage (0.5s light cache)
    this.pearlingSystem.update(
      safeDt,
      elapsed,
      this.orderedPlants,
      waterState,
      this.tankSpec,
      (pos) => (this.ctx ? this.ctx.getLightFieldAt(pos) : 0.9),
      this.timeAcceleration
    );
  }

  public dispose(): void {
    this.clearAllPlants();
    this.group.remove(this.pearlingSystem.mesh);
    this.pearlingSystem.dispose();
    for (const batch of this.batches.values()) {
      this.group.remove(batch.high.mesh);
      this.group.remove(batch.low.mesh);
      batch.high.wrapperGeo.dispose();
      batch.low.wrapperGeo.dispose();
      batch.high.mesh.dispose();
      batch.low.mesh.dispose();
      batch.material.dispose();
    }
    this.batches.clear();
    this.sharedDepthMaterial.dispose();
    disposeAllPlantGeometries();
  }

  /* ==========================================================================
   * INTERNAL: INSTANCED MESH & LOD BATCHING
   * ======================================================================== */
  private getOrCreateBatch(spec: PlantBotanicalSpec): SpeciesBatch {
    const existing = this.batches.get(spec.id);
    if (existing) return existing;

    const geoPair = getOrCreateSpeciesGeometries(spec);
    const material = createSpeciesPlantMaterial(spec, this.globals);
    const initialCap = spec.category === 'foreground' ? 128 : 32;

    const high = this.createLodSlot(spec, geoPair.high, material, 'high', initialCap);
    const low = this.createLodSlot(spec, geoPair.low, material, 'low', initialCap);

    this.group.add(high.mesh);
    this.group.add(low.mesh);

    const batch: SpeciesBatch = {
      spec,
      geoPair,
      material,
      high,
      low,
      records: [],
      dirty: true,
    };
    this.batches.set(spec.id, batch);
    return batch;
  }

  private createLodSlot(
    spec: PlantBotanicalSpec,
    sharedBaseGeo: THREE.BufferGeometry,
    material: THREE.MeshStandardMaterial,
    lod: PlantLodLevel,
    capacity: number
  ): InstancedLodSlot {
    const { wrapperGeo, stateAttr } = createInstancedGeometryWrapper(sharedBaseGeo, capacity);
    const mesh = new THREE.InstancedMesh(wrapperGeo, material, capacity);
    mesh.name = `PlantInst_${spec.id}_${lod}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;

    // Cast directional shadows ONLY from broad/medium-leaf midground & background hero plants!
    // Skip foreground carpets/mosses AND fine 1-5mm feathery/needle/small-leaflet whorls (cuts plant shadow tris by ~90% with zero visual loss!).
    const castsShadow =
      lod === 'high' &&
      spec.category !== 'foreground' &&
      spec.archetype !== 'feathery_whorl' &&
      spec.leafShape !== 'stem_needle' &&
      spec.leafShape !== 'stem_rotala';
    mesh.castShadow = castsShadow;
    mesh.receiveShadow = true;
    if (castsShadow) {
      mesh.customDepthMaterial = this.sharedDepthMaterial;
    }

    // Generous tank-wide bounding sphere so Three.js InstancedMesh.raycast() never rejects outer instances
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), 32);

    const instanceUids: string[] = [];
    mesh.userData = {
      kind: 'plant',
      isPlantInstancedMesh: true,
      speciesId: spec.id,
      lod,
      instanceUids,
      getPlantUid: (instanceId: number) => instanceUids[instanceId],
    };

    return { mesh, wrapperGeo, stateAttr, capacity, instanceUids };
  }

  private ensureSlotCapacity(
    batch: SpeciesBatch,
    lod: PlantLodLevel,
    needed: number
  ): InstancedLodSlot {
    const current = lod === 'high' ? batch.high : batch.low;
    if (needed <= current.capacity) return current;

    let newCap = current.capacity;
    while (newCap < needed) newCap *= 2;

    this.group.remove(current.mesh);
    current.wrapperGeo.dispose();
    current.mesh.dispose();

    const baseGeo = lod === 'high' ? batch.geoPair.high : batch.geoPair.low;
    const replacement = this.createLodSlot(
      batch.spec,
      baseGeo,
      batch.material,
      lod,
      newCap
    );
    this.group.add(replacement.mesh);

    if (lod === 'high') batch.high = replacement;
    else batch.low = replacement;

    return replacement;
  }

  private computeLodThresholds(spec: PlantBotanicalSpec): {
    highToLowSq: number;
    lowToHighSq: number;
  } {
    const totalPlants = this.orderedPlants.length;
    // Keep 100% High-LOD across all normal orbiting & zooming distances (0 .. maxDim * 3.65, min 16u, max 52u);
    // only taper gently at far distance in extreme >900-instance mega-carpets.
    const densityFactor =
      totalPlants <= 900 ? 1.0 : clamp(1 - (totalPlants - 900) / 2800, 0.75, 1.0);
    const maxDim = Math.max(this.tankSpec.width, this.tankSpec.depth, this.tankSpec.height);
    const catFactor = spec.category === 'foreground' ? 0.95 : 1.0;
    const baseLodDist = clamp(maxDim * 3.65, 16.0, 52.0) * densityFactor * catFactor;
    const highToLowSq = (baseLodDist + 0.8) * (baseLodDist + 0.8);
    const lowToHighSq = Math.max(8.0, baseLodDist - 0.8) ** 2;
    return { highToLowSq, lowToHighSq };
  }

  /**
   * Re-evaluates High/Low LOD assignment across batches and ONLY marks a batch dirty
   * if at least one plant actually crossed the hysteresis boundary (zero redundant GPU uploads!).
   */
  private updateLodPartition(camPos: THREE.Vector3): void {
    for (const batch of this.batches.values()) {
      const recs = batch.records;
      if (recs.length === 0 || batch.dirty) continue;

      const { highToLowSq, lowToHighSq } = this.computeLodThresholds(batch.spec);
      let flipped = false;

      for (let i = 0; i < recs.length; i++) {
        const rec = recs[i];
        let nextLod = rec.currentLod;
        if (rec.uid === this.selectedUid || rec.uid === this.hoveredUid) {
          nextLod = 'high';
        } else {
          const distSq = camPos.distanceToSquared(rec.position);
          if (nextLod === 'high' && distSq > highToLowSq) {
            nextLod = 'low';
          } else if (nextLod === 'low' && distSq < lowToHighSq) {
            nextLod = 'high';
          }
        }
        if (nextLod !== rec.currentLod) {
          rec.currentLod = nextLod;
          flipped = true;
        }
      }

      if (flipped) {
        batch.dirty = true;
      }
    }
  }

  private flushDirtyBatches(): void {
    const camPos = this.ctx ? this.ctx.camera.position : null;

    for (const batch of this.batches.values()) {
      if (!batch.dirty) continue;
      batch.dirty = false;

      const recs = batch.records;
      if (recs.length === 0) {
        batch.high.mesh.count = 0;
        batch.high.mesh.visible = false;
        batch.high.instanceUids.length = 0;
        batch.low.mesh.count = 0;
        batch.low.mesh.visible = false;
        batch.low.instanceUids.length = 0;
        continue;
      }

      const { highToLowSq, lowToHighSq } = this.computeLodThresholds(batch.spec);
      let nHigh = 0;
      let nLow = 0;
      for (let i = 0; i < recs.length; i++) {
        const rec = recs[i];
        if (camPos) {
          const distSq = camPos.distanceToSquared(rec.position);
          if (rec.currentLod === 'high' && distSq > highToLowSq) {
            rec.currentLod = 'low';
          } else if (rec.currentLod === 'low' && distSq < lowToHighSq) {
            rec.currentLod = 'high';
          }
        } else {
          rec.currentLod = 'high';
        }

        // Keep selected/hovered plant always in High-LOD
        if (rec.uid === this.selectedUid || rec.uid === this.hoveredUid) {
          rec.currentLod = 'high';
        }

        if (rec.currentLod === 'high') nHigh++;
        else nLow++;
      }

      const highSlot = this.ensureSlotCapacity(batch, 'high', nHigh);
      const lowSlot = this.ensureSlotCapacity(batch, 'low', nLow);

      highSlot.instanceUids.length = nHigh;
      lowSlot.instanceUids.length = nLow;

      let hIdx = 0;
      let lIdx = 0;

      for (let i = 0; i < recs.length; i++) {
        const rec = recs[i];
        this.composePlantMatrix(rec, this._tmpMat4);
        const highlight =
          rec.uid === this.selectedUid ? 1.0 : rec.uid === this.hoveredUid ? 0.45 : 0.0;

        if (rec.currentLod === 'high') {
          highSlot.mesh.setMatrixAt(hIdx, this._tmpMat4);
          const o = hIdx * 4;
          const arr = highSlot.stateAttr.array as Float32Array;
          arr[o] = rec.phase;
          arr[o + 1] = rec.colorFactor;
          arr[o + 2] = rec.surfaceBend;
          arr[o + 3] = highlight;
          highSlot.instanceUids[hIdx] = rec.uid;
          hIdx++;
        } else {
          lowSlot.mesh.setMatrixAt(lIdx, this._tmpMat4);
          const o = lIdx * 4;
          const arr = lowSlot.stateAttr.array as Float32Array;
          arr[o] = rec.phase;
          arr[o + 1] = rec.colorFactor;
          arr[o + 2] = rec.surfaceBend;
          arr[o + 3] = highlight;
          lowSlot.instanceUids[lIdx] = rec.uid;
          lIdx++;
        }
      }

      highSlot.mesh.count = nHigh;
      highSlot.mesh.visible = nHigh > 0;
      if (nHigh > 0) {
        highSlot.mesh.instanceMatrix.needsUpdate = true;
        highSlot.stateAttr.needsUpdate = true;
      }

      lowSlot.mesh.count = nLow;
      lowSlot.mesh.visible = nLow > 0;
      if (nLow > 0) {
        lowSlot.mesh.instanceMatrix.needsUpdate = true;
        lowSlot.stateAttr.needsUpdate = true;
      }
    }
  }

  private composePlantMatrix(rec: InternalPlantRecord, outMat: THREE.Matrix4): void {
    // Natural phototropism: blend surface/glue normal with world +Y depending on plant habit
    let upBlend = 0.35;
    if (rec.glueAnchor) {
      if (
        rec.spec.leafShape === 'moss_coral' ||
        rec.spec.leafShape === 'moss_riccia' ||
        rec.spec.leafShape === 'moss_feather' ||
        rec.spec.leafShape === 'moss_christmas' ||
        rec.spec.leafShape === 'moss_weeping'
      ) {
        upBlend = 0.08;
      } else if (rec.spec.leafShape === 'moss_flame') {
        upBlend = 0.68; // Flame moss spirals vertically upward from a compact cushion!
      } else if (rec.spec.archetype === 'rhizome_epiphyte') {
        // Keep epiphyte rhizome flush with curved bark & rock slopes (0.08..0.14 upBlend so it never tilts into thin air),
        // while elevated petioles (+0.34..0.84 rad) naturally arch foliage upward toward the light!
        const steepness = clamp(rec.worldNormal.y, 0, 1);
        upBlend = 0.08 + 0.06 * steepness;
      } else {
        upBlend = 0.14;
      }
    } else {
      upBlend =
        rec.category === 'foreground'
          ? 0.14
          : rec.category === 'midground'
            ? 0.68
            : 0.9;
    }

    this._tmpAlignUp.copy(rec.worldNormal).lerp(WORLD_UP, upBlend);
    if (!rec.glueAnchor && rec.category !== 'foreground') {
      // Progressive outward radial canopy splay as midground/background stems mature!
      const growthSplay = clamp((rec.maturity - 0.35) / 1.35, 0, 1) * rec.leanStrength;
      this._tmpAlignUp.x += rec.leanDirX * growthSplay;
      this._tmpAlignUp.z += rec.leanDirZ * growthSplay;
    }
    if (this._tmpAlignUp.lengthSq() < 1e-5) {
      this._tmpAlignUp.set(0.2, 1, 0).normalize();
    } else {
      this._tmpAlignUp.normalize();
    }

    this._tmpQuatAlign.setFromUnitVectors(WORLD_UP, this._tmpAlignUp);
    this._tmpQuatSpin.setFromAxisAngle(this._tmpAlignUp, rec.rotationY);
    this._tmpQuatFinal.multiplyQuaternions(this._tmpQuatSpin, this._tmpQuatAlign);

    const trimY = rec.trimHeightFactor;
    const trimXZ = 0.65 + 0.35 * trimY;
    const sxz = rec.scale * rec.bushGrowthMul * trimXZ;
    const sy = rec.scale * rec.heightGrowthMul * trimY;
    this._tmpScale.set(sxz, sy, sxz);

    // Seat glued epiphytes cleanly outward along surface normal; bury substrate plant roots (-0.075..-0.016) into soil
    this._tmpPos.copy(rec.position);
    if (rec.glueAnchor) {
      this._tmpPos.addScaledVector(rec.worldNormal, rec.glueClearanceOffset);
    } else {
      this._tmpPos.y -= 0.012;
    }

    outMat.compose(this._tmpPos, this._tmpQuatFinal, this._tmpScale);
  }

  /* ==========================================================================
   * INTERNAL: ECOLOGICAL GROWTH & RUNNER CARPETING (时间加速生长模拟)
   * ======================================================================== */
  /**
   * Computes an organic outward lateral splay vector pointing away from crowded neighbor clumps
   * and glass walls so growing stem bushes fan outward like real Dutch/Nature aquascapes.
   */
  private computeOutwardCanopyLean(
    x: number,
    z: number,
    normX: number,
    normZ: number,
    phase: number,
    excludeUid?: string
  ): { x: number; z: number } {
    let rx = -normX * 0.32 + Math.cos(phase * 2.31) * 0.42;
    let rz = -normZ * 0.38 + Math.sin(phase * 2.31) * 0.42;

    const cx = Math.floor(x / this.gridCellSize);
    const cz = Math.floor(z / this.gridCellSize);
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const cell = this.spatialGrid.get(this.gridKey(cx + dx, cz + dz));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const other = cell[i];
          if (other.uid === excludeUid || other.category === 'foreground') continue;
          const ox = x - other.position.x;
          const oz = z - other.position.z;
          const dSq = ox * ox + oz * oz;
          if (dSq > 1e-5 && dSq < 0.85 * 0.85) {
            const inv = (0.85 - Math.sqrt(dSq)) / Math.sqrt(dSq);
            rx += ox * inv * 0.65;
            rz += oz * inv * 0.65;
          }
        }
      }
    }

    // Repel growing stem/rosette canopies gracefully away from nearby rock & driftwood faces
    if (this.ctx) {
      const obstacles = this.ctx.getHardscapeObstacles();
      const subY = this.sampleSubstrateY(x, z);
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        const box = obs.boundingBox;
        if (!box || box.isEmpty() || box.max.y < subY + 0.16) continue;

        const nearX = clamp(x, box.min.x, box.max.x);
        const nearZ = clamp(z, box.min.z, box.max.z);
        let dx = x - nearX;
        let dz = z - nearZ;
        let dist = Math.hypot(dx, dz);
        if (dist < 1e-4) {
          dx = x - obs.position.x;
          dz = z - obs.position.z;
          dist = Math.hypot(dx, dz) || 1;
        }
        if (dist < 0.62) {
          const push = ((0.62 - dist) / 0.62) * 1.45;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        }
      }
    }

    const len = Math.hypot(rx, rz);
    if (len < 1e-4) {
      return { x: Math.cos(phase), z: Math.sin(phase) };
    }
    return { x: rx / len, z: rz / len };
  }

  private computeGrowthMultipliers(rec: InternalPlantRecord): void {
    const m = rec.maturity;
    const waterState = this.ctx ? this.ctx.getWaterState() : FALLBACK_WATER_STATE;
    const surfY =
      waterState.waterSurfaceY > 0.25 ? waterState.waterSurfaceY : this.tankSpec.height * 0.9;

    if (rec.category === 'foreground') {
      // Foreground carpets & moss cushions: undulating cushion mounds with per-clump stature variation
      const stature = 0.82 + 0.36 * rec.heightHash;
      rec.bushGrowthMul =
        (0.42 + 0.74 * Math.min(1.48, Math.pow(m, 0.75))) * (0.9 + 0.2 * rec.bushHash);
      rec.heightGrowthMul = (0.46 + 0.6 * Math.min(1.32, Math.pow(m, 0.8))) * stature;
      rec.surfaceBend = 0;
    } else if (rec.category === 'midground') {
      // Midground rosettes, epiphytes & stem bushes: staggered ceilings + outward lateral crown spread
      const stature = 0.74 + 0.42 * rec.heightHash;
      const rawBush =
        (0.56 + 0.7 * Math.min(1.55, Math.pow(m, 0.8))) * (0.9 + 0.22 * rec.bushHash);
      const rawHeight = (0.58 + 0.56 * Math.min(1.45, Math.pow(m, 0.85))) * stature;

      const personalCeilingY = surfY - (0.07 + rec.ceilingHash * 0.38);
      const availH = Math.max(0.22, personalCeilingY - rec.position.y);
      const maxCrownH = Math.max(0.25, rec.spec.maxHeight * rec.scale);
      const personalCap = clamp(availH / maxCrownH, 0.35, 1.55) * (0.86 + 0.22 * rec.heightHash);

      const ratio = rawHeight / Math.max(0.25, personalCap);
      const softRatio =
        ratio <= 0.74 ? ratio : 0.74 + 0.26 * Math.tanh((ratio - 0.74) / 0.34);
      rec.heightGrowthMul = personalCap * softRatio;
      rec.bushGrowthMul = rawBush;
      rec.surfaceBend =
        rec.spec.archetype === 'whorled_stem'
          ? clamp((m - 0.45) * 0.52 + Math.max(0, ratio - 0.72) * 0.45, 0, 0.9)
          : clamp((m - 0.65) * 0.26, 0, 0.42);
    } else {
      // Background stem/ribbon/whorl plants:
      // 1) Staggered personal genetic height (0.60x..1.18x) + personal water-surface clearance (waterY - (0.06..0.56))
      // 2) Smooth tanh asymptotic arching instead of flat ceiling clamping (NEVER squishes or aligns whorl planes!)
      // 3) Generous outward lateral canopy spread (bushGrowthMul & surfaceBend bouquet arch) during growth!
      const stature = 0.6 + 0.58 * rec.heightHash;
      const rawHeightMul = (0.46 + 0.74 * m) * stature;

      const personalCeilingY = surfY - (0.06 + rec.ceilingHash * 0.5);
      const headroom = Math.max(0.32, personalCeilingY - rec.position.y);
      const baseCrownH = Math.max(0.38, rec.spec.maxHeight * 0.74 * rec.scale);
      const personalMaxMul =
        clamp(headroom / baseCrownH, 0.46, 2.25) * (0.8 + 0.28 * rec.heightHash);

      const ratio = rawHeightMul / Math.max(0.25, personalMaxMul);
      const softRatio =
        ratio <= 0.72 ? ratio : 0.72 + 0.28 * Math.tanh((ratio - 0.72) / 0.36);
      rec.heightGrowthMul = personalMaxMul * softRatio;

      const growthProgress = clamp((m - 0.3) / 1.45, 0, 1);
      rec.bushGrowthMul =
        (0.62 + 0.72 * Math.pow(growthProgress, 0.78)) * (0.88 + 0.24 * rec.bushHash);

      // Drive smooth parabolic outward bouquet splay & water-surface arch in GPU vertex shader!
      rec.surfaceBend = clamp(
        0.24 * growthProgress + 0.76 * clamp(ratio - 0.6, 0, 1.05),
        0,
        1.0
      );
    }
  }

  private sampleThrottledLight(rec: InternalPlantRecord, elapsed: number): number {
    if (!this.ctx) return 0.9;
    if (elapsed >= rec.nextLightQueryTime) {
      const raw = this.ctx.getLightFieldAt(rec.position);
      rec.cachedLight = Number.isFinite(raw) ? clamp(raw, 0.08, 1.8) : 0.9;
      rec.nextLightQueryTime = elapsed + 0.5;
    }
    return rec.cachedLight;
  }

  private stepEcologicalGrowth(dt: number, elapsed: number, waterState: WaterState): void {
    // Tuned so 5x and 20x produce clearly visible real-time carpeting, stem elongation & reddening
    const simStep = dt * this.timeAcceleration * 0.032;
    const submergenceBoost = 0.45 + 0.55 * clamp(waterState.levelRatio, 0, 1);
    const obstacles = this.ctx ? this.ctx.getHardscapeObstacles() : [];

    // Cap total carpet/runner plants proportionally to tank floor area to preserve 60 FPS
    const floorArea = this.tankSpec.width * this.tankSpec.depth;
    const maxTotalPlants = clamp(Math.round(floorArea * 34), 160, 2200);
    let runnerSpawnsThisFrame = 0;
    const maxSpawnsPerFrame = this.timeAcceleration >= 15 ? 8 : 4;

    const currentCount = this.orderedPlants.length;
    for (let i = 0; i < currentCount; i++) {
      const rec = this.orderedPlants[i];
      const spec = rec.spec;

      const light = this.sampleThrottledLight(rec, elapsed);
      const lightGrowthFactor = 0.35 + 0.78 * Math.min(1.45, light);

      const deltaGrowth = simStep * spec.growthRate * lightGrowthFactor * submergenceBoost;
      let changed = false;

      // 1. Advance maturity according to staggered per-instance category ceiling
      const baseMaxMaturity =
        rec.category === 'background'
          ? 1.85
          : rec.category === 'midground'
            ? 1.45
            : rec.glueAnchor
              ? 1.42
              : 1.18;
      const maxMaturity = baseMaxMaturity * (0.82 + 0.26 * rec.heightHash);

      if (rec.maturity < maxMaturity) {
        const prevM = rec.maturity;
        // Baby runner shoots sprout briskly so new carpet & side-shoot runners visibly unfurl
        const sproutBoost = rec.maturity < 0.55 ? 1.65 : 1.0;
        rec.maturity = Math.min(maxMaturity, rec.maturity + deltaGrowth * sproutBoost);
        if (Math.abs(rec.maturity - prevM) > 0.0015) {
          if (!rec.glueAnchor && rec.category !== 'foreground') {
            const lean = this.computeOutwardCanopyLean(
              rec.position.x,
              rec.position.z,
              rec.normX,
              rec.normZ,
              rec.phase,
              rec.uid
            );
            rec.leanDirX = rec.leanDirX * 0.85 + lean.x * 0.15;
            rec.leanDirZ = rec.leanDirZ * 0.85 + lean.z * 0.15;
          }
          this.computeGrowthMultipliers(rec);
          changed = true;
        }
      } else if (rec.category === 'background') {
        // Re-evaluate headroom in case water level changed
        const prevBend = rec.surfaceBend;
        this.computeGrowthMultipliers(rec);
        if (Math.abs(rec.surfaceBend - prevBend) > 0.005) {
          changed = true;
        }
      }

      // 1b. Regrow pruned midground/background bushes smoothly back toward full height (1.0)
      if (rec.trimHeightFactor < 1.0) {
        const prevTrim = rec.trimHeightFactor;
        rec.trimHeightFactor = Math.min(1.0, rec.trimHeightFactor + deltaGrowth * 0.58);
        if (Math.abs(rec.trimHeightFactor - prevTrim) > 0.0015) {
          this.computeGrowthMultipliers(rec);
          changed = true;
        }
      }

      // 2. High-light anthocyanin reddening / sheen intensification (长高发色)
      if (spec.reddeningSensitivity > 0.03) {
        const heightExposure =
          rec.category === 'background'
            ? clamp(0.45 + 0.55 * (rec.maturity / 1.4), 0.4, 1.1)
            : 0.85;
        const targetColor = clamp(
          (light - 0.22) * 1.28 * spec.reddeningSensitivity * heightExposure,
          0.04,
          1.0
        );
        const colorRate = clamp(deltaGrowth * 1.6, 0, 0.25);
        const nextColor = rec.colorFactor + (targetColor - rec.colorFactor) * colorRate;
        if (Math.abs(nextColor - rec.colorFactor) > 0.0015) {
          rec.colorFactor = nextColor;
          changed = true;
        }
      }

      if (changed) {
        const batch = this.batches.get(rec.speciesId);
        if (batch) batch.dirty = true;
      }

      // 3. Horizontal runner spreading for foreground carpets (铺满成坪), stolon Vallisneria,
      // AND stepped shorter peripheral side-shoots around mature stem/rosette bushes!
      const isStemBushExpand =
        !rec.isRunnerChild &&
        rec.maturity >= 1.02 &&
        (spec.spreadHabit === 'vertical_stem' || spec.spreadHabit === 'rosette_bush');
      const canSendRunners =
        !rec.glueAnchor &&
        (isStemBushExpand ||
          (rec.maturity >= 0.68 &&
            (rec.category === 'foreground' || spec.spreadHabit === 'ribbon_stolon'))) &&
        this.orderedPlants.length < maxTotalPlants &&
        runnerSpawnsThisFrame < maxSpawnsPerFrame;

      if (canSendRunners) {
        if (rec.runnerSaturated) {
          rec.saturationCooldown -= simStep;
          if (rec.saturationCooldown <= 0) {
            rec.runnerSaturated = false;
          }
        } else {
          const spreadSpeed =
            rec.category === 'foreground'
              ? 1.45
              : spec.spreadHabit === 'ribbon_stolon'
                ? 0.44
                : 0.32;
          rec.runnerEnergy += deltaGrowth * spreadSpeed;
          if (rec.runnerEnergy >= 0.65) {
            rec.runnerEnergy = 0;
            const spawned = this.trySpawnRunnerOffshoot(rec, obstacles);
            if (spawned) {
              runnerSpawnsThisFrame++;
            }
          }
        }
      }
    }
  }

  private trySpawnRunnerOffshoot(
    parent: InternalPlantRecord,
    obstacles: HardscapeObstacle[]
  ): boolean {
    const spec = parent.spec;
    const isBushSideShoot =
      spec.spreadHabit === 'vertical_stem' || spec.spreadHabit === 'rosette_bush';
    const minSpacing = isBushSideShoot
      ? Math.max(0.24, spec.clumpRadius * 0.88)
      : Math.max(0.14, spec.spreadRadius * 0.68);
    const minSpacingSq = minSpacing * minSpacing;
    const margin = this.getWallMargin(spec);
    const halfW = this.tankSpec.width * 0.5 - margin;
    const halfD = this.tankSpec.depth * 0.5 - margin;

    const outwardAngle = Math.atan2(parent.leanDirZ, parent.leanDirX);
    const baseAngle = isBushSideShoot ? outwardAngle : Math.random() * Math.PI * 2;
    const attempts = 7;

    for (let a = 0; a < attempts; a++) {
      const spreadArc = isBushSideShoot ? (a === 0 ? 0 : ((a % 2 === 1 ? 1 : -1) * Math.ceil(a / 2) * 0.62)) : (a / attempts) * Math.PI * 2;
      const angle = baseAngle + spreadArc + (Math.random() - 0.5) * 0.35;
      const dist = isBushSideShoot
        ? Math.max(spec.spreadRadius, spec.clumpRadius * 0.92) * (0.9 + 0.38 * Math.random())
        : spec.spreadRadius * (0.76 + 0.36 * Math.random());
      const nx = parent.position.x + Math.cos(angle) * dist;
      const nz = parent.position.z + Math.sin(angle) * dist;

      if (Math.abs(nx) > halfW || Math.abs(nz) > halfD) continue;

      if (this.hasNeighborWithin(nx, nz, minSpacingSq)) continue;

      const ny = this.sampleSubstrateY(nx, nz);
      const mound = this.computeSpatialMoundFactor(nx, nz, spec.category);
      const childScale = isBushSideShoot
        ? clamp(parent.scale * (0.68 + 0.24 * Math.random()), 0.32, 1.35)
        : clamp(mound.scaleMul * (0.86 + Math.random() * 0.26), 0.52, 1.48);
      const clearanceR = this.computeHardscapeClearanceRadius(spec, childScale);
      const crownH = this.computeHardscapeClearanceHeight(spec, childScale);
      if (this.isBlockedByHardscape(nx, ny, nz, clearanceR, crownH, obstacles)) {
        continue;
      }

      this._tmpCandidate.set(nx, ny, nz);
      const child = this.addPlant(spec.id, this._tmpCandidate, {
        scale: childScale,
        rotationY: Math.random() * Math.PI * 2,
        maturity: isBushSideShoot ? 0.26 : 0.18,
        colorFactor: parent.colorFactor * 0.7,
        isRunnerChild: true,
      });
      return child !== null;
    }

    // All surrounding directions are occupied, walled, or blocked by rock bases
    parent.runnerSaturated = true;
    parent.saturationCooldown = 1.8 + Math.random() * 1.2;
    return false;
  }

  /* ==========================================================================
   * INTERNAL: GLUE TRACKING, SUBSTRATE SAMPLING & SPATIAL HASH GRID
   * ======================================================================== */
  private findHardscapeObject(hardscapeUid: string): THREE.Object3D | null {
    if (!this.ctx) return null;
    if (this.ctx.getHardscapeById) {
      const placed = this.ctx.getHardscapeById(hardscapeUid);
      if (placed?.mesh) return placed.mesh;
    }
    const obstacles = this.ctx.getHardscapeObstacles();
    for (let i = 0; i < obstacles.length; i++) {
      if (obstacles[i].id === hardscapeUid) {
        return obstacles[i].mesh;
      }
    }
    return null;
  }

  private registerGluedRecord(rec: InternalPlantRecord): void {
    if (!rec.glueAnchor) return;
    const pid = rec.glueAnchor.parentHardscapeId;
    let set = this.gluedByHardscape.get(pid);
    if (!set) {
      set = new Set();
      this.gluedByHardscape.set(pid, set);
    }
    set.add(rec);
    // Force initial matrix cache refresh on next syncGluedPlants check
    this.hardscapeMatrixCache.delete(pid);
  }

  private unregisterGluedRecord(rec: InternalPlantRecord): void {
    if (!rec.glueAnchor) return;
    const pid = rec.glueAnchor.parentHardscapeId;
    const set = this.gluedByHardscape.get(pid);
    if (!set) return;
    set.delete(rec);
    if (set.size === 0) {
      this.gluedByHardscape.delete(pid);
      this.hardscapeMatrixCache.delete(pid);
    }
  }

  private hasWorldMatrixChanged(hardscapeId: string, mat: THREE.Matrix4): boolean {
    const elems = mat.elements;
    let cached = this.hardscapeMatrixCache.get(hardscapeId);
    if (!cached) {
      cached = new Float32Array(16);
      cached.set(elems);
      this.hardscapeMatrixCache.set(hardscapeId, cached);
      return true;
    }
    for (let i = 0; i < 16; i++) {
      if (Math.abs(elems[i] - cached[i]) > 1e-6) {
        cached.set(elems);
        return true;
      }
    }
    return false;
  }

  private syncGluedWorldPoseFromMatrix(
    anchor: GlueAnchor,
    worldMat: THREE.Matrix4,
    outPos: THREE.Vector3,
    outNormal: THREE.Vector3
  ): boolean {
    this._tmpPos.copy(anchor.localPosition).applyMatrix4(worldMat);
    this._tmpNormal
      .copy(anchor.localNormal)
      .transformDirection(worldMat)
      .normalize();

    const moved =
      outPos.distanceToSquared(this._tmpPos) > 1e-7 ||
      outNormal.distanceToSquared(this._tmpNormal) > 1e-6;

    if (moved) {
      outPos.copy(this._tmpPos);
      outNormal.copy(this._tmpNormal);
    }
    return moved;
  }

  private syncGluedWorldPose(
    anchor: GlueAnchor,
    outPos: THREE.Vector3,
    outNormal: THREE.Vector3
  ): boolean {
    const parentObj = this.findHardscapeObject(anchor.parentHardscapeId);
    if (!parentObj) return false;

    parentObj.updateWorldMatrix(true, false);
    return this.syncGluedWorldPoseFromMatrix(anchor, parentObj.matrixWorld, outPos, outNormal);
  }

  private syncGluedPlants(): void {
    if (!this.ctx || this.gluedByHardscape.size === 0) return;

    for (const [hardscapeId, gluedSet] of this.gluedByHardscape) {
      if (gluedSet.size === 0) continue;
      const parentObj = this.findHardscapeObject(hardscapeId);
      if (!parentObj) continue;

      parentObj.updateWorldMatrix(true, false);
      if (!this.hasWorldMatrixChanged(hardscapeId, parentObj.matrixWorld)) {
        continue;
      }

      for (const rec of gluedSet) {
        if (!rec.glueAnchor) continue;
        if (
          this.syncGluedWorldPoseFromMatrix(
            rec.glueAnchor,
            parentObj.matrixWorld,
            rec.position,
            rec.worldNormal
          )
        ) {
          rec.glueClearanceOffset = this.computeEpiphyteSurfaceClearance(
            rec.glueAnchor,
            rec.position,
            rec.worldNormal,
            rec.spec,
            rec.scale
          );
          if (rec.normal) rec.normal.copy(rec.worldNormal);
          const batch = this.batches.get(rec.speciesId);
          if (batch) batch.dirty = true;
        }
      }
    }
  }

  private pollSubstrateHeightsSlice(maxChecks: number): void {
    if (!this.substrateDirty || !this.ctx || this.orderedPlants.length === 0) {
      this.substrateDirty = false;
      this.substratePollRemaining = 0;
      return;
    }
    const total = this.orderedPlants.length;
    const count = Math.min(total, this.substratePollRemaining, maxChecks);

    for (let k = 0; k < count; k++) {
      const rec = this.orderedPlants[this.substratePollCursor % total];
      this.substratePollCursor = (this.substratePollCursor + 1) % total;
      if (rec.glueAnchor) continue;

      const subY = this.sampleSlopeGroundedSubstrateY(
        rec.position.x,
        rec.position.z,
        rec.spec,
        rec.scale
      );
      if (Math.abs(subY - rec.position.y) > 1e-4) {
        rec.position.y = subY;
        this.sampleSubstrateNormal(rec.position.x, rec.position.z, rec.worldNormal);
        if (rec.normal) rec.normal.copy(rec.worldNormal);
        this.computeGrowthMultipliers(rec);
        const batch = this.batches.get(rec.speciesId);
        if (batch) batch.dirty = true;
      }
    }

    this.substratePollRemaining -= count;
    if (this.substratePollRemaining <= 0) {
      this.substratePollRemaining = 0;
      this.substrateDirty = false;
    }
  }

  private sampleSubstrateY(x: number, z: number): number {
    if (!this.ctx) return 0.35;
    const y = this.ctx.getSubstrateHeightAt(x, z);
    return Number.isFinite(y) ? y : 0.35;
  }

  /**
   * Grounds substrate-rooted plants cleanly on steep sculpted slopes (25–40° mounds) by blending
   * center terrain height toward the 5-point root-collar footprint minimum so downhill edges never hover.
   */
  private sampleSlopeGroundedSubstrateY(
    x: number,
    z: number,
    spec: PlantBotanicalSpec,
    scale = 1
  ): number {
    const centerY = this.sampleSubstrateY(x, z);
    if (!this.ctx) return centerY;
    const footR = Math.min(0.18, spec.clumpRadius * 0.42 * scale);
    if (footR < 0.03) return centerY;
    const minEdgeY = Math.min(
      centerY,
      this.sampleSubstrateY(x + footR, z),
      this.sampleSubstrateY(x - footR, z),
      this.sampleSubstrateY(x, z + footR),
      this.sampleSubstrateY(x, z - footR)
    );
    const blend = spec.category === 'foreground' ? 0.58 : spec.category === 'midground' ? 0.42 : 0.28;
    return centerY + (minEdgeY - centerY) * blend;
  }

  private sampleSubstrateNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.ctx) return out.set(0, 1, 0);
    const eps = 0.08;
    const hx1 = this.ctx.getSubstrateHeightAt(x + eps, z);
    const hx0 = this.ctx.getSubstrateHeightAt(x - eps, z);
    const hz1 = this.ctx.getSubstrateHeightAt(x, z + eps);
    const hz0 = this.ctx.getSubstrateHeightAt(x, z - eps);
    out.set(hx0 - hx1, 2 * eps, hz0 - hz1);
    if (out.lengthSq() < 1e-8) return out.set(0, 1, 0);
    return out.normalize();
  }

  /**
   * Smooth 2D multi-octave botanical mounding wave + front-to-back depth perspective lift
   * so planted zones form natural rolling hills (高低起伏层次) instead of uniform flat rows.
   */
  private computeSpatialMoundFactor(
    x: number,
    z: number,
    category: PlantBotanicalSpec['category']
  ): { scaleMul: number; maturityBase: number } {
    const w1 = Math.sin(x * 1.42 + 0.55) * Math.cos(z * 1.58 - 0.32);
    const w2 = Math.sin(x * 2.65 - z * 2.1 + 1.15);
    const hill = 0.6 * w1 + 0.4 * w2; // -1..1
    const depthBack = clamp(0.5 - z / Math.max(1.0, this.tankSpec.depth), 0, 1); // 0 front -> 1 back

    if (category === 'background') {
      return {
        scaleMul: clamp(0.84 + 0.22 * depthBack + 0.16 * hill, 0.72, 1.24),
        maturityBase: clamp(0.58 + 0.26 * depthBack + 0.14 * hill, 0.46, 1.02),
      };
    }
    if (category === 'midground') {
      return {
        scaleMul: clamp(0.9 + 0.14 * depthBack + 0.17 * hill, 0.74, 1.22),
        maturityBase: clamp(0.64 + 0.16 * depthBack + 0.14 * hill, 0.5, 0.98),
      };
    }
    return {
      scaleMul: clamp(0.92 + 0.1 * depthBack + 0.18 * hill, 0.74, 1.2),
      maturityBase: clamp(0.66 + 0.12 * depthBack + 0.15 * hill, 0.5, 0.96),
    };
  }

  private computeFoliageHorizontalReach(spec: PlantBotanicalSpec, scale = 1): number {
    if (spec.leafShape === 'lotus_pad') {
      return (spec.clumpRadius * 0.95 + spec.leafLength * 0.62) * scale;
    }
    if (spec.archetype === 'rosette_crown' || spec.archetype === 'rhizome_epiphyte') {
      return (spec.clumpRadius * 0.58 + spec.leafLength * 0.56) * scale;
    }
    return Math.max(spec.clumpRadius * 0.65, spec.leafLength * 0.48) * scale;
  }

  private computeMaxTankFitScale(spec: PlantBotanicalSpec, tank: TankSpec): number {
    const minHoriz = Math.min(tank.width, tank.depth);
    const unitReach = Math.max(0.15, this.computeFoliageHorizontalReach(spec, 1));
    const horizCap = (minHoriz * 0.34) / unitReach;
    const vertCap = (tank.height * 0.72) / Math.max(0.2, spec.maxHeight);
    return clamp(Math.min(horizCap, vertCap, 1.85), 0.24, 1.85);
  }

  private getWallMargin(spec: PlantBotanicalSpec, scale = 1): number {
    const minHalfSpan = Math.min(this.tankSpec.width, this.tankSpec.depth) * 0.5;
    const reach = this.computeFoliageHorizontalReach(spec, scale) + 0.08;
    return clamp(reach, 0.1, Math.max(0.12, minHalfSpan * 0.82));
  }

  private computeHardscapeClearanceRadius(spec: PlantBotanicalSpec, scale = 1): number {
    if (spec.category === 'foreground') {
      return Math.max(0.045, spec.clumpRadius * 0.3 * scale);
    }
    if (spec.archetype === 'rosette_crown' || spec.archetype === 'rhizome_epiphyte') {
      return Math.max(0.075, spec.clumpRadius * 0.4 * scale);
    }
    return Math.max(0.068, spec.clumpRadius * 0.38 * scale);
  }

  private computeHardscapeClearanceHeight(spec: PlantBotanicalSpec, scale = 1): number {
    if (spec.category === 'foreground') {
      return Math.max(0.08, spec.maxHeight * 0.72 * scale);
    }
    return Math.max(0.16, spec.maxHeight * 0.58 * scale);
  }

  /**
   * Snaps a glued epiphyte flush onto the exact 3D parent rock/driftwood triangle surface and smooths
   * its local surface normal across the rhizome footprint (NEVER levitating the rhizome into mid-air!).
   * Runs ONLY on placement or parent transform change — 0.000 ms/frame during viewing.
   */
  private computeEpiphyteSurfaceClearance(
    anchor: GlueAnchor,
    worldPos: THREE.Vector3,
    worldNormal: THREE.Vector3,
    spec: PlantBotanicalSpec,
    scale: number
  ): number {
    // Micro-embed -0.25mm along surface normal so flush-bottomed Sculta rhizomes & moss cushions hug bark tightly
    const flushSeat = -0.0025 * scale;
    const parentObj = this.findHardscapeObject(anchor.parentHardscapeId);
    if (!parentObj) return flushSeat;

    parentObj.updateWorldMatrix(true, true);

    const probeBack = 0.28 * scale + 0.06;
    this._tmpRayDir.copy(worldNormal).negate();
    this._tmpRaycaster.near = 0.001;
    this._tmpRaycaster.far = probeBack * 2.1;

    // 1. Center surface-snap ray: lock worldPos & localPosition squarely onto the true 3D bark/rock surface
    //    (erases any stale positive hover offset from older save files or caller pre-lifts!)
    this._tmpRayOrigin.copy(worldPos).addScaledVector(worldNormal, probeBack);
    this._tmpRaycaster.set(this._tmpRayOrigin, this._tmpRayDir);
    this._tmpHits.length = 0;
    this._tmpRaycaster.intersectObject(parentObj, true, this._tmpHits);

    if (this._tmpHits.length > 0) {
      const centerHit = this._tmpHits[0];
      worldPos.copy(centerHit.point);
      this._tmpInvMat4.copy(parentObj.matrixWorld).invert();
      anchor.localPosition.copy(worldPos).applyMatrix4(this._tmpInvMat4);
      if (centerHit.face) {
        this._tmpFaceN
          .copy(centerHit.face.normal)
          .transformDirection(centerHit.object.matrixWorld)
          .normalize();
        if (this._tmpFaceN.dot(worldNormal) > 0.2) {
          worldNormal.lerp(this._tmpFaceN, 0.55).normalize();
        }
      }
    }

    // 2. Build orthonormal tangent basis (T1, T2) perpendicular to worldNormal
    if (Math.abs(worldNormal.y) < 0.9) {
      this._tmpTangentA.set(0, 1, 0).cross(worldNormal).normalize();
    } else {
      this._tmpTangentA.set(1, 0, 0).cross(worldNormal).normalize();
    }
    this._tmpTangentB.crossVectors(worldNormal, this._tmpTangentA).normalize();

    // 3. Smooth surface normal across tight footprint (sampleR <= 0.08u) so rhizome conforms to curved logs/stones
    const sampleR = Math.min(0.08, spec.clumpRadius * 0.18) * scale;
    this._tmpRayDir.copy(worldNormal).negate();
    this._tmpAccumN.copy(worldNormal).multiplyScalar(2.4);

    const offsets: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (let i = 0; i < offsets.length; i++) {
      const [oa, ob] = offsets[i];
      this._tmpRayOrigin
        .copy(worldPos)
        .addScaledVector(this._tmpTangentA, oa * sampleR)
        .addScaledVector(this._tmpTangentB, ob * sampleR)
        .addScaledVector(worldNormal, probeBack);

      this._tmpRaycaster.set(this._tmpRayOrigin, this._tmpRayDir);
      this._tmpHits.length = 0;
      this._tmpRaycaster.intersectObject(parentObj, true, this._tmpHits);

      const hit = this._tmpHits[0];
      if (hit && hit.face) {
        const deltaH = Math.abs(probeBack - hit.distance);
        if (deltaH < 0.12 * scale) {
          this._tmpFaceN
            .copy(hit.face.normal)
            .transformDirection(hit.object.matrixWorld)
            .normalize();
          if (this._tmpFaceN.dot(worldNormal) > 0.25) {
            this._tmpAccumN.add(this._tmpFaceN);
          }
        }
      }
    }

    if (this._tmpAccumN.lengthSq() > 1e-4) {
      worldNormal.copy(this._tmpAccumN).normalize();
    }

    return flushSeat;
  }

  /**
   * Accurate 3D hardscape clearance check consulting optional fast hardscape occupancy grids
   * (hasPlantClearance) + vertical top/bottom 3D mesh silhouette raycasts.
   */
  private isBlockedByHardscape(
    x: number,
    y: number,
    z: number,
    clearanceR: number,
    plantCrownH: number,
    obstacles: HardscapeObstacle[]
  ): boolean {
    const ctxAny = this.ctx as unknown as {
      hasPlantClearance?: (pos: THREE.Vector3, radius?: number, height?: number) => boolean;
      hardscape?: {
        hasPlantClearance?: (pos: THREE.Vector3, radius?: number, height?: number) => boolean;
      };
    } | null;
    const fastClearance = ctxAny?.hasPlantClearance ?? ctxAny?.hardscape?.hasPlantClearance;
    if (typeof fastClearance === 'function') {
      this._tmpCandidate.set(x, y, z);
      if (!fastClearance.call(ctxAny?.hardscape ?? ctxAny, this._tmpCandidate, clearanceR, plantCrownH)) {
        return true;
      }
    }

    const padR = Math.max(0.03, clearanceR * 0.8);
    const plantTopY = y + plantCrownH;
    const sampleOffsets: Array<[number, number]> = [
      [0, 0],
      [padR, 0],
      [-padR, 0],
      [0, padR],
      [0, -padR],
    ];

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const box = obs.boundingBox;
      if (!box || box.isEmpty()) continue;

      if (y > box.max.y + 0.04 || plantTopY + 0.04 < box.min.y) continue;
      if (
        x < box.min.x - clearanceR ||
        x > box.max.x + clearanceR ||
        z < box.min.z - clearanceR ||
        z > box.max.z + clearanceR
      ) {
        continue;
      }

      if (obs.mesh) {
        obs.mesh.updateWorldMatrix(true, true);
        let hasGeometryHit = false;
        let meshHasTriangles = false;
        obs.mesh.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            meshHasTriangles = true;
          }
        });

        if (meshHasTriangles) {
          const raySpan = Math.max(1.0, box.max.y - Math.min(box.min.y, y) + 1.0);
          this._tmpRaycaster.near = 0.001;
          this._tmpRaycaster.far = raySpan;

          for (let s = 0; s < sampleOffsets.length; s++) {
            const sx = x + sampleOffsets[s][0];
            const sz = z + sampleOffsets[s][1];
            if (
              sx < box.min.x - 0.015 ||
              sx > box.max.x + 0.015 ||
              sz < box.min.z - 0.015 ||
              sz > box.max.z + 0.015
            ) {
              continue;
            }

            // Cast downward from above rock/wood AABB to test exact 2D silhouette coverage at (sx, sz)
            this._tmpRayOrigin.set(sx, box.max.y + 0.45, sz);
            this._tmpRayDir.set(0, -1, 0);
            this._tmpRaycaster.set(this._tmpRayOrigin, this._tmpRayDir);
            this._tmpHits.length = 0;
            this._tmpRaycaster.intersectObject(obs.mesh, true, this._tmpHits);

            if (this._tmpHits.length === 0) continue;
            const topHitY = this._tmpHits[0].point.y;
            if (topHitY < y - 0.015) continue;

            // Cast upward from below floor/AABB to find lowest exterior underside at (sx, sz)
            const upStartY = Math.min(box.min.y, y) - 0.45;
            this._tmpRayOrigin.set(sx, upStartY, sz);
            this._tmpRayDir.set(0, 1, 0);
            this._tmpRaycaster.set(this._tmpRayOrigin, this._tmpRayDir);
            this._tmpHits.length = 0;
            this._tmpRaycaster.intersectObject(obs.mesh, true, this._tmpHits);

            const bottomHitY =
              this._tmpHits.length > 0 ? this._tmpHits[0].point.y : box.min.y;

            // Ground-seated boulder/log OR low arch/roof overlapping plant's vertical foliage height
            if (bottomHitY <= y + 0.14 || bottomHitY <= plantTopY + 0.05) {
              hasGeometryHit = true;
              break;
            }
          }

          if (hasGeometryHit) return true;
          continue;
        }
      }

      // Fallback when obstacle has no triangle mesh (e.g. headless unit mock)
      const dx = x - obs.position.x;
      const dz = z - obs.position.z;
      const effR = Math.max(0.08, obs.radius * 0.78 + clearanceR);
      if (dx * dx + dz * dz < effR * effR) {
        return true;
      }
    }
    return false;
  }

  /**
   * Slides a substrate-rooted plant that landed inside a rock/log footprint outward along a tight
   * golden-angle spiral to the nearest clear aqua-soil pocket right beside the stone base.
   */
  private resolveNearestClearSubstrateSpot(
    pos: THREE.Vector3,
    clearanceR: number,
    crownH: number,
    halfW: number,
    halfD: number,
    obstacles: HardscapeObstacle[]
  ): boolean {
    const startX = pos.x;
    const startZ = pos.z;
    const goldenAngle = 2.39996323;

    for (let step = 1; step <= 36; step++) {
      const dist = 0.06 + step * 0.032;
      const angle = step * goldenAngle;
      const cx = clamp(startX + Math.cos(angle) * dist, -halfW, halfW);
      const cz = clamp(startZ + Math.sin(angle) * dist, -halfD, halfD);
      const cy = this.sampleSubstrateY(cx, cz);
      if (!this.isBlockedByHardscape(cx, cy, cz, clearanceR, crownH, obstacles)) {
        pos.set(cx, cy, cz);
        return true;
      }
    }
    return false;
  }

  private gridKey(cx: number, cz: number): number {
    return ((cx + 4096) << 14) | ((cz + 4096) & 0x3fff);
  }

  private insertIntoSpatialGrid(rec: InternalPlantRecord): void {
    const cx = Math.floor(rec.position.x / this.gridCellSize);
    const cz = Math.floor(rec.position.z / this.gridCellSize);
    const key = this.gridKey(cx, cz);
    let cell = this.spatialGrid.get(key);
    if (!cell) {
      cell = [];
      this.spatialGrid.set(key, cell);
    }
    cell.push(rec);
  }

  private removeFromSpatialGrid(rec: InternalPlantRecord): void {
    const cx = Math.floor(rec.position.x / this.gridCellSize);
    const cz = Math.floor(rec.position.z / this.gridCellSize);
    const key = this.gridKey(cx, cz);
    const cell = this.spatialGrid.get(key);
    if (!cell) return;
    const idx = cell.indexOf(rec);
    if (idx !== -1) cell.splice(idx, 1);
  }

  private rebuildSpatialGrid(): void {
    this.spatialGrid.clear();
    for (let i = 0; i < this.orderedPlants.length; i++) {
      const rec = this.orderedPlants[i];
      if (!rec.glueAnchor) {
        this.insertIntoSpatialGrid(rec);
      }
    }
  }

  private hasNeighborWithin(x: number, z: number, minDistSq: number): boolean {
    const cx = Math.floor(x / this.gridCellSize);
    const cz = Math.floor(z / this.gridCellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const cell = this.spatialGrid.get(this.gridKey(cx + dx, cz + dz));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const other = cell[i];
          const ox = other.position.x - x;
          const oz = other.position.z - z;
          if (ox * ox + oz * oz < minDistSq) {
            return true;
          }
        }
      }
    }
    return false;
  }
}
