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

  /** True when water level is high enough for this creature to be active */
  activeInWater: boolean;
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
  return def.bodyLength * scale * (0.74 + swordBonus + veilBonus + antennaBonus + spiderCrabBonus) + 0.11;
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
    const clampedDt = Math.min(dt, 0.05);
    if (clampedDt <= 0 || agents.length === 0) return;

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
        // Clamp cleanly into newly filled water column without ever breaching waterY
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
    const maxSpeed = targetSpeed * 1.38;
    if (speed > maxSpeed) {
      agent.velocity.multiplyScalar(maxSpeed / speed);
    } else if (speed < minSpeed && speed > 1e-4) {
      agent.velocity.multiplyScalar(minSpeed / speed);
    } else if (speed <= 1e-4) {
      agent.velocity.copy(agent.forward).multiplyScalar(minSpeed);
    }

    agent.position.addScaledVector(agent.velocity, dt);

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
    agent.position.y = Math.min(waterY - 0.08, subH + 0.008);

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
      const landDist = agent.targetNormal.y > 0.55 ? 0.08 : Math.max(0.12, L * agent.scale * 0.58);
      if (dist < landDist || agent.stateTimer <= 0) {
        agent.position.copy(agent.targetPos);
        agent.velocity.set(0, 0, 0);
        agent.state = agent.targetNormal.y > 0.55 ? 'perch_hardscape' : 'perch_glass';
        agent.up.copy(agent.targetNormal);
        // Project forward onto surface tangent plane
        agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
        if (agent.forward.lengthSq() < 1e-4) agent.forward.set(0, 1, 0).cross(agent.up);
        agent.forward.normalize();
        agent.stateTimer = randRange(3.2, 6.8);
      } else {
        const speed = agent.def.cruiseSpeed * 1.25;
        agent.velocity.copy(_tmpV1).divideScalar(dist).multiplyScalar(speed);
        agent.position.addScaledVector(agent.velocity, dt);
        const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
        agent.position.y = THREE.MathUtils.clamp(
          agent.position.y,
          subH + 0.04,
          Math.max(subH + 0.06, waterY - wallClear * 0.65)
        );
        // If transferring to hardscape, stay strictly inside safeHalfW/D; if approaching glass, clamp tangent axis!
        if (agent.targetNormal.y > 0.55) {
          agent.position.x = THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW);
          agent.position.z = THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD);
        } else if (agent.glassWall === 'front' || agent.glassWall === 'back') {
          agent.position.x = THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW);
          agent.position.z = THREE.MathUtils.clamp(agent.position.z, -glassFlushD, glassFlushD);
        } else {
          agent.position.x = THREE.MathUtils.clamp(agent.position.x, -glassFlushW, glassFlushW);
          agent.position.z = THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD);
        }
        agent.forward.lerp(_tmpV1.normalize(), 1 - Math.exp(-10 * dt)).normalize();
        agent.up.lerp(_tmpV2.set(0, 1, 0), 1 - Math.exp(-8 * dt)).normalize();
        agent.animPhase += dt * 16.0;
        agent.animAmp = L * 0.075;
      }
      return;
    }

    // Perching & rasping algae on glass wall or hardscape rock/driftwood!
    agent.up.lerp(agent.targetNormal, 1 - Math.exp(-10 * dt)).normalize();
    agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
    if (agent.forward.lengthSq() < 1e-4) agent.forward.set(0, 1, 0);
    agent.forward.normalize();

    // Small rhythmic algae-rasping micro-scoot forward along perch plane
    const raspPulse = Math.max(0, Math.sin(agent.animPhase * 0.6));
    agent.position.addScaledVector(agent.forward, raspPulse * 0.04 * dt);
    const subH = ctx.getSubstrateHeightAt(
      THREE.MathUtils.clamp(agent.position.x, -safeHalfW, safeHalfW),
      THREE.MathUtils.clamp(agent.position.z, -safeHalfD, safeHalfD)
    );
    const maxPerchY = Math.max(subH + 0.08, waterY - wallClear * 0.85);
    const minPerchY = Math.min(maxPerchY, subH + Math.max(0.05, L * 0.45));
    agent.position.y = THREE.MathUtils.clamp(agent.position.y, minPerchY, maxPerchY);

    if (agent.state === 'perch_glass') {
      // Keep nose & tail strictly inside perpendicular corner glass walls!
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
    agent.animAmp = L * 0.022;

    if (agent.stateTimer <= 0) {
      // Choose next dart destination: 55% hardscape perch, 45% inner glass wall!
      if (
        Math.random() < 0.55 &&
        findHardscapePerch(obstacles, tank, waterY, wallClear, agent.targetPos, agent.targetNormal)
      ) {
        agent.state = 'dart_transfer';
        agent.stateTimer = 2.6;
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
        agent.stateTimer = 2.8;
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

    // 2) Execute rapid backward-and-upward Tail-Flick Startle Impulse!
    if (agent.state === 'startle_dart') {
      // Water drag decelerates burst smoothly into a gentle downward settling drift
      agent.velocity.multiplyScalar(Math.exp(-3.4 * dt));
      agent.velocity.y -= 0.72 * dt; // negative buoyancy settling glide
      agent.position.addScaledVector(agent.velocity, dt);

      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
      const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      const maxY = Math.max(subH + 0.05, waterY - 0.08);
      if (agent.position.y > maxY) {
        agent.position.y = maxY;
        agent.velocity.y = -0.15;
      }

      // Abdominal tail-curl snaps tightly at start of flick, then uncurls during drift
      agent.animSpecial = Math.max(0, agent.animSpecial - dt * 1.9);
      agent.animPhase += dt * 18.0;
      agent.animAmp = 0.85;
      agent.up.lerp(_tmpV2.set(0, 1, 0), 1 - Math.exp(-8 * dt)).normalize();

      if (agent.position.y <= subH + 0.008 || agent.stateTimer <= 0) {
        agent.position.y = subH + 0.004;
        agent.velocity.set(0, 0, 0);
        agent.animSpecial = 0;
        agent.state = 'graze_substrate';
        agent.stateTimer = randRange(3.0, 6.5);
      }
      return;
    }

    // 3) Gentle Swim-Hop between substrate and rock/driftwood perches
    if (agent.state === 'swim_hop') {
      _tmpV1.subVectors(agent.targetPos, agent.position);
      const dist = _tmpV1.length();
      if (dist < 0.05 || agent.stateTimer <= 0) {
        agent.position.copy(agent.targetPos);
        agent.velocity.set(0, 0, 0);
        agent.state = agent.targetPos.y > ctx.getSubstrateHeightAt(agent.position.x, agent.position.z) + 0.04
          ? 'perch_hardscape'
          : 'graze_substrate';
        agent.stateTimer = randRange(4.0, 8.0);
      } else {
        const hopSpeed = agent.def.cruiseSpeed * 1.15;
        _tmpV1.divideScalar(dist);
        agent.velocity.copy(_tmpV1).multiplyScalar(hopSpeed);
        agent.velocity.y += Math.sin((agent.stateTimer / 2.2) * Math.PI) * 0.14;
        agent.position.addScaledVector(agent.velocity, dt);
        agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
        agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
        agent.position.y = Math.min(waterY - 0.1, agent.position.y);

        _tmpV2.set(_tmpV1.x, 0, _tmpV1.z);
        if (_tmpV2.lengthSq() > 1e-4) {
          agent.forward.lerp(_tmpV2.normalize(), 1 - Math.exp(-8 * dt)).normalize();
        }
        agent.up.lerp(_tmpV3.set(0, 1, 0), 1 - Math.exp(-8 * dt)).normalize();
        agent.animPhase += dt * 12.0;
        agent.animAmp = 0.65;
        agent.animSpecial = 0.15;
      }
      return;
    }

    // 4) Substrate Grazing or Hardscape Perching
    if (agent.state === 'perch_hardscape') {
      agent.up.lerp(agent.targetNormal, 1 - Math.exp(-8 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
      if (agent.forward.lengthSq() < 1e-4) agent.forward.set(0, 0, 1);
      agent.forward.normalize();

      // Tiny grazing micro-steps & rapid rhythmic feeding pereiopods
      agent.position.addScaledVector(agent.forward, 0.018 * dt);
      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -halfD, halfD);
      agent.animPhase += dt * 9.5;
      agent.animAmp = 0.52;
      agent.animSpecial = 0;
    } else {
      // 'graze_substrate'
      const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
      agent.position.y = subH + 0.003;
      sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
      agent.up.lerp(_desiredUp, 1 - Math.exp(-8 * dt)).normalize();

      // Slow benthic walk along substrate
      const walkSpeed = agent.def.cruiseSpeed * 0.24;
      agent.position.x = THREE.MathUtils.clamp(agent.position.x + agent.forward.x * walkSpeed * dt, -halfW, halfW);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z + agent.forward.z * walkSpeed * dt, -halfD, halfD);
      agent.position.y = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z) + 0.003;

      // Keep forward tangent to slope and gently wander heading
      const yawDrift = Math.sin(agent.animPhase * 0.22 + agent.seed) * 0.45 * dt;
      agent.forward.applyAxisAngle(agent.up, yawDrift);
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();

      agent.animPhase += dt * 8.5;
      agent.animAmp = 0.58;
      agent.animSpecial = 0;
    }

    if (agent.stateTimer <= 0) {
      if (
        Math.random() < 0.58 &&
        findHardscapePerch(obstacles, tank, waterY, wallClear, agent.targetPos, agent.targetNormal)
      ) {
        agent.state = 'swim_hop';
        agent.stateTimer = 2.4;
      } else {
        const tx = randRange(-halfW, halfW);
        const tz = randRange(-halfD, halfD);
        agent.targetPos.set(tx, ctx.getSubstrateHeightAt(tx, tz) + 0.003, tz);
        agent.targetNormal.set(0, 1, 0);
        agent.state = 'swim_hop';
        agent.stateTimer = 2.2;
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

    // Align cleanly to 3D substrate slope normal!
    const subH = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z);
    agent.position.y = subH + 0.002;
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
   * ORNAMENTAL SNAILS: Inner Glass Walls (Perpendicular to Glass Normal!) & Rocks
   * ======================================================================== */
  private updateSnail(
    agent: FaunaAgent,
    ctx: AquariumContext,
    tank: TankSpec,
    waterY: number,
    obstacles: HardscapeObstacle[],
    dt: number
  ): void {
    const L = agent.def.bodyLength;
    const halfW = tank.width * 0.5;
    const halfD = tank.depth * 0.5;
    const wallEps = Math.max(0.024, L * 0.12); // Foot sole flush inside inner glass plane with zero whorl clip!
    const crawlSpeed = agent.def.cruiseSpeed;

    // Rabbit snail (橙兔螺) is heavy-shelled benthic substrate crawler; other 6 snails love glass walls & rocks!
    if (agent.def.id === 'orange_rabbit_snail' && agent.state === 'crawl_glass') {
      agent.state = 'crawl_substrate';
    }

    if (agent.state === 'crawl_glass') {
      const wall = agent.glassWall;
      const normal = WALL_NORMALS[wall];
      agent.up.copy(normal);

      // Project heading strictly onto the 2D glass wall plane!
      agent.forward.addScaledVector(normal, -agent.forward.dot(normal));
      if (agent.forward.lengthSq() < 1e-5) {
        agent.forward.set(0, 1, 0);
      }
      agent.forward.normalize();

      // Gentle gastropod grazing curve along the glass wall
      const curveRate = Math.sin(agent.animPhase * 0.18 + agent.seed) * 0.28 * dt;
      agent.forward.applyAxisAngle(normal, curveRate).normalize();

      agent.position.addScaledVector(agent.forward, crawlSpeed * dt);

      // Pin strictly onto inner glass plane
      if (wall === 'front') agent.position.z = halfD - wallEps;
      else if (wall === 'back') agent.position.z = -halfD + wallEps;
      else if (wall === 'left') agent.position.x = -halfW + wallEps;
      else if (wall === 'right') agent.position.x = halfW - wallEps;

      const subH = ctx.getSubstrateHeightAt(
        THREE.MathUtils.clamp(agent.position.x, -halfW + 0.05, halfW - 0.05),
        THREE.MathUtils.clamp(agent.position.z, -halfD + 0.05, halfD - 0.05)
      );
      const minWallY = subH + L * 0.45;
      const maxWallY = Math.max(minWallY + 0.04, waterY - (L * agent.scale * 0.78 + 0.08));

      // Turn smoothly below waterline or transition onto substrate / adjacent glass corner!
      if (agent.position.y > maxWallY) {
        agent.position.y = maxWallY;
        // Turn downward/horizontally along glass so snail stays submerged
        agent.forward.y = -Math.abs(agent.forward.y) - 0.35;
        agent.forward.addScaledVector(normal, -agent.forward.dot(normal)).normalize();
      } else if (agent.position.y < minWallY) {
        agent.position.y = subH + 0.002;
        if (Math.random() < 0.45) {
          // Step inward by body radius when rotating from vertical glass onto horizontal substrate!
          agent.state = 'crawl_substrate';
          agent.position.addScaledVector(normal, L * agent.scale * 0.68 + 0.11);
          agent.up.set(0, 1, 0);
          agent.forward.copy(normal).normalize();
          agent.stateTimer = randRange(8.0, 16.0);
        } else {
          agent.forward.y = Math.abs(agent.forward.y) + 0.35;
          agent.forward.addScaledVector(normal, -agent.forward.dot(normal)).normalize();
        }
      }

      // Corner wrap between adjacent glass walls before shell/tentacles reach perpendicular glass!
      const tangentClear = L * agent.scale * 0.65 + 0.08;
      const cornerLimX = Math.max(0.04, halfW - tangentClear);
      const cornerLimZ = Math.max(0.04, halfD - tangentClear);
      if ((wall === 'front' || wall === 'back') && Math.abs(agent.position.x) >= cornerLimX) {
        const toRight = agent.position.x > 0;
        agent.glassWall = toRight ? 'right' : 'left';
        agent.up.copy(WALL_NORMALS[agent.glassWall]);
        agent.position.x = toRight ? halfW - wallEps : -halfW + wallEps;
        agent.position.z = wall === 'front' ? cornerLimZ : -cornerLimZ;
        agent.forward.set(0, agent.forward.y * 0.5, wall === 'front' ? -0.85 : 0.85).normalize();
      } else if ((wall === 'left' || wall === 'right') && Math.abs(agent.position.z) >= cornerLimZ) {
        const toFront = agent.position.z > 0;
        agent.glassWall = toFront ? 'front' : 'back';
        agent.up.copy(WALL_NORMALS[agent.glassWall]);
        agent.position.z = toFront ? halfD - wallEps : -halfD + wallEps;
        agent.position.x = wall === 'left' ? cornerLimX : -cornerLimX;
        agent.forward.set(wall === 'left' ? 0.85 : -0.85, agent.forward.y * 0.5, 0).normalize();
      }
    } else if (agent.state === 'crawl_rock') {
      const rockClear = getHorizontalWallClearance(agent.def, agent.scale);
      agent.up.lerp(agent.targetNormal, 1 - Math.exp(-5 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
      if (agent.forward.lengthSq() < 1e-5) agent.forward.set(1, 0, 0);
      agent.forward.normalize();

      agent.forward.applyAxisAngle(agent.up, Math.sin(agent.animPhase * 0.2 + agent.seed) * 0.3 * dt);
      agent.position.addScaledVector(agent.forward, crawlSpeed * 0.7 * dt);
      agent.position.x = THREE.MathUtils.clamp(agent.position.x, -(halfW - rockClear), halfW - rockClear);
      agent.position.z = THREE.MathUtils.clamp(agent.position.z, -(halfD - rockClear), halfD - rockClear);
      agent.position.y = Math.min(waterY - (L * 0.7 + 0.08), agent.position.y);

      if (agent.stateTimer <= 0) {
        agent.state = 'crawl_substrate';
        agent.stateTimer = randRange(8.0, 15.0);
      }
    } else {
      // 'crawl_substrate': slow gastropod glide along sculpted substrate border, climbing onto glass or rocks!
      const subClear = L * agent.scale * 0.65 + 0.1;
      sampleSubstrateNormal(ctx, agent.position.x, agent.position.z, _desiredUp);
      agent.up.lerp(_desiredUp, 1 - Math.exp(-6 * dt)).normalize();
      agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up));
      if (agent.forward.lengthSq() < 1e-5) agent.forward.set(0, 0, 1);
      agent.forward.normalize();

      agent.forward.applyAxisAngle(agent.up, Math.sin(agent.animPhase * 0.15 + agent.seed) * 0.25 * dt);
      agent.position.addScaledVector(agent.forward, crawlSpeed * dt);

      const limX = Math.max(0.04, halfW - subClear);
      const limZ = Math.max(0.04, halfD - subClear);
      let hitWall: GlassWallId | null = null;
      if (agent.position.z >= limZ) {
        agent.position.z = limZ;
        hitWall = 'front';
      } else if (agent.position.z <= -limZ) {
        agent.position.z = -limZ;
        hitWall = 'back';
      } else if (agent.position.x <= -limX) {
        agent.position.x = -limX;
        hitWall = 'left';
      } else if (agent.position.x >= limX) {
        agent.position.x = limX;
        hitWall = 'right';
      }

      agent.position.y = ctx.getSubstrateHeightAt(agent.position.x, agent.position.z) + 0.002;

      if (hitWall && agent.def.id !== 'orange_rabbit_snail') {
        // Climb seamlessly up the inner glass wall!
        agent.state = 'crawl_glass';
        agent.glassWall = hitWall;
        if (hitWall === 'front') agent.position.z = halfD - wallEps;
        else if (hitWall === 'back') agent.position.z = -halfD + wallEps;
        else if (hitWall === 'left') agent.position.x = -halfW + wallEps;
        else agent.position.x = halfW - wallEps;
        agent.up.copy(WALL_NORMALS[hitWall]);
        agent.forward.set(randRange(-0.35, 0.35), 0.92, 0);
        agent.forward.addScaledVector(agent.up, -agent.forward.dot(agent.up)).normalize();
        agent.stateTimer = randRange(12.0, 25.0);
      } else if (hitWall) {
        // Heavy Rabbit Snail turns smoothly inward along substrate border
        agent.forward.copy(WALL_NORMALS[hitWall]).addScaledVector(_tmpV1.set(randRange(-0.4, 0.4), 0, randRange(-0.4, 0.4)), 1).normalize();
      } else if (
        agent.stateTimer <= 0 &&
        obstacles.length > 0 &&
        agent.def.id !== 'orange_rabbit_snail'
      ) {
        // Check if near any rock obstacle to transition onto rock surface
        for (const obs of obstacles) {
          if (obs.position.distanceToSquared(agent.position) < (obs.radius + 0.35) ** 2) {
            if (findHardscapePerch([obs], tank, waterY, subClear, _tmpV1, agent.targetNormal)) {
              agent.position.copy(_tmpV1);
              agent.state = 'crawl_rock';
              agent.stateTimer = randRange(10.0, 18.0);
              break;
            }
          }
        }
        if (agent.state === 'crawl_substrate') {
          agent.stateTimer = randRange(8.0, 14.0);
        }
      }
    }

    agent.animPhase += dt * 3.8;
    agent.animAmp = L * 0.05;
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
      agent.position.y = subH + 0.004;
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
      // Caridean shrimp startle tail-flick: snaps abdomen curl (`animSpecial = 1.0`)
      // and rockets BACKWARD (-forward) and UPWARD!
      // Face threat slightly so backward tail-flick propels shrimp away from threatPoint!
      agent.forward.set(-_tmpV1.x, 0, -_tmpV1.z).normalize();
      agent.velocity.set(
        _tmpV1.x * 1.95,
        Math.min(1.35, Math.max(0.45, (waterY - agent.position.y) * 0.9)),
        _tmpV1.z * 1.95
      );
      agent.state = 'startle_dart';
      agent.stateTimer = 0.85;
      agent.cooldownTimer = 1.6;
      agent.animSpecial = 1.0; // Full abdominal tail-curl!
    } else if (agent.def.behaviorRole === 'crab') {
      agent.state = 'sidestep_retreat';
      agent.stateTimer = 2.4;
      agent.cooldownTimer = 2.5;
      agent.animSpecial = 1.0; // Defensive raised chelae!
      agent.targetPos.copy(agent.position).addScaledVector(_tmpV1, 0.75);
    } else if (agent.category === 'fish') {
      agent.velocity.addScaledVector(_tmpV1, agent.def.cruiseSpeed * 1.4);
      agent.cooldownTimer = 1.0;
    }
  }
}
