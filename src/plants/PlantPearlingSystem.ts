import * as THREE from 'three';
import type { TankSpec, WaterState } from '../types/aquarium';
import type { PlantBotanicalSpec } from './PlantCatalog';

export interface PearlingHostPlant {
  position: THREE.Vector3;
  worldNormal: THREE.Vector3;
  spec: PlantBotanicalSpec;
  scale: number;
  heightGrowthMul: number;
  bushGrowthMul: number;
  trimHeightFactor: number;
  phase: number;
  glueAnchor?: unknown;
  cachedLight?: number;
  nextLightQueryTime?: number;
}

interface OxygenPearlSlot {
  active: boolean;
  stage: 'cling' | 'rise';
  age: number;
  clingDuration: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  x: number;
  y: number;
  z: number;
  minRadius: number;
  maxRadius: number;
  riseSpeed: number;
  wobblePhase: number;
  wobbleFreq: number;
  wobbleAmp: number;
  plantPhase: number;
  swayWeight: number;
}

const MAX_PEARLING_BUBBLES = 180;
const LIGHT_QUERY_INTERVAL_SEC = 0.5;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const HIGH_PEARLING_IDS = new Set<string>([
  'riccia_fluitans',
  'micranthemum_umbrosum',
  'hc_cuba',
  'monte_carlo',
]);

const STRONG_PEARLING_IDS = new Set<string>([
  'hydrocotyle_tripartita',
  'limnophila_sessiliflora',
  'glossostigma',
  'utricularia_graminifolia',
  'rotala_green',
  'rotala_hra',
  'rotala_orange_juice',
  'rotala_colorata',
  'rotala_macrandra',
  'rotala_wallichii',
  'rotala_wallichii_red',
  'ludwigia_pantanal',
  'cabomba_aquatica',
  'myriophyllum_mattogrossense',
  'ceratopteris_thalictroides',
]);

export function getSpeciesPearlingAffinity(spec: PlantBotanicalSpec): number {
  if (spec.pearlingAffinity !== undefined) {
    return spec.pearlingAffinity;
  }
  if (HIGH_PEARLING_IDS.has(spec.id)) return 1.0;
  if (STRONG_PEARLING_IDS.has(spec.id)) return 0.86;
  if (
    spec.id.startsWith('anubias_') ||
    spec.archetype === 'creeping_carpet' ||
    spec.archetype === 'moss_cushion' ||
    spec.archetype === 'whorled_stem'
  ) {
    return 0.64;
  }
  return 0.48;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Single-draw-call GPU InstancedMesh system for photosynthetic oxygen pearling (水草光合吐泡):
 * 1) Nucleates sparkling O2 pearls on illuminated upper leaf tips (cling & swell 0.5–1.3s)
 * 2) Releases pearls into a gentle helical S-wave ascent that pops at waterSurfaceY - 0.03
 * Uses zero transmission pass (60 FPS friendly) and disables raycasting so clicks pass right through.
 */
export class PlantPearlingSystem {
  public readonly mesh: THREE.InstancedMesh;

  private readonly geometry: THREE.IcosahedronGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly alphaAttr: THREE.InstancedBufferAttribute;
  private readonly slots: OxygenPearlSlot[] = [];

  private readonly uLightDir = { value: new THREE.Vector3(0.16, 0.96, 0.22).normalize() };
  private readonly fallbackLightCache = new WeakMap<
    PearlingHostPlant,
    { light: number; nextTime: number }
  >();
  private spawnAccumulator = 0;
  private plantCursor = 0;

  private readonly _tmpMat = new THREE.Matrix4();
  private readonly _tmpPos = new THREE.Vector3();
  private readonly _tmpQuat = new THREE.Quaternion();
  private readonly _tmpScale = new THREE.Vector3();
  private readonly _tmpUp = new THREE.Vector3();

  constructor(capacity = MAX_PEARLING_BUBBLES) {
    this.geometry = new THREE.IcosahedronGeometry(1.0, 1);

    const alphaArray = new Float32Array(capacity);
    this.alphaAttr = new THREE.InstancedBufferAttribute(alphaArray, 1);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aPearlAlpha', this.alphaAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uLightDir: this.uLightDir,
      },
      vertexShader: /* glsl */ `
        attribute float aPearlAlpha;
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying float vAlpha;

        void main() {
          vAlpha = aPearlAlpha;
          mat4 instMat = mat4(1.0);
          #ifdef USE_INSTANCING
            instMat = instanceMatrix;
          #endif
          vec4 mvPos = modelViewMatrix * instMat * vec4(position, 1.0);
          vViewNormal = normalize(mat3(modelViewMatrix) * mat3(instMat) * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uLightDir;
        varying vec3 vViewNormal;
        varying vec3 vViewDir;
        varying float vAlpha;

        void main() {
          if (vAlpha <= 0.005) discard;

          vec3 N = normalize(vViewNormal);
          vec3 V = normalize(vViewDir);
          vec3 L = normalize((viewMatrix * vec4(uLightDir, 0.0)).xyz);

          float ndv = clamp(dot(N, V), 0.0, 1.0);
          // Crisp refractive air-water meniscus Fresnel rim
          float fresnel = pow(1.0 - ndv, 2.35);

          // Primary overhead WRGB pinpoint glint + subtle bottom internal reflection glint
          vec3 H = normalize(L + V);
          float specPrimary = pow(clamp(dot(N, H), 0.0, 1.0), 46.0);
          vec3 H2 = normalize(-L + V);
          float specBounce = pow(clamp(dot(N, H2), 0.0, 1.0), 18.0) * 0.38;

          vec3 coreTint = vec3(0.76, 0.95, 0.98);
          vec3 rimTint = vec3(0.94, 0.99, 1.0);
          vec3 col = mix(coreTint, rimTint, fresnel) + vec3(1.0) * (specPrimary * 1.35 + specBounce);

          float alpha = vAlpha * clamp(0.13 + fresnel * 0.78 + specPrimary * 0.95 + specBounce * 0.4, 0.0, 0.98);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, capacity);
    this.mesh.name = 'PlantOxygenPearlingBubbles';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    // Never intercept mouse raycasts intended for plants, substrate, or hardscape
    this.mesh.raycast = () => {};

    for (let i = 0; i < capacity; i++) {
      this.slots.push({
        active: false,
        stage: 'cling',
        age: 0,
        clingDuration: 0.85,
        anchorX: 0,
        anchorY: 0,
        anchorZ: 0,
        x: 0,
        y: 0,
        z: 0,
        minRadius: 0.0024,
        maxRadius: 0.0095,
        riseSpeed: 0.42,
        wobblePhase: 0,
        wobbleFreq: 5.5,
        wobbleAmp: 0.012,
        plantPhase: 0,
        swayWeight: 0.5,
      });
    }
  }

  public clear(): void {
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
    }
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.spawnAccumulator = 0;
  }

  public update(
    dt: number,
    elapsed: number,
    plants: readonly PearlingHostPlant[],
    waterState: WaterState,
    tankSpec: TankSpec,
    getLightAt: (pos: THREE.Vector3) => number,
    timeAcceleration: number
  ): void {
    const waterRatio = waterState.levelRatio ?? waterState.fillProgress ?? 0;
    const waterY = waterState.waterSurfaceY;

    if (waterY <= 0.25 || waterRatio <= 0.12 || plants.length === 0) {
      if (this.mesh.count > 0) {
        this.clear();
      }
      return;
    }

    const halfW = Math.max(0.1, tankSpec.width * 0.5 - 0.06);
    const halfD = Math.max(0.1, tankSpec.depth * 0.5 - 0.06);
    const popCeilingY = waterY - 0.03;
    const flow = waterState.flowStrength ?? 1.0;

    // 1. Nucleate new oxygen pearls on illuminated plants (light > 0.38, light queries throttled to 0.5s/plant)
    const growthBoost = timeAcceleration > 0 ? 1.35 : 1.0;
    const targetSpawnAttempts = clamp(plants.length * 0.28 * growthBoost, 8, 52) * dt;
    this.spawnAccumulator += targetSpawnAttempts;
    const attempts = Math.min(10, Math.floor(this.spawnAccumulator));
    this.spawnAccumulator -= attempts;

    if (attempts > 0) {
      let freeCursor = 0;
      for (let a = 0; a < attempts; a++) {
        // Find next inactive slot
        while (freeCursor < this.slots.length && this.slots[freeCursor].active) {
          freeCursor++;
        }
        if (freeCursor >= this.slots.length) break;

        // Sample plant across tank
        this.plantCursor = (this.plantCursor + 7) % plants.length;
        const host = plants[this.plantCursor];
        const affinity = getSpeciesPearlingAffinity(host.spec);

        const light = this.sampleThrottledPlantLight(host, elapsed, getLightAt);
        if (light <= 0.38) continue;

        const lightDrive = clamp((light - 0.38) / 0.62, 0, 1.35);
        if (Math.random() > lightDrive * affinity * 0.82) continue;

        // Compute upper leaf-tip crown nucleation coordinate
        const upBlend = host.glueAnchor ? 0.52 : host.spec.category === 'foreground' ? 0.38 : 0.85;
        this._tmpUp.copy(host.worldNormal).lerp(WORLD_UP, upBlend).normalize();

        const crownH =
          host.spec.maxHeight *
          (host.spec.category === 'background' ? 0.7 : 0.85) *
          host.scale *
          host.heightGrowthMul *
          host.trimHeightFactor;
        const crownR =
          host.spec.clumpRadius *
          0.56 *
          host.scale *
          host.bushGrowthMul *
          (0.65 + 0.35 * host.trimHeightFactor);

        const hFrac = 0.58 + 0.42 * Math.random();
        const rAngle = Math.random() * Math.PI * 2;
        const rDist = crownR * Math.sqrt(Math.random()) * (1.05 - 0.35 * hFrac);

        const px = clamp(
          host.position.x + this._tmpUp.x * crownH * hFrac + Math.cos(rAngle) * rDist,
          -halfW,
          halfW
        );
        const pz = clamp(
          host.position.z + this._tmpUp.z * crownH * hFrac + Math.sin(rAngle) * rDist,
          -halfD,
          halfD
        );
        const py = host.position.y + Math.max(0.03, this._tmpUp.y * crownH * hFrac);

        if (py >= popCeilingY - 0.04) continue;

        const slot = this.slots[freeCursor];
        slot.active = true;
        slot.stage = 'cling';
        slot.age = 0;
        slot.clingDuration = 0.55 + Math.random() * 0.8;
        slot.anchorX = px;
        slot.anchorY = py;
        slot.anchorZ = pz;
        slot.x = px;
        slot.y = py;
        slot.z = pz;
        // 0.4mm -> 1.8mm+ diameter in world units (1 unit = 100mm -> radius 0.0022 .. 0.0105)
        slot.minRadius = 0.0022;
        slot.maxRadius = (0.0072 + Math.random() * 0.0042) * (0.88 + 0.22 * affinity);
        slot.riseSpeed = 0.34 + (slot.maxRadius / 0.011) * 0.28 + Math.random() * 0.08;
        slot.wobblePhase = Math.random() * Math.PI * 2;
        slot.wobbleFreq = 4.6 + Math.random() * 3.2;
        slot.wobbleAmp = 0.008 + Math.random() * 0.009;
        slot.plantPhase = host.phase;
        slot.swayWeight = host.spec.flexibility * hFrac;
        freeCursor++;
      }
    }

    // 2. Step all active pearls and pack contiguous InstancedMesh transforms
    let activeCount = 0;
    const alphaArr = this.alphaAttr.array as Float32Array;

    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;

      s.age += dt;
      let radius = s.maxRadius;
      let alpha = 0.92;
      let squashY = 1.0;

      if (s.stage === 'cling') {
        // Stage A: Cling to swaying leaf tip and swell smoothly
        const t = clamp(s.age / s.clingDuration, 0, 1);
        const swell = Math.pow(t, 0.65);
        radius = s.minRadius + (s.maxRadius - s.minRadius) * swell;
        alpha = clamp(t * 3.2, 0.15, 0.94);

        const swayGate = flow * s.swayWeight;
        const w1 = Math.sin(elapsed * 1.25 + s.anchorX * 0.85 + s.anchorZ * 0.6 + s.plantPhase);
        const w2 = Math.cos(elapsed * 1.92 - s.anchorZ * 1.15 + s.anchorX * 0.45 + s.plantPhase * 1.37);
        s.x = clamp(s.anchorX + swayGate * w1 * 0.036, -halfW, halfW);
        s.z = clamp(s.anchorZ + swayGate * w2 * 0.025, -halfD, halfD);
        s.y = s.anchorY;

        if (s.age >= s.clingDuration) {
          s.stage = 'rise';
          s.age = 0;
          s.anchorX = s.x;
          s.anchorZ = s.z;
        }
      } else {
        // Stage B: Detach and float upward along helical S-wave + gentle water-current drift
        const accel = clamp(s.age * 2.6, 0.25, 1.0);
        s.y += s.riseSpeed * accel * dt;

        if (s.y >= popCeilingY) {
          s.active = false;
          continue;
        }

        const driftX = flow * 0.032 * s.age;
        const driftZ = flow * 0.012 * Math.sin(s.plantPhase) * s.age;
        const helixX = Math.sin(s.age * s.wobbleFreq + s.wobblePhase) * s.wobbleAmp;
        const helixZ = Math.cos(s.age * s.wobbleFreq * 0.88 + s.wobblePhase) * s.wobbleAmp;

        s.x = clamp(s.anchorX + driftX + helixX, -halfW, halfW);
        s.z = clamp(s.anchorZ + driftZ + helixZ, -halfD, halfD);

        // Slight oblate flattening while rising + smooth surface pop fade
        squashY = 0.88;
        const distToTop = popCeilingY - s.y;
        alpha = distToTop < 0.07 ? clamp(distToTop / 0.07, 0, 1) * 0.94 : 0.94;
      }

      this._tmpPos.set(s.x, s.y, s.z);
      this._tmpScale.set(radius * (2 - squashY), radius * squashY, radius * (2 - squashY));
      this._tmpMat.compose(this._tmpPos, this._tmpQuat, this._tmpScale);

      this.mesh.setMatrixAt(activeCount, this._tmpMat);
      alphaArr[activeCount] = alpha;
      activeCount++;
    }

    this.mesh.count = activeCount;
    this.mesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  private sampleThrottledPlantLight(
    host: PearlingHostPlant,
    elapsed: number,
    getLightAt: (pos: THREE.Vector3) => number
  ): number {
    if (host.cachedLight !== undefined && host.nextLightQueryTime !== undefined) {
      if (elapsed >= host.nextLightQueryTime) {
        const raw = getLightAt(host.position);
        host.cachedLight = Number.isFinite(raw) ? raw : 0.85;
        host.nextLightQueryTime = elapsed + LIGHT_QUERY_INTERVAL_SEC;
      }
      return host.cachedLight;
    }

    let entry = this.fallbackLightCache.get(host);
    if (!entry || elapsed >= entry.nextTime) {
      const raw = getLightAt(host.position);
      const val = Number.isFinite(raw) ? raw : 0.85;
      if (entry) {
        entry.light = val;
        entry.nextTime = elapsed + LIGHT_QUERY_INTERVAL_SEC;
      } else {
        entry = { light: val, nextTime: elapsed + LIGHT_QUERY_INTERVAL_SEC };
        this.fallbackLightCache.set(host, entry);
      }
    }
    return entry.light;
  }

  public dispose(): void {
    this.clear();
    this.geometry.dispose();
    this.material.dispose();
    this.mesh.dispose();
  }
}
