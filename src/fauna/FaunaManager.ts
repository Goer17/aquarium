import * as THREE from 'three';
import type {
  AquariumContext,
  FaunaSpeciesDef,
  IFaunaModule,
  SpawnedFauna,
  TankSpec,
} from '../types/aquarium';
import {
  EcologicalAISimulator,
  getFishBottomClearance,
  getFishVerticalHalfExtent,
  getHorizontalWallClearance,
  sampleSubstrateNormal,
  type FaunaAgent,
  type GlassWallId,
} from './EcologicalAI';
import {
  FAUNA_CATALOG,
  FAUNA_SUBCATEGORIES,
  getFaunaSpeciesDef,
  type ExtendedFaunaSpeciesDef,
  type FaunaSubcategory,
} from './FaunaCatalog';
import {
  disposeSpeciesRenderAssets,
  getSpeciesRenderAsset,
  onScultaFaunaReady,
  preloadScultaFaunaArchetypes,
  whenScultaFaunaReady,
  type SpeciesRenderAsset,
} from './FaunaModels';
import { disposeSpeciesTextures } from './FaunaTextures';

interface SpeciesInstancedBatch {
  speciesId: string;
  asset: SpeciesRenderAsset;
  mesh: THREE.InstancedMesh;
  animArray: Float32Array;
  animAttr: THREE.InstancedBufferAttribute;
  capacity: number;
  activeAgents: FaunaAgent[];
}

const INITIAL_BATCH_CAPACITY = 64;

const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _zeroMat4 = new THREE.Matrix4().makeScale(0, 0, 0);

let nextFaunaUidCounter = 1;

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export class FaunaManager implements IFaunaModule {
  public readonly group: THREE.Group;
  private readonly ctx: AquariumContext;
  private readonly ai: EcologicalAISimulator;

  private readonly agents: FaunaAgent[] = [];
  private readonly agentByUid = new Map<string, FaunaAgent>();
  private readonly batches = new Map<string, SpeciesInstancedBatch>();
  private readonly batchList: SpeciesInstancedBatch[] = [];
  private hadActiveInstances = false;
  private unsubscribeScultaReady: (() => void) | null = null;

  constructor(ctx: AquariumContext) {
    this.ctx = ctx;
    this.ai = new EcologicalAISimulator();
    this.group = new THREE.Group();
    this.group.name = 'FaunaGroup';

    if (ctx?.scene && !ctx.scene.children.includes(this.group)) {
      ctx.scene.add(this.group);
    }

    this.unsubscribeScultaReady = onScultaFaunaReady(() => {
      this.refreshBatchGeometries();
    });
    void preloadScultaFaunaArchetypes();
  }

  public whenReady(): Promise<void> {
    return whenScultaFaunaReady().then(() => {
      this.refreshBatchGeometries();
    });
  }

  private refreshBatchGeometries(): void {
    for (let b = 0; b < this.batchList.length; b++) {
      const batch = this.batchList[b];
      const nextGeom = batch.asset.geometry.clone();
      nextGeom.setAttribute('aInstanceAnim', batch.animAttr);
      const prevGeom = batch.mesh.geometry;
      batch.mesh.geometry = nextGeom;
      if (prevGeom && prevGeom !== batch.asset.geometry) {
        prevGeom.dispose();
      }
    }
  }

  public getCatalog(): FaunaSpeciesDef[] {
    return FAUNA_CATALOG;
  }

  public getExtendedCatalog(): ExtendedFaunaSpeciesDef[] {
    return FAUNA_CATALOG;
  }

  public getSubcategories(): FaunaSubcategory[] {
    return FAUNA_SUBCATEGORIES;
  }

  public isDormantDueToDryTank(): boolean {
    const water = this.ctx.getWaterState();
    return this.agents.length > 0 && water.waterSurfaceY <= 0.14;
  }

  public getActiveCount(): number {
    let count = 0;
    for (const a of this.agents) {
      if (a.activeInWater) count++;
    }
    return count;
  }

  public getSpeciesCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const a of this.agents) {
      counts[a.speciesId] = (counts[a.speciesId] ?? 0) + 1;
    }
    return counts;
  }

  /**
   * Spawns `count` individuals of `speciesId` (default 1), clustering schoolmates
   * naturally and initializing species-authentic ecological states.
   */
  public spawnFauna(
    speciesId: string,
    count = 1,
    position?: THREE.Vector3
  ): SpawnedFauna[] {
    const def = getFaunaSpeciesDef(speciesId);
    if (!def || count <= 0) return [];

    const spawnCount = Math.max(1, Math.min(80, Math.floor(count)));
    this.ensureBatchCapacity(def.id, this.countSpecies(def.id) + spawnCount);

    const tank = this.ctx.getTankDimensions();
    const water = this.ctx.getWaterState();
    const effectiveWaterY = water.waterSurfaceY > 0.16 ? water.waterSurfaceY : tank.height * 0.86;
    const obstacles = this.ctx.getHardscapeObstacles();

    const L = def.bodyLength;
    const wallClear = getHorizontalWallClearance(def, 1.1);
    const halfW = Math.max(0.05, tank.width * 0.5 - wallClear);
    const halfD = Math.max(0.05, tank.depth * 0.5 - wallClear);
    const [minRatio, maxRatio] = def.preferredDepthRange ?? [0.35, 0.72];

    // Pick a cohesive anchor point for this spawn batch
    const anchorX = position
      ? THREE.MathUtils.clamp(position.x, -halfW, halfW)
      : randRange(-halfW * 0.75, halfW * 0.75);
    const anchorZ = position
      ? THREE.MathUtils.clamp(position.z, -halfD, halfD)
      : randRange(-halfD * 0.75, halfD * 0.75);

    const sharedHeadingAngle = randRange(0, Math.PI * 2);
    const spawned: SpawnedFauna[] = [];

    for (let i = 0; i < spawnCount; i++) {
      const uid = `fauna_${def.id}_${nextFaunaUidCounter++}`;
      const spread = spawnCount > 1 ? Math.max(0.14, L * 1.1) : 0.04;
      let px = THREE.MathUtils.clamp(anchorX + randRange(-spread, spread), -halfW, halfW);
      let pz = THREE.MathUtils.clamp(anchorZ + randRange(-spread, spread), -halfD, halfD);
      const subH = this.ctx.getSubstrateHeightAt(px, pz);
      const fishTopExt =
        def.category === 'fish' && def.behaviorRole !== 'bottom_shoaler'
          ? getFishVerticalHalfExtent(def, 1.1)
          : 0.1;
      const fishBotExt =
        def.category === 'fish' && def.behaviorRole !== 'bottom_shoaler'
          ? getFishBottomClearance(def, 1.1)
          : 0.06;
      const maxSpawnY = Math.max(0.1, effectiveWaterY - fishTopExt);
      const minSpawnY = Math.min(maxSpawnY, subH + fishBotExt);
      let py = position
        ? THREE.MathUtils.clamp(position.y, minSpawnY, maxSpawnY)
        : minSpawnY + Math.max(0, maxSpawnY - minSpawnY) * randRange(minRatio, maxRatio);

      const headingAngle = sharedHeadingAngle + randRange(-0.35, 0.35);
      const forward = new THREE.Vector3(Math.sin(headingAngle), 0, Math.cos(headingAngle)).normalize();
      const up = new THREE.Vector3(0, 1, 0);
      const targetNormal = new THREE.Vector3(0, 1, 0);
      let initialState = 'school';
      let glassWall: GlassWallId = 'front';

      // Species-authentic initial placement!
      if (def.behaviorRole === 'snail') {
        if (def.id !== 'orange_rabbit_snail' && !position && Math.random() < 0.68) {
          // Place directly on front, left, or right inner glass wall!
          const walls: GlassWallId[] = ['front', 'left', 'right', 'back'];
          glassWall = walls[Math.floor(Math.random() * walls.length)];
          const eps = Math.max(0.024, L * 0.12);
          const innerW = tank.width * 0.5 - eps;
          const innerD = tank.depth * 0.5 - eps;
          const tangentW = Math.max(0.05, tank.width * 0.5 - wallClear);
          const tangentD = Math.max(0.05, tank.depth * 0.5 - wallClear);
          if (glassWall === 'front') {
            px = randRange(-tangentW, tangentW);
            pz = innerD;
            up.set(0, 0, -1);
          } else if (glassWall === 'back') {
            px = randRange(-tangentW, tangentW);
            pz = -innerD;
            up.set(0, 0, 1);
          } else if (glassWall === 'left') {
            px = -innerW;
            pz = randRange(-tangentD, tangentD);
            up.set(1, 0, 0);
          } else {
            px = innerW;
            pz = randRange(-tangentD, tangentD);
            up.set(-1, 0, 0);
          }
          const wallSub = this.ctx.getSubstrateHeightAt(
            THREE.MathUtils.clamp(px, -halfW, halfW),
            THREE.MathUtils.clamp(pz, -halfD, halfD)
          );
          const minWallSpawnY = wallSub + L * 1.1 * 0.84 + 0.11;
          const maxWallSpawnY = Math.max(minWallSpawnY + 0.04, effectiveWaterY - (L * 1.1 * 0.8 + 0.09));
          py = randRange(Math.min(maxWallSpawnY, minWallSpawnY), maxWallSpawnY);
          forward.set(randRange(-0.5, 0.5), randRange(-0.5, 0.8), randRange(-0.5, 0.5));
          forward.addScaledVector(up, -forward.dot(up)).normalize();
          targetNormal.copy(up);
          initialState = 'crawl_glass';
        } else {
          py = subH + 0.002;
          sampleSubstrateNormal(this.ctx, px, pz, up);
          forward.addScaledVector(up, -forward.dot(up)).normalize();
          initialState = 'crawl_substrate';
        }
      } else if (def.behaviorRole === 'crab') {
        // Place on substrate, preferring rock crevices / driftwood edges if available
        if (!position && obstacles.length > 0) {
          const obs = obstacles[Math.floor(Math.random() * obstacles.length)];
          const ang = randRange(0, Math.PI * 2);
          const r = Math.max(0.15, obs.radius * 0.85);
          px = THREE.MathUtils.clamp(obs.position.x + Math.cos(ang) * r, -halfW, halfW);
          pz = THREE.MathUtils.clamp(obs.position.z + Math.sin(ang) * r, -halfD, halfD);
        }
        py = this.ctx.getSubstrateHeightAt(px, pz) + 0.002;
        sampleSubstrateNormal(this.ctx, px, pz, up);
        forward.addScaledVector(up, -forward.dot(up)).normalize();
        initialState = 'forage_edge';
      } else if (def.behaviorRole === 'shrimp') {
        if (!position && obstacles.length > 0 && Math.random() < 0.5) {
          const obs = obstacles[Math.floor(Math.random() * obstacles.length)];
          if (obs.perchPoints && obs.perchPoints.length > 0) {
            const pt = obs.perchPoints[Math.floor(Math.random() * obs.perchPoints.length)];
            if (pt.y < effectiveWaterY - 0.08) {
              px = THREE.MathUtils.clamp(pt.x, -halfW, halfW);
              py = pt.y;
              pz = THREE.MathUtils.clamp(pt.z, -halfD, halfD);
              targetNormal.subVectors(pt, obs.position);
              targetNormal.y = Math.max(0.4, targetNormal.y);
              targetNormal.normalize();
              up.copy(targetNormal);
              forward.addScaledVector(up, -forward.dot(up)).normalize();
              initialState = 'perch_hardscape';
            }
          }
        }
        if (initialState !== 'perch_hardscape') {
          py = this.ctx.getSubstrateHeightAt(px, pz) + 0.003;
          sampleSubstrateNormal(this.ctx, px, pz, up);
          forward.addScaledVector(up, -forward.dot(up)).normalize();
          initialState = 'graze_substrate';
        }
      } else if (def.behaviorRole === 'bottom_shoaler') {
        py = this.ctx.getSubstrateHeightAt(px, pz) + 0.008;
        sampleSubstrateNormal(this.ctx, px, pz, up);
        forward.addScaledVector(up, -forward.dot(up)).normalize();
        initialState = 'forage_substrate';
      } else if (def.behaviorRole === 'sucker_grazer') {
        py = this.ctx.getSubstrateHeightAt(px, pz) + 0.02;
        initialState = 'dart_transfer';
      } else if (def.behaviorRole === 'frog') {
        py = this.ctx.getSubstrateHeightAt(px, pz) + 0.004;
        initialState = 'rest_bottom';
      }

      const initSpeed =
        def.category === 'fish' && def.behaviorRole !== 'bottom_shoaler'
          ? def.cruiseSpeed * 0.85
          : 0;
      const velocity = forward.clone().multiplyScalar(initSpeed);
      const posVec = new THREE.Vector3(px, py, pz);

      const initTarget = posVec.clone().addScaledVector(forward, 0.65);
      initTarget.x = THREE.MathUtils.clamp(initTarget.x, -halfW, halfW);
      initTarget.z = THREE.MathUtils.clamp(initTarget.z, -halfD, halfD);
      initTarget.y = THREE.MathUtils.clamp(initTarget.y, minSpawnY, maxSpawnY);

      const agent: FaunaAgent = {
        uid,
        speciesId: def.id,
        def,
        category: def.category,
        position: posVec,
        velocity,
        forward,
        up,
        scale: randRange(0.91, 1.1),
        seed: Math.random() * 100,
        state: initialState,
        stateTimer: randRange(0.8, 3.6),
        cooldownTimer: 0,
        targetPos: initTarget,
        targetNormal,
        chaseTargetUid: null,
        glassWall,
        bankAngle: 0,
        animPhase: Math.random() * Math.PI * 2,
        animAmp: L * 0.05,
        animSpecial: 0,
        activeInWater: water.waterSurfaceY > 0.14,
      };

      this.agents.push(agent);
      this.agentByUid.set(uid, agent);

      spawned.push({
        uid,
        speciesId: def.id,
        category: def.category,
        position: agent.position,
        velocity: agent.velocity,
        state: agent.activeInWater ? agent.state : 'dormant_dry',
      });
    }

    this.syncInstancedBatches();
    return spawned;
  }

  public removeFauna(uid: string): boolean {
    const idx = this.agents.findIndex((a) => a.uid === uid);
    if (idx === -1) return false;
    this.agents.splice(idx, 1);
    this.agentByUid.delete(uid);
    this.syncInstancedBatches();
    return true;
  }

  public removeBySpecies(speciesId: string): void {
    const def = getFaunaSpeciesDef(speciesId);
    const targetId = def ? def.id : speciesId;
    for (let i = this.agents.length - 1; i >= 0; i--) {
      if (this.agents[i].speciesId === targetId) {
        this.agentByUid.delete(this.agents[i].uid);
        this.agents.splice(i, 1);
      }
    }
    this.syncInstancedBatches();
  }

  public getSpawnedFauna(): SpawnedFauna[] {
    return this.agents.map((a) => ({
      uid: a.uid,
      speciesId: a.speciesId,
      category: a.category,
      position: a.position,
      velocity: a.velocity,
      state: a.activeInWater ? a.state : 'dormant_dry',
    }));
  }

  /**
   * Triggers ecological startle response for creatures within `radius` of `worldPoint`:
   * - Shrimp execute authentic rapid backward/upward tail-flick dart (`快速弹射`)!
   * - Crabs/Crayfish raise chelae and scuttle into rock crevices!
   * - Fish dart away briskly!
   */
  public triggerStartleNear(worldPoint: THREE.Vector3, radius = 1.15): void {
    const rSq = radius * radius;
    const waterY = this.ctx.getWaterState().waterSurfaceY;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.activeInWater) continue;
      if (a.position.distanceToSquared(worldPoint) <= rSq) {
        this.ai.triggerAgentStartle(a, worldPoint, waterY);
      }
    }
  }

  public clearAllFauna(): void {
    this.agents.length = 0;
    this.agentByUid.clear();
    this.hadActiveInstances = false;
    for (const batch of this.batches.values()) {
      batch.mesh.count = 0;
      batch.mesh.visible = false;
    }
  }

  public onTankChange(spec: TankSpec): void {
    const halfW = spec.width * 0.5;
    const halfD = spec.depth * 0.5;
    const eps = 0.004;
    const waterY = Math.min(spec.height * 0.88, Math.max(0.2, this.ctx.getWaterState().waterSurfaceY));

    for (const a of this.agents) {
      const margin = getHorizontalWallClearance(a.def, a.scale);
      const safeW = Math.max(0.04, halfW - margin);
      const safeD = Math.max(0.04, halfD - margin);
      const glassEps = Math.max(0.025, a.def.bodyLength * 0.14);
      if (a.state === 'turn_corner') {
        a.state = a.def.id === 'orange_rabbit_snail' ? 'crawl_substrate' : 'crawl_glass';
      }
      if (a.state === 'crawl_glass' || a.state === 'perch_glass') {
        if (a.glassWall === 'front') {
          a.position.z = halfD - glassEps;
          a.position.x = THREE.MathUtils.clamp(a.position.x, -safeW, safeW);
        } else if (a.glassWall === 'back') {
          a.position.z = -halfD + glassEps;
          a.position.x = THREE.MathUtils.clamp(a.position.x, -safeW, safeW);
        } else if (a.glassWall === 'left') {
          a.position.x = -halfW + glassEps;
          a.position.z = THREE.MathUtils.clamp(a.position.z, -safeD, safeD);
        } else {
          a.position.x = halfW - glassEps;
          a.position.z = THREE.MathUtils.clamp(a.position.z, -safeD, safeD);
        }
        a.position.y = THREE.MathUtils.clamp(a.position.y, 0.14, Math.max(0.18, waterY - margin));
      } else {
        a.position.x = THREE.MathUtils.clamp(a.position.x, -safeW, safeW);
        a.position.z = THREE.MathUtils.clamp(a.position.z, -safeD, safeD);
        const subH = this.ctx.getSubstrateHeightAt(a.position.x, a.position.z);
        if (a.category !== 'fish' || a.def.behaviorRole === 'bottom_shoaler') {
          a.position.y = subH + 0.005;
        } else {
          const topExt = getFishVerticalHalfExtent(a.def, a.scale);
          const botExt = getFishBottomClearance(a.def, a.scale);
          const maxTankY = Math.max(0.1, waterY - topExt);
          const minTankY = Math.min(maxTankY, subH + botExt);
          a.position.y = THREE.MathUtils.clamp(a.position.y, minTankY, maxTankY);
        }
      }

      const tgtExt =
        a.category === 'fish' && a.def.behaviorRole !== 'bottom_shoaler'
          ? getFishVerticalHalfExtent(a.def, a.scale)
          : margin;
      a.targetPos.x = THREE.MathUtils.clamp(a.targetPos.x, -safeW, safeW);
      a.targetPos.z = THREE.MathUtils.clamp(a.targetPos.z, -safeD, safeD);
      a.targetPos.y = THREE.MathUtils.clamp(a.targetPos.y, 0.05, Math.max(0.1, waterY - tgtExt));
    }

    this.syncInstancedBatches();
  }

  public update(dt: number, elapsed: number): void {
    if (this.agents.length === 0 || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.05);
    this.ai.update(this.agents, this.ctx, safeDt, elapsed);
    this.syncInstancedBatches();
  }

  public dispose(): void {
    if (this.unsubscribeScultaReady) {
      this.unsubscribeScultaReady();
      this.unsubscribeScultaReady = null;
    }
    this.clearAllFauna();
    for (const batch of this.batches.values()) {
      this.group.remove(batch.mesh);
      batch.mesh.dispose();
    }
    this.batches.clear();
    this.batchList.length = 0;
    if (this.group.parent) {
      this.group.parent.remove(this.group);
    }
    disposeSpeciesRenderAssets();
    disposeSpeciesTextures();
  }

  /* ==========================================================================
   * INTERNAL INSTANCEDMESH POOL & GPU BUFFER UPLOAD
   * ======================================================================== */

  private countSpecies(speciesId: string): number {
    let n = 0;
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i].speciesId === speciesId) n++;
    }
    return n;
  }

  private ensureBatchCapacity(speciesId: string, requiredCount: number): SpeciesInstancedBatch {
    const existing = this.batches.get(speciesId);
    if (existing && existing.capacity >= requiredCount) {
      return existing;
    }

    const asset = existing ? existing.asset : getSpeciesRenderAsset(speciesId);
    let newCapacity = existing ? existing.capacity : INITIAL_BATCH_CAPACITY;
    while (newCapacity < requiredCount) {
      newCapacity *= 2;
    }

    if (existing) {
      this.group.remove(existing.mesh);
      existing.mesh.dispose();
    }

    // Clone geometry wrapper sharing underlying position/uv/aAnimMeta buffers so each
    // species InstancedMesh owns its own dynamic `aInstanceAnim` InstancedBufferAttribute!
    const instGeom = asset.geometry.clone();
    const animArray = new Float32Array(newCapacity * 4);
    const animAttr = new THREE.InstancedBufferAttribute(animArray, 4);
    animAttr.setUsage(THREE.DynamicDrawUsage);
    instGeom.setAttribute('aInstanceAnim', animAttr);

    const def = getFaunaSpeciesDef(speciesId);
    const bodyLen = def?.bodyLength ?? 0.35;
    const mesh = new THREE.InstancedMesh(instGeom, asset.material, newCapacity);
    mesh.name = `FaunaBatch_${speciesId}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.customDepthMaterial = asset.depthMaterial;
    // Cast soft shadows ONLY from larger centerpiece fish (>= 4.8 cm: Discus, Angelfish, Bettas, Gouramis, Pleco, etc.)
    // eliminating shadow-pass triangles from all small invertebrates & tiny nano fish!
    mesh.castShadow = def?.category === 'fish' && bodyLen >= 0.48;
    mesh.receiveShadow = bodyLen >= 0.7;
    // Render RGBA-translucent fins & shrimp after terrain/plants/caustics (0..4) and before water/glass (8..48)
    mesh.renderOrder = asset.material.transparent ? 6 : 0;
    // Prevent premature culling when origin leaves frustum on large 100/160cm tanks!
    mesh.frustumCulled = false;
    for (let k = 0; k < newCapacity; k++) {
      mesh.setMatrixAt(k, _zeroMat4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = 0;
    mesh.visible = false;

    this.group.add(mesh);

    const batch: SpeciesInstancedBatch = {
      speciesId,
      asset,
      mesh,
      animArray,
      animAttr,
      capacity: newCapacity,
      activeAgents: [],
    };
    if (existing) {
      const idxInList = this.batchList.indexOf(existing);
      if (idxInList >= 0) {
        this.batchList[idxInList] = batch;
      } else {
        this.batchList.push(batch);
      }
    } else {
      this.batchList.push(batch);
    }
    this.batches.set(speciesId, batch);
    return batch;
  }

  private syncInstancedBatches(): void {
    let anyActive = false;
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i].activeInWater) {
        anyActive = true;
        break;
      }
    }

    // Fast idle skip when tank is dry / all creatures are dormant: zero matrix math & zero GPU buffer uploads!
    if (!anyActive) {
      if (this.hadActiveInstances) {
        for (let b = 0; b < this.batchList.length; b++) {
          const batch = this.batchList[b];
          batch.mesh.count = 0;
          batch.mesh.visible = false;
        }
        this.hadActiveInstances = false;
      }
      return;
    }
    this.hadActiveInstances = true;

    // Reset counts & reusable per-batch staging lists (zero per-frame heap allocations!)
    for (let b = 0; b < this.batchList.length; b++) {
      const batch = this.batchList[b];
      batch.mesh.count = 0;
      batch.activeAgents.length = 0;
    }

    let lastSpeciesId = '';
    let lastBatch: SpeciesInstancedBatch | undefined;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (!a.activeInWater) continue;

      let batch = a.speciesId === lastSpeciesId ? lastBatch : this.batches.get(a.speciesId);
      if (!batch || batch.activeAgents.length >= batch.capacity) {
        const staged = batch ? batch.activeAgents.slice() : null;
        batch = this.ensureBatchCapacity(a.speciesId, (batch ? batch.capacity : 16) * 2);
        if (staged) {
          for (let sIdx = 0; sIdx < staged.length; sIdx++) {
            batch.activeAgents.push(staged[sIdx]);
          }
        }
      }
      lastSpeciesId = a.speciesId;
      lastBatch = batch;
      batch.activeAgents.push(a);
    }

    const camPos = this.ctx?.camera?.position;

    for (let b = 0; b < this.batchList.length; b++) {
      const batch = this.batchList[b];
      const list = batch.activeAgents;
      const count = list.length;
      batch.mesh.visible = count > 0;
      if (count === 0) {
        batch.mesh.count = 0;
        continue;
      }

      // Sort transparent fish/shrimp instances farthest-to-nearest relative to camera AND order transparent
      // species batches inside renderOrder [5.10..7.00] (strictly after caustics=4 and before waterWalls=8)
      // so near translucent fins/pleopods blend over schoolmates behind them with ZERO X-ray cutout holes!
      if (batch.asset.material.transparent && camPos) {
        const cx = camPos.x;
        const cy = camPos.y;
        const cz = camPos.z;
        let sumDistSq = 0;
        for (let k = 0; k < count; k++) {
          const ag = list[k];
          const dx = ag.position.x - cx;
          const dy = ag.position.y - cy;
          const dz = ag.position.z - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          ag.camDistSq = d2;
          sumDistSq += d2;
        }
        if (count > 1) {
          list.sort((a, c) => (c.camDistSq ?? 0) - (a.camDistSq ?? 0));
        }
        batch.mesh.renderOrder = 7.0 - Math.min(1.9, (sumDistSq / count) * 0.0025);
      }

      for (let idx = 0; idx < count; idx++) {
        const a = list[idx];

        // Build right-handed orthonormal basis [xAxis, yAxis, zAxis] with det = +s^3!
        _zAxis.copy(a.forward);
        if (_zAxis.lengthSq() < 1e-6) _zAxis.set(0, 0, 1);
        else _zAxis.normalize();

        _xAxis.crossVectors(a.up, _zAxis);
        if (_xAxis.lengthSq() < 1e-6) {
          _yAxis.set(Math.abs(_zAxis.y) < 0.9 ? 0 : 1, Math.abs(_zAxis.y) < 0.9 ? 1 : 0, 0);
          _xAxis.crossVectors(_yAxis, _zAxis);
        }
        _xAxis.normalize();
        _yAxis.crossVectors(_zAxis, _xAxis).normalize();

        const s = a.scale;
        _xAxis.multiplyScalar(s);
        _yAxis.multiplyScalar(s);
        _zAxis.multiplyScalar(s);

        _mat4.makeBasis(_xAxis, _yAxis, _zAxis);
        _mat4.setPosition(a.position);
        batch.mesh.setMatrixAt(idx, _mat4);

        const base4 = idx * 4;
        batch.animArray[base4] = a.animPhase;
        batch.animArray[base4 + 1] = a.animAmp;
        batch.animArray[base4 + 2] = a.animSpecial;
        batch.animArray[base4 + 3] = a.def.bodyLength;
      }

      batch.mesh.count = count;
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.animAttr.needsUpdate = true;
    }
  }
}
