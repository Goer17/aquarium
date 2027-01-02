import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  HARDSCAPE_CATALOG,
  HARDSCAPE_SPEC_MAP,
  type DriftwoodArchetype,
  type HardscapeProceduralSpec,
  type RockArchetype,
} from './HardscapeCatalog';
import {
  applyWetSubmergedShader,
  fbm3,
  getHardscapeFamilyStyle,
  getHardscapeTextureBundle,
  mulberry32,
  ridged3,
  worley3,
  type HardscapeMaterialFamily,
} from './ProceduralTextures';

export interface LocalColliderBox {
  halfExtents: THREE.Vector3;
  offset: THREE.Vector3;
  quaternion?: THREE.Quaternion;
}

export interface EpiphyteSurfaceAnchor {
  position: THREE.Vector3;
  normal: THREE.Vector3;
  supportRadius: number;
}

export interface LocalOccupancyGrid {
  cols: number;
  rows: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Per-cell lowest solid surface Y (Infinity if column is empty) */
  minY: Float32Array;
  /** Per-cell highest solid surface Y (-Infinity if column is empty) */
  maxY: Float32Array;
}

export interface HardscapePrototype {
  spec: HardscapeProceduralSpec;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  localBoundingBox: THREE.Box3;
  boundingRadius: number;
  colliderBoxes: LocalColliderBox[];
  localCrevicePoints: THREE.Vector3[];
  localOverhangPoints: THREE.Vector3[];
  localPerchPoints: THREE.Vector3[];
  localEpiphyteAnchors: EpiphyteSurfaceAnchor[];
  epiphyteAnchors: EpiphyteSurfaceAnchor[];
  occupancyGrid: LocalOccupancyGrid;
  isPhotogrammetryLoaded?: boolean;
}

const prototypeCache = new Map<string, HardscapePrototype>();
const materialCache = new Map<HardscapeMaterialFamily, THREE.MeshStandardMaterial>();
const photogrammetryListeners = new Set<() => void>();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Shared cached PBR material per rock/driftwood material family with wet-submerged shader
 * and seamless Object-Space Physical-Scale Triplanar projection for all 8 rock families.
 */
export function getHardscapeMaterial(family: HardscapeMaterialFamily): THREE.MeshStandardMaterial {
  const cached = materialCache.get(family);
  if (cached) return cached;

  const bundle = getHardscapeTextureBundle(family);
  const style = getHardscapeFamilyStyle(family);

  const mat = new THREE.MeshStandardMaterial({
    color: style.tintHex,
    map: bundle.albedoMap,
    normalMap: bundle.normalMap,
    normalScale: new THREE.Vector2(style.normalScale, style.normalScale),
    roughnessMap: bundle.roughnessMap,
    roughness: style.roughness,
    metalness: style.metalness,
    vertexColors: true,
    side: THREE.FrontSide,
  });

  applyWetSubmergedShader(mat, `family-${family}`, {
    triplanarScale: style.triplanarScale,
    triplanarWoodHorizontalY: style.triplanarWoodHorizontalY,
  });
  materialCache.set(family, mat);
  return mat;
}

/**
 * Watertight indexed icosphere generator so displaced rock surfaces have smooth shared normals
 * without flat triangle-facet artifacts.
 */
function createIndexedIcosphere(subdivisions: number): {
  positions: Float32Array;
  indices: Uint32Array;
} {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts: number[] = [
    -1,  t,  0,   1,  t,  0,  -1, -t,  0,   1, -t,  0,
     0, -1,  t,   0,  1,  t,   0, -1, -t,   0,  1, -t,
     t,  0, -1,   t,  0,  1,  -t,  0, -1,  -t,  0,  1,
  ];
  for (let i = 0; i < verts.length; i += 3) {
    const len = Math.hypot(verts[i], verts[i + 1], verts[i + 2]);
    verts[i] /= len;
    verts[i + 1] /= len;
    verts[i + 2] /= len;
  }

  let faces: number[] = [
    0, 11, 5,   0, 5, 1,    0, 1, 7,    0, 7, 10,   0, 10, 11,
    1, 5, 9,    5, 11, 4,   11, 10, 2,  10, 7, 6,   7, 1, 8,
    3, 9, 4,    3, 4, 2,    3, 2, 6,    3, 6, 8,    3, 8, 9,
    4, 9, 5,    2, 4, 11,   6, 2, 10,   8, 6, 7,    9, 8, 1,
  ];

  const midCache = new Map<string, number>();
  const getMidpoint = (a: number, b: number): number => {
    const lo = a < b ? a : b;
    const hi = a < b ? b : a;
    const key = `${lo}_${hi}`;
    const hit = midCache.get(key);
    if (hit !== undefined) return hit;

    const ax = verts[a * 3];
    const ay = verts[a * 3 + 1];
    const az = verts[a * 3 + 2];
    const bx = verts[b * 3];
    const by = verts[b * 3 + 1];
    const bz = verts[b * 3 + 2];

    let mx = (ax + bx) * 0.5;
    let my = (ay + by) * 0.5;
    let mz = (az + bz) * 0.5;
    const len = Math.hypot(mx, my, mz) || 1;
    mx /= len;
    my /= len;
    mz /= len;

    const idx = verts.length / 3;
    verts.push(mx, my, mz);
    midCache.set(key, idx);
    return idx;
  };

  for (let s = 0; s < subdivisions; s++) {
    const nextFaces: number[] = [];
    midCache.clear();
    for (let i = 0; i < faces.length; i += 3) {
      const v0 = faces[i];
      const v1 = faces[i + 1];
      const v2 = faces[i + 2];
      const a = getMidpoint(v0, v1);
      const b = getMidpoint(v1, v2);
      const c = getMidpoint(v2, v0);
      nextFaces.push(
        v0, a, c,
        v1, b, a,
        v2, c, b,
        a, b, c
      );
    }
    faces = nextFaces;
  }

  return {
    positions: new Float32Array(verts),
    indices: new Uint32Array(faces),
  };
}

/**
 * Merges multiple indexed BufferGeometries (with position, normal, uv, color) into one draw-call mesh.
 */
function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (parts.length === 1) return parts[0];

  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of parts) {
    const pos = g.getAttribute('position');
    totalVerts += pos.count;
    const idx = g.getIndex();
    totalIndices += idx ? idx.count : pos.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;

  for (const g of parts) {
    const pos = g.getAttribute('position');
    const norm = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    const col = g.getAttribute('color');
    const count = pos.count;

    positions.set(pos.array as Float32Array, vOffset * 3);
    if (norm) {
      normals.set(norm.array as Float32Array, vOffset * 3);
    }
    if (uv) {
      uvs.set(uv.array as Float32Array, vOffset * 2);
    }
    if (col) {
      colors.set(col.array as Float32Array, vOffset * 3);
    } else {
      colors.fill(1.0, vOffset * 3, (vOffset + count) * 3);
    }

    const idx = g.getIndex();
    if (idx) {
      const arr = idx.array;
      for (let k = 0; k < idx.count; k++) {
        indices[iOffset + k] = arr[k] + vOffset;
      }
      iOffset += idx.count;
    } else {
      for (let k = 0; k < count; k++) {
        indices[iOffset + k] = k + vOffset;
      }
      iOffset += count;
    }

    vOffset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

/**
 * Volume-preserving Taubin (lambda/mu) mesh fairing over an indexed watertight mesh.
 * Eliminates single-vertex sawtooth spikes while preserving broad cleavage planes, ridge crests, and volume.
 */
function applyTaubinFairing(
  positions: Float32Array,
  indices: ArrayLike<number>,
  passes = 3,
  lambda = 0.46,
  mu = -0.482
): void {
  const vertCount = positions.length / 3;
  const neighbors: number[][] = Array.from({ length: vertCount }, () => []);
  const addEdge = (u: number, v: number) => {
    const list = neighbors[u];
    if (!list.includes(v)) list.push(v);
  };

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    addEdge(a, b);
    addEdge(a, c);
    addEdge(b, a);
    addEdge(b, c);
    addEdge(c, a);
    addEdge(c, b);
  }

  const scratch = new Float32Array(positions.length);
  const stepLaplacian = (factor: number) => {
    for (let v = 0; v < vertCount; v++) {
      const nb = neighbors[v];
      const v3 = v * 3;
      if (nb.length === 0) {
        scratch[v3] = positions[v3];
        scratch[v3 + 1] = positions[v3 + 1];
        scratch[v3 + 2] = positions[v3 + 2];
        continue;
      }
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let k = 0; k < nb.length; k++) {
        const n3 = nb[k] * 3;
        sx += positions[n3];
        sy += positions[n3 + 1];
        sz += positions[n3 + 2];
      }
      const inv = 1 / nb.length;
      scratch[v3] = positions[v3] + factor * (sx * inv - positions[v3]);
      scratch[v3 + 1] = positions[v3 + 1] + factor * (sy * inv - positions[v3 + 1]);
      scratch[v3 + 2] = positions[v3 + 2] + factor * (sz * inv - positions[v3 + 2]);
    }
    positions.set(scratch);
  };

  for (let p = 0; p < passes; p++) {
    stepLaplacian(lambda);
    stepLaplacian(mu);
  }
}

/**
 * Assigns zero-stretch dominant-axis Box/Triplanar UVs per triangle on a rock geometry
 * while preserving exact welded 3D vertex positions and precomputed smooth vertex normals.
 * Splits UV vertices strictly at dominant-axis boundaries so every rock triangle has
 * |cos(projectionAngle)| >= 1/sqrt(3) = 0.577 (0% grazing cliff smearing, zeroUvTris === 0).
 */
function applyDominantAxisRockBoxUvs(geometry: THREE.BufferGeometry, uvScale = 0.64): void {
  geometry.computeVertexNormals();

  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const colAttr = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
  const idxAttr = geometry.getIndex();

  const triCount = idxAttr ? idxAttr.count / 3 : posAttr.count / 3;
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outCol: number[] = [];
  const outIdx = new Uint32Array(triCount * 3);

  // Key: `${origVertIdx}_${axisCode}` (axisCode 0..5 for +X, -X, +Y, -Y, +Z, -Z)
  const splitMap = new Map<number, number>();

  const emitVertex = (origIdx: number, axisCode: number): number => {
    const key = origIdx * 8 + axisCode;
    const existing = splitMap.get(key);
    if (existing !== undefined) return existing;

    const x = posAttr.getX(origIdx);
    const y = posAttr.getY(origIdx);
    const z = posAttr.getZ(origIdx);

    let u = 0.5;
    let v = 0.5;
    switch (axisCode) {
      case 0: // +X
        u = -z * uvScale + 0.5;
        v = y * uvScale + 0.15;
        break;
      case 1: // -X
        u = z * uvScale + 0.5;
        v = y * uvScale + 0.15;
        break;
      case 2: // +Y
        u = x * uvScale + 0.5;
        v = -z * uvScale + 0.5;
        break;
      case 3: // -Y
        u = x * uvScale + 0.5;
        v = z * uvScale + 0.5;
        break;
      case 4: // +Z
        u = x * uvScale + 0.5;
        v = y * uvScale + 0.15;
        break;
      default: // 5: -Z
        u = -x * uvScale + 0.5;
        v = y * uvScale + 0.15;
        break;
    }

    const nextIdx = outPos.length / 3;
    outPos.push(x, y, z);
    outNorm.push(normAttr.getX(origIdx), normAttr.getY(origIdx), normAttr.getZ(origIdx));
    outUv.push(u, v);
    if (colAttr) {
      outCol.push(colAttr.getX(origIdx), colAttr.getY(origIdx), colAttr.getZ(origIdx));
    } else {
      outCol.push(1, 1, 1);
    }
    splitMap.set(key, nextIdx);
    return nextIdx;
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
    const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

    const ax = posAttr.getX(i0), ay = posAttr.getY(i0), az = posAttr.getZ(i0);
    const bx = posAttr.getX(i1), by = posAttr.getY(i1), bz = posAttr.getZ(i1);
    const cx = posAttr.getX(i2), cy = posAttr.getY(i2), cz = posAttr.getZ(i2);

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const fnx = e1y * e2z - e1z * e2y;
    const fny = e1z * e2x - e1x * e2z;
    const fnz = e1x * e2y - e1y * e2x;

    const anx = Math.abs(fnx);
    const any = Math.abs(fny);
    const anz = Math.abs(fnz);

    let axisCode = 4;
    if (anx >= any && anx >= anz) {
      axisCode = fnx >= 0 ? 0 : 1;
    } else if (any >= anx && any >= anz) {
      axisCode = fny >= 0 ? 2 : 3;
    } else {
      axisCode = fnz >= 0 ? 4 : 5;
    }

    outIdx[t * 3] = emitVertex(i0, axisCode);
    outIdx[t * 3 + 1] = emitVertex(i1, axisCode);
    outIdx[t * 3 + 2] = emitVertex(i2, axisCode);
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(outPos), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(outNorm), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(outUv), 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(outCol), 3));
  geometry.setIndex(new THREE.BufferAttribute(outIdx, 1));
}

/**
 * Fits geometry to target [targetW, targetH, targetD] with X/Z centered at 0 and base resting cleanly at y = 0.
 */
function normalizeAndGroundGeometry(
  geometry: THREE.BufferGeometry,
  targetDims: [number, number, number],
  reprojectWorldRockUvs = false
): THREE.Box3 {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox ?? new THREE.Box3();
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const sx = targetDims[0] / Math.max(0.05, size.x);
  const sy = targetDims[1] / Math.max(0.05, size.y);
  const sz = targetDims[2] / Math.max(0.05, size.z);

  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const minY = box.min.y;
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - center.x) * sx;
    const y = (pos.getY(i) - minY) * sy;
    const z = (pos.getZ(i) - center.z) * sz;
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;

  if (reprojectWorldRockUvs) {
    applyDominantAxisRockBoxUvs(geometry, 0.64);
  } else {
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry.boundingBox!.clone();
}

interface RockLobeParams {
  subdivisions: number;
  seed: number;
  archetype: RockArchetype;
  scale: [number, number, number];
  offset: [number, number, number];
  shearX?: number;
  shearZ?: number;
}

function buildSingleRockLobe(params: RockLobeParams): THREE.BufferGeometry {
  const { positions, indices } = createIndexedIcosphere(params.subdivisions);
  const vertCount = positions.length / 3;
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const rng = mulberry32(params.seed);

  // Generate fracture planes for angular rock types (Seiryu, Lava, Cloud Mist, Petrified Wood)
  const planeNormals: Array<[number, number, number, number]> = [];
  const planeCount = 9;
  for (let p = 0; p < planeCount; p++) {
    let nx = rng() * 2 - 1;
    let ny = (rng() * 2 - 0.62) * 0.88;
    let nz = rng() * 2 - 1;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const dist = 0.64 + rng() * 0.28;
    planeNormals.push([nx, ny, nz, dist]);
  }

  const seed = params.seed;

  // Smooth soft-min helper for weathered fracture facet bevels (eliminates razor dihedral spikes!)
  const softMinFacet = (planes: Array<[number, number, number, number]>, nx: number, ny: number, nz: number, limitCount = planes.length): number => {
    const k = 9.5;
    let sumExp = Math.exp(-k * 1.18);
    for (let p = 0; p < limitCount; p++) {
      const [px, py, pz, pd] = planes[p];
      const dot = nx * px + ny * py + nz * pz;
      if (dot > 0.04) {
        const clipVal = pd / (0.34 + 0.66 * dot);
        sumExp += Math.exp(-k * clipVal);
      }
    }
    return -Math.log(sumExp) / k;
  };

  for (let i = 0; i < vertCount; i++) {
    const nx = positions[i * 3];
    const ny = positions[i * 3 + 1];
    const nz = positions[i * 3 + 2];

    let radius = 1.0;
    let cr = 0.94;
    let cg = 0.94;
    let cb = 0.94;

    const arch = params.archetype;

    if (
      arch === 'seiryu_peak' ||
      arch === 'seiryu_cliff' ||
      arch === 'seiryu_leaning' ||
      arch === 'seiryu_accent' ||
      arch === 'seiryu_flat' ||
      arch === 'seiryu_cluster'
    ) {
      // Broad weathered planar cleavage facets + smooth C-infinity beveled strata terraces (ZERO 1-vertex sawtooth spikes!)
      const facetClip = softMinFacet(planeNormals, nx, ny, nz);
      const macroFold = fbm3(nx * 1.35 + 3.1, ny * 1.65 + 1.4, nz * 1.35 - 2.3, 3, seed);
      const strataCoord = ny * 3.1 + nx * 1.55 - nz * 0.85 + (macroFold - 0.5) * 0.85;
      // Smooth monotonic C-infinity stepped terrace wave (never jumps discontinuously between neighbor vertices!)
      const strataBevel = Math.sin(strataCoord * Math.PI * 2.0) * 0.036 + Math.sin(strataCoord * Math.PI * 4.0) * 0.011;

      const taper = ny > 0 ? lerp(1.0, arch === 'seiryu_peak' ? 0.46 : 0.66, ny ** 1.35) : 1.06;
      radius = clamp(facetClip * 0.82 + macroFold * 0.24 + strataBevel, 0.46, 1.34) * taper;

      // Subtle broad crevice AO shading (crisp quartz veins are carried at 1024x1024 by our Nano Banana 3 Triplanar map!)
      const ao = clamp(0.76 + macroFold * 0.30 + strataBevel * 1.4, 0.64, 1.04);
      cr = ao * 0.98;
      cg = ao * 0.99;
      cb = ao * 1.01;
    } else if (
      arch === 'ohko_spire' ||
      arch === 'ohko_overhang' ||
      arch === 'ohko_sub' ||
      arch === 'ohko_rubble'
    ) {
      // Weathered 55-deg directional Dragon Stone erosion hollows (smooth rounded clay walls, zero spikes)
      const tiltU = nx * 0.82 - ny * 0.57;
      const tiltV = nx * 0.57 + ny * 0.82;
      const wBig = worley3(tiltU * 3.1, tiltV * 1.25, nz * 3.1, seed + 17);
      const macro = fbm3(nx * 1.4, ny * 1.6, nz * 1.4, 3, seed + 103);

      const cavity = (1.0 - smoothstep(0.12, 0.38, wBig.f1)) * 0.19;
      const fluting = Math.sin(tiltU * 8.5 + macro * 2.4) * 0.026;
      const spireTaper = ny > 0 ? lerp(1.0, arch === 'ohko_spire' ? 0.45 : 0.62, ny ** 1.25) : 1.05;
      radius = (0.80 + macro * 0.26 + fluting - cavity) * spireTaper;

      const ao = clamp(1.02 - cavity * 1.9, 0.58, 1.04);
      cr = ao * 1.02;
      cg = ao * 0.99;
      cb = ao * 0.96;
    } else if (arch === 'lava_boulder' || arch === 'lava_peak' || arch === 'lava_accent') {
      // Broad craggy volcanic scoria boulder with rounded vesicular depressions
      const lavaClip = softMinFacet(planeNormals, nx, ny, nz, 5);
      const macro = fbm3(nx * 1.55, ny * 1.75, nz * 1.55, 3, seed + 19);
      const ves1 = worley3(nx * 3.6, ny * 3.6, nz * 3.6, seed + 73);
      const pit = (1.0 - smoothstep(0.12, 0.36, ves1.f1)) * 0.12;
      const taper = arch === 'lava_peak' && ny > 0 ? lerp(1.0, 0.50, ny ** 1.28) : 1.0;

      radius = (clamp(lavaClip * 0.62 + 0.30, 0.62, 0.98) + macro * 0.28 - pit) * taper;
      const ao = clamp(0.76 + macro * 0.28 - pit * 1.4, 0.54, 1.04);
      cr = ao;
      cg = ao * 0.98;
      cb = ao * 0.97;
    } else if (arch === 'layered_slate') {
      // Smooth beveled sedimentary wafer ledges (千层石)
      const warp = (fbm3(nx * 1.6, ny * 1.6, nz * 1.6, 3, seed + 29) - 0.5) * 0.14;
      const layerPhase = (ny + 1.0 + warp) * 5.2 * Math.PI * 2.0;
      const shelfWave = Math.sin(layerPhase) * 0.055 + Math.sin(layerPhase * 2.0) * 0.018;
      const broad = fbm3(nx * 1.8, ny * 1.1, nz * 1.8, 3, seed + 67);

      radius = 0.78 + broad * 0.22 + shelfWave;
      const ao = clamp(0.86 + shelfWave * 1.6, 0.62, 1.04);
      cr = ao;
      cg = ao;
      cb = ao;
    } else if (arch === 'river_boulder' || arch === 'river_cobbles') {
      // Smooth water-worn triaxial stream boulder
      const gentle = fbm3(nx * 1.25, ny * 1.25, nz * 1.25, 3, seed + 43);
      const subtle = fbm3(nx * 2.4 + 5, ny * 2.4, nz * 2.4, 2, seed + 97);
      radius = 0.86 + gentle * 0.20 + (subtle - 0.5) * 0.035;
      const shade = 0.90 + gentle * 0.14;
      cr = shade;
      cg = shade * 0.99;
      cb = shade * 0.98;
    } else if (arch === 'cloud_mist') {
      // Weathered alpine stone with soft cleavage planes
      const facetClip = softMinFacet(planeNormals, nx, ny, nz, 6);
      const crag = fbm3(nx * 1.45, ny * 1.7, nz * 1.45, 3, seed + 53);
      const taper = ny > 0 ? lerp(1.0, 0.52, ny ** 1.28) : 1.05;

      radius = (facetClip * 0.76 + crag * 0.26) * taper;
      const ao = clamp(0.80 + crag * 0.24, 0.66, 1.04);
      cr = ao;
      cg = ao * 1.01;
      cb = ao * 1.02;
    } else if (arch === 'petrified_wood') {
      // Smooth mineralized fossil wood trunk prism with gently beveled top crown
      const theta = Math.atan2(nz, nx);
      const flutes = Math.sin(theta * 6 + fbm3(nx * 1.8, ny * 1.2, nz * 1.8, 3, seed) * 2.4) * 0.045;
      const radialBark = fbm3(Math.cos(theta) * 1.9, ny * 0.8, Math.sin(theta) * 1.9, 3, seed + 37);
      const crownHeight = 0.82 + Math.sin(theta * 2.0 + seed) * 0.10 + Math.cos(theta * 3.0) * 0.06;

      const px = nx * (0.76 + radialBark * 0.20 + flutes);
      let py = ny;
      if (py > crownHeight - 0.12) {
        const over = py - (crownHeight - 0.12);
        py = (crownHeight - 0.12) + Math.tanh(over * 4.0) * 0.10;
      }
      if (py < -0.78) {
        py = -0.78 + (py + 0.78) * 0.18;
      }
      const pz = nz * (0.76 + radialBark * 0.20 + flutes);

      positions[i * 3] = px * params.scale[0] + params.offset[0];
      positions[i * 3 + 1] = py * params.scale[1] + params.offset[1];
      positions[i * 3 + 2] = pz * params.scale[2] + params.offset[2];

      uvs[i * 2] = (theta / (Math.PI * 2) + 0.5) * 2.0;
      uvs[i * 2 + 1] = (py + 1.0) * 1.4;

      const ao = clamp(0.84 + radialBark * 0.20, 0.70, 1.04);
      colors[i * 3] = ao;
      colors[i * 3 + 1] = ao * 0.99;
      colors[i * 3 + 2] = ao * 0.97;
      continue;
    }

    let vx = nx * radius * params.scale[0];
    let vy = ny * radius * params.scale[1];
    let vz = nz * radius * params.scale[2];

    // Gently flatten underside so rock sits naturally with broad footprint
    const minFloor = -0.76 * params.scale[1];
    if (vy < minFloor) {
      vy = minFloor + (vy - minFloor) * 0.18;
    }

    if (params.shearX) {
      vx += (vy + params.scale[1] * 0.75) * params.shearX;
    }
    if (params.shearZ) {
      vz += (vy + params.scale[1] * 0.75) * params.shearZ;
    }

    const fx = vx + params.offset[0];
    const fy = vy + params.offset[1];
    const fz = vz + params.offset[2];
    positions[i * 3] = fx;
    positions[i * 3 + 1] = fy;
    positions[i * 3 + 2] = fz;

    uvs[i * 2] = (fx * 0.82 + fz * 0.57) * 0.78 + 0.5;
    uvs[i * 2 + 1] = (fy * 0.90 + fz * 0.34 - fx * 0.24) * 0.78 + 0.5;

    // Subtle basal ambient darkening where rock meets soil
    const baseAO = smoothstep(-0.82 * params.scale[1], -0.25 * params.scale[1], vy) * 0.22 + 0.78;
    colors[i * 3] = cr * baseAO;
    colors[i * 3 + 1] = cg * baseAO;
    colors[i * 3 + 2] = cb * baseAO;
  }

  // Volume-preserving 3-pass Taubin mesh fairing: guarantees weathered natural rock contours with ZERO spiky vertices
  applyTaubinFairing(positions, indices, 3, 0.46, -0.482);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a true open 3D watertight volcanic arch rock geometry (both feet closed, zero UV smearing)
 * so fish & crabs can pass freely underneath.
 */
function buildVolcanicArchGeometry(seed: number): THREE.BufferGeometry {
  const spineSteps = 34;
  const radialSegs = 20;
  const ringVerts = radialSegs + 1;
  const tubeVertCount = (spineSteps + 1) * ringVerts;
  // Dedicated start-foot & end-foot cap rings (radialSegs perimeter + 1 center each)
  const capVertsPerEnd = radialSegs + 1;
  const vertCount = tubeVertCount + capVertsPerEnd * 2;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  for (let i = 0; i <= spineSteps; i++) {
    const t = i / spineSteps;
    const angle = Math.PI * (1.0 - t);
    const cx = Math.cos(angle) * 0.88;
    const cy = Math.sin(angle) * 0.92;
    const cz = Math.sin(t * Math.PI * 2) * 0.12;

    const tx = Math.sin(angle);
    const ty = -Math.cos(angle);
    const tLen = Math.hypot(tx, ty) || 1;
    const nxPlane = -ty / tLen;
    const nyPlane = tx / tLen;

    const footFlare = 1.0 + (1.0 - Math.sin(t * Math.PI)) * 0.45;
    const baseRad = 0.28 * footFlare;

    for (let j = 0; j < radialSegs; j++) {
      const u = j / radialSegs;
      const phi = u * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const dx = nxPlane * cosP;
      const dy = nyPlane * cosP;
      const dz = sinP * 1.18;

      const crag = fbm3(cx * 1.6 + dx * 1.2, cy * 1.6 + dy * 1.2, cz * 1.6 + dz * 1.2, 3, seed);
      const pores = worley3((cx + dx * 0.35) * 4.2, (cy + dy * 0.35) * 4.2, (cz + dz * 0.35) * 4.2, seed + 61);
      const pit = (1.0 - smoothstep(0.12, 0.34, pores.f1)) * 0.055;

      const r = baseRad * (0.82 + crag * 0.34) - pit;
      const vx = cx + dx * r;
      let vy = cy + dy * r;
      const vz = cz + dz * r;

      if (vy < 0) vy *= 0.15;

      const idx = i * ringVerts + j;
      positions[idx * 3] = vx;
      positions[idx * 3 + 1] = vy;
      positions[idx * 3 + 2] = vz;

      uvs[idx * 2] = u * 2.0;
      uvs[idx * 2 + 1] = t * 4.0;

      const ao = clamp(0.72 + crag * 0.30 - pit * 1.8, 0.48, 1.04);
      colors[idx * 3] = ao;
      colors[idx * 3 + 1] = ao * 0.98;
      colors[idx * 3 + 2] = ao * 0.97;
    }

    // Exact bit-for-bit 3D seam wrap at j = radialSegs -> j = 0
    const firstIdx = i * ringVerts;
    const seamIdx = i * ringVerts + radialSegs;
    positions[seamIdx * 3] = positions[firstIdx * 3];
    positions[seamIdx * 3 + 1] = positions[firstIdx * 3 + 1];
    positions[seamIdx * 3 + 2] = positions[firstIdx * 3 + 2];
    uvs[seamIdx * 2] = 2.0;
    uvs[seamIdx * 2 + 1] = t * 4.0;
    colors[seamIdx * 3] = colors[firstIdx * 3];
    colors[seamIdx * 3 + 1] = colors[firstIdx * 3 + 1];
    colors[seamIdx * 3 + 2] = colors[firstIdx * 3 + 2];
  }

  for (let i = 0; i < spineSteps; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  // Seal both start foot (i = 0) and end foot (i = spineSteps) with dedicated 2D-polar-UV caps
  const emitFootCap = (ringIndex: number, capBaseVert: number, isStartFoot: boolean) => {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < radialSegs; j++) {
      const src = (ringIndex * ringVerts + j) * 3;
      const dst = (capBaseVert + j) * 3;
      positions[dst] = positions[src];
      positions[dst + 1] = positions[src + 1];
      positions[dst + 2] = positions[src + 2];
      cx += positions[src];
      cy += positions[src + 1];
      cz += positions[src + 2];

      const phi = (j / radialSegs) * Math.PI * 2;
      const dstUv = (capBaseVert + j) * 2;
      uvs[dstUv] = 0.5 + 0.38 * Math.cos(phi);
      uvs[dstUv + 1] = 0.5 + 0.38 * Math.sin(phi);

      colors[dst] = 0.68;
      colors[dst + 1] = 0.66;
      colors[dst + 2] = 0.65;
    }

    const centerVert = capBaseVert + radialSegs;
    positions[centerVert * 3] = cx / radialSegs;
    positions[centerVert * 3 + 1] = cy / radialSegs;
    positions[centerVert * 3 + 2] = cz / radialSegs;
    uvs[centerVert * 2] = 0.5;
    uvs[centerVert * 2 + 1] = 0.5;
    colors[centerVert * 3] = 0.64;
    colors[centerVert * 3 + 1] = 0.62;
    colors[centerVert * 3 + 2] = 0.61;

    for (let j = 0; j < radialSegs; j++) {
      const jNext = (j + 1) % radialSegs;
      if (isStartFoot) {
        // Cancels tube start edge (a -> d = j -> j+1) via (j+1 -> j)
        indices.push(centerVert, capBaseVert + jNext, capBaseVert + j);
      } else {
        // Cancels tube end edge (c -> b = j+1 -> j) via (j -> j+1)
        indices.push(centerVert, capBaseVert + j, capBaseVert + jNext);
      }
    }
  };

  emitFootCap(0, tubeVertCount, true);
  emitFootCap(spineSteps, tubeVertCount + capVertsPerEnd, false);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

interface BranchTubeSpec {
  points: THREE.Vector3[];
  rStart: number;
  rEnd: number;
  tubularSegments: number;
  radialSegments: number;
  flutes: number;
  fluteAmp: number;
  twist: number;
  brokenTip?: boolean;
  flareBase?: number;
  seed: number;
}

/**
 * Extrudes a rotation-minimizing (Bishop parallel-transport) tapered gnarled driftwood branch
 * with longitudinal bark furrows, root collar flare, and either tapered tip or broken splintered snag.
 */
function buildSplineBranchGeometry(spec: BranchTubeSpec): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(spec.points, false, 'centripetal', 0.5);
  const tSegs = spec.tubularSegments;
  const rSegs = spec.radialSegments;
  const ringVerts = rSegs + 1;
  const tubeVertCount = (tSegs + 1) * ringVerts;
  // Dedicated start-cap & end-cap vertex rings (rSegs perimeter + 1 center each) so caps have
  // crisp outward cross-section normals AND 2D polar wood-ring UVs (zero 1D barcode UV smearing!)
  const capVertsPerEnd = rSegs + 1;
  const totalVerts = tubeVertCount + capVertsPerEnd * 2;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);
  const indices: number[] = [];

  const tangents: THREE.Vector3[] = [];
  const samplePts: THREE.Vector3[] = [];
  for (let i = 0; i <= tSegs; i++) {
    const t = i / tSegs;
    samplePts.push(curve.getPoint(t));
    tangents.push(curve.getTangent(t).normalize());
  }

  // Parallel transport frames
  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];
  const initUp =
    Math.abs(tangents[0].y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  let curN = new THREE.Vector3().crossVectors(tangents[0], initUp).normalize();
  let curB = new THREE.Vector3().crossVectors(tangents[0], curN).normalize();
  normals.push(curN.clone());
  binormals.push(curB.clone());

  for (let i = 1; i <= tSegs; i++) {
    const prevT = tangents[i - 1];
    const nextT = tangents[i];
    const axis = new THREE.Vector3().crossVectors(prevT, nextT);
    if (axis.lengthSq() > 1e-8) {
      axis.normalize();
      const angle = Math.acos(clamp(prevT.dot(nextT), -1, 1));
      curN = curN.clone().applyAxisAngle(axis, angle).normalize();
    }
    curB = new THREE.Vector3().crossVectors(nextT, curN).normalize();
    normals.push(curN.clone());
    binormals.push(curB.clone());
  }

  const totalLen = Math.max(0.2, curve.getLength());

  for (let i = 0; i <= tSegs; i++) {
    const t = i / tSegs;
    const pt = samplePts[i];
    const N = normals[i];
    const B = binormals[i];
    const T = tangents[i];

    let baseR = lerp(spec.rStart, spec.rEnd, t ** 0.82);
    if (spec.flareBase && t < 0.24) {
      const f = 1.0 - t / 0.24;
      baseR *= 1.0 + spec.flareBase * f * f;
    }
    if (!spec.brokenTip && t > 0.88) {
      const tipFade = (1.0 - t) / 0.12;
      baseR *= clamp(tipFade ** 0.55, 0.08, 1.0);
    }

    const vCoord = (t * totalLen) / Math.max(0.18, spec.rStart * 4.5);

    for (let j = 0; j < rSegs; j++) {
      const u = j / rSegs;
      const theta = u * Math.PI * 2;
      const fluteWave =
        Math.sin(theta * spec.flutes + t * spec.twist) * 0.6 +
        Math.sin(theta * (spec.flutes * 2 + 1) - t * spec.twist * 0.7 + spec.seed) * 0.4;
      const barkNoise =
        fbm3(
          Math.cos(theta) * 1.8 + t * 2.5,
          Math.sin(theta) * 1.8,
          t * 4.2,
          3,
          spec.seed
        ) - 0.5;

      const rad = Math.max(
        0.006,
        baseR * (1.0 + fluteWave * spec.fluteAmp + barkNoise * 0.22)
      );

      const dir = new THREE.Vector3()
        .addScaledVector(N, Math.cos(theta))
        .addScaledVector(B, Math.sin(theta));

      const vx = pt.x + dir.x * rad;
      const vy = pt.y + dir.y * rad;
      const vz = pt.z + dir.z * rad;

      let tipOffset = 0;
      if (spec.brokenTip && i === tSegs) {
        tipOffset =
          (Math.sin(theta * 5 + spec.seed) * 0.5 + 0.5) * spec.rEnd * 1.15;
      }

      const idx = i * ringVerts + j;
      positions[idx * 3] = vx + T.x * tipOffset;
      positions[idx * 3 + 1] = vy + T.y * tipOffset;
      positions[idx * 3 + 2] = vz + T.z * tipOffset;

      uvs[idx * 2] = u * 1.5;
      uvs[idx * 2 + 1] = vCoord;

      const furrowAO = clamp(0.78 + fluteWave * 0.20 + t * 0.12, 0.56, 1.10);
      colors[idx * 3] = furrowAO * lerp(0.90, 1.04, t);
      colors[idx * 3 + 1] = furrowAO * lerp(0.88, 1.02, t);
      colors[idx * 3 + 2] = furrowAO * lerp(0.86, 1.00, t);
    }

    // Exact bit-for-bit 3D seam weld at j = rSegs -> j = 0
    const firstIdx = i * ringVerts;
    const seamIdx = i * ringVerts + rSegs;
    positions[seamIdx * 3] = positions[firstIdx * 3];
    positions[seamIdx * 3 + 1] = positions[firstIdx * 3 + 1];
    positions[seamIdx * 3 + 2] = positions[firstIdx * 3 + 2];
    uvs[seamIdx * 2] = 1.5;
    uvs[seamIdx * 2 + 1] = vCoord;
    colors[seamIdx * 3] = colors[firstIdx * 3];
    colors[seamIdx * 3 + 1] = colors[firstIdx * 3 + 1];
    colors[seamIdx * 3 + 2] = colors[firstIdx * 3 + 2];
  }

  for (let i = 0; i < tSegs; i++) {
    for (let j = 0; j < rSegs; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  // Dedicated watertight 2D-polar-UV start & end caps
  const emitBranchCap = (ringIndex: number, capBaseVert: number, isStart: boolean, shade: number) => {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let j = 0; j < rSegs; j++) {
      const src = (ringIndex * ringVerts + j) * 3;
      const dst = (capBaseVert + j) * 3;
      positions[dst] = positions[src];
      positions[dst + 1] = positions[src + 1];
      positions[dst + 2] = positions[src + 2];
      cx += positions[src];
      cy += positions[src + 1];
      cz += positions[src + 2];

      const theta = (j / rSegs) * Math.PI * 2;
      const dstUv = (capBaseVert + j) * 2;
      uvs[dstUv] = 0.5 + 0.36 * Math.cos(theta);
      uvs[dstUv + 1] = 0.5 + 0.36 * Math.sin(theta);

      colors[dst] = shade;
      colors[dst + 1] = shade * 0.96;
      colors[dst + 2] = shade * 0.91;
    }

    const centerVert = capBaseVert + rSegs;
    positions[centerVert * 3] = cx / rSegs;
    positions[centerVert * 3 + 1] = cy / rSegs;
    positions[centerVert * 3 + 2] = cz / rSegs;
    uvs[centerVert * 2] = 0.5;
    uvs[centerVert * 2 + 1] = 0.5;
    colors[centerVert * 3] = shade * 1.06;
    colors[centerVert * 3 + 1] = shade * 1.01;
    colors[centerVert * 3 + 2] = shade * 0.95;

    for (let j = 0; j < rSegs; j++) {
      const jNext = (j + 1) % rSegs;
      if (isStart) {
        indices.push(centerVert, capBaseVert + jNext, capBaseVert + j);
      } else {
        indices.push(centerVert, capBaseVert + j, capBaseVert + jNext);
      }
    }
  };

  emitBranchCap(0, tubeVertCount, true, 0.68);
  emitBranchCap(tSegs, tubeVertCount + capVertsPerEnd, false, 0.92);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a 100% watertight double-walled hollow bark log tunnel with stitched wood-thickness rims
 * along both jagged ends, both underside slit edges, and the smooth oval side knot-hole window!
 */
function buildHollowShelterLogGeometry(seed: number): THREE.BufferGeometry {
  const lenSegs = 30;
  const arcSegs = 26;
  const gridCols = arcSegs + 1;
  const gridVerts = (lenSegs + 1) * gridCols;
  const parts: THREE.BufferGeometry[] = [];

  const HOLE_T = 0.56;
  const HOLE_THETA = 0.28;
  const HOLE_SCALE_T = 2.3;
  const HOLE_SCALE_TH = 0.92;
  const HOLE_RAD = 0.31;

  // 1) Active cell mask (false inside side knot-hole window)
  const active: boolean[][] = Array.from({ length: lenSegs }, () =>
    Array.from({ length: arcSegs }, () => true)
  );
  for (let i = 0; i < lenSegs; i++) {
    const tMid = (i + 0.5) / lenSegs;
    for (let j = 0; j < arcSegs; j++) {
      const thetaMid = -Math.PI * 0.38 + ((j + 0.5) / arcSegs) * Math.PI * 1.76;
      const dist = Math.hypot(
        (tMid - HOLE_T) * HOLE_SCALE_T,
        (thetaMid - HOLE_THETA) * HOLE_SCALE_TH
      );
      if (dist < HOLE_RAD) {
        active[i][j] = false;
      }
    }
  }

  // 2) Precompute unified (t, theta) grid, snapping knot-hole boundary vertices smoothly onto the oval contour
  const gridT = new Float32Array(gridVerts);
  const gridTheta = new Float32Array(gridVerts);
  for (let i = 0; i <= lenSegs; i++) {
    const rawT = i / lenSegs;
    for (let j = 0; j <= arcSegs; j++) {
      const rawTheta = -Math.PI * 0.38 + (j / arcSegs) * Math.PI * 1.76;
      let hasActive = false;
      let hasInactive = false;
      for (let di = -1; di <= 0; di++) {
        for (let dj = -1; dj <= 0; dj++) {
          const ci = i + di;
          const cj = j + dj;
          if (ci >= 0 && ci < lenSegs && cj >= 0 && cj < arcSegs) {
            if (active[ci][cj]) hasActive = true;
            else hasInactive = true;
          }
        }
      }

      let t = rawT;
      let theta = rawTheta;
      if (hasActive && hasInactive) {
        const dt = (rawT - HOLE_T) * HOLE_SCALE_T;
        const dth = (rawTheta - HOLE_THETA) * HOLE_SCALE_TH;
        const d = Math.hypot(dt, dth);
        if (d > 1e-4) {
          const scale = HOLE_RAD / d;
          const snapT = HOLE_T + (dt * scale) / HOLE_SCALE_T;
          const snapTheta = HOLE_THETA + (dth * scale) / HOLE_SCALE_TH;
          t = lerp(rawT, clamp(snapT, 0.04, 0.96), 0.78);
          theta = lerp(rawTheta, snapTheta, 0.78);
        }
      }

      const k = i * gridCols + j;
      gridT[k] = t;
      gridTheta[k] = theta;
    }
  }

  // 3) Evaluate outer (r=0.42) & inner (r=0.315) shell vertex grids
  const outerPos = new Float32Array(gridVerts * 3);
  const outerUvs = new Float32Array(gridVerts * 2);
  const outerCols = new Float32Array(gridVerts * 3);

  const innerPos = new Float32Array(gridVerts * 3);
  const innerUvs = new Float32Array(gridVerts * 2);
  const innerCols = new Float32Array(gridVerts * 3);

  const R_OUTER = 0.42;
  const R_INNER = 0.315;
  const CENTER_Y_LIFT = R_OUTER * 0.92;

  for (let i = 0; i <= lenSegs; i++) {
    for (let j = 0; j <= arcSegs; j++) {
      const k = i * gridCols + j;
      const t = gridT[k];
      const theta = gridTheta[k];
      const uNorm = (theta + Math.PI * 0.38) / (Math.PI * 1.76);

      const x = (t - 0.5) * 1.8;
      const curveZ = Math.sin(t * Math.PI) * 0.14;
      const curveY = Math.sin(t * Math.PI) * 0.05;

      const bark =
        Math.sin(theta * 11 + t * 5.0) * 0.030 +
        (fbm3(t * 4.0, Math.cos(theta) * 2.5, Math.sin(theta) * 2.5, 3, seed) - 0.5) * 0.075;

      const knotDist = Math.hypot((t - HOLE_T) * HOLE_SCALE_T, (theta - HOLE_THETA) * HOLE_SCALE_TH);
      const knotFlare = knotDist < 0.46 ? (0.46 - knotDist) * 0.075 : 0;

      const endJag = Math.sin(theta * 4 + seed) * 0.085 + Math.cos(theta * 7) * 0.045;
      const xWarped =
        x +
        (t < 0.12
          ? -endJag * (1 - t / 0.12)
          : t > 0.88
          ? endJag * ((t - 0.88) / 0.12)
          : 0);

      const rOut = R_OUTER + bark + knotFlare;
      const rIn = R_INNER + bark * 0.38 + knotFlare * 0.55;

      outerPos[k * 3] = xWarped;
      outerPos[k * 3 + 1] = curveY + Math.sin(theta) * rOut + CENTER_Y_LIFT;
      outerPos[k * 3 + 2] = curveZ + Math.cos(theta) * rOut;
      outerUvs[k * 2] = uNorm * 2.2;
      outerUvs[k * 2 + 1] = t * 3.0;

      const shadeOut = clamp(0.80 + bark * 2.8, 0.54, 1.08);
      outerCols[k * 3] = shadeOut;
      outerCols[k * 3 + 1] = shadeOut * 0.97;
      outerCols[k * 3 + 2] = shadeOut * 0.94;

      innerPos[k * 3] = xWarped;
      innerPos[k * 3 + 1] = curveY + Math.sin(theta) * rIn + CENTER_Y_LIFT;
      innerPos[k * 3 + 2] = curveZ + Math.cos(theta) * rIn;
      innerUvs[k * 2] = uNorm * 2.0;
      innerUvs[k * 2 + 1] = t * 3.0;

      const shadeIn = 0.46 * clamp(0.78 + bark * 2.2, 0.52, 1.06);
      innerCols[k * 3] = shadeIn;
      innerCols[k * 3 + 1] = shadeIn * 0.96;
      innerCols[k * 3 + 2] = shadeIn * 0.92;
    }
  }

  // 4) Emit Outer bark wall, Inner cavity wall, and 100% watertight Stitched Rim Quads
  const outerIdx: number[] = [];
  const innerIdx: number[] = [];
  const rimPos: number[] = [];
  const rimUvs: number[] = [];
  const rimCols: number[] = [];
  const rimIdx: number[] = [];

  const pushRimQuad = (
    o0: number,
    o1: number,
    i1: number,
    i0: number,
    s0: number,
    s1: number
  ) => {
    const base = rimPos.length / 3;
    rimPos.push(
      outerPos[o0 * 3], outerPos[o0 * 3 + 1], outerPos[o0 * 3 + 2],
      outerPos[o1 * 3], outerPos[o1 * 3 + 1], outerPos[o1 * 3 + 2],
      innerPos[i1 * 3], innerPos[i1 * 3 + 1], innerPos[i1 * 3 + 2],
      innerPos[i0 * 3], innerPos[i0 * 3 + 1], innerPos[i0 * 3 + 2]
    );
    // Crisp non-degenerate 2D wood-thickness UVs (zeroUvTris === 0)
    rimUvs.push(
      0.18, s0,
      0.18, s1,
      0.46, s1,
      0.46, s0
    );
    rimCols.push(
      0.74, 0.71, 0.67,
      0.74, 0.71, 0.67,
      0.54, 0.51, 0.48,
      0.54, 0.51, 0.48
    );
    rimIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < lenSegs; i++) {
    for (let j = 0; j < arcSegs; j++) {
      if (!active[i][j]) continue;

      const a = i * gridCols + j;
      const b = (i + 1) * gridCols + j;
      const c = (i + 1) * gridCols + (j + 1);
      const d = i * gridCols + (j + 1);

      // Outer bark (+e_r outward)
      outerIdx.push(a, b, d, b, c, d);
      // Inner hollow cavity (-e_r outward into tunnel)
      innerIdx.push(a, d, b, b, d, c);

      // Stitch exposed boundary edges (half-edge cancelled against outer & inner walls!)
      const sJ0 = (j / arcSegs) * 2.2;
      const sJ1 = ((j + 1) / arcSegs) * 2.2;
      const sI0 = (i / lenSegs) * 3.0;
      const sI1 = ((i + 1) / lenSegs) * 3.0;

      if (i === 0 || !active[i - 1][j]) {
        pushRimQuad(a, d, d, a, sJ0, sJ1);
      }
      if (i === lenSegs - 1 || !active[i + 1][j]) {
        pushRimQuad(c, b, b, c, sJ1, sJ0);
      }
      if (j === 0 || !active[i][j - 1]) {
        pushRimQuad(b, a, a, b, sI1, sI0);
      }
      if (j === arcSegs - 1 || !active[i][j + 1]) {
        pushRimQuad(d, c, c, d, sI0, sI1);
      }
    }
  }

  const makePart = (
    posArr: Float32Array,
    uvArr: Float32Array,
    colArr: Float32Array,
    idxArr: number[]
  ): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    g.setIndex(idxArr);
    g.computeVertexNormals();
    return g;
  };

  parts.push(makePart(outerPos, outerUvs, outerCols, outerIdx));
  parts.push(makePart(innerPos, innerUvs, innerCols, innerIdx));
  parts.push(
    makePart(
      new Float32Array(rimPos),
      new Float32Array(rimUvs),
      new Float32Array(rimCols),
      rimIdx
    )
  );

  // Gnarled broken side branch stub atop the hollow log (watertight spline tube with 2D-polar caps)
  parts.push(
    buildSplineBranchGeometry({
      points: [
        new THREE.Vector3(-0.35, 0.68, -0.05),
        new THREE.Vector3(-0.55, 0.92, -0.18),
        new THREE.Vector3(-0.78, 1.08, -0.24),
      ],
      rStart: 0.11,
      rEnd: 0.045,
      tubularSegments: 10,
      radialSegments: 8,
      flutes: 6,
      fluteAmp: 0.18,
      twist: 2.0,
      brokenTip: true,
      seed: seed + 19,
    })
  );

  return mergeGeometries(parts);
}

/**
 * Generates recursive multi-branching driftwood geometries for all 15 driftwood archetypes.
 */
function buildDriftwoodGeometry(
  archetype: DriftwoodArchetype,
  seed: number,
  detail: number
): THREE.BufferGeometry {
  if (archetype === 'hollow_log') {
    return buildHollowShelterLogGeometry(seed);
  }

  const rng = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];

  const addRecursiveBranches = (
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    depth: number,
    maxDepth: number,
    curviness: number,
    droop: number,
    fluteAmp: number,
    brokenTips: boolean
  ) => {
    const steps = 4;
    const pts: THREE.Vector3[] = [origin.clone()];
    let curPos = origin.clone();
    let curDir = dir.clone().normalize();

    for (let s = 1; s <= steps; s++) {
      const jitter = new THREE.Vector3(
        (rng() - 0.5) * curviness,
        (rng() - 0.5) * curviness * 0.75 + droop,
        (rng() - 0.5) * curviness
      );
      curDir.add(jitter).normalize();
      curPos = curPos.clone().addScaledVector(curDir, length / steps);
      pts.push(curPos.clone());
    }

    const rEnd = depth === maxDepth ? Math.max(0.008, radius * 0.22) : radius * 0.56;
    parts.push(
      buildSplineBranchGeometry({
        points: pts,
        rStart: radius,
        rEnd,
        tubularSegments: detail >= 4 ? (depth === 0 ? 20 : 13) : 11,
        radialSegments: depth === 0 ? 11 : depth === 1 ? 8 : 6,
        flutes: depth === 0 ? 7 : 5,
        fluteAmp,
        twist: (rng() - 0.5) * 5.0,
        brokenTip: brokenTips && depth >= maxDepth - 1 && rng() > 0.35,
        flareBase: depth === 0 ? 0.55 : 0.15,
        seed: Math.floor(rng() * 10000),
      })
    );

    if (depth < maxDepth) {
      const childCount = depth === 0 ? (rng() > 0.45 ? 3 : 2) : 2;
      for (let c = 0; c < childCount; c++) {
        const spawnT = 0.52 + (c / childCount) * 0.44;
        const idx = Math.min(pts.length - 1, Math.max(1, Math.round(spawnT * (pts.length - 1))));
        const spawnOrigin = pts[idx].clone();
        const spreadAngle = 0.45 + rng() * 0.55;
        const azimuth = (c / childCount) * Math.PI * 2 + rng() * 1.2;

        const ortho1 =
          Math.abs(curDir.y) < 0.9
            ? new THREE.Vector3(0, 1, 0).cross(curDir).normalize()
            : new THREE.Vector3(1, 0, 0).cross(curDir).normalize();
        const ortho2 = new THREE.Vector3().crossVectors(curDir, ortho1).normalize();

        const childDir = curDir
          .clone()
          .multiplyScalar(Math.cos(spreadAngle))
          .addScaledVector(ortho1, Math.sin(spreadAngle) * Math.cos(azimuth))
          .addScaledVector(ortho2, Math.sin(spreadAngle) * Math.sin(azimuth))
          .normalize();

        addRecursiveBranches(
          spawnOrigin,
          childDir,
          length * (0.62 + rng() * 0.22),
          radius * (0.55 + rng() * 0.12),
          depth + 1,
          maxDepth,
          curviness * 1.18,
          droop,
          fluteAmp * 0.85,
          brokenTips
        );
      }
    }
  };

  switch (archetype) {
    case 'azalea_crown': {
      // Thick gnarled root crown radiating 6 flaring roots outward and upward
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-0.1, 0.12, 0.0),
            new THREE.Vector3(0.0, 0.55, 0.02),
            new THREE.Vector3(0.14, 0.98, -0.06),
          ],
          rStart: 0.26,
          rEnd: 0.13,
          tubularSegments: 16,
          radialSegments: 12,
          flutes: 8,
          fluteAmp: 0.24,
          twist: 2.6,
          brokenTip: true,
          flareBase: 0.65,
          seed,
        })
      );
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2 + (rng() - 0.5) * 0.4;
        const upBias = k % 2 === 0 ? 0.55 : -0.18;
        const dir = new THREE.Vector3(Math.cos(ang), upBias, Math.sin(ang)).normalize();
        addRecursiveBranches(
          new THREE.Vector3(0, 0.42 + (k % 2) * 0.18, 0),
          dir,
          1.05 + rng() * 0.35,
          0.14,
          1,
          3,
          0.52,
          k % 2 === 0 ? 0.04 : -0.10,
          0.20,
          false
        );
      }
      break;
    }

    case 'azalea_cliff': {
      // Sturdy ground-anchoring root collar + asymmetric cliff-cascading root sweeping sideways
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-0.84, 0.0, -0.06),
            new THREE.Vector3(-0.82, 0.32, -0.10),
            new THREE.Vector3(-0.78, 0.64, -0.14),
          ],
          rStart: 0.19,
          rEnd: 0.16,
          tubularSegments: 10,
          radialSegments: 9,
          flutes: 7,
          fluteAmp: 0.22,
          twist: 1.8,
          flareBase: 0.42,
          seed: seed + 11,
        })
      );
      addRecursiveBranches(
        new THREE.Vector3(-0.80, 0.62, -0.14),
        new THREE.Vector3(0.88, 0.25, 0.22),
        1.45,
        0.18,
        0,
        2,
        0.48,
        -0.12,
        0.22,
        false
      );
      addRecursiveBranches(
        new THREE.Vector3(-0.75, 0.56, -0.10),
        new THREE.Vector3(0.55, -0.35, 0.55),
        1.15,
        0.13,
        1,
        3,
        0.55,
        -0.08,
        0.18,
        false
      );
      break;
    }

    case 'azalea_mini': {
      addRecursiveBranches(
        new THREE.Vector3(-0.2, 0.05, 0),
        new THREE.Vector3(0.45, 0.78, 0.15),
        0.78,
        0.095,
        0,
        2,
        0.55,
        0.02,
        0.18,
        false
      );
      break;
    }

    case 'azalea_claw': {
      // Sculpted gnarled crown knot with 5 grasping downward dragon-claw roots
      const crown = new THREE.Vector3(0, 0.95, 0);
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(0, 0.74, 0),
            new THREE.Vector3(0.03, 0.94, -0.02),
            new THREE.Vector3(-0.04, 1.12, 0.03),
          ],
          rStart: 0.19,
          rEnd: 0.11,
          tubularSegments: 10,
          radialSegments: 10,
          flutes: 8,
          fluteAmp: 0.22,
          twist: 2.2,
          brokenTip: true,
          seed: seed + 7,
        })
      );
      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 2 + 0.25;
        const mid = new THREE.Vector3(Math.cos(ang) * 0.48, 0.65, Math.sin(ang) * 0.48);
        const foot = new THREE.Vector3(Math.cos(ang) * 0.74, 0.04, Math.sin(ang) * 0.74);
        parts.push(
          buildSplineBranchGeometry({
            points: [crown.clone(), mid, foot],
            rStart: 0.15,
            rEnd: 0.032,
            tubularSegments: 18,
            radialSegments: 10,
            flutes: 7,
            fluteAmp: 0.22,
            twist: 3.0,
            flareBase: 0.35,
            seed: seed + k * 47,
          })
        );
        // Secondary claw spur
        const spurEnd = new THREE.Vector3(
          Math.cos(ang + 0.35) * 0.86,
          0.16,
          Math.sin(ang + 0.35) * 0.86
        );
        parts.push(
          buildSplineBranchGeometry({
            points: [mid.clone(), spurEnd],
            rStart: 0.068,
            rEnd: 0.016,
            tubularSegments: 10,
            radialSegments: 7,
            flutes: 5,
            fluteAmp: 0.16,
            twist: 2.0,
            seed: seed + k * 91,
          })
        );
      }
      break;
    }

    case 'hornwood_trunk': {
      // Heavy furrowed trunk with dramatic sweep and splintered snags
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-1.05, 0.14, 0.12),
            new THREE.Vector3(-0.35, 0.42, -0.08),
            new THREE.Vector3(0.42, 0.88, -0.04),
            new THREE.Vector3(1.08, 1.28, 0.18),
          ],
          rStart: 0.28,
          rEnd: 0.11,
          tubularSegments: 24,
          radialSegments: 12,
          flutes: 9,
          fluteAmp: 0.26,
          twist: 3.2,
          brokenTip: true,
          flareBase: 0.55,
          seed,
        })
      );
      addRecursiveBranches(
        new THREE.Vector3(-0.22, 0.45, -0.06),
        new THREE.Vector3(0.45, 0.78, -0.55),
        1.05,
        0.14,
        1,
        2,
        0.32,
        0.04,
        0.22,
        true
      );
      addRecursiveBranches(
        new THREE.Vector3(-0.78, 0.22, 0.10),
        new THREE.Vector3(-0.55, -0.15, 0.65),
        0.72,
        0.13,
        1,
        2,
        0.28,
        -0.06,
        0.2,
        true
      );
      break;
    }

    case 'hornwood_spear': {
      // Dynamic 40-degree spear hornwood
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-1.0, 0.08, 0.05),
            new THREE.Vector3(-0.25, 0.48, -0.04),
            new THREE.Vector3(0.55, 0.96, 0.02),
            new THREE.Vector3(1.15, 1.34, 0.10),
          ],
          rStart: 0.21,
          rEnd: 0.045,
          tubularSegments: 22,
          radialSegments: 11,
          flutes: 8,
          fluteAmp: 0.24,
          twist: 2.4,
          brokenTip: true,
          flareBase: 0.6,
          seed,
        })
      );
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-0.15, 0.52, -0.03),
            new THREE.Vector3(0.35, 0.65, 0.34),
            new THREE.Vector3(0.78, 0.82, 0.48),
          ],
          rStart: 0.10,
          rEnd: 0.025,
          tubularSegments: 14,
          radialSegments: 8,
          flutes: 6,
          fluteAmp: 0.18,
          twist: 1.8,
          brokenTip: true,
          seed: seed + 37,
        })
      );
      break;
    }

    case 'hornwood_yfork': {
      // Classic Y-fork driftwood
      const fork = new THREE.Vector3(-0.1, 0.54, 0.0);
      parts.push(
        buildSplineBranchGeometry({
          points: [new THREE.Vector3(-0.88, 0.10, 0.06), new THREE.Vector3(-0.48, 0.32, 0.02), fork],
          rStart: 0.22,
          rEnd: 0.16,
          tubularSegments: 14,
          radialSegments: 11,
          flutes: 8,
          fluteAmp: 0.22,
          twist: 1.6,
          flareBase: 0.5,
          seed,
        })
      );
      addRecursiveBranches(fork, new THREE.Vector3(0.78, 0.62, 0.35), 1.15, 0.13, 1, 2, 0.3, 0.02, 0.2, true);
      addRecursiveBranches(fork, new THREE.Vector3(0.74, 0.38, -0.45), 1.05, 0.11, 1, 2, 0.3, -0.02, 0.2, true);
      break;
    }

    case 'hornwood_stump': {
      // Ancient weathered hollow-topped tree stump with spreading buttress roots
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(0, 0.05, 0),
            new THREE.Vector3(0.04, 0.55, -0.03),
            new THREE.Vector3(-0.03, 1.15, 0.02),
          ],
          rStart: 0.38,
          rEnd: 0.26,
          tubularSegments: 16,
          radialSegments: 14,
          flutes: 10,
          fluteAmp: 0.26,
          twist: 1.5,
          brokenTip: true,
          flareBase: 0.72,
          seed,
        })
      );
      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 2 + rng() * 0.4;
        parts.push(
          buildSplineBranchGeometry({
            points: [
              new THREE.Vector3(Math.cos(ang) * 0.22, 0.36, Math.sin(ang) * 0.22),
              new THREE.Vector3(Math.cos(ang) * 0.52, 0.14, Math.sin(ang) * 0.52),
              new THREE.Vector3(Math.cos(ang + 0.2) * 0.78, 0.03, Math.sin(ang + 0.2) * 0.78),
            ],
            rStart: 0.14,
            rEnd: 0.03,
            tubularSegments: 12,
            radialSegments: 8,
            flutes: 6,
            fluteAmp: 0.2,
            twist: 1.8,
            seed: seed + k * 53,
          })
        );
      }
      break;
    }

    case 'spiderwood_agile': {
      addRecursiveBranches(
        new THREE.Vector3(-0.35, 0.08, 0),
        new THREE.Vector3(0.45, 0.85, 0.12),
        1.1,
        0.10,
        0,
        3,
        0.78,
        0.04,
        0.14,
        false
      );
      break;
    }

    case 'spiderwood_thicket': {
      for (let k = 0; k < 4; k++) {
        const ang = (k / 4) * Math.PI * 2 + 0.3;
        addRecursiveBranches(
          new THREE.Vector3(0, 0.08, 0),
          new THREE.Vector3(Math.cos(ang) * 0.65, 0.72, Math.sin(ang) * 0.65),
          0.95,
          0.075,
          1,
          3,
          0.74,
          0.03,
          0.14,
          false
        );
      }
      break;
    }

    case 'spiderwood_hanging': {
      // Anchored root trunk rising to high knot and cascading fine aerial tendrils downward
      const top = new THREE.Vector3(-0.35, 1.35, -0.15);
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-0.48, 0.0, -0.22),
            new THREE.Vector3(-0.44, 0.68, -0.20),
            top.clone(),
          ],
          rStart: 0.11,
          rEnd: 0.085,
          tubularSegments: 12,
          radialSegments: 8,
          flutes: 6,
          fluteAmp: 0.16,
          twist: 2.2,
          flareBase: 0.38,
          seed: seed + 23,
        })
      );
      for (let k = 0; k < 5; k++) {
        const ang = (k / 5) * Math.PI * 1.4 - 0.3;
        addRecursiveBranches(
          top,
          new THREE.Vector3(Math.cos(ang) * 0.55 + 0.3, -0.65, Math.sin(ang) * 0.55),
          1.15,
          0.072,
          1,
          3,
          0.72,
          -0.14,
          0.13,
          false
        );
      }
      break;
    }

    case 'spiderwood_twig': {
      addRecursiveBranches(
        new THREE.Vector3(-0.35, 0.04, 0),
        new THREE.Vector3(0.85, 0.45, 0.15),
        0.72,
        0.045,
        1,
        3,
        0.70,
        0.02,
        0.12,
        false
      );
      break;
    }

    case 'arch_bridge': {
      // Spanning driftwood arch bridge with anchor roots on both ends
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-1.18, 0.05, 0.08),
            new THREE.Vector3(-0.68, 0.78, -0.06),
            new THREE.Vector3(0.0, 1.06, 0.04),
            new THREE.Vector3(0.72, 0.74, -0.05),
            new THREE.Vector3(1.18, 0.05, 0.06),
          ],
          rStart: 0.16,
          rEnd: 0.14,
          tubularSegments: 28,
          radialSegments: 11,
          flutes: 8,
          fluteAmp: 0.22,
          twist: 3.5,
          flareBase: 0.45,
          seed,
        })
      );
      addRecursiveBranches(
        new THREE.Vector3(-0.15, 1.02, 0.03),
        new THREE.Vector3(0.45, 0.42, 0.55),
        0.78,
        0.075,
        1,
        2,
        0.55,
        -0.06,
        0.16,
        false
      );
      break;
    }

    case 'bonsai_tree': {
      // Handcrafted ADA-style Bonsai Moss Tree:
      // 1) Solid buried taproot core at y=0 curving into a gnarled, twisted multi-bend S-trunk
      const trunkPts = [
        new THREE.Vector3(0, 0.0, 0),
        new THREE.Vector3(0, 0.24, 0),
        new THREE.Vector3(-0.18, 0.54, 0.08),
        new THREE.Vector3(-0.24, 0.84, 0.02),
        new THREE.Vector3(0.12, 1.14, -0.07),
        new THREE.Vector3(0.06, 1.38, 0.03),
        new THREE.Vector3(-0.04, 1.58, 0.01),
      ];
      parts.push(
        buildSplineBranchGeometry({
          points: trunkPts,
          rStart: 0.195,
          rEnd: 0.072,
          tubularSegments: 20,
          radialSegments: 10,
          flutes: 9,
          fluteAmp: 0.22,
          twist: 4.8,
          flareBase: 0.32,
          seed,
        })
      );

      // Sculpted weathered deadwood 'jin' snag on mid-trunk bend for authentic aged bonsai character
      parts.push(
        buildSplineBranchGeometry({
          points: [
            new THREE.Vector3(-0.21, 0.78, 0.04),
            new THREE.Vector3(-0.33, 0.92, -0.08),
            new THREE.Vector3(-0.39, 1.03, -0.14),
          ],
          rStart: 0.055,
          rEnd: 0.014,
          tubularSegments: 6,
          radialSegments: 5,
          flutes: 5,
          fluteAmp: 0.20,
          twist: 2.2,
          brokenTip: true,
          seed: seed + 77,
        })
      );

      // 2) 6 tight gnarled buttress roots arching out from the collar and plunging steeply straight down to y=0
      for (let r = 0; r < 6; r++) {
        const ang = (r / 6) * Math.PI * 2 + 0.28 + (rng() - 0.5) * 0.18;
        const midRad = 0.125 + (r % 2) * 0.025;
        const footRad = 0.165 + (r % 3) * 0.018;
        parts.push(
          buildSplineBranchGeometry({
            points: [
              new THREE.Vector3(0, 0.35, 0),
              new THREE.Vector3(Math.cos(ang) * midRad, 0.18, Math.sin(ang) * midRad),
              new THREE.Vector3(Math.cos(ang + 0.07) * footRad, 0.0, Math.sin(ang + 0.07) * footRad),
            ],
            rStart: 0.10,
            rEnd: 0.036,
            tubularSegments: 7,
            radialSegments: 6,
            flutes: 5,
            fluteAmp: 0.18,
            twist: 1.8,
            seed: seed + r * 31,
          })
        );
      }

      // 3) 6 distinct layered horizontal bonsai branch-cloud twig pads (云片枝托) with secondary & tertiary forking twigs
      const cloudPads: Array<{
        origin: THREE.Vector3;
        elbow: THREE.Vector3;
        center: THREE.Vector3;
        radius: number;
        boughR: number;
        fanCount: number;
      }> = [
        // Tier 1: Lower-left sweeping welcome bough (迎客主枝)
        {
          origin: new THREE.Vector3(-0.19, 0.72, 0.05),
          elbow: new THREE.Vector3(-0.52, 0.80, 0.16),
          center: new THREE.Vector3(-0.80, 0.88, 0.22),
          radius: 0.34,
          boughR: 0.082,
          fanCount: 5,
        },
        // Tier 2: Lower-right counter-balance cloud pad
        {
          origin: new THREE.Vector3(-0.04, 0.96, -0.02),
          elbow: new THREE.Vector3(0.38, 1.03, 0.06),
          center: new THREE.Vector3(0.72, 1.10, 0.12),
          radius: 0.32,
          boughR: 0.074,
          fanCount: 5,
        },
        // Tier 3: Mid-back depth cloud pad
        {
          origin: new THREE.Vector3(0.08, 1.12, -0.06),
          elbow: new THREE.Vector3(-0.04, 1.19, -0.36),
          center: new THREE.Vector3(-0.16, 1.25, -0.64),
          radius: 0.29,
          boughR: 0.066,
          fanCount: 4,
        },
        // Tier 4: Mid-front accent cloud pad
        {
          origin: new THREE.Vector3(0.10, 1.24, 0.0),
          elbow: new THREE.Vector3(0.18, 1.31, 0.32),
          center: new THREE.Vector3(0.26, 1.37, 0.58),
          radius: 0.27,
          boughR: 0.060,
          fanCount: 4,
        },
        // Tier 5: Upper-left sub-crown cloud pad
        {
          origin: new THREE.Vector3(0.03, 1.40, 0.01),
          elbow: new THREE.Vector3(-0.24, 1.47, -0.10),
          center: new THREE.Vector3(-0.48, 1.53, -0.18),
          radius: 0.28,
          boughR: 0.056,
          fanCount: 4,
        },
        // Tier 6: Apex umbrella crown cloud pad (树冠顶托)
        {
          origin: new THREE.Vector3(-0.04, 1.56, 0.01),
          elbow: new THREE.Vector3(0.02, 1.63, 0.02),
          center: new THREE.Vector3(0.06, 1.68, -0.02),
          radius: 0.34,
          boughR: 0.058,
          fanCount: 6,
        },
      ];

      cloudPads.forEach((pad, idx) => {
        // Gnarled sweeping primary bough supporting the horizontal cloud pad
        parts.push(
          buildSplineBranchGeometry({
            points: [pad.origin, pad.elbow, pad.center],
            rStart: pad.boughR,
            rEnd: pad.boughR * 0.46,
            tubularSegments: 9,
            radialSegments: 7,
            flutes: 6,
            fluteAmp: 0.17,
            twist: 2.2,
            seed: seed + 200 + idx * 41,
          })
        );

        const outDir = pad.center.clone().sub(pad.origin);
        outDir.y = 0;
        if (outDir.lengthSq() < 1e-4) outDir.set(1, 0, 0);
        outDir.normalize();
        const baseAz = Math.atan2(outDir.z, outDir.x);

        // Secondary horizontal radiating branches forming a flat slightly-domed cloud pad
        const arcSpan = idx === 5 ? Math.PI * 2.0 : Math.PI * 1.25;
        for (let s = 0; s < pad.fanCount; s++) {
          const frac = idx === 5 ? s / pad.fanCount : pad.fanCount > 1 ? s / (pad.fanCount - 1) - 0.5 : 0;
          const az = baseAz + frac * arcSpan + (rng() - 0.5) * 0.16;
          const secLen = pad.radius * (0.82 + rng() * 0.30);

          const secStart = pad.elbow.clone().lerp(pad.center, 0.65 + (s % 2) * 0.25);
          const secMid = secStart
            .clone()
            .add(new THREE.Vector3(Math.cos(az) * secLen * 0.52, 0.028, Math.sin(az) * secLen * 0.52));
          const secTip = secStart
            .clone()
            .add(new THREE.Vector3(Math.cos(az) * secLen, 0.015 + (rng() - 0.5) * 0.02, Math.sin(az) * secLen));

          parts.push(
            buildSplineBranchGeometry({
              points: [secStart, secMid, secTip],
              rStart: pad.boughR * 0.48,
              rEnd: 0.011,
              tubularSegments: 5,
              radialSegments: 5,
              flutes: 4,
              fluteAmp: 0.12,
              twist: 1.4,
              seed: seed + 400 + idx * 53 + s * 7,
            })
          );

          // Tertiary bifurcating fine twiglets creating a lush flat ADA moss-pad lattice
          for (let side = -1; side <= 1; side += 2) {
            const forkAz = az + side * (0.42 + rng() * 0.18);
            const twigLen = secLen * (0.44 + rng() * 0.16);
            const twigOrigin = secMid.clone();
            const twigTip = twigOrigin
              .clone()
              .add(new THREE.Vector3(Math.cos(forkAz) * twigLen, 0.012, Math.sin(forkAz) * twigLen));

            parts.push(
              buildSplineBranchGeometry({
                points: [twigOrigin, twigTip],
                rStart: pad.boughR * 0.25,
                rEnd: 0.0075,
                tubularSegments: 4,
                radialSegments: 4,
                flutes: 4,
                fluteAmp: 0.08,
                twist: 0.9,
                seed: seed + 700 + idx * 71 + s * 13 + side,
              })
            );
          }
        }
      });
      break;
    }
  }

  return mergeGeometries(parts);
}

/**
 * Closest point on 2D triangle (ax,az)-(bx,bz)-(cx,cz) to (px,pz), returning barycentric (u,v,w) and distSq.
 */
function closestPointOnTriangleXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number
): { u: number; v: number; w: number; distSq: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const acx = cx - ax;
  const acz = cz - az;
  const apx = px - ax;
  const apz = pz - az;

  const d1 = abx * apx + abz * apz;
  const d2 = acx * apx + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    return { u: 1, v: 0, w: 0, distSq: apx * apx + apz * apz };
  }

  const bpx = px - bx;
  const bpz = pz - bz;
  const d3 = abx * bpx + abz * bpz;
  const d4 = acx * bpx + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    return { u: 0, v: 1, w: 0, distSq: bpx * bpx + bpz * bpz };
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3 || 1e-8);
    const qx = ax + v * abx - px;
    const qz = az + v * abz - pz;
    return { u: 1 - v, v, w: 0, distSq: qx * qx + qz * qz };
  }

  const cpx = px - cx;
  const cpz = pz - cz;
  const d5 = abx * cpx + abz * cpz;
  const d6 = acx * cpx + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    return { u: 0, v: 0, w: 1, distSq: cpx * cpx + cpz * cpz };
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6 || 1e-8);
    const qx = ax + w * acx - px;
    const qz = az + w * acz - pz;
    return { u: 1 - w, v: 0, w, distSq: qx * qx + qz * qz };
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6) || 1e-8);
    const qx = bx + w * (cx - bx) - px;
    const qz = bz + w * (cz - bz) - pz;
    return { u: 0, v: 1 - w, w, distSq: qx * qx + qz * qz };
  }

  const denom = 1 / (va + vb + vc || 1e-8);
  const v = vb * denom;
  const w = vc * denom;
  const u = 1 - v - w;
  return { u, v, w, distSq: 0 };
}

/**
 * Precomputes an exact 22x22 local XZ [minSolidY, maxSolidY] column occupancy map of a 3D mesh
 * for O(1) (<400ns) volumetric plant clearance & outward push-out queries!
 */
export function buildLocalOccupancyGrid(
  geometry: THREE.BufferGeometry,
  box: THREE.Box3,
  cols = 22,
  rows = 22
): LocalOccupancyGrid {
  const minX = box.min.x;
  const maxX = Math.max(minX + 0.02, box.max.x);
  const minZ = box.min.z;
  const maxZ = Math.max(minZ + 0.02, box.max.z);
  const cellW = (maxX - minX) / cols;
  const cellD = (maxZ - minZ) / rows;
  const cellRadSq = (Math.hypot(cellW, cellD) * 0.54) ** 2;

  const minY = new Float32Array(cols * rows).fill(Infinity);
  const maxY = new Float32Array(cols * rows).fill(-Infinity);

  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const idx = geometry.getIndex();
  const triCount = idx ? idx.count / 3 : pos.count / 3;

  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
    const bx = pos.getX(i1), by = pos.getY(i1), bz = pos.getZ(i1);
    const cx = pos.getX(i2), cy = pos.getY(i2), cz = pos.getZ(i2);

    const tMinX = Math.min(ax, bx, cx);
    const tMaxX = Math.max(ax, bx, cx);
    const tMinZ = Math.min(az, bz, cz);
    const tMaxZ = Math.max(az, bz, cz);

    const c0 = clamp(Math.floor((tMinX - minX) / cellW), 0, cols - 1);
    const c1 = clamp(Math.floor((tMaxX - minX) / cellW), 0, cols - 1);
    const r0 = clamp(Math.floor((tMinZ - minZ) / cellD), 0, rows - 1);
    const r1 = clamp(Math.floor((tMaxZ - minZ) / cellD), 0, rows - 1);

    for (let r = r0; r <= r1; r++) {
      const cellZ = minZ + (r + 0.5) * cellD;
      for (let c = c0; c <= c1; c++) {
        const cellX = minX + (c + 0.5) * cellW;
        const cp = closestPointOnTriangleXZ(cellX, cellZ, ax, az, bx, bz, cx, cz);
        if (cp.distSq <= cellRadSq) {
          const hitY = cp.u * ay + cp.v * by + cp.w * cy;
          const cellIdx = r * cols + c;
          if (hitY < minY[cellIdx]) minY[cellIdx] = hitY;
          if (hitY > maxY[cellIdx]) maxY[cellIdx] = hitY;
        }
      }
    }
  }

  return { cols, rows, minX, maxX, minZ, maxZ, minY, maxY };
}

/**
 * O(1) volumetric local cylinder clearance check against a prototype's 3D silhouette occupancy grid.
 * Returns true if the vertical cylinder [localBaseY .. localBaseY + localHeight] with radius `localRadius`
 * does NOT intersect solid rock/driftwood (correctly allowing plants under open arch spans!).
 */
export function queryLocalOccupancyClearance(
  grid: LocalOccupancyGrid,
  localX: number,
  localBaseY: number,
  localZ: number,
  localRadius: number,
  localHeight: number
): boolean {
  const padR = Math.max(0.005, localRadius);
  if (
    localX + padR < grid.minX ||
    localX - padR > grid.maxX ||
    localZ + padR < grid.minZ ||
    localZ - padR > grid.maxZ
  ) {
    return true;
  }

  const cellW = (grid.maxX - grid.minX) / grid.cols;
  const cellD = (grid.maxZ - grid.minZ) / grid.rows;
  const c0 = clamp(Math.floor((localX - padR - grid.minX) / cellW), 0, grid.cols - 1);
  const c1 = clamp(Math.floor((localX + padR - grid.minX) / cellW), 0, grid.cols - 1);
  const r0 = clamp(Math.floor((localZ - padR - grid.minZ) / cellD), 0, grid.rows - 1);
  const r1 = clamp(Math.floor((localZ + padR - grid.minZ) / cellD), 0, grid.rows - 1);

  const topY = localBaseY + Math.max(0.02, localHeight);
  const rThresholdSq = (padR + Math.min(cellW, cellD) * 0.36) ** 2;

  for (let r = r0; r <= r1; r++) {
    const cz = grid.minZ + (r + 0.5) * cellD;
    const dz = cz - localZ;
    for (let c = c0; c <= c1; c++) {
      const cellIdx = r * grid.cols + c;
      const hiY = grid.maxY[cellIdx];
      if (hiY === -Infinity) continue;
      const loY = grid.minY[cellIdx];

      // Vertical overlap check (with 8mm safety skin)
      if (topY < loY - 0.008 || localBaseY > hiY + 0.008) continue;

      const cx = grid.minX + (c + 0.5) * cellW;
      const dx = cx - localX;
      if (dx * dx + dz * dz <= rThresholdSq) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Computes tight asymmetric elevation-sliced compound collider boxes directly from the mesh vertex cloud.
 */
function buildSilhouetteCompoundColliders(
  spec: HardscapeProceduralSpec,
  geometry: THREE.BufferGeometry,
  box: THREE.Box3
): LocalColliderBox[] {
  const size = new THREE.Vector3();
  box.getSize(size);
  const hx = size.x * 0.5;
  const hy = size.y * 0.5;
  const hz = size.z * 0.5;
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;

  const fitVertexSliceBox = (
    yLo: number,
    yHi: number,
    xLo = -Infinity,
    xHi = Infinity,
    zLo = -Infinity,
    zHi = Infinity,
    shrinkXZ = 0.88,
    minBottomLift = 0
  ): LocalColliderBox | null => {
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let count = 0;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (y < yLo || y > yHi || x < xLo || x > xHi || z < zLo || z > zHi) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      count++;
    }

    if (count < 4) return null;
    minY = Math.max(minY, minBottomLift);
    if (maxY - minY < 0.03) return null;

    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const ex = Math.max(0.03, (maxX - minX) * 0.5 * shrinkXZ);
    const ey = Math.max(0.025, (maxY - minY) * 0.5 * 0.94);
    const ez = Math.max(0.03, (maxZ - minZ) * 0.5 * shrinkXZ);

    return {
      halfExtents: new THREE.Vector3(ex, ey, ez),
      offset: new THREE.Vector3(cx, cy, cz),
    };
  };

  if (spec.rockArchetype === 'lava_arch' || spec.woodArchetype === 'arch_bridge') {
    const leftFoot = fitVertexSliceBox(0.03, size.y * 0.68, -Infinity, -hx * 0.18, -Infinity, Infinity, 0.86, 0.035);
    const rightFoot = fitVertexSliceBox(0.03, size.y * 0.68, hx * 0.18, Infinity, -Infinity, Infinity, 0.86, 0.035);
    const crownSpan = fitVertexSliceBox(size.y * 0.58, size.y, -hx * 0.82, hx * 0.82, -Infinity, Infinity, 0.86, 0.04);
    const boxes = [leftFoot, rightFoot, crownSpan].filter((b): b is LocalColliderBox => b !== null);
    if (boxes.length >= 2) return boxes;
    return [
      { halfExtents: new THREE.Vector3(hx * 0.25, hy * 0.68, hz * 0.42), offset: new THREE.Vector3(-hx * 0.66, hy * 0.70, 0) },
      { halfExtents: new THREE.Vector3(hx * 0.25, hy * 0.68, hz * 0.42), offset: new THREE.Vector3(hx * 0.66, hy * 0.70, 0) },
      { halfExtents: new THREE.Vector3(hx * 0.70, hy * 0.22, hz * 0.38), offset: new THREE.Vector3(0, size.y * 0.80, 0) },
    ];
  }

  if (spec.woodArchetype === 'hollow_log') {
    return [
      {
        halfExtents: new THREE.Vector3(hx * 0.90, Math.max(0.04, hy * 0.62 - 0.018), hz * 0.15),
        offset: new THREE.Vector3(0, hy * 0.62 + 0.022, -hz * 0.72),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.90, Math.max(0.04, hy * 0.62 - 0.018), hz * 0.15),
        offset: new THREE.Vector3(0, hy * 0.62 + 0.022, hz * 0.72),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.88, hy * 0.16, hz * 0.68),
        offset: new THREE.Vector3(0, size.y * 0.80, 0),
      },
    ];
  }

  if (spec.category === 'driftwood') {
    const boxes: LocalColliderBox[] = [];
    const baseBox = fitVertexSliceBox(0.03, size.y * 0.32, -Infinity, Infinity, -Infinity, Infinity, 0.74, 0.035);
    if (baseBox) boxes.push(baseBox);

    // Split middle & upper trunk/limbs into left/right sub-volumes if wide branching crown
    if (size.x > size.y * 0.95) {
      const midL = fitVertexSliceBox(size.y * 0.28, size.y * 0.68, -Infinity, 0.05, -Infinity, Infinity, 0.68, 0.04);
      const midR = fitVertexSliceBox(size.y * 0.28, size.y * 0.68, -0.05, Infinity, -Infinity, Infinity, 0.68, 0.04);
      if (midL) boxes.push(midL);
      if (midR) boxes.push(midR);
    } else {
      const mid = fitVertexSliceBox(size.y * 0.28, size.y * 0.68, -Infinity, Infinity, -Infinity, Infinity, 0.70, 0.04);
      if (mid) boxes.push(mid);
    }
    const top = fitVertexSliceBox(size.y * 0.64, size.y * 0.96, -Infinity, Infinity, -Infinity, Infinity, 0.64, 0.04);
    if (top) boxes.push(top);

    if (boxes.length > 0) return boxes;
  }

  // Solid Rocks: 4 elevation tiers (plus left/right split for multi-peak clusters) nestled ~4.5mm at bottom
  const rockBoxes: LocalColliderBox[] = [];
  const bands: Array<[number, number, number]> = [
    [0.035, size.y * 0.30, 0.88],
    [size.y * 0.27, size.y * 0.54, 0.87],
    [size.y * 0.51, size.y * 0.76, 0.85],
    [size.y * 0.73, size.y * 0.97, 0.82],
  ];
  const isCluster =
    spec.rockArchetype === 'seiryu_cluster' ||
    spec.rockArchetype === 'ohko_rubble' ||
    spec.rockArchetype === 'river_cobbles';

  for (let bIdx = 0; bIdx < bands.length; bIdx++) {
    const [y0, y1, shrink] = bands[bIdx];
    if (isCluster && bIdx >= 1) {
      const leftB = fitVertexSliceBox(y0, y1, -Infinity, 0.04, -Infinity, Infinity, shrink, 0.045);
      const rightB = fitVertexSliceBox(y0, y1, -0.04, Infinity, -Infinity, Infinity, shrink, 0.045);
      if (leftB) rockBoxes.push(leftB);
      if (rightB) rockBoxes.push(rightB);
    } else {
      const sliceB = fitVertexSliceBox(y0, y1, -Infinity, Infinity, -Infinity, Infinity, shrink, 0.045);
      if (sliceB) rockBoxes.push(sliceB);
    }
  }

  if (rockBoxes.length === 0) {
    const baseHalfY = Math.max(0.03, hy * 0.48 - 0.025);
    rockBoxes.push({
      halfExtents: new THREE.Vector3(hx * 0.76, baseHalfY, hz * 0.76),
      offset: new THREE.Vector3(0, baseHalfY + 0.05, 0),
    });
  }
  return rockBoxes;
}

/**
 * Curates up to 8 rock-safe / bark-safe epiphyte attachment anchors on broad, gently sloped exterior
 * ledges — strictly avoiding narrow peak tips (where horizontal rhizomes stab through or hang in air)
 * and interior cave ceilings!
 */
function computeSafeEpiphyteAnchors(
  spec: HardscapeProceduralSpec,
  geometry: THREE.BufferGeometry,
  box: THREE.Box3,
  grid: LocalOccupancyGrid
): EpiphyteSurfaceAnchor[] {
  const size = new THREE.Vector3();
  box.getSize(size);
  const H = Math.max(0.15, size.y);
  const isFlat = H < 0.72 || spec.rockArchetype === 'seiryu_flat';
  const isBonsai = spec.woodArchetype === 'bonsai_tree';
  const minY = H * (isBonsai ? 0.56 : 0.18);
  const maxY = H * (isBonsai ? 0.96 : isFlat ? 0.84 : 0.70);

  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const idx = geometry.getIndex();
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  const step = Math.max(1, Math.floor(triCount / 750));

  interface Candidate {
    pos: THREE.Vector3;
    norm: THREE.Vector3;
    supportRadius: number;
    score: number;
  }

  const candidates: Candidate[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();

  for (let t = 0; t < triCount; t += step) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

    const ax = pos.getX(i0), ay = pos.getY(i0), az = pos.getZ(i0);
    const bx = pos.getX(i1), by = pos.getY(i1), bz = pos.getZ(i1);
    const cx = pos.getX(i2), cy = pos.getY(i2), cz = pos.getZ(i2);

    const px = (ax + bx + cx) / 3;
    const py = (ay + by + cy) / 3;
    const pz = (az + bz + cz) / 3;
    if (py < minY || py > maxY) continue;

    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-6) continue;
    nx /= area2;
    ny /= area2;
    nz /= area2;

    // Require supportive upward/outward slope (never overhangs, downward cave ceilings, or razor vertical walls)
    if (ny < 0.24 || ny > 0.96) continue;

    // Exterior upper surface check: ensure face isn't buried beneath an overhanging roof of the same mesh
    const cellW = (grid.maxX - grid.minX) / grid.cols;
    const cellD = (grid.maxZ - grid.minZ) / grid.rows;
    const gc = clamp(Math.floor((px - grid.minX) / cellW), 0, grid.cols - 1);
    const gr = clamp(Math.floor((pz - grid.minZ) / cellD), 0, grid.rows - 1);
    const colTopY = grid.maxY[gr * grid.cols + gc];
    if (colTopY > py + 0.14) continue;

    const norm = new THREE.Vector3(nx, ny, nz);
    if (Math.abs(ny) < 0.92) {
      t1.crossVectors(up, norm).normalize();
    } else {
      t1.set(1, 0, 0).cross(norm).normalize();
    }
    t2.crossVectors(norm, t1).normalize();

    // Verify 6-point tangent rhizome disc clearance above surface AND supportive rock mass underneath
    const testR = Math.min(0.12, Math.min(size.x, size.z) * 0.18);
    let clearAbove = true;
    let supportedCount = 0;

    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      const ox = (t1.x * Math.cos(ang) + t2.x * Math.sin(ang)) * testR;
      const oy = (t1.y * Math.cos(ang) + t2.y * Math.sin(ang)) * testR;
      const oz = (t1.z * Math.cos(ang) + t2.z * Math.sin(ang)) * testR;

      // 1) Point lifted 5.5cm outward along face normal must be outside solid stone (no leaf/rhizome stabbing!)
      const liftX = px + ox + nx * 0.055;
      const liftY = py + oy + ny * 0.055;
      const liftZ = pz + oz + nz * 0.055;
      if (!queryLocalOccupancyClearance(grid, liftX, liftY, liftZ, 0.02, 0.12)) {
        clearAbove = false;
        break;
      }

      // 2) Check underlying ledge breadth so horizontal rhizome doesn't jut out off a razor peak
      const sc = clamp(Math.floor((px + ox * 0.75 - grid.minX) / cellW), 0, grid.cols - 1);
      const sr = clamp(Math.floor((pz + oz * 0.75 - grid.minZ) / cellD), 0, grid.rows - 1);
      const neighborTop = grid.maxY[sr * grid.cols + sc];
      if (neighborTop >= py + oy * 0.75 - 0.11) {
        supportedCount++;
      }
    }

    if (!clearAbove || supportedCount < 4) continue;

    // Prefer mid-elevation front/side supportive ledges with full 6/6 broad backing
    const frontBias = pz >= -size.z * 0.15 ? 0.18 : 0.0;
    const slopeQuality = 1.0 - Math.abs(ny - 0.65);
    const score = supportedCount * 0.45 + slopeQuality * 0.8 + frontBias + Math.min(0.25, area2 * 12);

    candidates.push({
      pos: new THREE.Vector3(px, py, pz),
      norm,
      supportRadius: testR,
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score);

  const chosen: EpiphyteSurfaceAnchor[] = [];
  const minSepSq = (Math.max(0.16, Math.min(size.x, size.z) * 0.24)) ** 2;
  for (const cand of candidates) {
    if (chosen.length >= 8) break;
    let tooClose = false;
    for (const prev of chosen) {
      if (prev.position.distanceToSquared(cand.pos) < minSepSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      chosen.push({
        position: cand.pos,
        normal: cand.norm,
        supportRadius: cand.supportRadius,
      });
    }
  }

  // Fallback safe mid-flank anchor if asset is ultra-slender (e.g. spiderwood twig)
  if (chosen.length === 0) {
    chosen.push({
      position: new THREE.Vector3(0, H * 0.45, size.z * 0.15),
      normal: new THREE.Vector3(0, 0.78, 0.62).normalize(),
      supportRadius: 0.08,
    });
  }

  return chosen;
}

/**
 * Generates silhouette-fitted compound physics boxes, 22x22 volumetric occupancy grid,
 * rock-safe epiphyte anchors, and ecological AI anchor points in local prototype coordinates.
 */
function analyzePrototypeFeatures(
  spec: HardscapeProceduralSpec,
  geometry: THREE.BufferGeometry,
  box: THREE.Box3
): {
  colliderBoxes: LocalColliderBox[];
  localCrevicePoints: THREE.Vector3[];
  localOverhangPoints: THREE.Vector3[];
  localPerchPoints: THREE.Vector3[];
  localEpiphyteAnchors: EpiphyteSurfaceAnchor[];
  epiphyteAnchors: EpiphyteSurfaceAnchor[];
  occupancyGrid: LocalOccupancyGrid;
} {
  const size = new THREE.Vector3();
  box.getSize(size);
  const hx = size.x * 0.5;
  const hz = size.z * 0.5;

  const occupancyGrid = buildLocalOccupancyGrid(geometry, box, 22, 22);
  const colliderBoxes = buildSilhouetteCompoundColliders(spec, geometry, box);
  const localEpiphyteAnchors = computeSafeEpiphyteAnchors(spec, geometry, box, occupancyGrid);

  const localCrevicePoints: THREE.Vector3[] = [];
  const localOverhangPoints: THREE.Vector3[] = [];
  const localPerchPoints: THREE.Vector3[] = [];

  if (spec.rockArchetype === 'lava_arch' || spec.woodArchetype === 'arch_bridge') {
    localCrevicePoints.push(
      new THREE.Vector3(0, 0.08, 0),
      new THREE.Vector3(-hx * 0.32, 0.08, hz * 0.2),
      new THREE.Vector3(hx * 0.32, 0.08, -hz * 0.2)
    );
    localOverhangPoints.push(
      new THREE.Vector3(0, size.y * 0.45, 0),
      new THREE.Vector3(0, size.y * 0.42, hz * 0.35)
    );
    localPerchPoints.push(
      new THREE.Vector3(0, size.y * 0.96, 0),
      new THREE.Vector3(-hx * 0.45, size.y * 0.75, 0),
      new THREE.Vector3(hx * 0.45, size.y * 0.75, 0)
    );
  } else if (spec.woodArchetype === 'hollow_log') {
    localCrevicePoints.push(
      new THREE.Vector3(0, 0.10, 0),
      new THREE.Vector3(-hx * 0.55, 0.10, 0),
      new THREE.Vector3(hx * 0.55, 0.10, 0)
    );
    localOverhangPoints.push(new THREE.Vector3(0, size.y * 0.38, 0));
    localPerchPoints.push(
      new THREE.Vector3(0, size.y * 0.95, 0),
      new THREE.Vector3(-hx * 0.4, size.y * 0.88, hz * 0.25)
    );
  } else if (spec.category === 'driftwood') {
    localCrevicePoints.push(
      new THREE.Vector3(-hx * 0.42, 0.08, hz * 0.35),
      new THREE.Vector3(hx * 0.38, 0.08, -hz * 0.38)
    );
    localOverhangPoints.push(
      new THREE.Vector3(hx * 0.45, size.y * 0.48, hz * 0.25),
      new THREE.Vector3(-hx * 0.45, size.y * 0.52, -hz * 0.25)
    );
    localPerchPoints.push(
      new THREE.Vector3(0, size.y * 0.78, 0),
      new THREE.Vector3(hx * 0.52, size.y * 0.65, hz * 0.18),
      new THREE.Vector3(-hx * 0.48, size.y * 0.60, -hz * 0.22)
    );
  } else {
    const isLeaning =
      spec.rockArchetype === 'ohko_overhang' || spec.rockArchetype === 'seiryu_leaning';
    localCrevicePoints.push(
      new THREE.Vector3(hx * 0.78, 0.08, hz * 0.42),
      new THREE.Vector3(-hx * 0.76, 0.08, -hz * 0.44)
    );
    if (isLeaning) {
      localOverhangPoints.push(new THREE.Vector3(hx * 0.62, size.y * 0.36, 0));
    } else {
      localOverhangPoints.push(new THREE.Vector3(0, size.y * 0.42, hz * 0.72));
    }
    // Use real verified broad ledges for shrimp/snail perches + top summit
    for (let i = 0; i < Math.min(3, localEpiphyteAnchors.length); i++) {
      localPerchPoints.push(localEpiphyteAnchors[i].position.clone());
    }
    if (localPerchPoints.length === 0) {
      localPerchPoints.push(new THREE.Vector3(0, size.y * 0.88, 0));
    }
  }

  return {
    colliderBoxes,
    localCrevicePoints,
    localOverhangPoints,
    localPerchPoints,
    localEpiphyteAnchors,
    epiphyteAnchors: localEpiphyteAnchors,
    occupancyGrid,
  };
}

/* ============================================================================
 * Real CC0 Photogrammetry Rocks + Sculta Organic Driftwood/Arch GLB Integration
 * (`public/models/hardscape/cc0_*.glb` & `public/models/hardscape/sculta_*.glb`)
 * ========================================================================== */

type PhotogrammetryScanId =
  | 'cc0_rock_peak_a'
  | 'cc0_rock_ridge_b'
  | 'cc0_rock_strata_slab'
  | 'cc0_boulder_cliff_a'
  | 'cc0_boulder_formation_b'
  | 'cc0_volcanic_stone'
  | 'cc0_river_boulder'
  | 'cc0_rock_angular_sub'
  | 'sculta_hollow_shelter_log'
  | 'sculta_lava_arch'
  | 'sculta_bonsai_tree'
  | 'sculta_azalea_crown'
  | 'sculta_azalea_cliff'
  | 'sculta_azalea_claw'
  | 'sculta_azalea_mini'
  | 'sculta_hornwood_trunk'
  | 'sculta_hornwood_fork'
  | 'sculta_hornwood_stump'
  | 'sculta_spiderwood_cluster'
  | 'sculta_arch_driftwood';

interface PhotogrammetryLobeRecipe {
  scan: PhotogrammetryScanId;
  rotEuler?: [number, number, number];
  scale?: [number, number, number];
  offset?: [number, number, number];
  mirrorX?: boolean;
  shearX?: number;
  shearZ?: number;
}

const PHOTOGRAMMETRY_ROCK_RECIPES: Record<string, PhotogrammetryLobeRecipe[]> = {
  // 18 CC0 Poly Haven Photogrammetry Rocks
  seiryu_main_a: [
    { scan: 'cc0_rock_peak_a', rotEuler: [0.04, 0.25, -0.05], shearX: 0.08 },
  ],
  seiryu_main_b: [
    { scan: 'cc0_boulder_cliff_a', rotEuler: [0.26, 1.15, -0.10], shearX: -0.08 },
  ],
  seiryu_sub: [
    { scan: 'cc0_rock_peak_a', rotEuler: [-0.12, 2.35, 0.20], mirrorX: true, shearX: -0.18 },
  ],
  seiryu_accent: [
    { scan: 'cc0_rock_angular_sub', rotEuler: [0.10, 0.85, -0.06] },
  ],
  seiryu_flat: [
    { scan: 'cc0_rock_ridge_b', rotEuler: [0.0, 0.42, 0.04] },
  ],
  seiryu_peaks: [
    { scan: 'cc0_rock_peak_a', rotEuler: [0.02, 0.18, -0.06], scale: [0.66, 1.04, 0.64], offset: [-0.26, 0.02, 0.0], shearX: -0.10 },
    { scan: 'cc0_boulder_cliff_a', rotEuler: [0.30, 1.85, 0.14], scale: [0.58, 0.82, 0.56], offset: [0.40, 0.0, 0.06], mirrorX: true, shearX: 0.18 },
    { scan: 'cc0_rock_angular_sub', rotEuler: [0.08, -0.75, 0.05], scale: [0.54, 0.54, 0.50], offset: [0.06, 0.0, 0.26] },
  ],
  ohko_main_peak: [
    { scan: 'cc0_rock_peak_a', rotEuler: [0.16, -1.35, 0.14], shearX: 0.18 },
  ],
  ohko_leaning: [
    { scan: 'cc0_boulder_cliff_a', rotEuler: [0.32, -0.82, -0.22], mirrorX: true, shearX: 0.36 },
  ],
  ohko_porous_sub: [
    { scan: 'cc0_boulder_formation_b', rotEuler: [0.20, 1.52, 0.12], shearX: 0.14 },
  ],
  ohko_rubble: [
    { scan: 'cc0_rock_angular_sub', rotEuler: [0.06, 0.40, -0.04], scale: [0.48, 0.38, 0.44], offset: [-0.22, 0.0, 0.05] },
    { scan: 'cc0_boulder_formation_b', rotEuler: [0.10, 2.10, 0.08], scale: [0.36, 0.29, 0.34], offset: [0.25, 0.0, -0.07], mirrorX: true },
    { scan: 'cc0_rock_ridge_b', rotEuler: [-0.05, -1.10, 0.04], scale: [0.28, 0.22, 0.26], offset: [0.05, 0.0, 0.23] },
  ],
  lava_black_main: [
    { scan: 'cc0_volcanic_stone', rotEuler: [0.42, 0.55, 0.58] },
  ],
  lava_red_main: [
    { scan: 'cc0_volcanic_stone', rotEuler: [-0.48, 2.15, -0.62], mirrorX: true, shearX: 0.12 },
  ],
  lava_arch: [
    { scan: 'sculta_lava_arch' },
  ],
  lava_companion: [
    { scan: 'cc0_volcanic_stone', rotEuler: [0.14, -1.25, 0.16] },
  ],
  layered_slate: [
    { scan: 'cc0_rock_strata_slab', rotEuler: [0.02, 0.15, -0.02], scale: [1.0, 1.0, 1.0], offset: [0.0, 0.0, 0.0] },
    { scan: 'cc0_rock_strata_slab', rotEuler: [-0.02, 1.72, 0.03], scale: [0.84, 0.92, 0.84], offset: [-0.06, 0.16, -0.03], mirrorX: true },
    { scan: 'cc0_boulder_formation_b', rotEuler: [0.04, -0.65, 0.02], scale: [0.68, 0.78, 0.68], offset: [0.05, 0.30, 0.02] },
  ],
  river_boulder_large: [
    { scan: 'cc0_river_boulder', rotEuler: [0.06, 0.35, -0.04] },
  ],
  river_cobble_group: [
    { scan: 'cc0_river_boulder', rotEuler: [0.05, 0.20, 0.0], scale: [0.48, 0.38, 0.44], offset: [-0.22, 0.0, 0.05] },
    { scan: 'cc0_river_boulder', rotEuler: [-0.08, 1.90, 0.06], scale: [0.36, 0.28, 0.34], offset: [0.25, 0.0, -0.07], mirrorX: true },
    { scan: 'cc0_river_boulder', rotEuler: [0.04, -1.20, -0.05], scale: [0.26, 0.20, 0.25], offset: [0.05, 0.0, 0.23] },
  ],
  cloud_mist_stone: [
    { scan: 'cc0_boulder_cliff_a', rotEuler: [-0.42, 2.68, 0.28], shearZ: 0.10 },
  ],
  petrified_wood_stone: [
    { scan: 'cc0_boulder_formation_b', rotEuler: [1.12, 0.48, -0.14], shearX: 0.06 },
  ],

  // 15 Sculta C1 Smooth-Blended Organic Driftwood Sculptures
  azalea_giant_crown: [
    { scan: 'sculta_azalea_crown' },
  ],
  azalea_cliff: [
    { scan: 'sculta_azalea_cliff' },
  ],
  azalea_mini: [
    { scan: 'sculta_azalea_mini' },
  ],
  azalea_claw: [
    { scan: 'sculta_azalea_claw' },
  ],
  hornwood_main_trunk: [
    { scan: 'sculta_hornwood_trunk' },
  ],
  hornwood_diagonal: [
    { scan: 'sculta_hornwood_trunk', rotEuler: [0.04, 2.48, -0.12], mirrorX: true, shearX: 0.22 },
  ],
  hornwood_y_fork: [
    { scan: 'sculta_hornwood_fork' },
  ],
  hornwood_stump: [
    { scan: 'sculta_hornwood_stump' },
  ],
  spiderwood_agile_a: [
    { scan: 'sculta_spiderwood_cluster', rotEuler: [0.06, -1.85, -0.08], mirrorX: true, shearX: 0.12 },
  ],
  spiderwood_cluster_b: [
    { scan: 'sculta_spiderwood_cluster' },
  ],
  spiderwood_hanging: [
    { scan: 'sculta_azalea_cliff', rotEuler: [0.04, 2.86, 0.06], mirrorX: true },
  ],
  spiderwood_twig: [
    { scan: 'sculta_azalea_mini', rotEuler: [-0.06, 1.42, 0.10], mirrorX: true },
  ],
  hollow_shelter_log: [
    { scan: 'sculta_hollow_shelter_log' },
  ],
  arch_driftwood: [
    { scan: 'sculta_arch_driftwood' },
  ],
  bonsai_driftwood_tree: [
    { scan: 'sculta_bonsai_tree' },
  ],
};

const cc0ScanCache = new Map<PhotogrammetryScanId, THREE.BufferGeometry>();
let photogrammetryPreloadPromise: Promise<void> | null = null;

function transformPhotogrammetryLobe(
  baseGeom: THREE.BufferGeometry,
  recipe: PhotogrammetryLobeRecipe
): THREE.BufferGeometry {
  const g = baseGeom.clone();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const col = g.getAttribute('color') as THREE.BufferAttribute | undefined;

  const euler = new THREE.Euler(
    recipe.rotEuler?.[0] ?? 0,
    recipe.rotEuler?.[1] ?? 0,
    recipe.rotEuler?.[2] ?? 0
  );
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const sx = (recipe.scale?.[0] ?? 1) * (recipe.mirrorX ? -1 : 1);
  const sy = recipe.scale?.[1] ?? 1;
  const sz = recipe.scale?.[2] ?? 1;
  const ox = recipe.offset?.[0] ?? 0;
  const oy = recipe.offset?.[1] ?? 0;
  const oz = recipe.offset?.[2] ?? 0;
  const shearX = recipe.shearX ?? 0;
  const shearZ = recipe.shearZ ?? 0;

  const v = new THREE.Vector3();
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i) * sx, pos.getY(i) * sy, pos.getZ(i) * sz).applyQuaternion(quat);
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  const spanY = Math.max(0.05, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    const hRel = pos.getY(i) - minY;
    const x = pos.getX(i) + hRel * shearX + ox;
    const y = hRel + oy;
    const z = pos.getZ(i) + hRel * shearZ + oz;
    pos.setXYZ(i, x, y, z);

    // Preserve CC0 mean-curvature crevice AO while adding gentle basal soil-contact darkening
    if (col) {
      const baseAO = smoothstep(0.0, spanY * 0.24, hRel) * 0.16 + 0.84;
      col.setXYZ(i, col.getX(i) * baseAO, col.getY(i) * baseAO, col.getZ(i) * baseAO);
    }
  }

  // CRITICAL: Negative-determinant mirrorX flips handedness — reverse triangle index winding
  // so FrontSide normals & signed volume remain 100% outward!
  if (recipe.mirrorX) {
    const idx = g.getIndex();
    if (idx) {
      const arr = idx.array as Uint16Array | Uint32Array;
      for (let t = 0; t < arr.length; t += 3) {
        const tmp = arr[t + 1];
        arr[t + 1] = arr[t + 2];
        arr[t + 2] = tmp;
      }
      idx.needsUpdate = true;
    }
  }

  pos.needsUpdate = true;
  if (col) col.needsUpdate = true;
  g.computeVertexNormals();
  return g;
}

async function loadRawGlbArrayBuffer(scan: PhotogrammetryScanId): Promise<ArrayBuffer | null> {
  const relUrl = `./models/hardscape/${scan}.glb`;
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const res = await fetch(relUrl);
      if (res.ok) return await res.arrayBuffer();
    } catch {
      // Fallback safely to procedural rock geometry if offline/unavailable
    }
    return null;
  }

  // Node.js headless test / thumbnail verification support
  const gProc = (globalThis as { process?: { versions?: { node?: string }; cwd?: () => string } }).process;
  if (gProc?.versions?.node) {
    try {
      const fsModName = 'node:fs/promises';
      const pathModName = 'node:path';
      const fs = await import(/* @vite-ignore */ fsModName);
      const path = await import(/* @vite-ignore */ pathModName);
      const fullPath = path.resolve(gProc.cwd ? gProc.cwd() : '.', 'public/models/hardscape', `${scan}.glb`);
      const buf = await fs.readFile(fullPath);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    } catch {
      return null;
    }
  }
  return null;
}

function parseGlbFirstMeshGeometry(buffer: ArrayBuffer): Promise<THREE.BufferGeometry | null> {
  if (typeof (globalThis as { ProgressEvent?: unknown }).ProgressEvent === 'undefined' && typeof Event !== 'undefined') {
    (globalThis as { ProgressEvent?: unknown }).ProgressEvent = Event;
  }
  return new Promise((resolve) => {
    const loader = new GLTFLoader();
    loader.parse(
      buffer,
      '',
      (gltf) => {
        let found: THREE.BufferGeometry | null = null;
        gltf.scene.traverse((obj) => {
          if (!found && (obj as THREE.Mesh).isMesh) {
            const g = (obj as THREE.Mesh).geometry.clone();
            // Normalize Sculta VEC4 uint16 COLOR_0 (or missing color) into clean Float32 RGB VEC3
            const rawCol = g.getAttribute('color') as THREE.BufferAttribute | undefined;
            const vCount = g.getAttribute('position').count;
            const rgb = new Float32Array(vCount * 3);
            if (rawCol) {
              for (let i = 0; i < vCount; i++) {
                rgb[i * 3] = rawCol.getX(i);
                rgb[i * 3 + 1] = rawCol.getY(i);
                rgb[i * 3 + 2] = rawCol.getZ(i);
              }
            } else {
              rgb.fill(1.0);
            }
            g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
            if (g.getAttribute('tangent')) {
              g.deleteAttribute('tangent');
            }
            found = g;
          }
        });
        resolve(found);
      },
      () => resolve(null)
    );
  });
}

function buildPhotogrammetryRockGeometry(assetId: string): THREE.BufferGeometry | null {
  const recipes = PHOTOGRAMMETRY_ROCK_RECIPES[assetId];
  if (!recipes || recipes.length === 0) return null;

  const lobes: THREE.BufferGeometry[] = [];
  for (const r of recipes) {
    const base = cc0ScanCache.get(r.scan);
    if (!base) return null;
    lobes.push(transformPhotogrammetryLobe(base, r));
  }
  return mergeGeometries(lobes);
}

function applyGeometryToCachedPrototype(proto: HardscapePrototype, nextGeom: THREE.BufferGeometry): void {
  const localBoundingBox = normalizeAndGroundGeometry(nextGeom, proto.spec.baseDimensions, true);
  const size = new THREE.Vector3();
  localBoundingBox.getSize(size);

  // Swap attributes & index in-place on proto.geometry so EVERY existing THREE.Mesh instance updates automatically!
  proto.geometry.dispose();
  for (const name of ['position', 'normal', 'uv', 'color']) {
    const attr = nextGeom.getAttribute(name);
    if (attr) proto.geometry.setAttribute(name, attr);
  }
  proto.geometry.setIndex(nextGeom.getIndex());
  proto.geometry.computeBoundingBox();
  proto.geometry.computeBoundingSphere();

  const features = analyzePrototypeFeatures(proto.spec, proto.geometry, localBoundingBox);
  proto.localBoundingBox = localBoundingBox;
  proto.boundingRadius = size.length() * 0.5;
  proto.colliderBoxes = features.colliderBoxes;
  proto.localCrevicePoints = features.localCrevicePoints;
  proto.localOverhangPoints = features.localOverhangPoints;
  proto.localPerchPoints = features.localPerchPoints;
  proto.localEpiphyteAnchors = features.localEpiphyteAnchors;
  proto.epiphyteAnchors = features.epiphyteAnchors;
  proto.occupancyGrid = features.occupancyGrid;
  proto.isPhotogrammetryLoaded = true;
}

export function onPhotogrammetryPrototypesUpdated(listener: () => void): () => void {
  photogrammetryListeners.add(listener);
  return () => photogrammetryListeners.delete(listener);
}

/**
 * Preloads all 8 CC0 Poly Haven photogrammetry rock .glb scans once and upgrades all 18 mapped
 * rock prototypes in-place (resolving safely even if offline).
 */
export function preloadPhotogrammetryHardscapeModels(): Promise<void> {
  if (photogrammetryPreloadPromise) return photogrammetryPreloadPromise;

  const allScans: PhotogrammetryScanId[] = [
    'cc0_rock_peak_a',
    'cc0_rock_ridge_b',
    'cc0_rock_strata_slab',
    'cc0_boulder_cliff_a',
    'cc0_boulder_formation_b',
    'cc0_volcanic_stone',
    'cc0_river_boulder',
    'cc0_rock_angular_sub',
    'sculta_hollow_shelter_log',
    'sculta_lava_arch',
    'sculta_bonsai_tree',
    'sculta_azalea_crown',
    'sculta_azalea_cliff',
    'sculta_azalea_claw',
    'sculta_azalea_mini',
    'sculta_hornwood_trunk',
    'sculta_hornwood_fork',
    'sculta_hornwood_stump',
    'sculta_spiderwood_cluster',
    'sculta_arch_driftwood',
  ];

  photogrammetryPreloadPromise = (async () => {
    await Promise.all(
      allScans.map(async (scan) => {
        if (cc0ScanCache.has(scan)) return;
        const ab = await loadRawGlbArrayBuffer(scan);
        if (!ab) return;
        const geom = await parseGlbFirstMeshGeometry(ab);
        if (geom) cc0ScanCache.set(scan, geom);
      })
    );

    if (cc0ScanCache.size === 0) return;

    let updatedAny = false;
    for (const spec of HARDSCAPE_CATALOG) {
      if (!PHOTOGRAMMETRY_ROCK_RECIPES[spec.id]) continue;
      const existing = prototypeCache.get(spec.id);
      if (existing && !existing.isPhotogrammetryLoaded) {
        const nextGeom = buildPhotogrammetryRockGeometry(spec.id);
        if (nextGeom) {
          applyGeometryToCachedPrototype(existing, nextGeom);
          updatedAny = true;
        }
      }
    }

    if (updatedAny) {
      for (const listener of photogrammetryListeners) {
        listener();
      }
    }
  })();

  return photogrammetryPreloadPromise;
}

/**
 * Builds (or fetches from cache) the complete 3D prototype for any catalog hardscape ID.
 * Uses real CC0 Poly Haven photogrammetry rock scans whenever loaded, with smooth Taubin-faired
 * watertight procedural geometry available synchronously at t = 0 ms!
 */
export function getHardscapePrototype(assetId: string): HardscapePrototype | null {
  const cached = prototypeCache.get(assetId);
  if (cached) return cached;

  const spec = HARDSCAPE_SPEC_MAP.get(assetId);
  if (!spec) return null;

  // Kick off background CC0 .glb preload automatically on first access
  void preloadPhotogrammetryHardscapeModels();

  const seed = spec.seed ?? 1001;
  const sub = spec.detailLevel >= 4 ? 4 : 3;
  let geometry: THREE.BufferGeometry | null = null;
  let fromPhotogrammetry = false;

  if (PHOTOGRAMMETRY_ROCK_RECIPES[assetId]) {
    geometry = buildPhotogrammetryRockGeometry(assetId);
    if (geometry) {
      fromPhotogrammetry = true;
    }
  }

  if (!geometry) {
    if (spec.category === 'rock' && spec.rockArchetype) {
      const arch = spec.rockArchetype;
      if (arch === 'lava_arch') {
        geometry = buildVolcanicArchGeometry(seed);
      } else if (arch === 'seiryu_cluster') {
        geometry = mergeGeometries([
          buildSingleRockLobe({
            subdivisions: 4,
            seed,
            archetype: 'seiryu_peak',
            scale: [0.68, 1.05, 0.62],
            offset: [-0.28, 0.05, 0.0],
            shearX: -0.14,
          }),
          buildSingleRockLobe({
            subdivisions: 3,
            seed: seed + 71,
            archetype: 'seiryu_leaning',
            scale: [0.56, 0.78, 0.54],
            offset: [0.46, -0.12, 0.08],
            shearX: 0.24,
          }),
          buildSingleRockLobe({
            subdivisions: 3,
            seed: seed + 137,
            archetype: 'seiryu_cliff',
            scale: [0.52, 0.52, 0.48],
            offset: [0.05, -0.32, 0.34],
          }),
        ]);
      } else if (arch === 'ohko_rubble' || arch === 'river_cobbles') {
        const subArch: RockArchetype = arch === 'ohko_rubble' ? 'ohko_sub' : 'river_boulder';
        geometry = mergeGeometries([
          buildSingleRockLobe({
            subdivisions: 3,
            seed,
            archetype: subArch,
            scale: [0.48, 0.38, 0.44],
            offset: [-0.24, 0, 0.06],
          }),
          buildSingleRockLobe({
            subdivisions: 3,
            seed: seed + 53,
            archetype: subArch,
            scale: [0.36, 0.28, 0.34],
            offset: [0.28, -0.06, -0.08],
          }),
          buildSingleRockLobe({
            subdivisions: 2,
            seed: seed + 99,
            archetype: subArch,
            scale: [0.26, 0.20, 0.25],
            offset: [0.06, -0.12, 0.28],
          }),
        ]);
      } else {
        const shearX =
          arch === 'ohko_overhang'
            ? 0.46
            : arch === 'ohko_spire'
            ? 0.20
            : arch === 'seiryu_leaning'
            ? -0.24
            : arch === 'seiryu_peak'
            ? 0.12
            : 0;
        geometry = buildSingleRockLobe({
          subdivisions: sub,
          seed,
          archetype: arch,
          scale: [1.0, 1.0, 1.0],
          offset: [0, 0, 0],
          shearX,
        });
      }
    } else if (spec.woodArchetype) {
      geometry = buildDriftwoodGeometry(spec.woodArchetype, seed, spec.detailLevel);
    } else {
      geometry = buildSingleRockLobe({
        subdivisions: 3,
        seed,
        archetype: 'seiryu_accent',
        scale: [1, 1, 1],
        offset: [0, 0, 0],
      });
    }
  }

  // Reproject ALL 19 rocks & ALL loaded Sculta wood .glbs with zero-stretch dominant-axis Box UVs
  const reprojectRockUvs = spec.category === 'rock' || fromPhotogrammetry;
  const localBoundingBox = normalizeAndGroundGeometry(
    geometry,
    spec.baseDimensions,
    reprojectRockUvs
  );
  const size = new THREE.Vector3();
  localBoundingBox.getSize(size);
  const boundingRadius = size.length() * 0.5;

  const material = getHardscapeMaterial(spec.materialFamily);
  const features = analyzePrototypeFeatures(spec, geometry, localBoundingBox);

  const proto: HardscapePrototype = {
    spec,
    geometry,
    material,
    localBoundingBox,
    boundingRadius,
    isPhotogrammetryLoaded: fromPhotogrammetry,
    ...features,
  };

  prototypeCache.set(assetId, proto);
  return proto;
}

/**
 * Instantiates a THREE.Group wrapping the procedural/photogrammetry mesh with proper shadows and raycast metadata.
 */
export function instantiateHardscapeMesh(uid: string, proto: HardscapePrototype): THREE.Group {
  const group = new THREE.Group();
  group.name = `hardscape-${proto.spec.id}-${uid}`;

  const mesh = new THREE.Mesh(proto.geometry, proto.material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = `${proto.spec.id}-mesh`;

  const meta = {
    kind: 'hardscape',
    surface: 'hardscape',
    hardscapeUid: uid,
    assetId: proto.spec.id,
    category: proto.spec.category,
    canGlue: Boolean(proto.spec.canGlue),
  };
  group.userData = { ...meta };
  mesh.userData = { ...meta };

  group.add(mesh);
  return group;
}

export function disposeCachedHardscapePrototypes(): void {
  for (const proto of prototypeCache.values()) {
    proto.geometry.dispose();
  }
  prototypeCache.clear();
  for (const mat of materialCache.values()) {
    mat.dispose();
  }
  materialCache.clear();
}
