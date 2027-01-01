import * as THREE from 'three';
import type {
  ShovelAction,
  SlopePresetId,
  SubstrateTypeId,
  TankSpec,
} from '../types/aquarium';
import {
  applyWetSubmergedShader,
  fbm3,
  getSubstrateTextureBundle,
  mulberry32,
  noise3,
} from './ProceduralTextures';

const SEG_X = 112;
const SEG_Z = 76;
const COLS = SEG_X + 1; // 113
const ROWS = SEG_Z + 1; // 77
const SKIRT_LAYERS = 5; // 6 horizontal rows: subtle top chamfer lip down to y=FLOOR_Y
const WALL_INSET = 0.004; // Avoid Z-fighting against inner tank glass at +-W/2, +-D/2
const FLOOR_Y = 0.003;
const MAX_GRANULES = 2000;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface GranuleTypeProfile {
  baseCount: number;
  minRadius: number;
  maxRadius: number;
  squashYMin: number;
  squashYMax: number;
  embedRatio: number; // Center Y offset relative to surface: +embedRatio * radiusY
  geometryKind: 'smooth_pellet' | 'angular_grit';
  roughness: number;
  wetRoughnessScale: number;
  minWetRoughness: number;
  envMapIntensity: number;
  palette: Array<[number, number, number]>;
}

const GRANULE_PROFILES: Record<SubstrateTypeId, GranuleTypeProfile> = {
  aqua_soil: {
    baseCount: 2000,
    minRadius: 0.017,
    maxRadius: 0.029,
    squashYMin: 0.78,
    squashYMax: 0.96,
    embedRatio: 0.24,
    geometryKind: 'smooth_pellet',
    roughness: 0.93,
    wetRoughnessScale: 0.90,
    minWetRoughness: 0.78,
    envMapIntensity: 0.32,
    palette: [
      [0.165, 0.138, 0.118],
      [0.212, 0.174, 0.146],
      [0.138, 0.116, 0.101],
      [0.248, 0.198, 0.162],
      [0.184, 0.152, 0.131],
    ],
  },
  pebbles: {
    baseCount: 1400,
    minRadius: 0.042,
    maxRadius: 0.095,
    squashYMin: 0.44,
    squashYMax: 0.64,
    embedRatio: 0.18,
    geometryKind: 'smooth_pellet',
    roughness: 0.74,
    wetRoughnessScale: 0.52,
    minWetRoughness: 0.26,
    envMapIntensity: 0.72,
    palette: [
      [0.34, 0.36, 0.38], // Slate river stone
      [0.58, 0.48, 0.37], // Warm ochre sandstone
      [0.68, 0.65, 0.59], // Cream quartz cobble
      [0.43, 0.45, 0.40], // Olive greywacke
      [0.50, 0.36, 0.30], // Terracotta porphyry
      [0.25, 0.25, 0.27], // Dark river basalt
    ],
  },
  lava_grit: {
    baseCount: 1600,
    minRadius: 0.022,
    maxRadius: 0.048,
    squashYMin: 0.68,
    squashYMax: 0.95,
    embedRatio: 0.20,
    geometryKind: 'angular_grit',
    roughness: 0.95,
    wetRoughnessScale: 0.88,
    minWetRoughness: 0.74,
    envMapIntensity: 0.36,
    palette: [
      [0.15, 0.12, 0.12],
      [0.34, 0.15, 0.12],
      [0.24, 0.13, 0.11],
      [0.42, 0.19, 0.15],
      [0.12, 0.10, 0.11],
    ],
  },
  stream_sand: {
    baseCount: 550,
    minRadius: 0.014,
    maxRadius: 0.038,
    squashYMin: 0.48,
    squashYMax: 0.72,
    embedRatio: 0.16,
    geometryKind: 'smooth_pellet',
    roughness: 0.82,
    wetRoughnessScale: 0.76,
    minWetRoughness: 0.54,
    envMapIntensity: 0.46,
    palette: [
      [0.72, 0.60, 0.43],
      [0.84, 0.79, 0.69],
      [0.56, 0.45, 0.32],
      [0.33, 0.30, 0.27],
      [0.68, 0.48, 0.33],
    ],
  },
  cosmetic_sand: {
    baseCount: 450,
    minRadius: 0.012,
    maxRadius: 0.026,
    squashYMin: 0.52,
    squashYMax: 0.76,
    embedRatio: 0.15,
    geometryKind: 'smooth_pellet',
    roughness: 0.78,
    wetRoughnessScale: 0.76,
    minWetRoughness: 0.52,
    envMapIntensity: 0.50,
    palette: [
      [0.92, 0.89, 0.83],
      [0.97, 0.96, 0.92],
      [0.83, 0.78, 0.69],
      [0.88, 0.84, 0.76],
    ],
  },
};

/**
 * Builds an ultra-lean 12-triangle organic 3D granule polyhedron (bicapped triangular antiprism):
 * - 'smooth_pellet' (8 shared verts, 12 smooth-shaded tris): reads 100% identically to rounded clay pellets / cobbles at 3-15mm
 * - 'angular_grit' (36 non-indexed verts, 12 crisp faceted tris): angular craggy volcanic scoria fragment
 */
function buildGranuleGeometry(kind: 'smooth_pellet' | 'angular_grit'): THREE.BufferGeometry {
  const latY = 0.38;
  const latR = Math.sqrt(1.0 - latY * latY);
  const rawVerts: Array<[number, number, number]> = [
    [0, 1, 0],
    [latR, latY, 0],
    [latR * Math.cos((Math.PI * 2) / 3), latY, latR * Math.sin((Math.PI * 2) / 3)],
    [latR * Math.cos((Math.PI * 4) / 3), latY, latR * Math.sin((Math.PI * 4) / 3)],
    [latR * Math.cos(Math.PI / 3), -latY, latR * Math.sin(Math.PI / 3)],
    [-latR, -latY, 0],
    [latR * Math.cos((Math.PI * 5) / 3), -latY, latR * Math.sin((Math.PI * 5) / 3)],
    [0, -1, 0],
  ];

  // Outward counter-clockwise winding across all 12 spherical triangles (signedVolume > 0)
  const triIndices = [
    // Top cap (3)
    0, 1, 3,
    0, 3, 2,
    0, 2, 1,
    // Equatorial antiprism belt (6)
    1, 2, 4,
    2, 3, 5,
    3, 1, 6,
    1, 4, 6,
    2, 5, 4,
    3, 6, 5,
    // Bottom cap (3)
    7, 4, 5,
    7, 5, 6,
    7, 6, 4,
  ];

  const vCount = rawVerts.length;
  const posArr = new Float32Array(vCount * 3);
  const colArr = new Float32Array(vCount * 3);
  const seed = kind === 'angular_grit' ? 911 : 547;
  const warpAmp = kind === 'angular_grit' ? 0.34 : 0.16;

  for (let i = 0; i < vCount; i++) {
    const [nx, ny, nz] = rawVerts[i];
    const lump = (1.0 - warpAmp * 0.5) + warpAmp * noise3(nx * 2.2 + 1.3, ny * 2.2 + 3.7, nz * 2.2 - 2.2, seed);
    posArr[i * 3] = nx * lump;
    posArr[i * 3 + 1] = ny * lump;
    posArr[i * 3 + 2] = nz * lump;

    // Gentle underside self-shadow AO so embedded granules nestle richly into soil crevices
    const ao = clamp(0.75 + (ny * 0.5 + 0.5) * 0.33, 0.62, 1.06);
    colArr[i * 3] = ao;
    colArr[i * 3 + 1] = ao;
    colArr[i * 3 + 2] = ao;
  }

  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  indexed.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  indexed.setIndex(triIndices);

  if (kind === 'angular_grit') {
    const faceted = indexed.toNonIndexed();
    indexed.dispose();
    faceted.computeVertexNormals();
    return faceted;
  }

  indexed.computeVertexNormals();
  return indexed;
}

export class SubstrateSystem {
  public readonly group: THREE.Group;
  public readonly topMesh: THREE.Mesh;
  public readonly skirtMesh: THREE.Mesh;

  private tankSpec: TankSpec;
  private substrateType: SubstrateTypeId = 'aqua_soil';
  private readonly heights: Float32Array;
  private readonly scratchSmooth: Float32Array;

  private readonly topGeometry: THREE.BufferGeometry;
  private readonly skirtGeometry: THREE.BufferGeometry;
  private readonly materials = new Map<SubstrateTypeId, THREE.MeshStandardMaterial>();

  /** 3D surface pellets / pebbles / volcanic gravel (single-draw-call InstancedMesh!) */
  private readonly smoothPelletGeom: THREE.BufferGeometry;
  private readonly angularGritGeom: THREE.BufferGeometry;
  private readonly granuleMaterials = new Map<SubstrateTypeId, THREE.MeshStandardMaterial>();
  private readonly granuleMesh: THREE.InstancedMesh;
  private activeGranuleCount = 0;
  private lastWetRatio = -1;

  // Precomputed normalized granule placement & 3x3 scaled-rotation basis for O(1) height sync
  private readonly granU = new Float32Array(MAX_GRANULES);
  private readonly granV = new Float32Array(MAX_GRANULES);
  private readonly granRadiusXZ = new Float32Array(MAX_GRANULES);
  private readonly granEmbedY = new Float32Array(MAX_GRANULES);
  private readonly granBasis = new Float32Array(MAX_GRANULES * 9);
  private readonly granWorldX = new Float32Array(MAX_GRANULES);
  private readonly granWorldZ = new Float32Array(MAX_GRANULES);

  /** Number of skirt perimeter columns: front (COLS) + right (ROWS) + back (COLS) + left (ROWS) */
  private readonly perimeterCount = (COLS + ROWS) * 2;

  constructor(initialSpec: TankSpec, initialType: SubstrateTypeId = 'aqua_soil') {
    this.tankSpec = initialSpec;
    this.substrateType = initialType;
    this.heights = new Float32Array(COLS * ROWS);
    this.scratchSmooth = new Float32Array(COLS * ROWS);

    this.group = new THREE.Group();
    this.group.name = 'substrate-system';

    this.topGeometry = this.createTopGeometry();
    this.skirtGeometry = this.createSkirtGeometry();
    this.smoothPelletGeom = buildGranuleGeometry('smooth_pellet');
    this.angularGritGeom = buildGranuleGeometry('angular_grit');

    const mat = this.getOrCreateMaterial(this.substrateType);

    this.topMesh = new THREE.Mesh(this.topGeometry, mat);
    this.topMesh.name = 'substrate-top-surface';
    this.topMesh.receiveShadow = true;
    this.topMesh.castShadow = false;
    this.topMesh.userData = {
      kind: 'substrate',
      surface: 'substrate',
    };

    this.skirtMesh = new THREE.Mesh(this.skirtGeometry, mat);
    this.skirtMesh.name = 'substrate-cross-section-skirts';
    this.skirtMesh.receiveShadow = true;
    this.skirtMesh.castShadow = false;
    this.skirtMesh.userData = {
      kind: 'substrate_skirt',
      surface: 'substrate',
    };

    const granMat = this.getOrCreateGranuleMaterial(this.substrateType);
    this.granuleMesh = new THREE.InstancedMesh(this.smoothPelletGeom, granMat, MAX_GRANULES);
    this.granuleMesh.name = 'substrate-3d-granules';
    this.granuleMesh.castShadow = false;
    this.granuleMesh.receiveShadow = true;
    this.granuleMesh.frustumCulled = false;
    // Disable pointer raycasting on 3,400 micro-pellets so Shovel/Plant clicks hit topMesh in O(1)
    this.granuleMesh.raycast = () => {};

    this.group.add(this.topMesh);
    this.group.add(this.skirtMesh);
    this.group.add(this.granuleMesh);

    this.rebuildGranuleLayout();
    this.applySlopePreset('front_low_back_high');
    this.syncMaterialTiling();
  }

  public get cols(): number {
    return COLS;
  }

  public get rows(): number {
    return ROWS;
  }

  public getHeightBounds(): [number, number] {
    const minH = 0.08;
    const maxH = Math.max(0.26, 0.65 * this.tankSpec.height);
    return [minH, maxH];
  }

  public getSubstrateType(): SubstrateTypeId {
    return this.substrateType;
  }

  public setSubstrateType(type: SubstrateTypeId): void {
    this.substrateType = type;
    const mat = this.getOrCreateMaterial(type);
    this.topMesh.material = mat;
    this.skirtMesh.material = mat;
    this.syncMaterialTiling();
    this.rebuildGranuleLayout();
    const prevWet = Math.max(0, this.lastWetRatio);
    this.lastWetRatio = -1;
    this.setWetLevel(prevWet);
    this.syncTopAndSkirtGeometry();
  }

  /**
   * Lightweight CPU-side wet darkening & roughness sync for the 3D surface granules
   * (0.000ms idle when water level isn't changing, avoiding custom dual-tap caustics shader on 3mm pellets!).
   */
  public setWetLevel(levelRatio: number): void {
    const clamped = clamp(levelRatio, 0, 1);
    if (Math.abs(clamped - this.lastWetRatio) < 0.015) return;
    this.lastWetRatio = clamped;

    const profile = GRANULE_PROFILES[this.substrateType];
    const mat = this.getOrCreateGranuleMaterial(this.substrateType);
    const wetDarken = this.substrateType === 'aqua_soil' ? 0.76 : 0.72;
    const shade = lerp(1.0, wetDarken, clamped);
    mat.color.setRGB(shade, shade, shade);
    const wetRough = Math.max(
      profile.minWetRoughness,
      profile.roughness * profile.wetRoughnessScale
    );
    mat.roughness = lerp(profile.roughness, wetRough, clamped);
  }

  private getTileDensity(type: SubstrateTypeId): number {
    // Matched 1:1 across top bed and 4 glass cross-section skirts (1 world unit = 10 cm):
    // - aqua_soil (~52 pellets/tile): 0.50 -> ~3.8 mm realistic ADA Amazonia pellets
    // - pebbles (~16 cobbles/tile):   0.42 -> ~15 mm smooth river pebbles
    // - lava_grit:                    0.48 -> ~6 mm volcanic scoria chunks
    switch (type) {
      case 'aqua_soil':
        return 0.50;
      case 'stream_sand':
        return 0.52;
      case 'pebbles':
        return 0.42;
      case 'cosmetic_sand':
        return 0.56;
      case 'lava_grit':
        return 0.48;
    }
  }

  private getOrCreateMaterial(type: SubstrateTypeId): THREE.MeshStandardMaterial {
    const cached = this.materials.get(type);
    if (cached) return cached;

    const bundle = getSubstrateTextureBundle(type);
    const isPorousMatte = type === 'aqua_soil' || type === 'lava_grit';
    const isSand = type === 'stream_sand' || type === 'cosmetic_sand';

    const bumpScale =
      type === 'pebbles'
        ? 1.18
        : isPorousMatte
        ? 0.98
        : 0.76;

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: bundle.albedoMap,
      normalMap: bundle.normalMap,
      normalScale: new THREE.Vector2(bumpScale, bumpScale),
      roughnessMap: bundle.roughnessMap,
      roughness: isPorousMatte ? 0.95 : isSand ? 0.88 : 0.80,
      metalness: 0.01,
      envMapIntensity: isPorousMatte ? 0.34 : isSand ? 0.46 : 0.68,
      vertexColors: true,
    });

    // Keep porous aqua soil & volcanic grit authentically matte-damp underwater (no shiny plastic glare!)
    applyWetSubmergedShader(mat, `substrate-${type}`, {
      wetRoughnessScale: isPorousMatte ? 0.90 : isSand ? 0.80 : 0.54,
      minWetRoughness: isPorousMatte ? 0.78 : isSand ? 0.60 : 0.26,
      wetDarken: isPorousMatte ? 0.76 : 0.72,
    });
    this.materials.set(type, mat);
    return mat;
  }

  private getOrCreateGranuleMaterial(type: SubstrateTypeId): THREE.MeshStandardMaterial {
    const cached = this.granuleMaterials.get(type);
    if (cached) return cached;

    const profile = GRANULE_PROFILES[type];

    // Pure lightweight stock MeshStandardMaterial (no dual-layer caustics texture fetches or normal-map dFdx
    // on tiny 3-5mm pellets — the terrain bed underneath renders full caustics while granules receive shadows cleanly!)
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: profile.roughness,
      metalness: 0.01,
      envMapIntensity: profile.envMapIntensity,
      vertexColors: true,
    });

    this.granuleMaterials.set(type, mat);
    return mat;
  }

  private syncMaterialTiling(): void {
    const bundle = getSubstrateTextureBundle(this.substrateType);
    bundle.albedoMap.repeat.set(1, 1);
    bundle.normalMap.repeat.set(1, 1);
    bundle.roughnessMap.repeat.set(1, 1);
  }

  /**
   * Deterministic multi-octave 3D granular/ripple vertex micro-relief layered over sculpted heights
   * so both the terrain surface and the 4 glass-wall top seams have tactile bumpy relief.
   */
  private computeMicroRelief(wx: number, wz: number): number {
    switch (this.substrateType) {
      case 'aqua_soil': {
        const g1 = noise3(wx * 22.0 + 3.1, 0.4, wz * 22.0 - 1.7, 401) - 0.5;
        const g2 = noise3(wx * 9.5 - 2.4, 1.1, wz * 9.5 + 4.3, 419) - 0.5;
        return g1 * 0.014 + g2 * 0.010;
      }
      case 'pebbles': {
        const p1 = noise3(wx * 11.0 + 1.9, 0.7, wz * 11.0 - 3.3, 503) - 0.5;
        const p2 = noise3(wx * 5.2 - 4.1, 1.5, wz * 5.2 + 2.1, 521) - 0.5;
        return p1 * 0.026 + p2 * 0.016;
      }
      case 'lava_grit': {
        const l1 = noise3(wx * 16.5 + 5.2, 0.3, wz * 16.5 + 1.4, 607) - 0.5;
        const l2 = noise3(wx * 7.5 - 1.8, 0.9, wz * 7.5 - 3.7, 619) - 0.5;
        return l1 * 0.018 + l2 * 0.012;
      }
      case 'stream_sand':
      case 'cosmetic_sand': {
        const ripple =
          Math.sin(wx * 5.4 + wz * 2.2 + noise3(wx * 1.8, 0.2, wz * 1.8, 709) * 2.4) * 0.0055;
        const fine = (noise3(wx * 15.0, 0.6, wz * 15.0, 727) - 0.5) * 0.007;
        return ripple + fine;
      }
    }
  }

  /**
   * Precomputes deterministic 3D granule positions (rim-enriched along viewing glass + full-bed scatter),
   * organic triaxial scales, random 3D rotations, and natural earth/stone instance colors.
   */
  private rebuildGranuleLayout(): void {
    const profile = GRANULE_PROFILES[this.substrateType];
    const targetGeom =
      profile.geometryKind === 'angular_grit' ? this.angularGritGeom : this.smoothPelletGeom;
    if (this.granuleMesh.geometry !== targetGeom) {
      this.granuleMesh.geometry = targetGeom;
    }
    this.granuleMesh.material = this.getOrCreateGranuleMaterial(this.substrateType);

    // Scale instance count gracefully for tiny 15/30cm nano cubes while capping at MAX_GRANULES
    const areaRatio = clamp((this.tankSpec.width * this.tankSpec.depth) / (8.0 * 4.0), 0.28, 1.0);
    const count = Math.min(MAX_GRANULES, Math.round(profile.baseCount * areaRatio));
    this.activeGranuleCount = count;
    this.granuleMesh.count = count;

    const spanX = Math.max(0.2, this.tankSpec.width - WALL_INSET * 2);
    const spanZ = Math.max(0.2, this.tankSpec.depth - WALL_INSET * 2);
    const halfX = spanX * 0.5;
    const halfZ = spanZ * 0.5;

    const rng = mulberry32(
      1907 +
        this.substrateType.charCodeAt(0) * 131 +
        Math.round(this.tankSpec.width * 10) * 17
    );

    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const mat4 = new THREE.Matrix4();
    const scaleVec = new THREE.Vector3();
    const posZero = new THREE.Vector3();
    const color = new THREE.Color();

    // Keep full dense packing (~48% of budget) along the front/side glass top rims so close-up edge views
    // look 100% unchanged, and weight remaining granules toward open foreground/midground (sparser under rear plants)!
    const rimCount = Math.floor(count * 0.48);
    const frontRimCount = Math.floor(rimCount * 0.65);

    for (let idx = 0; idx < count; idx++) {
      let u = 0.5;
      let v = 0.5;

      if (idx < frontRimCount) {
        // Dense band right along the front viewing glass (+Z, v near 1.0)
        u = (idx + 0.15 + rng() * 0.7) / Math.max(1, frontRimCount);
        const depthBand = (rng() ** 1.65) * Math.min(0.42, spanZ * 0.22);
        v = 1.0 - depthBand / spanZ;
      } else if (idx < rimCount) {
        // Left (-X) and Right (+X) side glass top rims
        const sIdx = idx - frontRimCount;
        const isRight = sIdx % 2 === 0;
        v = clamp(rng() ** 0.78, 0.02, 0.99);
        const sideBand = (rng() ** 1.6) * Math.min(0.30, spanX * 0.18);
        u = isRight ? 1.0 - sideBand / spanX : sideBand / spanX;
      } else {
        // Foreground/midground-weighted scatter (sparser in far back -Z under dense stem plant canopy)
        const bIdx = idx - rimCount;
        const bTotal = Math.max(1, count - rimCount);
        u = ((bIdx * 0.61803398875 + rng() * 0.018) % 1 + 1) % 1;
        const rawV = (bIdx + rng() * 0.85) / bTotal;
        v = clamp(rawV ** 0.60, 0.02, 0.99);
      }

      const rBase = lerp(profile.minRadius, profile.maxRadius, rng() ** 1.15);
      const sx = rBase * (0.86 + rng() * 0.30);
      const sy = rBase * lerp(profile.squashYMin, profile.squashYMax, rng());
      const sz = rBase * (0.86 + rng() * 0.30);
      const maxHorizR = Math.max(sx, sz) * 1.05;

      // Clamp world XZ strictly inside inner glass walls so zero pellets ever poke through glass!
      const safeHalfX = Math.max(0.05, halfX - maxHorizR - 0.002);
      const safeHalfZ = Math.max(0.05, halfZ - maxHorizR - 0.002);
      const wx = clamp((u - 0.5) * spanX, -safeHalfX, safeHalfX);
      const wz = clamp((v - 0.5) * spanZ, -safeHalfZ, safeHalfZ);

      this.granU[idx] = (wx + halfX) / spanX;
      this.granV[idx] = (wz + halfZ) / spanZ;
      this.granWorldX[idx] = wx;
      this.granWorldZ[idx] = wz;
      this.granRadiusXZ[idx] = maxHorizR;
      this.granEmbedY[idx] = sy * profile.embedRatio;

      // Random natural 3D orientation (flattened pebbles keep gentler tilt so they lie naturally)
      const maxTilt = this.substrateType === 'pebbles' ? 0.42 : Math.PI;
      euler.set((rng() - 0.5) * maxTilt, rng() * Math.PI * 2, (rng() - 0.5) * maxTilt);
      quat.setFromEuler(euler);
      scaleVec.set(sx, sy, sz);
      mat4.compose(posZero, quat, scaleVec);

      const el = mat4.elements;
      const b9 = idx * 9;
      this.granBasis[b9] = el[0];
      this.granBasis[b9 + 1] = el[1];
      this.granBasis[b9 + 2] = el[2];
      this.granBasis[b9 + 3] = el[4];
      this.granBasis[b9 + 4] = el[5];
      this.granBasis[b9 + 5] = el[6];
      this.granBasis[b9 + 6] = el[8];
      this.granBasis[b9 + 7] = el[9];
      this.granBasis[b9 + 8] = el[10];

      const pal = profile.palette[Math.floor(rng() * profile.palette.length)];
      const jitter = 0.88 + rng() * 0.24;
      color.setRGB(
        clamp(pal[0] * jitter, 0, 1),
        clamp(pal[1] * jitter, 0, 1),
        clamp(pal[2] * jitter, 0, 1)
      );
      this.granuleMesh.setColorAt(idx, color);
    }

    if (this.granuleMesh.instanceColor) {
      this.granuleMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Fast O(N) typed-array update of 3D granule Y positions (or O(affected) inside a Shovel brush region).
   */
  private syncGranuleHeights(dirtyBrush?: { x: number; z: number; radius: number }): void {
    const count = this.activeGranuleCount;
    if (count <= 0) return;

    const arr = this.granuleMesh.instanceMatrix.array as Float32Array;
    const checkRegion = Boolean(dirtyBrush);
    const bx = dirtyBrush?.x ?? 0;
    const bz = dirtyBrush?.z ?? 0;
    const brSq = dirtyBrush ? (dirtyBrush.radius + 0.12) ** 2 : 0;

    for (let idx = 0; idx < count; idx++) {
      const wx = this.granWorldX[idx];
      const wz = this.granWorldZ[idx];
      if (checkRegion) {
        const dx = wx - bx;
        const dz = wz - bz;
        if (dx * dx + dz * dz > brSq) continue;
      }

      const wy = this.getHeightAt(wx, wz) + this.computeMicroRelief(wx, wz) + this.granEmbedY[idx];
      const m16 = idx * 16;
      const b9 = idx * 9;

      if (!checkRegion) {
        arr[m16] = this.granBasis[b9];
        arr[m16 + 1] = this.granBasis[b9 + 1];
        arr[m16 + 2] = this.granBasis[b9 + 2];
        arr[m16 + 3] = 0;
        arr[m16 + 4] = this.granBasis[b9 + 3];
        arr[m16 + 5] = this.granBasis[b9 + 4];
        arr[m16 + 6] = this.granBasis[b9 + 5];
        arr[m16 + 7] = 0;
        arr[m16 + 8] = this.granBasis[b9 + 6];
        arr[m16 + 9] = this.granBasis[b9 + 7];
        arr[m16 + 10] = this.granBasis[b9 + 8];
        arr[m16 + 11] = 0;
        arr[m16 + 15] = 1;
      }

      arr[m16 + 12] = wx;
      arr[m16 + 13] = wy;
      arr[m16 + 14] = wz;
    }

    this.granuleMesh.instanceMatrix.needsUpdate = true;
  }

  private createTopGeometry(): THREE.BufferGeometry {
    const vertCount = COLS * ROWS;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);
    const indices = new Uint32Array(SEG_X * SEG_Z * 6);

    let ptr = 0;
    for (let j = 0; j < SEG_Z; j++) {
      for (let i = 0; i < SEG_X; i++) {
        const a = j * COLS + i;
        const b = a + 1;
        const c = (j + 1) * COLS + i;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    return geom;
  }

  private createSkirtGeometry(): THREE.BufferGeometry {
    const layerRows = SKIRT_LAYERS + 1;
    // +1 bottom-center vertex at (0, FLOOR_Y, 0) so the underside of the substrate block
    // is 100% watertight when viewed upward through the ultra-clear bottom glass
    const bottomCenterIdx = this.perimeterCount * layerRows;
    const vertCount = bottomCenterIdx + 1;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);

    const wallSegments = [
      { startCol: 0, segs: SEG_X },
      { startCol: COLS, segs: SEG_Z },
      { startCol: COLS + ROWS, segs: SEG_X },
      { startCol: COLS + ROWS + COLS, segs: SEG_Z },
    ];

    const indices: number[] = [];
    const bottomLayerOffset = SKIRT_LAYERS * this.perimeterCount;
    for (const wall of wallSegments) {
      for (let layer = 0; layer < SKIRT_LAYERS; layer++) {
        for (let s = 0; s < wall.segs; s++) {
          const c0 = wall.startCol + s;
          const c1 = c0 + 1;
          const a = layer * this.perimeterCount + c0;
          const b = layer * this.perimeterCount + c1;
          const c = (layer + 1) * this.perimeterCount + c0;
          const d = (layer + 1) * this.perimeterCount + c1;
          indices.push(a, c, b, b, c, d);
        }
      }
      // Seal underside perimeter edge (c -> d at layer = SKIRT_LAYERS) with outward -Y bottom fan
      for (let s = 0; s < wall.segs; s++) {
        const c = bottomLayerOffset + wall.startCol + s;
        const d = c + 1;
        indices.push(bottomCenterIdx, d, c);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setIndex(indices);
    return geom;
  }

  /**
   * Applies one of the quick aquascape terrain slope presets:
   * - 'front_low_back_high' (前低后高, default: y~0.35 front rising to y~0.85 back on 80 tank)
   * - 'island_center' (岛式中央隆起)
   * - 'triangle' (三角构图坡度)
   * - 'flat' (抚平底床)
   */
  public applySlopePreset(preset: SlopePresetId): void {
    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const H = this.tankSpec.height;
    const hScale = clamp(H / 4.0, 0.34, 1.55);
    const [minH, maxH] = this.getHeightBounds();

    for (let j = 0; j < ROWS; j++) {
      const tz = j / SEG_Z;
      const depthFromFront = 1.0 - tz;
      const wz = lerp(-D * 0.5, D * 0.5, tz);

      for (let i = 0; i < COLS; i++) {
        const tx = i / SEG_X;
        const wx = lerp(-W * 0.5, W * 0.5, tx);

        const organic =
          (fbm3(wx * 0.65 + 4.2, 0.5, wz * 0.65 - 2.1, 3, 701) - 0.5) * 0.08 * hScale;

        let h = 0.35 * hScale;

        switch (preset) {
          case 'front_low_back_high': {
            const slopeCurve = depthFromFront ** 1.18;
            const subtleValley = Math.sin((tx - 0.58) * Math.PI) * 0.04 * hScale * depthFromFront;
            h = lerp(0.35, 0.86, slopeCurve) * hScale + subtleValley + organic;
            break;
          }
          case 'island_center': {
            const nx = (tx - 0.5) * 2.0;
            const nz = (tz - 0.44) * 2.0;
            const rSq = nx * nx * 0.92 + nz * nz * 1.15;
            const mound = Math.exp(-rSq * 1.85);
            h = (0.24 + mound * 0.82) * hScale + organic * 1.15;
            break;
          }
          case 'triangle': {
            const diag = (1.0 - tx) * 0.62 + depthFromFront * 0.52;
            const curve = clamp(diag, 0, 1.15) ** 1.35;
            h = (0.23 + curve * 0.82) * hScale + organic * 1.1;
            break;
          }
          case 'flat': {
            h = 0.36 * hScale + organic * 0.22;
            break;
          }
        }

        this.heights[j * COLS + i] = clamp(h, minH, maxH);
      }
    }

    this.syncTopAndSkirtGeometry();
  }

  /**
   * Real-time Shovel Tool sculpting at world (x, z) with smooth Gaussian falloff.
   */
  public sculpt(
    worldX: number,
    worldZ: number,
    action: ShovelAction,
    radius: number,
    strength: number,
    dt = 0.016
  ): void {
    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const [minH, maxH] = this.getHeightBounds();

    const safeRadius = Math.max(0.08, radius);
    const safeStrength = clamp(strength, 0.02, 2.0);
    const stepDt = clamp(dt, 0.004, 0.05);

    const halfW = W * 0.5;
    const halfD = D * 0.5;

    const iMin = Math.max(0, Math.floor(((worldX - safeRadius + halfW) / W) * SEG_X));
    const iMax = Math.min(SEG_X, Math.ceil(((worldX + safeRadius + halfW) / W) * SEG_X));
    const jMin = Math.max(0, Math.floor(((worldZ - safeRadius + halfD) / D) * SEG_Z));
    const jMax = Math.min(SEG_Z, Math.ceil(((worldZ + safeRadius + halfD) / D) * SEG_Z));

    if (iMin > iMax || jMin > jMax) return;

    if (action === 'smooth') {
      this.scratchSmooth.set(this.heights);
    }

    const rSq = safeRadius * safeRadius;
    const sigmaSq = rSq * 0.36;
    const deltaScale = safeStrength * stepDt * 1.85 * clamp(this.tankSpec.height / 4.0, 0.45, 1.45);

    for (let j = jMin; j <= jMax; j++) {
      const vz = -halfD + (j / SEG_Z) * D;
      const dz = vz - worldZ;

      for (let i = iMin; i <= iMax; i++) {
        const vx = -halfW + (i / SEG_X) * W;
        const dx = vx - worldX;
        const distSq = dx * dx + dz * dz;
        if (distSq >= rSq) continue;

        const edgeTaper = 1.0 - Math.sqrt(distSq) / safeRadius;
        const gauss = Math.exp(-distSq / (2.0 * sigmaSq)) * Math.sqrt(edgeTaper);

        const idx = j * COLS + i;
        let h = this.heights[idx];

        if (action === 'raise') {
          h += deltaScale * gauss;
        } else if (action === 'lower') {
          h -= deltaScale * gauss;
        } else if (action === 'smooth') {
          let sum = 0;
          let weightSum = 0;
          for (let nj = Math.max(0, j - 2); nj <= Math.min(SEG_Z, j + 2); nj++) {
            for (let ni = Math.max(0, i - 2); ni <= Math.min(SEG_X, i + 2); ni++) {
              const kw = ni === i && nj === j ? 2.0 : 1.0;
              sum += this.scratchSmooth[nj * COLS + ni] * kw;
              weightSum += kw;
            }
          }
          const avg = sum / weightSum;
          const blend = clamp(safeStrength * stepDt * 11.0 * gauss, 0, 0.85);
          h = lerp(h, avg, blend);
        }

        this.heights[idx] = clamp(h, minH, maxH);
      }
    }

    this.syncTopAndSkirtGeometry({ x: worldX, z: worldZ, radius: safeRadius });
  }

  /**
   * Fast O(1) bilinear height interpolation at any world (x, z) inside the tank.
   */
  public getHeightAt(worldX: number, worldZ: number): number {
    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const u = clamp((worldX + W * 0.5) / W, 0, 1) * SEG_X;
    const v = clamp((worldZ + D * 0.5) / D, 0, 1) * SEG_Z;

    const i0 = Math.min(SEG_X - 1, Math.floor(u));
    const j0 = Math.min(SEG_Z - 1, Math.floor(v));
    const i1 = i0 + 1;
    const j1 = j0 + 1;

    const fu = u - i0;
    const fv = v - j0;

    const h00 = this.heights[j0 * COLS + i0];
    const h10 = this.heights[j0 * COLS + i1];
    const h01 = this.heights[j1 * COLS + i0];
    const h11 = this.heights[j1 * COLS + i1];

    return lerp(lerp(h00, h10, fu), lerp(h01, h11, fu), fv);
  }

  /**
   * Computes world-space surface normal at (x, z) for orienting planted carpet tufts & benthic crab tilt.
   */
  public getNormalAt(worldX: number, worldZ: number, target = new THREE.Vector3()): THREE.Vector3 {
    const epsX = this.tankSpec.width / SEG_X;
    const epsZ = this.tankSpec.depth / SEG_Z;
    const hL = this.getHeightAt(worldX - epsX, worldZ);
    const hR = this.getHeightAt(worldX + epsX, worldZ);
    const hB = this.getHeightAt(worldX, worldZ - epsZ);
    const hF = this.getHeightAt(worldX, worldZ + epsZ);

    return target
      .set((hL - hR) / (2 * epsX), 1.0, (hB - hF) / (2 * epsZ))
      .normalize();
  }

  public exportHeightSnapshot(): Float32Array {
    return new Float32Array(this.heights);
  }

  public importHeightSnapshot(snapshot: Float32Array): void {
    if (snapshot.length !== this.heights.length) return;
    this.heights.set(snapshot);
    this.syncTopAndSkirtGeometry();
  }

  /**
   * Rescales substrate footprint, proportional height, and 3D surface granules smoothly
   * when switching tank presets (15..160).
   */
  public onTankChange(newSpec: TankSpec): void {
    const oldH = Math.max(0.5, this.tankSpec.height);
    const ratioH = newSpec.height / oldH;
    this.tankSpec = newSpec;
    const [minH, maxH] = this.getHeightBounds();

    for (let k = 0; k < this.heights.length; k++) {
      this.heights[k] = clamp(this.heights[k] * ratioH, minH, maxH);
    }

    this.syncMaterialTiling();
    this.rebuildGranuleLayout();
    this.syncTopAndSkirtGeometry();
  }

  /**
   * Updates top heightfield vertices (with 3D granular micro-relief), finite-difference normals,
   * vertex colors, 4 beveled/bumpy glass-wall cross-sectional side skirts, and 3D InstancedMesh granules.
   */
  private syncTopAndSkirtGeometry(dirtyBrush?: { x: number; z: number; radius: number }): void {
    const spanX = Math.max(0.2, this.tankSpec.width - WALL_INSET * 2);
    const spanZ = Math.max(0.2, this.tankSpec.depth - WALL_INSET * 2);
    const halfX = spanX * 0.5;
    const halfZ = spanZ * 0.5;
    const dx = spanX / SEG_X;
    const dz = spanZ / SEG_Z;
    const density = this.getTileDensity(this.substrateType);
    const [minH, maxH] = this.getHeightBounds();

    const posAttr = this.topGeometry.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = this.topGeometry.getAttribute('normal') as THREE.BufferAttribute;
    const uvAttr = this.topGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const colAttr = this.topGeometry.getAttribute('color') as THREE.BufferAttribute;

    const posArr = posAttr.array as Float32Array;
    const normArr = normAttr.array as Float32Array;
    const uvArr = uvAttr.array as Float32Array;
    const colArr = colAttr.array as Float32Array;

    // First pass: write micro-relieved world positions & 1:1 world-space UVs
    for (let j = 0; j < ROWS; j++) {
      const z = -halfZ + j * dz;
      for (let i = 0; i < COLS; i++) {
        const x = -halfX + i * dx;
        const idx = j * COLS + i;
        const baseH = this.heights[idx];
        const micro = this.computeMicroRelief(x, z);
        const y = Math.max(FLOOR_Y + 0.02, baseH + micro);

        // Gently round down the outermost 1 vertex ring by 2.5mm so top bed meets glass skirt without a razor 90-deg edge
        const isRim = i === 0 || i === SEG_X || j === 0 || j === SEG_Z;
        const rimSoften = isRim ? 0.003 : 0.0;

        const p3 = idx * 3;
        posArr[p3] = x;
        posArr[p3 + 1] = y - rimSoften;
        posArr[p3 + 2] = z;

        const p2 = idx * 2;
        uvArr[p2] = (x + halfX) * density;
        uvArr[p2 + 1] = (z + halfZ) * density;
      }
    }

    // Second pass: compute crisp finite-difference normals over micro-relieved surface + organic earthy shading
    for (let j = 0; j < ROWS; j++) {
      const z = -halfZ + j * dz;
      const jm = j > 0 ? j - 1 : j;
      const jp = j < SEG_Z ? j + 1 : j;
      const zSpan = (jp - jm) * dz || dz;

      for (let i = 0; i < COLS; i++) {
        const x = -halfX + i * dx;
        const idx = j * COLS + i;
        const p3 = idx * 3;
        const y = posArr[p3 + 1];

        const im = i > 0 ? i - 1 : i;
        const ip = i < SEG_X ? i + 1 : i;
        const xSpan = (ip - im) * dx || dx;

        const hL = posArr[(j * COLS + im) * 3 + 1];
        const hR = posArr[(j * COLS + ip) * 3 + 1];
        const hB = posArr[(jm * COLS + i) * 3 + 1];
        const hF = posArr[(jp * COLS + i) * 3 + 1];

        let nx = -(hR - hL) / xSpan;
        let ny = 1.0;
        let nz = -(hF - hB) / zSpan;
        const invLen = 1.0 / Math.hypot(nx, ny, nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        normArr[p3] = nx;
        normArr[p3 + 1] = ny;
        normArr[p3 + 2] = nz;

        const hNorm = clamp((y - minH) / Math.max(0.1, maxH - minH), 0, 1);
        const patch = fbm3(x * 0.9, y * 0.9, z * 0.9, 2, 313);
        const shade = clamp(
          0.86 + hNorm * 0.14 + (ny - 0.88) * 0.22 + (patch - 0.5) * 0.12,
          0.70,
          1.08
        );

        colArr[p3] = shade;
        colArr[p3 + 1] = shade * (0.985 + (patch - 0.5) * 0.03);
        colArr[p3 + 2] = shade * (0.97 - (patch - 0.5) * 0.03);
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.topGeometry.computeBoundingBox();
    this.topGeometry.computeBoundingSphere();

    // Update all 4 vertical cross-section side skirts seamlessly with 1:1 matching UV density & bumpy top lip
    const sPosAttr = this.skirtGeometry.getAttribute('position') as THREE.BufferAttribute;
    const sNormAttr = this.skirtGeometry.getAttribute('normal') as THREE.BufferAttribute;
    const sUvAttr = this.skirtGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const sColAttr = this.skirtGeometry.getAttribute('color') as THREE.BufferAttribute;

    const sPos = sPosAttr.array as Float32Array;
    const sNorm = sNormAttr.array as Float32Array;
    const sUv = sUvAttr.array as Float32Array;
    const sCol = sColAttr.array as Float32Array;

    const writeSkirtColumn = (
      colIdx: number,
      wx: number,
      wz: number,
      topY: number,
      nx: number,
      nz: number,
      uAlong: number
    ) => {
      for (let layer = 0; layer <= SKIRT_LAYERS; layer++) {
        // Layer 0 connects flush with topMesh perimeter; Layer 1 forms a soft 6mm rounded granular shoulder
        const fracDown =
          layer === 0
            ? 0.0
            : layer === 1
            ? Math.min(0.14, 0.018 / Math.max(0.06, topY - FLOOR_Y))
            : (layer - 0.6) / (SKIRT_LAYERS - 0.6);
        const wy = lerp(topY, FLOOR_Y, clamp(fracDown, 0, 1));
        const vIdx = layer * this.perimeterCount + colIdx;
        const p3 = vIdx * 3;
        sPos[p3] = wx;
        sPos[p3 + 1] = wy;
        sPos[p3 + 2] = wz;

        // Top lip normal blends smoothly upward at45 deg into top bed, eliminating hard 90-deg shading seam!
        if (layer === 0) {
          sNorm[p3] = nx * 0.62;
          sNorm[p3 + 1] = 0.78;
          sNorm[p3 + 2] = nz * 0.62;
        } else {
          sNorm[p3] = nx;
          sNorm[p3 + 1] = layer === 1 ? 0.22 : 0.0;
          sNorm[p3 + 2] = nz;
        }

        const p2 = vIdx * 2;
        sUv[p2] = uAlong * density;
        sUv[p2 + 1] = wy * density;

        const strata = Math.sin(wy * 24.0 + uAlong * 1.8) * 0.035;
        const depthDarken = lerp(0.92, 0.54, clamp(fracDown, 0, 1) ** 0.85) + strata;
        sCol[p3] = depthDarken;
        sCol[p3 + 1] = depthDarken * 0.975;
        sCol[p3 + 2] = depthDarken * 0.95;
      }
    };

    // 1) Front wall (+Z): left (-X) -> right (+X)
    for (let i = 0; i < COLS; i++) {
      const wx = -halfX + i * dx;
      const topY = posArr[(SEG_Z * COLS + i) * 3 + 1];
      writeSkirtColumn(i, wx, halfZ, topY, 0, 1, i * dx);
    }

    // 2) Right wall (+X): front (+Z) -> back (-Z)
    const rightBase = COLS;
    for (let k = 0; k < ROWS; k++) {
      const j = SEG_Z - k;
      const wz = -halfZ + j * dz;
      const topY = posArr[(j * COLS + SEG_X) * 3 + 1];
      writeSkirtColumn(rightBase + k, halfX, wz, topY, 1, 0, k * dz);
    }

    // 3) Back wall (-Z): right (+X) -> left (-X)
    const backBase = COLS + ROWS;
    for (let k = 0; k < COLS; k++) {
      const i = SEG_X - k;
      const wx = -halfX + i * dx;
      const topY = posArr[i * 3 + 1];
      writeSkirtColumn(backBase + k, wx, -halfZ, topY, 0, -1, k * dx);
    }

    // 4) Left wall (-X): back (-Z) -> front (+Z)
    const leftBase = COLS + ROWS + COLS;
    for (let j = 0; j < ROWS; j++) {
      const wz = -halfZ + j * dz;
      const topY = posArr[(j * COLS) * 3 + 1];
      writeSkirtColumn(leftBase + j, -halfX, wz, topY, -1, 0, j * dz);
    }

    // 5) Watertight underside floor center vertex (-Y normal at y = FLOOR_Y)
    const bottomCenterIdx = this.perimeterCount * (SKIRT_LAYERS + 1);
    const bc3 = bottomCenterIdx * 3;
    sPos[bc3] = 0;
    sPos[bc3 + 1] = FLOOR_Y;
    sPos[bc3 + 2] = 0;
    sNorm[bc3] = 0;
    sNorm[bc3 + 1] = -1;
    sNorm[bc3 + 2] = 0;
    const bc2 = bottomCenterIdx * 2;
    sUv[bc2] = halfX * density;
    sUv[bc2 + 1] = halfZ * density;
    sCol[bc3] = 0.48;
    sCol[bc3 + 1] = 0.468;
    sCol[bc3 + 2] = 0.456;

    sPosAttr.needsUpdate = true;
    sNormAttr.needsUpdate = true;
    sUvAttr.needsUpdate = true;
    sColAttr.needsUpdate = true;
    this.skirtGeometry.computeBoundingBox();
    this.skirtGeometry.computeBoundingSphere();

    // Sync all 3D InstancedMesh surface pellets / pebbles / volcanic gravel!
    this.syncGranuleHeights(dirtyBrush);
  }

  public dispose(): void {
    this.topGeometry.dispose();
    this.skirtGeometry.dispose();
    this.smoothPelletGeom.dispose();
    this.angularGritGeom.dispose();
    this.granuleMesh.dispose();
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.materials.clear();
    for (const mat of this.granuleMaterials.values()) {
      mat.dispose();
    }
    this.granuleMaterials.clear();
  }
}
