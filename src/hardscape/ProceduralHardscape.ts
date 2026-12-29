import * as THREE from 'three';
import {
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
}

const prototypeCache = new Map<string, HardscapePrototype>();
const materialCache = new Map<HardscapeMaterialFamily, THREE.MeshStandardMaterial>();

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
 * Shared cached PBR material per rock/driftwood material family with wet-submerged shader.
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
    side: family === 'hornwood' ? THREE.DoubleSide : THREE.FrontSide,
  });

  applyWetSubmergedShader(mat, `family-${family}`);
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
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
  const minY = box.min.y;
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - center.x) * sx;
    const y = (pos.getY(i) - minY) * sy;
    const z = (pos.getZ(i) - center.z) * sz;
    pos.setXYZ(i, x, y, z);

    if (reprojectWorldRockUvs && uv) {
      // Aspect-preserving seamless 3D world-unit rock UV projection:
      // zero atan2 back-seam tearing, zero top-pole pinching, and uniform mineral/vein scale across all rock sizes!
      uv.setXY(
        i,
        (x * 0.80 + z * 0.60) * 0.72 + 0.5,
        (y * 0.88 + z * 0.32 - x * 0.22) * 0.72 + 0.5
      );
    }
  }
  pos.needsUpdate = true;
  if (reprojectWorldRockUvs && uv) {
    uv.needsUpdate = true;
  }
  geometry.computeVertexNormals();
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

  for (let i = 0; i < vertCount; i++) {
    const nx = positions[i * 3];
    const ny = positions[i * 3 + 1];
    const nz = positions[i * 3 + 2];

    let radius = 1.0;
    let cr = 0.92;
    let cg = 0.92;
    let cb = 0.92;

    const arch = params.archetype;

    if (
      arch === 'seiryu_peak' ||
      arch === 'seiryu_cliff' ||
      arch === 'seiryu_leaning' ||
      arch === 'seiryu_accent' ||
      arch === 'seiryu_flat' ||
      arch === 'seiryu_cluster'
    ) {
      // Crisp angular planar facet cleavage + stepped strata ridges + raised white calcite quartz veins
      let facetClip = 1.20;
      let secondClip = 1.25;
      for (const [px, py, pz, pd] of planeNormals) {
        const dot = nx * px + ny * py + nz * pz;
        if (dot > 0.08) {
          const clipVal = pd / (0.30 + 0.70 * dot);
          if (clipVal < facetClip) {
            secondClip = facetClip;
            facetClip = clipVal;
          } else if (clipVal < secondClip) {
            secondClip = clipVal;
          }
        }
      }
      // Sharp dihedral ridge boost where two fracture planes meet
      const edgeCrease = clamp(1.0 - (secondClip - facetClip) * 3.8, 0, 1) * 0.055;

      const ridgeRaw = ridged3(nx * 2.35 + 3.1, ny * 2.85 + 1.4, nz * 2.35 - 2.3, 5, seed);
      const ridge = Math.pow(ridgeRaw, 1.35);
      const strataCoord = ny * 4.2 + nx * 2.15 - nz * 1.05 + ridgeRaw * 0.55;
      const strataStepIdx = Math.floor(strataCoord * 2.6);
      const strataFrac = strataCoord * 2.6 - strataStepIdx;
      // Crisp sawtooth sedimentary cleavage terrace ledges
      const strataTerrace =
        (smoothstep(0.06, 0.24, strataFrac) - strataFrac * 0.65) * 0.13 +
        Math.sin(strataCoord * 3.4 + ridge * 2.6) * 0.055;

      const taper = ny > 0 ? lerp(1.0, arch === 'seiryu_peak' ? 0.38 : 0.60, ny ** 1.38) : 1.08;

      radius =
        clamp(facetClip * 0.74 + ridge * 0.38 + strataTerrace + edgeCrease, 0.40, 1.42) * taper;

      // Crisp branching white calcite quartz vein network
      const warpVein = fbm3(nx * 3.4, ny * 3.4, nz * 3.4, 4, seed + 41);
      const veinField1 = Math.abs(Math.sin(strataCoord * 2.2 + warpVein * 3.6));
      const veinField2 = Math.abs(
        fbm3(nx * 5.2 + 7, ny * 5.2, nz * 5.2 - 3, 4, seed + 89) - 0.5
      );
      const veinField3 = Math.abs(
        fbm3(nx * 8.5 - 2, ny * 7.5 + 4, nz * 8.5, 3, seed + 149) - 0.48
      );
      const veinMask = Math.max(
        1.0 - smoothstep(0.0, 0.068, veinField1),
        (1.0 - smoothstep(0.0, 0.028, veinField2)) * 0.92,
        (1.0 - smoothstep(0.0, 0.018, veinField3)) * 0.65
      );

      // Dark fracture-seam ambient occlusion contrasting bright quartz ridges
      const seamGroove = 1.0 - smoothstep(0.0, 0.14, strataFrac);
      const creviceAO = clamp(0.54 + 0.52 * ridge - seamGroove * 0.22, 0.42, 1.10);
      cr = lerp(0.78 * creviceAO, 1.24, veinMask);
      cg = lerp(0.83 * creviceAO, 1.25, veinMask);
      cb = lerp(0.90 * creviceAO, 1.28, veinMask);
      radius += veinMask * 0.032 - seamGroove * 0.024;
    } else if (
      arch === 'ohko_spire' ||
      arch === 'ohko_overhang' ||
      arch === 'ohko_sub' ||
      arch === 'ohko_rubble'
    ) {
      // Sharp directional 55-deg honeycomb Dragon Stone erosion tubes & raised clay septa ridges
      const tiltU = nx * 0.82 - ny * 0.57;
      const tiltV = nx * 0.57 + ny * 0.82;
      const wBig = worley3(tiltU * 4.3, tiltV * 1.55, nz * 4.3, seed + 17);
      const wMed = worley3(tiltU * 7.8 + 4.1, tiltV * 2.9, nz * 7.8 - 1.9, seed + 59);
      const macro = ridged3(nx * 1.85, ny * 2.1, nz * 1.85, 4, seed + 103);

      // Steep-walled tubular cavities + crisp septa ridge walls between adjacent pores
      const holeBig = Math.pow(1.0 - smoothstep(0.08, 0.31, wBig.f1), 0.78);
      const septaRidge = smoothstep(0.0, 0.14, wBig.f2 - wBig.f1) * 0.065;
      const holeMed = Math.pow(1.0 - smoothstep(0.08, 0.27, wMed.f1), 0.82) * 0.64;
      const cavity = Math.max(holeBig, holeMed);
      const fluting = Math.sin(tiltU * 15.0 + macro * 3.2) * 0.038;

      const spireTaper = ny > 0 ? lerp(1.0, arch === 'ohko_spire' ? 0.35 : 0.55, ny ** 1.28) : 1.06;
      radius = (0.76 + macro * 0.38 + septaRidge + fluting - cavity * 0.31) * spireTaper;

      const ao = lerp(1.08, 0.26, cavity);
      cr = 1.07 * ao;
      cg = 0.94 * ao;
      cb = 0.78 * ao;
    } else if (arch === 'lava_boulder' || arch === 'lava_peak' || arch === 'lava_accent') {
      // Crisp craggy volcanic scoria with raised crater rims & multi-scale vesicular pits
      let lavaClip = 1.22;
      for (let p = 0; p < 5; p++) {
        const [px, py, pz, pd] = planeNormals[p];
        const dot = nx * px + ny * py + nz * pz;
        if (dot > 0.12) lavaClip = Math.min(lavaClip, (pd + 0.12) / (0.36 + 0.64 * dot));
      }
      const crag = Math.pow(ridged3(nx * 2.25, ny * 2.45, nz * 2.25, 5, seed + 19), 1.25);
      const ves1 = worley3(nx * 5.8, ny * 5.8, nz * 5.8, seed + 73);
      const ves2 = worley3(nx * 11.2 + 2.3, ny * 11.2, nz * 11.2 - 4.1, seed + 131);
      const craterRim1 = smoothstep(0.24, 0.34, ves1.f1) * (1.0 - smoothstep(0.34, 0.44, ves1.f1)) * 0.045;
      const pit =
        (1.0 - smoothstep(0.09, 0.30, ves1.f1)) * 0.19 +
        (1.0 - smoothstep(0.09, 0.28, ves2.f1)) * 0.10;
      const taper = arch === 'lava_peak' && ny > 0 ? lerp(1.0, 0.42, ny ** 1.32) : 1.0;

      radius = (clamp(lavaClip * 0.55 + 0.32, 0.58, 0.96) + crag * 0.42 + craterRim1 - pit) * taper;
      const ao = clamp(0.64 + crag * 0.42 - pit * 2.0, 0.30, 1.10);
      cr = ao * 1.05;
      cg = ao * 0.96;
      cb = ao * 0.94;
    } else if (arch === 'layered_slate') {
      // Horizontal sedimentary pancake wafer terraces (千层石)
      const warp = (fbm3(nx * 2.2, ny * 2.2, nz * 2.2, 3, seed + 29) - 0.5) * 0.16;
      const layerF = (ny + 1.0 + warp) * 7.5;
      const layerIdx = Math.floor(layerF);
      const frac = layerF - layerIdx;
      const ledgeJut = ((Math.sin(layerIdx * 12.9898 + seed) * 43758.5453) % 1 + 1) % 1;
      const seamIndent = smoothstep(0.0, 0.16, frac) * (1.0 - smoothstep(0.84, 1.0, frac));
      const rough = fbm3(nx * 3.0, ny * 1.5, nz * 3.0, 3, seed + 67);

      radius = 0.72 + rough * 0.25 + ledgeJut * 0.19 * seamIndent - (1.0 - seamIndent) * 0.11;
      const ao = lerp(0.48, 1.05, seamIndent);
      cr = ao * lerp(0.92, 1.08, ledgeJut);
      cg = ao * lerp(0.90, 1.04, ledgeJut);
      cb = ao * lerp(0.85, 0.98, ledgeJut);
    } else if (arch === 'river_boulder' || arch === 'river_cobbles') {
      // Smooth water-worn triaxial stream boulder
      const gentle = fbm3(nx * 1.45, ny * 1.45, nz * 1.45, 3, seed + 43);
      const subtle = fbm3(nx * 3.1 + 5, ny * 3.1, nz * 3.1, 2, seed + 97);
      radius = 0.84 + gentle * 0.24 + (subtle - 0.5) * 0.05;
      const shade = 0.88 + gentle * 0.2;
      cr = shade;
      cg = shade * 0.99;
      cb = shade * 0.96;
    } else if (arch === 'cloud_mist') {
      // Alpine mountain stone with swirling white marble mist bands
      const crag = ridged3(nx * 2.2, ny * 2.5, nz * 2.2, 4, seed + 53);
      const swirl = fbm3(nx * 2.4, ny * 2.4, nz * 2.4, 4, seed + 113);
      const mistWave = Math.sin((ny * 3.2 + nx * 1.4 + swirl * 2.6) * Math.PI) * 0.5 + 0.5;
      const mistMask = smoothstep(0.55, 0.86, mistWave);
      const taper = ny > 0 ? lerp(1.0, 0.46, ny ** 1.3) : 1.06;

      radius = (0.74 + crag * 0.38) * taper;
      cr = lerp(0.68, 1.18, mistMask);
      cg = lerp(0.70, 1.20, mistMask);
      cb = lerp(0.75, 1.24, mistMask);
    } else if (arch === 'petrified_wood') {
      // Mineralized fractured fossil wood trunk prism
      const theta = Math.atan2(nz, nx);
      const flutes = Math.sin(theta * 9 + fbm3(nx * 3, ny * 2, nz * 3, 3, seed) * 3.5) * 0.07;
      const radialBark = fbm3(Math.cos(theta) * 2.6, ny * 0.9, Math.sin(theta) * 2.6, 4, seed + 37);
      // Stepped broken top shelves
      const sector = Math.floor(((theta + Math.PI) / (Math.PI * 2)) * 5);
      const topStep = 0.72 + (((sector * 37 + seed) % 5) / 5) * 0.35;

      let px = nx * (0.72 + radialBark * 0.26 + flutes);
      let py = clamp(ny, -0.92, topStep);
      let pz = nz * (0.72 + radialBark * 0.26 + flutes);

      // Flat bottom base
      if (py < -0.78) py = -0.78 + (py + 0.78) * 0.18;

      positions[i * 3] = px * params.scale[0] + params.offset[0];
      positions[i * 3 + 1] = py * params.scale[1] + params.offset[1];
      positions[i * 3 + 2] = pz * params.scale[2] + params.offset[2];

      uvs[i * 2] = (theta / (Math.PI * 2) + 0.5) * 2.0;
      uvs[i * 2 + 1] = (py + 1.0) * 1.4;

      const ringColor = Math.sin(Math.hypot(px, pz) * 18 + radialBark * 4) * 0.5 + 0.5;
      colors[i * 3] = lerp(0.78, 1.12, ringColor);
      colors[i * 3 + 1] = lerp(0.74, 1.05, ringColor);
      colors[i * 3 + 2] = lerp(0.68, 0.96, ringColor);
      continue;
    }

    let vx = nx * radius * params.scale[0];
    let vy = ny * radius * params.scale[1];
    let vz = nz * radius * params.scale[2];

    // Gently flatten underside so rock sits naturally with broad footprint
    const minFloor = -0.76 * params.scale[1];
    if (vy < minFloor) {
      vy = minFloor + (vy - minFloor) * 0.16;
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

    // Seamless angled 3D projection UVs (eliminates atan2 wrap seam & top-pole pinching!)
    uvs[i * 2] = (fx * 0.82 + fz * 0.57) * 0.78 + 0.5;
    uvs[i * 2 + 1] = (fy * 0.90 + fz * 0.34 - fx * 0.24) * 0.78 + 0.5;

    // Subtle basal ambient darkening where rock meets soil
    const baseAO = smoothstep(-0.82 * params.scale[1], -0.25 * params.scale[1], vy) * 0.25 + 0.75;
    colors[i * 3] = cr * baseAO;
    colors[i * 3 + 1] = cg * baseAO;
    colors[i * 3 + 2] = cb * baseAO;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a true open 3D volcanic arch rock geometry so fish & crabs can pass underneath.
 */
function buildVolcanicArchGeometry(seed: number): THREE.BufferGeometry {
  const spineSteps = 34;
  const radialSegs = 20;
  const vertCount = (spineSteps + 1) * (radialSegs + 1);

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  for (let i = 0; i <= spineSteps; i++) {
    const t = i / spineSteps; // 0 (left foot) -> 0.5 (crown) -> 1 (right foot)
    const angle = Math.PI * (1.0 - t); // pi -> 0
    const cx = Math.cos(angle) * 0.88;
    const cy = Math.sin(angle) * 0.92;
    const cz = Math.sin(t * Math.PI * 2) * 0.12;

    // Tangent in XY plane
    const tx = Math.sin(angle);
    const ty = -Math.cos(angle);
    const tLen = Math.hypot(tx, ty) || 1;
    const nxPlane = -ty / tLen;
    const nyPlane = tx / tLen;

    // Thicker at feet, sculpted narrower waist at crown
    const footFlare = 1.0 + (1.0 - Math.sin(t * Math.PI)) * 0.45;
    const baseRad = 0.27 * footFlare;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const phi = u * Math.PI * 2;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const dx = nxPlane * cosP;
      const dy = nyPlane * cosP;
      const dz = sinP * 1.18;

      const crag = ridged3(cx * 2.5 + dx * 1.8, cy * 2.5 + dy * 1.8, cz * 2.5 + dz * 1.8, 4, seed);
      const pores = worley3((cx + dx * 0.4) * 6.0, (cy + dy * 0.4) * 6.0, (cz + dz * 0.4) * 6.0, seed + 61);
      const pit = (1.0 - smoothstep(0.11, 0.32, pores.f1)) * 0.08;

      const r = baseRad * (0.78 + crag * 0.46) - pit;
      let vx = cx + dx * r;
      let vy = cy + dy * r;
      let vz = cz + dz * r;

      if (vy < 0) vy *= 0.15;

      const idx = i * (radialSegs + 1) + j;
      positions[idx * 3] = vx;
      positions[idx * 3 + 1] = vy;
      positions[idx * 3 + 2] = vz;

      uvs[idx * 2] = u * 2.0;
      uvs[idx * 2 + 1] = t * 4.0;

      const ao = clamp(0.62 + crag * 0.42 - pit * 2.2, 0.35, 1.06);
      colors[idx * 3] = ao * 1.05;
      colors[idx * 3 + 1] = ao * 0.94;
      colors[idx * 3 + 2] = ao * 0.92;
    }
  }

  for (let i = 0; i < spineSteps; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * (radialSegs + 1) + j;
      const b = (i + 1) * (radialSegs + 1) + j;
      const c = (i + 1) * (radialSegs + 1) + (j + 1);
      const d = i * (radialSegs + 1) + (j + 1);
      // Outward counter-clockwise front-face winding around arch tube cross-section
      indices.push(a, d, b, b, d, c);
    }
  }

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
  // +2 center cap vertices for start and tip
  const totalVerts = (tSegs + 1) * ringVerts + 2;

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

    for (let j = 0; j <= rSegs; j++) {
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
      let vy = pt.y + dir.y * rad;
      const vz = pt.z + dir.z * rad;

      // Jagged splinter displacement on broken driftwood tip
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
      uvs[idx * 2 + 1] = (t * totalLen) / Math.max(0.18, spec.rStart * 4.5);

      const furrowAO = clamp(0.76 + fluteWave * 0.22 + t * 0.14, 0.52, 1.15);
      colors[idx * 3] = furrowAO * lerp(0.88, 1.08, t);
      colors[idx * 3 + 1] = furrowAO * lerp(0.85, 1.05, t);
      colors[idx * 3 + 2] = furrowAO * lerp(0.82, 1.0, t);
    }
  }

  for (let i = 0; i < tSegs; i++) {
    for (let j = 0; j < rSegs; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      // Outward counter-clockwise front-face winding (since N x B = -T)
      indices.push(a, d, b, b, d, c);
    }
  }

  // Cap start & end rings cleanly with matching end-ring UVs (zero UV smearing) & outward normals
  const startCapIdx = (tSegs + 1) * ringVerts;
  const endCapIdx = startCapIdx + 1;
  const endV = totalLen / Math.max(0.18, spec.rStart * 4.5);

  positions[startCapIdx * 3] = samplePts[0].x;
  positions[startCapIdx * 3 + 1] = samplePts[0].y;
  positions[startCapIdx * 3 + 2] = samplePts[0].z;
  uvs[startCapIdx * 2] = 0.75;
  uvs[startCapIdx * 2 + 1] = 0.0;
  colors[startCapIdx * 3] = 0.65;
  colors[startCapIdx * 3 + 1] = 0.62;
  colors[startCapIdx * 3 + 2] = 0.58;

  const endPt = samplePts[tSegs];
  positions[endCapIdx * 3] = endPt.x;
  positions[endCapIdx * 3 + 1] = endPt.y;
  positions[endCapIdx * 3 + 2] = endPt.z;
  uvs[endCapIdx * 2] = 0.75;
  uvs[endCapIdx * 2 + 1] = endV;
  colors[endCapIdx * 3] = 0.95;
  colors[endCapIdx * 3 + 1] = 0.90;
  colors[endCapIdx * 3 + 2] = 0.82;

  for (let j = 0; j < rSegs; j++) {
    // Since N x B = +T: start cap outward is -T (j+1, j) and end cap outward is +T (j, j+1)
    indices.push(startCapIdx, j + 1, j);
    const lastRing = tSegs * ringVerts;
    indices.push(endCapIdx, lastRing + j, lastRing + j + 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a genuine double-walled hollow bark log tunnel with jagged ends and a side knot-hole
 * so Chili Crab, shrimp, and bottom fish can shelter inside!
 */
function buildHollowShelterLogGeometry(seed: number): THREE.BufferGeometry {
  const lenSegs = 28;
  const arcSegs = 24;
  const parts: THREE.BufferGeometry[] = [];

  // Build C-shaped nearly closed hollow bark shell (gap at bottom-side + side knot opening)
  const buildWall = (radiusBase: number, invertNormal: boolean, darkness: number): THREE.BufferGeometry => {
    const vCount = (lenSegs + 1) * (arcSegs + 1);
    const pos = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const cols = new Float32Array(vCount * 3);
    const idx: number[] = [];

    for (let i = 0; i <= lenSegs; i++) {
      const t = i / lenSegs;
      const x = (t - 0.5) * 1.8;
      const curveZ = Math.sin(t * Math.PI) * 0.14;
      const curveY = Math.sin(t * Math.PI) * 0.05;

      for (let j = 0; j <= arcSegs; j++) {
        const u = j / arcSegs;
        // Leave narrow natural weathered slit along underside + jagged end edges
        const theta = -Math.PI * 0.38 + u * Math.PI * 1.76;
        const bark =
          Math.sin(theta * 11 + t * 5.0) * 0.032 +
          (fbm3(t * 4.0, Math.cos(theta) * 2.5, Math.sin(theta) * 2.5, 3, seed) - 0.5) * 0.08;

        // Side knot-hole depression near t=0.55, theta=0.25
        const knotDist = Math.hypot((t - 0.56) * 2.2, (theta - 0.28) * 0.85);
        const knotFlare = knotDist < 0.42 ? (0.42 - knotDist) * 0.08 : 0;

        const r = radiusBase + (invertNormal ? bark * 0.4 : bark) + knotFlare;
        // Jagged weathered ends
        const endJag = Math.sin(theta * 4 + seed) * 0.09 + Math.cos(theta * 7) * 0.05;
        const xWarped = x + (t < 0.12 ? -endJag * (1 - t / 0.12) : t > 0.88 ? endJag * ((t - 0.88) / 0.12) : 0);

        const k = i * (arcSegs + 1) + j;
        pos[k * 3] = xWarped;
        pos[k * 3 + 1] = curveY + Math.sin(theta) * r + radiusBase * 0.92;
        pos[k * 3 + 2] = curveZ + Math.cos(theta) * r;

        uvs[k * 2] = u * 2.2;
        uvs[k * 2 + 1] = t * 3.0;

        const shade = darkness * clamp(0.75 + bark * 3.2, 0.48, 1.12);
        cols[k * 3] = shade;
        cols[k * 3 + 1] = shade * 0.96;
        cols[k * 3 + 2] = shade * 0.92;
      }
    }

    for (let i = 0; i < lenSegs; i++) {
      for (let j = 0; j < arcSegs; j++) {
        const tMid = (i + 0.5) / lenSegs;
        const thetaMid = -Math.PI * 0.38 + ((j + 0.5) / arcSegs) * Math.PI * 1.76;
        // Cut genuine open side knot-hole window!
        if (Math.hypot((tMid - 0.56) * 2.4, (thetaMid - 0.28) * 0.95) < 0.30) {
          continue;
        }
        const a = i * (arcSegs + 1) + j;
        const b = (i + 1) * (arcSegs + 1) + j;
        const c = (i + 1) * (arcSegs + 1) + (j + 1);
        const d = i * (arcSegs + 1) + (j + 1);
        if (invertNormal) {
          idx.push(a, d, b, b, d, c);
        } else {
          idx.push(a, b, d, b, c, d);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };

  parts.push(buildWall(0.42, false, 1.0));
  parts.push(buildWall(0.31, true, 0.48));

  // Add two gnarled broken side branch stubs on top of the hollow log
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
 * Generates tailored compound physics boxes + ecological AI anchor points
 * (crevice shelters, shaded overhangs, shrimp/snail perches) in local prototype coordinates.
 */
function analyzePrototypeFeatures(
  spec: HardscapeProceduralSpec,
  box: THREE.Box3
): {
  colliderBoxes: LocalColliderBox[];
  localCrevicePoints: THREE.Vector3[];
  localOverhangPoints: THREE.Vector3[];
  localPerchPoints: THREE.Vector3[];
} {
  const size = new THREE.Vector3();
  box.getSize(size);
  const hx = size.x * 0.5;
  const hy = size.y * 0.5;
  const hz = size.z * 0.5;

  const colliderBoxes: LocalColliderBox[] = [];
  const localCrevicePoints: THREE.Vector3[] = [];
  const localOverhangPoints: THREE.Vector3[] = [];
  const localPerchPoints: THREE.Vector3[] = [];

  if (spec.rockArchetype === 'lava_arch' || spec.woodArchetype === 'arch_bridge') {
    // True 3-box open arch tunnel collider (left pillar, right pillar, top bridge span)
    colliderBoxes.push(
      {
        halfExtents: new THREE.Vector3(hx * 0.26, hy * 0.72, hz * 0.42),
        offset: new THREE.Vector3(-hx * 0.66, hy * 0.72, 0),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.26, hy * 0.72, hz * 0.42),
        offset: new THREE.Vector3(hx * 0.66, hy * 0.72, 0),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.72, hy * 0.24, hz * 0.38),
        offset: new THREE.Vector3(0, size.y * 0.80, 0),
      }
    );
    // Prime shelter right inside the arch tunnel!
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
    // True hollow tunnel collider nestled 3.5mm into substrate granules
    colliderBoxes.push(
      {
        halfExtents: new THREE.Vector3(hx * 0.90, Math.max(0.04, hy * 0.65 - 0.018), hz * 0.16),
        offset: new THREE.Vector3(0, hy * 0.65 + 0.018, -hz * 0.72),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.90, Math.max(0.04, hy * 0.65 - 0.018), hz * 0.16),
        offset: new THREE.Vector3(0, hy * 0.65 + 0.018, hz * 0.72),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.90, hy * 0.18, hz * 0.72),
        offset: new THREE.Vector3(0, size.y * 0.82, 0),
      }
    );
    // Prime Chili Crab & fish interior tunnel shelter points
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
    // Stable base + slender core trunk compound collider so fish/plants aren't blocked by empty branch air
    colliderBoxes.push(
      {
        halfExtents: new THREE.Vector3(hx * 0.52, hy * 0.28, hz * 0.52),
        offset: new THREE.Vector3(0, hy * 0.28, 0),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.34, hy * 0.58, hz * 0.34),
        offset: new THREE.Vector3(0, hy * 0.96, 0),
      }
    );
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
    // Tapered 2-tier rock compound collider nestled ~5.5mm into 3D substrate pellets so stones never hover on slopes
    const baseHalfY = Math.max(0.03, hy * 0.48 - 0.028);
    colliderBoxes.push(
      {
        halfExtents: new THREE.Vector3(hx * 0.76, baseHalfY, hz * 0.76),
        offset: new THREE.Vector3(0, baseHalfY + 0.055, 0),
      },
      {
        halfExtents: new THREE.Vector3(hx * 0.52, hy * 0.44, hz * 0.52),
        offset: new THREE.Vector3(0, size.y * 0.72, 0),
      }
    );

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
    localPerchPoints.push(
      new THREE.Vector3(0, size.y * 0.92, 0),
      new THREE.Vector3(hx * 0.48, size.y * 0.55, hz * 0.45),
      new THREE.Vector3(-hx * 0.46, size.y * 0.50, -hz * 0.42)
    );
  }

  return {
    colliderBoxes,
    localCrevicePoints,
    localOverhangPoints,
    localPerchPoints,
  };
}

/**
 * Builds (or fetches from cache) the complete procedural 3D prototype for any catalog hardscape ID.
 */
export function getHardscapePrototype(assetId: string): HardscapePrototype | null {
  const cached = prototypeCache.get(assetId);
  if (cached) return cached;

  const spec = HARDSCAPE_SPEC_MAP.get(assetId);
  if (!spec) return null;

  const seed = spec.seed ?? 1001;
  // With 768x768 Nano Banana .webp albedo + 512x512 normal maps carrying micro-relief,
  // sub=4 (5,120 tris) delivers razor-sharp silhouettes at 4x fewer triangles than sub=5!
  const sub = spec.detailLevel >= 4 ? 4 : 3;
  let geometry: THREE.BufferGeometry;

  if (spec.category === 'rock' && spec.rockArchetype) {
    const arch = spec.rockArchetype;
    if (arch === 'lava_arch') {
      geometry = buildVolcanicArchGeometry(seed);
    } else if (arch === 'seiryu_cluster') {
      // 3-peak mountain cluster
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
          ? 0.52
          : arch === 'ohko_spire'
          ? 0.22
          : arch === 'seiryu_leaning'
          ? -0.26
          : arch === 'seiryu_peak'
          ? 0.14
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

  const reprojectRockUvs =
    spec.category === 'rock' && spec.rockArchetype !== 'lava_arch';
  const localBoundingBox = normalizeAndGroundGeometry(
    geometry,
    spec.baseDimensions,
    reprojectRockUvs
  );
  const size = new THREE.Vector3();
  localBoundingBox.getSize(size);
  const boundingRadius = size.length() * 0.5;

  const material = getHardscapeMaterial(spec.materialFamily);
  const features = analyzePrototypeFeatures(spec, localBoundingBox);

  const proto: HardscapePrototype = {
    spec,
    geometry,
    material,
    localBoundingBox,
    boundingRadius,
    ...features,
  };

  prototypeCache.set(assetId, proto);
  return proto;
}

/**
 * Instantiates a THREE.Group wrapping the procedural mesh with proper shadows and raycast metadata.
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
