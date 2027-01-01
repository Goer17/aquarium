import * as THREE from 'three';
import type {
  AquariumContext,
  FaunaCategory,
  HardscapeObstacle,
  TankSpec,
  WaterState,
} from '../types/aquarium';
import type { ExtendedFaunaSpeciesDef } from './FaunaCatalog';

export type GlassWallId = 'front' | 'back' | 'left' | 'right';

export interface FaunaAgent {
  uid: string;
  speciesId: string;
  def: ExtendedFaunaSpeciesDef;
  category: FaunaCategory;

  position: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Orthonormal local basis: forward (+Z), up (+Y dorsal / surface normal) */
  forward: THREE.Vector3;
  up: THREE.Vector3;

  scale: number;
  seed: number;

  /** Ecological FSM state name */
  state: string;
  stateTimer: number;
  cooldownTimer: number;

  /** Target waypoint or shelter/perch anchor */
  targetPos: THREE.Vector3;
  targetNormal: THREE.Vector3;
  chaseTargetUid: string | null;
  glassWall: GlassWallId;

  /** Banking & GPU vertex shader animation channels */
  bankAngle: number;
  animPhase: number;
  animAmp: number;
  animSpecial: number;

  /** Smooth 90° interior quarter-circle fillet state for zero-teleport snail corner & wall/floor transitions */
  cornerPivot?: THREE.Vector3;
  cornerNormalA?: THREE.Vector3;
  cornerNormalB?: THREE.Vector3;
  cornerLatAxis?: THREE.Vector3;
  cornerLatVel?: number;
  cornerAngle?: number;
  cornerRadius?: number;
  cornerNextState?: 'crawl_glass' | 'crawl_substrate';
  cornerNextWall?: GlassWallId;

  /** True when water level is high enough for this creature to be active */
  activeInWater: boolean;
  /** Cached squared camera distance for zero-allocation back-to-front transparent batch sorting */
  camDistSq?: number;
}

const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();
const _sepForce = new THREE.Vector3();
const _alignForce = new THREE.Vector3();
const _cohCenter = new THREE.Vector3();
const _steer = new THREE.Vector3();
const _desiredFwd = new THREE.Vector3();
const _desiredUp = new THREE.Vector3();
const _rightAxis = new THREE.Vector3();
const _prevAgentPos = new THREE.Vector3();
const _stepDelta = new THREE.Vector3();

const WALL_NORMALS: Record<GlassWallId, THREE.Vector3> = {
  front: new THREE.Vector3(0, 0, -1),
  back: new THREE.Vector3(0, 0, 1),
  left: new THREE.Vector3(1, 0, 0),
  right: new THREE.Vector3(-1, 0, 0),
};

const ALL_WALLS: GlassWallId[] = ['front', 'right', 'left', 'back'];

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/**
 * Computes generous water-surface top clearance (including tall dorsal streamers on Koi Angelfish,
 * Turquoise Discus, Rosy Tetra, Halfmoon Betta, Veil fins, upward pitch headroom, and Gerstner wave troughs)
 * so 100% of every dorsal fin stays submerged below `waterSurfaceY`.
 */
export function getFishVerticalHalfExtent(
  def: ExtendedFaunaSpeciesDef,
  scale = 1.1
): number {
  const L = def.bodyLength * scale;
  const mp = def.modelParams;
  const depthRatio = mp.depthRatio ?? 0.3;
  const finScale = mp.finScale ?? 1.0;
  const pitchMargin = Math.abs(Math.sin(THREE.MathUtils.degToRad(mp.pitchOffsetDeg ?? 0))) * 0.45;
  if (
    depthRatio > 0.36 ||
    finScale > 1.15 ||
    def.archetype === 'tall_cichlid_fish' ||
    def.archetype === 'veil_fantail_fish'
  ) {
    const tallFactor =
      def.id === 'koi_angelfish'
        ? Math.max(1.48, depthRatio * 1.15 * Math.sqrt(finScale) + 0.28)
        : Math.max(0.58 + (def.archetype === 'veil_fantail_fish' ? finScale * 0.14 : 0), depthRatio * 0.95 * Math.sqrt(finScale) + 0.26);
    return L * (tallFactor + pitchMargin) + 0.15;
  }
  const swordPitchMargin = (mp.swordTail ?? 0) * 0.48;
  const ratio = Math.max(0.45, depthRatio * 0.85 * Math.sqrt(finScale) + 0.18 + swordPitchMargin + pitchMargin);
  return Math.max(0.14, L * ratio + 0.09);
}

/**
 * Computes ventral substrate clearance so tall fish have ample mid-water column range
 * without clipping pelvic/anal fins into the substrate.
 */
export function getFishBottomClearance(
  def: ExtendedFaunaSpeciesDef,
  scale = 1.1
): number {
  const L = def.bodyLength * scale;
  const mp = def.modelParams;
  const depthRatio = mp.depthRatio ?? 0.3;
  const finScale = mp.finScale ?? 1.0;
  const pitchMargin = Math.abs(Math.sin(THREE.MathUtils.degToRad(mp.pitchOffsetDeg ?? 0))) * 0.38;
  const factor =
    def.id === 'koi_angelfish'
      ? 1.06
      : mp.caudalShape === 'halfmoon' || mp.analShape === 'betta_curtain'
        ? Math.max(0.64, depthRatio * 1.65 + 0.14 + pitchMargin)
        : Math.max(0.32, depthRatio * 0.56 * Math.sqrt(Math.min(1.4, finScale)) + 0.08 + pitchMargin);
  return Math.max(0.09, L * factor + 0.04);
}

/**
 * Computes horizontal inner-glass XZ wall clearance (`>= bodyLength * 0.65 + 0.10`)
 * so no nose, barbel, antenna, spider leg, claw, or caudal/sword fin ever penetrates `±W/2` or `±D/2`.
 */
export function getHorizontalWallClearance(
  def: ExtendedFaunaSpeciesDef,
  scale = 1.1
): number {
  const swordBonus = (def.modelParams.swordTail ?? 0) * 0.96;
  const veilBonus = def.archetype === 'veil_fantail_fish' ? 0.18 : 0;
  const antennaBonus = def.modelParams.antennaScale ? Math.max(0, (def.modelParams.antennaScale - 0.85) * 0.48) : 0;
  const spiderCrabBonus =
    def.modelParams.bodyProfile === 'micro_spider_crab' || def.archetype === 'dwarf_crayfish' ? 0.16 : 0;
  const snailBonus = def.behaviorRole === 'snail' ? 0.24 : 0;
  return def.bodyLength * scale * (0.74 + swordBonus + veilBonus + antennaBonus + spiderCrabBonus + snailBonus) + 0.11;
}

/**
 * Estimates 3D terrain surface normal from central heightfield finite differences.
 */
export function sampleSubstrateNormal(
  ctx: AquariumContext,
  x: number,
  z: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const eps = 0.08;
  const hL = ctx.getSubstrateHeightAt(x - eps, z);
  const hR = ctx.getSubstrateHeightAt(x + eps, z);
  const hD = ctx.getSubstrateHeightAt(x, z - eps);
  const hU = ctx.getSubstrateHeightAt(x, z + eps);
  out.set(hL - hR, 2 * eps, hD - hU).normalize();
  return out;
}

/**
 * Picks a roaming waypoint for a fish, optionally sampling `getLightFieldAt`
 * and hardscape `overhangPoints` to bias toward shaded zones (for Cardinal Tetras etc.).
 */
function pickFishWaypoint(
  agent: FaunaAgent,
  ctx: AquariumContext,
  tank: TankSpec,
  waterY: number,
  obstacles: HardscapeObstacle[]
): void {
  const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
  const marginX = Math.max(wallClear + 0.04, Math.min(tank.width * 0.22, agent.def.bodyLength * 0.95));
  const marginZ = Math.max(wallClear + 0.04, Math.min(tank.depth * 0.22, agent.def.bodyLength * 0.95));
  const halfW = Math.max(0.05, tank.width * 0.5 - marginX);
  const halfD = Math.max(0.05, tank.depth * 0.5 - marginZ);
  const [minDepthRatio, maxDepthRatio] = agent.def.preferredDepthRange ?? [0.3, 0.75];

  const candidates = agent.def.prefersShade ? 5 : 3;
  const topExtent = getFishVerticalHalfExtent(agent.def, agent.scale);
  const botExtent = getFishBottomClearance(agent.def, agent.scale);
  let bestScore = -Infinity;
  let bestX = 0;
  let bestY = Math.max(0.1, waterY - topExtent);
  let bestZ = 0;

  // Occasionally consider overhang points directly for shade-loving species
  if (agent.def.prefersShade && obstacles.length > 0 && Math.random() < 0.45) {
    const obs = obstacles[Math.floor(Math.random() * obstacles.length)];
    const pts = obs.overhangPoints && obs.overhangPoints.length > 0 ? obs.overhangPoints : undefined;
    if (pts) {
      const p = pts[Math.floor(Math.random() * pts.length)];
      const subH = ctx.getSubstrateHeightAt(p.x, p.z);
      const maxAllowedY = Math.max(0.1, waterY - topExtent);
      const minAllowedY = Math.min(maxAllowedY, subH + botExtent);
      const y = THREE.MathUtils.clamp(p.y, minAllowedY, maxAllowedY);
      if (maxAllowedY > subH + botExtent * 0.8) {
        agent.targetPos.set(
          THREE.MathUtils.clamp(p.x, -halfW, halfW),
          y,
          THREE.MathUtils.clamp(p.z, -halfD, halfD)
        );
        return;
      }
    }
  }

  for (let i = 0; i < candidates; i++) {
    const cx = randRange(-halfW, halfW);
    const cz = randRange(-halfD, halfD);
    const subH = ctx.getSubstrateHeightAt(cx, cz);
    const maxAllowedY = Math.max(0.1, waterY - topExtent);
    const minAllowedY = Math.min(maxAllowedY, subH + botExtent);
    const usableCol = Math.max(0, maxAllowedY - minAllowedY);
    const ratio = randRange(minDepthRatio, maxDepthRatio);
    const cy = minAllowedY + usableCol * ratio;

    _tmpV1.set(cx, cy, cz);

    // Penalize points inside obstacle bounding boxes or ultra-shallow mounds for tall fish
    let insidePenalty = waterY - subH < topExtent + botExtent ? 3.5 : 0;
    for (const obs of obstacles) {
      if (obs.boundingBox.containsPoint(_tmpV1)) {
        insidePenalty += 10;
      }
    }

    let score = -insidePenalty + randRange(-0.12, 0.12);
    if (agent.def.prefersShade) {
      const lux = ctx.getLightFieldAt(_tmpV1);
      // Lower light value => higher score for shade-loving Cardinal Tetras!
      score += (1.2 - THREE.MathUtils.clamp(lux, 0, 1.5)) * 1.4;
    }

    if (score > bestScore) {
      bestScore = score;
      bestX = cx;
      bestY = cy;
      bestZ = cz;
    }
  }

  agent.targetPos.set(bestX, bestY, bestZ);
}

/**
 * Finds a rock/driftwood perch point for shrimp, otocinclus, or snails.
 */
function findHardscapePerch(
  obstacles: HardscapeObstacle[],
  tank: TankSpec,
  waterY: number,
  wallClearance: number,
  outPos: THREE.Vector3,
  outNormal: THREE.Vector3
): boolean {
  if (obstacles.length === 0) return false;
  const halfW = Math.max(0.05, tank.width * 0.5 - wallClearance);
  const halfD = Math.max(0.05, tank.depth * 0.5 - wallClearance);

  for (let attempt = 0; attempt < 4; attempt++) {
    const obs = obstacles[Math.floor(Math.random() * obstacles.length)];
    if (obs.perchPoints && obs.perchPoints.length > 0) {
      const pt = obs.perchPoints[Math.floor(Math.random() * obs.perchPoints.length)];
      if (pt.y < waterY - 0.14 && Math.abs(pt.x) <= halfW && Math.abs(pt.z) <= halfD) {
        outPos.copy(pt);
        outNormal.subVectors(pt, obs.position);
        outNormal.y = Math.max(0.35, outNormal.y);
        if (outNormal.lengthSq() < 1e-6) outNormal.set(0, 1, 0);
        else outNormal.normalize();
        return true;
      }
    }

    // Fallback: sample top/upper flank of obstacle bounding box
    const box = obs.boundingBox;
    if (!box.isEmpty()) {
      const topY = Math.min(box.max.y, waterY - 0.14);
      if (topY > box.min.y + 0.06) {
        outPos.set(
          THREE.MathUtils.lerp(box.min.x, box.max.x, randRange(0.28, 0.72)),
          THREE.MathUtils.lerp(box.min.y + (topY - box.min.y) * 0.55, topY, randRange(0.4, 0.95)),
          THREE.MathUtils.lerp(box.min.z, box.max.z, randRange(0.28, 0.72))
        );
        outPos.x = THREE.MathUtils.clamp(outPos.x, -halfW, halfW);
        outPos.z = THREE.MathUtils.clamp(outPos.z, -halfD, halfD);
        outNormal.set(randRange(-0.2, 0.2), 1, randRange(-0.2, 0.2)).normalize();
        return true;
      }
    }
  }
  return false;
}

/**
 * Finds a sheltered rock crevice or driftwood overhang spot on the substrate for Chili Crabs / Crayfish.
 */
function findBenthicCreviceShelter(
  ctx: AquariumContext,
  obstacles: HardscapeObstacle[],
  tank: TankSpec,
  wallClearance: number,
  nearPos: THREE.Vector3,
  outPos: THREE.Vector3
): boolean {
  if (obstacles.length === 0) return false;
  const halfW = Math.max(0.05, tank.width * 0.5 - wallClearance);
  const halfD = Math.max(0.05, tank.depth * 0.5 - wallClearance);

  let bestDistSq = Infinity;
  let found = false;

  for (const obs of obstacles) {
    const candidates: THREE.Vector3[] = [];
    if (obs.crevicePoints && obs.crevicePoints.length > 0) {
      candidates.push(...obs.crevicePoints);
    }
    if (obs.overhangPoints && obs.overhangPoints.length > 0) {
      candidates.push(...obs.overhangPoints);
    }
    if (candidates.length === 0 && !obs.boundingBox.isEmpty()) {
      // Synthesize a sheltered crevice nook right beside the base of the rock/driftwood!
      const angle = Math.atan2(nearPos.z - obs.position.z, nearPos.x - obs.position.x) + randRange(-0.7, 0.7);
      const r = Math.max(0.14, obs.radius * 0.82);
      const cx = THREE.MathUtils.clamp(obs.position.x + Math.cos(angle) * r, -halfW, halfW);
      const cz = THREE.MathUtils.clamp(obs.position.z + Math.sin(angle) * r, -halfD, halfD);
      candidates.push(new THREE.Vector3(cx, ctx.getSubstrateHeightAt(cx, cz), cz));
    }

    for (const c of candidates) {
      const cx = THREE.MathUtils.clamp(c.x, -halfW, halfW);
      const cz = THREE.MathUtils.clamp(c.z, -halfD, halfD);
      const dSq = (cx - nearPos.x) ** 2 + (cz - nearPos.z) ** 2;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        outPos.set(cx, ctx.getSubstrateHeightAt(cx, cz), cz);
        found = true;
      }
    }
  }
  return found;
}

export class EcologicalAISimulator {
  /**
   * Advances all spawned fauna by `dt` seconds with Boids schooling + species FSMs.
   */
  update(
    agents: FaunaAgent[],
    ctx: AquariumContext,
    dt: number,
    _elapsed: number
  ): void {
    if (!Number.isFinite(dt) || dt <= 0 || agents.length === 0) return;
    const clampedDt = Math.min(dt, 0.05);

    const tank = ctx.getTankDimensions();
    const water: WaterState = ctx.getWaterState();
    const waterY = water.waterSurfaceY;
    const obstacles = ctx.getHardscapeObstacles();

    // Dry Mode Grace: when tank has insufficient water, gently park creatures dormant
    const minWaterThreshold = 0.14;
    if (waterY <= minWaterThreshold) {
      for (const a of agents) {
        a.activeInWater = false;
      }
      return;
    }

    // Group active fish by speciesId for fast O(k) conspecific Boids schooling
    const speciesBuckets = new Map<string, FaunaAgent[]>();
    const fastSwimmers: FaunaAgent[] = [];

    const newlyActivated = new Set<string>();

    for (const a of agents) {
      const subH = ctx.getSubstrateHeightAt(a.position.x, a.position.z);
      const topExt =
        a.category === 'fish' && a.def.behaviorRole !== 'bottom_shoaler'
          ? getFishVerticalHalfExtent(a.def, a.scale)
          : 0.08;
      const botExt =
        a.category === 'fish' && a.def.behaviorRole !== 'bottom_shoaler'
          ? getFishBottomClearance(a.def, a.scale)
          : 0.02;
      const neededDepth = a.category === 'fish' ? Math.max(0.16, topExt * 0.75) : 0.08;
      const wasActive = a.activeInWater;
      a.activeInWater = waterY > subH + neededDepth;
      if (!a.activeInWater) continue;

      if (!wasActive) {
        newlyActivated.add(a.uid);
        // Clamp cleanly into newly filled water column before becoming visible
        const maxInitY = Math.max(0.08, waterY - topExt);
        const minInitY = Math.min(maxInitY, subH + (a.category === 'fish' ? botExt : 0.005));
        a.position.y = THREE.MathUtils.clamp(a.position.y, minInitY, maxInitY);
      }

      if (a.category === 'fish') {
        let bucket = speciesBuckets.get(a.speciesId);
        if (!bucket) {
          bucket = [];
          speciesBuckets.set(a.speciesId, bucket);
        }
        bucket.push(a);

        if (a.velocity.lengthSq() > 0.42) {
          fastSwimmers.push(a);
        }
      }
    }

    // Update every active agent according to its ecological behavior role
    for (const agent of agents) {
      if (!agent.activeInWater) continue;

      const enforceStepCap = !newlyActivated.has(agent.uid);
      if (enforceStepCap) {
        _prevAgentPos.copy(agent.position);
      }

      agent.stateTimer -= clampedDt;
      if (agent.cooldownTimer > 0) agent.cooldownTimer -= clampedDt;

      switch (agent.def.behaviorRole) {
        case 'schooling_fish':
        case 'shade_school_fish':
        case 'chase_school_fish':
        case 'display_cruiser':
          this.updateMidwaterFish(
            agent,
            speciesBuckets.get(agent.speciesId) ?? [],
            ctx,
            tank,
            water,
            obstacles,
            clampedDt
          );
          break;

        case 'bottom_shoaler':
          this.updateBottomShoalerFish(
            agent,
            speciesBuckets.get(agent.speciesId) ?? [],
            ctx,
            tank,
            waterY,
            obstacles,
            clampedDt
          );
          break;

        case 'sucker_grazer':
          this.updateSuckerGrazerFish(agent, ctx, tank, waterY, obstacles, clampedDt);
          break;

        case 'shrimp':
          this.updateShrimp(agent, fastSwimmers, ctx, tank, waterY, obstacles, clampedDt);
          break;

        case 'crab':
          this.updateCrabOrCrayfish(agent, fastSwimmers, ctx, tank, waterY, obstacles, clampedDt);
          break;

        case 'snail':
          this.updateSnail(agent, ctx, tank, waterY, obstacles, clampedDt);
          break;

        case 'frog':
          this.updateAquaticFrog(agent, ctx, tank, waterY, obstacles, clampedDt);
          break;
      }

      // Universal zero-teleport per-frame displacement velocity cap across all 69 species!
      if (enforceStepCap) {
        const baseCruise = agent.def.cruiseSpeed;
        let maxAllowedSpeed = baseCruise * 1.65;
        if (agent.state === 'startle_dart') {
          maxAllowedSpeed = 2.05;
        } else if (agent.state === 'chase' || agent.state === 'surface_dart') {
          maxAllowedSpeed = baseCruise * 2.15;
        } else if (agent.state === 'sidestep_retreat') {
          maxAllowedSpeed = baseCruise * 1.85;
        } else if (agent.state === 'frog_kick_ascend') {
          maxAllowedSpeed = 0.28 + baseCruise * 1.25;
        } else if (agent.state === 'glide_descend' || agent.state === 'settle_glide') {
          maxAllowedSpeed = Math.max(0.45, baseCruise * 1.35);
        } else if (agent.def.behaviorRole === 'snail') {
          maxAllowedSpeed = baseCruise * 1.2;
        }

        const maxStep = maxAllowedSpeed * clampedDt;
        _stepDelta.subVectors(agent.position, _prevAgentPos);
        const stepSq = _stepDelta.lengthSq();
        if (stepSq > maxStep * maxStep && stepSq > 1e-12) {
          agent.position.copy(_prevAgentPos).addScaledVector(_stepDelta, maxStep / Math.sqrt(stepSq));
        }
      }
    }
  }

  /* ==========================================================================
   * MID-WATER FISH: Boids + Tiger Barb Chase + Cardinal Shade + Zebra Darts
   * ======================================================================== */
  private updateMidwaterFish(
    agent: FaunaAgent,
    schoolmates: FaunaAgent[],
    ctx: AquariumContext,
    tank: TankSpec,
    water: WaterState,
    obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const L = agent.def.bodyLength;
    const role = agent.def.behaviorRole;
    const waterY = water.waterSurfaceY;

    // 1) Species FSM transitions
    if (agent.stateTimer <= 0) {
      if (role === 'chase_school_fish' && schoolmates.length >= 2 && Math.random() < 0.28) {
        // Tiger Barb playful conspecific chase!
        const others = schoolmates.filter((m) => m.uid !== agent.uid);
        const target = others[Math.floor(Math.random() * others.length)];
        agent.state = 'chase';
        agent.chaseTargetUid = target.uid;
        agent.stateTimer = randRange(1.6, 2.8);
      } else if (
        agent.def.subcategory === '斑马/虎皮' &&
        role === 'schooling_fish' &&
        Math.random() < 0.25
      ) {
        // Zebra Danio playful surface dart!
        agent.state = 'surface_dart';
        pickFishWaypoint(agent, ctx, tank, waterY, obstacles);
        const dartCeiling = Math.max(0.1, waterY - getFishVerticalHalfExtent(agent.def, agent.scale));
        agent.targetPos.y = Math.min(dartCeiling, Math.max(agent.targetPos.y, dartCeiling - 0.12));
        agent.stateTimer = randRange(1.3, 2.4);
      } else if (role === 'display_cruiser' && Math.random() < 0.35) {
        agent.state = 'display_hover';
        agent.stateTimer = randRange(2.0, 3.8);
      } else {
        agent.state = 'school';
        agent.chaseTargetUid = null;
        pickFishWaypoint(agent, ctx, tank, waterY, obstacles);
        agent.stateTimer = randRange(2.8, 5.5);
      }
    }

    // Refresh waypoint if reached
    if (agent.state !== 'chase' && agent.position.distanceToSquared(agent.targetPos) < (L * 1.4) ** 2) {
      pickFishWaypoint(agent, ctx, tank, waterY, obstacles);
    }

    // 2) Compute Boids Separation + Alignment + Cohesion
    _sepForce.set(0, 0, 0);
    _alignForce.set(0, 0, 0);
    _cohCenter.set(0, 0, 0);
    let neighborCount = 0;

    const sepRadius = Math.max(0.24, L * 1.15);
    const neighborRadius = Math.max(1.35, L * 4.5);
    const neighborRadSq = neighborRadius * neighborRadius;

    let chasePartner: FaunaAgent | null = null;

    for (let i = 0; i < schoolmates.length; i++) {
      const other = schoolmates[i];
      if (other.uid === agent.uid || !other.activeInWater) continue;
      if (agent.state === 'chase' && other.uid === agent.chaseTargetUid) {
        chasePartner = other;
      }

      _tmpV1.subVectors(agent.position, other.position);
      const dSq = _tmpV1.lengthSq();
      if (dSq < 1e-6 || dSq > neighborRadSq) continue;

      const d = Math.sqrt(dSq);
      if (d < sepRadius) {
        _sepForce.addScaledVector(_tmpV1, (sepRadius - d) / (d * sepRadius));
      }
      _alignForce.add(other.velocity);
      _cohCenter.add(other.position);
      neighborCount++;
    }

    _steer.set(0, 0, 0);
    const schoolWeight = agent.def.schoolingWeight ?? 1.0;

    if (neighborCount > 0) {
      _alignForce.divideScalar(neighborCount);
      if (_alignForce.lengthSq() > 1e-5) {
        _alignForce.normalize().multiplyScalar(agent.def.cruiseSpeed);
        _alignForce.sub(agent.velocity);
      }

      _cohCenter.divideScalar(neighborCount).sub(agent.position);
      if (_cohCenter.lengthSq() > 1e-5) {
        _cohCenter.normalize().multiplyScalar(agent.def.cruiseSpeed);
        _cohCenter.sub(agent.velocity);
      }

      const cohFactor = agent.state === 'chase' ? 0.25 : 0.85 * schoolWeight;
      const alignFactor = agent.state === 'chase' ? 0.3 : 1.05 * schoolWeight;
      _steer.addScaledVector(_sepForce, 2.8);
      _steer.addScaledVector(_alignForce, alignFactor);
      _steer.addScaledVector(_cohCenter, cohFactor);
    }

    // 3) Waypoint / Chase goal attraction
    let targetSpeed = agent.def.cruiseSpeed;
    if (agent.state === 'chase' && chasePartner) {
      targetSpeed = agent.def.cruiseSpeed * 1.48;
      _tmpV1.subVectors(chasePartner.position, agent.position);
      if (_tmpV1.lengthSq() > 1e-4) {
        _tmpV1.normalize().multiplyScalar(targetSpeed).sub(agent.velocity);
        _steer.addScaledVector(_tmpV1, 2.6);
      }
    } else if (agent.state === 'surface_dart') {
      targetSpeed = agent.def.cruiseSpeed * 1.35;
      _tmpV1.subVectors(agent.targetPos, agent.position);
      if (_tmpV1.lengthSq() > 1e-4) {
        _tmpV1.normalize().multiplyScalar(targetSpeed).sub(agent.velocity);
        _steer.addScaledVector(_tmpV1, 1.8);
      }
    } else if (agent.state === 'display_hover') {
      targetSpeed = agent.def.cruiseSpeed * 0.42;
      _tmpV1.subVectors(agent.targetPos, agent.position);
      if (_tmpV1.lengthSq() > 1e-4) {
        _tmpV1.normalize().multiplyScalar(targetSpeed).sub(agent.velocity);
        _steer.addScaledVector(_tmpV1, 0.75);
      }
    } else {
      _tmpV1.subVectors(agent.targetPos, agent.position);
      if (_tmpV1.lengthSq() > 1e-4) {
        _tmpV1.normalize().multiplyScalar(targetSpeed).sub(agent.velocity);
        _steer.addScaledVector(_tmpV1, 1.15);
      }
    }

    // Subtle ambient current drift
    const flow = water.flowStrength ?? 1.0;
    _steer.x += Math.sin(agent.animPhase * 0.15 + agent.seed) * 0.08 * flow;

    // 4) Soft Boundary & Substrate & Water Surface Steering
    const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
    const wallMargin = Math.max(wallClear + 0.16, L * 1.2);
    const halfW = tank.width * 0.5;
    const halfD = tank.depth * 0.5;
    const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
    const topExtent = getFishVerticalHalfExtent(agent.def, agent.scale);
    const botExtent = getFishBottomClearance(agent.def, agent.scale);
    const maxY = Math.max(0.1, waterY - topExtent);
    const minY = Math.min(maxY, subH + botExtent);

    if (agent.position.x > halfW - wallMargin) {
      _steer.x -= ((agent.position.x - (halfW - wallMargin)) / wallMargin) * 4.8;
    } else if (agent.position.x < -halfW + wallMargin) {
      _steer.x += ((-halfW + wallMargin - agent.position.x) / wallMargin) * 4.8;
    }
    if (agent.position.z > halfD - wallMargin) {
      _steer.z -= ((agent.position.z - (halfD - wallMargin)) / wallMargin) * 4.8;
    } else if (agent.position.z < -halfD + wallMargin) {
      _steer.z += ((-halfD + wallMargin - agent.position.z) / wallMargin) * 4.8;
    }
    if (agent.position.y < minY + 0.18) {
      _steer.y += ((minY + 0.18 - agent.position.y) / 0.18) * 4.5;
    } else if (agent.position.y > maxY - 0.18) {
      _steer.y -= ((agent.position.y - (maxY - 0.18)) / 0.18) * 4.5;
    }

    // 5) Smooth Hardscape Obstacle Avoidance
    const avoidMargin = Math.max(0.16, L * 0.65);
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const box = obs.boundingBox;
      if (box.isEmpty()) continue;
      if (
        agent.position.x > box.min.x - avoidMargin &&
        agent.position.x < box.max.x + avoidMargin &&
        agent.position.y > box.min.y - avoidMargin &&
        agent.position.y < box.max.y + avoidMargin &&
        agent.position.z > box.min.z - avoidMargin &&
        agent.position.z < box.max.z + avoidMargin
      ) {
        _tmpV2.subVectors(agent.position, obs.position);
        _tmpV2.y += 0.15;
        if (_tmpV2.lengthSq() < 1e-5) _tmpV2.set(0, 1, 0);
        _tmpV2.normalize();
        _steer.addScaledVector(_tmpV2, 5.2);
      }
    }

    // 6) Integrate Velocity & Position with Speed Limits
    agent.velocity.addScaledVector(_steer, dt);
    // Damp vertical pitching so fish glide horizontally rather than bobbing steeply
    agent.velocity.y *= Math.exp(-1.8 * dt);

    const speed = agent.velocity.length();
    const minSpeed = targetSpeed * 0.35;
    const maxSpeed = Math.min(agent.def.cruiseSpeed * 2.05, targetSpeed * 1.38);
    if (speed > maxSpeed) {
      agent.velocity.multiplyScalar(maxSpeed / speed);
    } else if (speed < minSpeed && speed > 1e-4) {
      agent.velocity.multiplyScalar(minSpeed / speed);
    } else if (speed <= 1e-4) {
      agent.velocity.copy(agent.forward).multiplyScalar(minSpeed);
    }

    agent.position.addScaledVector(agent.velocity, dt);

    // Tangential stone-core slide so fast chasing/schooling fish glide around solid boulders (zero rock penetration, zero teleport!)
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.category !== 'rock') continue;
      const box = obs.boundingBox;
      if (box.isEmpty()) continue;
      const cx = (box.min.x + box.max.x) * 0.5;
      const cy = (box.min.y + box.max.y) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;
      const rx = Math.max(0.08, (box.max.x - box.min.x) * 0.36 + L * 0.2);
      const ry = Math.max(0.08, (box.max.y - box.min.y) * 0.38 + L * 0.16);
      const rz = Math.max(0.08, (box.max.z - box.min.z) * 0.36 + L * 0.2);
      const nx = (agent.position.x - cx) / rx;
      const ny = (agent.position.y - cy) / ry;
      const nz = (agent.position.z - cz) / rz;
      const uSq = nx * nx + ny * ny + nz * nz;
      if (uSq < 1.0) {
        const u = Math.sqrt(Math.max(1e-6, uSq));
        _tmpV2.set(nx / (u * rx), ny / (u * ry), nz / (u * rz));
        if (_tmpV2.lengthSq() < 1e-8) _tmpV2.set(0, 1, 0);
        else _tmpV2.normalize();
        const pushDist = Math.min(maxSpeed * dt, (1.0 - u) * Math.min(rx, ry, rz));
        agent.position.addScaledVector(_tmpV2, pushDist);
        const vn = agent.velocity.dot(_tmpV2);
        if (vn < 0) {
          agent.velocity.addScaledVector(_tmpV2, -vn * 1.12);
        }
      }
    }

    // Hard physical safety containment inside tank glass & water column
    const hardX = Math.max(0.04, halfW - wallClear);
    const hardZ = Math.max(0.04, halfD - wallClear);
    if (agent.position.x > hardX) {
      agent.position.x = hardX;
      agent.velocity.x = -Math.abs(agent.velocity.x) * 0.5;
    } else if (agent.position.x < -hardX) {
      agent.position.x = -hardX;
      agent.velocity.x = Math.abs(agent.velocity.x) * 0.5;
    }
    if (agent.position.z > hardZ) {
      agent.position.z = hardZ;
      agent.velocity.z = -Math.abs(agent.velocity.z) * 0.5;
    } else if (agent.position.z < -hardZ) {
      agent.position.z = -hardZ;
      agent.velocity.z = Math.abs(agent.velocity.z) * 0.5;
    }
    const postSubH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
    // Water surface ceiling takes strict priority so tall dorsal fins NEVER poke above waterY!
    const hardMaxY = Math.max(0.08, waterY - topExtent);
    const hardMinY = Math.min(hardMaxY, postSubH + botExtent * 0.92);
    if (agent.position.y > hardMaxY) {
      agent.position.y = hardMaxY;
      if (agent.velocity.y > 0) agent.velocity.y = 0;
    } else if (agent.position.y < hardMinY) {
      agent.position.y = hardMinY;
      if (agent.velocity.y < 0) agent.velocity.y = 0;
    }

    // 7) Smooth Heading Interpolation, Banking Roll into Turns & GPU S-Wave Phase!
    const curSpeed = agent.velocity.length();
    _desiredFwd.copy(agent.velocity).divideScalar(Math.max(1e-4, curSpeed));
    // Clamp visual pitch angle to natural fish posture (keep tall cichlids regal and level, allow Penguin Tetra oblique tilt!)
    const pitchBias = THREE.MathUtils.degToRad(agent.def.modelParams.pitchOffsetDeg ?? 0);
    const biasSin = Math.sin(pitchBias);
    const maxPitchUp = agent.def.archetype === 'tall_cichlid_fish' ? 0.16 : Math.max(0.34, biasSin + 0.12);
    const maxPitchDown = agent.def.archetype === 'tall_cichlid_fish' ? -0.16 : -0.32;
    _desiredFwd.y = THREE.MathUtils.clamp(_desiredFwd.y + biasSin * 0.92, maxPitchDown, maxPitchUp);
    _desiredFwd.normalize();

    // Measure horizontal turn rate before updating forward
    const turnCrossY = agent.forward.z * _desiredFwd.x - agent.forward.x * _desiredFwd.z;
    const turnSmooth = 1 - Math.exp(-7.5 * dt);
    agent.forward.lerp(_desiredFwd, turnSmooth).normalize();

    // Target banking roll angle into the inside of the turn
    const targetBank = THREE.MathUtils.clamp(turnCrossY * 2.8, -0.46, 0.46);
    agent.bankAngle = THREE.MathUtils.lerp(agent.bankAngle, targetBank, 1 - Math.exp(-6.5 * dt));

    // Construct banked dorsal Up vector around agent.forward
    _desiredUp.set(0, 1, 0);
    _rightAxis.crossVectors(_desiredUp, agent.forward);
    if (_rightAxis.lengthSq() < 1e-5) _rightAxis.set(1, 0, 0);
    else _rightAxis.normalize();
    _desiredUp.crossVectors(agent.forward, _rightAxis).normalize();
    // Roll _desiredUp toward _rightAxis by bankAngle
    _desiredUp.multiplyScalar(Math.cos(agent.bankAngle)).addScaledVector(_rightAxis, Math.sin(agent.bankAngle)).normalize();
    agent.up.copy(_desiredUp);

    // GPU Vertex Shader S-Wave Phase (frequency accelerates smoothly with swimming speed!)
    const speedRatio = curSpeed / Math.max(0.2, agent.def.cruiseSpeed);
    const omega = 5.8 + speedRatio * 10.5;
    agent.animPhase += dt * omega;
    agent.animAmp = L * (0.042 + Math.min(1.6, speedRatio) * 0.055);
    agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, THREE.MathUtils.clamp(turnCrossY * 3.2, -0.7, 0.7), turnSmooth);
  }

  /* ==========================================================================
   * BOTTOM SHOALERS: Corydoras & Kuhli Loach (Substrate-Skimming Shoals)
   * ======================================================================== */
  private updateBottomShoalerFish(
    agent: FaunaAgent,
    schoolmates: FaunaAgent[],
    ctx: AquariumContext,
    tank: TankSpec,
    waterY: number,
    obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const L = agent.def.bodyLength;
    const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
    const halfW = Math.max(0.05, tank.width * 0.5 - wallClear);
    const halfD = Math.max(0.05, tank.depth * 0.5 - wallClear);

    if (agent.stateTimer <= 0 || agent.position.distanceToSquared(agent.targetPos) < (L * 0.9) ** 2) {
      if (
        agent.def.id === 'kuhli_loach' &&
        findBenthicCreviceShelter(ctx, obstacles, tank, wallClear, agent.position, _tmpV1) &&
        Math.random() < 0.55
      ) {
        agent.targetPos.copy(_tmpV1);
        agent.state = 'weave_crevice';
      } else {
        const tx = randRange(-halfW, halfW);
        const tz = randRange(-halfD, halfD);
        agent.targetPos.set(tx, ctx.getSubstrateHeightAt(tx, tz), tz);
        agent.state = 'forage_substrate';
      }
      agent.stateTimer = randRange(2.4, 5.2);
    }

    // Gentle conspecific bottom shoaling cohesion & separation
    _steer.set(0, 0, 0);
    for (const other of schoolmates) {
      if (other.uid === agent.uid || !other.activeInWater) continue;
      const dx = agent.position.x - other.position.x;
      const dz = agent.position.z - other.position.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > 1e-5 && dSq < (L * 1.1) ** 2) {
        const inv = 1 / Math.sqrt(dSq);
        _steer.x += dx * inv * 1.8;
        _steer.z += dz * inv * 1.8;
      } else if (dSq < (L * 4.2) ** 2) {
        _steer.x += (other.position.x - agent.position.x) * 0.45;
        _steer.z += (other.position.z - agent.position.z) * 0.45;
      }
    }

    _tmpV1.set(agent.targetPos.x - agent.position.x, 0, agent.targetPos.z - agent.position.z);
    if (_tmpV1.lengthSq() > 1e-4) {
      _tmpV1.normalize().multiplyScalar(agent.def.cruiseSpeed * 0.78);
      _steer.x += (_tmpV1.x - agent.velocity.x) * 2.4;
      _steer.z += (_tmpV1.z - agent.velocity.z) * 2.4;
    }

    agent.velocity.x += _steer.x * dt;
    agent.velocity.z += _steer.z * dt;
    const hSpeed = Math.hypot(agent.velocity.x, agent.velocity.z);
    const maxS = agent.def.cruiseSpeed;
    if (hSpeed > maxS) {
      agent.velocity.x *= maxS / hSpeed;
      agent.velocity.z *= maxS / hSpeed;
    }

    agent.position.x = THREE.MathUtils.clamp(agent.position.x + agent.velocity.x * dt, -halfW, halfW);
    agent.position.z = THREE.MathUtils.clamp(agent.position.z + agent.velocity.z * dt, -halfD, halfD);
    const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
    const desiredY = Math.min(waterY - 0.08, subH + 0.006);
    const maxVertStep = Math.max(0.35, maxS * 1.4) * dt;
    agent.position.y += THREE.MathUtils.clamp(desiredY - agent.position.y, -maxVertStep, maxVertStep);

    sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
    agent.up.lerp(_desiredUp, 1 - Math.exp(-8 * dt)).normalize();

    if (hSpeed > 0.03) {
      _desiredFwd.set(agent.velocity.x, 0, agent.velocity.z).normalize();
      // Project tangent to terrain normal
      _desiredFwd.addScaledVector(agent.up, -_desiredFwd.dot(agent.up)).normalize();
      agent.forward.lerp(_desiredFwd, 1 - Math.exp(-7 * dt)).normalize();
    }

    const isEel = agent.def.archetype === 'eel_loach';
    agent.animPhase += dt * (4.5 + (hSpeed / Math.max(0.2, maxS)) * (isEel ? 13.5 : 9.5));
    agent.animAmp = L * (isEel ? 0.085 : 0.052) * (0.35 + 0.65 * (hSpeed / Math.max(0.2, maxS)));
    agent.animSpecial = 0;
  }

  /* ==========================================================================
   * SUCKER GRAZERS: Otocinclus, Bristlenose Pleco, Golden & Siamese Algae Eaters
   * ======================================================================== */
  private updateSuckerGrazerFish(
    agent: FaunaAgent,
    ctx: AquariumContext,
    tank: TankSpec,
    waterY: number,
    obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const L = agent.def.bodyLength;
    const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
    const glassFlushW = Math.max(0.04, tank.width * 0.5 - Math.max(0.035, L * 0.14));
    const glassFlushD = Math.max(0.04, tank.depth * 0.5 - Math.max(0.035, L * 0.14));
    const safeHalfW = Math.max(0.04, tank.width * 0.5 - wallClear);
    const safeHalfD = Math.max(0.04, tank.depth * 0.5 - wallClear);

    if (agent.state === 'dart_transfer') {
      _tmpV1.subVectors(agent.targetPos, agent.position);
      const dist = _tmpV1.length();
      const speed = agent.def.cruiseSpeed * 1.25;
      const stepThisFrame = speed * dt;

      if (dist <= stepThisFrame + 0.001) {
        // Natural zero-teleport landing within 1 frame's travel distance (up already aligned during approach!)
        agent.position.copy(agent.targetPos);
        agent.velocity.set(0, 0, 0);
        agent.state = agent.targetNormal.y > 0.55 ? 'perch_hardscape' : 'perch_glass';
        agent.up.copy(agent.targetNormal);
        agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
        if (agent.forward.lengthSq() < 1e-4) agent.forward.set(0, 1, 0).cross(agent.up);
        agent.forward.normalize();
        agent.stateTimer = randRange(3.2, 6.8);
      } else if (agent.stateTimer <= 0) {
        // Never snap to distant targetPos on timeout — settle smoothly down to substrate beneath current position!
        const curSub = ctx.getSubstrateHeightAt(
          THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW),
          THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD)
        );
        agent.targetPos.set(
          THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW),
          curSub + 0.006,
          THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD)
        );
        sampleSubstrateNormal(ctx, agent.targetPos.x, agent.targetPos.z, agent.targetNormal);
        agent.stateTimer = Math.min(8.0, agent.position.distanceTo(agent.targetPos) / Math.max(0.2, speed) + 1.5);
      } else {
        agent.velocity.copy(_tmpV1).divideScalar(dist).multiplyScalar(speed);
        agent.position.addScaledVector(agent.velocity, dt);
        const subH = ctx.getSubstrateHeightAt(
          THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW),
          THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD)
        );
        agent.position.y = THREE.MathUtils.clamp(
          agent.position.y,
          subH + 0.006,
          Math.max(subH + 0.06, waterY - wallClear * 0.65)
        );
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -glassFlushW, glassFlushW);
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -glassFlushD, glassFlushD);

        // Smoothly bank belly 100% parallel to target surface across final approach
        const finReach = L * agent.scale * 0.76 + 0.06;
        const approachBlend = THREE.MathUtils.clamp(1 - (dist - 0.08) / (finReach + 0.12), 0, 1);
        _desiredUp.set(0, 1, 0).lerp(agent.targetNormal, approachBlend).normalize();
        agent.up.lerp(_desiredUp, approachBlend > 0.92 ? 0.65 : 1 - Math.exp(-16 * dt)).normalize();

        _desiredFwd.copy(_tmpV1).normalize();
        if (approachBlend > 0.2) {
          _desiredFwd.addScaledVector(agent.up, -_desiredFwd.dot(agent.up) * approachBlend);
          if (_desiredFwd.lengthSq() < 1e-4) _desiredFwd.set(0, 1, 0);
          _desiredFwd.normalize();
        }
        agent.forward.lerp(_desiredFwd, 1 - Math.exp(-12 * dt)).normalize();

        // Universal 4-wall nose+tail+pectoral clearance bound (covers L144 Pleco's wide horizontal pectoral wings too!)
        const lateralTiltPadX = (1 - Math.abs(agent.up.x)) * L * agent.scale * 0.42;
        const lateralTiltPadZ = (1 - Math.abs(agent.up.z)) * L * agent.scale * 0.42;
        const maxPosX = Math.max(0.04, glassFlushW - lateralTiltPadX);
        const maxPosZ = Math.max(0.04, glassFlushD - lateralTiltPadZ);
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -maxPosX, maxPosX);
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -maxPosZ, maxPosZ);

        const distWallX = Math.max(0, maxPosX - Math.abs(agent.position.x));
        const distWallZ = Math.max(0, maxPosZ - Math.abs(agent.position.z));
        if (distWallX < finReach) {
          const maxFx = (distWallX / finReach) * 0.92;
          if (Math.abs(agent.forward.x) > maxFx) {
            agent.forward.x = Math.sign(agent.forward.x) * maxFx;
            if (Math.abs(agent.forward.y) < 0.15 && Math.abs(agent.forward.z) < 0.15) {
              agent.forward.y = 0.6;
            }
            agent.forward.normalize();
          }
        }
        if (distWallZ < finReach) {
          const maxFz = (distWallZ / finReach) * 0.92;
          if (Math.abs(agent.forward.z) > maxFz) {
            agent.forward.z = Math.sign(agent.forward.z) * maxFz;
            if (Math.abs(agent.forward.y) < 0.15 && Math.abs(agent.forward.x) < 0.15) {
              agent.forward.y = 0.6;
            }
            agent.forward.normalize();
          }
        }
        agent.animPhase += dt * 16.0;
        agent.animAmp = L * 0.072;
      }
      return;
    }

    // Perching & rasping algae on glass wall or hardscape rock/driftwood!
    agent.up.lerp(agent.targetNormal, 1 - Math.exp(-10 * dt)).normalize();
    agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
    if (agent.forward.lengthSq() < 1e-4) agent.forward.set(0, 1, 0);
    agent.forward.normalize();

    // Small rhythmic algae-rasping micro-scoot tethered near perch anchor
    const raspPulse = Math.max(0, Math.sin(agent.animPhase * 0.6));
    if (agent.state === 'perch_hardscape') {
      _tmpV1.subVectors(agent.targetPos, agent.position);
      if (_tmpV1.lengthSq() > 0.07 * 0.07) {
        _tmpV1.addScaledVector(agent.up, -_tmpV1.dot(agent.up));
        if (_tmpV1.lengthSq() > 1e-5) {
          agent.forward.lerp(_tmpV1.normalize(), 1 - Math.exp(-4 * dt)).normalize();
        }
      }
    }
    agent.position.addScaledVector(agent.forward, raspPulse * 0.035 * dt);
    const subH = ctx.getSubstrateHeightAt(
      THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW),
      THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD)
    );
    const maxPerchY = Math.max(subH + 0.08, waterY - wallClear * 0.85);
    const minPerchY =
      agent.state === 'perch_glass'
        ? Math.min(maxPerchY, subH + Math.max(0.05, L * 0.45))
        : subH + 0.005;
    agent.position.y = THREE.MathUtils.clamp(agent.position.y, minPerchY, maxPerchY);

    if (agent.state === 'perch_glass') {
      if (agent.glassWall === 'front') {
        agent.position.z = glassFlushD;
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW);
      } else if (agent.glassWall === 'back') {
        agent.position.z = -glassFlushD;
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW);
      } else if (agent.glassWall === 'left') {
        agent.position.x = -glassFlushW;
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD);
      } else {
        agent.position.x = glassFlushW;
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD);
      }
    } else {
      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD);
    }

    agent.animPhase += dt * 8.5;
    agent.animAmp = L * 0.02;

    if (agent.stateTimer <= 0) {
      const dartSpeed = Math.max(0.25, agent.def.cruiseSpeed * 1.25);
      if (
        Math.random() < 0.55 &&
        findHardscapePerch(obstacles, tank, waterY, wallClear, agent.targetPos, agent.targetNormal)
      ) {
        agent.state = 'dart_transfer';
        agent.stateTimer = Math.min(12.0, agent.position.distanceTo(agent.targetPos) / dartSpeed + 1.8);
      } else {
        const wall = ALL_WALLS[Math.floor(Math.random() * ALL_WALLS.length)];
        agent.glassWall = wall;
        agent.targetNormal.copy(WALL_NORMALS[wall]);
        const gx =
          wall === 'left'
            ? -glassFlushW
            : wall === 'right'
              ? glassFlushW
              : randRange(-safeHalfW, safeHalfW);
        const gz =
          wall === 'front'
            ? glassFlushD
            : wall === 'back'
              ? -glassFlushD
              : randRange(-safeHalfD, safeHalfD);
        const gSub = ctx.getSubstrateHeightAt(
          THREE.MathUtils.clamp(gx, -safeHalfW, safeHalfW),
          THREE.MathUtils.clamp(gz, -safeHalfD, safeHalfD)
        );
        const maxGy = Math.max(gSub + 0.14, waterY - wallClear * 0.85);
        const minGy = Math.min(maxGy, gSub + Math.max(0.12, L * 0.55));
        const gy = randRange(minGy, maxGy);
        agent.targetPos.set(gx, gy, gz);
        agent.state = 'dart_transfer';
        agent.stateTimer = Math.min(12.0, agent.position.distanceTo(agent.targetPos) / dartSpeed + 1.8);
      }
    }
  }

  /* ==========================================================================
   * SHRIMP: Substrate Grazing, Hardscape Perching & Startle Tail-Flick Dart!
   * ======================================================================== */
  private updateShrimp(
    agent: FaunaAgent,
    fastSwimmers: FaunaAgent[],
    ctx: AquariumContext,
    tank: TankSpec,
    waterY: number,
    obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
    const halfW = Math.max(0.05, tank.width * 0.5 - wallClear);
    const halfD = Math.max(0.05, tank.depth * 0.5 - wallClear);

    // 1) Automatic proximity startle check from nearby fast-swimming fish!
    if (agent.state !== 'startle_dart' && agent.cooldownTimer <= 0) {
      const startleRadSq = 0.52 * 0.52;
      for (let i = 0; i < fastSwimmers.length; i++) {
        const fish = fastSwimmers[i];
        if (fish.position.distanceToSquared(agent.position) < startleRadSq) {
          this.triggerAgentStartle(agent, fish.position, waterY);
          break;
        }
      }
    }

    // 2) Authentic Caridoid Backward Escape Dart (ventral abdominal pitch-curl, ZERO lateral fish wag, ZERO snap!)
    if (agent.state === 'startle_dart') {
      agent.velocity.multiplyScalar(Math.exp(-3.4 * dt));
      agent.velocity.y -= 0.62 * dt;
      const vLen = agent.velocity.length();
      if (vLen > 1.85) {
        agent.velocity.multiplyScalar(1.85 / vLen);
      }
      agent.position.addScaledVector(agent.velocity, dt);

      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
      const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      const maxY = Math.max(subH + 0.05, waterY - 0.08);
      if (agent.position.y > maxY) {
        agent.position.y = maxY;
        agent.velocity.y = -0.15;
      }

      // Ventral abdominal pitch-curl snaps tightly at start of flick (`animSpecial > 0`), then transitions smoothly into pleopod-rowed glide (`animSpecial < 0`)!
      agent.animSpecial = Math.max(-0.85, agent.animSpecial - dt * 2.1);
      agent.animPhase += dt * 48.0; // crisp anti-aliased ~7.6 Hz pleopod stabilization wave!
      agent.animAmp = 0.0;
      agent.up.lerp(_tmpV2.set(0, 1, 0), 1 - Math.exp(-8 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();

      if (agent.position.y <= subH + 0.005) {
        agent.position.y = subH + 0.003;
        agent.velocity.set(0, 0, 0);
        agent.animSpecial = 0;
        agent.state = 'graze_substrate';
        agent.stateTimer = randRange(3.2, 6.2);
      } else if (agent.stateTimer <= 0) {
        // Never snap down to substrate from mid-water — glide down smoothly on rowing pleopods!
        agent.state = 'settle_glide';
        agent.stateTimer = 8.0;
      }
      return;
    }

    // 2b) Smooth Pleopod-Rowed Downward Hovering Settle Glide (nose-up braking flare + extended rowing pleopods, zero snap!)
    if (agent.state === 'settle_glide') {
      const preSub = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      const alt = Math.max(0, agent.position.y - preSub);
      const flareBlend = alt < 0.28 ? 1 - alt / 0.28 : 0;
      const glideSpeed = Math.max(0.18, agent.def.cruiseSpeed * (0.82 - 0.36 * flareBlend));
      const sinkRate = Math.min(glideSpeed * (0.66 - 0.28 * flareBlend), 0.25);

      const gentleYaw = Math.sin(agent.stateTimer * 1.4 + agent.seed * 3.1) * 0.55 * dt;
      agent.forward.applyAxisAngle(_tmpV2.set(0, 1, 0), gentleYaw);
      const bob = Math.sin(agent.animPhase * 0.24) * 0.022 * (1 - flareBlend);
      agent.velocity.set(agent.forward.x * glideSpeed * 0.62, -sinkRate + bob, agent.forward.z * glideSpeed * 0.62);
      agent.position.addScaledVector(agent.velocity, dt);
      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
      agent.position.y = Math.min(waterY - 0.09, agent.position.y);

      // Smoothly transition into active pleopod-rowing pose (`animSpecial < 0`) and untuck legs gently right before touch-down!
      const targetSpecial = alt < 0.09 ? -0.35 * (alt / 0.09) : -0.92;
      agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, targetSpecial, 1 - Math.exp(-10 * dt));
      agent.animPhase += dt * (42.0 + 4.0 * flareBlend); // ~6.7–7.3 Hz anti-aliased metachronal pleopod rowing!
      agent.animAmp = 0.0;

      // Subtle nose-up ~16° parachute hover flare as the shrimp nears the bottom!
      _desiredFwd.set(agent.forward.x, 0.28 * flareBlend, agent.forward.z).normalize();
      agent.forward.lerp(_desiredFwd, 1 - Math.exp(-7 * dt)).normalize();
      sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _tmpV3);
      _desiredUp.set(0, 1, 0).lerp(_tmpV3, flareBlend * 0.85).normalize();
      _rightAxis.crossVectors(_desiredUp, agent.forward);
      if (_rightAxis.lengthSq() < 1e-5) _rightAxis.set(1, 0, 0);
      else _rightAxis.normalize();
      agent.up.crossVectors(agent.forward, _rightAxis).normalize();

      const postSub = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      if (agent.position.y <= postSub + 0.004) {
        agent.position.y = postSub + 0.003;
        agent.velocity.set(0, 0, 0);
        agent.animSpecial = 0;
        agent.state = 'graze_substrate';
        agent.stateTimer = randRange(3.2, 6.5);
      }
      return;
    }

    // 3) Organic Metachronal Pleopod (`腹足`) Mid-Water Cruise:
    //    Smooth liftoff -> meandering S-arc glide with pleopod-synced buoyant bob -> +18° nose-up hover braking flare -> soft touch-down!
    if (agent.state === 'swim_hop') {
      _tmpV1.subVectors(agent.targetPos, agent.position);
      const dist = _tmpV1.length();
      const baseCruise = agent.def.cruiseSpeed * 1.14;
      // Graceful hover deceleration over the final 3.4 cm (`0.34u`) + smooth launch ramp
      const approachSlow = THREE.MathUtils.clamp(dist / 0.34, 0.3, 1.0);
      const swimBlendNow = THREE.MathUtils.clamp(-agent.animSpecial, 0, 1);
      const launchRamp = 0.55 + 0.45 * swimBlendNow;
      const curSpeed = baseCruise * approachSlow * launchRamp;
      const stepThisFrame = curSpeed * dt;

      if (dist <= stepThisFrame + 0.0015) {
        // Gentle zero-teleport touch-down onto hardscape perch or substrate!
        agent.position.copy(agent.targetPos);
        agent.velocity.set(0, 0, 0);
        agent.animSpecial = 0;
        agent.bankAngle = 0;
        const localSub = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
        agent.state = agent.targetPos.y > localSub + 0.035 ? 'perch_hardscape' : 'graze_substrate';
        agent.stateTimer = randRange(3.4, 6.8);
      } else if (agent.stateTimer <= 0) {
        // Never snap onto a distant rock/wood perch — transition into smooth downward settle_glide!
        agent.state = 'settle_glide';
        agent.stateTimer = 8.0;
      } else {
        _tmpV1.divideScalar(dist);

        // Smooth curving horizontal S-arc wander (fades cleanly to 0 near target so perch landing is pinpoint accurate!)
        const wanderFade = Math.min(1, Math.max(0, (dist - 0.12) / 0.48));
        const wanderWave = Math.sin(agent.stateTimer * 1.85 + agent.seed * 4.7) * 0.32 * wanderFade;
        const perpX = -_tmpV1.z;
        const perpZ = _tmpV1.x;

        // Hydrofoil cruise arch + subtle rhythmic buoyant bobbing synced to pleopod propulsion!
        const arcLift = Math.min(1, dist / 0.5) * 0.095;
        const pleopodBob = Math.sin(agent.animPhase * 0.25) * 0.034 * Math.min(1, dist / 0.22);

        agent.velocity.set(
          (_tmpV1.x + perpX * wanderWave) * curSpeed,
          _tmpV1.y * curSpeed + arcLift + pleopodBob,
          (_tmpV1.z + perpZ * wanderWave) * curSpeed
        );
        const curV = agent.velocity.length();
        if (curV > baseCruise * 1.18) {
          agent.velocity.multiplyScalar((baseCruise * 1.18) / curV);
        }

        agent.position.addScaledVector(agent.velocity, dt);
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
        const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
        agent.position.y = THREE.MathUtils.clamp(agent.position.y, subH + 0.004, Math.max(subH + 0.04, waterY - 0.1));

        // Expressive Caridean Flight Attitude:
        // Streamlined glide along path + graceful +16°..+21° nose-up braking hover flare as shrimp approaches its perch!
        const hoverWindow = dist < 0.32 ? 1 - dist / 0.32 : 0;
        const hoverFlarePitch = Math.sin(hoverWindow * Math.PI) * 0.36;
        _desiredFwd.copy(agent.velocity);
        _desiredFwd.y = THREE.MathUtils.clamp(_desiredFwd.y, -0.32 * baseCruise, 0.36 * baseCruise) + hoverFlarePitch * baseCruise;
        if (_desiredFwd.lengthSq() > 1e-5) {
          agent.forward.lerp(_desiredFwd.normalize(), 1 - Math.exp(-8.5 * dt)).normalize();
        }

        // Subtle natural banking into S-arc turns + smooth surface-normal alignment right before touch-down
        const targetBank = THREE.MathUtils.clamp(-wanderWave * 0.42, -0.22, 0.22) * (1 - hoverWindow);
        agent.bankAngle = THREE.MathUtils.lerp(agent.bankAngle, targetBank, 1 - Math.exp(-7 * dt));
        const approachBlend = dist < 0.2 ? 1 - dist / 0.2 : 0;
        _desiredUp.set(0, 1, 0).lerp(agent.targetNormal, approachBlend).normalize();
        if (Math.abs(agent.bankAngle) > 0.004) {
          _desiredUp.applyAxisAngle(agent.forward, agent.bankAngle).normalize();
        }
        _rightAxis.crossVectors(_desiredUp, agent.forward);
        if (_rightAxis.lengthSq() < 1e-5) _rightAxis.set(1, 0, 0);
        else _rightAxis.normalize();
        agent.up.crossVectors(agent.forward, _rightAxis).normalize();

        // Crystal-clear ~7.0–7.5 Hz (`44–47 rad/s`) front-to-back metachronal pleopod rowing wave (ZERO 60-FPS aliasing!),
        // with `animSpecial < 0` tucking walking legs streamlined under thorax & extending pleopods downward into full view!
        // During the final 8 mm (`dist < 0.08`), smoothly untuck walking legs so feet reach down naturally to land!
        const targetSwimSpecial = dist < 0.085 ? -0.35 - 0.65 * (dist / 0.085) : -1.0;
        agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, targetSwimSpecial, 1 - Math.exp(-12 * dt));
        agent.animAmp = 0.0; // zero walking-leg bicycling during pleopod flight!
        agent.animPhase += dt * (44.0 + 3.5 * hoverWindow);
      }
      return;
    }

    // 4) Authentic Stop-Pick-Step-Pick Grazing & Perching Rhythm:
    //    Alternates between quiet planted biofilm-picking pauses (`walkGate = 0`: legs planted, front chelipeds picking,
    //    ~2.5 Hz pleopod oxygenation fanning!) and delicate short grazing walks (`walkGate > 0`)!
    agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, 0, 1 - Math.exp(-10 * dt));
    const rawGait = Math.sin(agent.stateTimer * 1.75 + agent.seed * 5.3);
    const walkGate = THREE.MathUtils.smoothstep(rawGait, 0.2, 0.56); // ~62% planted picking pause, ~38% dainty short walk!

    if (agent.state === 'perch_hardscape') {
      agent.up.lerp(agent.targetNormal, 1 - Math.exp(-8 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
      if (agent.forward.lengthSq() < 1e-4) agent.forward.set(0, 0, 1);
      agent.forward.normalize();

      // Tether grazing micro-steps near perch point so shrimp never walks off into mid-air
      _tmpV1.subVectors(agent.targetPos, agent.position);
      if (_tmpV1.lengthSq() > 0.065 * 0.065) {
        _tmpV1.addScaledVector(agent.up, -_tmpV1.dot(agent.up));
        if (_tmpV1.lengthSq() > 1e-5) {
          agent.forward.lerp(_tmpV1.normalize(), 1 - Math.exp(-4.5 * dt)).normalize();
        }
      } else {
        const browseTurn = Math.sin(agent.stateTimer * 1.1 + agent.seed * 2.7) * 0.35 * (0.25 + 0.75 * walkGate) * dt;
        agent.forward.applyAxisAngle(agent.up, browseTurn).normalize();
      }
      agent.position.addScaledVector(agent.forward, 0.022 * walkGate * dt);
      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
      agent.animPhase += dt * 15.7; // calm ~2.5 Hz pleopod oxygenation fanning + front cheliped picking!
      agent.animAmp = 0.32 * walkGate; // legs completely planted (`0`) during picking pauses!
    } else {
      // 'graze_substrate'
      const walkSpeed = agent.def.cruiseSpeed * 0.28 * walkGate;
      agent.position.x = THREE.MathUtils.clamp(agent.position.x + agent.forward.x * walkSpeed * dt, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z + agent.forward.z * walkSpeed * dt, -halfD, halfD);
      const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      const maxVertStep = Math.max(0.25, agent.def.cruiseSpeed) * dt;
      agent.position.y += THREE.MathUtils.clamp(subH + 0.003 - agent.position.y, -maxVertStep, maxVertStep);

      sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
      agent.up.lerp(_desiredUp, 1 - Math.exp(-8 * dt)).normalize();

      const yawDrift = Math.sin(agent.stateTimer * 1.2 + agent.seed * 3.1) * (0.14 + 0.52 * walkGate) * dt;
      agent.forward.applyAxisAngle(agent.up, yawDrift);
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();

      agent.animPhase += dt * 15.7; // calm ~2.5 Hz pleopod oxygenation fanning + front cheliped picking!
      agent.animAmp = 0.36 * walkGate; // legs completely planted (`0`) during picking pauses!
    }

    if (agent.stateTimer <= 0) {
      const hopSpeed = Math.max(0.2, agent.def.cruiseSpeed * 1.12);
      if (
        Math.random() < 0.58 &&
        findHardscapePerch(obstacles, tank, waterY, wallClear, agent.targetPos, agent.targetNormal)
      ) {
        agent.state = 'swim_hop';
        agent.stateTimer = Math.min(15.0, agent.position.distanceTo(agent.targetPos) / (hopSpeed * 0.75) + 2.4);
      } else {
        // Pick a scenic reachable pleopod-swimming destination (`0.75..2.6` units across the aquascape!)
        const hopAngle = randRange(0, Math.PI * 2);
        const hopDist = randRange(0.75, 2.65);
        const tx = THREE.MathUtils.clamp(agent.position.x + Math.cos(hopAngle) * hopDist, -halfW, halfW);
        const tz = THREE.MathUtils.clamp(agent.position.z + Math.sin(hopAngle) * hopDist, -halfD, halfD);
        agent.targetPos.set(tx, ctx.getSubstrateHeightAt(tx, tz) + 0.003, tz);
        sampleSubstrateNormal(ctx, tx, tz, agent.targetNormal);
        agent.state = 'swim_hop';
        agent.stateTimer = Math.min(15.0, agent.position.distanceTo(agent.targetPos) / (hopSpeed * 0.75) + 2.4);
      }
    }
  }

  /* ==========================================================================
   * CHILI CRAB / MICRO CRAB / VAMPIRE CRAB / CPO CRAYFISH:
   * Slope-Aligned Benthic Walking + Rock Crevice / Driftwood Shelter-Seeking!
   * ======================================================================== */
  private updateCrabOrCrayfish(
    agent: FaunaAgent,
    fastSwimmers: FaunaAgent[],
    ctx: AquariumContext,
    tank: TankSpec,
    _waterY: number,
    obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
    const halfW = Math.max(0.05, tank.width * 0.5 - wallClear);
    const halfD = Math.max(0.05, tank.depth * 0.5 - wallClear);
    const isTrueCrab = agent.def.archetype === 'freshwater_crab';

    // Startle into sidestep_retreat if a fast fish swoops right overhead
    if (agent.state !== 'sidestep_retreat' && agent.cooldownTimer <= 0) {
      for (let i = 0; i < fastSwimmers.length; i++) {
        if (fastSwimmers[i].position.distanceToSquared(agent.position) < 0.44 * 0.44) {
          this.triggerAgentStartle(agent, fastSwimmers[i].position, _waterY);
          break;
        }
      }
    }

    if (agent.stateTimer <= 0) {
      const hasShelter = findBenthicCreviceShelter(ctx, obstacles, tank, wallClear, agent.position, agent.targetPos);
      if (hasShelter && agent.state !== 'hide_crevice') {
        agent.state = 'seek_shelter';
        agent.stateTimer = randRange(4.0, 7.5);
      } else if (agent.state === 'hide_crevice') {
        // Cautiously forage near the edge of its rock/driftwood shelter!
        const offsetAngle = randRange(0, Math.PI * 2);
        const radius = randRange(0.25, 0.75);
        const fx = THREE.MathUtils.clamp(agent.position.x + Math.cos(offsetAngle) * radius, -halfW, halfW);
        const fz = THREE.MathUtils.clamp(agent.position.z + Math.sin(offsetAngle) * radius, -halfD, halfD);
        agent.targetPos.set(fx, ctx.getSubstrateHeightAt(fx, fz), fz);
        agent.state = 'forage_edge';
        agent.stateTimer = randRange(3.5, 6.5);
      } else {
        const fx = randRange(-halfW, halfW);
        const fz = randRange(-halfD, halfD);
        agent.targetPos.set(fx, ctx.getSubstrateHeightAt(fx, fz), fz);
        agent.state = 'forage_edge';
        agent.stateTimer = randRange(4.0, 7.0);
      }
    }

    const dx = agent.targetPos.x - agent.position.x;
    const dz = agent.targetPos.z - agent.position.z;
    const distXZ = Math.hypot(dx, dz);

    let moveSpeed = 0;
    if (agent.state === 'hide_crevice' || distXZ < 0.04) {
      if (agent.state === 'seek_shelter' || agent.state === 'sidestep_retreat') {
        agent.state = 'hide_crevice';
        agent.stateTimer = randRange(4.5, 9.0);
      }
      agent.velocity.set(0, 0, 0);
      agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, 0.15, 1 - Math.exp(-4 * dt));
    } else {
      moveSpeed =
        agent.state === 'sidestep_retreat'
          ? agent.def.cruiseSpeed * 1.65
          : agent.def.cruiseSpeed * 0.85;
      const vx = (dx / distXZ) * moveSpeed;
      const vz = (dz / distXZ) * moveSpeed;
      agent.velocity.set(vx, 0, vz);

      agent.position.x = THREE.MathUtils.clamp(agent.position.x + vx * dt, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z + vz * dt, -halfD, halfD);

      // Authentic Brachyuran Crab sideways/oblique gait vs Crayfish forward march!
      if (isTrueCrab) {
        // Face ~68 degrees oblique to travel direction so crab walks sideways!
        _desiredFwd.set(-vz * 0.92 + vx * 0.38, 0, vx * 0.92 + vz * 0.38).normalize();
      } else {
        _desiredFwd.set(vx, 0, vz).normalize();
      }
      agent.forward.lerp(_desiredFwd, 1 - Math.exp(-7 * dt)).normalize();
    }

    // Align cleanly to 3D substrate slope normal without sudden vertical jump!
    const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
    const maxVertStep = Math.max(0.25, agent.def.cruiseSpeed * 1.6) * dt;
    agent.position.y += THREE.MathUtils.clamp(subH + 0.002 - agent.position.y, -maxVertStep, maxVertStep);
    sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
    agent.up.lerp(_desiredUp, 1 - Math.exp(-9 * dt)).normalize();
    agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();

    // Alternating tetrapod leg-stepping gait animation
    if (moveSpeed > 0.01) {
      agent.animPhase += dt * (8.0 + (moveSpeed / Math.max(0.15, agent.def.cruiseSpeed)) * 11.0);
      agent.animAmp = 0.72;
    } else {
      agent.animPhase += dt * 1.8;
      agent.animAmp = 0.04;
    }
    if (agent.state !== 'sidestep_retreat') {
      agent.animSpecial = Math.max(0, agent.animSpecial - dt * 1.2);
    }
  }

  /* ==========================================================================
   * ORNAMENTAL SNAILS: Serene 0.010–0.022 u/s Gliding + Continuous Quarter-Circle
   * Interior Fillet Corner & Wall/Substrate Transitions (ZERO Teleportation!)
   * ======================================================================== */
  private beginSnailCornerFillet(
    agent: FaunaAgent,
    normalA: THREE.Vector3,
    normalB: THREE.Vector3,
    radius: number,
    nextState: 'crawl_glass' | 'crawl_substrate',
    nextWall: GlassWallId
  ): void {
    if (!agent.cornerPivot) agent.cornerPivot = new THREE.Vector3();
    if (!agent.cornerNormalA) agent.cornerNormalA = new THREE.Vector3();
    if (!agent.cornerNormalB) agent.cornerNormalB = new THREE.Vector3();
    if (!agent.cornerLatAxis) agent.cornerLatAxis = new THREE.Vector3();

    agent.cornerNormalA.copy(normalA).normalize();
    agent.cornerNormalB
      .copy(normalB)
      .addScaledVector(agent.cornerNormalA, -normalB.dot(agent.cornerNormalA))
      .normalize();
    // At alpha = 0, P(0) = C - R * N_A === agent.position (exact C^1 zero-jump continuity!)
    agent.cornerPivot.copy(agent.position).addScaledVector(agent.cornerNormalA, radius);
    agent.cornerLatAxis.crossVectors(agent.cornerNormalA, agent.cornerNormalB).normalize();
    agent.cornerLatVel = THREE.MathUtils.clamp(agent.forward.dot(agent.cornerLatAxis), -0.45, 0.45);
    agent.cornerAngle = 0;
    agent.cornerRadius = radius;
    agent.cornerNextState = nextState;
    agent.cornerNextWall = nextWall;
    agent.state = 'turn_corner';
  }

  private updateSnail(
    agent: FaunaAgent,
    ctx: AquariumContext,
    tank: TankSpec,
    waterY: number,
    _obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const L = agent.def.bodyLength;
    const halfW = tank.width * 0.5;
    const halfD = tank.depth * 0.5;
    const wallEps = Math.max(0.024, L * 0.12);
    const innerW = Math.max(0.05, halfW - wallEps);
    const innerD = Math.max(0.05, halfD - wallEps);

    // Serene gastropod pace (~0.011–0.020 u/s) with peaceful intermittent grazing pauses!
    const isRabbit = agent.def.id === 'orange_rabbit_snail';
    const pauseWave = isRabbit
      ? 0.22 + 0.78 * Math.pow(Math.max(0, Math.sin(agent.animPhase * 0.55 + agent.seed)), 1.4)
      : 0.58 + 0.42 * Math.sin(agent.animPhase * 0.28 + agent.seed);
    const crawlSpeed = agent.def.cruiseSpeed * pauseWave;

    // Interior corner fillet radius keeps shell, spire & long Mystery Snail tentacles strictly inside glass throughout 90° turns
    const filletR = Math.min(Math.min(innerW, innerD) * 0.45, L * agent.scale * 0.82 + 0.095);
    const cornerLimX = Math.max(0.04, innerW - filletR);
    const cornerLimZ = Math.max(0.04, innerD - filletR);

    if (isRabbit && agent.state === 'crawl_glass') {
      agent.state = 'crawl_substrate';
    }

    // 1) Continuous Quarter-Circle Interior Fillet Turn (Wall<->Wall or Wall<->Substrate, zero jump & zero normal pop!)
    if (
      agent.state === 'turn_corner' &&
      agent.cornerPivot &&
      agent.cornerNormalA &&
      agent.cornerNormalB &&
      agent.cornerLatAxis
    ) {
      const R = Math.max(0.04, agent.cornerRadius ?? filletR);
      const latRatio = agent.cornerLatVel ?? 0;
      const arcSpeed = crawlSpeed * Math.sqrt(Math.max(0.25, 1 - latRatio * latRatio));
      const nextAlpha = (agent.cornerAngle ?? 0) + (arcSpeed / R) * dt;
      const clampedAlpha = Math.min(Math.PI * 0.5, nextAlpha);
      agent.cornerAngle = clampedAlpha;

      // Subtle lateral drift along corner hinge axis, safely bounded inside perpendicular borders
      agent.cornerPivot.addScaledVector(agent.cornerLatAxis, crawlSpeed * latRatio * dt);
      const subAtPivot = ctx.getSubstrateHeightAt(
        THREE.MathUtils.clamp(agent.cornerPivot.x, -cornerLimX, cornerLimX),
        THREE.MathUtils.clamp(agent.cornerPivot.z, -cornerLimZ, cornerLimZ)
      );
      const maxWallY = Math.max(subAtPivot + R + 0.04, waterY - (L * agent.scale * 0.78 + 0.08));
      if (Math.abs(agent.cornerLatAxis.y) > 0.5) {
        agent.cornerPivot.y = THREE.MathUtils.clamp(agent.cornerPivot.y, subAtPivot + R + 0.002, maxWallY);
      } else if (Math.abs(agent.cornerLatAxis.x) > 0.5) {
        agent.cornerPivot.x = THREE.MathUtils.clamp(agent.cornerPivot.x, -cornerLimX, cornerLimX);
      } else if (Math.abs(agent.cornerLatAxis.z) > 0.5) {
        agent.cornerPivot.z = THREE.MathUtils.clamp(agent.cornerPivot.z, -cornerLimZ, cornerLimZ);
      }

      const cosA = Math.cos(clampedAlpha);
      const sinA = Math.sin(clampedAlpha);

      // P(alpha) = C - R * cos(alpha) * N_A - R * sin(alpha) * N_B
      agent.position
        .copy(agent.cornerPivot)
        .addScaledVector(agent.cornerNormalA, -R * cosA)
        .addScaledVector(agent.cornerNormalB, -R * sinA);

      // U(alpha) = cos(alpha) * N_A + sin(alpha) * N_B (continuous slerp across 90°!)
      agent.up
        .copy(agent.cornerNormalA)
        .multiplyScalar(cosA)
        .addScaledVector(agent.cornerNormalB, sinA)
        .normalize();

      // T(alpha) = sin(alpha) * N_A - cos(alpha) * N_B + latRatio * E_lat
      agent.forward
        .copy(agent.cornerNormalA)
        .multiplyScalar(sinA)
        .addScaledVector(agent.cornerNormalB, -cosA)
        .addScaledVector(agent.cornerLatAxis, latRatio);
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();

      if (clampedAlpha >= Math.PI * 0.5 - 1e-5) {
        agent.glassWall = agent.cornerNextWall ?? agent.glassWall;
        agent.state = agent.cornerNextState ?? 'crawl_glass';
        agent.stateTimer = randRange(18.0, 36.0);
      }

      agent.velocity.copy(agent.forward).multiplyScalar(crawlSpeed);
      agent.animPhase += dt * (0.8 + pauseWave * 1.1);
      agent.animAmp = L * 0.035;
      agent.animSpecial = 0;
      return;
    }

    if (agent.state === 'crawl_glass') {
      const wall = agent.glassWall;
      const normal = WALL_NORMALS[wall];
      agent.up.lerp(normal, 1 - Math.exp(-10 * dt)).normalize();

      agent.forward.addScaledVector(normal, -agent.forward.dot(normal));
      if (agent.forward.lengthSq() < 1e-5) {
        agent.forward.set(0, 1, 0);
      }
      agent.forward.normalize();

      // Very slow, serene gastropod grazing arc along the glass pane
      const curveRate = Math.sin(agent.animPhase * 0.14 + agent.seed) * 0.085 * dt;
      agent.forward.applyAxisAngle(normal, curveRate).normalize();
      agent.position.addScaledVector(agent.forward, crawlSpeed * dt);

      if (wall === 'front') agent.position.z = innerD;
      else if (wall === 'back') agent.position.z = -innerD;
      else if (wall === 'left') agent.position.x = -innerW;
      else if (wall === 'right') agent.position.x = innerW;

      const subH = ctx.getSubstrateHeightAt(
        THREE.MathUtils.clamp(agent.position.x, -cornerLimX, cornerLimX),
        THREE.MathUtils.clamp(agent.position.z, -cornerLimZ, cornerLimZ)
      );
      const minWallY = subH + 0.002 + filletR;
      const maxWallY = Math.max(minWallY + 0.04, waterY - (L * agent.scale * 0.78 + 0.08));

      // Smoothly steer away from waterline before reaching maxWallY
      if (agent.position.y > maxWallY - 0.08 && agent.forward.y > -0.25) {
        _desiredFwd.copy(agent.forward);
        _desiredFwd.y = -0.65;
        _desiredFwd.addScaledVector(normal, -_desiredFwd.dot(normal)).normalize();
        agent.forward.lerp(_desiredFwd, 1 - Math.exp(-3.5 * dt)).normalize();
      }
      if (agent.position.y > maxWallY) {
        agent.position.y = maxWallY;
      }

      // Smoothly transition onto horizontal substrate via quarter-circle fillet (using exact current height above soil -> zero jump!)
      if (agent.position.y <= minWallY && agent.forward.y < 0) {
        const actualR = Math.max(0.035, agent.position.y - (subH + 0.002));
        if (Math.random() < 0.5) {
          this.beginSnailCornerFillet(
            agent,
            normal,
            _tmpV1.set(0, 1, 0),
            actualR,
            'crawl_substrate',
            wall
          );
          return;
        }
        agent.forward.y = Math.abs(agent.forward.y) + 0.35;
        agent.forward.addScaledVector(normal, -agent.forward.dot(normal)).normalize();
      }

      // Smoothly wrap around vertical glass corners via quarter-circle fillet (using exact current distance to wall -> zero jump!)
      if ((wall === 'front' || wall === 'back') && Math.abs(agent.position.x) >= cornerLimX) {
        const toRight = agent.position.x > 0;
        if ((toRight && agent.forward.x > 0) || (!toRight && agent.forward.x < 0)) {
          const actualR = Math.max(0.035, innerW - Math.abs(agent.position.x));
          const nextWall: GlassWallId = toRight ? 'right' : 'left';
          this.beginSnailCornerFillet(agent, normal, WALL_NORMALS[nextWall], actualR, 'crawl_glass', nextWall);
          return;
        }
      } else if ((wall === 'left' || wall === 'right') && Math.abs(agent.position.z) >= cornerLimZ) {
        const toFront = agent.position.z > 0;
        if ((toFront && agent.forward.z > 0) || (!toFront && agent.forward.z < 0)) {
          const actualR = Math.max(0.035, innerD - Math.abs(agent.position.z));
          const nextWall: GlassWallId = toFront ? 'front' : 'back';
          this.beginSnailCornerFillet(agent, normal, WALL_NORMALS[nextWall], actualR, 'crawl_glass', nextWall);
          return;
        }
      }
    } else {
      // 'crawl_substrate': serene benthic glide along 3D aqua-soil terrain, smoothly climbing onto glass walls!
      sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
      agent.up.lerp(_desiredUp, 1 - Math.exp(-6 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
      if (agent.forward.lengthSq() < 1e-5) agent.forward.set(0, 0, 1);
      agent.forward.normalize();

      agent.forward.applyAxisAngle(agent.up, Math.sin(agent.animPhase * 0.12 + agent.seed) * 0.08 * dt);
      agent.position.addScaledVector(agent.forward, crawlSpeed * dt);

      const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      const maxVertStep = Math.max(0.08, crawlSpeed * 3.0) * dt;
      agent.position.y += THREE.MathUtils.clamp(subH + 0.002 - agent.position.y, -maxVertStep, maxVertStep);

      let hitWall: GlassWallId | null = null;
      let actualWallDist = filletR;
      if (agent.position.z >= cornerLimZ && agent.forward.z > 0) {
        actualWallDist = Math.max(0.035, innerD - agent.position.z);
        hitWall = 'front';
      } else if (agent.position.z <= -cornerLimZ && agent.forward.z < 0) {
        actualWallDist = Math.max(0.035, innerD + agent.position.z);
        hitWall = 'back';
      } else if (agent.position.x <= -cornerLimX && agent.forward.x < 0) {
        actualWallDist = Math.max(0.035, innerW + agent.position.x);
        hitWall = 'left';
      } else if (agent.position.x >= cornerLimX && agent.forward.x > 0) {
        actualWallDist = Math.max(0.035, innerW - agent.position.x);
        hitWall = 'right';
      }

      if (hitWall && !isRabbit) {
        // Climb seamlessly up the inner glass wall via continuous quarter-circle fillet!
        this.beginSnailCornerFillet(
          agent,
          _tmpV1.set(0, 1, 0),
          WALL_NORMALS[hitWall],
          actualWallDist,
          'crawl_glass',
          hitWall
        );
        return;
      } else if (hitWall) {
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -cornerLimX, cornerLimX);
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -cornerLimZ, cornerLimZ);
        // Heavy Orange Rabbit Snail turns smoothly inward along substrate border
        _desiredFwd
          .copy(WALL_NORMALS[hitWall])
          .addScaledVector(_tmpV1.set(Math.sin(agent.seed), 0, Math.cos(agent.seed)), 0.35)
          .normalize();
        agent.forward.lerp(_desiredFwd, 1 - Math.exp(-2.5 * dt)).normalize();
      }
    }

    agent.velocity.copy(agent.forward).multiplyScalar(crawlSpeed);
    agent.animPhase += dt * (0.85 + pauseWave * 1.15);
    agent.animAmp = L * 0.035;
    agent.animSpecial = 0;
  }

  /* ==========================================================================
   * AQUATIC DWARF FROG: Bottom Resting + Synchronous Frog-Kick Surface Breath!
   * ======================================================================== */
  private updateAquaticFrog(
    agent: FaunaAgent,
    ctx: AquariumContext,
    tank: TankSpec,
    waterY: number,
    _obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const L = agent.def.bodyLength;
    const wallClear = getHorizontalWallClearance(agent.def, agent.scale);
    const halfW = Math.max(0.05, tank.width * 0.5 - wallClear);
    const halfD = Math.max(0.05, tank.depth * 0.5 - wallClear);
    const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
    const frogTopClear = Math.max(0.14, L * 0.45 + 0.08);

    if (agent.state === 'frog_kick_ascend') {
      // Rhythmic synchronous hind-leg frog strokes upward toward waterSurfaceY!
      agent.animPhase += dt * 7.5;
      const stroke = Math.max(0, Math.sin(agent.animPhase));
      agent.animSpecial = stroke; // Extends both webbed hind legs backward in GPU shader!
      agent.animAmp = L * 0.05;

      const kickBoost = 0.28 + stroke * agent.def.cruiseSpeed * 1.15;
      agent.position.y += kickBoost * dt;
      agent.position.x = THREE.MathUtils.clamp(agent.position.x + agent.forward.x * 0.22 * dt, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z + agent.forward.z * 0.22 * dt, -halfD, halfD);

      _desiredFwd.set(agent.forward.x * 0.45, 0.85, agent.forward.z * 0.45).normalize();
      agent.forward.lerp(_desiredFwd, 1 - Math.exp(-6 * dt)).normalize();
      _rightAxis.crossVectors(_tmpV1.set(0, 1, 0), agent.forward).normalize();
      agent.up.crossVectors(agent.forward, _rightAxis).normalize();

      if (agent.position.y >= waterY - frogTopClear || agent.stateTimer <= 0) {
        agent.position.y = Math.max(subH + 0.05, waterY - frogTopClear);
        agent.state = 'glide_descend';
        agent.stateTimer = randRange(3.5, 6.0);
      }
    } else if (agent.state === 'glide_descend') {
      agent.animPhase += dt * 3.0;
      agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, 0.15, 1 - Math.exp(-4 * dt));
      agent.position.y -= 0.26 * dt;
      agent.position.x = THREE.MathUtils.clamp(agent.position.x + agent.forward.x * 0.18 * dt, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z + agent.forward.z * 0.18 * dt, -halfD, halfD);

      _desiredFwd.set(agent.forward.x, -0.25, agent.forward.z).normalize();
      agent.forward.lerp(_desiredFwd, 1 - Math.exp(-5 * dt)).normalize();
      agent.up.lerp(_tmpV1.set(0, 1, 0), 1 - Math.exp(-5 * dt)).normalize();

      if (agent.position.y <= subH + 0.006) {
        agent.position.y = subH + 0.004;
        agent.state = 'rest_bottom';
        agent.stateTimer = randRange(4.5, 9.0);
      }
    } else {
      // 'rest_bottom'
      const maxVertStep = Math.max(0.25, agent.def.cruiseSpeed) * dt;
      agent.position.y += THREE.MathUtils.clamp(subH + 0.004 - agent.position.y, -maxVertStep, maxVertStep);
      sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
      agent.up.lerp(_desiredUp, 1 - Math.exp(-7 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();
      agent.animPhase += dt * 2.4;
      agent.animSpecial = THREE.MathUtils.lerp(agent.animSpecial, 0, 1 - Math.exp(-6 * dt));
      agent.animAmp = L * 0.02;

      if (agent.stateTimer <= 0 && waterY > subH + 0.35) {
        agent.forward.applyAxisAngle(agent.up, randRange(-1.2, 1.2));
        agent.state = 'frog_kick_ascend';
        agent.stateTimer = 4.5;
      }
    }
  }

  /**
   * Triggers startle response on a single agent away from `threatPoint`:
   * - Shrimp execute authentic rapid backward/upward tail-flick impulse (`startle_dart`)!
   * - Crabs/Crayfish raise claws & scuttle briskly toward shelter (`sidestep_retreat`)!
   * - Nearby fish execute a crisp evasive dart away from `threatPoint`!
   */
  triggerAgentStartle(agent: FaunaAgent, threatPoint: THREE.Vector3, waterY: number): void {
    if (!agent.activeInWater) return;

    _tmpV1.subVectors(agent.position, threatPoint);
    _tmpV1.y = 0;
    if (_tmpV1.lengthSq() < 1e-5) {
      _tmpV1.set(Math.cos(agent.seed * 6.28), 0, Math.sin(agent.seed * 6.28));
    }
    _tmpV1.normalize();

    if (agent.def.behaviorRole === 'shrimp') {
      // Authentic Caridean Escape Reaction (Caridoid Tail-Flick):
      // Ventral abdominal pitch-curl (`animSpecial = 1.0`) propels shrimp smoothly backward & upward (zero teleport!)
      agent.forward.set(-_tmpV1.x, 0, -_tmpV1.z).normalize();
      agent.velocity.set(
        _tmpV1.x * 1.45,
        Math.min(0.95, Math.max(0.32, (waterY - agent.position.y) * 0.65)),
        _tmpV1.z * 1.45
      );
      agent.state = 'startle_dart';
      agent.stateTimer = 0.85;
      agent.cooldownTimer = 1.6;
      agent.animSpecial = 1.0; // Full ventral abdominal curl!
    } else if (agent.def.behaviorRole === 'crab') {
      agent.state = 'sidestep_retreat';
      agent.stateTimer = 2.4;
      agent.cooldownTimer = 2.5;
      agent.animSpecial = 1.0; // Defensive raised chelae!
      agent.targetPos.copy(agent.position).addScaledVector(_tmpV1, 0.75);
    } else if (agent.category === 'fish') {
      agent.velocity.addScaledVector(_tmpV1, agent.def.cruiseSpeed * 1.15);
      const maxBurst = agent.def.cruiseSpeed * 1.95;
      const vLen = agent.velocity.length();
      if (vLen > maxBurst) {
        agent.velocity.multiplyScalar(maxBurst / vLen);
      }
      agent.cooldownTimer = 1.0;
    }
  }
}
