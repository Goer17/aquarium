import * as THREE from 'three';
import {
  getFaunaSpeciesDef,
  type ExtendedFaunaSpeciesDef,
  type SnailShellVariant,
} from './FaunaCatalog';
import { getSpeciesTextures } from './FaunaTextures';

export interface SpeciesRenderAsset {
  speciesId: string;
  geometry: THREE.BufferGeometry;
  material: THREE.MeshPhysicalMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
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
}

const UV_FISH_BODY: UVRect = { u0: 0.0, u1: 1.0, v0: 0.35, v1: 1.0 };
const UV_FISH_CAUDAL: UVRect = { u0: 0.0, u1: 0.4, v0: 0.02, v1: 0.33 };
const UV_FISH_FIN: UVRect = { u0: 0.42, u1: 0.8, v0: 0.02, v1: 0.33 };
const UV_FISH_EYE: UVRect = { u0: 0.82, u1: 0.98, v0: 0.04, v1: 0.32 };

const UV_SHRIMP_BODY: UVRect = { u0: 0.0, u1: 0.9, v0: 0.05, v1: 0.98 };
const UV_SHRIMP_EYE: UVRect = { u0: 0.92, u1: 0.99, v0: 0.15, v1: 0.85 };

const UV_CRAB_CARAPACE: UVRect = { u0: 0.02, u1: 0.48, v0: 0.05, v1: 0.95 };
const UV_CRAB_LEG: UVRect = { u0: 0.52, u1: 0.76, v0: 0.1, v1: 0.9 };
const UV_CRAB_CLAW: UVRect = { u0: 0.79, u1: 0.93, v0: 0.08, v1: 0.92 };
const UV_CRAB_EYE: UVRect = { u0: 0.95, u1: 0.99, v0: 0.15, v1: 0.85 };

const UV_SNAIL_SHELL: UVRect = { u0: 0.0, u1: 2.5, v0: 0.26, v1: 0.99 };
const UV_SNAIL_FOOT: UVRect = { u0: 0.05, u1: 0.95, v0: 0.02, v1: 0.23 };

/**
 * Multi-part procedural anatomical BufferGeometry builder with built-in
 * `aAnimMeta` (axial, flex, appendage, mode) vertex animation weights.
 */
class AnatomicalMeshBuilder {
  private positions: number[] = [];
  private uvs: number[] = [];
  private anims: number[] = [];
  private indices: number[] = [];

  private addVertex(
    x: number,
    y: number,
    z: number,
    u: number,
    v: number,
    meta: AnimMeta
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.uvs.push(u, v);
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
   * Builds a closed anatomical lofted body along decreasing Z (+Z head -> -Z tail).
   */
  addLoftedBody(
    stations: LoftStation[],
    radialSegs: number,
    uvRect: UVRect,
    metaFn: (axial: number, cosTheta: number) => AnimMeta
  ): void {
    if (stations.length < 2) return;
    const ringStride = radialSegs + 1;
    const baseVert = this.positions.length / 3;

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const u = uvRect.u0 + st.axial * (uvRect.u1 - uvRect.u0);
      for (let j = 0; j <= radialSegs; j++) {
        const theta = (j / radialSegs) * Math.PI * 2;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);
        const x = sinT * st.rx;
        const y = st.cy + (cosT >= 0 ? cosT * st.ryTop : cosT * st.ryBot);
        const v = uvRect.v0 + (0.5 + 0.5 * cosT) * (uvRect.v1 - uvRect.v0);
        this.addVertex(x, y, st.z, u, v, metaFn(st.axial, cosT));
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

    // Anterior nose cap (+Z)
    const first = stations[0];
    const noseCenter = this.addVertex(
      0,
      first.cy,
      first.z + Math.min(first.rx, first.ryTop) * 0.25,
      uvRect.u0,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(first.axial, 0)
    );
    for (let j = 0; j < radialSegs; j++) {
      this.indices.push(noseCenter, baseVert + j + 1, baseVert + j);
    }

    // Posterior peduncle cap (-Z)
    const lastIdx = stations.length - 1;
    const last = stations[lastIdx];
    const tailRingStart = baseVert + lastIdx * ringStride;
    const tailCenter = this.addVertex(
      0,
      last.cy,
      last.z - Math.min(last.rx, last.ryTop) * 0.2,
      uvRect.u1,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(last.axial, 0)
    );
    for (let j = 0; j < radialSegs; j++) {
      this.indices.push(tailCenter, tailRingStart + j, tailRingStart + j + 1);
    }
  }

  /**
   * Builds a sculpted double-faced thin airfoil fin membrane between rootPoints and tipPoints.
   * Each side has true outward normals so PBR iridescence, specular & transmission work cleanly.
   */
  addSculptedFin(
    roots: THREE.Vector3[],
    tips: THREE.Vector3[],
    faceNormal: THREE.Vector3,
    rootHalfThick: number,
    uvRect: UVRect,
    uvHorizontal: boolean,
    metaFn: (rayFrac: number, spanFrac: number, pt: THREE.Vector3) => AnimMeta,
    spanSegs = 3
  ): void {
    const rayCount = Math.min(roots.length, tips.length);
    if (rayCount < 2) return;
    const norm = faceNormal.clone().normalize();
    const tmpPt = new THREE.Vector3();

    for (const side of [1, -1] as const) {
      const sideNormal = norm.clone().multiplyScalar(side);
      const startIdx = this.positions.length / 3;
      const cols = spanSegs + 1;

      for (let r = 0; r < rayCount; r++) {
        const rayFrac = r / (rayCount - 1);
        for (let s = 0; s <= spanSegs; s++) {
          const spanFrac = s / spanSegs;
          tmpPt.lerpVectors(roots[r], tips[r], spanFrac);
          const thick = rootHalfThick * (1 - 0.82 * spanFrac) * Math.sin(Math.PI * (0.12 + 0.76 * rayFrac));
          tmpPt.addScaledVector(norm, side * thick);

          const u = uvHorizontal
            ? uvRect.u0 + spanFrac * (uvRect.u1 - uvRect.u0)
            : uvRect.u0 + rayFrac * (uvRect.u1 - uvRect.u0);
          const v = uvHorizontal
            ? uvRect.v1 - rayFrac * (uvRect.v1 - uvRect.v0)
            : uvRect.v0 + spanFrac * (uvRect.v1 - uvRect.v0);

          this.addVertex(tmpPt.x, tmpPt.y, tmpPt.z, u, v, metaFn(rayFrac, spanFrac, tmpPt));
        }
      }

      for (let r = 0; r < rayCount - 1; r++) {
        for (let s = 0; s < spanSegs; s++) {
          const a = startIdx + r * cols + s;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          this.addTriChecked(a, b, d, sideNormal);
          this.addTriChecked(a, d, c, sideNormal);
        }
      }
    }
  }

  /**
   * Builds a 3D hemispherical protruding anatomical eye mapped onto uvRect.
   */
  addEye(
    cx: number,
    cy: number,
    cz: number,
    radius: number,
    sideSign: 1 | -1,
    uvRect: UVRect,
    meta: AnimMeta
  ): void {
    const rings = 5;
    const segs = 10;
    const base = this.positions.length / 3;
    const uMid = (uvRect.u0 + uvRect.u1) * 0.5;
    const vMid = (uvRect.v0 + uvRect.v1) * 0.5;
    const uRad = (uvRect.u1 - uvRect.u0) * 0.48;
    const vRad = (uvRect.v1 - uvRect.v0) * 0.48;

    for (let r = 0; r <= rings; r++) {
      const phi = (r / rings) * (Math.PI * 0.52); // hemisphere dome
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const dz = Math.cos(theta) * sinP;
        const dy = Math.sin(theta) * sinP;
        const dx = sideSign * cosP * 0.72;
        const u = uMid - dz * uRad;
        const v = vMid + dy * vRad;
        this.addVertex(cx + dx * radius, cy + dy * radius, cz + dz * radius, u, v, meta);
      }
    }

    const stride = segs + 1;
    const outward = new THREE.Vector3(sideSign, 0, 0);
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = base + r * stride + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        this.addTriChecked(a, b, d, outward);
        this.addTriChecked(a, d, c, outward);
      }
    }
  }

  /**
   * Builds a multi-jointed 3D articulated tubular appendage (crab legs, claws, antennae, barbels, frog legs).
   */
  addArticulatedLimb(
    joints: THREE.Vector3[],
    radii: number[],
    radialSegs: number,
    uvRect: UVRect,
    metaFn: (jointFrac: number, pt: THREE.Vector3) => AnimMeta
  ): void {
    if (joints.length < 2) return;
    const base = this.positions.length / 3;
    const stride = radialSegs + 1;
    const tangent = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const upRef = new THREE.Vector3(0, 1, 0);
    const altRef = new THREE.Vector3(0, 0, 1);

    for (let i = 0; i < joints.length; i++) {
      if (i < joints.length - 1) {
        tangent.subVectors(joints[i + 1], joints[i]);
      } else {
        tangent.subVectors(joints[i], joints[i - 1]);
      }
      if (tangent.lengthSq() < 1e-10) tangent.set(0, -1, 0);
      tangent.normalize();

      const ref = Math.abs(tangent.dot(upRef)) > 0.92 ? altRef : upRef;
      normal.crossVectors(ref, tangent).normalize();
      binormal.crossVectors(tangent, normal).normalize();

      const frac = i / (joints.length - 1);
      const rad = radii[Math.min(i, radii.length - 1)];
      const u = uvRect.u0 + frac * (uvRect.u1 - uvRect.u0);
      const meta = metaFn(frac, joints[i]);

      for (let j = 0; j <= radialSegs; j++) {
        const ang = (j / radialSegs) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const px = joints[i].x + (ca * normal.x + sa * binormal.x) * rad;
        const py = joints[i].y + (ca * normal.y + sa * binormal.y) * rad;
        const pz = joints[i].z + (ca * normal.z + sa * binormal.z) * rad;
        const v = uvRect.v0 + (j / radialSegs) * (uvRect.v1 - uvRect.v0);
        this.addVertex(px, py, pz, u, v, meta);
      }
    }

    for (let i = 0; i < joints.length - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = base + i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        // normal x binormal = tangent, so (dP/d_ang) x (dP/di) = binormal x tangent = normal (outward!)
        this.indices.push(a, b, d, a, d, c);
      }
    }

    // Distal tip cap
    const lastIdx = joints.length - 1;
    const tipRing = base + lastIdx * stride;
    const tipPt = joints[lastIdx].clone().addScaledVector(tangent, radii[lastIdx] * 0.6);
    const tipCenter = this.addVertex(
      tipPt.x,
      tipPt.y,
      tipPt.z,
      uvRect.u1,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(1, tipPt)
    );
    for (let j = 0; j < radialSegs; j++) {
      this.indices.push(tipCenter, tipRing + j + 1, tipRing + j);
    }
  }

  /**
   * Sweeps an elliptical malacological whorl tube along a 3D spiral curve.
   */
  addSpiralShellTube(
    centers: THREE.Vector3[],
    radiiU: number[],
    radiiV: number[],
    radialSegs: number,
    uvRect: UVRect,
    meta: AnimMeta
  ): void {
    const n = centers.length;
    if (n < 2) return;
    const base = this.positions.length / 3;
    const stride = radialSegs + 1;
    const T = new THREE.Vector3();
    const U = new THREE.Vector3();
    const V = new THREE.Vector3();
    const upRef = new THREE.Vector3(0, 1, 0);
    const altRef = new THREE.Vector3(1, 0, 0);

    for (let i = 0; i < n; i++) {
      if (i < n - 1) T.subVectors(centers[i + 1], centers[i]);
      else T.subVectors(centers[i], centers[i - 1]);
      if (T.lengthSq() < 1e-10) T.set(0, 0, 1);
      T.normalize();

      const ref = Math.abs(T.dot(upRef)) > 0.92 ? altRef : upRef;
      U.crossVectors(ref, T).normalize();
      V.crossVectors(T, U).normalize();

      const frac = i / (n - 1);
      const ru = radiiU[i];
      const rv = radiiV[i];
      const u = uvRect.u0 + frac * (uvRect.u1 - uvRect.u0);

      for (let j = 0; j <= radialSegs; j++) {
        const phi = (j / radialSegs) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        // Subtle suture indentation for realistic whorl definition
        const suture = 1 - 0.06 * Math.cos(phi * 3);
        const px = centers[i].x + (cp * ru * U.x + sp * rv * V.x) * suture;
        // Shell aperture rests cleanly above the flat pedal sole (y >= 0.004), never below the foot!
        const py = Math.max(0.004, centers[i].y + (cp * ru * U.y + sp * rv * V.y) * suture);
        const pz = centers[i].z + (cp * ru * U.z + sp * rv * V.z) * suture;
        const v = uvRect.v0 + (j / radialSegs) * (uvRect.v1 - uvRect.v0);
        this.addVertex(px, py, pz, u, v, meta);
      }
    }

    for (let i = 0; i < n - 1; i++) {
      for (let j = 0; j < radialSegs; j++) {
        const a = base + i * stride + j;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        this.indices.push(a, b, d, a, d, c);
      }
    }
  }

  build(): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geom.setAttribute('aAnimMeta', new THREE.Float32BufferAttribute(this.anims, 4));
    geom.setIndex(this.indices);
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    return geom;
  }
}

/* ============================================================================
 * 1. FISH ANATOMICAL ARCHETYPE SCULPTORS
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

  const depthRatio = mp.depthRatio ?? (isDiamond ? 0.42 : isTall ? 0.78 : isEel ? 0.11 : 0.26);
  const widthRatio = mp.widthRatio ?? (isCatfish ? 0.22 : isEel ? 0.1 : 0.14);
  const tailFork = mp.tailFork ?? 0.35;
  const finScale = mp.finScale ?? 1.0;

  // Forveil/fantail fish, body takes ~64% of total L and luxurious tail takes ~36%;
  // For standard fish, body takes ~78% of total L and caudal takes ~22%.
  const bodyRatio = isVeil ? 0.62 : isEel ? 0.88 : 0.77;
  const bodyL = L * bodyRatio;
  const zNose = bodyL * 0.52;
  const zPeduncle = -bodyL * 0.48;

  const maxH = bodyL * depthRatio;
  const maxW = bodyL * widthRatio * 0.5;
  const benthicLift = isCatfish || isEel ? maxH * 0.38 : 0;

  const numStations = isEel ? 26 : 18;
  const stations: LoftStation[] = [];

  for (let i = 0; i <= numStations; i++) {
    const s = i / numStations; // 0 = nose (+Z), 1 = caudal peduncle (-Z)
    const z = THREE.MathUtils.lerp(zNose, zPeduncle, s);

    let profileTop: number;
    let profileBot: number;
    let profileW: number;

    if (isEel) {
      // Elongated ribbon-like Kuhli Loach trunk
      const env = Math.sin(Math.pow(s, 0.45) * Math.PI * 0.94);
      const ribbon = s < 0.82 ? Math.min(1, 0.35 + s * 2.8) : 1 - (s - 0.82) * 3.2;
      const h = Math.max(0.18, Math.min(1, env * 0.3 + ribbon * 0.75));
      profileTop = maxH * 0.62 * h;
      profileBot = maxH * 0.36 * h;
      profileW = maxW * h;
    } else if (isCatfish) {
      // Arched armored back + flattened ventral suckermouth/cory belly
      const archBack = Math.sin(Math.pow(s, 0.56) * Math.PI);
      const peduncleMin = maxH * 0.14;
      profileTop = Math.max(peduncleMin * 0.6, maxH * 0.68 * archBack);
      profileBot = Math.max(peduncleMin * 0.4, maxH * 0.28 * Math.sin(Math.pow(s, 0.7) * Math.PI));
      // Broad rounded snout & pectoral girdle around s = 0.24
      const headSwell = Math.sin(Math.pow(s, 0.5) * Math.PI);
      profileW = Math.max(maxW * 0.22, maxW * headSwell);
    } else if (isTall) {
      // Discus / Angelfish circular-rhomboid compressed disc
      const disc = Math.sin(Math.pow(s, 0.72) * Math.PI);
      const ped = maxH * 0.12;
      profileTop = Math.max(ped * 0.5, maxH * 0.52 * Math.pow(disc, 0.82));
      profileBot = Math.max(ped * 0.5, maxH * 0.5 * Math.pow(disc, 0.85));
      profileW = Math.max(maxW * 0.2, maxW * Math.sin(Math.pow(s, 0.62) * Math.PI));
    } else if (isDiamond) {
      // High-backed diamond-rhomboid profile (Tiger Barb, Rasbora, Rosy Tetra, Gourami, Ram)
      const peakS = s < 0.38 ? Math.sin((s / 0.38) * (Math.PI * 0.5)) : Math.cos(((s - 0.38) / 0.62) * (Math.PI * 0.44));
      const shape = Math.max(0.18, peakS);
      profileTop = maxH * 0.56 * shape;
      profileBot = maxH * 0.46 * Math.max(0.18, Math.sin(Math.pow(s, 0.68) * Math.PI));
      profileW = Math.max(maxW * 0.2, maxW * Math.sin(Math.pow(s, 0.6) * Math.PI));
    } else {
      // Sleek fusiform torpedo hydrofoil (Tetras, Danios, Swordtail, Guppies)
      const hydro = Math.sin(Math.pow(s, 0.62) * Math.PI);
      const ped = 0.22;
      const env = ped * s + (1 - ped * s) * hydro;
      profileTop = maxH * 0.5 * Math.max(0.18, env);
      profileBot = maxH * 0.52 * Math.max(0.18, Math.sin(Math.pow(s, 0.66) * Math.PI));
      profileW = Math.max(maxW * 0.2, maxW * Math.sin(Math.pow(s, 0.58) * Math.PI));
    }

    // Subtle snout contour
    const cy = benthicLift + (isVeil ? maxH * 0.04 * (1 - s) : 0);

    stations.push({
      z,
      cy,
      rx: profileW,
      ryTop: profileTop,
      ryBot: profileBot,
      axial: s,
    });
  }

  const flexExp = isEel ? 0.95 : 1.55;
  b.addLoftedBody(stations, 16, UV_FISH_BODY, (axial) => ({
    axial: axial * bodyRatio,
    flex: Math.pow(axial, flexExp) * 0.72,
    appendage: 0,
    mode: 0,
  }));

  // Helper to query dorsal/ventral Y along stations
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

  /* -------------------- Caudal (Tail) Fin -------------------- */
  const pedSt = stations[stations.length - 1];
  const tailLen = (L - bodyL) * (isVeil ? 1.05 * Math.min(1.4, finScale * 0.75) : 1.05);
  const caudalRays = isVeil ? 15 : 11;
  const cRoots: THREE.Vector3[] = [];
  const cTips: THREE.Vector3[] = [];

  for (let r = 0; r < caudalRays; r++) {
    const rf = r / (caudalRays - 1); // 0 = top lobe, 1 = bottom lobe
    const vAngle = (0.5 - rf) * 2; // +1 top .. -1 bottom
    const rootY = pedSt.cy + vAngle * pedSt.ryTop * 0.85;
    cRoots.push(new THREE.Vector3(0, rootY, pedSt.z + bodyL * 0.015));

    if (isVeil) {
      // Luxurious 140°..180° Halfmoon / Delta Fantail pleated curtain!
      const fanSpread = finScale > 2.1 ? Math.PI * 0.52 : Math.PI * 0.36;
      const ang = vAngle * fanSpread;
      const pleat = 1 + 0.045 * Math.sin(rf * Math.PI * 10);
      const rad = tailLen * pleat;
      const tipY = pedSt.cy + Math.sin(ang) * rad * 0.92;
      const tipZ = pedSt.z - Math.cos(ang * 0.78) * rad;
      cTips.push(new THREE.Vector3(0, tipY, tipZ));
    } else {
      // Forked / Scissor / Rounded / Swordtail caudal fin
      const centerDip = 1 - tailFork * Math.pow(Math.cos(vAngle * Math.PI * 0.5), 1.8);
      let rayLen = tailLen * centerDip;
      let spreadY = maxH * (0.62 + 0.18 * finScale) * vAngle;

      // Red Swordtail elongated lower sword ray!
      if (mp.swordTail && rf > 0.76) {
        const swordFactor = (rf - 0.76) / 0.24;
        rayLen += L * mp.swordTail * Math.sin(swordFactor * Math.PI * 0.85);
        spreadY -= maxH * 0.12 * swordFactor;
      }

      cTips.push(new THREE.Vector3(0, pedSt.cy + spreadY, pedSt.z - rayLen));
    }
  }

  b.addSculptedFin(
    cRoots,
    cTips,
    new THREE.Vector3(1, 0, 0),
    L * 0.005,
    UV_FISH_CAUDAL,
    true,
    (_rf, sf) => ({
      axial: bodyRatio + sf * (1 - bodyRatio),
      flex: 0.72 + sf * (isVeil ? 0.75 : 0.48),
      appendage: 0,
      mode: 0,
    }),
    isVeil ? 5 : 3
  );

  /* -------------------- Dorsal Fin -------------------- */
  const dStart = isTall && def.id === 'turquoise_discus' ? 0.22 : isVeil ? 0.34 : 0.36;
  const dEnd = isTall && def.id === 'turquoise_discus' ? 0.9 : isVeil ? 0.78 : isEel ? 0.84 : 0.66;
  const dRays = isTall || isVeil ? 11 : 8;
  const dRoots: THREE.Vector3[] = [];
  const dTips: THREE.Vector3[] = [];
  const dHeight =
    def.id === 'koi_angelfish'
      ? maxH * 0.95
      : def.id === 'turquoise_discus'
        ? maxH * 0.24
        : isVeil
          ? maxH * 0.52 * Math.min(1.8, finScale * 0.85)
          : isEel
            ? maxH * 0.45
            : maxH * 0.48 * finScale;

  for (let r = 0; r < dRays; r++) {
    const rf = r / (dRays - 1);
    const s = THREE.MathUtils.lerp(dStart, dEnd, rf);
    const st = sampleStation(s);
    dRoots.push(new THREE.Vector3(0, st.cy + st.ryTop * 0.92, st.z));

    const archShape =
      def.id === 'koi_angelfish'
        ? Math.pow(Math.sin(Math.pow(rf, 0.55) * Math.PI * 0.88), 0.7)
        : isVeil
          ? 0.45 + 0.65 * Math.sin(rf * Math.PI * 0.75)
          : Math.sin(Math.pow(rf, 0.55) * Math.PI * 0.92);
    const sweepBack = dHeight * (def.id === 'koi_angelfish' ? 0.55 : isVeil ? 0.65 : 0.34) * (0.25 + rf);
    dTips.push(new THREE.Vector3(0, st.cy + st.ryTop + dHeight * archShape, st.z - sweepBack));
  }

  b.addSculptedFin(
    dRoots,
    dTips,
    new THREE.Vector3(1, 0, 0),
    L * 0.004,
    UV_FISH_FIN,
    false,
    (rf, sf) => {
      const s = THREE.MathUtils.lerp(dStart, dEnd, rf);
      return {
        axial: s * bodyRatio + sf * 0.08,
        flex: Math.pow(s, flexExp) * 0.72 + sf * (isVeil ? 0.35 : 0.16),
        appendage: 0,
        mode: 0,
      };
    },
    3
  );

  /* -------------------- Anal Fin -------------------- */
  if (!isEel) {
    const aStart = isTall && def.id === 'turquoise_discus' ? 0.34 : isVeil && finScale > 2.0 ? 0.38 : 0.56;
    const aEnd = isTall && def.id === 'turquoise_discus' ? 0.9 : 0.84;
    const aRays = isTall || (isVeil && finScale > 2.0) ? 10 : 7;
    const aRoots: THREE.Vector3[] = [];
    const aTips: THREE.Vector3[] = [];
    const aHeight =
      def.id === 'koi_angelfish'
        ? maxH * 1.02
        : def.id === 'turquoise_discus'
          ? maxH * 0.24
          : isVeil && finScale > 2.0
            ? maxH * 0.72
            : maxH * 0.32;

    for (let r = 0; r < aRays; r++) {
      const rf = r / (aRays - 1);
      const s = THREE.MathUtils.lerp(aStart, aEnd, rf);
      const st = sampleStation(s);
      aRoots.push(new THREE.Vector3(0, st.cy - st.ryBot * 0.9, st.z));
      const archShape = Math.sin(Math.pow(rf, 0.55) * Math.PI * 0.92);
      const sweepBack = aHeight * (def.id === 'koi_angelfish' ? 0.58 : 0.35) * (0.2 + rf);
      aTips.push(new THREE.Vector3(0, st.cy - st.ryBot - aHeight * archShape, st.z - sweepBack));
    }

    b.addSculptedFin(
      aRoots,
      aTips,
      new THREE.Vector3(1, 0, 0),
      L * 0.0036,
      UV_FISH_FIN,
      false,
      (rf, sf) => {
        const s = THREE.MathUtils.lerp(aStart, aEnd, rf);
        return {
          axial: s * bodyRatio + sf * 0.07,
          flex: Math.pow(s, flexExp) * 0.72 + sf * 0.18,
          appendage: 0,
          mode: 0,
        };
      },
      3
    );
  }

  /* -------------------- Paired Pectoral Fins -------------------- */
  const pecSt = sampleStation(0.24);
  const pecLen = isCatfish ? bodyL * 0.28 : isVeil ? bodyL * 0.25 : bodyL * 0.19;
  for (const side of [1, -1] as const) {
    const pRoots: THREE.Vector3[] = [];
    const pTips: THREE.Vector3[] = [];
    const pRays = 6;
    for (let r = 0; r < pRays; r++) {
      const rf = r / (pRays - 1);
      const rootY = pecSt.cy - pecSt.ryBot * (isCatfish ? 0.72 : 0.34 - rf * 0.22);
      const rootZ = pecSt.z - rf * bodyL * 0.055;
      pRoots.push(new THREE.Vector3(side * pecSt.rx * 0.88, rootY, rootZ));

      const flare = Math.sin((0.15 + rf * 0.78) * Math.PI);
      const outX = side * (pecSt.rx + pecLen * (isCatfish ? 0.95 : 0.72) * flare);
      const tipY = rootY - pecLen * (isCatfish ? 0.05 : 0.28 * (1 - rf * 0.5));
      const tipZ = rootZ - pecLen * (0.45 + rf * 0.42);
      pTips.push(new THREE.Vector3(outX, tipY, tipZ));
    }

    b.addSculptedFin(
      pRoots,
      pTips,
      new THREE.Vector3(0, 1, 0.25 * side),
      L * 0.003,
      UV_FISH_FIN,
      false,
      (_rf, sf) => ({
        axial: 0.24 * bodyRatio,
        flex: sf,
        appendage: side,
        mode: 1,
      }),
      2
    );
  }

  /* -------------------- Pelvic Feelers or Pelvic Fins -------------------- */
  if (mp.pelvicFeelers) {
    const pelSt = sampleStation(0.28);
    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * pelSt.rx * 0.35, pelSt.cy - pelSt.ryBot * 0.92, pelSt.z),
        new THREE.Vector3(side * pelSt.rx * 0.55, pelSt.cy - pelSt.ryBot - maxH * 0.38, pelSt.z - bodyL * 0.14),
        new THREE.Vector3(side * pelSt.rx * 0.65, pelSt.cy - pelSt.ryBot - maxH * 0.76, pelSt.z - bodyL * 0.36),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.008, L * 0.005, L * 0.0025],
        5,
        UV_FISH_FIN,
        (jf) => ({
          axial: 0.28 * bodyRatio + jf * 0.2,
          flex: jf * 0.85,
          appendage: side,
          mode: 1,
        })
      );
    }
  }

  /* -------------------- Barbels / Rostral Bristles -------------------- */
  if (mp.barbels) {
    const noseSt = sampleStation(0.03);
    const barbelPairs = mp.barbels === 'bristles' ? 3 : 1;
    for (let p = 0; p < barbelPairs; p++) {
      for (const side of [1, -1] as const) {
        const spread = 0.35 + p * 0.28;
        const bLen = L * (mp.barbels === 'cory' ? 0.085 : 0.055);
        const joints = [
          new THREE.Vector3(side * noseSt.rx * spread, noseSt.cy - noseSt.ryBot * 0.55, noseSt.z),
          new THREE.Vector3(
            side * (noseSt.rx * spread + bLen * 0.55),
            Math.max(0.002, noseSt.cy - noseSt.ryBot * 0.85 - bLen * 0.25),
            noseSt.z + bLen * 0.45
          ),
        ];
        b.addArticulatedLimb(joints, [L * 0.006, L * 0.0025], 5, UV_FISH_BODY, (jf) => ({
          axial: 0.02,
          flex: jf * 0.3,
          appendage: side,
          mode: 1,
        }));
      }
    }
  }

  /* -------------------- 3D Anatomical Protruding Eyes -------------------- */
  const eyeS = isCatfish ? 0.15 : isTall ? 0.14 : 0.13;
  const eyeSt = sampleStation(eyeS);
  const eyeRad = Math.min(maxH * (isTall ? 0.09 : 0.17), bodyL * 0.052);
  const eyeY = eyeSt.cy + eyeSt.ryTop * (isCatfish ? 0.42 : 0.18);
  for (const side of [1, -1] as const) {
    b.addEye(side * eyeSt.rx * 0.86, eyeY, eyeSt.z, eyeRad, side, UV_FISH_EYE, {
      axial: eyeS * bodyRatio,
      flex: Math.pow(eyeS, flexExp) * 0.72,
      appendage: 0,
      mode: 0,
    });
  }

  return b.build();
}

/* ============================================================================
 * 2. CARIDEAN SHRIMP ANATOMICAL ARCHETYPE SCULPTOR (11 Species)
 * ========================================================================== */

function buildShrimpGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;

  // Shrimp leg tips rest at y = 0; curved cephalothorax + 6 abdominal pleon somites arch above!
  const legClearance = L * 0.13;
  const zRostrum = L * 0.48;
  const zTelsonBase = -L * 0.38;
  const numStations = 18;
  const stations: LoftStation[] = [];

  for (let i = 0; i <= numStations; i++) {
    const s = i / numStations;
    const z = THREE.MathUtils.lerp(zRostrum, zTelsonBase, s);
    // Natural dorsal hump at abdominal somite 3 (s ~ 0.56)
    const archCurve = Math.sin(s * Math.PI) * L * 0.055;
    // Subtle somite ridges on abdomen (s > 0.36)
    const somiteRipple = s > 0.36 ? 1 + 0.06 * Math.sin((s - 0.36) * Math.PI * 12) : 1;

    let radius: number;
    if (s < 0.14) {
      // Serrated rostrum tapering forward
      radius = L * (0.015 + (s / 0.14) * 0.068);
    } else if (s < 0.42) {
      // Cylindrical cephalothorax carapace
      radius = L * 0.088;
    } else {
      // Tapering curved pleon abdomen
      const t = (s - 0.42) / 0.58;
      radius = L * (0.084 * (1 - t * 0.62)) * somiteRipple;
    }

    stations.push({
      z,
      cy: legClearance + L * 0.075 + archCurve - (s > 0.6 ? (s - 0.6) * L * 0.09 : 0),
      rx: radius * 0.84,
      ryTop: radius * 1.05,
      ryBot: radius * 0.88,
      axial: s,
    });
  }

  b.addLoftedBody(stations, 14, UV_SHRIMP_BODY, (axial) => ({
    axial,
    flex: axial > 0.38 ? Math.pow((axial - 0.38) / 0.62, 1.35) : 0,
    appendage: 0,
    mode: 2, // Shrimp abdominal pulse + startle ventral tail-curl!
  }));

  // 3-Blade Flared Uropod & Telson Tail Fan
  const tailSt = stations[stations.length - 1];
  const fanLen = L * 0.17;
  for (const blade of [-1, 0, 1] as const) {
    const roots = [
      new THREE.Vector3(blade * L * 0.012, tailSt.cy, tailSt.z),
      new THREE.Vector3(blade * L * 0.025, tailSt.cy - L * 0.006, tailSt.z - L * 0.01),
    ];
    const spreadX = blade * L * 0.085;
    const tips = [
      new THREE.Vector3(spreadX * 0.7, tailSt.cy - L * 0.03, tailSt.z - fanLen),
      new THREE.Vector3(spreadX * 1.15, tailSt.cy - L * 0.036, tailSt.z - fanLen * 0.92),
    ];
    b.addSculptedFin(
      roots,
      tips,
      new THREE.Vector3(0, 1, 0),
      L * 0.003,
      { u0: 0.78, u1: 0.9, v0: 0.15, v1: 0.85 },
      true,
      (_rf, sf) => ({
        axial: 0.92 + sf * 0.08,
        flex: 0.95 + sf * 0.35,
        appendage: blade,
        mode: 2,
      }),
      2
    );
  }

  // Stalked Compound Eyes
  const headSt = stations[3];
  for (const side of [1, -1] as const) {
    b.addEye(
      side * L * 0.068,
      headSt.cy + L * 0.022,
      headSt.z + L * 0.02,
      L * 0.026,
      side,
      UV_SHRIMP_EYE,
      { axial: 0.14, flex: 0, appendage: 0, mode: 2 }
    );
  }

  // 2 Pairs of Long Sweeping Curved Antennae (antennules forward + long swept-back antennae)
  for (const side of [1, -1] as const) {
    // Forward sensory antennules
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.03, headSt.cy, zRostrum - L * 0.05),
        new THREE.Vector3(side * L * 0.09, headSt.cy + L * 0.05, zRostrum + L * 0.14),
        new THREE.Vector3(side * L * 0.17, headSt.cy + L * 0.08, zRostrum + L * 0.28),
      ],
      [L * 0.006, L * 0.004, L * 0.002],
      5,
      UV_SHRIMP_BODY,
      (jf) => ({ axial: 0.05, flex: jf * 0.04 * L + jf * 0.5, appendage: side * 0.25, mode: 3 })
    );

    // Long graceful backward-sweeping antennae
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.042, headSt.cy - L * 0.01, zRostrum - L * 0.06),
        new THREE.Vector3(side * L * 0.16, headSt.cy + L * 0.07, zRostrum + L * 0.04),
        new THREE.Vector3(side * L * 0.24, headSt.cy + L * 0.11, -L * 0.16),
        new THREE.Vector3(side * L * 0.22, headSt.cy + L * 0.08, -L * 0.44),
      ],
      [L * 0.0065, L * 0.0045, L * 0.003, L * 0.0018],
      5,
      UV_SHRIMP_BODY,
      (jf) => ({ axial: 0.1, flex: jf * 0.7, appendage: side * 0.35, mode: 3 })
    );
  }

  // 5 Pairs of Articulated Grazing Pereiopods touching y = 0!
  for (let p = 0; p < 5; p++) {
    const legZ = L * (0.28 - p * 0.078);
    const legIdx = p + 1;
    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * L * 0.05, legClearance + L * 0.03, legZ),
        new THREE.Vector3(side * L * 0.115, legClearance * 0.65, legZ + (2 - p) * L * 0.015),
        new THREE.Vector3(side * L * 0.095, 0.002, legZ + (2.4 - p) * L * 0.025),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.011, L * 0.008, L * 0.0045],
        5,
        UV_SHRIMP_BODY,
        (jf) => ({
          axial: 0.22 + p * 0.05,
          flex: jf * L * 0.18,
          appendage: side * legIdx,
          mode: 3,
        })
      );
    }
  }

  return b.build();
}

/* ============================================================================
 * 3. FRESHWATER CRAB & DWARF CRAYFISH ARCHETYPE SCULPTORS
 * ========================================================================== */

function buildCrabGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength; // overall span
  const caraW = L * 0.34; // half-width of trapezoidal carapace
  const caraLen = L * 0.54;
  const bodyLift = L * 0.14;

  // Sculpted wide trapezoidal dorsal-ventral carapace (+Z front orbital margin -> -Z posterior rim)
  const stations: LoftStation[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(caraLen * 0.5, -caraLen * 0.5, s);
    // Trapezoidal crab carapace: widest across anterolateral margin (s ~ 0.28)
    const trap =
      s < 0.28
        ? 0.68 + 0.32 * Math.sin((s / 0.28) * (Math.PI * 0.5))
        : 1.0 - 0.32 * Math.pow((s - 0.28) / 0.72, 1.3);
    const dome = Math.sin(Math.pow(s, 0.75) * Math.PI);
    stations.push({
      z,
      cy: bodyLift,
      rx: caraW * Math.max(0.2, trap),
      ryTop: L * 0.13 * Math.max(0.22, dome),
      ryBot: L * 0.075 * Math.max(0.22, dome),
      axial: s,
    });
  }

  b.addLoftedBody(stations, 16, UV_CRAB_CARAPACE, (axial) => ({
    axial,
    flex: 0,
    appendage: 0,
    mode: 3,
  }));

  // Stalked Orbital Compound Eyes at front carapace margin (+Z)
  for (const side of [1, -1] as const) {
    const ex = side * caraW * 0.44;
    const ez = caraLen * 0.46;
    b.addArticulatedLimb(
      [
        new THREE.Vector3(ex, bodyLift + L * 0.03, ez),
        new THREE.Vector3(ex * 1.06, bodyLift + L * 0.095, ez + L * 0.025),
      ],
      [L * 0.018, L * 0.022],
      6,
      UV_CRAB_EYE,
      () => ({ axial: 0.05, flex: 0, appendage: 0, mode: 3 })
    );
  }

  // 8 Articulated 3-Jointed Walking Legs (4 per side: Coxa -> High Merus Knee -> Carpus -> Sharp Dactylus at y=0!)
  for (let leg = 0; leg < 4; leg++) {
    const legIdx = leg + 1;
    const zAttach = caraLen * (0.24 - leg * 0.18);
    const zSpread = caraLen * (0.34 - leg * 0.28);
    const spanScale = leg === 1 || leg === 2 ? 1.05 : 0.88;

    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * caraW * 0.86, bodyLift - L * 0.01, zAttach),
        new THREE.Vector3(side * (caraW + L * 0.18 * spanScale), bodyLift + L * 0.09, (zAttach + zSpread) * 0.5),
        new THREE.Vector3(side * (caraW + L * 0.31 * spanScale), bodyLift * 0.45, zSpread),
        new THREE.Vector3(side * (caraW + L * 0.34 * spanScale), 0.0, zSpread * 1.05),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.026, L * 0.028, L * 0.019, L * 0.008],
        6,
        UV_CRAB_LEG,
        (jf) => ({
          axial: 0.3 + leg * 0.15,
          flex: jf * L * 0.24,
          appendage: side * legIdx,
          mode: 3,
        })
      );
    }
  }

  // 2 Prominent Bright-Colored Chelipeds / Pincer Claws Held Forward (+Z)!
  for (const side of [1, -1] as const) {
    const shoulder = new THREE.Vector3(side * caraW * 0.72, bodyLift - L * 0.015, caraLen * 0.38);
    const elbow = new THREE.Vector3(side * (caraW + L * 0.12), bodyLift + L * 0.01, caraLen * 0.56);
    const palm = new THREE.Vector3(side * caraW * 0.76, bodyLift - L * 0.01, caraLen * 0.76);
    const lowerPincer = new THREE.Vector3(side * caraW * 0.36, bodyLift - L * 0.035, caraLen * 0.9);
    const upperPincer = new THREE.Vector3(side * caraW * 0.38, bodyLift + L * 0.035, caraLen * 0.89);

    b.addArticulatedLimb(
      [shoulder, elbow, palm, lowerPincer],
      [L * 0.032, L * 0.038, L * 0.056, L * 0.016],
      7,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.08, flex: jf * L * 0.06, appendage: side * 0.25, mode: 3 })
    );
    // Movable upper dactylus pincer finger
    b.addArticulatedLimb(
      [palm, upperPincer],
      [L * 0.036, L * 0.014],
      6,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.08, flex: jf * L * 0.08, appendage: side * 0.25, mode: 3 })
    );
  }

  return b.build();
}

function buildDwarfCrayfishGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const lift = L * 0.11;

  // Elongated lobster cephalothorax + segmented abdomen
  const stations: LoftStation[] = [];
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(L * 0.42, -L * 0.42, s);
    const rad =
      s < 0.12
        ? L * (0.02 + (s / 0.12) * 0.085)
        : s < 0.52
          ? L * 0.11
          : L * 0.1 * (1 - ((s - 0.52) / 0.48) * 0.5);
    stations.push({
      z,
      cy: lift + L * 0.06 - (s > 0.55 ? (s - 0.55) * L * 0.08 : 0),
      rx: rad * 1.05,
      ryTop: rad * 0.95,
      ryBot: rad * 0.8,
      axial: s,
    });
  }

  b.addLoftedBody(stations, 14, UV_CRAB_CARAPACE, (axial) => ({
    axial,
    flex: axial > 0.5 ? Math.pow((axial - 0.5) / 0.5, 1.3) * 0.7 : 0,
    appendage: 0,
    mode: 2,
  }));

  // Broad 5-blade Lobster Tail Fan
  const tail = stations[stations.length - 1];
  for (let blade = -2; blade <= 2; blade++) {
    const roots = [
      new THREE.Vector3(blade * L * 0.015, tail.cy, tail.z),
      new THREE.Vector3(blade * L * 0.025, tail.cy, tail.z - L * 0.01),
    ];
    const tips = [
      new THREE.Vector3(blade * L * 0.055, tail.cy - L * 0.02, tail.z - L * 0.14),
      new THREE.Vector3((blade + 0.45) * L * 0.055, tail.cy - L * 0.022, tail.z - L * 0.13),
    ];
    b.addSculptedFin(roots, tips, new THREE.Vector3(0, 1, 0), L * 0.004, UV_CRAB_CARAPACE, true, () => ({
      axial: 0.96,
      flex: 1.0,
      appendage: 0,
      mode: 2,
    }), 2);
  }

  // Prominent Forward-Reaching Tangerine Pincer Claws (+Z)
  for (const side of [1, -1] as const) {
    const sh = new THREE.Vector3(side * L * 0.09, lift + L * 0.04, L * 0.24);
    const el = new THREE.Vector3(side * L * 0.2, lift + L * 0.05, L * 0.38);
    const palm = new THREE.Vector3(side * L * 0.17, lift + L * 0.04, L * 0.54);
    const tip1 = new THREE.Vector3(side * L * 0.11, lift + L * 0.025, L * 0.68);
    const tip2 = new THREE.Vector3(side * L * 0.19, lift + L * 0.055, L * 0.67);
    b.addArticulatedLimb([sh, el, palm, tip1], [L * 0.026, L * 0.032, L * 0.048, L * 0.014], 7, UV_CRAB_CLAW, (jf) => ({
      axial: 0.1,
      flex: jf * L * 0.08,
      appendage: side * 0.25,
      mode: 3,
    }));
    b.addArticulatedLimb([palm, tip2], [L * 0.032, L * 0.012], 6, UV_CRAB_CLAW, (jf) => ({
      axial: 0.1,
      flex: jf * L * 0.09,
      appendage: side * 0.25,
      mode: 3,
    }));

    // Antennae + Eyes
    b.addEye(side * L * 0.06, lift + L * 0.09, L * 0.34, L * 0.024, side, UV_CRAB_EYE, {
      axial: 0.08,
      flex: 0,
      appendage: 0,
      mode: 3,
    });
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.04, lift + L * 0.06, L * 0.38),
        new THREE.Vector3(side * L * 0.18, lift + L * 0.12, L * 0.54),
        new THREE.Vector3(side * L * 0.28, lift + L * 0.14, L * 0.35),
      ],
      [L * 0.007, L * 0.004, L * 0.002],
      5,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.05, flex: jf * L * 0.12, appendage: side * 0.3, mode: 3 })
    );
  }

  // 8 Walking Legs touching y = 0
  for (let leg = 0; leg < 4; leg++) {
    const z0 = L * (0.14 - leg * 0.085);
    for (const side of [1, -1] as const) {
      b.addArticulatedLimb(
        [
          new THREE.Vector3(side * L * 0.09, lift + L * 0.02, z0),
          new THREE.Vector3(side * L * 0.21, lift + L * 0.04, z0 - L * 0.02),
          new THREE.Vector3(side * L * 0.23, 0.0, z0 - L * 0.03),
        ],
        [L * 0.018, L * 0.015, L * 0.007],
        5,
        UV_CRAB_LEG,
        (jf) => ({ axial: 0.25 + leg * 0.08, flex: jf * L * 0.2, appendage: side * (leg + 1), mode: 3 })
      );
    }
  }

  return b.build();
}

/* ============================================================================
 * 4. ORNAMENTAL SPIRAL SNAIL ARCHETYPE SCULPTOR (5 Malacological Variants!)
 * ========================================================================== */

function buildSnailGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const variant: SnailShellVariant = def.modelParams.shellVariant ?? 'dome';

  // 1) Soft Muscular Gliding Gastropod Foot flush at y = 0 (+Z head/tentacles -> -Z tapered tail)
  const footLen = variant === 'tower' ? L * 0.52 : L * 0.92;
  const footZFront = variant === 'tower' ? L * 0.46 : L * 0.48;
  const footZBack = footZFront - footLen;
  const footW = variant === 'planorbid' ? L * 0.18 : variant === 'limpet' ? L * 0.36 : L * 0.28;
  const footH = L * 0.11;

  const footStations: LoftStation[] = [];
  for (let i = 0; i <= 10; i++) {
    const s = i / 10;
    const z = THREE.MathUtils.lerp(footZFront, footZBack, s);
    const contour = Math.sin(Math.pow(s, 0.65) * Math.PI);
    footStations.push({
      z,
      cy: footH * 0.32 * Math.max(0.25, contour),
      rx: footW * Math.max(0.2, contour),
      ryTop: footH * 0.75 * Math.max(0.2, contour),
      ryBot: footH * 0.32 * Math.max(0.2, contour), // rests cleanly on y = 0!
      axial: s,
    });
  }

  b.addLoftedBody(footStations, 14, UV_SNAIL_FOOT, (axial, cosT) => ({
    axial,
    flex: cosT < 0.2 ? 0.45 : 0.15,
    appendage: 0,
    mode: 4,
  }));

  // 2) Twin Graceful Cephalic Sensory Tentacles at Anterior Head (+Z)
  const tentLen = variant === 'globose' ? L * 0.34 : L * 0.22;
  for (const side of [1, -1] as const) {
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * footW * 0.35, footH * 0.58, footZFront - L * 0.06),
        new THREE.Vector3(side * (footW * 0.65 + tentLen * 0.35), footH * 0.95 + tentLen * 0.22, footZFront + tentLen * 0.45),
        new THREE.Vector3(side * (footW * 0.85 + tentLen * 0.65), footH * 1.05 + tentLen * 0.32, footZFront + tentLen * 0.78),
      ],
      [L * 0.018, L * 0.011, L * 0.005],
      5,
      UV_SNAIL_FOOT,
      (jf) => ({ axial: 0.05, flex: jf * 0.85, appendage: side, mode: 4 })
    );
  }

  // 3) True 3D Logarithmic Helicoid / Planorbid Spiral Shell
  const centers: THREE.Vector3[] = [];
  const radiiU: number[] = [];
  const radiiV: number[] = [];
  const hornAnchors: { pos: THREE.Vector3; dir: THREE.Vector3; size: number }[] = [];

  if (variant === 'planorbid') {
    // Upright flat bilateral ramshorn discoidal logarithmic spiral in Y-Z plane!
    const turns = 2.65;
    const steps = 64;
    const maxR = L * 0.42;
    const centerY = footH * 0.65 + maxR * 0.92;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.08 + 0.92 * Math.pow(t, 1.45);
      const rOrbit = maxR * 0.68 * grow;
      const tubeR = maxR * 0.32 * grow;
      centers.push(new THREE.Vector3(0, centerY + Math.sin(theta) * rOrbit, -L * 0.04 + Math.cos(theta) * rOrbit));
      radiiU.push(tubeR * 0.76);
      radiiV.push(tubeR * 1.02);
    }
  } else if (variant === 'tower') {
    // Elongated 6-whorl high-spire conical turret shell (Orange Rabbit Snail 橙兔螺!)
    // Spire points backward (-Z) and slightly upward (+Y) behind the bright orange snout/foot
    const turns = 5.5;
    const steps = 84;
    const shellLen = L * 0.78;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps; // 0 = rear spire apex (-Z), 1 = wide front aperture
      const theta = t * turns * Math.PI * 2;
      const grow = 0.06 + 0.94 * Math.pow(t, 1.12);
      const whorlR = L * 0.145 * grow;
      const axialZ = THREE.MathUtils.lerp(-L * 0.52, L * 0.26, t);
      const baseAxisY = THREE.MathUtils.lerp(L * 0.11, L * 0.16, t);
      centers.push(
        new THREE.Vector3(
          Math.cos(theta) * whorlR * 0.58,
          baseAxisY + Math.sin(theta) * whorlR * 0.58,
          axialZ
        )
      );
      radiiU.push(whorlR * 0.78);
      radiiV.push(whorlR * 0.82);
    }
  } else if (variant === 'limpet') {
    // Flattened turtle-like oval Abalone Nerite dome hugging close to the wall/rock
    const turns = 1.45;
    const steps = 44;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.14 + 0.86 * Math.pow(t, 1.35);
      const rOrbit = L * 0.16 * grow;
      centers.push(
        new THREE.Vector3(
          Math.cos(theta) * rOrbit * 0.75,
          footH * 0.55 + L * 0.11 * grow,
          -L * 0.16 + Math.sin(theta) * rOrbit * 1.15
        )
      );
      radiiU.push(L * 0.36 * grow);
      radiiV.push(L * 0.17 * grow);
    }
  } else {
    // 'dome' (Zebra/Onion Nerite), 'horned' (Horned Bumblebee Nerite), or 'globose' (Golden Mystery Snail)
    const isGlobose = variant === 'globose';
    const turns = isGlobose ? 3.2 : 2.15;
    const steps = isGlobose ? 72 : 56;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps; // 0 = spire apex, 1 = body whorl aperture over foot
      const theta = t * turns * Math.PI * 2;
      const grow = 0.08 + 0.92 * Math.pow(t, isGlobose ? 1.35 : 1.55);
      const rOrbit = L * (isGlobose ? 0.21 : 0.18) * grow;
      const spireBackZ = THREE.MathUtils.lerp(isGlobose ? -L * 0.34 : -L * 0.22, L * 0.04, t);
      const spireUpY = THREE.MathUtils.lerp(L * (isGlobose ? 0.36 : 0.26), footH * 0.65 + L * 0.19, t);
      const spireSideX = isGlobose ? (1 - t) * L * 0.1 : (1 - t) * L * 0.07;

      const pos = new THREE.Vector3(
        spireSideX + Math.cos(theta) * rOrbit,
        spireUpY + Math.sin(theta) * rOrbit * 0.55,
        spireBackZ + Math.sin(theta) * rOrbit * 0.85
      );
      const tubeU = L * (isGlobose ? 0.25 : 0.29) * grow;
      const tubeV = L * (isGlobose ? 0.26 : 0.27) * grow;
      centers.push(pos);
      radiiU.push(tubeU);
      radiiV.push(tubeV);

      // Collect 7 radially projecting calcified thorny horn anchors on outer whorl of Horned Nerite!
      if (variant === 'horned' && i > steps * 0.42 && i % 5 === 0) {
        const outDir = new THREE.Vector3(Math.cos(theta), 0.72, Math.sin(theta)).normalize();
        hornAnchors.push({
          pos: pos.clone().addScaledVector(outDir, tubeU * 0.78),
          dir: outDir,
          size: L * 0.19 * grow,
        });
      }
    }
  }

  b.addSpiralShellTube(centers, radiiU, radiiV, 16, UV_SNAIL_SHELL, {
    axial: 0.5,
    flex: 0,
    appendage: 0,
    mode: 4,
  });

  // Extrude 3D thorny calcified horn spikes for Horned Bumblebee Nerite (蜜蜂角螺)!
  for (const h of hornAnchors) {
    const tip = h.pos.clone().addScaledVector(h.dir, h.size);
    b.addArticulatedLimb(
      [h.pos, tip],
      [h.size * 0.26, h.size * 0.03],
      6,
      { u0: 0.1, u1: 0.2, v0: 0.3, v1: 0.5 },
      () => ({ axial: 0.5, flex: 0, appendage: 0, mode: 4 })
    );
  }

  return b.build();
}

/* ============================================================================
 * 5. AQUATIC DWARF FROG ANATOMICAL ARCHETYPE SCULPTOR (非洲迷你水蛙)
 * ========================================================================== */

function buildAquaticFrogGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const torsoL = L * 0.58;
  const lift = L * 0.075;

  // Streamlined flattened pear-shaped amphibian torso (+Z pointed snout -> -Z urostyle hip)
  const stations: LoftStation[] = [];
  for (let i = 0; i <= 12; i++) {
    const s = i / 12;
    const z = THREE.MathUtils.lerp(torsoL * 0.55, -torsoL * 0.45, s);
    const pear = Math.sin(Math.pow(s, 0.58) * Math.PI);
    stations.push({
      z,
      cy: lift,
      rx: L * 0.18 * Math.max(0.18, pear),
      ryTop: L * 0.095 * Math.max(0.18, pear),
      ryBot: L * 0.068 * Math.max(0.18, pear),
      axial: s,
    });
  }

  b.addLoftedBody(stations, 14, UV_FISH_BODY, (axial) => ({
    axial,
    flex: (1 - axial) * 0.35,
    appendage: 0,
    mode: 5,
  }));

  // Dorsolateral eyes near pointed snout
  for (const side of [1, -1] as const) {
    b.addEye(side * L * 0.085, lift + L * 0.055, torsoL * 0.36, L * 0.032, side, UV_FISH_EYE, {
      axial: 0.14,
      flex: 0,
      appendage: 0,
      mode: 5,
    });

    // Splayed Forelimbs (+Z shoulders -> elbows -> 4-fingered hands)
    const sh = new THREE.Vector3(side * L * 0.13, lift - L * 0.01, torsoL * 0.18);
    const el = new THREE.Vector3(side * L * 0.24, lift - L * 0.03, torsoL * 0.28);
    const hand = new THREE.Vector3(side * L * 0.21, 0.005, torsoL * 0.42);
    b.addArticulatedLimb([sh, el, hand], [L * 0.028, L * 0.022, L * 0.024], 6, UV_FISH_BODY, (jf) => ({
      axial: 0.25,
      flex: jf * 0.4,
      appendage: side * 1.0,
      mode: 5,
    }));

    // Muscular Flexed Hind Legs + Webbed Swimming Feet!
    const hip = new THREE.Vector3(side * L * 0.11, lift - L * 0.005, -torsoL * 0.38);
    const knee = new THREE.Vector3(side * L * 0.28, lift + L * 0.01, -torsoL * 0.16);
    const ankle = new THREE.Vector3(side * L * 0.19, lift * 0.45, -torsoL * 0.56);
    const footTip = new THREE.Vector3(side * L * 0.27, 0.004, -torsoL * 0.82);

    b.addArticulatedLimb(
      [hip, knee, ankle, footTip],
      [L * 0.044, L * 0.036, L * 0.024, L * 0.015],
      7,
      UV_FISH_BODY,
      (jf) => ({
        axial: 0.85,
        flex: jf,
        appendage: side * 2.0, // > 1.5 triggers synchronous frog-kick extension in GPU shader!
        mode: 5,
      })
    );

    // Webbed hind foot fan between ankle and 4 splayed toes
    const fRoots: THREE.Vector3[] = [];
    const fTips: THREE.Vector3[] = [];
    for (let t = 0; t < 4; t++) {
      const tf = t / 3;
      fRoots.push(ankle.clone());
      fTips.push(
        new THREE.Vector3(
          side * L * (0.17 + tf * 0.16),
          0.004,
          -torsoL * (0.86 - Math.abs(tf - 0.5) * 0.14)
        )
      );
    }
    b.addSculptedFin(
      fRoots,
      fTips,
      new THREE.Vector3(0, 1, 0),
      L * 0.004,
      UV_FISH_BODY,
      true,
      (_rf, sf) => ({
        axial: 0.95,
        flex: 0.72 + sf * 0.28,
        appendage: side * 2.0,
        mode: 5,
      }),
      2
    );
  }

  return b.build();
}

/* ============================================================================
 * 6. GPU VERTEX ANIMATION SHADER INJECTION (60+ Creatures at 60 FPS!)
 * ========================================================================== */

const FAUNA_VERTEX_PARS = /* glsl */ `
attribute vec4 aAnimMeta;
attribute vec4 aInstanceAnim;
uniform float uBodyLen;
uniform float uWaveFreq;

vec3 applyFaunaDeformation(vec3 p) {
  float axial = aAnimMeta.x;
  float flex = aAnimMeta.y;
  float appId = aAnimMeta.z;
  float mode = aAnimMeta.w;

  float phase = aInstanceAnim.x;
  float amp = aInstanceAnim.y;
  float special = aInstanceAnim.z;

  if (mode < 0.5) {
    // Mode 0: Fish lateral S-wave undulation + turn spine curvature
    float wave = sin(phase - axial * uWaveFreq) * amp * flex;
    float turnBend = special * flex * flex * uBodyLen * 0.35;
    p.x += wave + turnBend;
  } else if (mode < 1.5) {
    // Mode 1: Paired pectoral fins / pelvic feelers / barbels
    float trunkWave = sin(phase - axial * uWaveFreq) * amp * (axial * axial * 0.72);
    float side = appId >= 0.0 ? 1.0 : -1.0;
    float flutter = sin(phase * 1.35 + side * 0.9) * (uBodyLen * 0.032 + amp * 0.32) * flex;
    p.x += trunkWave + side * flutter;
    p.z -= abs(flutter) * 0.35;
  } else if (mode < 2.5) {
    // Mode 2: Shrimp / Crayfish segmented pleon + rapid startle tail-flick curl!
    float curl = clamp(special, 0.0, 1.0) * flex;
    p.y -= curl * uBodyLen * 0.28;
    p.z += curl * curl * uBodyLen * 0.34;
    p.x += sin(phase - axial * 4.2) * amp * flex * 0.22;
  } else if (mode < 3.5) {
    // Mode 3: Crab / Crayfish / Shrimp articulated walking legs & antennae
    float side = appId >= 0.0 ? 1.0 : -1.0;
    float idx = abs(appId);
    if (idx > 0.01 && idx < 0.6) {
      // Sweeping sensory antennae / chelae posture
      p.x += sin(phase * 0.65 + side * 1.4) * flex * 0.14;
      p.y += cos(phase * 0.5 + idx * 4.0) * flex * 0.1 + special * flex * 0.35;
    } else if (idx >= 0.6) {
      // Alternating tetrapod / metachronal leg-stepping gait
      float cycle = phase + idx * 2.356 + (side < 0.0 ? 3.14159 : 0.0);
      float swing = sin(cycle) * amp * flex;
      float lift = max(0.0, cos(cycle)) * amp * flex * 0.72;
      p.z += swing * 0.52;
      p.x += side * swing * 0.48;
      p.y += lift;
    }
  } else if (mode < 4.5) {
    // Mode 4: Ornamental Snail soft muscular foot wave & sensory tentacles
    if (abs(appId) > 0.5) {
      float side = appId >= 0.0 ? 1.0 : -1.0;
      p.x += sin(phase * 0.8 + side * 1.2) * uBodyLen * 0.045 * flex;
      p.y += cos(phase * 0.65 + side) * uBodyLen * 0.03 * flex;
    } else if (flex > 0.01) {
      p.y += sin(phase * 1.4 - axial * 9.0) * amp * flex * 0.18;
    }
  } else {
    // Mode 5: Aquatic Dwarf Frog synchronous hind-leg kick & breathing
    if (abs(appId) > 1.5) {
      float side = appId >= 0.0 ? 1.0 : -1.0;
      float kick = clamp(special, 0.0, 1.0) * flex;
      p.z -= kick * uBodyLen * 0.44;
      p.x -= side * kick * uBodyLen * 0.14;
      p.y += sin(phase) * amp * flex * 0.08;
    } else {
      p.y += sin(phase * 0.7) * flex * uBodyLen * 0.02;
    }
  }
  return p;
}
`;

function injectFaunaVertexShader(
  material: THREE.Material,
  cacheKey: string,
  bodyLength: number,
  waveFreq: number
): void {
  material.customProgramCacheKey = () => cacheKey;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uBodyLen = { value: bodyLength };
    shader.uniforms.uWaveFreq = { value: waveFreq };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FAUNA_VERTEX_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\ntransformed = applyFaunaDeformation(transformed);`
      );
  };
}

export function getSpeciesRenderAsset(speciesId: string): SpeciesRenderAsset {
  const def = getFaunaSpeciesDef(speciesId);
  if (!def) {
    throw new Error(`Unknown fauna species: ${speciesId}`);
  }

  const cached = assetCache.get(def.id);
  if (cached) return cached;

  // 1) Build anatomical 3D geometry
  let geometry: THREE.BufferGeometry;
  switch (def.archetype) {
    case 'caridean_shrimp':
      geometry = buildShrimpGeometry(def);
      break;
    case 'freshwater_crab':
      geometry = buildCrabGeometry(def);
      break;
    case 'dwarf_crayfish':
      geometry = buildDwarfCrayfishGeometry(def);
      break;
    case 'spiral_snail':
      geometry = buildSnailGeometry(def);
      break;
    case 'aquatic_frog':
      geometry = buildAquaticFrogGeometry(def);
      break;
    default:
      geometry = buildFishGeometry(def);
      break;
  }

  // 2) Build PBR material + procedural textures
  const tex = getSpeciesTextures(def.id);
  const mp = def.modelParams;
  const transmission = mp.transmission ?? 0;

  const material = new THREE.MeshPhysicalMaterial({
    map: tex.map,
    roughnessMap: tex.roughnessMap,
    metalness: mp.metalness ?? 0.35,
    roughness: mp.roughness ?? 0.24,
    clearcoat: mp.clearcoat ?? (def.category === 'fish' ? 0.55 : 0.85),
    clearcoatRoughness: 0.14,
    iridescence: mp.iridescence ?? (def.category === 'fish' ? 0.5 : 0.15),
    iridescenceIOR: 1.33,
    envMapIntensity: 1.25,
  });

  if (transmission > 0.02) {
    // Keep transmission = 0 so Three.js never triggers a costly full-scene renderTransmissionPass;
    // render glossy translucent chitin/glass/shells via alpha + clearcoat + iridescence at 60 FPS!
    material.transmission = 0;
    material.transparent = true;
    material.opacity = THREE.MathUtils.clamp(1.0 - transmission * 0.58, 0.38, 0.94);
  }

  if (tex.emissiveMap) {
    material.emissive = new THREE.Color('#ffffff');
    material.emissiveMap = tex.emissiveMap;
    material.emissiveIntensity = 0.58;
  }

  const waveFreq =
    def.archetype === 'eel_loach' ? 10.5 : def.archetype === 'veil_fantail_fish' ? 4.3 : 5.4;

  injectFaunaVertexShader(material, `fauna_phys_${def.id}`, def.bodyLength, waveFreq);

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  injectFaunaVertexShader(depthMaterial, `fauna_depth_${def.id}`, def.bodyLength, waveFreq);

  const asset: SpeciesRenderAsset = {
    speciesId: def.id,
    geometry,
    material,
    depthMaterial,
  };

  assetCache.set(def.id, asset);
  return asset;
}

export function disposeSpeciesRenderAssets(): void {
  for (const asset of assetCache.values()) {
    asset.geometry.dispose();
    asset.material.dispose();
    asset.depthMaterial.dispose();
  }
  assetCache.clear();
}
