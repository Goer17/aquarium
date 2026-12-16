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
  /** Optional cross-section sculpting modifiers for close-up anatomical fidelity */
  dorsalPinch?: number;
  ventralPinch?: number;
  gillIndent?: number;
  mouthCleft?: number;
  pleuronSkirt?: number;
  carapaceRim?: number;
  shade?: number;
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
   * Builds a high-smoothness closed anatomical lofted body along decreasing Z (+Z head -> -Z tail),
   * supporting hydrofoil dorsal/ventral keel pinching, gill operculum slits, jaw clefts,
   * shrimp abdominal pleura skirts, and crab anterolateral carapace rims.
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

        // Hydrofoil cross-section: muscular mid-upper epaxial flank, gently keeled dorsal/ventral ridges
        let widthMod = 1.0;
        if (cosT > 0) {
          widthMod *= 1.0 - dPinch * Math.pow(cosT, 2.2) + dPinch * 0.14 * Math.sin(cosT * Math.PI);
        } else {
          widthMod *= 1.0 - vPinch * Math.pow(-cosT, 2.0);
        }

        // Opercular gill-cover slit indentation on lateral cheeks
        let shade = baseShade;
        if (gillIndent !== 0) {
          const gillMask = Math.pow(absSin, 1.4) * Math.max(0, 1 - Math.abs(cosT + 0.12) * 1.35);
          widthMod *= 1 + gillIndent * gillMask;
          if (gillIndent < 0) {
            shade *= 1 + gillIndent * gillMask * 0.85;
          }
        }

        // Subtle terminal mouth / jaw commissure groove near snout midline
        let yOffset = 0;
        if (mouthCleft > 0) {
          const cleftMask = Math.exp(-Math.pow((cosT + 0.08) * 5.5, 2));
          widthMod *= 1 - mouthCleft * 0.28 * cleftMask;
          shade *= 1 - mouthCleft * 0.32 * cleftMask;
        }

        // Caridean shrimp overlapping ventro-lateral abdominal pleura plates!
        if (pleuron > 0 && cosT < 0.15) {
          const skirtMask = Math.sin(Math.max(0, Math.min(1, (0.15 - cosT) / 1.15)) * Math.PI);
          widthMod *= 1 + pleuron * 0.26 * skirtMask * absSin;
          yOffset -= pleuron * st.ryBot * 0.32 * Math.pow(absSin, 1.3) * Math.max(0, -cosT);
        }

        // Crab crisp anterolateral carapace shelf rim & dorsal cardiac H-groove
        if (caraRim > 0) {
          const rimMask = Math.exp(-Math.pow(cosT * 3.4, 2)) * absSin;
          widthMod *= 1 + caraRim * 0.14 * rimMask;
          if (cosT > 0.55) {
            const groove = Math.sin(absSin * Math.PI * 2.2) * caraRim * 0.06;
            yOffset -= st.ryTop * Math.max(0, groove);
            shade *= 1 - Math.max(0, groove) * 1.4;
          }
        }

        const x = sinT * st.rx * widthMod;
        const y = st.cy + (cosT >= 0 ? cosT * st.ryTop : cosT * st.ryBot) + yOffset;
        const v = uvRect.v0 + (0.5 + 0.5 * cosT) * (uvRect.v1 - uvRect.v0);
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

    // Smooth rounded anterior nose dome cap (+Z)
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

    // Posterior peduncle cap (-Z)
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
    spanSegs = 5,
    mids?: THREE.Vector3[],
    rayCountVisual = 14,
    scallopDepth = 0.045
  ): void {
    const rayCount = Math.min(roots.length, tips.length);
    if (rayCount < 2) return;
    const norm = faceNormal.clone().normalize();
    const tmpPt = new THREE.Vector3();
    const tmpMid = new THREE.Vector3();

    for (const side of [1, -1] as const) {
      const sideNormal = norm.clone().multiplyScalar(side);
      const startIdx = this.positions.length / 3;
      const cols = spanSegs + 1;

      for (let r = 0; r < rayCount; r++) {
        const rayFrac = r / (rayCount - 1);
        const root = roots[r];
        const tip = tips[r];
        if (mids && mids[r]) {
          tmpMid.copy(mids[r]);
        } else {
          // Natural graceful hydrofoil arch along each fin ray
          tmpMid.lerpVectors(root, tip, 0.52);
          tmpMid.z += (root.z - tip.z) * 0.12;
        }

        // Fine radial bony fin-ray corrugation & scalloped inter-ray web margin
        const rayWave = Math.cos(rayFrac * Math.PI * rayCountVisual * 2);
        const rayRidge = 0.5 + 0.5 * rayWave; // 1.0 on bony fin ray, 0.0 in inter-ray membrane
        const edgeEnv = Math.sin(Math.PI * (0.08 + 0.84 * rayFrac));

        for (let s = 0; s <= spanSegs; s++) {
          const rawSpan = s / spanSegs;
          // Scallop inter-ray membrane slightly inward near outer fin margin!
          const scallop = 1 - scallopDepth * (1 - rayRidge) * Math.pow(rawSpan, 2.2);
          const spanFrac = rawSpan * scallop;

          quadBezierVec3(root, tmpMid, tip, spanFrac, tmpPt);

          // 3D fin-ray ridge relief on both faces so specular highlights catch every fin ray!
          const rayRelief = 0.58 + 0.72 * rayRidge;
          const thick = rootHalfThick * (1 - 0.8 * rawSpan) * edgeEnv * rayRelief;
          tmpPt.addScaledVector(norm, side * thick);

          const u = uvHorizontal
            ? uvRect.u0 + rawSpan * (uvRect.u1 - uvRect.u0)
            : uvRect.u0 + rayFrac * (uvRect.u1 - uvRect.u0);
          const v = uvHorizontal
            ? uvRect.v1 - rayFrac * (uvRect.v1 - uvRect.v0)
            : uvRect.v0 + rawSpan * (uvRect.v1 - uvRect.v0);

          // Crisp cartilaginous ray highlight vs delicate translucent membrane shading
          const shade = THREE.MathUtils.lerp(0.86, 1.04, rayRidge) * (1 - 0.06 * rawSpan);

          this.addVertex(tmpPt.x, tmpPt.y, tmpPt.z, u, v, metaFn(rayFrac, rawSpan, tmpPt), shade);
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
   * Builds a high-smoothness 3D protruding anatomical eye with orbital socket rim & convex glossy cornea.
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
    const rings = 8;
    const segs = 16;
    const base = this.positions.length / 3;
    const uMid = (uvRect.u0 + uvRect.u1) * 0.5;
    const vMid = (uvRect.v0 + uvRect.v1) * 0.5;
    const uRad = (uvRect.u1 - uvRect.u0) * 0.48;
    const vRad = (uvRect.v1 - uvRect.v0) * 0.48;

    for (let r = 0; r <= rings; r++) {
      const rf = r / rings;
      const phi = rf * (Math.PI * 0.54); // full convex cornea + subtle socket tuck
      const sinP = Math.sin(phi);
      const cosP = Math.cos(phi);
      // Slight orbital ring ridge at outer perimeter (rf ~ 0.92)
      const rim = rf > 0.82 ? 1 + 0.06 * Math.sin(((rf - 0.82) / 0.18) * Math.PI) : 1;
      const shade = rf > 0.88 ? 0.82 : 1.03;

      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        const dz = Math.cos(theta) * sinP * rim;
        const dy = Math.sin(theta) * sinP * rim;
        const dx = sideSign * cosP * 0.84;
        const u = uMid - Math.cos(theta) * sinP * uRad;
        const v = vMid + Math.sin(theta) * sinP * vRad;
        this.addVertex(
          cx + dx * radius,
          cy + dy * radius,
          cz + dz * radius,
          u,
          v,
          meta,
          shade
        );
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
   * Builds a multi-jointed 3D articulated tubular appendage with subtle joint-ring shading
   * and optional flattened oval cross-section (`flattenRatio`).
   */
  addArticulatedLimb(
    joints: THREE.Vector3[],
    radii: number[],
    radialSegs: number,
    uvRect: UVRect,
    metaFn: (jointFrac: number, pt: THREE.Vector3) => AnimMeta,
    flattenRatio = 1.0,
    jointShading = false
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
      if (i < joints.length - 1 && i > 0) {
        tangent.subVectors(joints[i + 1], joints[i - 1]);
      } else if (i < joints.length - 1) {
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
      const shade = jointShading && i > 0 && i < joints.length - 1 ? 0.88 : 1.0;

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

    // Smooth pointed distal tip cap
    const lastIdx = joints.length - 1;
    const tipRing = base + lastIdx * stride;
    const tipPt = joints[lastIdx].clone().addScaledVector(tangent, radii[lastIdx] * 0.7);
    const tipCenter = this.addVertex(
      tipPt.x,
      tipPt.y,
      tipPt.z,
      uvRect.u1,
      (uvRect.v0 + uvRect.v1) * 0.5,
      metaFn(1, tipPt),
      0.96
    );
    for (let j = 0; j < radialSegs; j++) {
      this.indices.push(tipCenter, tipRing + j + 1, tipRing + j);
    }
  }

  /**
   * Sweeps an elliptical malacological whorl tube along a high-segment 3D logarithmic spiral curve
   * with crisp suture grooves, optional axial growth ribs, and flared peristome aperture lip.
   */
  addSpiralShellTube(
    centers: THREE.Vector3[],
    radiiU: number[],
    radiiV: number[],
    radialSegs: number,
    uvRect: UVRect,
    meta: AnimMeta,
    axialRibStrength = 0.015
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
      if (i < n - 1 && i > 0) T.subVectors(centers[i + 1], centers[i - 1]);
      else if (i < n - 1) T.subVectors(centers[i + 1], centers[i]);
      else T.subVectors(centers[i], centers[i - 1]);
      if (T.lengthSq() < 1e-10) T.set(0, 0, 1);
      T.normalize();

      const ref = Math.abs(T.dot(upRef)) > 0.92 ? altRef : upRef;
      U.crossVectors(ref, T).normalize();
      V.crossVectors(T, U).normalize();

      const frac = i / (n - 1);
      // Subtle flared peristome lip right at the shell aperture (frac > 0.95)
      const lipFlare = frac > 0.95 ? 1 + 0.055 * Math.sin(((frac - 0.95) / 0.05) * Math.PI) : 1;
      // Fine transverse growth ribs along spiral whorls
      const ribWave = Math.sin(frac * Math.PI * 56);
      const ribScale = 1 + axialRibStrength * ribWave;

      const ru = radiiU[i] * lipFlare * ribScale;
      const rv = radiiV[i] * lipFlare * ribScale;
      const u = uvRect.u0 + frac * (uvRect.u1 - uvRect.u0);

      for (let j = 0; j <= radialSegs; j++) {
        const phi = (j / radialSegs) * Math.PI * 2;
        const cp = Math.cos(phi);
        const sp = Math.sin(phi);
        // Sculpted whorl shoulder & suture indentation
        const sutureDip = Math.pow(Math.max(0, -cp), 2.4) * 0.1;
        const suture = 1 - sutureDip + 0.022 * Math.cos(phi * 2);
        const px = centers[i].x + (cp * ru * U.x + sp * rv * V.x) * suture;
        // Shell aperture rests cleanly above the flat pedal sole (y >= 0.004), never below the foot!
        const py = Math.max(0.004, centers[i].y + (cp * ru * U.y + sp * rv * V.y) * suture);
        const pz = centers[i].z + (cp * ru * U.z + sp * rv * V.z) * suture;
        const v = uvRect.v0 + (j / radialSegs) * (uvRect.v1 - uvRect.v0);
        const shade = (1 - sutureDip * 1.1) * (1 + axialRibStrength * 1.2 * ribWave);
        this.addVertex(px, py, pz, u, v, meta, shade);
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
  const hasAdiposeFin =
    def.subcategory === '灯鱼群游' && def.id !== 'glass_fish'
      ? true
      : isCatfish && def.id !== 'golden_algae_eater';

  const depthRatio = mp.depthRatio ?? (isDiamond ? 0.42 : isTall ? 0.78 : isEel ? 0.11 : 0.26);
  const widthRatio = mp.widthRatio ?? (isCatfish ? 0.22 : isEel ? 0.1 : 0.14);
  const tailFork = mp.tailFork ?? 0.35;
  const finScale = mp.finScale ?? 1.0;

  const bodyRatio = isVeil ? 0.62 : isEel ? 0.88 : 0.77;
  const bodyL = L * bodyRatio;
  const zNose = bodyL * 0.52;
  const zPeduncle = -bodyL * 0.48;

  const maxH = bodyL * depthRatio;
  const maxW = bodyL * widthRatio * 0.5;
  const benthicLift = isCatfish || isEel ? maxH * 0.38 : 0;

  // High longitudinal smoothness (32..38 stations) & 24 radial segments for silky close-up contours
  const numStations = isEel ? 38 : 32;
  const stations: LoftStation[] = [];

  for (let i = 0; i <= numStations; i++) {
    const s = i / numStations; // 0 = nose (+Z), 1 = caudal peduncle (-Z)
    const z = THREE.MathUtils.lerp(zNose, zPeduncle, s);

    let profileTop: number;
    let profileBot: number;
    let profileW: number;

    if (isEel) {
      const env = Math.sin(Math.pow(s, 0.45) * Math.PI * 0.94);
      const ribbon = s < 0.82 ? Math.min(1, 0.32 + s * 2.8) : 1 - (s - 0.82) * 3.2;
      const h = Math.max(0.16, Math.min(1, env * 0.3 + ribbon * 0.75));
      profileTop = maxH * 0.62 * h;
      profileBot = maxH * 0.36 * h;
      profileW = maxW * h;
    } else if (isCatfish) {
      // Arched armored nape + flattened ventral oral-sucker/cory belly + sleek peduncle
      const archBack = Math.sin(Math.pow(s, 0.54) * Math.PI);
      const peduncleMin = maxH * 0.13;
      profileTop = Math.max(peduncleMin * 0.58, maxH * 0.68 * archBack);
      profileBot = Math.max(peduncleMin * 0.36, maxH * 0.27 * Math.sin(Math.pow(s, 0.72) * Math.PI));
      const headSwell = Math.sin(Math.pow(s, 0.48) * Math.PI);
      profileW = Math.max(maxW * 0.2, maxW * headSwell);
    } else if (isTall) {
      // Noble Discus / Angelfish compressed discoid body with distinct brow & nape arch
      const disc = Math.sin(Math.pow(s, 0.7) * Math.PI);
      const ped = maxH * 0.11;
      const brow = def.id === 'koi_angelfish' && s < 0.24 ? 1 - 0.08 * Math.sin((s / 0.24) * Math.PI) : 1;
      profileTop = Math.max(ped * 0.5, maxH * 0.52 * Math.pow(disc, 0.82) * brow);
      profileBot = Math.max(ped * 0.5, maxH * 0.5 * Math.pow(disc, 0.85));
      profileW = Math.max(maxW * 0.18, maxW * Math.sin(Math.pow(s, 0.6) * Math.PI));
    } else if (isDiamond) {
      // High-backed laterally compressed rhomboid (Tiger Barb, Rasbora, Rosy Tetra, Gourami, Ram)
      const peakS =
        s < 0.38
          ? Math.sin((s / 0.38) * (Math.PI * 0.5))
          : Math.cos(((s - 0.38) / 0.62) * (Math.PI * 0.45));
      const napeConcavity = s > 0.08 && s < 0.24 ? 1 - 0.045 * Math.sin(((s - 0.08) / 0.16) * Math.PI) : 1;
      const shape = Math.max(0.16, peakS * napeConcavity);
      profileTop = maxH * 0.56 * shape;
      profileBot = maxH * 0.46 * Math.max(0.16, Math.sin(Math.pow(s, 0.66) * Math.PI));
      profileW = Math.max(maxW * 0.18, maxW * Math.sin(Math.pow(s, 0.58) * Math.PI));
    } else {
      // Sleek fusiform torpedo hydrofoil with subtle snout taper & narrow caudal peduncle
      const hydro = Math.sin(Math.pow(s, 0.6) * Math.PI);
      const ped = 0.19;
      const env = ped * s + (1 - ped * s) * hydro;
      // Subtle caudal fin base flare right at s > 0.93
      const pedFlare = s > 0.93 ? 1 + ((s - 0.93) / 0.07) * 0.16 : 1;
      profileTop = maxH * 0.5 * Math.max(0.15, env) * pedFlare;
      profileBot = maxH * 0.52 * Math.max(0.15, Math.sin(Math.pow(s, 0.64) * Math.PI)) * pedFlare;
      profileW = Math.max(maxW * 0.17, maxW * Math.sin(Math.pow(s, 0.56) * Math.PI));
    }

    // Sculpted 3D gill operculum swell (s ~ 0.18) -> branchial gill slit indent (s ~ 0.215)
    let gillIndent = 0;
    if (s > 0.14 && s < 0.205) {
      gillIndent = 0.085 * Math.sin(((s - 0.14) / 0.065) * Math.PI);
    } else if (s >= 0.205 && s < 0.245) {
      gillIndent = -0.115 * Math.sin(((s - 0.205) / 0.04) * Math.PI);
    }

    // Subtle terminal snout / jaw mouth cleft on anterior nose (s < 0.065)
    const mouthCleft = !isCatfish && s < 0.065 ? (1 - s / 0.065) * 0.55 : 0;

    // Hydrofoil dorsal & ventral keel pinching (stronger on tall/diamond fish, flatter belly on catfish)
    const dorsalPinch = isTall ? 0.36 : isDiamond ? 0.28 : isCatfish ? 0.16 : 0.22;
    const ventralPinch = isCatfish ? -0.18 : isTall ? 0.34 : 0.24;

    // Subtle upturned livebearer snout contour for Guppies/Mollies, downward snout for Catfish
    const snoutCurve = isVeil
      ? maxH * 0.045 * Math.pow(1 - s, 1.6)
      : isCatfish && s < 0.2
        ? -maxH * 0.05 * (1 - s / 0.2)
        : 0;
    const cy = benthicLift + snoutCurve;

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

  const flexExp = isEel ? 0.95 : 1.55;
  b.addLoftedBody(stations, 24, UV_FISH_BODY, (axial) => ({
    axial: axial * bodyRatio,
    flex: Math.pow(axial, flexExp) * 0.72,
    appendage: 0,
    mode: 0,
  }));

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

  /* -------------------- Multi-Rayed Curved Caudal (Tail) Fin -------------------- */
  const pedSt = stations[stations.length - 1];
  const tailLen = (L - bodyL) * (isVeil ? 1.04 * Math.min(1.38, finScale * 0.74) : 1.04);
  const caudalRays = isVeil ? 27 : 21;
  const cRoots: THREE.Vector3[] = [];
  const cMids: THREE.Vector3[] = [];
  const cTips: THREE.Vector3[] = [];

  for (let r = 0; r < caudalRays; r++) {
    const rf = r / (caudalRays - 1); // 0 = dorsal lobe, 1 = ventral lobe
    const vAngle = (0.5 - rf) * 2; // +1 top .. -1 bottom
    const rootY = pedSt.cy + vAngle * pedSt.ryTop * 0.86;
    const rootPt = new THREE.Vector3(0, rootY, pedSt.z + bodyL * 0.016);
    cRoots.push(rootPt);

    if (isVeil) {
      // Luxurious 145°..180° Halfmoon / Delta Fantail pleated silk curtain with curved rays!
      const fanSpread = finScale > 2.1 ? Math.PI * 0.51 : Math.PI * 0.36;
      const ang = vAngle * fanSpread;
      const pleat = 1 + 0.038 * Math.sin(rf * Math.PI * 14);
      const rad = tailLen * pleat;
      const tipY = pedSt.cy + Math.sin(ang) * rad * 0.91;
      const tipZ = pedSt.z - Math.cos(ang * 0.78) * rad;
      const tipPt = new THREE.Vector3(0, tipY, tipZ);
      // Graceful outward arch in mid-fan before drooping delicately at tips
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootY, tipY, 0.56) + Math.sin(ang) * rad * 0.06,
        THREE.MathUtils.lerp(rootPt.z, tipZ, 0.46)
      );
      cMids.push(midPt);
      cTips.push(tipPt);
    } else {
      // Gracefully contoured Forked / Crescent Scissor / Rounded / Swordtail caudal fin!
      // Smooth rounded lobe tips + crisp fork notch
      const absV = Math.abs(vAngle);
      const lobeRound = Math.pow(Math.max(0.05, 1 - Math.pow(absV, 5.0)), 0.22);
      const centerDip = 1 - tailFork * Math.pow(Math.cos(vAngle * Math.PI * 0.5), 1.9);
      let rayLen = tailLen * centerDip * lobeRound;
      let spreadY = maxH * (0.61 + 0.17 * finScale) * Math.sin(vAngle * Math.PI * 0.48);

      // Red Swordtail elongated lower sword extension
      if (mp.swordTail && rf > 0.76) {
        const swordFactor = (rf - 0.76) / 0.24;
        rayLen += L * mp.swordTail * Math.sin(swordFactor * Math.PI * 0.85);
        spreadY -= maxH * 0.1 * swordFactor;
      }

      const tipPt = new THREE.Vector3(0, pedSt.cy + spreadY, pedSt.z - rayLen);
      const midPt = new THREE.Vector3(
        0,
        THREE.MathUtils.lerp(rootY, tipPt.y, 0.58),
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.45)
      );
      cMids.push(midPt);
      cTips.push(tipPt);
    }
  }

  b.addSculptedFin(
    cRoots,
    cTips,
    new THREE.Vector3(1, 0, 0),
    L * 0.0046,
    UV_FISH_CAUDAL,
    true,
    (_rf, sf) => ({
      axial: bodyRatio + sf * (1 - bodyRatio),
      flex: 0.72 + sf * (isVeil ? 0.76 : 0.48),
      appendage: 0,
      mode: 0,
    }),
    isVeil ? 7 : 5,
    cMids,
    isVeil ? 20 : 16,
    isVeil ? 0.052 : 0.038
  );

  /* -------------------- Multi-Rayed Falcate / Flowing Dorsal Fin -------------------- */
  const dStart = isTall && def.id === 'turquoise_discus' ? 0.21 : isVeil ? 0.33 : 0.35;
  const dEnd = isTall && def.id === 'turquoise_discus' ? 0.9 : isVeil ? 0.78 : isEel ? 0.84 : 0.65;
  const dRays = isTall || isVeil ? 19 : 15;
  const dRoots: THREE.Vector3[] = [];
  const dMids: THREE.Vector3[] = [];
  const dTips: THREE.Vector3[] = [];
  const dHeight =
    def.id === 'koi_angelfish'
      ? maxH * 0.94
      : def.id === 'turquoise_discus'
        ? maxH * 0.24
        : isVeil
          ? maxH * 0.51 * Math.min(1.78, finScale * 0.84)
          : isEel
            ? maxH * 0.44
            : maxH * 0.47 * finScale;

  for (let r = 0; r < dRays; r++) {
    const rf = r / (dRays - 1);
    const s = THREE.MathUtils.lerp(dStart, dEnd, rf);
    const st = sampleStation(s);
    const rootPt = new THREE.Vector3(0, st.cy + st.ryTop * 0.92, st.z);
    dRoots.push(rootPt);

    // Realistic ichthyological dorsal contour: brisk anterior rise, falcate posterior sweep
    const archShape =
      def.id === 'koi_angelfish'
        ? Math.pow(Math.sin(Math.pow(rf, 0.52) * Math.PI * 0.9), 0.68)
        : isVeil
          ? 0.42 + 0.66 * Math.sin(rf * Math.PI * 0.76)
          : Math.sin(Math.pow(rf, 0.45) * Math.PI * 0.94);
    const sweepBack = dHeight * (def.id === 'koi_angelfish' ? 0.55 : isVeil ? 0.64 : 0.38) * (0.18 + rf);
    const tipPt = new THREE.Vector3(0, st.cy + st.ryTop + dHeight * archShape, st.z - sweepBack);
    // Curved anterior-upward ray bow before sweeping posteriorly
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
    L * 0.0038,
    UV_FISH_FIN,
    false,
    (rf, sf) => {
      const s = THREE.MathUtils.lerp(dStart, dEnd, rf);
      return {
        axial: s * bodyRatio + sf * 0.08,
        flex: Math.pow(s, flexExp) * 0.72 + sf * (isVeil ? 0.36 : 0.16),
        appendage: 0,
        mode: 0,
      };
    },
    5,
    dMids,
    14,
    0.042
  );

  /* -------------------- Delicate Characin / Catfish Adipose Fin (脂鳍) -------------------- */
  if (hasAdiposeFin) {
    const adStart = 0.78;
    const adEnd = 0.85;
    const adRoots: THREE.Vector3[] = [];
    const adTips: THREE.Vector3[] = [];
    const adH = maxH * 0.13;
    for (let r = 0; r < 6; r++) {
      const rf = r / 5;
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
      L * 0.0024,
      UV_FISH_FIN,
      false,
      (rf, sf) => {
        const s = THREE.MathUtils.lerp(adStart, adEnd, rf);
        return {
          axial: s * bodyRatio,
          flex: Math.pow(s, flexExp) * 0.72 + sf * 0.08,
          appendage: 0,
          mode: 0,
        };
      },
      3,
      undefined,
      5,
      0.01
    );
  }

  /* -------------------- Multi-Rayed Curved Anal Fin -------------------- */
  if (!isEel) {
    const aStart = isTall && def.id === 'turquoise_discus' ? 0.34 : isVeil && finScale > 2.0 ? 0.38 : 0.56;
    const aEnd = isTall && def.id === 'turquoise_discus' ? 0.9 : 0.84;
    const aRays = isTall || (isVeil && finScale > 2.0) ? 16 : 13;
    const aRoots: THREE.Vector3[] = [];
    const aMids: THREE.Vector3[] = [];
    const aTips: THREE.Vector3[] = [];
    const aHeight =
      def.id === 'koi_angelfish'
        ? maxH * 1.0
        : def.id === 'turquoise_discus'
          ? maxH * 0.24
          : isVeil && finScale > 2.0
            ? maxH * 0.71
            : maxH * 0.32;

    for (let r = 0; r < aRays; r++) {
      const rf = r / (aRays - 1);
      const s = THREE.MathUtils.lerp(aStart, aEnd, rf);
      const st = sampleStation(s);
      const rootPt = new THREE.Vector3(0, st.cy - st.ryBot * 0.9, st.z);
      aRoots.push(rootPt);
      const archShape = Math.sin(Math.pow(rf, 0.48) * Math.PI * 0.93);
      const sweepBack = aHeight * (def.id === 'koi_angelfish' ? 0.58 : 0.38) * (0.18 + rf);
      const tipPt = new THREE.Vector3(0, st.cy - st.ryBot - aHeight * archShape, st.z - sweepBack);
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
      L * 0.0034,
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
      4,
      aMids,
      12,
      0.038
    );
  }

  /* -------------------- Delicate Cupped Paired Pectoral Fins -------------------- */
  const pecSt = sampleStation(0.235);
  const pecLen = isCatfish ? bodyL * 0.28 : isVeil ? bodyL * 0.25 : bodyL * 0.2;
  for (const side of [1, -1] as const) {
    const pRoots: THREE.Vector3[] = [];
    const pMids: THREE.Vector3[] = [];
    const pTips: THREE.Vector3[] = [];
    const pRays = 11;
    for (let r = 0; r < pRays; r++) {
      const rf = r / (pRays - 1);
      const rootY = pecSt.cy - pecSt.ryBot * (isCatfish ? 0.72 : 0.32 - rf * 0.22);
      const rootZ = pecSt.z - rf * bodyL * 0.052;
      const rootPt = new THREE.Vector3(side * pecSt.rx * 0.88, rootY, rootZ);
      pRoots.push(rootPt);

      const flare = Math.sin((0.12 + rf * 0.8) * Math.PI);
      const outX = side * (pecSt.rx + pecLen * (isCatfish ? 0.94 : 0.72) * flare);
      const tipY = rootY - pecLen * (isCatfish ? 0.04 : 0.26 * (1 - rf * 0.55));
      const tipZ = rootZ - pecLen * (0.42 + rf * 0.46);
      const tipPt = new THREE.Vector3(outX, tipY, tipZ);
      const midPt = new THREE.Vector3(
        THREE.MathUtils.lerp(rootPt.x, tipPt.x, 0.58),
        THREE.MathUtils.lerp(rootPt.y, tipPt.y, 0.42) + pecLen * 0.03,
        THREE.MathUtils.lerp(rootPt.z, tipPt.z, 0.38)
      );
      pMids.push(midPt);
      pTips.push(tipPt);
    }

    b.addSculptedFin(
      pRoots,
      pTips,
      new THREE.Vector3(0, 1, 0.25 * side),
      L * 0.0026,
      UV_FISH_FIN,
      false,
      (_rf, sf) => ({
        axial: 0.235 * bodyRatio,
        flex: sf,
        appendage: side,
        mode: 1,
      }),
      4,
      pMids,
      10,
      0.035
    );
  }

  /* -------------------- Paired Ventral Pelvic Fins or Thread Feelers -------------------- */
  if (mp.pelvicFeelers) {
    const pelSt = sampleStation(0.28);
    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * pelSt.rx * 0.35, pelSt.cy - pelSt.ryBot * 0.92, pelSt.z),
        new THREE.Vector3(side * pelSt.rx * 0.48, pelSt.cy - pelSt.ryBot - maxH * 0.24, pelSt.z - bodyL * 0.07),
        new THREE.Vector3(side * pelSt.rx * 0.58, pelSt.cy - pelSt.ryBot - maxH * 0.5, pelSt.z - bodyL * 0.19),
        new THREE.Vector3(side * pelSt.rx * 0.65, pelSt.cy - pelSt.ryBot - maxH * 0.76, pelSt.z - bodyL * 0.36),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.0085, L * 0.006, L * 0.004, L * 0.002],
        6,
        UV_FISH_FIN,
        (jf) => ({
          axial: 0.28 * bodyRatio + jf * 0.2,
          flex: jf * 0.85,
          appendage: side,
          mode: 1,
        })
      );
    }
  } else if (!isEel) {
    // Sculpted paired ventral pelvic fins on all non-eel fish!
    const pelS = isCatfish ? 0.42 : 0.38;
    const pelSt = sampleStation(pelS);
    const pelLen = isVeil && finScale > 2.0 ? maxH * 0.56 : maxH * 0.28;
    for (const side of [1, -1] as const) {
      const vRoots: THREE.Vector3[] = [];
      const vTips: THREE.Vector3[] = [];
      const vRays = 7;
      for (let r = 0; r < vRays; r++) {
        const rf = r / (vRays - 1);
        const rootZ = pelSt.z - rf * bodyL * 0.05;
        const rootY = pelSt.cy - pelSt.ryBot * 0.88;
        vRoots.push(new THREE.Vector3(side * pelSt.rx * 0.38, rootY, rootZ));
        const shape = Math.sin(Math.pow(rf, 0.5) * Math.PI * 0.92);
        const outX = side * (pelSt.rx * 0.45 + pelLen * (isCatfish ? 0.7 : 0.34) * shape);
        const tipY = isCatfish
          ? Math.max(0.004, rootY - pelLen * 0.12)
          : rootY - pelLen * shape * 0.88;
        vTips.push(new THREE.Vector3(outX, tipY, rootZ - pelLen * (0.38 + rf * 0.42)));
      }
      b.addSculptedFin(
        vRoots,
        vTips,
        new THREE.Vector3(side * 0.88, 0.45, 0),
        L * 0.0024,
        UV_FISH_FIN,
        false,
        (_rf, sf) => ({
          axial: pelS * bodyRatio + sf * 0.05,
          flex: Math.pow(pelS, flexExp) * 0.65 + sf * 0.22,
          appendage: side,
          mode: 1,
        }),
        3,
        undefined,
        6,
        0.03
      );
    }
  }

  /* -------------------- Curved Sensory Barbels / Rostral Bristles -------------------- */
  if (mp.barbels) {
    const noseSt = sampleStation(0.03);
    const barbelPairs = mp.barbels === 'bristles' ? 3 : 2;
    for (let p = 0; p < barbelPairs; p++) {
      for (const side of [1, -1] as const) {
        const spread = 0.3 + p * 0.26;
        const bLen = L * (mp.barbels === 'cory' ? 0.088 : 0.056) * (p === 0 ? 1.0 : 0.78);
        const root = new THREE.Vector3(side * noseSt.rx * spread, noseSt.cy - noseSt.ryBot * 0.55, noseSt.z);
        const mid = new THREE.Vector3(
          side * (noseSt.rx * spread + bLen * 0.32),
          Math.max(0.003, noseSt.cy - noseSt.ryBot * 0.78 - bLen * 0.12),
          noseSt.z + bLen * 0.28
        );
        const tip = new THREE.Vector3(
          side * (noseSt.rx * spread + bLen * 0.62),
          Math.max(0.002, noseSt.cy - noseSt.ryBot * 0.88 - bLen * 0.24),
          noseSt.z + bLen * 0.44
        );
        b.addArticulatedLimb([root, mid, tip], [L * 0.0065, L * 0.0042, L * 0.002], 6, UV_FISH_BODY, (jf) => ({
          axial: 0.02,
          flex: jf * 0.32,
          appendage: side,
          mode: 1,
        }));
      }
    }
  }

  /* -------------------- 3D Protruding Glossy Anatomical Eyes -------------------- */
  const eyeS = isCatfish ? 0.15 : isTall ? 0.135 : 0.125;
  const eyeSt = sampleStation(eyeS);
  const eyeRad = Math.min(maxH * (isTall ? 0.095 : 0.18), bodyL * 0.054);
  const eyeY = eyeSt.cy + eyeSt.ryTop * (isCatfish ? 0.44 : 0.18);
  for (const side of [1, -1] as const) {
    b.addEye(side * eyeSt.rx * 0.88, eyeY, eyeSt.z, eyeRad, side, UV_FISH_EYE, {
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

  const legClearance = L * 0.13;
  const zRostrum = L * 0.48;
  const zTelsonBase = -L * 0.38;
  // 34 longitudinal stations x 20 radial segments for crisp rostrum, cervical groove & 6 abdominal pleura!
  const numStations = 34;
  const stations: LoftStation[] = [];

  for (let i = 0; i <= numStations; i++) {
    const s = i / numStations;
    const z = THREE.MathUtils.lerp(zRostrum, zTelsonBase, s);
    // Natural dorsal hump at 3rd abdominal somite (s ~ 0.56) + slight upturned serrated rostrum tip
    const rostrumTipUp = s < 0.15 ? (1 - s / 0.15) * L * 0.018 : 0;
    const archCurve = Math.sin(s * Math.PI) * L * 0.056 + rostrumTipUp;

    // 6 distinct abdominal pleon somites across s in [0.40 .. 0.94]
    let somiteRipple = 1.0;
    let pleuronSkirt = 0;
    let shade = 1.0;

    if (s > 0.39 && s < 0.95) {
      const somitePhase = ((s - 0.39) / 0.56) * 6.0;
      const withinSomite = somitePhase - Math.floor(somitePhase);
      const somiteIdx = Math.floor(somitePhase);
      // Rounded somite dome + crisp inter-segment joint constriction
      const dome = Math.sin(withinSomite * Math.PI);
      somiteRipple = 0.93 + 0.11 * dome;
      shade = 0.88 + 0.14 * dome;
      // Enlarged 2nd abdominal pleuron saddle characteristic of Caridean shrimp!
      const pleuronSize = somiteIdx === 1 ? 1.15 : somiteIdx < 4 ? 0.82 : 0.35;
      pleuronSkirt = dome * pleuronSize * 0.65;
    } else if (Math.abs(s - 0.38) < 0.025) {
      // Carapace posterior margin groove
      somiteRipple = 0.94;
      shade = 0.9;
    }

    let rx: number;
    let ryTop: number;
    let ryBot: number;
    let dorsalPinch = 0.14;

    if (s < 0.15) {
      // Laterally compressed serrated rostrum blade with dorsal crest teeth!
      const rf = s / 0.15;
      const serration = 1 + 0.14 * Math.sin(rf * Math.PI * 8);
      const baseR = L * (0.01 + rf * 0.072);
      rx = baseR * 0.46;
      ryTop = baseR * 0.96 * serration;
      ryBot = baseR * 0.55;
      dorsalPinch = 0.55;
    } else if (s < 0.4) {
      // Smooth cylindrical-oval cephalothorax carapace with subtle branchiostegal flare
      const cf = (s - 0.15) / 0.25;
      const swell = 0.92 + 0.1 * Math.sin(cf * Math.PI);
      const radius = L * 0.088 * swell * somiteRipple;
      rx = radius * 0.86;
      ryTop = radius * 1.05;
      ryBot = radius * 0.9;
    } else {
      // Tapering 6-segmented pleon abdomen
      const t = (s - 0.4) / 0.6;
      const radius = L * (0.085 * (1 - t * 0.62)) * somiteRipple;
      rx = radius * 0.82;
      ryTop = radius * 1.06;
      ryBot = radius * 0.88;
    }

    stations.push({
      z,
      cy: legClearance + L * 0.075 + archCurve - (s > 0.6 ? (s - 0.6) * L * 0.09 : 0),
      rx,
      ryTop,
      ryBot,
      axial: s,
      dorsalPinch,
      pleuronSkirt,
      shade,
    });
  }

  b.addLoftedBody(stations, 20, UV_SHRIMP_BODY, (axial) => ({
    axial,
    flex: axial > 0.38 ? Math.pow((axial - 0.38) / 0.62, 1.35) : 0,
    appendage: 0,
    mode: 2,
  }));

  // 5-Blade Flared Uropod (Exopods + Endopods) & Central Telson Tail Fan!
  const tailSt = stations[stations.length - 1];
  const fanLen = L * 0.175;
  for (const blade of [-2, -1, 0, 1, 2] as const) {
    const absB = Math.abs(blade);
    const bladeLen = fanLen * (absB === 0 ? 0.94 : absB === 1 ? 1.0 : 0.92);
    const roots = [
      new THREE.Vector3(blade * L * 0.008, tailSt.cy - absB * L * 0.002, tailSt.z),
      new THREE.Vector3(blade * L * 0.016, tailSt.cy - L * 0.005, tailSt.z - L * 0.008),
    ];
    const spreadX = blade * L * 0.052;
    const tips = [
      new THREE.Vector3(spreadX * 0.82, tailSt.cy - L * 0.028 - absB * L * 0.004, tailSt.z - bladeLen),
      new THREE.Vector3(
        spreadX * 1.18 + (blade >= 0 ? 1 : -1) * L * 0.014,
        tailSt.cy - L * 0.034 - absB * L * 0.004,
        tailSt.z - bladeLen * 0.93
      ),
    ];
    b.addSculptedFin(
      roots,
      tips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0026,
      { u0: 0.78, u1: 0.9, v0: 0.15, v1: 0.85 },
      true,
      (_rf, sf) => ({
        axial: 0.92 + sf * 0.08,
        flex: 0.95 + sf * 0.35,
        appendage: Math.sign(blade),
        mode: 2,
      }),
      3,
      undefined,
      6,
      0.025
    );
  }

  // Stalked Glossy Compound Eyes + Antennal Scales (Scaphocerites)
  const headSt = stations[5];
  for (const side of [1, -1] as const) {
    b.addEye(
      side * L * 0.068,
      headSt.cy + L * 0.024,
      headSt.z + L * 0.018,
      L * 0.027,
      side,
      UV_SHRIMP_EYE,
      { axial: 0.14, flex: 0, appendage: 0, mode: 2 }
    );

    // Bifid Forward Sensory Antennules (smooth 4-point curve)
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.026, headSt.cy + L * 0.005, zRostrum - L * 0.05),
        new THREE.Vector3(side * L * 0.07, headSt.cy + L * 0.035, zRostrum + L * 0.06),
        new THREE.Vector3(side * L * 0.125, headSt.cy + L * 0.062, zRostrum + L * 0.18),
        new THREE.Vector3(side * L * 0.175, headSt.cy + L * 0.08, zRostrum + L * 0.28),
      ],
      [L * 0.0058, L * 0.0042, L * 0.0028, L * 0.0016],
      6,
      UV_SHRIMP_BODY,
      (jf) => ({ axial: 0.05, flex: jf * 0.04 * L + jf * 0.5, appendage: side * 0.25, mode: 3 })
    );

    // Long Graceful Backward-Sweeping Antennae (smooth 6-point whip arc!)
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.04, headSt.cy - L * 0.008, zRostrum - L * 0.06),
        new THREE.Vector3(side * L * 0.11, headSt.cy + L * 0.035, zRostrum + L * 0.05),
        new THREE.Vector3(side * L * 0.185, headSt.cy + L * 0.08, zRostrum - L * 0.01),
        new THREE.Vector3(side * L * 0.235, headSt.cy + L * 0.105, -L * 0.15),
        new THREE.Vector3(side * L * 0.23, headSt.cy + L * 0.095, -L * 0.3),
        new THREE.Vector3(side * L * 0.21, headSt.cy + L * 0.075, -L * 0.44),
      ],
      [L * 0.0065, L * 0.005, L * 0.0038, L * 0.0028, L * 0.002, L * 0.0014],
      6,
      UV_SHRIMP_BODY,
      (jf) => ({ axial: 0.1, flex: jf * 0.7, appendage: side * 0.35, mode: 3 })
    );
  }

  // 5 Pairs of 4-Jointed Articulated Grazing Pereiopods touching y = 0
  for (let p = 0; p < 5; p++) {
    const legZ = L * (0.28 - p * 0.075);
    const legIdx = p + 1;
    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * L * 0.046, legClearance + L * 0.032, legZ),
        new THREE.Vector3(side * L * 0.095, legClearance * 0.92, legZ + (2 - p) * L * 0.01),
        new THREE.Vector3(side * L * 0.118, legClearance * 0.52, legZ + (2.2 - p) * L * 0.018),
        new THREE.Vector3(side * L * 0.094, 0.002, legZ + (2.5 - p) * L * 0.025),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.011, L * 0.009, L * 0.007, L * 0.0038],
        6,
        UV_SHRIMP_BODY,
        (jf) => ({
          axial: 0.22 + p * 0.05,
          flex: jf * L * 0.18,
          appendage: side * legIdx,
          mode: 3,
        }),
        0.82,
        true
      );
    }
  }

  // 4 Pairs of Delicate Abdominal Swimming Pleopods (游泳足) tucked under pleon!
  for (let sw = 0; sw < 4; sw++) {
    const swZ = L * (-0.03 - sw * 0.072);
    const swAxial = 0.52 + sw * 0.09;
    for (const side of [1, -1] as const) {
      b.addArticulatedLimb(
        [
          new THREE.Vector3(side * L * 0.028, legClearance + L * 0.035, swZ),
          new THREE.Vector3(side * L * 0.042, legClearance * 0.58, swZ - L * 0.028),
        ],
        [L * 0.0075, L * 0.0035],
        5,
        UV_SHRIMP_BODY,
        (jf) => ({
          axial: swAxial,
          flex: Math.pow((swAxial - 0.38) / 0.62, 1.35) + jf * 0.12,
          appendage: 0,
          mode: 2,
        }),
        0.55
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
  const L = def.bodyLength;
  const caraW = L * 0.34;
  const caraLen = L * 0.54;
  const bodyLift = L * 0.14;

  // High-detail sculpted trapezoidal carapace with anterolateral marginal teeth & dorsal cardiac grooves
  const stations: LoftStation[] = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(caraLen * 0.5, -caraLen * 0.5, s);
    const trap =
      s < 0.28
        ? 0.66 + 0.34 * Math.sin((s / 0.28) * (Math.PI * 0.5))
        : 1.0 - 0.34 * Math.pow((s - 0.28) / 0.72, 1.28);
    // Subtle anterolateral carapace serration teeth (s in [0.12..0.44])
    const marginalTeeth = s > 0.1 && s < 0.45 ? 1 + 0.032 * Math.sin(((s - 0.1) / 0.35) * Math.PI * 6) : 1;
    const dome = Math.sin(Math.pow(s, 0.72) * Math.PI);
    stations.push({
      z,
      cy: bodyLift,
      rx: caraW * Math.max(0.2, trap) * marginalTeeth,
      ryTop: L * 0.132 * Math.max(0.22, dome),
      ryBot: L * 0.074 * Math.max(0.22, dome),
      axial: s,
      carapaceRim: Math.sin(s * Math.PI),
    });
  }

  b.addLoftedBody(stations, 24, UV_CRAB_CARAPACE, (axial) => ({
    axial,
    flex: 0,
    appendage: 0,
    mode: 3,
  }));

  // Stalked Orbital Compound Eyes with glossy spherical tips
  for (const side of [1, -1] as const) {
    const ex = side * caraW * 0.44;
    const ez = caraLen * 0.46;
    b.addArticulatedLimb(
      [
        new THREE.Vector3(ex, bodyLift + L * 0.026, ez),
        new THREE.Vector3(ex * 1.04, bodyLift + L * 0.068, ez + L * 0.015),
        new THREE.Vector3(ex * 1.07, bodyLift + L * 0.1, ez + L * 0.028),
      ],
      [L * 0.017, L * 0.015, L * 0.025],
      8,
      UV_CRAB_EYE,
      () => ({ axial: 0.05, flex: 0, appendage: 0, mode: 3 })
    );
  }

  // 8 Sculpted Flattened-Merus Walking Legs (Coxa -> Basis -> High Merus Knee -> Carpus -> Sharp Curved Dactylus)
  for (let leg = 0; leg < 4; leg++) {
    const legIdx = leg + 1;
    const zAttach = caraLen * (0.24 - leg * 0.18);
    const zSpread = caraLen * (0.34 - leg * 0.28);
    const spanScale = leg === 1 || leg === 2 ? 1.05 : 0.88;

    for (const side of [1, -1] as const) {
      const joints = [
        new THREE.Vector3(side * caraW * 0.84, bodyLift - L * 0.01, zAttach),
        new THREE.Vector3(side * (caraW + L * 0.11 * spanScale), bodyLift + L * 0.055, THREE.MathUtils.lerp(zAttach, zSpread, 0.3)),
        new THREE.Vector3(side * (caraW + L * 0.21 * spanScale), bodyLift + L * 0.092, THREE.MathUtils.lerp(zAttach, zSpread, 0.56)),
        new THREE.Vector3(side * (caraW + L * 0.31 * spanScale), bodyLift * 0.46, zSpread),
        new THREE.Vector3(side * (caraW + L * 0.34 * spanScale), 0.0, zSpread * 1.04),
      ];
      b.addArticulatedLimb(
        joints,
        [L * 0.025, L * 0.031, L * 0.027, L * 0.019, L * 0.007],
        8,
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

  // 2 Sculpted Bright Chili-Red / Violet Chelipeds (Merus -> Carpus -> Swollen Palm -> Curved Opposing Pincers!)
  for (const side of [1, -1] as const) {
    const shoulder = new THREE.Vector3(side * caraW * 0.7, bodyLift - L * 0.015, caraLen * 0.38);
    const elbow = new THREE.Vector3(side * (caraW + L * 0.12), bodyLift + L * 0.012, caraLen * 0.55);
    const wrist = new THREE.Vector3(side * caraW * 0.92, bodyLift + L * 0.004, caraLen * 0.67);
    const palm = new THREE.Vector3(side * caraW * 0.74, bodyLift - L * 0.006, caraLen * 0.77);
    // Curved lower fixed pollex pincer finger
    const lowerMid = new THREE.Vector3(side * caraW * 0.54, bodyLift - L * 0.032, caraLen * 0.85);
    const lowerTip = new THREE.Vector3(side * caraW * 0.35, bodyLift - L * 0.022, caraLen * 0.9);
    // Curved upper movable dactylus pincer finger arching over!
    const upperBase = new THREE.Vector3(side * caraW * 0.72, bodyLift + L * 0.028, caraLen * 0.78);
    const upperMid = new THREE.Vector3(side * caraW * 0.53, bodyLift + L * 0.048, caraLen * 0.85);
    const upperTip = new THREE.Vector3(side * caraW * 0.36, bodyLift + L * 0.016, caraLen * 0.895);

    b.addArticulatedLimb(
      [shoulder, elbow, wrist, palm, lowerMid, lowerTip],
      [L * 0.03, L * 0.039, L * 0.044, L * 0.06, L * 0.032, L * 0.012],
      10,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.08, flex: jf * L * 0.06, appendage: side * 0.25, mode: 3 }),
      0.84,
      true
    );
    b.addArticulatedLimb(
      [upperBase, upperMid, upperTip],
      [L * 0.038, L * 0.026, L * 0.011],
      9,
      UV_CRAB_CLAW,
      (jf) => ({ axial: 0.08, flex: jf * L * 0.08, appendage: side * 0.25, mode: 3 }),
      0.82
    );
  }

  return b.build();
}

function buildDwarfCrayfishGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const lift = L * 0.11;

  // High-detail lobster cephalothorax + cervical groove + 6 segmented abdominal somites
  const stations: LoftStation[] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(L * 0.42, -L * 0.42, s);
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
      // Cervical carapace groove
      somite = 0.94;
      shade = 0.9;
    }

    const rad =
      s < 0.13
        ? L * (0.018 + (s / 0.13) * 0.088)
        : s < 0.52
          ? L * 0.11 * somite
          : L * 0.102 * (1 - ((s - 0.52) / 0.48) * 0.48) * somite;
    stations.push({
      z,
      cy: lift + L * 0.06 - (s > 0.55 ? (s - 0.55) * L * 0.08 : 0),
      rx: rad * (s < 0.13 ? 0.65 : 1.06),
      ryTop: rad * 0.95,
      ryBot: rad * 0.8,
      axial: s,
      pleuronSkirt,
      shade,
    });
  }

  b.addLoftedBody(stations, 18, UV_CRAB_CARAPACE, (axial) => ({
    axial,
    flex: axial > 0.5 ? Math.pow((axial - 0.5) / 0.5, 1.3) * 0.7 : 0,
    appendage: 0,
    mode: 2,
  }));

  // Broad 5-blade Sculpted Lobster Tail Fan
  const tail = stations[stations.length - 1];
  for (let blade = -2; blade <= 2; blade++) {
    const roots = [
      new THREE.Vector3(blade * L * 0.014, tail.cy, tail.z),
      new THREE.Vector3(blade * L * 0.024, tail.cy, tail.z - L * 0.01),
    ];
    const tips = [
      new THREE.Vector3(blade * L * 0.056, tail.cy - L * 0.02, tail.z - L * 0.14),
      new THREE.Vector3((blade + 0.48) * L * 0.056, tail.cy - L * 0.022, tail.z - L * 0.132),
    ];
    b.addSculptedFin(
      roots,
      tips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0038,
      UV_CRAB_CARAPACE,
      true,
      () => ({
        axial: 0.96,
        flex: 1.0,
        appendage: 0,
        mode: 2,
      }),
      3,
      undefined,
      6,
      0.02
    );
  }

  // Prominent Curved Tangerine Chelipeds / Pincer Claws (+Z)
  for (const side of [1, -1] as const) {
    const sh = new THREE.Vector3(side * L * 0.088, lift + L * 0.038, L * 0.24);
    const el = new THREE.Vector3(side * L * 0.205, lift + L * 0.048, L * 0.37);
    const wr = new THREE.Vector3(side * L * 0.19, lift + L * 0.044, L * 0.47);
    const palm = new THREE.Vector3(side * L * 0.168, lift + L * 0.038, L * 0.55);
    const lowMid = new THREE.Vector3(side * L * 0.132, lift + L * 0.025, L * 0.62);
    const tip1 = new THREE.Vector3(side * L * 0.112, lift + L * 0.028, L * 0.68);
    const upMid = new THREE.Vector3(side * L * 0.195, lift + L * 0.058, L * 0.62);
    const tip2 = new THREE.Vector3(side * L * 0.165, lift + L * 0.045, L * 0.675);

    b.addArticulatedLimb(
      [sh, el, wr, palm, lowMid, tip1],
      [L * 0.025, L * 0.033, L * 0.036, L * 0.05, L * 0.026, L * 0.011],
      9,
      UV_CRAB_CLAW,
      (jf) => ({
        axial: 0.1,
        flex: jf * L * 0.08,
        appendage: side * 0.25,
        mode: 3,
      }),
      0.84,
      true
    );
    b.addArticulatedLimb(
      [palm, upMid, tip2],
      [L * 0.034, L * 0.022, L * 0.01],
      8,
      UV_CRAB_CLAW,
      (jf) => ({
        axial: 0.1,
        flex: jf * L * 0.09,
        appendage: side * 0.25,
        mode: 3,
      }),
      0.82
    );

    b.addEye(side * L * 0.06, lift + L * 0.092, L * 0.34, L * 0.025, side, UV_CRAB_EYE, {
      axial: 0.08,
      flex: 0,
      appendage: 0,
      mode: 3,
    });
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * L * 0.04, lift + L * 0.06, L * 0.38),
        new THREE.Vector3(side * L * 0.12, lift + L * 0.1, L * 0.5),
        new THREE.Vector3(side * L * 0.21, lift + L * 0.125, L * 0.48),
        new THREE.Vector3(side * L * 0.28, lift + L * 0.135, L * 0.34),
      ],
      [L * 0.007, L * 0.005, L * 0.0032, L * 0.0018],
      6,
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
          new THREE.Vector3(side * L * 0.088, lift + L * 0.02, z0),
          new THREE.Vector3(side * L * 0.165, lift + L * 0.05, z0 - L * 0.01),
          new THREE.Vector3(side * L * 0.215, lift * 0.55, z0 - L * 0.022),
          new THREE.Vector3(side * L * 0.23, 0.0, z0 - L * 0.03),
        ],
        [L * 0.018, L * 0.017, L * 0.013, L * 0.006],
        7,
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
 * 4. HIGH-SEGMENT LOGARITHMIC SPIRAL SNAIL SCULPTOR (All 7 Snail Species!)
 * ========================================================================== */

function buildSnailGeometry(def: ExtendedFaunaSpeciesDef): THREE.BufferGeometry {
  const b = new AnatomicalMeshBuilder();
  const L = def.bodyLength;
  const variant: SnailShellVariant = def.modelParams.shellVariant ?? 'dome';

  // 1) Smooth Rippled Muscular Gliding Gastropod Foot flush at y = 0
  const footLen = variant === 'tower' ? L * 0.54 : L * 0.92;
  const footZFront = variant === 'tower' ? L * 0.46 : L * 0.48;
  const footZBack = footZFront - footLen;
  const footW = variant === 'planorbid' ? L * 0.19 : variant === 'limpet' ? L * 0.36 : L * 0.28;
  const footH = L * 0.115;

  const footStations: LoftStation[] = [];
  const footSteps = 18;
  for (let i = 0; i <= footSteps; i++) {
    const s = i / footSteps;
    const z = THREE.MathUtils.lerp(footZFront, footZBack, s);
    const contour = Math.sin(Math.pow(s, 0.62) * Math.PI);
    // Subtle anterior head/snout swell at s ~ 0.12
    const headSwell = s < 0.22 ? 1 + 0.12 * Math.sin((s / 0.22) * Math.PI) : 1;
    // Delicate ruffled pedal skirt margin
    const skirtRipple = 1 + 0.035 * Math.sin(s * Math.PI * 7);
    footStations.push({
      z,
      cy: footH * 0.32 * Math.max(0.24, contour),
      rx: footW * Math.max(0.2, contour) * skirtRipple,
      ryTop: footH * 0.76 * Math.max(0.2, contour) * headSwell,
      ryBot: footH * 0.32 * Math.max(0.24, contour),
      axial: s,
      ventralPinch: -0.22, // broad flat suction sole on glass/rock!
    });
  }

  b.addLoftedBody(footStations, 18, UV_SNAIL_FOOT, (axial, cosT) => ({
    axial,
    flex: cosT < 0.2 ? 0.45 : 0.15,
    appendage: 0,
    mode: 4,
  }));

  // 2) Twin Gracefully Curved Multi-Segment Cephalic Sensory Tentacles (+Z)
  const tentLen = variant === 'globose' ? L * 0.34 : L * 0.22;
  for (const side of [1, -1] as const) {
    b.addArticulatedLimb(
      [
        new THREE.Vector3(side * footW * 0.34, footH * 0.58, footZFront - L * 0.06),
        new THREE.Vector3(side * (footW * 0.52 + tentLen * 0.18), footH * 0.84 + tentLen * 0.14, footZFront + tentLen * 0.22),
        new THREE.Vector3(side * (footW * 0.7 + tentLen * 0.42), footH * 1.0 + tentLen * 0.26, footZFront + tentLen * 0.5),
        new THREE.Vector3(side * (footW * 0.85 + tentLen * 0.65), footH * 1.04 + tentLen * 0.3, footZFront + tentLen * 0.78),
      ],
      [L * 0.017, L * 0.0125, L * 0.008, L * 0.004],
      6,
      UV_SNAIL_FOOT,
      (jf) => ({ axial: 0.05, flex: jf * 0.85, appendage: side, mode: 4 })
    );
  }

  // 3) High-Segment True 3D Logarithmic Helicoid / Planorbid Spiral Shell
  const centers: THREE.Vector3[] = [];
  const radiiU: number[] = [];
  const radiiV: number[] = [];
  const hornAnchors: { pos: THREE.Vector3; dir: THREE.Vector3; size: number }[] = [];

  if (variant === 'planorbid') {
    const turns = 2.75;
    const steps = 104;
    const maxR = L * 0.42;
    const centerY = footH * 0.65 + maxR * 0.92;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.07 + 0.93 * Math.pow(t, 1.45);
      const rOrbit = maxR * 0.68 * grow;
      const tubeR = maxR * 0.32 * grow;
      centers.push(new THREE.Vector3(0, centerY + Math.sin(theta) * rOrbit, -L * 0.04 + Math.cos(theta) * rOrbit));
      radiiU.push(tubeR * 0.76);
      radiiV.push(tubeR * 1.02);
    }
  } else if (variant === 'tower') {
    const turns = 5.8;
    const steps = 132;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.055 + 0.945 * Math.pow(t, 1.12);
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
    const turns = 1.5;
    const steps = 76;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.12 + 0.88 * Math.pow(t, 1.35);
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
    const isGlobose = variant === 'globose';
    const turns = isGlobose ? 3.3 : 2.25;
    const steps = isGlobose ? 116 : 96;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const theta = t * turns * Math.PI * 2;
      const grow = 0.07 + 0.93 * Math.pow(t, isGlobose ? 1.35 : 1.55);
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

      if (variant === 'horned' && i > steps * 0.4 && i % 8 === 0) {
        const outDir = new THREE.Vector3(Math.cos(theta), 0.74, Math.sin(theta)).normalize();
        hornAnchors.push({
          pos: pos.clone().addScaledVector(outDir, tubeU * 0.76),
          dir: outDir,
          size: L * 0.19 * grow,
        });
      }
    }
  }

  const ribStrength = variant === 'tower' ? 0.042 : variant === 'planorbid' ? 0.018 : 0.012;
  b.addSpiralShellTube(
    centers,
    radiiU,
    radiiV,
    24,
    UV_SNAIL_SHELL,
    {
      axial: 0.5,
      flex: 0,
      appendage: 0,
      mode: 4,
    },
    ribStrength
  );

  // Curved 3-jointed calcified thorny horn spikes for Horned Bumblebee Nerite (蜜蜂角螺)!
  for (const h of hornAnchors) {
    const mid = h.pos
      .clone()
      .addScaledVector(h.dir, h.size * 0.52)
      .add(new THREE.Vector3(0, h.size * 0.06, -h.size * 0.05));
    const tip = h.pos
      .clone()
      .addScaledVector(h.dir, h.size)
      .add(new THREE.Vector3(0, h.size * 0.12, -h.size * 0.12));
    b.addArticulatedLimb(
      [h.pos, mid, tip],
      [h.size * 0.25, h.size * 0.13, h.size * 0.025],
      8,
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

  const stations: LoftStation[] = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const z = THREE.MathUtils.lerp(torsoL * 0.55, -torsoL * 0.45, s);
    const pear = Math.sin(Math.pow(s, 0.58) * Math.PI);
    const waist = s > 0.55 && s < 0.85 ? 1 - 0.08 * Math.sin(((s - 0.55) / 0.3) * Math.PI) : 1;
    stations.push({
      z,
      cy: lift,
      rx: L * 0.182 * Math.max(0.16, pear * waist),
      ryTop: L * 0.096 * Math.max(0.16, pear),
      ryBot: L * 0.068 * Math.max(0.16, pear),
      axial: s,
      mouthCleft: s < 0.08 ? (1 - s / 0.08) * 0.45 : 0,
    });
  }

  b.addLoftedBody(stations, 20, UV_FISH_BODY, (axial) => ({
    axial,
    flex: (1 - axial) * 0.35,
    appendage: 0,
    mode: 5,
  }));

  for (const side of [1, -1] as const) {
    b.addEye(side * L * 0.085, lift + L * 0.056, torsoL * 0.36, L * 0.033, side, UV_FISH_EYE, {
      axial: 0.14,
      flex: 0,
      appendage: 0,
      mode: 5,
    });

    const sh = new THREE.Vector3(side * L * 0.13, lift - L * 0.01, torsoL * 0.18);
    const el = new THREE.Vector3(side * L * 0.24, lift - L * 0.03, torsoL * 0.28);
    const hand = new THREE.Vector3(side * L * 0.21, 0.005, torsoL * 0.41);
    b.addArticulatedLimb(
      [sh, el, hand],
      [L * 0.028, L * 0.022, L * 0.022],
      8,
      UV_FISH_BODY,
      (jf) => ({
        axial: 0.25,
        flex: jf * 0.4,
        appendage: side * 1.0,
        mode: 5,
      }),
      0.85,
      true
    );

    // 4-fingered webbed front hand fan
    const hRoots: THREE.Vector3[] = [];
    const hTips: THREE.Vector3[] = [];
    for (let f = 0; f < 4; f++) {
      const ff = f / 3;
      hRoots.push(hand.clone());
      hTips.push(
        new THREE.Vector3(
          side * L * (0.165 + ff * 0.095),
          0.003,
          torsoL * (0.48 - Math.abs(ff - 0.5) * 0.06)
        )
      );
    }
    b.addSculptedFin(
      hRoots,
      hTips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0025,
      UV_FISH_BODY,
      true,
      () => ({ axial: 0.25, flex: 0.4, appendage: side * 1.0, mode: 5 }),
      2,
      undefined,
      4,
      0.06
    );

    // Muscular Flexed Hind Legs + Scalloped 5-Toed Webbed Swimming Feet
    const hip = new THREE.Vector3(side * L * 0.11, lift - L * 0.005, -torsoL * 0.38);
    const thighMid = new THREE.Vector3(side * L * 0.21, lift + L * 0.012, -torsoL * 0.25);
    const knee = new THREE.Vector3(side * L * 0.28, lift + L * 0.008, -torsoL * 0.16);
    const calfMid = new THREE.Vector3(side * L * 0.235, lift * 0.72, -torsoL * 0.38);
    const ankle = new THREE.Vector3(side * L * 0.19, lift * 0.44, -torsoL * 0.56);
    const footTip = new THREE.Vector3(side * L * 0.27, 0.004, -torsoL * 0.82);

    b.addArticulatedLimb(
      [hip, thighMid, knee, calfMid, ankle, footTip],
      [L * 0.044, L * 0.048, L * 0.035, L * 0.034, L * 0.022, L * 0.014],
      8,
      UV_FISH_BODY,
      (jf) => ({
        axial: 0.85,
        flex: jf,
        appendage: side * 2.0,
        mode: 5,
      }),
      0.86,
      true
    );

    const fRoots: THREE.Vector3[] = [];
    const fTips: THREE.Vector3[] = [];
    for (let t = 0; t < 5; t++) {
      const tf = t / 4;
      fRoots.push(ankle.clone());
      fTips.push(
        new THREE.Vector3(
          side * L * (0.16 + tf * 0.17),
          0.004,
          -torsoL * (0.86 - Math.abs(tf - 0.5) * 0.15)
        )
      );
    }
    b.addSculptedFin(
      fRoots,
      fTips,
      new THREE.Vector3(0, 1, 0),
      L * 0.0036,
      UV_FISH_BODY,
      true,
      (_rf, sf) => ({
        axial: 0.95,
        flex: 0.72 + sf * 0.28,
        appendage: side * 2.0,
        mode: 5,
      }),
      3,
      undefined,
      5,
      0.075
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
    // Mode 1: Paired pectoral/pelvic fins, thread feelers & barbels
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

  const tex = getSpeciesTextures(def.id);
  const mp = def.modelParams;
  const transmission = mp.transmission ?? 0;

  const material = new THREE.MeshPhysicalMaterial({
    map: tex.map,
    roughnessMap: tex.roughnessMap,
    vertexColors: true,
    metalness: mp.metalness ?? 0.35,
    roughness: mp.roughness ?? 0.24,
    clearcoat: mp.clearcoat ?? (def.category === 'fish' ? 0.58 : 0.88),
    clearcoatRoughness: 0.13,
    iridescence: mp.iridescence ?? (def.category === 'fish' ? 0.55 : 0.16),
    iridescenceIOR: 1.33,
    envMapIntensity: 1.3,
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

  injectFaunaVertexShader(material, `fauna_phys_v2_${def.id}`, def.bodyLength, waveFreq);

  const depthMaterial = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });
  injectFaunaVertexShader(depthMaterial, `fauna_depth_v2_${def.id}`, def.bodyLength, waveFreq);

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
