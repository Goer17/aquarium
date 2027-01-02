import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  getFaunaSpeciesDef,
  type ExtendedFaunaSpeciesDef,
  type SnailShellVariant,
} from './FaunaCatalog';
import { getSpeciesTextures } from './FaunaTextures';

export interface SpeciesRenderAsset {
  speciesId: string;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
}

export type ScultaFaunaArchetypeKey =
  | 'fish_torpedo'
  | 'fish_deep'
  | 'fish_disc'
  | 'fish_betta'
  | 'fish_benthic'
  | 'shrimp_caridean'
  | 'crab_chili'
  | 'snail_nerite'
  | 'snail_trumpet'
  | 'frog_body'
  | 'crayfish_body';

interface ScultaParsedMesh {
  positions: Float32Array;
  normals: Float32Array;
  ao: Float32Array;
  indices: Uint32Array;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  sliceCount: number;
  sliceMidY: Float32Array;
  sliceHalfTop: Float32Array;
  sliceHalfBot: Float32Array;
  sliceHalfW: Float32Array;
}

const SCULTA_GLB_FILES: ReadonlyArray<{
  url: string;
  key?: ScultaFaunaArchetypeKey;
  parts?: Record<string, ScultaFaunaArchetypeKey>;
}> = [
  { url: './models/fauna/sculta_fish_torpedo.glb', key: 'fish_torpedo' },
  { url: './models/fauna/sculta_fish_deep.glb', key: 'fish_deep' },
  { url: './models/fauna/sculta_fish_disc.glb', key: 'fish_disc' },
  { url: './models/fauna/sculta_fish_betta.glb', key: 'fish_betta' },
  { url: './models/fauna/sculta_fish_benthic.glb', key: 'fish_benthic' },
  { url: './models/fauna/sculta_shrimp_caridean.glb', key: 'shrimp_caridean' },
  { url: './models/fauna/sculta_crab_chili.glb', key: 'crab_chili' },
  { url: './models/fauna/sculta_snail_nerite.glb', key: 'snail_nerite' },
  { url: './models/fauna/sculta_snail_trumpet.glb', key: 'snail_trumpet' },
  {
    url: './models/fauna/sculta_frog_crayfish.glb',
    parts: { frog_body: 'frog_body', crayfish_body: 'crayfish_body' },
  },
];

const scultaArchetypeCache = new Map<ScultaFaunaArchetypeKey, ScultaParsedMesh>();
const scultaReadyListeners = new Set<() => void>();
let scultaLoadPromise: Promise<void> | null = null;

function parseScultaBufferGeometry(geom: THREE.BufferGeometry): ScultaParsedMesh | null {
  const posAttr = geom.getAttribute('position');
  if (!posAttr || posAttr.count < 4) return null;

  if (!geom.getAttribute('normal')) {
    geom.computeVertexNormals();
  }
  const normAttr = geom.getAttribute('normal');
  const colAttr = geom.getAttribute('color');
  const idxAttr = geom.getIndex();

  const vCount = posAttr.count;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const ao = new Float32Array(vCount);

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  for (let i = 0; i < vCount; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;

    if (normAttr) {
      normals[i * 3] = normAttr.getX(i);
      normals[i * 3 + 1] = normAttr.getY(i);
      normals[i * 3 + 2] = normAttr.getZ(i);
    } else {
      normals[i * 3 + 1] = 1;
    }

    if (colAttr) {
      const r = colAttr.getX(i);
      const g = colAttr.getY(i);
      const b = colAttr.getZ(i);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      ao[i] = THREE.MathUtils.clamp(0.84 + 0.20 * luma, 0.84, 1.04);
    } else {
      ao[i] = 1.0;
    }
  }

  let indices: Uint32Array;
  if (idxAttr) {
    indices = new Uint32Array(idxAttr.count);
    for (let i = 0; i < idxAttr.count; i++) indices[i] = idxAttr.getX(i);
  } else {
    indices = new Uint32Array(vCount);
    for (let i = 0; i < vCount; i++) indices[i] = i;
  }

  // Compute 24 axial cross-section envelope slices along Z (+maxZ nose -> -minZ tail)
  const sliceCount = 24;
  const rawMinY = new Float32Array(sliceCount).fill(Infinity);
  const rawMaxY = new Float32Array(sliceCount).fill(-Infinity);
  const rawMaxW = new Float32Array(sliceCount).fill(0);
  const spanZ = Math.max(1e-5, maxZ - minZ);

  for (let i = 0; i < vCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const s = THREE.MathUtils.clamp((maxZ - z) / spanZ, 0, 1);
    const bin = Math.min(sliceCount - 1, Math.floor(s * sliceCount));
    if (y < rawMinY[bin]) rawMinY[bin] = y;
    if (y > rawMaxY[bin]) rawMaxY[bin] = y;
    const ax = Math.abs(x);
    if (ax > rawMaxW[bin]) rawMaxW[bin] = ax;
  }

  const fallbackMidY = (minY + maxY) * 0.5;
  const fallbackHalfY = Math.max(1e-3, (maxY - minY) * 0.5);
  const fallbackHalfW = Math.max(1e-3, Math.max(Math.abs(minX), Math.abs(maxX)));
  for (let k = 0; k < sliceCount; k++) {
    if (!Number.isFinite(rawMinY[k])) {
      rawMinY[k] = fallbackMidY - fallbackHalfY * 0.25;
      rawMaxY[k] = fallbackMidY + fallbackHalfY * 0.25;
      rawMaxW[k] = fallbackHalfW * 0.25;
    }
  }

  const sliceMidY = new Float32Array(sliceCount);
  const sliceHalfTop = new Float32Array(sliceCount);
  const sliceHalfBot = new Float32Array(sliceCount);
  const sliceHalfW = new Float32Array(sliceCount);

  // 3-tap box smooth along axial slices so organic operculum/brow local reliefs remain intact!
  for (let k = 0; k < sliceCount; k++) {
    const k0 = Math.max(0, k - 1);
    const k2 = Math.min(sliceCount - 1, k + 1);
    const yLo = (rawMinY[k0] + rawMinY[k] * 2 + rawMinY[k2]) * 0.25;
    const yHi = (rawMaxY[k0] + rawMaxY[k] * 2 + rawMaxY[k2]) * 0.25;
    const wSm = (rawMaxW[k0] + rawMaxW[k] * 2 + rawMaxW[k2]) * 0.25;
    const mid = (yLo + yHi) * 0.5;
    sliceMidY[k] = mid;
    sliceHalfTop[k] = Math.max(fallbackHalfY * 0.12, yHi - mid);
    sliceHalfBot[k] = Math.max(fallbackHalfY * 0.12, mid - yLo);
    sliceHalfW[k] = Math.max(fallbackHalfW * 0.12, wSm);
  }

  return {
    positions,
    normals,
    ao,
    indices,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    sliceCount,
    sliceMidY,
    sliceHalfTop,
    sliceHalfBot,
    sliceHalfW,
  };
}

function sampleScultaSlice(
  m: ScultaParsedMesh,
  s: number
): { midY: number; halfTop: number; halfBot: number; halfW: number } {
  const f = THREE.MathUtils.clamp(s, 0, 1) * (m.sliceCount - 1);
  const i0 = Math.min(m.sliceCount - 2, Math.floor(f));
  const i1 = i0 + 1;
  const t = f - i0;
  return {
    midY: THREE.MathUtils.lerp(m.sliceMidY[i0], m.sliceMidY[i1], t),
    halfTop: THREE.MathUtils.lerp(m.sliceHalfTop[i0], m.sliceHalfTop[i1], t),
    halfBot: THREE.MathUtils.lerp(m.sliceHalfBot[i0], m.sliceHalfBot[i1], t),
    halfW: THREE.MathUtils.lerp(m.sliceHalfW[i0], m.sliceHalfW[i1], t),
  };
}

export function registerScultaArchetypeGeometry(
  key: ScultaFaunaArchetypeKey,
  geom: THREE.BufferGeometry
): void {
  const parsed = parseScultaBufferGeometry(geom);
  if (parsed) {
    scultaArchetypeCache.set(key, parsed);
  }
}

export function getLoadedScultaArchetypeKeys(): ScultaFaunaArchetypeKey[] {
  return Array.from(scultaArchetypeCache.keys());
}

export function onScultaFaunaReady(listener: () => void): () => void {
  scultaReadyListeners.add(listener);
  return () => {
    scultaReadyListeners.delete(listener);
  };
}

export function preloadScultaFaunaArchetypes(): Promise<void> {
  if (scultaLoadPromise) return scultaLoadPromise;

  if (typeof window === 'undefined' || typeof fetch === 'undefined') {
    scultaLoadPromise = Promise.resolve();
    return scultaLoadPromise;
  }

  const loader = new GLTFLoader();
  scultaLoadPromise = Promise.all(
    SCULTA_GLB_FILES.map(async (entry) => {
      try {
        const gltf = await loader.loadAsync(entry.url);
        gltf.scene.updateMatrixWorld(true);
        gltf.scene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (!mesh.isMesh || !mesh.geometry) return;
          const baked = mesh.geometry.clone();
          if (!mesh.matrixWorld.equals(new THREE.Matrix4())) {
            baked.applyMatrix4(mesh.matrixWorld);
          }
          if (entry.key) {
            registerScultaArchetypeGeometry(entry.key, baked);
          } else if (entry.parts) {
            const mapped =
              entry.parts[mesh.name] ??
              entry.parts[mesh.parent?.name ?? ''];
            if (mapped) {
              registerScultaArchetypeGeometry(mapped, baked);
            }
          }
          baked.dispose();
        });
      } catch {
        // Keep seamless procedural watertight fallback if an individual GLB fails to fetch
      }
    })
  ).then(() => {
    rebuildCachedFaunaGeometries();
    for (const cb of scultaReadyListeners) {
      try {
        cb();
      } catch {
        // ignore listener errors
      }
    }
  });

  return scultaLoadPromise;
}

export function whenScultaFaunaReady(): Promise<void> {
  return preloadScultaFaunaArchetypes();
}

const assetCache = new Map<string, SpeciesRenderAsset>();

interface UVRect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

interface AnimMeta {
  axial: number;
  flex: number;
  appendage: number;
  mode: number;
}

interface LoftStation {
  z: number;
  cy: number;
  rx: number;
  ryTop: number;
  ryBot: number;
  axial: number;
  /** Optional cross-section sculpting modifiers for close-up anatomical fidelity */
  dorsalPinch?: number;
  ventralPinch?: number;
  gillIndent?: number;
  mouthCleft?: number;
  pleuronSkirt?: number;
  carapaceRim?: number;
  shade?: number;
}

/* ---------- Exact Non-Overlapping v4 UV Rects Matching FaunaTextures.ts ---------- */
const UV_FISH_BODY: UVRect = { u0: 0.0, u1: 1.0, v0: 0.4, v1: 1.0 };
const UV_FISH_CAUDAL: UVRect = { u0: 0.005, u1: 0.305, v0: 0.02, v1: 0.37 };
const UV_FISH_DORSAL: UVRect = { u0: 0.32, u1: 0.515, v0: 0.02, v1: 0.37 };
const UV_FISH_ANAL: UVRect = { u0: 0.53, u1: 0.695, v0: 0.02, v1: 0.37 };
const UV_FISH_PAIRED: UVRect = { u0: 0.71, u1: 0.805, v0: 0.02, v1: 0.37 };
const UV_FISH_ADIPOSE: UVRect = { u0: 0.815, u1: 0.855, v0: 0.02, v1: 0.37 };
// Exact 1:1 pixel circle on 1024×512 canvas: du=0.12 (122.9px), dv=0.24 (122.9px), center=(0.93, 0.18)
const UV_FISH_EYE: UVRect = { u0: 0.87, u1: 0.99, v0: 0.06, v1: 0.3 };

const UV_SHRIMP_BODY: UVRect = { u0: 0.02, u1: 0.75, v0: 0.25, v1: 0.98 };
const UV_SHRIMP_TAILFAN: UVRect = { u0: 0.76, u1: 0.88, v0: 0.26, v1: 0.96 };
const UV_SHRIMP_LEG: UVRect = { u0: 0.03, u1: 0.34, v0: 0.03, v1: 0.21 };
const UV_SHRIMP_PLEOPOD: UVRect = { u0: 0.36, u1: 0.54, v0: 0.03, v1: 0.21 };
const UV_SHRIMP_ANTENNA: UVRect = { u0: 0.56, u1: 0.87, v0: 0.03, v1: 0.21 };
const UV_SHRIMP_EYE: UVRect = { u0: 0.89, u1: 0.99, v0: 0.3, v1: 0.5 };

const UV_CRAB_CARAPACE: UVRect = { u0: 0.02, u1: 0.48, v0: 0.05, v1: 0.95 };
const UV_CRAB_LEG: UVRect = { u0: 0.52, u1: 0.75, v0: 0.08, v1: 0.92 };
const UV_CRAB_CLAW: UVRect = { u0: 0.78, u1: 0.91, v0: 0.08, v1: 0.92 };
const UV_CRAB_EYE: UVRect = { u0: 0.92, u1: 0.99, v0: 0.36, v1: 0.64 };

const UV_SNAIL_SHELL: UVRect = { u0: 0.0, u1: 2.5, v0: 0.26, v1: 0.99 };
const UV_SNAIL_FOOT: UVRect = { u0: 0.04, u1: 0.78, v0: 0.03, v1: 0.23 };
const UV_SNAIL_THROAT: UVRect = { u0: 0.82, u1: 0.96, v0: 0.04, v1: 0.2 };

const UV_FROG_BODY: UVRect = { u0: 0.02, u1: 0.98, v0: 0.2, v1: 0.98 };
const UV_FROG_EYE: UVRect = { u0: 0.84, u1: 0.96, v0: 0.03, v1: 0.15 };

function quadBezierVec3(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  t: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const inv = 1 - t;
  const c0 = inv * inv;
  const c1 = 2 * inv * t;
  const c2 = t * t;
  out.set(
    c0 * p0.x + c1 * p1.x + c2 * p2.x,
    c0 * p0.y + c1 * p1.y + c2 * p2.y,
    c0 * p0.z + c1 * p1.z + c2 * p2.z
  );
  return out;
}

/**
 * Multi-part procedural anatomical BufferGeometry builder with built-in
 * `aAnimMeta` (axial, flex, appendage, mode) vertex animation weights and
 * subtle anatomical AO / fin-ray vertex color shading.
 */
class AnatomicalMeshBuilder {
  private positions: number[] = [];
  private uvs: number[] = [];
  private colors: number[] = [];
  private anims: number[] = [];
  private indices: number[] = [];

  addRawVertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    meta: AnimMeta,
    shade = 1.0
  ): number {
    return this.addVertex(x, y, z, u, v, meta, shade);
  }

  addRawTri(i0: number, i1: number, i2: number, desiredNormal?: THREE.Vector3): void {
    this.addTriChecked(i0, i1, i2, desiredNormal);
  }

  /**
   * Stamps a pre-parsed watertight Sculta GLB sculpture into this anatomical creature mesh
   * with exact species-proportional fitting, UV projection, vertex AO, and GPU animation weights.
   */
  addScultaMesh(
    mesh: ScultaParsedMesh,
    mapVertex: (
      vx: number,
      vy: number,
      vz: number,
      nx: number,
      ny: number,
      nz: number,
      ao: number
    ) => { x: number; y: number; z: number; u: number; v: number; meta: AnimMeta; shade: number }
  ): void {
    const baseVert = this.positions.length / 3;
    const vCount = mesh.positions.length / 3;
    for (let i = 0; i < vCount; i++) {
      const res = mapVertex(
        mesh.positions[i * 3],
        mesh.positions[i * 3 + 1],
        mesh.positions[i * 3 + 2],
        mesh.normals[i * 3],
        mesh.normals[i * 3 + 1],
        mesh.normals[i * 3 + 2],
        mesh.ao[i]
      );
      this.addVertex(res.x, res.y, res.z, res.u, res.v, res.meta, res.shade);
    }
    const idx = mesh.indices;
    for (let t = 0; t < idx.length; t += 3) {
      this.indices.push(baseVert + idx[t], baseVert + idx[t + 1], baseVert + idx[t + 2]);
    }
  }

  private addVertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    meta: AnimMeta,
    shadeR = 1.0,
    shadeG = shadeR,
    shadeB = shadeR
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.uvs.push(u, v);
    this.colors.push(shadeR, shadeG, shadeB);
    this.anims.push(meta.axial, meta.flex, meta.appendage, meta.mode);
    return idx;
  }

  private addTriChecked(i0: number, i1: number, i2: number, desiredNormal?: THREE.Vector3): void {
    if (!desiredNormal) {
      this.indices.push(i0, i1, i2);
      return;
    }
    const ax = this.positions[i0 * 3];
    const ay = this.positions[i0 * 3 + 1];
    const az = this.positions[i0 * 3 + 2];
    const bx = this.positions[i1 * 3] - ax;
    const by = this.positions[i1 * 3 + 1] - ay;
    const bz = this.positions[i1 * 3 + 2] - az;
    const cx = this.positions[i2 * 3] - ax;
    const cy = this.positions[i2 * 3 + 1] - ay;
    const cz = this.positions[i2 * 3 + 2] - az;
    const nx = by * cz - bz * cy;
    const ny = bz * cx - bx * cz;
    const nz = bx * cy - by * cx;
    if (nx * desiredNormal.x + ny * desiredNormal.y + nz * desiredNormal.z >= 0) {
      this.indices.push(i0, i1, i2);
    } else {
      this.indices.push(i0, i2, i1);
    }
  }

  /**
   * Builds a high-smoothness closed anatomical lofted body along decreasing Z (+Z head -> -Z tail).
   * Supports optional `planarDorsalMaxHalfW` for top-down dorsal carapace projection (crabs!).
   */
  addLoftedBody(
    stations: LoftStation[],
    radialSegs: number,
    uvRect: UVRect,
    metaFn: (axial: number, cosTheta: number) => AnimMeta,
    planarDorsalMaxHalfW?: number
  ): void {
    if (stations.length < 2) return;
    const ringStride = radialSegs + 1;
    const baseVert = this.positions.length / 3;

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const u = uvRect.u0 + st.axial * (uvRect.u1 - uvRect.u0);
      const dPinch = st.dorsalPinch ?? 0;
      const vPinch = st.ventralPinch ?? 0;
      const gillIndent = st.gillIndent ?? 0;
      const mouthCleft = st.mouthCleft ?? 0;
      const pleuron = st.pleuronSkirt ?? 0;
      const caraRim = st.carapaceRim ?? 0;
      const baseShade = st.shade ?? 1.0;

      for (let j = 0; j <= radialSegs; j++) {
        const theta = (j / radialSegs) * Math.PI * 2;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);
        const absSin = Math.abs(sinT);

        let widthMod = 1.0;
        if (cosT > 0) {
          widthMod *= 1.0 - dPinch * Math.pow(cosT, 2.2) + dPinch * 0.14 * Math.sin(cosT * Math.PI);
        } else {
          widthMod *= 1.0 - vPinch * Math.pow(-cosT, 2.0);
        }

        let shade = baseShade;
        if (gillIndent !== 0) {
          const gillMask = Math.pow(absSin, 1.4) * Math.max(0, 1 - Math.abs(cosT + 0.12) * 1.35);
          widthMod *= 1 + gillIndent * gillMask;
          if (gillIndent < 0) {
            shade *= 1 + gillIndent * gillMask * 0.85;
          }
        }

        let yOffset = 0;
        if (mouthCleft > 0) {
          const cleftMask = Math.exp(-Math.pow((cosT + 0.08) * 5.5, 2));
          widthMod *= 1 - mouthCleft * 0.28 * cleftMask;
          shade *= 1 - mouthCleft * 0.32 * cleftMask;
        }

        if (pleuron > 0 && cosT < 0.18) {
          const skirtMask = Math.sin(Math.max(0, Math.min(1, (0.18 - cosT) / 1.18)) * Math.PI);
          widthMod *= 1 + pleuron * 0.22 * skirtMask * absSin;
          // Deep spoon-curved lateral pleuron side-shields + recessed ventral sternite tunnel housing the pleopods!
          const sideDrop = pleuron * st.ryBot * 0.58 * Math.pow(absSin, 0.92) * Math.pow(Math.max(0, -cosT), 0.72);
          const sternitePocket = pleuron * st.ryBot * 0.26 * Math.pow(1 - absSin, 2.2) * Math.pow(Math.max(0, -cosT), 1.35);
          yOffset += sternitePocket - sideDrop;
        }

        if (caraRim > 0) {
          const rimMask = Math.exp(-Math.pow(cosT * 3.4, 2)) * absSin;
          widthMod *= 1 + caraRim * 0.15 * rimMask;
          if (cosT > 0.52) {
            const groove = Math.sin(absSin * Math.PI * 2.2) * caraRim * 0.06;
            yOffset -= st.ryTop * Math.max(0, groove);
            shade *= 1 - Math.max(0, groove) * 1.4;
          }
        }

        const x = sinT * st.rx * widthMod;
        const y = st.cy + (cosT >= 0 ? cosT * st.ryTop : cosT * st.ryBot) + yOffset;
        let v: number;
        if (planarDorsalMaxHalfW && planarDorsalMaxHalfW > 1e-6) {
          const normX = THREE.MathUtils.clamp(x / planarDorsalMaxHalfW, -1, 1);
          v = uvRect.v0 + (0.5 + 0.5 * normX) * (uvRect.v1 - uvRect.v0);
        } else {
          v = uvRect.v0 + (0.5 + 0.5 * cosT) * (uvRect.v1 - uvRect.v0);
        }
        this.addVertex(x, y, st.z, u, v, metaFn(st.axial, cosT), shade);
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = baseVert + i * ringStride + j;
        const b = a + 1;
        const c = a + ringStride;
        const d = c + 1;
        this.indices.push(a, b, d, a, d, c);
      }
    }

    const first = stations[0];
    const noseCenter = this.addVertex(
      0,
      first.cy - first.ryBot * 0.04,
      first.z + Math.min(first.rx, first.ryTop) * 0.28,
      uvRect.u0,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(first.axial, 0),
      first.shade ?? 0.96
    );
    for (let j = 0; j < radialSegs; j++) {
      this.indices.push(noseCenter, baseVert + j + 1, baseVert + j);
    }

    const lastIdx = stations.length - 1;
    const last = stations[lastIdx];
    const tailRingStart = baseVert + lastIdx * ringStride;
    const tailCenter = this.addVertex(
      0,
      last.cy,
      last.z - Math.min(last.rx, last.ryTop) * 0.22,
      uvRect.u1,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(last.axial, 0),
      last.shade ?? 0.96
    );
    for (let j = 0; j < radialSegs; j++) {
      this.indices.push(tailCenter, tailRingStart + j, tailRingStart + j + 1);
    }
  }

  /**
   * Builds a multi-rayed, curved Quadratic-Bezier double-faced airfoil fin membrane with
   * 3D corrugated cartilaginous fin-ray ridges, scalloped inter-ray web margins, and
   * delicate fin-ray vertex shading.
   */
  addSculptedFin(
    roots: THREE.Vector3[],
    tips: THREE.Vector3[],
    faceNormal: THREE.Vector3,
    rootHalfThick: number,
    uvRect: UVRect,
    uvHorizontal: boolean,
    metaFn: (rayFrac: number, spanFrac: number, pt: THREE.Vector3) => AnimMeta,
    spanSegs = 4,
    mids?: THREE.Vector3[],
    rayCountVisual = 14,
    scallopDepth = 0.045
  ): void {
    const rayCount = Math.min(roots.length, tips.length);
    if (rayCount < 2) return;
    const tmpPt = new THREE.Vector3();
    const tmpMid = new THREE.Vector3();
    const cols = spanSegs + 1;

    // 1) Precompute mid-surface grid S(r, s) and its exact integrated area-normal vector G so the
    //    +1/+thick and -1/-thick airfoil faces form a guaranteed outward-oriented positive-volume 2-manifold!
    const midGrid: THREE.Vector3[] = [];
    const rayRidges: number[] = [];
    const edgeEnvs: number[] = [];

    for (let r = 0; r < rayCount; r++) {
      const rayFrac = r / (rayCount - 1);
      const root = roots[r];
      const tip = tips[r];
      if (mids && mids[r]) {
        tmpMid.copy(mids[r]);
      } else {
        tmpMid.lerpVectors(root, tip, 0.52);
        tmpMid.z += (root.z - tip.z) * 0.12;
      }

      const rayWave = Math.cos(rayFrac * Math.PI * rayCountVisual * 2);
      const rayRidge = 0.5 + 0.5 * rayWave;
      rayRidges.push(rayRidge);
      edgeEnvs.push(rayCount >= 3 ? Math.sin(rayFrac * Math.PI) : 0.86);

      for (let s = 0; s <= spanSegs; s++) {
        const rawSpan = s / spanSegs;
        const scallop = 1 - scallopDepth * (1 - rayRidge) * Math.pow(rawSpan, 2.2);
        const spanFrac = rawSpan * scallop;
        const pt = new THREE.Vector3();
        quadBezierVec3(root, tmpMid, tip, spanFrac, pt);
        midGrid.push(pt);
      }
    }

    const areaNorm = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const cr = new THREE.Vector3();
    for (let r = 0; r < rayCount - 1; r++) {
      for (let s = 0; s < spanSegs; s++) {
        const ia = r * cols + s;
        const ib = ia + 1;
        const ic = ia + cols;
        const id = ic + 1;
        e1.subVectors(midGrid[ib], midGrid[ia]);
        e2.subVectors(midGrid[id], midGrid[ia]);
        areaNorm.add(cr.crossVectors(e1, e2));
        e1.subVectors(midGrid[id], midGrid[ia]);
        e2.subVectors(midGrid[ic], midGrid[ia]);
        areaNorm.add(cr.crossVectors(e1, e2));
      }
    }
    const norm = areaNorm.lengthSq() > 1e-12 ? areaNorm.normalize() : faceNormal.clone().normalize();

    let posStartIdx = 0;
    let negStartIdx = 0;

    for (const side of [1, -1] as const) {
      const startIdx = this.positions.length / 3;
      if (side === 1) posStartIdx = startIdx;
      else negStartIdx = startIdx;

      for (let r = 0; r < rayCount; r++) {
        const rayFrac = r / (rayCount - 1);
        const rayRidge = rayRidges[r];
        const edgeEnv = edgeEnvs[r];
        const rayRelief = 0.58 + 0.72 * rayRidge;

        for (let s = 0; s <= spanSegs; s++) {
          const rawSpan = s / spanSegs;
          const spanTaper = Math.cos(rawSpan * Math.PI * 0.5);
          const thick = rootHalfThick * spanTaper * edgeEnv * rayRelief;
          tmpPt.copy(midGrid[r * cols + s]).addScaledVector(norm, side * thick);

          const u = uvHorizontal
            ? uvRect.u0 + rawSpan * (uvRect.u1 - uvRect.u0)
            : uvRect.u0 + rayFrac * (uvRect.u1 - uvRect.u0);
          const v = uvHorizontal
            ? uvRect.v1 - rayFrac * (uvRect.v1 - uvRect.v0)
            : uvRect.v0 + rawSpan * (uvRect.v1 - uvRect.v0);

          const shade = THREE.MathUtils.lerp(0.88, 1.04, rayRidge) * (1 - 0.05 * rawSpan);
          this.addVertex(tmpPt.x, tmpPt.y, tmpPt.z, u, v, metaFn(rayFrac, rawSpan, tmpPt), shade);
        }
      }

      for (let r = 0; r < rayCount - 1; r++) {
        for (let s = 0; s < spanSegs; s++) {
          const a = startIdx + r * cols + s;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          if (side === 1) {
            this.indices.push(a, b, d, a, d, c);
          } else {
            this.indices.push(a, d, b, a, c, d);
          }
        }
      }
    }

    // 2) Exact orientation-locked topological root cap (s = 0) & 2-ray side bevels -> 0 open edges, > 0 signed volume!
    if (rayCount >= 3) {
      for (let r = 0; r < rayCount - 1; r++) {
        const p0 = posStartIdx + r * cols;
        const p1 = posStartIdx + (r + 1) * cols;
        const n0 = negStartIdx + r * cols;
        const n1 = negStartIdx + (r + 1) * cols;
        if (r === 0) {
          this.indices.push(p0, p1, n1);
        } else if (r === rayCount - 2) {
          this.indices.push(p0, p1, n0);
        } else {
          this.indices.push(p0, p1, n1, p0, n1, n0);
        }
      }
    } else {
      const p00 = posStartIdx;
      const p10 = posStartIdx + cols;
      const n00 = negStartIdx;
      const n10 = negStartIdx + cols;
      this.indices.push(p00, p10, n10, p00, n10, n00);

      for (let s = 0; s < spanSegs; s++) {
        const ps0 = posStartIdx + s;
        const ps1 = ps0 + 1;
        const ns0 = negStartIdx + s;
        const ns1 = ns0 + 1;
        if (s === spanSegs - 1) {
          this.indices.push(ps1, ps0, ns0);
        } else {
          this.indices.push(ps1, ps0, ns0, ps1, ns0, ns1);
        }
      }
      for (let s = 0; s < spanSegs; s++) {
        const ps0 = posStartIdx + cols + s;
        const ps1 = ps0 + 1;
        const ns0 = negStartIdx + cols + s;
        const ns1 = ns0 + 1;
        if (s === spanSegs - 1) {
          this.indices.push(ps0, ps1, ns0);
        } else {
          this.indices.push(ps0, ps1, ns1, ps0, ns1, ns0);
        }
      }
    }
  }

  /**
   * Builds a high-smoothness 3D protruding anatomical eye with orbital socket rim, convex glossy cornea,
   * and closed posterior eyeball cap (zero hollow backface socket when viewed from behind!).
   */
  addEye(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    sideSign: 1 | -1,
    uvRect: UVRect,
    meta: AnimMeta,
    upTilt = 0
  ): void {
    const rings = 4;
    const segs = 8;
    const base = this.positions.length / 3;
    const uMid = (uvRect.u0 + uvRect.u1) * 0.5;
    const vMid = (uvRect.v0 + uvRect.v1) * 0.5;
    const uRad = (uvRect.u1 - uvRect.u0) * 0.48;
    const vRad = (uvRect.v1 - uvRect.v0) * 0.48;

    const outAxis = new THREE.Vector3(sideSign * Math.cos(upTilt), Math.sin(upTilt), 0).normalize();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const yAxis = new THREE.Vector3().crossVectors(zAxis, outAxis).normalize().multiplyScalar(sideSign);

    for (let r = 0; r <= rings; r++) {
      const rf = r / rings;
      const phi = rf * (Math.PI * 0.54);
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      const rim = rf > 0.82 ? 1 + 0.06 * Math.sin(((rf - 0.82) / 0.18) * Math.PI) : 1;
      const shade = rf > 0.88 ? 0.82 : 1.03;

      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const localZ = Math.cos(theta) * sinP * rim;
        const localY = Math.sin(theta) * sinP * rim;
        const localOut = cosP * 0.84;
        const px = cx + (outAxis.x * localOut + yAxis.x * localY + zAxis.x * localZ) * radius;
        const py = cy + (outAxis.y * localOut + yAxis.y * localY + zAxis.y * localZ) * radius;
        const pz = cz + (outAxis.z * localOut + yAxis.z * localY + zAxis.z * localZ) * radius;
        const u = uMid - Math.cos(theta) * sinP * uRad;
        const v = vMid + Math.sin(theta) * sinP * vRad;
        this.addVertex(px, py, pz, u, v, meta, shade);
      }
    }

    const stride = segs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = base + r * stride + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        this.addTriChecked(a, b, d, outAxis);
        this.addTriChecked(a, d, c, outAxis);
      }
    }

    // Seal posterior eyeball cup so stalked/protruding eyes are 100% solid from all 360° angles
    const backDepth = radius * 0.36;
    const backCenter = this.addVertex(
      cx - outAxis.x * backDepth,
      cy - outAxis.y * backDepth,
      cz - outAxis.z * backDepth,
      uMid,
      vMid,
      meta,
      0.74
    );
    const backNorm = outAxis.clone().negate();
    const lastRing = base + rings * stride;
    for (let s = 0; s < segs; s++) {
      this.addTriChecked(backCenter, lastRing + s, lastRing + s + 1, backNorm);
    }
  }

  /**
   * Builds a multi-jointed 3D articulated tubular appendage using continuous Bishop parallel-transport
   * frames (100% closed watertight at both proximal socket & outward-wound distal tip!).
   */
  addArticulatedLimb(
    joints: THREE.Vector3[],
    radii: number[],
    radialSegs: number,
    uvRect: UVRect,
    metaFn: (jointFrac: number, pt: THREE.Vector3) => AnimMeta,
    flattenRatio = 1.0,
    jointShading = false,
    tipDarken = 0.96
  ): void {
    if (joints.length < 2) return;
    const base = this.positions.length / 3;
    const stride = radialSegs + 1;
    const tangent = new THREE.Vector3();
    const firstTangent = new THREE.Vector3();
    const prevTangent = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const rotQ = new THREE.Quaternion();

    for (let i = 0; i < joints.length; i++) {
      if (i < joints.length - 1 && i > 0) {
        tangent.subVectors(joints[i + 1], joints[i - 1]);
      } else if (i < joints.length - 1) {
        tangent.subVectors(joints[i + 1], joints[i]);
      } else {
        tangent.subVectors(joints[i], joints[i - 1]);
      }
      if (tangent.lengthSq() < 1e-10) tangent.set(0, -1, 0);
      tangent.normalize();

      if (i === 0) {
        firstTangent.copy(tangent);
        const ref = Math.abs(tangent.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        normal.crossVectors(ref, tangent).normalize();
        binormal.crossVectors(tangent, normal).normalize();
        prevTangent.copy(tangent);
      } else {
        rotQ.setFromUnitVectors(prevTangent, tangent);
        normal.applyQuaternion(rotQ);
        normal.addScaledVector(tangent, -normal.dot(tangent));
        if (normal.lengthSq() < 1e-10) {
          const ref = Math.abs(tangent.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
          normal.crossVectors(ref, tangent);
        }
        normal.normalize();
        binormal.crossVectors(tangent, normal).normalize();
        prevTangent.copy(tangent);
      }

      const frac = i / (joints.length - 1);
      const rad = radii[Math.min(i, radii.length - 1)];
      const u = uvRect.u0 + frac * (uvRect.u1 - uvRect.u0);
      const meta = metaFn(frac, joints[i]);
      const baseShade = jointShading && i > 0 && i < joints.length - 1 ? 0.88 : 1.0;
      const shade = baseShade * THREE.MathUtils.lerp(1.0, tipDarken, frac * frac);

      for (let j = 0; j <= radialSegs; j++) {
        const ang = (j / radialSegs) * Math.PI * 2;
        const ca = Math.cos(ang) * rad;
        const sa = Math.sin(ang) * rad * flattenRatio;
        const px = joints[i].x + ca * normal.x + sa * binormal.x;
        const py = joints[i].y + ca * normal.y + sa * binormal.y;
        const pz = joints[i].z + ca * normal.z + sa * binormal.z;
        const v = uvRect.v0 + (j / radialSegs) * (uvRect.v1 - uvRect.v0);
        this.addVertex(px, py, pz, u, v, meta, shade);
      }
    }

    for (let i = 0; i < joints.length - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = base + i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        this.indices.push(a, b, d, a, d, c);
      }
    }

    // Seal proximal root socket (i = 0) with outward -firstTangent normal
    const basePt = joints[0].clone().addScaledVector(firstTangent, -radii[0] * 0.35);
    const baseCenter = this.addVertex(
      basePt.x,
      basePt.y,
      basePt.z,
      uvRect.u0,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(0, basePt),
      0.92
    );
    const baseOut = firstTangent.clone().negate();
    for (let j = 0; j < radialSegs; j++) {
      this.addTriChecked(baseCenter, base + j, base + j + 1, baseOut);
    }

    // Seal distal tip (i = lastIdx) with verified outward +tangent normal (prevents inside-out hollow tube ends!)
    const lastIdx = joints.length - 1;
    const tipRing = base + lastIdx * stride;
    const tipPt = joints[lastIdx].clone().addScaledVector(tangent, radii[Math.min(lastIdx, radii.length - 1)] * 0.7);
    const tipCenter = this.addVertex(
      tipPt.x,
      tipPt.y,
      tipPt.z,
      uvRect.u1,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(1, tipPt),
      tipDarken
    );
    for (let j = 0; j < radialSegs; j++) {
      this.addTriChecked(tipCenter, tipRing + j, tipRing + j + 1, tangent);
    }
  }

  /**
   * Sweeps an elliptical malacological whorl tube along a 3D logarithmic spiral curve using
   * twist-free Parallel-Transport (Bishop) frames, capped at both the apex and a recessed dark
   * operculum/aperture throat!
   */
  addSpiralShellTube(
    centers: THREE.Vector3[],
    radiiU: number[],
    radiiV: number[],
    radialSegs: number,
    uvRect: UVRect,
    throatUvRect: UVRect,
    meta: AnimMeta,
    axialRibStrength = 0.015,
    shoulderStep = 0.0
  ): void {
    const n = centers.length;
    if (n < 2) return;
    const base = this.positions.length / 3;
    const stride = radialSegs + 1;
    const T = new THREE.Vector3();
    const prevT = new THREE.Vector3();
    const U = new THREE.Vector3();
    const V = new THREE.Vector3();
    const rotQ = new THREE.Quaternion();
    const firstT = new THREE.Vector3();

    for (let i = 0; i < n; i++) {
      if (i < n - 1 && i > 0) T.subVectors(centers[i + 1], centers[i - 1]);
      else if (i < n - 1) T.subVectors(centers[i + 1], centers[i]);
      else T.subVectors(centers[i], centers[i - 1]);
      if (T.lengthSq() < 1e-10) T.set(0, 0, 1);
      T.normalize();

      if (i === 0) {
        firstT.copy(T);
        const ref = Math.abs(T.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        U.crossVectors(ref, T).normalize();
        V.crossVectors(T, U).normalize();
        prevT.copy(T);
      } else {
        rotQ.setFromUnitVectors(prevT, T);
        U.applyQuaternion(rotQ);
        U.addScaledVector(T, -U.dot(T));
        if (U.lengthSq() < 1e-10) {
          const ref = Math.abs(T.y) < 0.85 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
          U.crossVectors(ref, T);
        }
        U.normalize();
        V.crossVectors(T, U).normalize();
        prevT.copy(T);
      }

      const frac = i / (n - 1);
      const lipFlare = frac > 0.95 ? 1 + 0.055 * Math.sin(((frac - 0.95) / 0.05) * Math.PI) : 1;
      const ribWave = Math.sin(frac * Math.PI * 58);
      const ribScale = 1 + axialRibStrength * ribWave;

      const ru = radiiU[i] * lipFlare * ribScale;
      const rv = radiiV[i] * lipFlare * ribScale;
      const u = uvRect.u0 + frac * (uvRect.u1 - uvRect.u0);

      for (let j = 0; j <= radialSegs; j++) {
        const phi = (j / radialSegs) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        const sutureDip = Math.pow(Math.max(0, -cp), 2.4) * 0.1;
        const shoulder = shoulderStep * Math.max(0, Math.sin(phi * 2)) * 0.06;
        const suture = 1 - sutureDip + 0.02 * Math.cos(phi * 2) + shoulder;
        const px = centers[i].x + (cp * ru * U.x + sp * rv * V.x) * suture;
        // Shell aperture rests cleanly above the flat pedal sole (y >= 0.004)
        const py = Math.max(0.004, centers[i].y + (cp * ru * U.y + sp * rv * V.y) * suture);
        const pz = centers[i].z + (cp * ru * U.z + sp * rv * V.z) * suture;
        const v = uvRect.v0 + (j / radialSegs) * (uvRect.v1 - uvRect.v0);
        const shade = (1 - sutureDip * 1.1) * (1 + axialRibStrength * 1.25 * ribWave);
        this.addVertex(px, py, pz, u, v, meta, shade);
      }
    }

    const tmpOut = new THREE.Vector3();
    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = base + i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        const ax = this.positions[a * 3];
        const ay = this.positions[a * 3 + 1];
        const az = this.positions[a * 3 + 2];
        tmpOut.set(ax - centers[i].x, ay - centers[i].y, az - centers[i].z);
        if (tmpOut.lengthSq() < 1e-10) tmpOut.set(0, 1, 0);
        this.addTriChecked(a, b, d, tmpOut);
        this.addTriChecked(a, d, c, tmpOut);
      }
    }

    // 1) Apex Cap (i = 0)
    const apexPt = centers[0].clone().addScaledVector(firstT, -Math.min(radiiU[0], radiiV[0]) * 0.35);
    apexPt.y = Math.max(0.005, apexPt.y);
    const apexIdx = this.addVertex(
      apexPt.x,
      apexPt.y,
      apexPt.z,
      uvRect.u0,
      (uvRect.v0 + uvRect.v1) * 0.5,
      meta,
      0.92
    );
    const apexNorm = firstT.clone().negate();
    for (let j = 0; j < radialSegs; j++) {
      this.addTriChecked(apexIdx, base + j, base + j + 1, apexNorm);
    }

    // 2) Recessed Dark Operculum / Aperture Throat Cap (i = n - 1)
    const lastC = centers[n - 1];
    const throatDepth = Math.min(radiiU[n - 1], radiiV[n - 1]) * 0.52;
    const throatCenterPt = lastC.clone().addScaledVector(T, -throatDepth);
    throatCenterPt.y = Math.max(0.005, throatCenterPt.y);
    const uThroatMid = (throatUvRect.u0 + throatUvRect.u1) * 0.5;
    const vThroatMid = (throatUvRect.v0 + throatUvRect.v1) * 0.5;
    const uThroatRad = (throatUvRect.u1 - throatUvRect.u0) * 0.45;
    const vThroatRad = (throatUvRect.v1 - throatUvRect.v0) * 0.45;

    const rimRingStart = this.positions.length / 3;
    const lastShellRing = base + (n - 1) * stride;
    for (let j = 0; j <= radialSegs; j++) {
      const phi = (j / radialSegs) * Math.PI * 2;
      const vx = this.positions[(lastShellRing + j) * 3];
      const vy = this.positions[(lastShellRing + j) * 3 + 1];
      const vz = this.positions[(lastShellRing + j) * 3 + 2];
      // Duplicate aperture rim vertices with dark throat UVs for a crisp inner peristome lip
      this.addVertex(
        THREE.MathUtils.lerp(vx, throatCenterPt.x, 0.14),
        Math.max(0.005, THREE.MathUtils.lerp(vy, throatCenterPt.y, 0.14)),
        THREE.MathUtils.lerp(vz, throatCenterPt.z, 0.14),
        uThroatMid + Math.cos(phi) * uThroatRad,
        vThroatMid + Math.sin(phi) * vThroatRad,
        meta,
        0.52
      );
    }

    const throatCenterIdx = this.addVertex(
      throatCenterPt.x,
      throatCenterPt.y,
      throatCenterPt.z,
      uThroatMid,
      vThroatMid,
      meta,
      0.34
    );

    for (let j = 0; j < radialSegs; j++) {
      const r0 = lastShellRing + j;
      const r1 = r0 + 1;
      const t0 = rimRingStart + j;
      const t1 = t0 + 1;
      this.addTriChecked(r0, r1, t1, T);
      this.addTriChecked(r0, t1, t0, T);
      this.addTriChecked(throatCenterIdx, t0, t1, T);
    }
  }

  build(): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geom.setAttribute('aAnimMeta', new THREE.Float32BufferAttribute(this.anims, 4));
    geom.setIndex(this.indices);
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    return geom;
  }
}

/* ============================================================================
 * 1. HIGH-CRAFT FISH ANATOMICAL ARCHETYPE SCULPTOR (All 46 Fish Species)
 *    Draws Body + Barbels + Eyes FIRST (opaque), then separate-UV Fins AFTER
 *    so translucent gossamer fin membranes blend cleanly over scales!
 * ========================================================================== */

function buildFishGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const mp = def.modelParams;
  const arch = def.archetype;

  const isCatfish = arch === 'benthic_catfish';
  const isEel = arch === 'eel_loach';
  const isTall = arch === 'tall_cichlid_fish';
  const isVeil = arch === 'veil_fantail_fish';
  const isDiamond = arch === 'deep_diamond_fish';

  const bodyProfile = mp.bodyProfile ?? 'standard';
  const caudalShape = mp.caudalShape ?? (mp.swordTail ? 'sword' : isVeil ? 'halfmoon' : 'forked');
  const dorsalShape = mp.dorsalShape ?? 'standard';
  const analShape = mp.analShape ?? 'standard';

  const hasAdiposeFin =
    mp.hasAdipose !== undefined
      ? mp.hasAdipose
      : def.subcategory === '灯鱼群游' && def.id !== 'glass_fish' && def.id !== 'emperor_tetra'
        ? true
        : isCatfish && def.id !== 'golden_algae_eater' && def.id !== 'otocinclus';

  const depthRatio = mp.depthRatio ?? (isDiamond ? 0.42 : isTall ? 0.78 : isEel ? 0.1 : 0.26);
  const widthRatio = mp.widthRatio ?? (isCatfish ? 0.22 : isEel ? 0.1 : 0.14);
  const tailFork = mp.tailFork ?? 0.35;
  const finScale = mp.finScale ?? 1.0;

  const bodyRatio =
    caudalShape === 'halfmoon'
      ? 0.58
      : caudalShape === 'delta'
        ? 0.61
        : caudalShape === 'veil_fork'
          ? 0.62
          : bodyProfile === 'discus'
            ? 0.82
            : isEel
              ? 0.9
              : 0.77;
  const bodyL = L * bodyRatio;
  const zNose = bodyL * 0.52;
  const zPeduncle = -bodyL * 0.48;

  const maxH = bodyL * depthRatio;
  const maxW = bodyL * widthRatio * 0.5;
  const isBenthicTorso = isCatfish || isEel || bodyProfile === 'algae_torpedo';
  const benthicLift = isBenthicTorso ? maxH * (bodyProfile === 'algae_torpedo' ? 0.44 : 0.38) : 0;
  const waveFreq = isEel ? 10.5 : isVeil ? 4.3 : 5.4;

  const numStations = isEel ? 22 : 18;
  const stations: LoftStation[] = [];

  for (let i = 0; i <= numStations; i++) {
    const s = i / numStations;
    const z = THREE.MathUtils.lerp(zNose, zPeduncle, s);

    let profileTop: number;
    let profileBot: number;
    let profileW: number;

    if (isEel) {
      // Kuhli Loach: long uniform ribbon-like serpentine cylinder with rounded snout
      const env = Math.sin(Math.pow(s, 0.42) * Math.PI * 0.95);
      const ribbon = s < 0.84 ? Math.min(1, 0.36 + s * 2.9) : 1 - (s - 0.84) * 3.0;
      const h = Math.max(0.2, Math.min(1, env * 0.25 + ribbon * 0.78));
      profileTop = maxH * 0.62 * h;
      profileBot = maxH * 0.36 * h;
      profileW = maxW * h;
    } else if (bodyProfile === 'pleco') {
      // L144 Golden Bristlenose Pleco: wide dorsoventrally-flattened armored spade head tapering to peduncle!
      const headSpade = s < 0.34 ? Math.sin(Math.pow(s / 0.34, 0.52) * (Math.PI * 0.5)) : Math.pow(1 - (s - 0.34) / 0.66, 0.82);
      const archBack = Math.sin(Math.pow(s, 0.5) * Math.PI);
      profileTop = Math.max(maxH * 0.14, maxH * 0.76 * archBack);
      profileBot = Math.max(maxH * 0.06, maxH * 0.18 * Math.sin(Math.pow(s, 0.7) * Math.PI));
      profileW = Math.max(maxW * 0.18, maxW * Math.max(0.2, headSpade));
    } else if (bodyProfile === 'corydoras') {
      // Corydoras: steep Roman-nose arched forehead + plump armored teardrop torso + flat belly!
      const romanArch = s < 0.32 ? Math.pow(Math.sin((s / 0.32) * (Math.PI * 0.5)), 0.72) : Math.cos(((s - 0.32) / 0.68) * (Math.PI * 0.44));
      profileTop = Math.max(maxH * 0.13, maxH * 0.72 * romanArch);
      profileBot = Math.max(maxH * 0.08, maxH * 0.25 * Math.sin(Math.pow(s, 0.68) * Math.PI));
      profileW = Math.max(maxW * 0.22, maxW * Math.sin(Math.pow(s, 0.46) * Math.PI));
    } else if (bodyProfile === 'otocinclus' || (isCatfish && bodyProfile === 'algae_torpedo')) {
      // Otocinclus / Golden Algae Eater: sleek low flattened sucker snout & slender cylindrical peduncle
      const sleek = Math.sin(Math.pow(s, 0.58) * Math.PI);
      profileTop = Math.max(maxH * 0.15, maxH * 0.62 * sleek);
      profileBot = Math.max(maxH * 0.1, maxH * 0.3 * sleek);
      profileW = Math.max(maxW * 0.2, maxW * Math.sin(Math.pow(s, 0.52) * Math.PI));
    } else if (bodyProfile === 'discus') {
      // Turquoise Discus: true near-circular full-moon pancake disc!
      const uCirc = Math.max(0, 1 - Math.pow((s - 0.49) / 0.51, 2));
      const disc = Math.sqrt(uCirc);
      const ped = maxH * 0.095;
      profileTop = Math.max(ped * 0.5, maxH * 0.51 * Math.pow(disc, 0.92));
      profileBot = Math.max(ped * 0.5, maxH * 0.51 * Math.pow(disc, 0.94));
      profileW = Math.max(maxW * 0.18, maxW * Math.sin(Math.pow(s, 0.58) * Math.PI));
    } else if (bodyProfile === 'angelfish' || isTall) {
      // Koi Angelfish: angular diamond body with pointed snout, concave supraorbital brow & steep triangular apex!
      const diamond =
        s < 0.46
          ? Math.pow(s / 0.46, 0.86)
          : Math.max(0.11, Math.pow(1 - (s - 0.46) / 0.54, 0.92));
      const brow = s > 0.06 && s < 0.26 ? 1 - 0.11 * Math.sin(((s - 0.06) / 0.2) * Math.PI) : 1;
      profileTop = Math.max(maxH * 0.07, maxH * 0.52 * diamond * brow);
      profileBot = Math.max(maxH * 0.07, maxH * 0.5 * diamond);
      profileW = Math.max(maxW * 0.18, maxW * Math.sin(Math.pow(s, 0.6) * Math.PI));
    } else if (isDiamond) {
      const peakPos = bodyProfile === 'gourami' ? 0.44 : 0.38;
      const peakS =
        s < peakPos
          ? Math.sin((s / peakPos) * (Math.PI * 0.5))
          : Math.cos(((s - peakPos) / (1 - peakPos)) * (Math.PI * 0.45));
      const napeConcavity =
        bodyProfile !== 'gourami' && s > 0.08 && s < 0.24
          ? 1 - 0.045 * Math.sin(((s - 0.08) / 0.16) * Math.PI)
          : 1;
      const shape = Math.max(0.16, peakS * napeConcavity);
      profileTop = maxH * 0.55 * shape;
      profileBot = maxH * 0.47 * Math.max(0.16, Math.sin(Math.pow(s, 0.66) * Math.PI));
      profileW = Math.max(maxW * 0.18, maxW * Math.sin(Math.pow(s, 0.58) * Math.PI));
    } else {
      // Sleek fusiform torpedo / livebearer / algae_torpedo
      const hydro = Math.sin(Math.pow(s, 0.6) * Math.PI);
      const ped = bodyProfile === 'livebearer' ? 0.25 : 0.19;
      const env = ped * s + (1 - ped * s) * hydro;
      const pedFlare = s > 0.93 ? 1 + ((s - 0.93) / 0.07) * 0.15 : 1;
      profileTop = maxH * (bodyProfile === 'algae_torpedo' ? 0.54 : 0.5) * Math.max(0.15, env) * pedFlare;
      profileBot = maxH * (bodyProfile === 'algae_torpedo' ? 0.44 : 0.52) * Math.max(0.15, Math.sin(Math.pow(s, 0.64) * Math.PI)) * pedFlare;
      profileW = Math.max(maxW * 0.17, maxW * Math.sin(Math.pow(s, 0.56) * Math.PI));
    }

    let gillIndent = 0;
    if (s > 0.14 && s < 0.205) {
      gillIndent = 0.085 * Math.sin(((s - 0.14) / 0.065) * Math.PI);
    } else if (s >= 0.205 && s < 0.245) {
      gillIndent = -0.115 * Math.sin(((s - 0.205) / 0.04) * Math.PI);
    }

    const mouthCleft = !isCatfish && s < 0.065 ? (1 - s / 0.065) * 0.55 : 0;
    const dorsalPinch =
      bodyProfile === 'pleco'
        ? 0.08
        : isTall
          ? 0.38
          : isDiamond
            ? 0.28
            : isCatfish
              ? 0.16
              : 0.22;
    const ventralPinch =
      bodyProfile === 'pleco'
        ? -0.28
        : isCatfish || bodyProfile === 'algae_torpedo'
          ? -0.18
          : isTall
            ? 0.36
            : 0.24;

    const snoutCurve =
      isVeil || bodyProfile === 'livebearer'
        ? maxH * 0.055 * Math.pow(1 - s, 1.6)
        : bodyProfile === 'corydoras' && s < 0.22
          ? -maxH * 0.09 * Math.pow(1 - s / 0.22, 1.3)
          : isCatfish && s < 0.2
            ? -maxH * 0.05 * (1 - s / 0.2)
            : 0;
    const pedLift = isBenthicTorso ? maxH * 0.26 * Math.pow(s, 1.35) : 0;
    const cy = benthicLift + snoutCurve + pedLift;

    stations.push({
      z,
      cy,
      rx: profileW,
      ryTop: profileTop,
      ryBot: profileBot,
      axial: s,
      dorsalPinch,
      ventralPinch,
      gillIndent,
      mouthCleft,
    });
  }

  const sampleStation = (s: number): LoftStation => {
    const clamped = THREE.MathUtils.clamp(s, 0, 1);
    const idx = Math.min(numStations - 1, Math.floor(clamped * numStations));
    const frac = clamped * numStations - idx;
    const a = stations[idx];
    const c = stations[idx + 1];
    return {
      z: THREE.MathUtils.lerp(a.z, c.z, frac),
      cy: THREE.MathUtils.lerp(a.cy, c.cy, frac),
      rx: THREE.MathUtils.lerp(a.rx, c.rx, frac),
      ryTop: THREE.MathUtils.lerp(a.ryTop, c.ryTop, frac),
      ryBot: THREE.MathUtils.lerp(a.ryBot, c.ryBot, frac),
      axial: clamped,
    };
  };

  const flexExp = isEel ? 0.95 : 1.55;
  const fishArchetypeKey: ScultaFaunaArchetypeKey =
    bodyProfile === 'angelfish' || bodyProfile === 'discus'
      ? 'fish_disc'
      : def.id.startsWith('betta_') || def.id.includes('guppy') || def.id === 'red_swordtail'
        ? 'fish_betta'
        : def.archetype === 'benthic_catfish' || def.archetype === 'eel_loach'
          ? 'fish_benthic'
          : isDiamond ||
              bodyProfile === 'gourami' ||
              bodyProfile === 'ram_cichlid' ||
              bodyProfile === 'livebearer'
            ? 'fish_deep'
            : 'fish_torpedo';

  const scultaFish = scultaArchetypeCache.get(fishArchetypeKey);
  if (scultaFish) {
    const spanZ = Math.max(1e-5, scultaFish.maxZ - scultaFish.minZ);
    const zStart = stations[0].z;
    const zEnd = stations[stations.length - 1].z;
    b.addScultaMesh(scultaFish, (vx, vy, vz, _nx, _ny, _nz, ao) => {
      const s = THREE.MathUtils.clamp((scultaFish.maxZ - vz) / spanZ, 0, 1);
      const sl = sampleScultaSlice(scultaFish, s);
      const st = sampleStation(s);
      const nx = THREE.MathUtils.clamp(vx / Math.max(1e-4, sl.halfW), -1.18, 1.18);
      const ny =
        vy >= sl.midY
          ? THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfTop), 0, 1.15)
          : THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfBot), -1.15, 0);
      const px = nx * st.rx;
      const rawY = st.cy + (ny >= 0 ? ny * st.ryTop : ny * st.ryBot);
      const py = isBenthicTorso ? Math.max(0.002, rawY) : rawY;
      const pz = THREE.MathUtils.lerp(zStart, zEnd, s);
      const u = UV_FISH_BODY.u0 + s * (UV_FISH_BODY.u1 - UV_FISH_BODY.u0);
      const v = UV_FISH_BODY.v0 + (0.5 + 0.5 * THREE.MathUtils.clamp(ny, -1, 1)) * (UV_FISH_BODY.v1 - UV_FISH_BODY.v0);
      return {
        x: px,
        y: py,
        z: pz,
        u,
        v,
        meta: {
          axial: s * bodyRatio * waveFreq,
          flex: Math.pow(s, flexExp) * 0.72,
          appendage: 0,
          mode: 0,
        },
        shade: ao,
      };
    });
  } else {
    b.addLoftedBody(stations, isEel ? 12 : 14, UV_FISH_BODY, (axial) => ({
      axial: axial * bodyRatio * waveFreq,
      flex: Math.pow(axial, flexExp) * 0.72,
      appendage: 0,
      mode: 0,
    }));
  }

  /* -------------------- Sensory Barbels & Bushy L144 Rostral Bristles (Opaque, Before Fins) -------------------- */
  if (mp.barbels === 'bristles') {
    // L144 Golden Bristlenose Pleco: cluster of 10 upright & marginal rostral bristles ("大胡子") on spade snout!
    for (let p = 0; p < 5; p++) {
      const sPos = 0.015 + p * 0.022;
      const st = sampleStation(sPos);
      for (const side of [1, -1] as const) {
        const spread = 0.16 + p * 0.13;
        const bLen = L * (0.048 - p * 0.005);
        const root = new THREE.Vector3(side * st.rx * spread, st.cy + st.ryTop * 0.62, st.z);
        const mid = new THREE.Vector3(
          side * (st.rx * spread + bLen * 0.26),
          root.y + bLen * 0.62,
          st.z + bLen * 0.16
        );
        const tip = new THREE.Vector3(
          side * (st.rx * spread + bLen * 0.45),
          root.y + bLen * 1.02,
          st.z + bLen * 0.25
        );
        b.addArticulatedLimb([root, mid, tip], [L * 0.0065, L * 0.0045, L * 0.0022], 4, UV_FISH_BODY, (jf) => ({
          axial: sPos * waveFreq,
          flex: jf * 0.24,
          appendage: side,
          mode: 1,
        }));
      }
    }
  } else if (mp.barbels) {
    // Corydoras / Kuhli Loach downward-sweeping sensory mouth barbels
    const noseSt = sampleStation(0.025);
    const barbelPairs = mp.barbels === 'loach' ? 3 : 2;
    for (let p = 0; p < barbelPairs; p++) {
      for (const side of [1, -1] as const) {
        const spread = 0.28 + p * 0.24;
        const bLen = L * (mp.barbels === 'cory' ? 0.088 : 0.052) * (p === 0 ? 1.0 : 0.78);
        const root = new THREE.Vector3(side * noseSt.rx * spread, noseSt.cy - noseSt.ryBot * 0.52, noseSt.z);
        const mid = new THREE.Vector3(
          side * (noseSt.rx * spread + bLen * 0.34),
          Math.max(0.003, noseSt.cy - noseSt.ryBot * 0.8 - bLen * 0.12),
          noseSt.z + bLen * 0.3
        );
        const tip = new THREE.Vector3(
          side * (noseSt.rx * spread + bLen * 0.65),
          Math.max(0.002, noseSt.cy - noseSt.ryBot * 0.9 - bLen * 0.22),
          noseSt.z + bLen * 0.48
        );
        b.addArticulatedLimb([root, mid, tip], [L * 0.0062, L * 0.004, L * 0.0018], 4, UV_FISH_BODY, (jf) => ({
          axial: 0.02 * waveFreq,
          flex: jf * 0.32,
          appendage: side,
          mode: 1,
        }));
      }
    }
  }

  /* -------------------- 3D Protruding Glossy Anatomical Eyes (Opaque, Before Fins) -------------------- */
  const eyeS =
    bodyProfile === 'pleco'
      ? 0.19
      : isCatfish
        ? 0.15
        : bodyProfile === 'discus'
          ? 0.12
          : isTall
            ? 0.14
            : 0.125;
  const eyeSt = sampleStation(eyeS);
  const eyeRad = Math.min(
    maxH * (bodyProfile === 'discus' ? 0.082 : bodyProfile === 'angelfish' ? 0.105 : bodyProfile === 'pleco' ? 0.26 : 0.18),
    bodyL * 0.054
  );
  const eyeY = eyeSt.cy + eyeSt.ryTop * (bodyProfile === 'pleco' ? 0.62 : isCatfish ? 0.44 : 0.18);
  const eyeOutFactor = bodyProfile === 'pleco' ? 0.62 : isCatfish ? 0.76 : 0.82;
  const eyeUpTilt = bodyProfile === 'pleco' ? 0.46 : 0;
  for (const side of [1, -1] as const) {
    b.addEye(
      side * eyeSt.rx * eyeOutFactor,
      eyeY,
      eyeSt.z,
      eyeRad,
      side,
      UV_FISH_EYE,
      {
        axial: eyeS * bodyRatio * waveFreq,
        flex: Math.pow(eyeS, flexExp) * 0.72,
        appendage: 0,
        mode: 0,
      },
      eyeUpTilt
    );
  }

  /* -------------------- Multi-Rayed Distinct Caudal (Tail) Fin -> UV_FISH_CAUDAL -------------------- */
  const pedSt = stations[stations.length - 1];
  const tailLen =
    (L - bodyL) *
    (caudalShape === 'halfmoon'
      ? 1.05 * Math.min(1.42, finScale * 0.72)
      : caudalShape === 'delta'
        ? 1.06 * Math.min(1.34, finScale * 0.72)
        : caudalShape === 'veil_fork'
          ? 1.12
          : 1.04);
  const caudalRays =
    caudalShape === 'halfmoon'
      ? 15
      : caudalShape === 'sword' || caudalShape === 'trident'
        ? 13
        : caudalShape === 'delta' || caudalShape === 'veil_fork'
          ? 12
          : 10;
  const cRoots: THREE.Vector3[] = [];
  const cMids: THREE.Vector3[] = [];
  const cTips: THREE.Vector3[] = [];

  for (let r = 0; r < caudalRays; r++) {
    const rf = r / (caudalRays - 1); // 0 = dorsal lobe, 1 = ventral lobe
    const vAngle = (0.5 - rf) * 2; // +1 top .. -1 bottom
    const rootY = pedSt.cy + vAngle * pedSt.ryTop * 0.86;
    const rootPt = new THREE.Vector3(0, rootY, pedSt.z + bodyL * 0.016);
    cRoots.push(rootPt);

    if (caudalShape === 'halfmoon') {
      // True 180° D-shaped Halfmoon Betta pleated semicircular silk fan (straight vertical front edge!)
      const ang = vAngle * (Math.PI * 0.5);
      const pleat = 1 + 0.036 * Math.sin(rf * Math.PI * 16);
      const rad = tailLen * pleat;
      const tipY = pedSt.cy + Math.sin(ang) * rad * 0.96;
      const tipZ = pedSt.z - Math.cos(ang) * rad;
      const tipPt = new THREE.Vector3(0, tipY, tipZ);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootY, tipY, 0.56) + Math.sin(ang) * rad * 0.05,
        THREE.MathUtils.lerp(rootPt.z, tipZ, 0.48)
      );
      cMids.push(midPt);
      cTips.push(tipPt);
    } else if (caudalShape === 'delta') {
      // Fancy Guppy lush flowing Delta fantail with softly rounded convex veil corners!
      const spreadY = Math.sin(vAngle * Math.PI * 0.45) * tailLen * 0.78;
      const rearCurve = 1 - 0.18 * Math.pow(Math.abs(vAngle), 2.3);
      const tipPt = new THREE.Vector3(0, pedSt.cy + spreadY, pedSt.z - tailLen * rearCurve);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootY, tipPt.y, 0.56),
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.46)
      );
      cMids.push(midPt);
      cTips.push(tipPt);
    } else if (caudalShape === 'veil_fork') {
      // Longfin Zebra Danio: deeply FORKED flowing veil lobes!
      const centerDip = 1 - tailFork * Math.pow(Math.cos(vAngle * Math.PI * 0.5), 1.7);
      const pleat = 1 + 0.03 * Math.sin(rf * Math.PI * 12);
      const rayLen = tailLen * centerDip * pleat;
      const spreadY = maxH * 1.15 * Math.sin(vAngle * Math.PI * 0.48);
      const rawCaudalTipY = pedSt.cy + spreadY;
      const tipPt = new THREE.Vector3(0, isBenthicTorso ? Math.max(0.003, rawCaudalTipY) : rawCaudalTipY, pedSt.z - rayLen);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootY, tipPt.y, 0.58),
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.44)
      );
      cMids.push(midPt);
      cTips.push(tipPt);
    } else if (caudalShape === 'trident') {
      // Emperor Tetra signature 3-pronged TRIDENT caudal fin (elongated central median spike!)
      const absV = Math.abs(vAngle);
      const outerLobe = 0.72 + 0.28 * Math.pow(absV, 1.3);
      const centralSpike = 0.52 * Math.exp(-Math.pow(vAngle * 5.2, 2));
      const rayLen = tailLen * (outerLobe + centralSpike);
      const spreadY = maxH * 0.72 * Math.sin(vAngle * Math.PI * 0.48);
      const rawCaudalTipY = pedSt.cy + spreadY;
      const tipPt = new THREE.Vector3(0, isBenthicTorso ? Math.max(0.003, rawCaudalTipY) : rawCaudalTipY, pedSt.z - rayLen);
      const midPt = new THREE.Vector3(0, THREE.MathUtils.lerp(rootY, tipPt.y, 0.55), THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.48));
      cMids.push(midPt);
      cTips.push(tipPt);
    } else if (caudalShape === 'lyretail') {
      // Black Molly / Koi Angelfish concave Lyretail with elongated sweeping upper & lower filament tips!
      const absV = Math.abs(vAngle);
      const filament = absV > 0.78 ? ((absV - 0.78) / 0.22) * 0.34 : 0;
      const centerDip = 1 - tailFork * Math.pow(Math.cos(vAngle * Math.PI * 0.5), 1.8) + filament;
      const rayLen = tailLen * centerDip;
      const spreadScale = bodyProfile === 'angelfish' ? 0.36 : 0.76;
      const spreadY = maxH * spreadScale * Math.sin(vAngle * Math.PI * 0.5);
      const rawCaudalTipY = pedSt.cy + spreadY;
      const tipPt = new THREE.Vector3(0, isBenthicTorso ? Math.max(0.003, rawCaudalTipY) : rawCaudalTipY, pedSt.z - rayLen);
      const midPt = new THREE.Vector3(0, THREE.MathUtils.lerp(rootY, tipPt.y, 0.58), THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.45));
      cMids.push(midPt);
      cTips.push(tipPt);
    } else if (caudalShape === 'round_fan' || caudalShape === 'truncate') {
      // Platy, Silver Molly, Kuhli Loach, German Ram (round fan) & Turquoise Discus (compact truncate broom fan)
      const roundness = caudalShape === 'round_fan' ? 0.24 : 0.08;
      const rayLen = tailLen * (1 - roundness * vAngle * vAngle);
      const spreadScale = bodyProfile === 'discus' ? 0.26 : isEel ? 0.65 : 0.66;
      const spreadY = maxH * spreadScale * vAngle;
      const rawCaudalTipY = pedSt.cy + spreadY;
      const tipPt = new THREE.Vector3(0, isBenthicTorso ? Math.max(0.003, rawCaudalTipY) : rawCaudalTipY, pedSt.z - rayLen);
      const midPt = new THREE.Vector3(0, THREE.MathUtils.lerp(rootY, tipPt.y, 0.54), THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.48));
      cMids.push(midPt);
      cTips.push(tipPt);
    } else {
      // Forked / Deep Scissor (Rummy Nose) / Sleek Straight Lower Sword (Red Swordtail)
      const absV = Math.abs(vAngle);
      const lobeRound = caudalShape === 'scissor' ? 1.0 : Math.pow(Math.max(0.08, 1 - Math.pow(absV, 5.0)), 0.2);
      const centerDip = 1 - tailFork * Math.pow(Math.cos(vAngle * Math.PI * 0.5), 1.9);
      let rayLen = tailLen * centerDip * lobeRound;
      let spreadY = maxH * (0.62 + 0.16 * finScale) * Math.sin(vAngle * Math.PI * 0.48);

      // Penguin Tetra slightly elongated lower caudal lobe
      if (def.id === 'penguin_tetra' && vAngle < 0) {
        rayLen *= 1 + 0.14 * (-vAngle);
      }

      // Red Swordtail: crisp straight tapering lower sword blade along ventral rays (rf >= 0.76)
      if (mp.swordTail && rf >= 0.76) {
        const sf = (rf - 0.76) / 0.24; // 0..1 across sword rays
        const bladeProfile = Math.sin(Math.pow(sf, 0.65) * Math.PI * 0.92);
        rayLen = tailLen * 0.92 + L * mp.swordTail * bladeProfile;
        spreadY = -maxH * (0.44 + sf * 0.11);
      }

      const rawCaudalTipY = pedSt.cy + spreadY;
      const tipPt = new THREE.Vector3(0, isBenthicTorso ? Math.max(0.003, rawCaudalTipY) : rawCaudalTipY, pedSt.z - rayLen);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootY, tipPt.y, mp.swordTail && rf >= 0.76 ? 0.5 : 0.58),
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.46)
      );
      cMids.push(midPt);
      cTips.push(tipPt);
    }
  }

  b.addSculptedFin(
    cRoots,
    cTips,
    new THREE.Vector3(1, 0, 0),
    L * 0.0044,
    UV_FISH_CAUDAL,
    true,
    (_rf, sf) => ({
      axial: (bodyRatio + sf * (1 - bodyRatio)) * waveFreq,
      flex: 0.72 + sf * (isVeil ? 0.74 : 0.48),
      appendage: 0,
      mode: 0,
    }),
    isVeil || isTall ? 4 : 3,
    cMids,
    caudalShape === 'halfmoon' ? 18 : 13,
    caudalShape === 'sword' ? 0.015 : isVeil ? 0.05 : 0.036
  );

  /* -------------------- Multi-Rayed Distinct Dorsal Fin(s) -> UV_FISH_DORSAL -------------------- */
  const addDorsalSegment = (
    dStart: number,
    dEnd: number,
    dRays: number,
    dHeight: number,
    profileFn: (rf: number) => { hFrac: number; sweep: number },
    uvSubRect: UVRect = UV_FISH_DORSAL
  ): void => {
    const dRoots: THREE.Vector3[] = [];
    const dMids: THREE.Vector3[] = [];
    const dTips: THREE.Vector3[] = [];

    for (let r = 0; r < dRays; r++) {
      const rf = r / (dRays - 1);
      const s = THREE.MathUtils.lerp(dStart, dEnd, rf);
      const st = sampleStation(s);
      const rootPt = new THREE.Vector3(0, st.cy + st.ryTop * 0.92, st.z);
      dRoots.push(rootPt);

      const { hFrac, sweep } = profileFn(rf);
      const tipPt = new THREE.Vector3(0, st.cy + st.ryTop + dHeight * hFrac, st.z - sweep);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootPt.y, tipPt.y, 0.62),
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.34)
      );
      dMids.push(midPt);
      dTips.push(tipPt);
    }

    b.addSculptedFin(
      dRoots,
      dTips,
      new THREE.Vector3(1, 0, 0),
      L * 0.0036,
      uvSubRect,
      false,
      (rf, sf) => {
        const s = THREE.MathUtils.lerp(dStart, dEnd, rf);
        return {
          axial: (s * bodyRatio + sf * 0.08) * waveFreq,
          flex: Math.pow(s, flexExp) * 0.72 + sf * (isVeil ? 0.34 : 0.16),
          appendage: 0,
          mode: 0,
        };
      },
      isVeil || isTall ? 3 : 2,
      dMids,
      12,
      0.04
    );
  };

  if (dorsalShape === 'glass_dual') {
    // Indian Glass Fish: TWO distinct dorsal fins (spiny triangular anterior + separate soft posterior)!
    const uMid = (UV_FISH_DORSAL.u0 + UV_FISH_DORSAL.u1) * 0.5;
    addDorsalSegment(
      0.29,
      0.47,
      7,
      maxH * 0.48,
      (rf) => ({ hFrac: Math.sin(Math.pow(rf, 0.38) * Math.PI * 0.96), sweep: maxH * 0.14 * (0.2 + rf) }),
      { u0: UV_FISH_DORSAL.u0, u1: uMid, v0: UV_FISH_DORSAL.v0, v1: UV_FISH_DORSAL.v1 }
    );
    addDorsalSegment(
      0.53,
      0.78,
      8,
      maxH * 0.42,
      (rf) => ({ hFrac: Math.sin(Math.pow(rf, 0.48) * Math.PI * 0.95), sweep: maxH * 0.16 * (0.2 + rf) }),
      { u0: uMid, u1: UV_FISH_DORSAL.u1, v0: UV_FISH_DORSAL.v0, v1: UV_FISH_DORSAL.v1 }
    );
  } else if (dorsalShape === 'angelfish_sail') {
    // Koi Angelfish: towering sharply pointed triangular swept-back dorsal sail!
    const dH = maxH * 1.18;
    addDorsalSegment(0.36, 0.74, 11, dH, (rf) => {
      const peak = rf < 0.36 ? Math.pow(rf / 0.36, 0.65) : Math.pow(1 - (rf - 0.36) / 0.64, 0.72);
      return { hFrac: Math.max(0.14, peak), sweep: dH * 0.56 * (0.22 + rf * 0.65) };
    });
  } else if (dorsalShape === 'discus_corona') {
    // Turquoise Discus: low continuous rounded corona rim hugging circular body contour!
    const dH = maxH * 0.22;
    addDorsalSegment(0.18, 0.91, 12, dH, (rf) => ({
      hFrac: 0.32 + 0.74 * Math.sin(Math.pow(rf, 0.72) * Math.PI * 0.9),
      sweep: dH * 0.55 * Math.pow(rf, 1.3),
    }));
  } else if (dorsalShape === 'betta_broad') {
    // Show-grade Halfmoon Betta: large sweeping fan dorsal flaring backward to overlap & frame upper Halfmoon lobe!
    const dH = maxH * 1.48;
    addDorsalSegment(0.33, 0.88, 13, dH, (rf) => ({
      hFrac: 0.48 + 0.58 * Math.sin(Math.pow(rf, 0.72) * Math.PI * 0.84),
      sweep: dH * 0.88 * (0.06 + Math.pow(rf, 0.82) * 0.94),
    }));
  } else if (dorsalShape === 'guppy_ribbon') {
    // Fancy Guppy: taller gracefully swept flowing dorsal sail ribbon!
    const dH = maxH * 0.96;
    addDorsalSegment(0.35, 0.68, 9, dH, (rf) => ({
      hFrac: 0.46 + 0.62 * Math.sin(Math.pow(rf, 0.62) * Math.PI * 0.88),
      sweep: dH * 0.94 * (0.2 + rf),
    }));
  } else if (dorsalShape === 'molly_sailfin') {
    // Silver Sailfin Molly: broad tall rectangular flat-topped sail dorsal!
    const dH = maxH * 0.68;
    addDorsalSegment(0.25, 0.76, 11, dH, (rf) => ({
      hFrac: 0.76 + 0.24 * Math.sin(rf * Math.PI),
      sweep: dH * 0.28 * (0.2 + rf),
    }));
  } else if (dorsalShape === 'gourami_long') {
    // Pearl & Dwarf Gourami: long continuous dorsal sweeping to a pointed male posterior tip!
    const dH = maxH * 0.36;
    addDorsalSegment(0.3, 0.86, 10, dH, (rf) => ({
      hFrac: 0.48 + 0.62 * Math.sin(Math.pow(rf, 1.15) * Math.PI * 0.82),
      sweep: dH * 0.75 * Math.pow(rf, 1.2),
    }));
  } else if (dorsalShape === 'ram_crest') {
    // German Blue Ram: spiked anterior black mohawk crest (first 3 rays) + continuous pointed soft dorsal!
    const dH = maxH * 0.48;
    addDorsalSegment(0.23, 0.84, 11, dH, (rf) => {
      const mohawk = rf < 0.22 ? 1.18 * Math.sin(((rf + 0.06) / 0.28) * Math.PI * 0.78) : 0;
      const baseRibbon = 0.62 + 0.32 * Math.sin(Math.pow(rf, 1.2) * Math.PI * 0.85);
      return { hFrac: Math.max(mohawk, baseRibbon), sweep: dH * 0.42 * rf };
    });
  } else if (dorsalShape === 'pleco_sail') {
    // L144 Bristlenose Pleco: tall dramatic triangular armored sail dorsal!
    const dH = maxH * 1.15;
    addDorsalSegment(0.28, 0.64, 9, dH, (rf) => ({
      hFrac: Math.sin(Math.pow(rf, 0.36) * Math.PI * 0.92),
      sweep: dH * 0.42 * (0.15 + rf),
    }));
  } else if (dorsalShape === 'cory_flag') {
    // Corydoras: crisp erect triangular anterior dorsal flag!
    const dH = maxH * 0.62;
    addDorsalSegment(0.3, 0.54, 7, dH, (rf) => ({
      hFrac: Math.sin(Math.pow(rf, 0.35) * Math.PI * 0.95),
      sweep: dH * 0.32 * (0.12 + rf),
    }));
  } else if (dorsalShape === 'kuhli_rear') {
    // Kuhli Loach: tiny short dorsal fin placed far back past mid-body!
    const dH = maxH * 0.46;
    addDorsalSegment(0.66, 0.77, 6, dH, (rf) => ({
      hFrac: Math.sin(Math.pow(rf, 0.45) * Math.PI * 0.95),
      sweep: dH * 0.35 * rf,
    }));
  } else if (dorsalShape === 'falcate') {
    // Rosy Tetra & Emperor Tetra: tall sickle-curved falcate banner dorsal!
    const dH = maxH * 0.56 * finScale;
    addDorsalSegment(0.35, 0.62, 8, dH, (rf) => ({
      hFrac: Math.pow(Math.sin(Math.pow(rf, 0.34) * Math.PI * 0.94), 0.78),
      sweep: dH * 0.52 * (0.2 + rf),
    }));
  } else {
    // Standard Tetra / Danio / Barb / Livebearer dorsal fin
    const dH = maxH * (isVeil ? 0.55 * Math.min(1.5, finScale * 0.8) : 0.48 * finScale);
    addDorsalSegment(0.36, isVeil ? 0.68 : 0.62, 8, dH, (rf) => ({
      hFrac: Math.sin(Math.pow(rf, 0.42) * Math.PI * 0.94),
      sweep: dH * (isVeil ? 0.58 : 0.38) * (0.18 + rf),
    }));
  }

  /* -------------------- Delicate Characin / Catfish Adipose Fin -> UV_FISH_ADIPOSE -------------------- */
  if (hasAdiposeFin) {
    const adStart = 0.79;
    const adEnd = 0.855;
    const adRoots: THREE.Vector3[] = [];
    const adTips: THREE.Vector3[] = [];
    const adH = maxH * (bodyProfile === 'pleco' ? 0.24 : 0.135);
    for (let r = 0; r < 4; r++) {
      const rf = r / 3;
      const s = THREE.MathUtils.lerp(adStart, adEnd, rf);
      const st = sampleStation(s);
      adRoots.push(new THREE.Vector3(0, st.cy + st.ryTop * 0.9, st.z));
      const shape = Math.sin(Math.pow(rf, 0.6) * Math.PI);
      adTips.push(new THREE.Vector3(0, st.cy + st.ryTop + adH * shape, st.z - adH * 0.65 * rf));
    }
    b.addSculptedFin(
      adRoots,
      adTips,
      new THREE.Vector3(1, 0, 0),
      L * 0.0022,
      UV_FISH_ADIPOSE,
      false,
      (rf, sf) => {
        const s = THREE.MathUtils.lerp(adStart, adEnd, rf);
        return {
          axial: s * bodyRatio * waveFreq,
          flex: Math.pow(s, flexExp) * 0.72 + sf * 0.08,
          appendage: 0,
          mode: 0,
        };
      },
      2,
      undefined,
      4,
      0.01
    );
  }

  /* -------------------- Multi-Rayed Distinct Anal Fin -> UV_FISH_ANAL -------------------- */
  {
    let aStart = 0.56;
    let aEnd = 0.83;
    let aRays = 7;
    let aHeight = maxH * 0.32;

    if (analShape === 'angelfish_sail') {
      aStart = 0.44;
      aEnd = 0.8;
      aRays = 10;
      aHeight = maxH * 1.24;
    } else if (analShape === 'discus_corona') {
      aStart = 0.32;
      aEnd = 0.91;
      aRays = 11;
      aHeight = maxH * 0.23;
    } else if (analShape === 'betta_curtain') {
      aStart = 0.3;
      aEnd = 0.92;
      aRays = 13;
      aHeight = maxH * 1.38;
    } else if (analShape === 'gonopodium') {
      // Fancy Guppy & Red Swordtail: slim pointed male gonopodium!
      aStart = 0.52;
      aEnd = 0.61;
      aRays = 4;
      aHeight = maxH * 0.24;
    } else if (analShape === 'gourami_long') {
      aStart = 0.34;
      aEnd = 0.91;
      aRays = 11;
      aHeight = maxH * 0.38;
    } else if (analShape === 'ram_pointed') {
      aStart = 0.54;
      aEnd = 0.84;
      aRays = 8;
      aHeight = maxH * 0.38;
    } else if (analShape === 'kuhli_rear') {
      aStart = 0.76;
      aEnd = 0.86;
      aRays = 5;
      aHeight = maxH * 0.38;
    } else if (dorsalShape === 'glass_dual') {
      aStart = 0.48;
      aEnd = 0.82;
      aRays = 9;
      aHeight = maxH * 0.38;
    } else if (caudalShape === 'veil_fork') {
      aStart = 0.54;
      aEnd = 0.82;
      aRays = 8;
      aHeight = maxH * 0.56;
    }

    const aRoots: THREE.Vector3[] = [];
    const aMids: THREE.Vector3[] = [];
    const aTips: THREE.Vector3[] = [];

    for (let r = 0; r < aRays; r++) {
      const rf = r / (aRays - 1);
      const s = THREE.MathUtils.lerp(aStart, aEnd, rf);
      const st = sampleStation(s);
      const rootPt = new THREE.Vector3(0, st.cy - st.ryBot * 0.9, st.z);
      aRoots.push(rootPt);

      let archShape: number;
      let sweepBack: number;
      if (analShape === 'angelfish_sail') {
        const peak = rf < 0.34 ? Math.pow(rf / 0.34, 0.65) : Math.pow(1 - (rf - 0.34) / 0.66, 0.74);
        archShape = Math.max(0.14, peak);
        sweepBack = aHeight * 0.58 * (0.22 + rf * 0.65);
      } else if (analShape === 'discus_corona') {
        archShape = 0.32 + 0.74 * Math.sin(Math.pow(rf, 0.72) * Math.PI * 0.9);
        sweepBack = aHeight * 0.55 * Math.pow(rf, 1.3);
      } else if (analShape === 'betta_curtain') {
        // Show-grade sweeping Halfmoon Betta anal curtain flaring backward to overlap lower Halfmoon lobe!
        archShape = 0.62 + 0.46 * Math.sin(Math.pow(rf, 0.68) * Math.PI * 0.78);
        sweepBack = aHeight * 0.8 * (0.12 + rf * 0.92);
      } else if (analShape === 'gonopodium') {
        archShape = 0.35 + 0.65 * (1 - Math.abs(rf - 0.35));
        sweepBack = aHeight * 1.15;
      } else if (analShape === 'gourami_long') {
        archShape = 0.44 + 0.62 * Math.sin(Math.pow(rf, 0.95) * Math.PI * 0.86);
        sweepBack = aHeight * 0.52 * rf;
      } else {
        archShape = Math.sin(Math.pow(rf, 0.44) * Math.PI * 0.94);
        sweepBack = aHeight * 0.38 * (0.18 + rf);
      }

      const rawTipY = st.cy - st.ryBot - aHeight * archShape;
      const tipY = isBenthicTorso ? Math.max(0.004, rawTipY) : rawTipY;
      const tipPt = new THREE.Vector3(0, tipY, st.z - sweepBack);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootPt.y, tipPt.y, 0.6),
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.35)
      );
      aMids.push(midPt);
      aTips.push(tipPt);
    }

    b.addSculptedFin(
      aRoots,
      aTips,
      new THREE.Vector3(1, 0, 0),
      L * 0.0032,
      UV_FISH_ANAL,
      false,
      (rf, sf) => {
        const s = THREE.MathUtils.lerp(aStart, aEnd, rf);
        return {
          axial: (s * bodyRatio + sf * 0.07) * waveFreq,
          flex: Math.pow(s, flexExp) * 0.72 + sf * 0.18,
          appendage: 0,
          mode: 0,
        };
      },
      isVeil || isTall ? 3 : 2,
      aMids,
      10,
      0.036
    );
  }

  /* -------------------- Delicate Cupped Paired Pectoral Fins -> UV_FISH_PAIRED -------------------- */
  const pecSt = sampleStation(bodyProfile === 'pleco' ? 0.25 : 0.235);
  const pecLen =
    bodyProfile === 'pleco'
      ? bodyL * 0.33
      : isCatfish
        ? bodyL * 0.26
        : caudalShape === 'veil_fork'
          ? bodyL * 0.31
          : isVeil
            ? bodyL * 0.23
            : bodyL * 0.2;
  for (const side of [1, -1] as const) {
    const pRoots: THREE.Vector3[] = [];
    const pMids: THREE.Vector3[] = [];
    const pTips: THREE.Vector3[] = [];
    const pRays = 5;
    for (let r = 0; r < pRays; r++) {
      const rf = r / (pRays - 1);
      const rootY = pecSt.cy - pecSt.ryBot * (isBenthicTorso ? 0.74 : 0.32 - rf * 0.22);
      const rootZ = pecSt.z - rf * bodyL * 0.052;
      const rootPt = new THREE.Vector3(side * pecSt.rx * (isBenthicTorso ? 0.58 : 0.74), rootY, rootZ);
      pRoots.push(rootPt);

      const flare = Math.sin((0.12 + rf * 0.8) * Math.PI);
      const outX = side * (pecSt.rx + pecLen * (bodyProfile === 'pleco' ? 1.02 : isBenthicTorso ? 0.92 : 0.72) * flare);
      const tipY = isBenthicTorso
        ? Math.max(0.004, rootY - pecLen * 0.03)
        : rootY - pecLen * 0.25 * (1 - rf * 0.55);
      const tipZ = rootZ - pecLen * (0.42 + rf * 0.46);
      const tipPt = new THREE.Vector3(outX, tipY, tipZ);
      const midPt = new THREE.Vector3(
        THREE.MathUtils.lerp(rootPt.x, tipPt.x, 0.58),
        THREE.MathUtils.lerp(rootPt.y, tipPt.y, 0.42) + pecLen * 0.025,
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.38)
      );
      pMids.push(midPt);
      pTips.push(tipPt);
    }

    b.addSculptedFin(
      pRoots,
      pTips,
      new THREE.Vector3(0, 1, 0.25 * side),
      L * 0.0024,
      UV_FISH_PAIRED,
      false,
      (_rf, sf) => ({
        axial: 0.235 * bodyRatio * waveFreq,
        flex: sf,
        appendage: side,
        mode: 1,
      }),
      2,
      pMids,
      8,
      0.034
    );
  }

  /* -------------------- Paired Ventral Pelvic Fins or Thread Feelers -> UV_FISH_PAIRED -------------------- */
  if (mp.pelvicFeelers) {
    const pelSt = sampleStation(0.28);
    const feelerScale = bodyProfile === 'angelfish' ? 1.15 : 0.82;
    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * pelSt.rx * 0.35, pelSt.cy - pelSt.ryBot * 0.92, pelSt.z),
        new THREE.Vector3(side * pelSt.rx * 0.48, pelSt.cy - pelSt.ryBot - maxH * 0.28 * feelerScale, pelSt.z - bodyL * 0.08),
        new THREE.Vector3(side * pelSt.rx * 0.58, pelSt.cy - pelSt.ryBot - maxH * 0.6 * feelerScale, pelSt.z - bodyL * 0.21),
        new THREE.Vector3(side * pelSt.rx * 0.65, pelSt.cy - pelSt.ryBot - maxH * 0.92 * feelerScale, pelSt.z - bodyL * 0.38),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.0085, L * 0.0058, L * 0.0036, L * 0.0018],
        5,
        UV_FISH_PAIRED,
        (jf) => ({
          axial: (0.28 * bodyRatio + jf * 0.2) * waveFreq,
          flex: jf * 0.85,
          appendage: side,
          mode: 1,
        })
      );
    }
  } else if (!isEel) {
    const pelS = bodyProfile === 'pleco' ? 0.45 : isCatfish ? 0.42 : caudalShape === 'halfmoon' ? 0.31 : 0.38;
    const pelSt = sampleStation(pelS);
    const isBettaTie = caudalShape === 'halfmoon';
    const pelLen = isBettaTie
      ? maxH * 0.78
      : bodyProfile === 'discus'
        ? maxH * 0.24
        : bodyProfile === 'pleco'
          ? bodyL * 0.22
          : maxH * 0.28;
    for (const side of [1, -1] as const) {
      const vRoots: THREE.Vector3[] = [];
      const vTips: THREE.Vector3[] = [];
      const vRays = 4;
      for (let r = 0; r < vRays; r++) {
        const rf = r / (vRays - 1);
        const rootZ = pelSt.z - rf * bodyL * (isBettaTie ? 0.032 : 0.05);
        const rootY = pelSt.cy - pelSt.ryBot * 0.88;
        vRoots.push(new THREE.Vector3(side * pelSt.rx * 0.38, rootY, rootZ));
        const shape = isBettaTie
          ? Math.pow(1 - rf * 0.72, 0.7) // sharp dagger-like hanging Betta ventral tie!
          : Math.sin(Math.pow(rf, 0.5) * Math.PI * 0.92);
        const outX = side * (pelSt.rx * 0.44 + pelLen * (isBenthicTorso ? 0.78 : isBettaTie ? 0.16 : 0.32) * shape);
        const tipY = isBenthicTorso
          ? Math.max(0.004, rootY - pelLen * 0.08)
          : rootY - pelLen * shape * (isBettaTie ? 0.98 : 0.86);
        vTips.push(new THREE.Vector3(outX, tipY, rootZ - pelLen * (isBettaTie ? 0.24 + rf * 0.16 : 0.38 + rf * 0.42)));
      }
      b.addSculptedFin(
        vRoots,
        vTips,
        new THREE.Vector3(side * 0.88, 0.45, 0),
        L * 0.0024,
        UV_FISH_PAIRED,
        false,
        (_rf, sf) => ({
          axial: (pelS * bodyRatio + sf * 0.05) * waveFreq,
          flex: Math.pow(pelS, flexExp) * 0.65 + sf * 0.22,
          appendage: side,
          mode: 1,
        }),
        2,
        undefined,
        5,
        0.028
      );
    }
  }

  return b.build();
}

/* ============================================================================
 * 2. CARIDEAN SHRIMP ANATOMICAL ARCHETYPE SCULPTOR (11 Species)
 *    Rounded carapace front + slender serrated rostrum blade + stalked bead eyes
 *    + scaphocerite scales + dedicated leg & snow-white whip antenna UVs!
 * ========================================================================== */

function buildShrimpGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const antScale = def.modelParams.antennaScale ?? 1.08;

  // Poised, graceful moss-perching Caridean stance with slender thoracic legs
  const legClearance = L * 0.106;
  const zCaraFront = L * 0.35;
  const zTelsonBase = -L * 0.405;
  const numStations = 18;
  const stations: LoftStation[] = [];

  for (let i = 0; i <= numStations; i++) {
    const s = i / numStations; // 0 = anterior orbital notch beneath rostrum, 1 = 6th somite / telson base
    const z = THREE.MathUtils.lerp(zCaraFront, zTelsonBase, s);

    // Graceful Caridean dorsal arch peaking at 3rd abdominal somite (s ~ 0.55) and curving down through elongated 6th somite
    const archUp = Math.sin(Math.pow(s, 0.96) * Math.PI) * L * 0.064;
    const tailDrop = s > 0.54 ? Math.pow((s - 0.54) / 0.46, 1.32) * L * 0.068 : 0;
    const frontLift = s < 0.37 ? (1 - s / 0.37) * L * 0.012 : 0;
    const cy = legClearance + L * 0.072 + archUp - tailDrop + frontLift;

    let somiteRipple = 1.0;
    let pleuronSkirt = 0;
    let shade = 1.0;
    let rx: number;
    let ryTop: number;
    let ryBot: number;

    if (s < 0.37) {
      // 1) Sleek Laterally-Compressed Tapered Cephalothorax (`rx ~ 0.60 * ry`, NO fat blunt hot-dog nose!)
      const cf = s / 0.37; // 0 = narrow orbital front -> 1 = posterior carapace margin
      const orbitalTaper = 0.25 + 0.75 * Math.pow(Math.sin(Math.pow(cf, 0.56) * (Math.PI * 0.5)), 0.88);
      // Rounded lower branchiostegal gill-chamber cheek (`cf ~ 0.32..0.94`), tucked cleanly up behind mouthparts (`cf < 0.28`)
      const gillCheek = 0.42 + 0.70 * Math.pow(Math.sin(Math.pow(cf, 0.68) * Math.PI * 0.86), 0.82);
      const caraRearStep = cf > 0.92 ? 1 - 0.06 * Math.sin(((cf - 0.92) / 0.08) * Math.PI) : 1;

      const baseH = L * 0.094 * caraRearStep;
      ryTop = baseH * (0.52 + 0.54 * Math.pow(cf, 0.42));
      ryBot = baseH * gillCheek;
      rx = baseH * 0.61 * orbitalTaper;
      shade = cf > 0.93 ? 0.9 : 1.0;
    } else {
      // 2) 6 Telescoping Shingled Abdominal Somites:
      //    Somites 1..5 span `s = 0.37..0.82` (deep rounded 2nd pleuron saddle skirt!),
      //    Somite 6 spans `s = 0.82..1.00` (distinctly slender & 2x elongated before the tail fan!).
      let somiteIdx: number;
      let withinSomite: number;
      if (s < 0.82) {
        const sp = ((s - 0.37) / 0.45) * 5.0;
        somiteIdx = Math.min(4, Math.floor(sp));
        withinSomite = sp - somiteIdx;
      } else {
        somiteIdx = 5;
        withinSomite = (s - 0.82) / 0.18;
      }

      const dome = Math.sin(withinSomite * Math.PI);
      // Subtle telescopic shingle overlap at each tergite joint (without sawtooth belly notches!)
      const shingleStep = withinSomite > 0.84 ? 1 - 0.045 * ((withinSomite - 0.84) / 0.16) : 1 + 0.028 * dome;
      somiteRipple = shingleStep;
      shade = 0.92 + 0.10 * dome;

      // Plump midbody across somites 1-3 tapering smoothly into slender elongated 6th somite
      const taper =
        s < 0.82
          ? 1.0 - 0.46 * Math.pow((s - 0.37) / 0.45, 1.35)
          : 0.54 * (1.0 - 0.42 * ((s - 0.82) / 0.18));
      const baseH = L * 0.092 * taper * somiteRipple;

      // Continuous, plump rounded Caridean pleuron saddle skirt peaking broadly over Somite 2 (`s ~ 0.50`)
      // with gentle shingle rounding (`0.82 + 0.18 * dome`) instead of 4 pointy sawtooth bumps!
      const skirtEnv =
        s < 0.80
          ? Math.sin(Math.pow((s - 0.36) / 0.44, 0.72) * Math.PI)
          : 0;
      const som2Saddle = 1 + 0.32 * Math.exp(-Math.pow((s - 0.505) / 0.075, 2));
      pleuronSkirt = skirtEnv * som2Saddle * (0.82 + 0.18 * dome) * 0.92;

      rx = baseH * 0.59;
      ryTop = baseH * 1.05;
      ryBot = baseH * (0.86 + 0.14 * skirtEnv);
    }

    stations.push({
      z,
      cy,
      rx,
      ryTop,
      ryBot,
      axial: s,
      dorsalPinch: 0.22,
      pleuronSkirt,
      shade,
    });
  }

  const frontSt = stations[0];
  const orbitalSt = stations[1];
  const scultaShrimp = scultaArchetypeCache.get('shrimp_caridean');

  if (scultaShrimp) {
    // Unified C1 smooth-blended Sculta Caridean cephalothorax + dorsal rostrum crest + pleated 6-somite abdomen!
    const zFrontUnit = 0.35;
    const zBackUnit = -0.405;
    const bodySpanUnit = zFrontUnit - zBackUnit;
    const rostrumSpanUnit = Math.max(0.05, scultaShrimp.maxZ - zFrontUnit);
    const totalSpanZ = Math.max(1e-5, scultaShrimp.maxZ - scultaShrimp.minZ);
    b.addScultaMesh(scultaShrimp, (vx, vy, vz, _nx, _ny, _nz, ao) => {
      const sFull = THREE.MathUtils.clamp((scultaShrimp.maxZ - vz) / totalSpanZ, 0, 1);
      const sl = sampleScultaSlice(scultaShrimp, sFull);
      const ny =
        vy >= sl.midY
          ? THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfTop), 0, 1)
          : THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfBot), -1, 0);
      let u: number;
      let v: number;
      let axial: number;
      if (vz > zFrontUnit) {
        const rf = THREE.MathUtils.clamp((vz - zFrontUnit) / rostrumSpanUnit, 0, 1);
        u = 0.02 + rf * 0.11;
        v = 0.68 + 0.29 * THREE.MathUtils.clamp(0.5 + 0.5 * ny, 0, 1);
        axial = 0.02;
      } else {
        axial = THREE.MathUtils.clamp((zFrontUnit - vz) / bodySpanUnit, 0, 1);
        u = UV_SHRIMP_BODY.u0 + axial * (UV_SHRIMP_BODY.u1 - UV_SHRIMP_BODY.u0);
        v = UV_SHRIMP_BODY.v0 + (0.5 + 0.5 * ny) * (UV_SHRIMP_BODY.v1 - UV_SHRIMP_BODY.v0);
      }
      return {
        x: vx * L,
        y: vy * L,
        z: vz * L,
        u,
        v,
        meta: {
          axial,
          flex: axial > 0.37 ? Math.pow((axial - 0.37) / 0.63, 1.35) : 0,
          appendage: 0,
          mode: 2,
        },
        shade: ao,
      };
    });
  } else {
    b.addLoftedBody(stations, 12, UV_SHRIMP_BODY, (axial) => ({
      axial,
      flex: axial > 0.37 ? Math.pow((axial - 0.37) / 0.63, 1.35) : 0,
      appendage: 0,
      mode: 2,
    }));

    // 3) Crisp Triangular Serrated Rostrum Blade (额角) Seamless with Dorsal Carapace Crest!
    const rRoots: THREE.Vector3[] = [];
    const rTips: THREE.Vector3[] = [];
    const rostrumSteps = 6;
    for (let r = 0; r < rostrumSteps; r++) {
      const rf = r / (rostrumSteps - 1);
      const rz = THREE.MathUtils.lerp(zCaraFront - L * 0.055, zCaraFront + L * 0.145, rf);
      const dorsalJoinY = THREE.MathUtils.lerp(
        orbitalSt.cy + orbitalSt.ryTop * 0.72,
        frontSt.cy + frontSt.ryTop * 0.62 + L * 0.014,
        Math.min(1, rf * 1.15)
      );
      const tipLift = Math.pow(rf, 1.8) * L * 0.014;
      const serration = rf > 0.15 && rf < 0.9 ? 1 + 0.16 * Math.sin(rf * Math.PI * 9) : 1;
      const bladeH = L * 0.032 * Math.pow(1 - rf, 0.78) * serration;
      rRoots.push(new THREE.Vector3(0, dorsalJoinY + tipLift - bladeH * 0.38, rz));
      rTips.push(new THREE.Vector3(0, dorsalJoinY + tipLift + bladeH * 0.62, rz + L * 0.008));
    }
    b.addSculptedFin(
      rRoots,
      rTips,
      new THREE.Vector3(1, 0, 0),
      L * 0.0024,
      { u0: 0.02, u1: 0.13, v0: 0.62, v1: 0.97 },
      false,
      () => ({ axial: 0.02, flex: 0, appendage: 0, mode: 2 }),
      1,
      undefined,
      7,
      0.035
    );
  }

  // 4) Prominent Glossy Stalked Compound Eyes (drawn BEFORE all translucent scales/antennae/limbs for clean intra-mesh depth order!)
  for (const side of [1, -1] as const) {
    const stalkBase = new THREE.Vector3(side * L * 0.018, frontSt.cy + L * 0.016, zCaraFront - L * 0.018);
    const eyeCenter = new THREE.Vector3(side * L * 0.052, frontSt.cy + L * 0.024, zCaraFront + L * 0.018);
    b.addArticulatedLimb(
      [stalkBase, eyeCenter],
      [L * 0.012, L * 0.014],
      4,
      UV_SHRIMP_ANTENNA,
      () => ({ axial: 0.04, flex: 0, appendage: 0, mode: 2 })
    );
    b.addEye(
      eyeCenter.x,
      eyeCenter.y,
      eyeCenter.z,
      L * 0.03,
      side,
      UV_SHRIMP_EYE,
      { axial: 0.04, flex: 0, appendage: 0, mode: 2 },
      0.16
    );
  }

  // 4b) Translucent Leaf Scaphocerites, 3rd Maxillipeds & Unbroken Sweeping Antennae!
  for (const side of [1, -1] as const) {
    // Broad translucent oval-lanceolate Antennal Scale (Scaphocerite) projecting forward beneath eye
    b.addSculptedFin(
      [
        new THREE.Vector3(side * L * 0.015, frontSt.cy - L * 0.008, zCaraFront - L * 0.012),
        new THREE.Vector3(side * L * 0.048, frontSt.cy - L * 0.012, zCaraFront - L * 0.018),
      ],
      [
        new THREE.Vector3(side * L * 0.02, frontSt.cy - L * 0.002, zCaraFront + L * 0.145),
        new THREE.Vector3(side * L * 0.062, frontSt.cy - L * 0.006, zCaraFront + L * 0.122),
      ],
      new THREE.Vector3(side * 0.22, 0.96, 0.12),
      L * 0.0016,
      UV_SHRIMP_ANTENNA,
      true,
      () => ({ axial: 0.03, flex: 0.06, appendage: 0, mode: 2 }),
      2,
      undefined,
      4,
      0.025
    );

    // Delicate setose 3rd Maxilliped (mouthpart feeler -> `appId = ±0.62` for active biofilm-picking dabs!)
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.018, frontSt.cy - L * 0.024, zCaraFront - L * 0.03),
        new THREE.Vector3(side * L * 0.028, frontSt.cy - L * 0.032, zCaraFront + L * 0.035),
        new THREE.Vector3(side * L * 0.034, frontSt.cy - L * 0.038, zCaraFront + L * 0.105),
      ],
      [L * 0.0052, L * 0.0042, L * 0.0024],
      3,
      UV_SHRIMP_LEG,
      (jf) => ({ axial: 0.06, flex: jf * L * 0.09, appendage: side * 0.62, mode: 3 })
    );

    // Dual-Branch Biramous Forward Antennules (upper-outward V-arc + lower-forward V-arc, 5 smooth points each!)
    const antUpperPts: THREE.Vector3[] = [];
    const antLowerPts: THREE.Vector3[] = [];
    const antUpperRad: number[] = [];
    const antLowerRad: number[] = [];
    for (let k = 0; k < 5; k++) {
      const tf = k / 4;
      antUpperPts.push(
        new THREE.Vector3(
          side * L * (0.018 + 0.18 * Math.pow(tf, 1.18) * antScale),
          frontSt.cy + L * (0.004 + 0.115 * Math.sin(tf * Math.PI * 0.72) * antScale),
          zCaraFront + L * (-0.008 + 0.36 * tf * antScale)
        )
      );
      antLowerPts.push(
        new THREE.Vector3(
          side * L * (0.016 + 0.125 * Math.pow(tf, 1.22) * antScale),
          frontSt.cy - L * (0.004 + 0.048 * Math.pow(tf, 1.35)),
          zCaraFront + L * (-0.006 + 0.31 * tf * antScale)
        )
      );
      antUpperRad.push(THREE.MathUtils.lerp(L * 0.0044, L * 0.0022, tf));
      antLowerRad.push(THREE.MathUtils.lerp(L * 0.0038, L * 0.002, tf));
    }
    b.addArticulatedLimb(
      antUpperPts,
      antUpperRad,
      3,
      UV_SHRIMP_ANTENNA,
      (jf) => ({ axial: 0.04, flex: jf * L * 0.15, appendage: side * 0.24, mode: 3 })
    );
    b.addArticulatedLimb(
      antLowerPts,
      antLowerRad,
      3,
      UV_SHRIMP_ANTENNA,
      (jf) => ({ axial: 0.04, flex: jf * L * 0.12, appendage: side * 0.28, mode: 3 })
    );

    // Continuous 6-Point Unbroken Graceful Backward-Sweeping Whip Antennae (~1.15x to 1.4x L)!
    // Arches high and airy above the dorsal carapace (just like `ref_dwarf_shrimp_anatomy`) so it never cuts across the cheek!
    const whipPts: THREE.Vector3[] = [];
    const whipRad: number[] = [];
    const pStart = new THREE.Vector3(side * L * 0.03, orbitalSt.cy + L * 0.004, zCaraFront - L * 0.006);
    const pCtrl = new THREE.Vector3(side * L * 0.21 * antScale, orbitalSt.cy + L * 0.25 * antScale, zCaraFront - L * 0.04);
    const pEnd = new THREE.Vector3(side * L * 0.18 * antScale, orbitalSt.cy + L * 0.125, -L * 0.58 * antScale);
    const tmpW = new THREE.Vector3();
    for (let k = 0; k < 6; k++) {
      const tf = k / 5;
      quadBezierVec3(pStart, pCtrl, pEnd, tf, tmpW);
      whipPts.push(tmpW.clone());
      whipRad.push(THREE.MathUtils.lerp(L * 0.0052, L * 0.0025, Math.pow(tf, 0.85)));
    }
    b.addArticulatedLimb(
      whipPts,
      whipRad,
      4,
      UV_SHRIMP_ANTENNA,
      (jf) => ({ axial: 0.1, flex: jf * L * 0.22, appendage: side * 0.35, mode: 3 })
    );
  }

  // 5) Anatomically Differentiated Pereiopods STRICTLY Beneath Cephalothorax (`z = +0.255*L .. +0.048*L`)!
  //    - Pairs 1 & 2 (`p = 0, 1`): Short, ultra-delicate forward-reaching feeding chelipeds with tiny split pincer tips!
  //    - Pairs 3, 4, 5 (`p = 2, 3, 4`): Slender glass-jointed walking legs fanning naturally forward/mid/back from thorax!
  for (let p = 0; p < 2; p++) {
    const coxaZ = L * (0.255 - p * 0.048);
    // Dedicated cheliped `appId` (`0.72` & `0.86`) separates feeding-claw biofilm picking from rear walking legs!
    const chelaAppId = p === 0 ? 0.72 : 0.86;
    for (const side of [1, -1] as const) {
      const coxa = new THREE.Vector3(side * L * 0.024, legClearance + L * 0.032, coxaZ);
      const merus = new THREE.Vector3(side * L * (0.052 + p * 0.006), legClearance * 0.72, coxaZ - L * 0.014);
      const propodus = new THREE.Vector3(side * L * (0.038 + p * 0.01), legClearance * 0.24, coxaZ + L * (0.084 - p * 0.016));
      const tipA = new THREE.Vector3(side * L * (0.03 + p * 0.01), L * (0.016 - p * 0.006), coxaZ + L * (0.112 - p * 0.018));
      const tipB = new THREE.Vector3(side * L * (0.038 + p * 0.01), L * (0.025 - p * 0.006), coxaZ + L * (0.108 - p * 0.018));

      b.addArticulatedLimb(
        [coxa, merus, propodus, tipA],
        [L * 0.0052, L * 0.0044, L * 0.0042, L * 0.002],
        3,
        UV_SHRIMP_LEG,
        (jf) => ({ axial: 0.14 + p * 0.04, flex: jf * L * 0.14, appendage: side * chelaAppId, mode: 3 }),
        0.84,
        true
      );
      b.addArticulatedLimb(
        [propodus, tipB],
        [L * 0.0034, L * 0.0018],
        3,
        UV_SHRIMP_LEG,
        (jf) => ({ axial: 0.14 + p * 0.04, flex: (0.75 + 0.25 * jf) * L * 0.14, appendage: side * chelaAppId, mode: 3 })
      );
    }
  }

  const walkConfigs = [
    { coxaZ: 0.156, kneeZ: 0.188, kneeX: 0.078, kneeY: 0.88, shinZ: 0.226, tipZ: 0.245, tipX: 0.088 }, // Pair 3: forward-stepping
    { coxaZ: 0.102, kneeZ: 0.098, kneeX: 0.088, kneeY: 0.92, shinZ: 0.103, tipZ: 0.106, tipX: 0.102 }, // Pair 4: mid-thorax stance
    { coxaZ: 0.048, kneeZ: 0.002, kneeX: 0.082, kneeY: 0.94, shinZ: -0.042, tipZ: -0.068, tipX: 0.092 }, // Pair 5: graceful backward reach
  ];
  for (let wIdx = 0; wIdx < 3; wIdx++) {
    const wc = walkConfigs[wIdx];
    const legIdx = wIdx + 3;
    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * L * 0.028, legClearance + L * 0.026, L * wc.coxaZ),
        new THREE.Vector3(side * L * wc.kneeX, legClearance * wc.kneeY, L * wc.kneeZ),
        new THREE.Vector3(side * L * (wc.tipX * 0.97), legClearance * 0.44, L * wc.shinZ),
        new THREE.Vector3(side * L * (wc.tipX * 0.98), 0.0015, L * wc.tipZ),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.0062, L * 0.0048, L * 0.0033, L * 0.0017],
        4,
        UV_SHRIMP_LEG,
        (jf) => ({
          axial: 0.22 + wIdx * 0.05,
          flex: jf * L * 0.15,
          appendage: side * legIdx,
          mode: 3,
        }),
        0.82,
        true
      );
    }
  }

  // 6) 5 Pairs of Clearly Visible, Feathery, Semi-Translucent Ventral Pleopods (腹足 / Swimmerets -> UV_SHRIMP_PLEOPOD)
  //    Anchored inside the upper sternite hinge and extending gracefully below the curved 2nd-5th pleura rims,
  //    driven by GPU front-to-back metachronal rowing wave (Mode 6: ~7.2 Hz rowing in flight, ~2.5 Hz oxygenation fanning perched)!
  for (let sw = 0; sw < 5; sw++) {
    const swS = 0.415 + sw * 0.09; // exact centers of abdominal somites 1..5 (`0.415 .. 0.775`)
    const stIdx = Math.min(numStations, Math.round(swS * numStations));
    const somSt = stations[stIdx];
    const paddleLen = L * (0.104 - sw * 0.007);

    for (const side of [1, -1] as const) {
      const rootX = side * somSt.rx * 0.36;
      const rootY = somSt.cy - somSt.ryBot * 0.68;
      const rootZ = somSt.z;

      // 3-ray oval-feathered biramous paddle leaflet posed at ~-14° rest angle so hinged GPU metachronal rotation
      // sweeps symmetrically forward (+41°) and backward (-69°) at constant oar length without stretching!
      const pRoots = [
        new THREE.Vector3(rootX, rootY, rootZ + L * 0.008),
        new THREE.Vector3(rootX * 1.05, rootY - L * 0.002, rootZ),
        new THREE.Vector3(rootX * 1.08, rootY - L * 0.004, rootZ - L * 0.008),
      ];
      const pMids = [
        new THREE.Vector3(rootX + side * L * 0.009, rootY - paddleLen * 0.49, rootZ - paddleLen * 0.05 + L * 0.011),
        new THREE.Vector3(rootX + side * L * 0.012, rootY - paddleLen * 0.53, rootZ - paddleLen * 0.12),
        new THREE.Vector3(rootX + side * L * 0.014, rootY - paddleLen * 0.50, rootZ - paddleLen * 0.20 - L * 0.009),
      ];
      const pTips = [
        new THREE.Vector3(rootX + side * L * 0.014, Math.max(0.013, rootY - paddleLen * 0.91), rootZ - paddleLen * 0.12),
        new THREE.Vector3(rootX + side * L * 0.018, Math.max(0.012, rootY - paddleLen * 0.97), rootZ - paddleLen * 0.25),
        new THREE.Vector3(rootX + side * L * 0.02, Math.max(0.013, rootY - paddleLen * 0.90), rootZ - paddleLen * 0.39),
      ];

      b.addSculptedFin(
        pRoots,
        pTips,
        new THREE.Vector3(side * 0.94, 0.16, 0.3),
        L * 0.0016,
        UV_SHRIMP_PLEOPOD,
        false,
        (_rf, sf) => ({
          axial: sw, // somite index 0..4 for front-to-back metachronal phase wave!
          flex: sf, // 0 at abdominal hinge -> 1 at feathery swimmeret tip!
          appendage: side,
          mode: 6,
        }),
        2,
        pMids,
        5,
        0.06
      );
    }
  }

  // 7) Broad, Translucent, Downward-Angled & Vertically-Fanned 5-Blade Tail Fan (Telson + 4 Overlapping Teardrop Uropods)!
  //    Fanned both laterally AND vertically (telson upper ridge at -15°, outer exopod mid-fan at -24°, inner endopod lower fan at -33°)
  //    with a 32° cupped dihedral roll so the lush translucent tail fan reads clearly in BOTH pure side profile AND top 3/4 views!
  const tailSt = stations[stations.length - 1];
  const fanLen = L * 0.225;

  // Central pointed tapered Telson upper spine blade (`blade = 0`)
  {
    const tRoots = [
      new THREE.Vector3(-L * 0.012, tailSt.cy + L * 0.009, tailSt.z + L * 0.006),
      new THREE.Vector3(0, tailSt.cy + L * 0.013, tailSt.z + L * 0.008),
      new THREE.Vector3(L * 0.012, tailSt.cy + L * 0.009, tailSt.z + L * 0.006),
    ];
    const tTips = [
      new THREE.Vector3(-L * 0.005, Math.max(0.02, tailSt.cy - fanLen * 0.25), tailSt.z - fanLen * 0.94),
      new THREE.Vector3(0, Math.max(0.02, tailSt.cy - fanLen * 0.24), tailSt.z - fanLen * 0.99),
      new THREE.Vector3(L * 0.005, Math.max(0.02, tailSt.cy - fanLen * 0.25), tailSt.z - fanLen * 0.94),
    ];
    b.addSculptedFin(
      tRoots,
      tTips,
      new THREE.Vector3(0, 0.94, 0.34),
      L * 0.0022,
      UV_SHRIMP_TAILFAN,
      true,
      (_rf, sf) => ({ axial: 0.94 + sf * 0.06, flex: 0.96 + sf * 0.3, appendage: 0, mode: 2 }),
      2,
      undefined,
      5,
      0.02
    );
  }

  // 4 Broad Overlapping Oval-Teardrop Uropod Blades (inner lower endopods + wider outer exopods) with 3D vertical & lateral spread!
  for (const side of [1, -1] as const) {
    for (const tier of [1, 2] as const) {
      // tier 1 = inner lower endopod, tier 2 = broad outer upper-mid exopod
      const isOuter = tier === 2;
      const bLen = fanLen * (isOuter ? 1.0 : 0.95);
      const uRoots: THREE.Vector3[] = [];
      const uMids: THREE.Vector3[] = [];
      const uTips: THREE.Vector3[] = [];
      const rays = 4;
      for (let r = 0; r < rays; r++) {
        const rf = r / (rays - 1); // 0 = medial edge -> 1 = lateral outer margin
        const teardrop = Math.sin((0.12 + rf * 0.78) * Math.PI);
        const rootX = side * L * ((isOuter ? 0.011 : 0.005) + rf * 0.012);
        const rootY = tailSt.cy + L * (isOuter ? 0.006 : -0.003) - (1 - rf) * L * 0.005;
        const rootZ = tailSt.z + L * 0.004 - rf * L * 0.006;

        const baseSpread = isOuter ? 0.038 + rf * 0.074 : 0.012 + rf * 0.05;
        const tipX = side * L * baseSpread;
        // Vertical fan spread in side profile: outer margin sweeps higher (`-0.24*bLen`), inner/lower margin sweeps deeper (`-0.54*bLen`)!
        const dropFactor = isOuter ? THREE.MathUtils.lerp(0.42, 0.24, rf) : THREE.MathUtils.lerp(0.56, 0.38, rf);
        const tipY = Math.max(0.008, tailSt.cy - bLen * dropFactor);
        const tipZ = tailSt.z - bLen * (0.82 + 0.18 * teardrop);

        const rPt = new THREE.Vector3(rootX, rootY, rootZ);
        const tPt = new THREE.Vector3(tipX, tipY, tipZ);
        const mPt = new THREE.Vector3(
          THREE.MathUtils.lerp(rootX, tipX, 0.58) + side * L * 0.008 * teardrop,
          THREE.MathUtils.lerp(rootY, tipY, 0.46) + L * 0.005,
          THREE.MathUtils.lerp(rootZ, tipZ, 0.48)
        );
        uRoots.push(rPt);
        uMids.push(mPt);
        uTips.push(tPt);
      }

      b.addSculptedFin(
        uRoots,
        uTips,
        new THREE.Vector3(side * 0.58, 0.76, 0.28),
        L * 0.0018,
        UV_SHRIMP_TAILFAN,
        true,
        (_rf, sf) => ({
          axial: 0.93 + sf * 0.07,
          flex: 0.95 + sf * 0.34,
          appendage: side,
          mode: 2,
        }),
        2,
        uMids,
        7,
        0.03
      );
    }
  }

  return b.build();
}

/* ============================================================================
 * 3. FRESHWATER CRAB (Geosesarma vs Spider Micro Crab) & CPO CRAYFISH SCULPTORS
 * ========================================================================== */

function buildCrabGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const isMicroSpider = def.modelParams.bodyProfile === 'micro_spider_crab';

  const caraW = isMicroSpider ? L * 0.23 : L * 0.31;
  const caraLen = isMicroSpider ? L * 0.42 : L * 0.54;
  const bodyLift = isMicroSpider ? L * 0.14 : L * 0.145;

  const stations: LoftStation[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(caraLen * 0.5, -caraLen * 0.5, s);
    let shapeW: number;
    if (isMicroSpider) {
      // Limnopilos naiyanetri: flat circular/oval spider-crab disc carapace!
      shapeW = Math.sqrt(Math.max(0.04, 1 - Math.pow((s - 0.5) * 1.96, 2)));
    } else {
      // Geosesarma Vampire / Chili Crab: squarish quadrate box carapace with wide straight front orbital margin!
      const quadrate = 1 - Math.pow(Math.abs(s - 0.46) * 1.88, 3.4);
      shapeW = Math.max(0.24, Math.pow(Math.max(0.05, quadrate), 0.38));
    }
    const dome = Math.sin(Math.pow(s, 0.7) * Math.PI);
    stations.push({
      z,
      cy: bodyLift,
      rx: caraW * shapeW,
      ryTop: L * (isMicroSpider ? 0.068 : 0.128) * Math.max(0.22, dome),
      ryBot: L * (isMicroSpider ? 0.045 : 0.072) * Math.max(0.22, dome),
      axial: s,
      carapaceRim: isMicroSpider ? 0.35 : Math.sin(s * Math.PI),
    });
  }

  const scultaCrab = scultaArchetypeCache.get('crab_chili');
  if (scultaCrab) {
    const sx = caraW / Math.max(0.1, Math.max(Math.abs(scultaCrab.minX), Math.abs(scultaCrab.maxX)));
    const sz = caraLen / Math.max(0.1, scultaCrab.maxZ - scultaCrab.minZ);
    const sy = L * (isMicroSpider ? 0.68 : 1.0);
    const yMid = (scultaCrab.minY + scultaCrab.maxY) * 0.5;
    const zMid = (scultaCrab.minZ + scultaCrab.maxZ) * 0.5;
    const spanZ = Math.max(1e-5, scultaCrab.maxZ - scultaCrab.minZ);
    const maxHalfW = caraW * 1.08;
    b.addScultaMesh(scultaCrab, (vx, vy, vz, _nx, _ny, _nz, ao) => {
      const px = vx * sx;
      const py = bodyLift + (vy - yMid) * sy;
      const pz = (vz - zMid) * sz;
      const axial = THREE.MathUtils.clamp((scultaCrab.maxZ - vz) / spanZ, 0, 1);
      const u = UV_CRAB_CARAPACE.u0 + axial * (UV_CRAB_CARAPACE.u1 - UV_CRAB_CARAPACE.u0);
      const normX = THREE.MathUtils.clamp(px / maxHalfW, -1, 1);
      const v = UV_CRAB_CARAPACE.v0 + (0.5 + 0.5 * normX) * (UV_CRAB_CARAPACE.v1 - UV_CRAB_CARAPACE.v0);
      return {
        x: px,
        y: py,
        z: pz,
        u,
        v,
        meta: { axial, flex: 0, appendage: 0, mode: 3 },
        shade: ao,
      };
    });
  } else {
    // Top-down planar dorsal UV mapping fixes the 90° side-flank UV bug!
    b.addLoftedBody(
      stations,
      14,
      UV_CRAB_CARAPACE,
      (axial) => ({ axial, flex: 0, appendage: 0, mode: 3 }),
      caraW * 1.08
    );
  }

  // Stalked Orbital Compound Eyes (wide-set glowing neon-yellow corners on Geosesarma!)
  for (const side of [1, -1] as const) {
    const ex = side * caraW * (isMicroSpider ? 0.38 : 0.74);
    const ez = caraLen * 0.46;
    const eyeH = isMicroSpider ? L * 0.045 : L * 0.098;
    const eyeR = isMicroSpider ? L * 0.015 : L * 0.027;
    b.addArticulatedLimb(
      [
        new THREE.Vector3(ex * 0.92, bodyLift + L * 0.02, ez),
        new THREE.Vector3(ex, bodyLift + eyeH * 0.65, ez + L * 0.012),
        new THREE.Vector3(ex * 1.04, bodyLift + eyeH, ez + L * 0.022),
      ],
      [eyeR * 0.65, eyeR * 0.58, eyeR],
      5,
      UV_CRAB_EYE,
      () => ({ axial: 0.05, flex: 0, appendage: 0, mode: 3 })
    );
  }

  // 8 Walking Legs (ultra-thin wide-spanning spider legs on Thai Micro Crab vs sturdy climbing legs on Geosesarma)
  const legReach = isMicroSpider ? L * 0.44 : L * 0.33;
  const legRadScale = isMicroSpider ? 0.44 : 0.92;
  for (let leg = 0; leg < 4; leg++) {
    const legIdx = leg + 1;
    const zAttach = caraLen * (0.25 - leg * 0.18);
    const zSpread = caraLen * (0.42 - leg * 0.32);
    const spanScale = leg === 1 || leg === 2 ? 1.08 : 0.9;

    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * caraW * 0.86, bodyLift - L * 0.008, zAttach),
        new THREE.Vector3(
          side * (caraW + legReach * 0.36 * spanScale),
          bodyLift + L * (isMicroSpider ? 0.085 : 0.058),
          THREE.MathUtils.lerp(zAttach, zSpread, 0.32)
        ),
        new THREE.Vector3(
          side * (caraW + legReach * 0.68 * spanScale),
          bodyLift + L * (isMicroSpider ? 0.11 : 0.092),
          THREE.MathUtils.lerp(zAttach, zSpread, 0.58)
        ),
        new THREE.Vector3(side * (caraW + legReach * 0.94 * spanScale), bodyLift * 0.44, zSpread),
        new THREE.Vector3(side * (caraW + legReach * 1.02 * spanScale), 0.0, zSpread * 1.05),
      ];
      b.addArticulatedLimb(
        joints,
        [
          L * 0.024 * legRadScale,
          L * 0.029 * legRadScale,
          L * 0.025 * legRadScale,
          L * 0.017 * legRadScale,
          L * 0.0065 * legRadScale,
        ],
        4,
        UV_CRAB_LEG,
        (jf) => ({
          axial: 0.3 + leg * 0.15,
          flex: jf * L * 0.24,
          appendage: side * legIdx,
          mode: 3,
        }),
        0.72,
        true
      );
    }
  }

  // 2 Chelipeds / Claws (tiny dainty filter-feeding pincers on Thai Micro Crab vs smooth swollen chili/violet claws on Geosesarma!)
  for (const side of [1, -1] as const) {
    if (isMicroSpider) {
      const sh = new THREE.Vector3(side * caraW * 0.65, bodyLift - L * 0.01, caraLen * 0.38);
      const el = new THREE.Vector3(side * (caraW + L * 0.1), bodyLift + L * 0.005, caraLen * 0.62);
      const palm = new THREE.Vector3(side * caraW * 0.78, bodyLift - L * 0.008, caraLen * 0.88);
      const tip1 = new THREE.Vector3(side * caraW * 0.52, bodyLift - L * 0.018, caraLen * 1.05);
      const tip2 = new THREE.Vector3(side * caraW * 0.54, bodyLift + L * 0.008, caraLen * 1.04);
      b.addArticulatedLimb(
        [sh, el, palm, tip1],
        [L * 0.011, L * 0.012, L * 0.015, L * 0.0045],
        4,
        UV_CRAB_CLAW,
        (jf) => ({ axial: 0.08, flex: jf * L * 0.06, appendage: side * 0.25, mode: 3 })
      );
      b.addArticulatedLimb(
        [palm, tip2],
        [L * 0.01, L * 0.004],
        4,
        UV_CRAB_CLAW,
        (jf) => ({ axial: 0.08, flex: jf * L * 0.07, appendage: side * 0.25, mode: 3 })
      );
    } else {
      const shoulder = new THREE.Vector3(side * caraW * 0.68, bodyLift - L * 0.015, caraLen * 0.38);
      const elbow = new THREE.Vector3(side * (caraW + L * 0.13), bodyLift + L * 0.012, caraLen * 0.56);
      const wrist = new THREE.Vector3(side * caraW * 0.94, bodyLift + L * 0.005, caraLen * 0.68);
      const palm = new THREE.Vector3(side * caraW * 0.74, bodyLift - L * 0.005, caraLen * 0.79);
      const lowerMid = new THREE.Vector3(side * caraW * 0.52, bodyLift - L * 0.032, caraLen * 0.87);
      const lowerTip = new THREE.Vector3(side * caraW * 0.32, bodyLift - L * 0.02, caraLen * 0.92);
      const upperBase = new THREE.Vector3(side * caraW * 0.72, bodyLift + L * 0.03, caraLen * 0.8);
      const upperMid = new THREE.Vector3(side * caraW * 0.51, bodyLift + L * 0.05, caraLen * 0.87);
      const upperTip = new THREE.Vector3(side * caraW * 0.33, bodyLift + L * 0.015, caraLen * 0.915);

      b.addArticulatedLimb(
        [shoulder, elbow, wrist, palm, lowerMid, lowerTip],
        [L * 0.028, L * 0.038, L * 0.044, L * 0.062, L * 0.033, L * 0.012],
        6,
        UV_CRAB_CLAW,
        (jf) => ({ axial: 0.08, flex: jf * L * 0.06, appendage: side * 0.25, mode: 3 }),
        0.84,
        true
      );
      b.addArticulatedLimb(
        [upperBase, upperMid, upperTip],
        [L * 0.038, L * 0.026, L * 0.011],
        5,
        UV_CRAB_CLAW,
        (jf) => ({ axial: 0.08, flex: jf * L * 0.08, appendage: side * 0.25, mode: 3 }),
        0.82
      );
    }
  }

  return b.build();
}

function buildDwarfCrayfishGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const lift = L * 0.11;

  const stations: LoftStation[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(L * 0.43, -L * 0.42, s);
    let somite = 1.0;
    let pleuronSkirt = 0;
    let shade = 1.0;
    if (s > 0.52) {
      const sp = ((s - 0.52) / 0.48) * 6.0;
      const dome = Math.sin((sp - Math.floor(sp)) * Math.PI);
      somite = 0.92 + 0.11 * dome;
      pleuronSkirt = dome * 0.45;
      shade = 0.88 + 0.14 * dome;
    } else if (Math.abs(s - 0.34) < 0.03) {
      somite = 0.94;
      shade = 0.9;
    }

    const rad =
      s < 0.14
        ? L * (0.016 + (s / 0.14) * 0.086)
        : s < 0.52
          ? L * 0.106 * somite
          : L * 0.098 * (1 - ((s - 0.52) / 0.48) * 0.48) * somite;
    stations.push({
      z,
      cy: lift + L * 0.058 - (s > 0.55 ? (s - 0.55) * L * 0.08 : 0),
      rx: rad * (s < 0.14 ? 0.62 : 1.04),
      ryTop: rad * 0.95,
      ryBot: rad * 0.8,
      axial: s,
      pleuronSkirt,
      shade,
    });
  }

  const scultaCray = scultaArchetypeCache.get('crayfish_body');
  if (scultaCray) {
    const spanZ = Math.max(1e-5, scultaCray.maxZ - scultaCray.minZ);
    b.addScultaMesh(scultaCray, (vx, vy, vz, _nx, _ny, _nz, ao) => {
      const s = THREE.MathUtils.clamp((scultaCray.maxZ - vz) / spanZ, 0, 1);
      const sl = sampleScultaSlice(scultaCray, s);
      const ny =
        vy >= sl.midY
          ? THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfTop), 0, 1)
          : THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfBot), -1, 0);
      const u = UV_CRAB_CARAPACE.u0 + s * (UV_CRAB_CARAPACE.u1 - UV_CRAB_CARAPACE.u0);
      const v = UV_CRAB_CARAPACE.v0 + (0.5 + 0.5 * ny) * (UV_CRAB_CARAPACE.v1 - UV_CRAB_CARAPACE.v0);
      return {
        x: vx * L,
        y: vy * L,
        z: vz * L,
        u,
        v,
        meta: {
          axial: s,
          flex: s > 0.5 ? Math.pow((s - 0.5) / 0.5, 1.3) * 0.7 : 0,
          appendage: 0,
          mode: 2,
        },
        shade: ao,
      };
    });
  } else {
    b.addLoftedBody(stations, 10, UV_CRAB_CARAPACE, (axial) => ({
      axial,
      flex: axial > 0.5 ? Math.pow((axial - 0.5) / 0.5, 1.3) * 0.7 : 0,
      appendage: 0,
      mode: 2,
    }));
  }

  // Broad 5-blade Symmetric Sculpted Lobster Tail Fan (zero root twist, closed positive-volume blades!)
  const tail = stations[stations.length - 1];
  for (let blade = -2; blade <= 2; blade++) {
    const roots = [
      new THREE.Vector3((blade - 0.24) * L * 0.018, tail.cy, tail.z),
      new THREE.Vector3((blade + 0.24) * L * 0.018, tail.cy, tail.z - L * 0.006),
    ];
    const tips = [
      new THREE.Vector3((blade - 0.34) * L * 0.052, tail.cy - L * 0.02, tail.z - L * 0.14),
      new THREE.Vector3((blade + 0.34) * L * 0.052, tail.cy - L * 0.022, tail.z - L * 0.136),
    ];
    b.addSculptedFin(
      roots,
      tips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0036,
      UV_CRAB_CARAPACE,
      true,
      () => ({ axial: 0.96, flex: 1.0, appendage: 0, mode: 2 }),
      2,
      undefined,
      6,
      0.02
    );
  }

  // Sleek Narrow Forward-Pointing Bright Tangerine CPO Chelipeds + Long Orange Antennae!
  for (const side of [1, -1] as const) {
    const sh = new THREE.Vector3(side * L * 0.085, lift + L * 0.036, L * 0.24);
    const el = new THREE.Vector3(side * L * 0.195, lift + L * 0.045, L * 0.39);
    const wr = new THREE.Vector3(side * L * 0.185, lift + L * 0.042, L * 0.5);
    const palm = new THREE.Vector3(side * L * 0.165, lift + L * 0.038, L * 0.59);
    const lowMid = new THREE.Vector3(side * L * 0.14, lift + L * 0.026, L * 0.67);
    const tip1 = new THREE.Vector3(side * L * 0.125, lift + L * 0.03, L * 0.74);
    const upMid = new THREE.Vector3(side * L * 0.182, lift + L * 0.054, L * 0.67);
    const tip2 = new THREE.Vector3(side * L * 0.155, lift + L * 0.042, L * 0.735);

    b.addArticulatedLimb(
      [sh, el, wr, palm, lowMid, tip1],
      [L * 0.022, L * 0.029, L * 0.031, L * 0.041, L * 0.021, L * 0.009],
      6,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.1, flex: jf * L * 0.08, appendage: side * 0.25, mode: 3 }),
      0.8,
      true
    );
    b.addArticulatedLimb(
      [palm, upMid, tip2],
      [L * 0.027, L * 0.017, L * 0.008],
      5,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.1, flex: jf * L * 0.09, appendage: side * 0.25, mode: 3 }),
      0.78
    );

    b.addEye(side * L * 0.058, lift + L * 0.09, L * 0.34, L * 0.024, side, UV_CRAB_EYE, {
      axial: 0.08,
      flex: 0,
      appendage: 0,
      mode: 3,
    });

    // Long graceful tangerine whip antennae + short forward antennules
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.036, lift + L * 0.058, L * 0.39),
        new THREE.Vector3(side * L * 0.11, lift + L * 0.1, L * 0.56),
        new THREE.Vector3(side * L * 0.22, lift + L * 0.13, L * 0.5),
        new THREE.Vector3(side * L * 0.29, lift + L * 0.135, L * 0.24),
        new THREE.Vector3(side * L * 0.27, lift + L * 0.11, -L * 0.05),
      ],
      [L * 0.0068, L * 0.0048, L * 0.0032, L * 0.002, L * 0.0012],
      4,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.05, flex: jf * L * 0.12, appendage: side * 0.3, mode: 3 })
    );
  }

  // 8 4-Jointed Walking Legs touching y = 0
  for (let leg = 0; leg < 4; leg++) {
    const z0 = L * (0.14 - leg * 0.085);
    for (const side of [1, -1] as const) {
      b.addArticulatedLimb(
        [
          new THREE.Vector3(side * L * 0.085, lift + L * 0.02, z0),
          new THREE.Vector3(side * L * 0.162, lift + L * 0.05, z0 - L * 0.01),
          new THREE.Vector3(side * L * 0.212, lift * 0.55, z0 - L * 0.022),
          new THREE.Vector3(side * L * 0.228, 0.0, z0 - L * 0.03),
        ],
        [L * 0.017, L * 0.016, L * 0.012, L * 0.0055],
        4,
        UV_CRAB_LEG,
        (jf) => ({ axial: 0.25 + leg * 0.08, flex: jf * L * 0.2, appendage: side * (leg + 1), mode: 3 }),
        0.78,
        true
      );
    }
  }

  return b.build();
}

/* ============================================================================
 * 4. TWIST-FREE BISHOP-FRAME SNAIL SCULPTOR (All 7 Ornamental Snail Species!)
 *    - Parallel-transport Bishop frames eliminate spiral bow-tie twists
 *    - Capped apex + recessed dark operculum/aperture throat
 *    - Compact tucked Nerite foot vs smooth oval Limpet shield (Abalone Snail)
 *    - Wrinkled bright-orange elephant-trunk proboscis + rabbit-ear tentacles (Rabbit Snail)
 * ========================================================================== */

function buildSnailGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const variant: SnailShellVariant = def.modelParams.shellVariant ?? 'dome';
  const isNerite = variant === 'dome' || variant === 'horned' || variant === 'limpet';

  // 1) Species-Authentic Gliding Gastropod Foot flush at y = 0
  const footLen =
    variant === 'tower'
      ? L * 0.42
      : isNerite
        ? L * 0.66
        : L * 0.9;
  const footZFront =
    variant === 'tower'
      ? L * 0.34
      : isNerite
        ? L * 0.31
        : L * 0.46;
  const footZBack = footZFront - footLen;
  const footW =
    variant === 'planorbid'
      ? L * 0.18
      : variant === 'limpet'
        ? L * 0.31
        : isNerite
          ? L * 0.24
          : variant === 'tower'
            ? L * 0.17
            : L * 0.28;
  const footH = L * (isNerite ? 0.095 : 0.115);

  const footStations: LoftStation[] = [];
  const footSteps = 10;
  for (let i = 0; i <= footSteps; i++) {
    const s = i / footSteps;
    const z = THREE.MathUtils.lerp(footZFront, footZBack, s);
    const contour = Math.sin(Math.pow(s, 0.62) * Math.PI);
    const headSwell = s < 0.22 ? 1 + 0.12 * Math.sin((s / 0.22) * Math.PI) : 1;
    const skirtRipple = 1 + 0.03 * Math.sin(s * Math.PI * 7);
    footStations.push({
      z,
      cy: footH * 0.32 * Math.max(0.24, contour),
      rx: footW * Math.max(0.2, contour) * skirtRipple,
      ryTop: footH * 0.76 * Math.max(0.2, contour) * headSwell,
      ryBot: footH * 0.32 * Math.max(0.24, contour),
      axial: s,
      ventralPinch: -0.24,
    });
  }

  b.addLoftedBody(footStations, 10, UV_SNAIL_FOOT, (axial, cosT) => ({
    axial,
    flex: cosT < 0.2 ? 0.45 : 0.15,
    appendage: 0,
    mode: 4,
  }));

  // 2) Cephalic Anatomy: Wrinkled Elephant-Trunk Snout + Floppy Rabbit-Ear Tentacles on Tylomelania,
  //    Long Sweeping Tentacles + Siphon on Golden Mystery Snail, Dainty Short Tentacles on Nerites!
  if (variant === 'tower') {
    // Orange Rabbit Snail: bright-orange wrinkled cylindrical elephant-trunk proboscis snout + basal black eye dots!
    b.addArticulatedLimb(
      [
        new THREE.Vector3(0, footH * 0.72, footZFront - L * 0.06),
        new THREE.Vector3(0, footH * 0.78, footZFront + L * 0.04),
        new THREE.Vector3(0, footH * 0.64, footZFront + L * 0.12),
        new THREE.Vector3(0, footH * 0.38, footZFront + L * 0.185),
      ],
      [L * 0.064, L * 0.056, L * 0.048, L * 0.04],
      6,
      UV_SNAIL_FOOT,
      (jf) => ({ axial: 0.04, flex: jf * 0.35, appendage: 0, mode: 4 }),
      0.88,
      true,
      0.98
    );

    // Two floppy drooping "rabbit-ear" tentacles + tiny black basal eye beads!
    for (const side of [1, -1] as const) {
      b.addArticulatedLimb(
        [
          new THREE.Vector3(side * L * 0.048, footH * 0.85, footZFront - L * 0.02),
          new THREE.Vector3(side * L * 0.105, footH * 1.12, footZFront + L * 0.045),
          new THREE.Vector3(side * L * 0.165, footH * 1.05, footZFront + L * 0.095),
          new THREE.Vector3(side * L * 0.21, footH * 0.78, footZFront + L * 0.13),
        ],
        [L * 0.019, L * 0.015, L * 0.011, L * 0.0055],
        4,
        UV_SNAIL_FOOT,
        (jf) => ({ axial: 0.05, flex: jf * 0.82, appendage: side, mode: 4 })
      );
      b.addEye(side * L * 0.056, footH * 0.9, footZFront - L * 0.01, L * 0.014, side, UV_SNAIL_THROAT, {
        axial: 0.05,
        flex: 0,
        appendage: 0,
        mode: 4,
      });
    }
  } else {
    const tentLen = variant === 'globose' ? L * 0.38 : isNerite ? L * 0.15 : L * 0.24;
    for (const side of [1, -1] as const) {
      b.addArticulatedLimb(
        [
          new THREE.Vector3(side * footW * 0.32, footH * 0.56, footZFront - L * 0.04),
          new THREE.Vector3(side * (footW * 0.48 + tentLen * 0.2), footH * 0.82 + tentLen * 0.14, footZFront + tentLen * 0.24),
          new THREE.Vector3(side * (footW * 0.64 + tentLen * 0.44), footH * 0.96 + tentLen * 0.24, footZFront + tentLen * 0.52),
          new THREE.Vector3(side * (footW * 0.76 + tentLen * 0.68), footH * 0.98 + tentLen * 0.26, footZFront + tentLen * 0.78),
        ],
        [L * 0.015, L * 0.011, L * 0.007, L * 0.0035],
        4,
        UV_SNAIL_FOOT,
        (jf) => ({ axial: 0.05, flex: jf * 0.85, appendage: side, mode: 4 })
      );
    }
    // Golden Mystery Snail subtle left respiratory siphon tube
    if (variant === 'globose') {
      b.addArticulatedLimb(
        [
          new THREE.Vector3(footW * 0.42, footH * 0.75, footZFront - L * 0.12),
          new THREE.Vector3(footW * 0.66, footH * 1.15, footZFront - L * 0.05),
          new THREE.Vector3(footW * 0.78, footH * 1.48, footZFront + L * 0.01),
        ],
        [L * 0.022, L * 0.017, L * 0.013],
        4,
        UV_SNAIL_FOOT,
        (jf) => ({ axial: 0.1, flex: jf * 0.35, appendage: 1, mode: 4 })
      );
    }
  }

  // 3) Malacological Shell Sculptor
  const shellMeta: AnimMeta = { axial: 0.5, flex: 0, appendage: 0, mode: 4 };

  if (variant === 'limpet') {
    // Abalone Nerite (Septaria porcellana): True Smooth Broad Low Oval Limpet Shield Dome
    // with posterior-offset beak apex & recessed dark underside — completely covering foot!
    const rings = 9;
    const segs = 22;
    const apex = new THREE.Vector3(0, L * 0.22, -L * 0.28);
    const rimHalfW = L * 0.37;
    const rimHalfL = L * 0.45;
    const rimCenterZ = -L * 0.02;
    const domeBase = Math.round(0);
    const ringIndices: number[][] = [];

    for (let r = 0; r <= rings; r++) {
      const rf = r / rings; // 0 = posterior apex, 1 = oval basal rim
      const archH = Math.cos(rf * Math.PI * 0.5);
      const radCurve = Math.pow(rf, 0.85);
      const rib = 1 + 0.012 * Math.sin(rf * Math.PI * 16);
      const row: number[] = [];

      for (let s = 0; s <= segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const rimX = Math.sin(ang) * rimHalfW * rib;
        const rimZ = rimCenterZ + Math.cos(ang) * rimHalfL * rib;
        const px = THREE.MathUtils.lerp(apex.x, rimX, radCurve);
        const pz = THREE.MathUtils.lerp(apex.z, rimZ, radCurve);
        const py = Math.max(0.008, 0.008 + (apex.y - 0.008) * Math.pow(archH, 0.78));
        const u = UV_SNAIL_SHELL.u0 + rf * 1.35;
        const v = UV_SNAIL_SHELL.v0 + (s / segs) * (UV_SNAIL_SHELL.v1 - UV_SNAIL_SHELL.v0);
        const shade = 0.9 + 0.12 * archH;
        row.push(b.addRawVertex(px, py, pz, u, v, shellMeta, shade));
      }
      ringIndices.push(row);
    }

    const upNorm = new THREE.Vector3(0, 1, 0);
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = ringIndices[r][s];
        const c = ringIndices[r + 1][s];
        const d = ringIndices[r + 1][s + 1];
        const bIdx = ringIndices[r][s + 1];
        if (r === 0 && domeBase === 0) {
          b.addRawTri(a, c, d, upNorm);
        } else {
          b.addRawTri(a, bIdx, d, upNorm);
          b.addRawTri(a, d, c, upNorm);
        }
      }
    }

    // Dark recessed underside concavity cap so viewing from underneath looks solid
    const underCenter = b.addRawVertex(
      0,
      0.022,
      rimCenterZ,
      (UV_SNAIL_THROAT.u0 + UV_SNAIL_THROAT.u1) * 0.5,
      (UV_SNAIL_THROAT.v0 + UV_SNAIL_THROAT.v1) * 0.5,
      shellMeta,
      0.42
    );
    const downNorm = new THREE.Vector3(0, -1, 0);
    const outerRow = ringIndices[rings];
    for (let s = 0; s < segs; s++) {
      b.addRawTri(underCenter, outerRow[s], outerRow[s + 1], downNorm);
    }

    return b.build();
  }

  const centers: THREE.Vector3[] = [];
  const radiiU: number[] = [];
  const radiiV: number[] = [];
  const hornAnchors: { pos: THREE.Vector3; dir: THREE.Vector3; size: number }[] = [];

  if (variant === 'planorbid') {
    // Upright flat biconcave Ramshorn wheel planispiral (zero twists via Bishop frame!)
    const turns = 2.85;
    const steps = 42;
    const maxR = L * 0.42;
    const centerY = footH * 0.62 + maxR * 0.94;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.08 + 0.92 * Math.pow(t, 1.42);
      const rOrbit = maxR * 0.68 * grow;
      const tubeR = maxR * 0.32 * grow;
      centers.push(new THREE.Vector3(0, centerY + Math.sin(theta) * rOrbit, -L * 0.03 + Math.cos(theta) * rOrbit));
      radiiU.push(tubeR * 0.78);
      radiiV.push(tubeR * 1.02);
    }
  } else if (variant === 'tower') {
    // Orange Rabbit Snail: 6.5-whorl straight high-conical corded turret spire with blunt weathered apex!
    const turns = 6.4;
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.11 + 0.89 * Math.pow(t, 1.04); // slightly blunt weathered apex
      const whorlR = L * 0.145 * grow;
      const axialZ = THREE.MathUtils.lerp(-L * 0.52, L * 0.18, t);
      const baseAxisY = THREE.MathUtils.lerp(L * 0.16, L * 0.145, t);
      centers.push(
        new THREE.Vector3(
          Math.cos(theta) * whorlR * 0.54,
          baseAxisY + Math.sin(theta) * whorlR * 0.54,
          axialZ
        )
      );
      radiiU.push(whorlR * 0.78);
      radiiV.push(whorlR * 0.82);
    }
  } else {
    // Cohesive 3D Dextral Helicospiral for Globose (Golden Mystery Snail) & Semi-Globose Dome/Horned Nerites!
    // Spirals coaxially around a tilted columellar axis and terminates in the ventral quadrant (`thetaEnd = 2πk + 1.34π`)
    // so the rounded final body whorl arches high over the back and tucks its aperture STRAIGHT DOWNWARD flush against
    // the fleshy foot (ZERO gaping upward bowl & ZERO pinched two-bun distortion!).
    const isGlobose = variant === 'globose';
    const fullLoops = isGlobose ? 3 : 2;
    const thetaEnd = (fullLoops * 2 + 0.96) * Math.PI; // Tangent points 98.5% straight DOWN (-Y) flush into the dorsal foot!
    const steps = isGlobose ? 44 : 38;

    const apexCenter = isGlobose
      ? new THREE.Vector3(L * 0.085, footH * 0.75 + L * 0.24, -L * 0.31)
      : new THREE.Vector3(L * 0.08, footH * 0.72 + L * 0.145, -L * 0.21);
    const baseCenter = isGlobose
      ? new THREE.Vector3(L * 0.025, footH * 0.75 + L * 0.135, L * 0.02)
      : new THREE.Vector3(L * 0.025, footH * 0.72 + L * 0.115, -L * 0.01);

    const colAxis = new THREE.Vector3().subVectors(baseCenter, apexCenter).normalize();
    // Orthonormal basis `(e1, e2)` perpendicular to columellar axis (`e1` ~ right +X, `e2` ~ dorsal +Y)
    const upRef = new THREE.Vector3(0, 1, 0);
    const e1 = new THREE.Vector3().crossVectors(upRef, colAxis).normalize();
    const e2 = new THREE.Vector3().crossVectors(colAxis, e1).normalize();
    const shellCore = new THREE.Vector3().lerpVectors(apexCenter, baseCenter, 0.76);

    const hornSteps = new Set<number>();
    if (variant === 'horned') {
      for (let k = 0; k < 7; k++) {
        hornSteps.add(Math.round(steps * (0.75 + (k / 6) * 0.21)));
      }
    }

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * thetaEnd;
      // Nerites expand rapidly into a dominant compact semi-globose body whorl; Mystery Snail escalates smoothly across 3.48 whorls
      const grow = isGlobose
        ? 0.08 + 0.92 * Math.pow(t, 1.2)
        : 0.08 + 0.92 * Math.pow(t, 1.62);
      const whorlR = L * (isGlobose ? 0.305 : 0.335) * grow;
      const rOrbit = whorlR * (isGlobose ? 0.44 : 0.36);

      const axisPt = new THREE.Vector3().lerpVectors(apexCenter, baseCenter, Math.pow(t, isGlobose ? 0.92 : 0.85));
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const pos = axisPt
        .clone()
        .addScaledVector(e1, cosT * rOrbit)
        .addScaledVector(e2, sinT * rOrbit);

      // Large overlapping tube radii (`tube > rOrbit`) fuse adjacent whorls into a plump, seamless shell dome!
      const tubeU = whorlR * (isGlobose ? 0.88 : 0.94);
      const tubeV = whorlR * (isGlobose ? 0.9 : 0.95);
      centers.push(pos);
      radiiU.push(tubeU);
      radiiV.push(tubeV);

      // Horned Bumblebee Nerite: crown of 7 slender backward-curved dark-tipped horns seated cleanly along upper dorsal shoulder!
      if (hornSteps.has(i)) {
        const outDir = pos.clone().sub(shellCore);
        outDir.y = Math.max(L * 0.12, Math.abs(outDir.y) + L * 0.09);
        outDir.z -= L * 0.04;
        outDir.normalize();
        // Anchor on the upper-outer shoulder of the body whorl tube
        const shoulderPt = pos
          .clone()
          .addScaledVector(outDir, tubeU * 0.72)
          .add(new THREE.Vector3(0, tubeV * 0.22, 0));
        hornAnchors.push({
          pos: shoulderPt,
          dir: outDir,
          size: L * 0.185 * Math.max(0.72, grow),
        });
      }
    }
  }

  const scultaSnailKey: ScultaFaunaArchetypeKey | null =
    variant === 'tower'
      ? 'snail_trumpet'
      : variant === 'dome' || variant === 'horned' || variant === 'globose'
        ? 'snail_nerite'
        : null;
  const scultaSnail = scultaSnailKey ? scultaArchetypeCache.get(scultaSnailKey) : undefined;

  if (scultaSnail && scultaSnailKey === 'snail_trumpet') {
    const spanZ = Math.max(1e-5, scultaSnail.maxZ - scultaSnail.minZ);
    const midY = (scultaSnail.minY + scultaSnail.maxY) * 0.5;
    const halfY = Math.max(1e-4, (scultaSnail.maxY - scultaSnail.minY) * 0.5);
    b.addScultaMesh(scultaSnail, (vx, vy, vz, nx, _ny, nz, ao) => {
      const t = THREE.MathUtils.clamp((vz - scultaSnail.minZ) / spanZ, 0, 1);
      const u = UV_SNAIL_SHELL.u0 + t * 2.45;
      const vFrac = THREE.MathUtils.clamp(
        0.5 + 0.30 * nx + 0.24 * THREE.MathUtils.clamp((vy - midY) / halfY, -1, 1),
        0.04,
        0.96
      );
      const v = UV_SNAIL_SHELL.v0 + vFrac * (UV_SNAIL_SHELL.v1 - UV_SNAIL_SHELL.v0);
      const isAperture = vz > scultaSnail.maxZ - 0.095 && nz > 0.35 && Math.hypot(vx, vy - 0.14) < 0.085;
      return {
        x: vx * L,
        y: Math.max(0.005, vy * L),
        z: vz * L,
        u,
        v,
        meta: shellMeta,
        shade: isAperture ? 0.42 : ao,
      };
    });
  } else if (scultaSnail && scultaSnailKey === 'snail_nerite') {
    const isGlobose = variant === 'globose';
    const scaleXZ = L * (isGlobose ? 1.06 : 1.0);
    const scaleY = L * (isGlobose ? 1.15 : 0.96);
    const spanY = Math.max(1e-5, scultaSnail.maxY - scultaSnail.minY);
    const colX = -0.215, colY = -0.060, colZ = 0.303;
    const colLen = Math.hypot(colX, colY, colZ);
    const cx = colX / colLen, cy = colY / colLen, cz = colZ / colLen;
    b.addScultaMesh(scultaSnail, (vx, vy, vz, _nx, ny, _nz, ao) => {
      const axisProj = ((vx - 0.205) * cx + (vy - 0.255) * cy + (vz + 0.285) * cz) / colLen;
      const u = UV_SNAIL_SHELL.u0 + axisProj * 1.65 + (vx * 1.15 + vz * 0.88);
      const vFrac = THREE.MathUtils.clamp(0.10 + ((vy - scultaSnail.minY) / spanY) * 0.82, 0.04, 0.96);
      const v = UV_SNAIL_SHELL.v0 + vFrac * (UV_SNAIL_SHELL.v1 - UV_SNAIL_SHELL.v0);
      const isThroat = vy < scultaSnail.minY + 0.065 && ny < -0.52;
      return {
        x: vx * scaleXZ,
        y: Math.max(0.005, vy * scaleY),
        z: vz * scaleXZ,
        u,
        v,
        meta: shellMeta,
        shade: isThroat ? 0.44 : ao,
      };
    });
  } else {
    const ribStrength = variant === 'tower' ? 0.056 : variant === 'planorbid' ? 0.018 : 0.01;
    const shoulderStep = variant === 'globose' ? 0.16 : 0.0;
    b.addSpiralShellTube(
      centers,
      radiiU,
      radiiV,
      12,
      UV_SNAIL_SHELL,
      UV_SNAIL_THROAT,
      shellMeta,
      ribStrength,
      shoulderStep
    );
  }

  // Slender backward-curved dark-tipped shoulder horn spikes on Clithon corona (蜜蜂角螺)
  for (const h of hornAnchors) {
    const mid = h.pos
      .clone()
      .addScaledVector(h.dir, h.size * 0.55)
      .add(new THREE.Vector3(0, h.size * 0.08, -h.size * 0.08));
    const tip = h.pos
      .clone()
      .addScaledVector(h.dir, h.size)
      .add(new THREE.Vector3(0, h.size * 0.14, -h.size * 0.18));
    b.addArticulatedLimb(
      [h.pos, mid, tip],
      [h.size * 0.22, h.size * 0.11, h.size * 0.022],
      5,
      { u0: 0.1, u1: 0.2, v0: 0.42, v1: 0.58 },
      () => shellMeta,
      1.0,
      false,
      0.38
    );
  }

  return b.build();
}

/* ============================================================================
 * 5. AQUATIC DWARF FROG ANATOMICAL SCULPTOR (Hymenochirus boettgeri)
 *    Square-aspect unstretched UV + narrow pointed triangular snout + tiny
 *    upward-angled lidless eyes + webbed 4-fingered front & 5-toed hind feet!
 * ========================================================================== */

function buildAquaticFrogGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const torsoL = L * 0.6;
  const lift = L * 0.072;

  const stations: LoftStation[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(torsoL * 0.56, -torsoL * 0.44, s);
    // Narrow pointed triangular Hymenochirus snout (s < 0.28) widening into flattened pear abdomen!
    const snoutTaper = s < 0.3 ? Math.pow(s / 0.3, 0.92) * 0.72 + 0.08 : 0.8 + 0.2 * Math.sin(((s - 0.3) / 0.7) * Math.PI);
    const rearRound = s > 0.78 ? Math.cos(((s - 0.78) / 0.22) * (Math.PI * 0.48)) : 1;
    const wEnv = Math.max(0.11, snoutTaper * rearRound);
    const hEnv = Math.max(0.12, Math.sin(Math.pow(s, 0.62) * Math.PI));
    stations.push({
      z,
      cy: lift,
      rx: L * 0.162 * wEnv,
      ryTop: L * 0.088 * hEnv,
      ryBot: L * 0.062 * hEnv,
      axial: s,
      mouthCleft: s < 0.09 ? (1 - s / 0.09) * 0.48 : 0,
    });
  }

  const scultaFrog = scultaArchetypeCache.get('frog_body');
  if (scultaFrog) {
    const spanZ = Math.max(1e-5, scultaFrog.maxZ - scultaFrog.minZ);
    b.addScultaMesh(scultaFrog, (vx, vy, vz, _nx, _ny, _nz, ao) => {
      const s = THREE.MathUtils.clamp((scultaFrog.maxZ - vz) / spanZ, 0, 1);
      const sl = sampleScultaSlice(scultaFrog, s);
      const ny =
        vy >= sl.midY
          ? THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfTop), 0, 1)
          : THREE.MathUtils.clamp((vy - sl.midY) / Math.max(1e-4, sl.halfBot), -1, 0);
      const u = UV_FROG_BODY.u0 + s * (UV_FROG_BODY.u1 - UV_FROG_BODY.u0);
      const v = UV_FROG_BODY.v0 + (0.5 + 0.5 * ny) * (UV_FROG_BODY.v1 - UV_FROG_BODY.v0);
      return {
        x: vx * L,
        y: Math.max(0.002, vy * L),
        z: vz * L,
        u,
        v,
        meta: { axial: s, flex: (1 - s) * 0.35, appendage: 0, mode: 5 },
        shade: ao,
      };
    });
  } else {
    b.addLoftedBody(stations, 12, UV_FROG_BODY, (axial) => ({
      axial,
      flex: (1 - axial) * 0.35,
      appendage: 0,
      mode: 5,
    }));
  }

  for (const side of [1, -1] as const) {
    // Small upward-angled lidless Hymenochirus eyes on narrow head (zero vertical UV stretch!)
    b.addEye(
      side * L * 0.056,
      lift + L * 0.048,
      torsoL * 0.38,
      L * 0.024,
      side,
      UV_FROG_EYE,
      { axial: 0.14, flex: 0, appendage: 0, mode: 5 },
      0.52
    );

    // Outward-forward splayed forelimbs + fully WEBBED 4-fingered front hands (signature Hymenochirus trait!)
    const sh = new THREE.Vector3(side * L * 0.105, lift - L * 0.008, torsoL * 0.2);
    const el = new THREE.Vector3(side * L * 0.215, lift - L * 0.026, torsoL * 0.29);
    const hand = new THREE.Vector3(side * L * 0.195, 0.005, torsoL * 0.42);
    b.addArticulatedLimb(
      [sh, el, hand],
      [L * 0.025, L * 0.02, L * 0.019],
      5,
      UV_FROG_BODY,
      (jf) => ({ axial: 0.25, flex: jf * 0.4, appendage: side * 1.0, mode: 5 }),
      0.84,
      true
    );

    const hRoots: THREE.Vector3[] = [];
    const hTips: THREE.Vector3[] = [];
    for (let f = 0; f < 4; f++) {
      const ff = f / 3;
      hRoots.push(hand.clone());
      hTips.push(
        new THREE.Vector3(
          side * L * (0.15 + ff * 0.105),
          0.003,
          torsoL * (0.5 - Math.abs(ff - 0.5) * 0.07)
        )
      );
    }
    b.addSculptedFin(
      hRoots,
      hTips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0024,
      UV_FROG_BODY,
      true,
      () => ({ axial: 0.25, flex: 0.4, appendage: side * 1.0, mode: 5 }),
      2,
      undefined,
      4,
      0.065
    );

    // Sleek Muscular Flexed Hind Legs + Wide Webbed Swimming Feet
    const hip = new THREE.Vector3(side * L * 0.1, lift - L * 0.005, -torsoL * 0.37);
    const thighMid = new THREE.Vector3(side * L * 0.2, lift + L * 0.01, -torsoL * 0.24);
    const knee = new THREE.Vector3(side * L * 0.265, lift + L * 0.006, -torsoL * 0.15);
    const calfMid = new THREE.Vector3(side * L * 0.225, lift * 0.7, -torsoL * 0.38);
    const ankle = new THREE.Vector3(side * L * 0.18, lift * 0.42, -torsoL * 0.56);
    const footTip = new THREE.Vector3(side * L * 0.265, 0.004, -torsoL * 0.84);

    b.addArticulatedLimb(
      [hip, thighMid, knee, calfMid, ankle, footTip],
      [L * 0.04, L * 0.044, L * 0.032, L * 0.031, L * 0.02, L * 0.012],
      6,
      UV_FROG_BODY,
      (jf) => ({ axial: 0.85, flex: jf, appendage: side * 2.0, mode: 5 }),
      0.85,
      true
    );

    const fRoots: THREE.Vector3[] = [];
    const fTips: THREE.Vector3[] = [];
    for (let t = 0; t < 5; t++) {
      const tf = t / 4;
      fRoots.push(ankle.clone());
      fTips.push(
        new THREE.Vector3(
          side * L * (0.155 + tf * 0.175),
          0.004,
          -torsoL * (0.88 - Math.abs(tf - 0.5) * 0.16)
        )
      );
    }
    b.addSculptedFin(
      fRoots,
      fTips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0034,
      UV_FROG_BODY,
      true,
      (_rf, sf) => ({
        axial: 0.95,
        flex: 0.72 + sf * 0.28,
        appendage: side * 2.0,
        mode: 5,
      }),
      2,
      undefined,
      5,
      0.08
    );
  }

  return b.build();
}

/* ============================================================================
 * 6. ZERO-UNIFORM SHARED GPU VERTEX SHADER (60+ Creatures at Silky 60 FPS!)
 * ========================================================================== */

const FAUNA_VERTEX_PARS = /* glsl */ `
attribute vec4 aAnimMeta;
attribute vec4 aInstanceAnim;

vec3 applyFaunaDeformation(vec3 p) {
  float axial = aAnimMeta.x;
  float flex = aAnimMeta.y;
  float appId = aAnimMeta.z;
  float mode = aAnimMeta.w;

  float phase = aInstanceAnim.x;
  float amp = aInstanceAnim.y;
  float special = aInstanceAnim.z;
  float bodyLen = aInstanceAnim.w;

  if (mode < 0.5) {
    // Mode 0: Fish lateral S-wave undulation (axial pre-multiplied by waveFreq) + turn curvature
    float wave = sin(phase - axial) * amp * flex;
    float turnBend = special * flex * flex * bodyLen * 0.35;
    p.x += wave + turnBend;
  } else if (mode < 1.5) {
    // Mode 1: Paired pectoral/pelvic fins, thread feelers & barbels
    float normAx = axial * 0.185;
    float trunkWave = sin(phase - axial) * amp * (normAx * normAx * 0.72);
    float side = appId >= 0.0 ? 1.0 : -1.0;
    float flutter = sin(phase * 1.35 + side * 0.9) * (bodyLen * 0.032 + amp * 0.32) * flex;
    p.x += trunkWave + side * flutter;
    p.z -= abs(flutter) * 0.35;
  } else if (mode < 2.5) {
    // Mode 2: Caridean Shrimp / Crayfish segmented pleon & 5-blade tail fan (ZERO lateral fish tail-wag)
    // special > 0 = ventral caridoid startle curl; special < 0 = -swimBlend active pleopod flight pitch-trim
    float curl = clamp(special, 0.0, 1.0) * flex;
    float swimBlend = clamp(-special, 0.0, 1.0);
    p.y -= curl * bodyLen * 0.27;
    p.z += curl * curl * bodyLen * 0.33;
    p.y += sin(phase * 0.21 - axial * 2.0) * bodyLen * mix(0.005, 0.018, swimBlend) * flex;
  } else if (mode < 3.5) {
    // Mode 3: Articulated Antennae (0.01..0.55), Shrimp Feeding Chelipeds (0.58..0.92), & Walking Legs (>= 0.95)
    // When swimBlend = clamp(-special, 0.0, 1.0) > 0 (active pleopod flight on shrimp):
    //   - Antennae trail gracefully backward with silky slow current undulation (zero 7 Hz jitter),
    //   - Feeding chelipeds fold neatly up under the rostrum (and perform lively biofilm-picking dabs while perched),
    //   - Walking legs tuck streamlined backward & upward beneath the thorax (zero mid-air bicycling).
    float side = appId >= 0.0 ? 1.0 : -1.0;
    float idx = abs(appId);
    float swimBlend = clamp(-special, 0.0, 1.0);
    float posSpecial = clamp(special, 0.0, 1.0);
    if (idx > 0.01 && idx < 0.56) {
      float antFreq = mix(0.45, 0.16, swimBlend);
      float antAmp = mix(1.0, 0.45, swimBlend);
      p.x += sin(phase * antFreq + side * 1.4) * flex * 0.18 * antAmp;
      p.y += cos(phase * (antFreq * 0.78) + idx * 4.0) * flex * 0.12 * antAmp + posSpecial * flex * 0.18 - swimBlend * flex * 0.06;
      p.z -= swimBlend * flex * 0.42;
    } else if (idx >= 0.56 && idx < 0.95) {
      // Shrimp Front Feeding Chelipeds (Pairs 1-2) & 3rd Maxillipeds: lively alternating biofilm-picking dabs while grazing
      float pickCycle = phase * 0.58 + idx * 9.0 + (side < 0.0 ? 2.2 : 0.0);
      float grazeWeight = (1.0 - swimBlend) * (1.0 - posSpecial);
      float liftToMouth = max(0.0, cos(pickCycle));
      float reachFwd = sin(pickCycle);
      p.y += liftToMouth * flex * 0.28 * grazeWeight + swimBlend * flex * 0.28;
      p.z += reachFwd * flex * 0.24 * grazeWeight - swimBlend * flex * 0.22;
      p.x -= side * liftToMouth * flex * 0.10 * grazeWeight;
    } else if (idx >= 0.95) {
      float cycle = phase + idx * 2.356 + (side < 0.0 ? 3.14159 : 0.0);
      float walkWeight = 1.0 - swimBlend;
      float swing = sin(cycle) * amp * flex * walkWeight;
      float lift = max(0.0, cos(cycle)) * amp * flex * 0.72 * walkWeight;
      p.z += swing * 0.52 - swimBlend * flex * 0.48 + sin(phase * 0.18 + idx) * swimBlend * flex * 0.05;
      p.x += side * swing * 0.48 - side * swimBlend * flex * 0.12;
      p.y += lift + swimBlend * flex * 0.36;
    }
  } else if (mode < 4.5) {
    // Mode 4: Ornamental Snail soft muscular foot wave & sensory tentacles
    if (abs(appId) > 0.5) {
      float side = appId >= 0.0 ? 1.0 : -1.0;
      p.x += sin(phase * 0.8 + side * 1.2) * bodyLen * 0.045 * flex;
      p.y += cos(phase * 0.65 + side) * bodyLen * 0.03 * flex;
    } else if (flex > 0.01) {
      p.y += sin(phase * 1.4 - axial * 9.0) * amp * flex * 0.18;
    }
  } else if (mode < 5.5) {
    // Mode 5: Aquatic Dwarf Frog synchronous hind-leg kick & breathing
    if (abs(appId) > 1.5) {
      float side = appId >= 0.0 ? 1.0 : -1.0;
      float kick = clamp(special, 0.0, 1.0) * flex;
      p.z -= kick * bodyLen * 0.44;
      p.x -= side * kick * bodyLen * 0.14;
      p.y += sin(phase) * amp * flex * 0.08;
    } else {
      p.y += sin(phase * 0.7) * flex * bodyLen * 0.02;
    }
  } else {
    // Mode 6: Caridean Shrimp 5-Pair Ventral Pleopods (Swimmerets) Hinged Antiplectic Metachronal Rowing
    //   - Postero-anterior wave (phase + axial * 0.92 - flex * 0.38): pair 5 sweeps back first, clearing space for 4->3->2->1
    //     with flexible distal plumose setae lag (-flex * 0.38) and constant-length circular hinge kinematics (zero stretching).
    //   - Perched/grazing (swimBlend = 0): calm, visible ~2.5 Hz rhythmic oxygenation fanning (+/-24 deg arc), independent of leg amp.
    //   - Active flight (swimBlend = clamp(-special, 0.0, 1.0) > 0): paddles drop further into full view and row through a vigorous
    //     ~110 deg elliptical power-and-recovery loop (+41 deg forward reach -> fast -69 deg backward thrust -> folded recovery lift).
    float side = appId >= 0.0 ? 1.0 : -1.0;
    float swimBlend = clamp(-special, 0.0, 1.0);
    float curl = clamp(special, 0.0, 1.0);
    float activeDrive = max(swimBlend, curl * 0.65);

    float metaWave = phase + axial * 0.92 - flex * 0.38;
    float sW = sin(metaWave);
    float cW = cos(metaWave);
    float angAmp = mix(0.42, 0.96, activeDrive);
    // Fast high-thrust backward power stroke (sW > 0) + smooth feathered forward recovery return (sW < 0)
    float ang = angAmp * (cW + 0.16 * sin(2.0 * metaWave) - 0.08 * activeDrive);
    float cosA = cos(ang);
    float sinA = sin(ang);

    float paddleLen = bodyLen * (0.104 - axial * 0.007) * flex;
    float ry0 = -0.96 * paddleLen;
    float rz0 = -0.25 * paddleLen;
    p.y += ry0 * (cosA - 1.0) + rz0 * sinA;
    p.z += -ry0 * sinA + rz0 * (cosA - 1.0);

    float powerMask = max(0.0, sW);
    float recoveryMask = max(0.0, -sW);
    // Extend pleopods downward into clear silhouette during swimming power stroke, tuck slightly up on forward recovery!
    p.y -= swimBlend * bodyLen * (0.014 + 0.016 * powerMask) * flex;
    p.y += recoveryMask * paddleLen * mix(0.10, 0.24, activeDrive);
    p.x += side * (mix(0.007, 0.016, swimBlend) * bodyLen * flex + powerMask * paddleLen * 0.18);

    // Tuck swimmerets smoothly with abdomen during caridoid startle curl
    float curlTuck = curl * (0.25 + axial * 0.14);
    p.y -= curlTuck * bodyLen * 0.22;
    p.z += curlTuck * curlTuck * bodyLen * 0.26;
  }
  return p;
}
`;

let sharedDepthMaterial: THREE.MeshDepthMaterial | null = null;

function injectFaunaVertexShader(material: THREE.Material, cacheKey: string): void {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FAUNA_VERTEX_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\ntransformed = applyFaunaDeformation(transformed);`
      );
  };
}

function getSharedFaunaDepthMaterial(): THREE.MeshDepthMaterial {
  if (!sharedDepthMaterial) {
    sharedDepthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
    });
    injectFaunaVertexShader(sharedDepthMaterial, 'fauna_depth_v7_pleopod_shared');
  }
  return sharedDepthMaterial;
}

function buildSpeciesGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  switch (def.archetype) {
    case 'caridean_shrimp':
      return buildShrimpGeometry(def);
    case 'freshwater_crab':
      return buildCrabGeometry(def);
    case 'dwarf_crayfish':
      return buildDwarfCrayfishGeometry(def);
    case 'spiral_snail':
      return buildSnailGeometry(def);
    case 'aquatic_frog':
      return buildAquaticFrogGeometry(def);
    default:
      return buildFishGeometry(def);
  }
}

export function rebuildCachedFaunaGeometries(): void {
  for (const [speciesId, asset] of assetCache.entries()) {
    const def = getFaunaSpeciesDef(speciesId);
    if (!def) continue;
    const oldGeom = asset.geometry;
    asset.geometry = buildSpeciesGeometry(def);
    oldGeom.dispose();
  }
}

export function getSpeciesRenderAsset(speciesId: string): SpeciesRenderAsset {
  const def = getFaunaSpeciesDef(speciesId);
  if (!def) {
    throw new Error(`Unknown fauna species: ${speciesId}`);
  }

  const cached = assetCache.get(def.id);
  if (cached) return cached;

  // Kick off background Sculta GLB preload on first asset request (non-blocking, idempotent!)
  if (!scultaLoadPromise) {
    void preloadScultaFaunaArchetypes();
  }

  const geometry = buildSpeciesGeometry(def);

  const tex = getSpeciesTextures(def.id);
  const mp = def.modelParams;
  const rec = def.textureRecipe;
  // Enable GPU Early-Z (`transparent: false, alphaTest: 0`) on all fully opaque non-finned species (`other`: crabs, crayfish, snails, frog)!
  const usesRgbaAlpha =
    def.category === 'fish' ||
    def.category === 'shrimp' ||
    (rec.bodyOpacity !== undefined && rec.bodyOpacity < 0.90);

  // Species-calibrated tangent-space normal relief strength
  let normalStrength = 0.48;
  switch (tex.pbrClass) {
    case 'fish_catfish':
      normalStrength = 0.64;
      break;
    case 'fish_cycloid':
      normalStrength = def.archetype === 'tall_cichlid_fish' || def.id.startsWith('betta_') ? 0.5 : 0.36;
      break;
    case 'fish_fine':
      normalStrength = def.id === 'glass_fish' ? 0.16 : 0.26;
      break;
    case 'shrimp_chitin':
      normalStrength = 0.44;
      break;
    case 'crab_carapace':
      normalStrength = 0.72;
      break;
    case 'snail_ribbed':
      normalStrength = 0.86;
      break;
    case 'snail_smooth':
      normalStrength = 0.52;
      break;
    case 'frog_skin':
      normalStrength = 0.6;
      break;
  }

  const isBlueCyanStructural =
    def.id.includes('neon') ||
    def.id === 'cardinal_tetra' ||
    def.id === 'blue_king_tetra' ||
    def.id === 'emperor_tetra' ||
    def.id === 'betta_royal_blue' ||
    def.id === 'electric_blue_ram' ||
    def.id === 'turquoise_discus' ||
    def.id === 'glass_fish' ||
    def.id === 'blue_grass_guppy';

  const isCrystalClearBody = def.id === 'glass_fish' || def.id === 'rili_shrimp';
  const baseRoughness = mp.roughness ?? 0.24;

  // Blazing-fast single-lobe `MeshStandardMaterial` (~65% lower fragment ALU than triple-lobe `MeshPhysicalMaterial`
  // while preserving 100% of our Nano Banana 3 photographic guanine iridescence, normalMap, roughnessMap & wet sheen!)
  const material = new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: tex.normalMap,
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    roughnessMap: tex.roughnessMap,
    vertexColors: true,
    metalness: isCrystalClearBody ? 0.06 : mp.metalness ?? 0.32,
    roughness: isCrystalClearBody ? 0.18 : Math.max(0.11, baseRoughness * 0.88),
    envMapIntensity: isBlueCyanStructural ? 1.64 : def.category === 'fish' ? 1.54 : 1.48,
  });

  if (usesRgbaAlpha) {
    material.transparent = true;
    material.depthWrite = true;
    // Reject < 15% mipmap border fringes while preserving >= 22% gossamer fins, pleopods, Glassfish & Red Rili crystal abdomen!
    material.alphaTest = 0.15;
  }

  if (tex.emissiveMap) {
    material.emissive = new THREE.Color('#ffffff');
    material.emissiveMap = tex.emissiveMap;
    material.emissiveIntensity =
      def.id === 'vampire_crab' || def.id === 'chili_crab' ? 0.78 : 0.62;
  }

  injectFaunaVertexShader(material, 'fauna_std_v7_pleopod_shared');

  const asset: SpeciesRenderAsset = {
    speciesId: def.id,
    geometry,
    material,
    depthMaterial: getSharedFaunaDepthMaterial(),
  };

  assetCache.set(def.id, asset);
  return asset;
}

export function disposeSpeciesRenderAssets(): void {
  for (const asset of assetCache.values()) {
    asset.geometry.dispose();
    asset.material.dispose();
  }
  assetCache.clear();
  if (sharedDepthMaterial) {
    sharedDepthMaterial.dispose();
    sharedDepthMaterial = null;
  }
}
