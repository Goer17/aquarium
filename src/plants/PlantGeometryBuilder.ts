import * as THREE from 'three';
import type { PlantBotanicalSpec } from './PlantCatalog';
import { getScultaPlantMesh, type ScultaMeshData } from './ScultaPlantModels';

export type PlantLodLevel = 'high' | 'low';

export interface PlantGeometryPair {
  high: THREE.BufferGeometry;
  low: THREE.BufferGeometry;
  /** Approximate bounding sphere radius in local clump space */
  boundingRadius: number;
}

const WORLD_UP_REF = new THREE.Vector3(0, 1, 0);

/** Deterministic PRNG (Mulberry32) so High & Low LOD share identical clump silhouettes */
function createRng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, seed: number): number {
  return 0.65 * valueNoise2D(x, y, seed) + 0.35 * valueNoise2D(x * 2.13, y * 2.13, seed + 57);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface ColorTriple {
  r: number;
  g: number;
  b: number;
}

function mixColor(a: ColorTriple, b: ColorTriple, t: number, out: ColorTriple): ColorTriple {
  const k = clamp(t, 0, 1);
  out.r = a.r + (b.r - a.r) * k;
  out.g = a.g + (b.g - a.g) * k;
  out.b = a.b + (b.b - a.b) * k;
  return out;
}

function scaleColor(c: ColorTriple, factor: number, out: ColorTriple): ColorTriple {
  out.r = clamp(c.r * factor, 0, 1);
  out.g = clamp(c.g * factor, 0, 1);
  out.b = clamp(c.b * factor, 0, 1);
  return out;
}

class MeshBuilder {
  positions: number[] = [];
  normals: number[] = [];
  uvs: number[] = [];
  colors: number[] = [];
  /** vec4(normHeight, leafThinness, apicalFactor, flexibility) */
  botany: number[] = [];
  indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    cr: number,
    cg: number,
    cb: number,
    normHeight: number,
    leafThinness: number,
    apicalFactor: number,
    flexibility: number
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(px, py, pz);
    const nLen = Math.hypot(nx, ny, nz) || 1;
    this.normals.push(nx / nLen, ny / nLen, nz / nLen);
    this.uvs.push(u, v);
    this.colors.push(cr, cg, cb);
    this.botany.push(
      clamp(normHeight, 0, 1),
      clamp(leafThinness, 0, 1),
      clamp(apicalFactor, 0, 1),
      clamp(flexibility, 0, 1)
    );
    return idx;
  }

  pushTri(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  pushQuad(a: number, b: number, c: number, d: number): void {
    this.indices.push(a, b, d, b, c, d);
  }

  toBufferGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.setAttribute('aBotany', new THREE.Float32BufferAttribute(this.botany, 4));
    if (this.vertexCount > 65535) {
      geo.setIndex(new THREE.Uint32BufferAttribute(this.indices, 1));
    } else {
      geo.setIndex(new THREE.Uint16BufferAttribute(this.indices, 1));
    }
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

interface Palette {
  base: ColorTriple;
  stem: ColorTriple;
  underside: ColorTriple;
  mature: ColorTriple;
  highLight: ColorTriple;
}

function buildPalette(spec: PlantBotanicalSpec): Palette {
  const cBase = new THREE.Color(spec.baseColor);
  const cStem = new THREE.Color(spec.stemColor);
  const cUnder = new THREE.Color(spec.undersideColor);
  const cMature = new THREE.Color(spec.matureColor);
  const cHigh = new THREE.Color(spec.highLightColor);
  return {
    base: { r: cBase.r, g: cBase.g, b: cBase.b },
    stem: { r: cStem.r, g: cStem.g, b: cStem.b },
    underside: { r: cUnder.r, g: cUnder.g, b: cUnder.b },
    mature: { r: cMature.r, g: cMature.g, b: cMature.b },
    highLight: { r: cHigh.r, g: cHigh.g, b: cHigh.b },
  };
}

/**
 * Adds a smooth tapered cylindrical tube along 3D spline points using parallel-transport frames.
 */
function addSplineTube(
  mb: MeshBuilder,
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  radialSegs: number,
  colStart: ColorTriple,
  colEnd: ColorTriple,
  hStart: number,
  hEnd: number,
  apicalStart: number,
  apicalEnd: number,
  flexibility: number,
  thinness = 0.08
): void {
  const n = points.length;
  if (n < 2) return;

  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3().subVectors(next, prev);
    if (t.lengthSq() < 1e-10) t.set(0, 1, 0);
    else t.normalize();
    tangents.push(t);
  }

  // Initial normal frame perpendicular to tangents[0]
  const normal = new THREE.Vector3(1, 0, 0);
  if (Math.abs(tangents[0].dot(normal)) > 0.9) normal.set(0, 0, 1);
  const binormal = new THREE.Vector3().crossVectors(tangents[0], normal).normalize();
  normal.crossVectors(binormal, tangents[0]).normalize();

  const ringStartIdx = mb.vertexCount;
  const stride = radialSegs + 1;
  const cTmp: ColorTriple = { r: 0, g: 0, b: 0 };
  const qRot = new THREE.Quaternion();

  for (let i = 0; i < n; i++) {
    if (i > 0) {
      qRot.setFromUnitVectors(tangents[i - 1], tangents[i]);
      normal.applyQuaternion(qRot).normalize();
      binormal.crossVectors(tangents[i], normal).normalize();
    }
    const t = i / (n - 1);
    const radius = lerp(rStart, rEnd, t);
    const nh = lerp(hStart, hEnd, t);
    const ap = lerp(apicalStart, apicalEnd, t);
    mixColor(colStart, colEnd, t, cTmp);
    const p = points[i];

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const nx = normal.x * cosT + binormal.x * sinT;
      const ny = normal.y * cosT + binormal.y * sinT;
      const nz = normal.z * cosT + binormal.z * sinT;
      const shade = 0.92 + 0.08 * ny;
      mb.pushVertex(
        p.x + nx * radius,
        p.y + ny * radius,
        p.z + nz * radius,
        nx,
        ny,
        nz,
        0.45 + 0.1 * u,
        t,
        cTmp.r * shade,
        cTmp.g * shade,
        cTmp.b * shade,
        nh,
        thinness,
        ap,
        flexibility
      );
    }
  }

  for (let i = 0; i < n - 1; i++) {
    const r0 = ringStartIdx + i * stride;
    const r1 = ringStartIdx + (i + 1) * stride;
    for (let j = 0; j < radialSegs; j++) {
      mb.pushQuad(r0 + j, r0 + j + 1, r1 + j + 1, r1 + j);
    }
  }

  // Watertight base & tip caps on all visible >=1.3mm diameter stems, petioles & rhizomes
  // (1 unit = 100mm -> r = 0.0065 is 1.3mm diameter; skips invisible <1mm carpet micro-petioles & buried root ends)
  if (points[0].y > -0.02 && (radialSegs >= 4 || rStart >= 0.0065)) {
    const p0 = points[0];
    const t0 = tangents[0];
    const baseCapIdx = mb.pushVertex(
      p0.x,
      p0.y,
      p0.z,
      -t0.x,
      -t0.y,
      -t0.z,
      0.5,
      0,
      colStart.r * 0.9,
      colStart.g * 0.9,
      colStart.b * 0.9,
      hStart,
      thinness,
      apicalStart,
      flexibility
    );
    for (let j = 0; j < radialSegs; j++) {
      mb.pushTri(baseCapIdx, ringStartIdx + j + 1, ringStartIdx + j);
    }
  }

  if (points[n - 1].y > -0.02 && (radialSegs >= 4 || rEnd >= 0.0065)) {
    const pLast = points[n - 1];
    const tLast = tangents[n - 1];
    const lastRingIdx = ringStartIdx + (n - 1) * stride;
    const tipCapIdx = mb.pushVertex(
      pLast.x,
      pLast.y,
      pLast.z,
      tLast.x,
      tLast.y,
      tLast.z,
      0.5,
      1,
      colEnd.r,
      colEnd.g,
      colEnd.b,
      hEnd,
      thinness,
      apicalEnd,
      flexibility
    );
    for (let j = 0; j < radialSegs; j++) {
      mb.pushTri(lastRingIdx + j, lastRingIdx + j + 1, tipCapIdx);
    }
  }
}

interface LeafRenderOptions {
  origin: THREE.Vector3;
  /** Direction from leaf base toward apex */
  forward: THREE.Vector3;
  /** Approximate leaf surface upward normal */
  up: THREE.Vector3;
  length: number;
  width: number;
  cols: number;
  rows: number;
  /** Profile shape controller */
  profile:
    | 'ovate'
    | 'heart'
    | 'spatulate'
    | 'lance'
    | 'narrow_strap'
    | 'diamond'
    | 'serrated'
    | 'obcordate_lobe';
  curvature: number;
  cupDepth: number;
  waveAmp: number;
  waveFreq: number;
  twistRad: number;
  serration: number;
  bullate: number;
  baseColor: ColorTriple;
  tipColor: ColorTriple;
  veinColor: ColorTriple;
  variegation: PlantBotanicalSpec['variegation'];
  leafSeed: number;
  normHeightBase: number;
  normHeightSpan: number;
  apicalFactor: number;
  flexibility: number;
  thinness: number;
  /** Attachment-root thinness at v=0 (matches parent stem/petiole thinness so junction flutter=0 delta) */
  baseThinness?: number;
}

function leafWidthProfile(profile: LeafRenderOptions['profile'], v: number, serration: number): number {
  let w = 0;
  switch (profile) {
    case 'heart': {
      // Smooth rounded cordate leaf silhouette (Anubias): soft round base, full oval belly, gentle acuminate tip
      const base = Math.sin(clamp(v / 0.34, 0, 1) * Math.PI * 0.5);
      const belly = Math.pow(Math.sin(Math.pow(v, 0.72) * Math.PI), 0.72);
      w = (0.38 * base * (1 - v) + 0.76 * belly) * 1.08;
      break;
    }
    case 'ovate': {
      w = Math.sin(Math.pow(v, 0.72) * Math.PI);
      break;
    }
    case 'spatulate': {
      // Narrow petiole-like base expanding into rounded spoon tip (Glossostigma / Buce)
      w = Math.pow(v, 0.58) * Math.sin(Math.pow(v, 0.85) * Math.PI) * 1.26;
      break;
    }
    case 'diamond': {
      w = v < 0.45 ? Math.pow(v / 0.45, 0.75) : Math.pow((1 - v) / 0.55, 0.85);
      break;
    }
    case 'narrow_strap': {
      const base = Math.min(1, v * 5.5);
      const tip = Math.pow(clamp((1 - v) * 2.6, 0, 1), 0.65);
      w = base * tip;
      break;
    }
    case 'obcordate_lobe': {
      // Plump rounded heart-clover leaflet: cuneate wedge base swelling to broad rounded cheeks and soft outer clover shoulders
      const flare = Math.pow(v, 0.52);
      const roundEnd = v > 0.72 ? 1.0 - 0.42 * Math.pow((v - 0.72) / 0.28, 1.45) : 1.0;
      w = flare * roundEnd;
      break;
    }
    case 'serrated': {
      const env = Math.sin(Math.pow(v, 0.78) * Math.PI);
      const teeth = Math.abs(((v * 7.5) % 1) * 2 - 1);
      w = env * (1 - serration * 0.52 * (1 - teeth));
      break;
    }
    case 'lance':
    default: {
      w = Math.pow(Math.sin(Math.pow(v, 0.65) * Math.PI), 0.85);
      break;
    }
  }
  return Math.max(0.002, w);
}

/**
 * Procedurally sculpts a 3D curved, veined, cupped, wavy/bullate/variegated leaf blade with analytical grid normals.
 */
function addSculptedLeaf(mb: MeshBuilder, opts: LeafRenderOptions): void {
  const cols = Math.max(1, opts.cols);
  const rows = Math.max(2, opts.rows);

  const fwd = opts.forward.clone().normalize();
  const upRef = opts.up.clone().normalize();
  const right = new THREE.Vector3().crossVectors(fwd, upRef);
  if (right.lengthSq() < 1e-6) {
    right.set(1, 0, 0).cross(fwd);
    if (right.lengthSq() < 1e-6) right.set(0, 0, 1).cross(fwd);
  }
  right.normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

  const stride = cols + 1;
  const gridPos: THREE.Vector3[] = [];
  const gridCol: ColorTriple[] = [];
  const gridUV: [number, number][] = [];
  const gridH: number[] = [];

  const cRow: ColorTriple = { r: 0, g: 0, b: 0 };
  const cFinal: ColorTriple = { r: 0, g: 0, b: 0 };

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const wProfile = leafWidthProfile(opts.profile, v, opts.serration);
    const halfW = 0.5 * opts.width * wProfile;

    // Longitudinal parabolic arch along leaf blade
    const archAngle = opts.curvature * v * v * 1.15;
    const alongDist = opts.length * (v - 0.14 * opts.curvature * v * v * v);
    const dropDist = -opts.length * Math.sin(archAngle) * 0.42 * v;

    // Gentle heart-clover apical dimple on obcordate lobes (without sharp V-prongs)
    const notchPull =
      opts.profile === 'obcordate_lobe' && v > 0.78
        ? -opts.length * 0.085 * Math.pow((v - 0.78) / 0.22, 1.2)
        : 0;

    // Spine center point
    const spine = new THREE.Vector3()
      .copy(opts.origin)
      .addScaledVector(fwd, alongDist)
      .addScaledVector(up, dropDist);

    // Twist around spine tangent
    const twist = opts.twistRad * v;
    const cosTw = Math.cos(twist);
    const sinTw = Math.sin(twist);
    const rVec = new THREE.Vector3()
      .addScaledVector(right, cosTw)
      .addScaledVector(up, sinTw);
    const uVec = new THREE.Vector3()
      .addScaledVector(up, cosTw)
      .addScaledVector(right, -sinTw);

    mixColor(opts.baseColor, opts.tipColor, v, cRow);

    for (let c = 0; c <= cols; c++) {
      const uNorm = c / cols; // 0..1
      const uSigned = uNorm * 2 - 1; // -1..1
      const absU = Math.abs(uSigned);

      const u2 = uSigned * uSigned;
      // Smooth C2 parabolic transverse leaf camber + subtle sunken midrib groove (tapered cleanly to 0 at v=0 joint!)
      const cupTaper = Math.min(1, v * 4.0);
      const cupOffset =
        opts.cupDepth *
        opts.width *
        cupTaper *
        (0.42 * u2 - 0.14 * u2 * u2 - 0.06 * Math.exp(-u2 * 16));

      // Rounded cordate basal auricles on heart-shaped leaves (Anubias) — 0 at petiole joint v=0, swelling smoothly along basal lobe!
      const heartAuricle =
        opts.profile === 'heart' && v < 0.24
          ? -opts.length * 0.09 * Math.sin((v / 0.24) * Math.PI) * Math.sin(absU * Math.PI)
          : 0;

      // Ruffled margin undulation (tapers cleanly to 0 at petiole attachment v=0, strongest along lamina margins)
      const wave =
        opts.waveAmp *
        opts.width *
        0.24 *
        Math.min(1, v * 3.5) *
        absU *
        absU *
        Math.sin(v * Math.PI * opts.waveFreq + (uSigned > 0 ? 0 : 0.7) + opts.leafSeed);

      // Bullate blistered puckering between lateral veins (Cryptocoryne bullosa!)
      let pucker = 0;
      let puckerShade = 1.0;
      if (opts.bullate > 0.01) {
        const blister =
          Math.sin(v * Math.PI * 8.5) * Math.sin(clamp((absU - 0.08) / 0.85, 0, 1) * Math.PI);
        const dome = Math.max(0, blister) * (1 - 0.15 * absU);
        pucker = opts.bullate * opts.width * 0.22 * dome;
        puckerShade = 0.84 + 0.3 * dome;
      }

      const centerNotch = notchPull * (1 - absU * absU);

      const pos = new THREE.Vector3()
        .copy(spine)
        .addScaledVector(fwd, centerNotch + heartAuricle)
        .addScaledVector(rVec, uSigned * halfW)
        .addScaledVector(uVec, cupOffset + wave + pucker);

      // Botanical coloration: midrib + herringbone veins + variegation
      cFinal.r = cRow.r;
      cFinal.g = cRow.g;
      cFinal.b = cRow.b;

      const midribMask = Math.exp(-absU * absU * 38) * (1 - v * 0.65);
      const herringVein =
        opts.variegation === 'veined'
          ? Math.pow(Math.max(0, Math.cos((v * 9 - absU * 3.5) * Math.PI)), 8) *
            0.35 *
            (1 - absU * 0.5)
          : 0;
      const veinBlend = clamp(midribMask * 0.65 + herringVein, 0, 0.8);
      if (veinBlend > 0.01) {
        mixColor(cFinal, opts.veinColor, veinBlend, cFinal);
      }

      if (opts.variegation === 'pinto') {
        // Anubias Pinto organic variegated marbling: deep emerald-jade leaf with creamy-ivory patches
        const nVal = fbm2D(uSigned * 2.8 + opts.leafSeed * 1.7, v * 4.4 + opts.leafSeed * 3.1, 204);
        const emerald: ColorTriple = { r: 0.035, g: 0.24, b: 0.055 };
        const jade: ColorTriple = { r: 0.08, g: 0.38, b: 0.11 };
        const ivory: ColorTriple = { r: 0.72, g: 0.82, b: 0.68 };
        mixColor(emerald, jade, v * 0.65, cFinal);
        const patchT = clamp((nVal - 0.49) * 4.4, 0, 0.88);
        mixColor(cFinal, ivory, patchT * (1 - 0.25 * absU), cFinal);
        // Emerald midrib & margin veins typical of real Anubias Pinto
        mixColor(cFinal, emerald, clamp(midribMask * 0.72 + Math.pow(absU, 6) * 0.35, 0, 0.85), cFinal);
      } else if (opts.variegation === 'tiger_spots') {
        // Red Tiger Lotus dark burgundy-maroon radial blotches
        const spotNoise = fbm2D(
          uSigned * 4.8 + opts.leafSeed * 2.3,
          v * 5.6 + opts.leafSeed * 1.9,
          218
        );
        if (spotNoise > 0.54) {
          const spotStrength = clamp((spotNoise - 0.54) * 4.2, 0, 0.85);
          const darkMaroon: ColorTriple = { r: 0.09, g: 0.012, b: 0.04 };
          mixColor(cFinal, darkMaroon, spotStrength, cFinal);
        }
      } else if (opts.variegation === 'windelov_tips' && v > 0.65) {
        const tipGlow: ColorTriple = { r: 0.42, g: 0.82, b: 0.22 };
        mixColor(cFinal, tipGlow, (v - 0.65) / 0.35, cFinal);
      }

      scaleColor(cFinal, puckerShade * (0.88 + 0.14 * v), cFinal);

      // Conformal planar leaf-lamina UV mapping: U scales proportionally with physical lamina width wProfile
      // so U=0.5 stays dead-center on the 3D midrib from base (v=0) to apex (v=1) and herringbone veins
      // never suffer trapezoid affine triangle shear at tapered leaf tips or bases!
      const isNarrowLinear =
        opts.profile === 'narrow_strap' && opts.width / Math.max(0.01, opts.length) < 0.22;
      const uSpan = isNarrowLinear ? 0.14 : 0.94;
      const uTex = clamp(0.5 + 0.5 * uSigned * Math.min(1.06, wProfile) * uSpan, 0.01, 0.99);

      gridPos.push(pos);
      gridCol.push({ r: cFinal.r, g: cFinal.g, b: cFinal.b });
      gridUV.push([uTex, v]);
      gridH.push(clamp(opts.normHeightBase + opts.normHeightSpan * v, 0, 1));
    }
  }

  // Compute smooth vertex normals directly from the 2D parametric grid
  const baseVertIdx = mb.vertexCount;
  const dU = new THREE.Vector3();
  const dV = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let r = 0; r <= rows; r++) {
    const rPrev = Math.max(0, r - 1);
    const rNext = Math.min(rows, r + 1);
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const cPrev = Math.max(0, c - 1);
      const cNext = Math.min(cols, c + 1);

      dU.subVectors(gridPos[r * stride + cNext], gridPos[r * stride + cPrev]);
      dV.subVectors(gridPos[rNext * stride + c], gridPos[rPrev * stride + c]);
      // Front-face quad (a,b,d) = ((r,c),(r,c+1),(r+1,c)) has geometric normal (b-a)x(d-a) = dU x dV (+up)
      nrm.crossVectors(dU, dV);
      if (nrm.lengthSq() < 1e-12) nrm.copy(up);
      else nrm.normalize();

      const idx = r * stride + c;
      const p = gridPos[idx];
      const col = gridCol[idx];
      const uv = gridUV[idx];
      const rootThin = opts.baseThinness ?? 0.08;
      const vThin = lerp(rootThin, opts.thinness, Math.sqrt(v));
      mb.pushVertex(
        p.x,
        p.y,
        p.z,
        nrm.x,
        nrm.y,
        nrm.z,
        uv[0],
        uv[1],
        col.r,
        col.g,
        col.b,
        gridH[idx],
        vThin,
        clamp(opts.apicalFactor * (0.65 + 0.35 * v), 0, 1),
        opts.flexibility
      );
    }
  }

  for (let r = 0; r < rows; r++) {
    const row0 = baseVertIdx + r * stride;
    const row1 = baseVertIdx + (r + 1) * stride;
    for (let c = 0; c < cols; c++) {
      mb.pushQuad(row0 + c, row0 + c + 1, row1 + c + 1, row1 + c);
    }
  }
}

/**
 * Stamps a Sculta-sculpted watertight 3D botanical leaf blade (.glb) into the local leaf frame,
 * projecting exact conformal planar UVs (U=0.5 dead-center midrib), species variegation x baked AO,
 * and exact aBotany sway/SSS attributes.
 */
function stampScultaLeaf(mb: MeshBuilder, mesh: ScultaMeshData, opts: LeafRenderOptions): void {
  const fwd = opts.forward.clone().normalize();
  const upRef = opts.up.clone().normalize();
  const right = new THREE.Vector3().crossVectors(fwd, upRef);
  if (right.lengthSq() < 1e-6) {
    right.set(1, 0, 0).cross(fwd);
    if (right.lengthSq() < 1e-6) right.set(0, 0, 1).cross(fwd);
  }
  right.normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

  const zMin = mesh.min.z;
  const zSpan = Math.max(1e-4, mesh.max.z - zMin);
  const maxHalfX = Math.max(1e-4, Math.max(Math.abs(mesh.min.x), Math.abs(mesh.max.x)));
  const scaleX = opts.width / (2 * maxHalfX);
  const scaleZ = opts.length / zSpan;
  const scaleY = Math.min(opts.length, opts.width * 1.45);
  const rootThin = opts.baseThinness ?? 0.08;

  const baseVertIdx = mb.vertexCount;
  const vCount = mesh.positions.length / 3;
  const cFinal: ColorTriple = { r: 0, g: 0, b: 0 };
  const rVec = new THREE.Vector3();
  const uVec = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let i = 0; i < vCount; i++) {
    const px = mesh.positions[i * 3];
    const py = mesh.positions[i * 3 + 1];
    const pz = mesh.positions[i * 3 + 2];
    const nx = mesh.normals[i * 3];
    const ny = mesh.normals[i * 3 + 1];
    const nz = mesh.normals[i * 3 + 2];
    const ao = mesh.ao[i];

    const v = clamp((pz - zMin) / zSpan, 0, 1);
    const uSignedPhys = clamp(px / maxHalfX, -1, 1);
    const absU = Math.abs(uSignedPhys);

    const twist = opts.twistRad * v;
    const cosTw = Math.cos(twist);
    const sinTw = Math.sin(twist);
    rVec.set(0, 0, 0).addScaledVector(right, cosTw).addScaledVector(up, sinTw);
    uVec.set(0, 0, 0).addScaledVector(up, cosTw).addScaledVector(right, -sinTw);

    let pucker = 0;
    let puckerShade = 1.0;
    if (opts.bullate > 0.01) {
      const blister =
        Math.sin(v * Math.PI * 8.5) * Math.sin(clamp((absU - 0.08) / 0.85, 0, 1) * Math.PI);
      const dome = Math.max(0, blister) * (1 - 0.15 * absU);
      pucker = opts.bullate * opts.width * 0.2 * dome;
      puckerShade = 0.85 + 0.28 * dome;
    }

    pos
      .copy(opts.origin)
      .addScaledVector(rVec, px * scaleX)
      .addScaledVector(uVec, py * scaleY + pucker)
      .addScaledVector(fwd, (pz - zMin) * scaleZ);

    nrm
      .set(0, 0, 0)
      .addScaledVector(rVec, nx / Math.max(1e-4, scaleX))
      .addScaledVector(uVec, ny / Math.max(1e-4, scaleY))
      .addScaledVector(fwd, nz / Math.max(1e-4, scaleZ));
    if (nrm.lengthSq() < 1e-10) nrm.copy(uVec);
    else nrm.normalize();

    mixColor(opts.baseColor, opts.tipColor, v, cFinal);
    const midribMask = Math.exp(-absU * absU * 38) * (1 - v * 0.65);
    const herringVein =
      opts.variegation === 'veined'
        ? Math.pow(Math.max(0, Math.cos((v * 9 - absU * 3.5) * Math.PI)), 8) *
          0.35 *
          (1 - absU * 0.5)
        : 0;
    const veinBlend = clamp(midribMask * 0.65 + herringVein, 0, 0.8);
    if (veinBlend > 0.01) {
      mixColor(cFinal, opts.veinColor, veinBlend, cFinal);
    }

    if (opts.variegation === 'pinto') {
      const nVal = fbm2D(uSignedPhys * 2.8 + opts.leafSeed * 1.7, v * 4.4 + opts.leafSeed * 3.1, 204);
      const emerald: ColorTriple = { r: 0.035, g: 0.24, b: 0.055 };
      const jade: ColorTriple = { r: 0.08, g: 0.38, b: 0.11 };
      const ivory: ColorTriple = { r: 0.72, g: 0.82, b: 0.68 };
      mixColor(emerald, jade, v * 0.65, cFinal);
      const patchT = clamp((nVal - 0.49) * 4.4, 0, 0.88);
      mixColor(cFinal, ivory, patchT * (1 - 0.25 * absU), cFinal);
      mixColor(cFinal, emerald, clamp(midribMask * 0.72 + Math.pow(absU, 6) * 0.35, 0, 0.85), cFinal);
    } else if (opts.variegation === 'windelov_tips' && v > 0.65) {
      const tipGlow: ColorTriple = { r: 0.42, g: 0.82, b: 0.22 };
      mixColor(cFinal, tipGlow, (v - 0.65) / 0.35, cFinal);
    }

    scaleColor(cFinal, ao * puckerShade * (0.9 + 0.12 * v), cFinal);

    // Conformal planar UVs: x=0 stays U=0.500000 dead-center on midrib with zero affine shear!
    const uTex = clamp(0.5 + 0.47 * uSignedPhys, 0.01, 0.99);
    const hVert = clamp(opts.normHeightBase + opts.normHeightSpan * v, 0, 1);
    const vThin = lerp(rootThin, opts.thinness, Math.sqrt(v));

    mb.pushVertex(
      pos.x,
      pos.y,
      pos.z,
      nrm.x,
      nrm.y,
      nrm.z,
      uTex,
      v,
      cFinal.r,
      cFinal.g,
      cFinal.b,
      hVert,
      vThin,
      clamp(opts.apicalFactor * (0.65 + 0.35 * v), 0, 1),
      opts.flexibility
    );
  }

  for (let i = 0; i < mesh.indices.length; i += 3) {
    mb.pushTri(
      baseVertIdx + mesh.indices[i],
      baseVertIdx + mesh.indices[i + 1],
      baseVertIdx + mesh.indices[i + 2]
    );
  }
}

/**
 * Stamps a flush bark-hugging Sculta C1-blended epiphyte rhizome (.glb) at local y = -0.002
 * (zero floating air gap, zero vertical toothpick stilts!).
 */
function stampScultaRhizome(
  mb: MeshBuilder,
  mesh: ScultaMeshData,
  rhizomeLen: number,
  pal: Palette
): void {
  const xSpan = Math.max(1e-4, mesh.max.x - mesh.min.x);
  const ySpan = Math.max(1e-4, mesh.max.y - mesh.min.y);
  const s = rhizomeLen / xSpan;
  const baseVertIdx = mb.vertexCount;
  const vCount = mesh.positions.length / 3;
  const cTmp: ColorTriple = { r: 0, g: 0, b: 0 };

  for (let i = 0; i < vCount; i++) {
    const px = mesh.positions[i * 3];
    const py = mesh.positions[i * 3 + 1];
    const pz = mesh.positions[i * 3 + 2];
    const nx = mesh.normals[i * 3];
    const ny = mesh.normals[i * 3 + 1];
    const nz = mesh.normals[i * 3 + 2];
    const ao = mesh.ao[i];

    const tLong = clamp((px - mesh.min.x) / xSpan, 0, 1);
    const tHeight = clamp((py - mesh.min.y) / ySpan, 0, 1);
    mixColor(pal.underside, pal.stem, clamp(0.3 + 0.7 * tHeight, 0, 1), cTmp);
    scaleColor(cTmp, ao * (0.9 + 0.1 * ny), cTmp);

    mb.pushVertex(
      px * s,
      (py - mesh.min.y) * s - 0.002,
      pz * s,
      nx,
      ny,
      nz,
      0.46 + 0.08 * tHeight,
      tLong,
      cTmp.r,
      cTmp.g,
      cTmp.b,
      0.04 * tHeight,
      0.05,
      0.08 * tHeight,
      0.12
    );
  }

  for (let i = 0; i < mesh.indices.length; i += 3) {
    mb.pushTri(
      baseVertIdx + mesh.indices[i],
      baseVertIdx + mesh.indices[i + 1],
      baseVertIdx + mesh.indices[i + 2]
    );
  }
}

/**
 * Stamps the Sculta multi-lobed velvety moss mound cushion (.glb) flush at y = -0.002
 * as a solid plush moss pad hugging driftwood, rocks, and bonsai canopies.
 */
function stampScultaMossCushion(
  mb: MeshBuilder,
  mesh: ScultaMeshData,
  spec: PlantBotanicalSpec,
  pal: Palette
): void {
  const xSpan = Math.max(1e-4, mesh.max.x - mesh.min.x);
  const ySpan = Math.max(1e-4, mesh.max.y - mesh.min.y);
  const zSpan = Math.max(1e-4, mesh.max.z - mesh.min.z);
  const scaleXZ = (spec.clumpRadius * 1.15) / Math.max(xSpan, zSpan);
  const scaleY = (spec.maxHeight * 0.36) / ySpan;

  const baseVertIdx = mb.vertexCount;
  const vCount = mesh.positions.length / 3;
  const cTmp: ColorTriple = { r: 0, g: 0, b: 0 };

  for (let i = 0; i < vCount; i++) {
    const px = mesh.positions[i * 3];
    const py = mesh.positions[i * 3 + 1];
    const pz = mesh.positions[i * 3 + 2];
    const nx = mesh.normals[i * 3];
    const ny = mesh.normals[i * 3 + 1];
    const nz = mesh.normals[i * 3 + 2];
    const ao = mesh.ao[i];

    const hFrac = clamp((py - mesh.min.y) / ySpan, 0, 1);
    mixColor(pal.underside, pal.mature, hFrac * 0.85, cTmp);
    if (hFrac > 0.72) {
      mixColor(cTmp, pal.base, (hFrac - 0.72) * 1.8, cTmp);
    }
    scaleColor(cTmp, ao * (0.85 + 0.16 * ny), cTmp);

    const uTex = clamp(0.5 + 0.42 * (px / (xSpan * 0.5)), 0.04, 0.96);
    const vTex = clamp(0.5 + 0.42 * (pz / (zSpan * 0.5)), 0.04, 0.96);

    mb.pushVertex(
      px * scaleXZ,
      (py - mesh.min.y) * scaleY - 0.002,
      pz * scaleXZ,
      nx / scaleXZ,
      ny / scaleY,
      nz / scaleXZ,
      uTex,
      vTex,
      cTmp.r,
      cTmp.g,
      cTmp.b,
      hFrac * 0.38,
      0.58 + 0.25 * hFrac,
      hFrac * 0.55,
      spec.flexibility * 0.45
    );
  }

  for (let i = 0; i < mesh.indices.length; i += 3) {
    mb.pushTri(
      baseVertIdx + mesh.indices[i],
      baseVertIdx + mesh.indices[i + 1],
      baseVertIdx + mesh.indices[i + 2]
    );
  }
}

/**
 * Stamps the Sculta cleft cordate Red Tiger Lotus 3D solid lily pad (.glb) onto petiole tip p2,
 * preserving exact dead-center U=0.5 midrib alignment and burgundy Tiger Lotus mottling.
 */
function stampScultaLotusPad(
  mb: MeshBuilder,
  mesh: ScultaMeshData,
  p2: THREE.Vector3,
  padFwd: THREE.Vector3,
  padRight: THREE.Vector3,
  padUp: THREE.Vector3,
  padRadius: number,
  padBaseH: number,
  frac: number,
  pal: Palette,
  spec: PlantBotanicalSpec,
  leafIdx: number
): void {
  const maxExt = Math.max(
    1e-4,
    Math.abs(mesh.min.x),
    Math.abs(mesh.max.x),
    Math.abs(mesh.max.z)
  );
  const scale = padRadius / maxExt;
  const baseVertIdx = mb.vertexCount;
  const vCount = mesh.positions.length / 3;

  const cPad: ColorTriple = { r: 0, g: 0, b: 0 };
  const veinTint: ColorTriple = { r: pal.stem.r * 1.15, g: pal.stem.g * 0.9, b: pal.stem.b };
  const darkSpot: ColorTriple = { r: 0.065, g: 0.008, b: 0.028 };
  const pos = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let i = 0; i < vCount; i++) {
    const px = mesh.positions[i * 3]; // along padRight
    const py = mesh.positions[i * 3 + 1]; // along padUp
    const pz = mesh.positions[i * 3 + 2]; // along padFwd (sinus < 0, apex > 0)
    const nx = mesh.normals[i * 3];
    const ny = mesh.normals[i * 3 + 1];
    const nz = mesh.normals[i * 3 + 2];
    const ao = mesh.ao[i];

    const lx = pz * scale;
    const lz = px * scale;
    const ly = py * scale;

    pos
      .copy(p2)
      .addScaledVector(padFwd, lx)
      .addScaledVector(padRight, lz)
      .addScaledVector(padUp, ly);

    nrm
      .set(0, 0, 0)
      .addScaledVector(padFwd, nz)
      .addScaledVector(padRight, nx)
      .addScaledVector(padUp, ny);
    if (nrm.lengthSq() < 1e-10) nrm.copy(padUp);
    else nrm.normalize();

    const rFrac = clamp(Math.hypot(lx, lz) / Math.max(1e-4, padRadius), 0, 1);
    mixColor(pal.mature, frac > 0.58 ? pal.highLight : pal.base, rFrac * 0.7, cPad);
    const normZ = lz / Math.max(1e-4, padRadius);
    const normX = lx / Math.max(1e-4, padRadius);
    const midribVein =
      normX > -0.05 ? Math.exp(-normZ * normZ * 64) * (1 - clamp(normX, 0, 1) * 0.55) * 0.42 : 0;
    const theta = Math.atan2(normZ, normX);
    const radialVein = Math.pow(Math.max(0, Math.cos(theta * 5)), 10) * (1 - rFrac * 0.5) * 0.26;
    const totalVein = clamp(midribVein + radialVein, 0, 0.58);
    if (totalVein > 0.01) {
      mixColor(cPad, veinTint, totalVein, cPad);
    }
    const spotN = fbm2D(lx * 13 + leafIdx * 3.7, lz * 13 + leafIdx * 2.1, 218);
    if (spotN > 0.5) {
      mixColor(cPad, darkSpot, clamp((spotN - 0.5) * 4.2, 0, 0.88), cPad);
    }
    scaleColor(cPad, ao, cPad);

    // Exact dead-center U=0.5 midrib alignment matching plant_leaf_detail.webp
    const uPad = clamp(0.5 + 0.46 * normZ, 0.02, 0.98);
    const vPad = clamp(0.24 + 0.62 * normX + 0.14 * Math.abs(normZ), 0.03, 0.98);

    mb.pushVertex(
      pos.x,
      pos.y,
      pos.z,
      nrm.x,
      nrm.y,
      nrm.z,
      uPad,
      vPad,
      cPad.r,
      cPad.g,
      cPad.b,
      clamp(padBaseH + 0.06 * rFrac, 0.25, 1.0),
      lerp(0.08, 0.88, Math.sqrt(rFrac)),
      0.65 + 0.35 * frac,
      spec.flexibility
    );
  }

  for (let i = 0; i < mesh.indices.length; i += 3) {
    mb.pushTri(
      baseVertIdx + mesh.indices[i],
      baseVertIdx + mesh.indices[i + 1],
      baseVertIdx + mesh.indices[i + 2]
    );
  }
}

/* ============================================================================
 * 1. CREEPING CARPET BUILDER (HC Cuba, Monte Carlo, Glosso, Hydrocotyle, Marsilea, Staurogyne)
 * ========================================================================== */
function buildCreepingCarpet(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';

  if (spec.leafShape === 'decussate_carpet' || spec.leafShape === 'pillow_orbicular') {
    // Staurogyne repens & 微果草 (Micranthemum umbrosum): pillowy dome bush of 90° decussate opposite shoots
    const isOrbicular = spec.leafShape === 'pillow_orbicular';
    const shootCount = spec.stemCount;
    const nodes = spec.nodesPerStem;
    const leafCols = 2;
    const leafRows = isHigh ? 3 : isOrbicular ? 3 : 2;
    const lodWidthMul = isHigh ? 1.0 : 1.08;
    const goldenAngle = 2.39996323;

    for (let s = 0; s < shootCount; s++) {
      // Concentric dome ordering: s=0..center peak (1.16x), mid ring (0.82x), outer perimeter (0.46x)
      const ringFrac = shootCount <= 1 ? 0 : s / (shootCount - 1);
      const angle = s * goldenAngle + (rng() - 0.5) * 0.28;
      const dist = Math.pow(ringFrac, 0.72) * spec.clumpRadius * (isOrbicular ? 0.78 : 0.68);
      const sx = Math.cos(angle) * dist;
      const sz = Math.sin(angle) * dist;

      const domeMul = lerp(1.16, 0.46, Math.pow(ringFrac, 0.88)) * (0.94 + 0.12 * rng());
      const shootH = spec.maxHeight * 0.86 * domeMul;
      const lean = (isOrbicular ? 0.28 : 0.16) + 0.36 * ringFrac;

      const pts: THREE.Vector3[] = [new THREE.Vector3(sx * 0.85, -0.07, sz * 0.85)];
      for (let k = 0; k <= nodes; k++) {
        const t = k / nodes;
        const sArch = Math.sin(t * Math.PI * 0.85) * 0.35 + t * t * 0.65;
        pts.push(
          new THREE.Vector3(
            sx + Math.cos(angle) * lean * shootH * sArch,
            shootH * t * (1 - 0.08 * ringFrac * t),
            sz + Math.sin(angle) * lean * shootH * sArch
          )
        );
      }
      addSplineTube(
        mb,
        pts,
        isOrbicular ? 0.008 : 0.015,
        isOrbicular ? 0.0045 : 0.008,
        3,
        pal.stem,
        pal.base,
        0,
        0.88,
        0.1,
        0.85,
        spec.flexibility
      );

      const baseYaw = rng() * Math.PI;
      const maxShootIdx = pts.length - 1;
      for (let k = 1; k <= nodes; k++) {
        const t = k / nodes;
        const ptIdx = k + 1;
        const hShootNode = 0.88 * (ptIdx / maxShootIdx);
        const nodePos = pts[ptIdx];
        const tang = new THREE.Vector3().subVectors(pts[ptIdx], pts[ptIdx - 1]).normalize();
        // True 90-degree decussate alternating leaf pairs along stem
        const pairYaw = baseYaw + k * (Math.PI * 0.5);
        const sizeScale =
          k === nodes
            ? 0.78
            : 0.76 + 0.36 * Math.sin(t * Math.PI * 0.85);
        const leavesAtNode = k === nodes ? 4 : 2;

        for (let side = 0; side < leavesAtNode; side++) {
          const yaw =
            leavesAtNode === 4
              ? pairYaw + side * (Math.PI * 0.5) + 0.35
              : pairYaw + side * Math.PI;
          const pitch =
            k === nodes
              ? 0.24 + (side % 2) * 0.18
              : lerp(0.14, 0.44, t);
          const radial = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
          const fwd = radial
            .multiplyScalar(Math.cos(pitch))
            .addScaledVector(tang, Math.sin(pitch))
            .normalize();

          addSculptedLeaf(mb, {
            origin: nodePos,
            forward: fwd,
            up: tang,
            length: spec.leafLength * sizeScale,
            width: spec.leafWidth * sizeScale * (isOrbicular ? 1.08 : 1.0) * lodWidthMul,
            cols: leafCols,
            rows: leafRows,
            profile: isOrbicular ? 'ovate' : 'lance',
            curvature: spec.leafCurvature,
            cupDepth: isOrbicular ? 0.22 : 0.14,
            waveAmp: spec.leafWave,
            waveFreq: isOrbicular ? 2 : 3,
            twistRad: (rng() - 0.5) * 0.14,
            serration: 0,
            bullate: 0,
            baseColor: k === nodes ? pal.base : pal.mature,
            tipColor: t > 0.72 ? pal.highLight : pal.base,
            veinColor: pal.stem,
            variegation: spec.variegation,
            leafSeed: rng() * 10,
            normHeightBase: hShootNode,
            normHeightSpan: 0.12,
            apicalFactor: Math.pow(t, 0.85),
            flexibility: spec.flexibility,
            thinness: isOrbicular ? 0.94 : 0.78,
          });
        }
      }
    }
    return;
  }

  // Creeping stolon/runner cushion tuft (HC Cuba, Monte Carlo, Glosso, Hydrocotyle tripartita, Marsilea)
  // Preserve 100% identical runner & node counts across High/Low LOD (only simplify quad subdivisions!)
  const runnerCount = spec.stemCount;
  const nodesPerRunner = spec.nodesPerStem;
  const carpetWidthMul = isHigh ? 1.0 : 1.08;

  for (let r = 0; r < runnerCount; r++) {
    const ringFrac = runnerCount <= 1 ? 0 : r / (runnerCount - 1);
    const baseAngle = (r / runnerCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
    const runnerLen = spec.clumpRadius * (0.42 + 0.65 * Math.pow(ringFrac, 0.65));
    const startRad = Math.min(runnerLen * 0.35, 0.016 + 0.024 * ringFrac);
    const runnerPts: THREE.Vector3[] = [
      new THREE.Vector3(Math.cos(baseAngle) * startRad * 0.5, -0.07, Math.sin(baseAngle) * startRad * 0.5),
    ];
    const curveDrift = (rng() - 0.5) * 0.58;

    for (let n = 0; n <= nodesPerRunner; n++) {
      const t = n / nodesPerRunner;
      const a = baseAngle + curveDrift * t;
      const rad = lerp(startRad, runnerLen, t);
      // Gentle mounding arch along stolon: taller in center, hugging soil at perimeter (staggered per runner to prevent Z-fighting!)
      const archY =
        0.012 +
        (r % 3) * 0.004 +
        (1 - t * 0.75) * spec.maxHeight * 0.16 * (1 - ringFrac * 0.45) +
        Math.sin(t * Math.PI) * 0.022;
      runnerPts.push(new THREE.Vector3(Math.cos(a) * rad, archY, Math.sin(a) * rad));
    }

    addSplineTube(
      mb,
      runnerPts,
      0.008,
      0.005,
      3,
      pal.stem,
      pal.stem,
      0.0,
      0.16,
      0.05,
      0.25,
      spec.flexibility
    );

    const maxRunnerIdx = runnerPts.length - 1;
    for (let n = 0; n <= nodesPerRunner; n++) {
      if (n === 0 && r > 1) continue;
      const nodeFrac = n / nodesPerRunner;
      const runnerIdx = n + 1;
      const hRunnerNode = 0.16 * (runnerIdx / maxRunnerIdx);
      const nodeBase = runnerPts[runnerIdx];
      // Strong cushion dome height gradation: center 1.15x -> mid 0.80x -> outer perimeter 0.44x
      const radialNorm = clamp(nodeBase.length() / Math.max(0.08, spec.clumpRadius), 0, 1.15);
      const domeHeightMul = lerp(1.16, 0.44, clamp(Math.pow(radialNorm, 0.85), 0, 1));
      const petioleH = spec.maxHeight * domeHeightMul * (0.72 + 0.34 * rng());
      const tiltX = Math.cos(baseAngle) * 0.18 * nodeFrac + (rng() - 0.5) * 0.22;
      const tiltZ = Math.sin(baseAngle) * 0.18 * nodeFrac + (rng() - 0.5) * 0.22;
      const crown = new THREE.Vector3(
        nodeBase.x + tiltX * petioleH,
        nodeBase.y + petioleH,
        nodeBase.z + tiltZ * petioleH
      );
      const hCrown = clamp(0.45 + 0.32 * domeHeightMul, 0.25, 0.78);

      addSplineTube(
        mb,
        [nodeBase, crown],
        0.006,
        0.004,
        3,
        pal.stem,
        pal.base,
        hRunnerNode,
        hCrown,
        0.2,
        0.7,
        spec.flexibility
      );

      const yawBase = rng() * Math.PI * 2;
      const leafScale = 0.78 + 0.4 * rng();

      if (spec.leafShape === 'clover_3') {
        // 天胡荽 (Hydrocotyle tripartita): 3 rounded heart-clover lobes radiating at 115° with staggered micro-pitch (zero Z-fighting!)
        const lobeAngles = [-1.98, 0, 1.98];
        for (let l = 0; l < 3; l++) {
          const a = yawBase + lobeAngles[l];
          const pitch = 0.11 + (l - 1) * 0.065 + (rng() - 0.5) * 0.09;
          const fwd = new THREE.Vector3(Math.cos(a), pitch, Math.sin(a)).normalize();
          addSculptedLeaf(mb, {
            origin: crown,
            forward: fwd,
            up: new THREE.Vector3(0, 1, 0),
            length: spec.leafLength * 0.58 * leafScale,
            width: spec.leafWidth * 0.54 * leafScale * carpetWidthMul,
            cols: 2,
            rows: isHigh ? 3 : 2,
            profile: 'obcordate_lobe',
            curvature: 0.24,
            cupDepth: 0.09,
            waveAmp: 0.12,
            waveFreq: 2,
            twistRad: (l - 1) * 0.08 + (rng() - 0.5) * 0.1,
            serration: 0,
            bullate: 0,
            baseColor: pal.stem,
            tipColor: pal.base,
            veinColor: pal.mature,
            variegation: 'none',
            leafSeed: rng() * 10,
            normHeightBase: hCrown,
            normHeightSpan: 0.22,
            apicalFactor: 0.75,
            flexibility: spec.flexibility,
            thinness: 0.92,
          });
        }
      } else if (spec.leafShape === 'clover_4') {
        // 四叶萍 (Marsilea hirsuta): 4 cruciform rounded clover leaflets with alternating micro-pitch (zero coplanar Z-fighting!)
        for (let l = 0; l < 4; l++) {
          const a = yawBase + l * (Math.PI * 0.5) + (rng() - 0.5) * 0.08;
          const pitch = 0.09 + (l % 2) * 0.075 + l * 0.022;
          const fwd = new THREE.Vector3(Math.cos(a), pitch, Math.sin(a)).normalize();
          addSculptedLeaf(mb, {
            origin: crown,
            forward: fwd,
            up: new THREE.Vector3(0, 1, 0),
            length: spec.leafLength * 0.54 * leafScale,
            width: spec.leafWidth * 0.48 * leafScale * carpetWidthMul,
            cols: 2,
            rows: isHigh ? 3 : 2,
            profile: 'obcordate_lobe',
            curvature: 0.22,
            cupDepth: 0.08,
            waveAmp: 0.05,
            waveFreq: 2,
            twistRad: ((l % 2) * 2 - 1) * 0.07,
            serration: 0,
            bullate: 0,
            baseColor: pal.mature,
            tipColor: pal.base,
            veinColor: pal.stem,
            variegation: 'none',
            leafSeed: rng() * 10,
            normHeightBase: hCrown,
            normHeightSpan: 0.22,
            apicalFactor: 0.7,
            flexibility: spec.flexibility,
            thinness: 0.85,
          });
        }
      } else {
        // HC Cuba, Monte Carlo, Glossostigma: 90° decussate paired cupped ovate or spatulate cushion leaflets
        const profile = spec.leafShape === 'spatulate' ? 'spatulate' : 'ovate';
        const decussateYaw = yawBase + n * (Math.PI * 0.5);
        const pairs = n === 0 && r < 2 ? 4 : 2;
        for (let side = 0; side < pairs; side++) {
          const a =
            pairs === 4
              ? decussateYaw + side * (Math.PI * 0.5)
              : decussateYaw + side * Math.PI + (rng() - 0.5) * 0.18;
          const pitch = 0.15 + (side % 2) * 0.09 + (side >= 2 ? 0.14 : 0) + rng() * 0.18;
          const fwd = new THREE.Vector3(Math.cos(a), pitch, Math.sin(a)).normalize();
          addSculptedLeaf(mb, {
            origin: crown,
            forward: fwd,
            up: new THREE.Vector3(0, 1, 0),
            length: spec.leafLength * leafScale * (pairs === 4 && side >= 2 ? 0.82 : 1.0),
            width:
              spec.leafWidth *
              leafScale *
              (pairs === 4 && side >= 2 ? 0.82 : 1.0) *
              carpetWidthMul,
            cols: 2,
            rows: 2,
            profile,
            curvature: spec.leafCurvature,
            cupDepth: 0.14,
            waveAmp: spec.leafWave,
            waveFreq: 2,
            twistRad: (rng() - 0.5) * 0.16,
            serration: 0,
            bullate: 0,
            baseColor: pal.mature,
            tipColor: nodeFrac < 0.35 ? pal.highLight : pal.base,
            veinColor: pal.stem,
            variegation: 'none',
            leafSeed: rng() * 10,
            normHeightBase: hCrown,
            normHeightSpan: 0.22,
            apicalFactor: 0.82,
            flexibility: spec.flexibility,
            thinness: 0.9,
          });
        }
      }
    }
  }
}

/* ============================================================================
 * 2. GRASS / RUSH CLUSTER BUILDER (Eleocharis parvula, mini, Utricularia, Lilaeopsis)
 * ========================================================================== */
function buildGrassTuft(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';

  const bladeCount = spec.stemCount;
  const segs = isHigh ? Math.min(4, spec.nodesPerStem) : 3;
  const cols: number = 1;
  const grassWidthMul = isHigh ? 1.0 : 1.1;

  const goldenAngle = 2.39996323;
  for (let b = 0; b < bladeCount; b++) {
    const tierFrac = bladeCount <= 1 ? 0 : b / (bladeCount - 1);
    const azimuth = b * goldenAngle + (rng() - 0.5) * 0.28;
    const radialFrac = Math.pow(tierFrac, 0.68);
    const baseR = radialFrac * spec.clumpRadius * 0.52;
    const bx = Math.cos(azimuth) * baseR;
    const bz = Math.sin(azimuth) * baseR;

    // Dome height gradation: tall central crown (1.16x) -> mid ring (0.82x) -> low outer blades (0.46x)
    const domeMul = lerp(1.16, 0.46, Math.pow(radialFrac, 0.9)) * (0.9 + 0.2 * rng());
    const len = spec.leafLength * domeMul;
    const arch = spec.leafCurvature * (0.34 + 0.88 * radialFrac);
    const yaw = azimuth + (rng() - 0.5) * 0.55;
    const dirX = Math.cos(yaw);
    const dirZ = Math.sin(yaw);
    const perpX = -dirZ;
    const perpZ = dirX;

    const baseVert = mb.vertexCount;
    const stride = cols + 1;
    const cTmp: ColorTriple = { r: 0, g: 0, b: 0 };

    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      // Smooth cantilever arch from sub-soil root collar (y=-0.07) to gracefully curved tip
      const theta = arch * v * v * 1.35;
      const reach = len * Math.sin(Math.min(1.45, theta + 0.18 * v)) * (0.55 + 0.45 * v);
      const aboveGroundH = len * v * Math.cos(Math.min(1.32, theta * 0.72));
      const height = lerp(-0.07, Math.max(0.004, aboveGroundH), Math.min(1, v * 4.5));
      const hBlade = clamp((v - 0.08) / 0.92, 0, 1);

      // Subtle wavy wiggle for Utricularia graminifolia
      const wiggle =
        spec.leafWave * 0.04 * Math.sin(v * Math.PI * 3.2 + b * 1.7) * v;

      const cx = bx + dirX * reach + perpX * wiggle;
      const cy = height;
      const cz = bz + dirZ * reach + perpZ * wiggle;

      const halfW = 0.5 * spec.leafWidth * grassWidthMul * Math.pow(1 - v * 0.94, 0.58);
      mixColor(pal.stem, pal.base, Math.pow(v, 0.7), cTmp);
      if (v > 0.7) {
        mixColor(cTmp, pal.highLight, (v - 0.7) * 0.5, cTmp);
      }

      // Outward blade normal
      const nxBase = -dirX * Math.cos(theta) * 0.5;
      const nyBase = Math.sin(theta) * 0.7 + 0.45;
      const nzBase = -dirZ * Math.cos(theta) * 0.5;

      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const uSign = u * 2 - 1;
        const vFold = cols === 2 ? (1 - Math.abs(uSign)) * halfW * 0.35 : 0;
        mb.pushVertex(
          cx + perpX * uSign * halfW - dirX * vFold,
          cy + vFold * 0.3,
          cz + perpZ * uSign * halfW - dirZ * vFold,
          nxBase + perpX * uSign * 0.35,
          nyBase,
          nzBase + perpZ * uSign * 0.35,
          0.44 + 0.12 * u,
          v,
          cTmp.r,
          cTmp.g,
          cTmp.b,
          hBlade,
          0.9,
          v,
          spec.flexibility
        );
      }
    }

    for (let s = 0; s < segs; s++) {
      const r0 = baseVert + s * stride;
      const r1 = baseVert + (s + 1) * stride;
      for (let c = 0; c < cols; c++) {
        mb.pushQuad(r0 + c, r0 + c + 1, r1 + c + 1, r1 + c);
      }
    }
  }
}

/* ============================================================================
 * 3. MOSS CUSHION BUILDER (Christmas, Weeping, Flame, Fissidens, Riccia, Coral)
 * ========================================================================== */
function addDichotomousThallus(
  mb: MeshBuilder,
  pos: THREE.Vector3,
  dir: THREE.Vector3,
  up: THREE.Vector3,
  len: number,
  width: number,
  depth: number,
  maxDepth: number,
  colBase: ColorTriple,
  colTip: ColorTriple,
  flexibility: number,
  rng: () => number,
  normHStart = 0.04,
  normHEnd = 0.72,
  thinStart = 0.08,
  thinEnd = 0.95,
  apicalStart = 0.15,
  apicalEnd = 0.9
): void {
  const right = new THREE.Vector3().crossVectors(dir, up);
  if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
  else right.normalize();
  const realUp = new THREE.Vector3().crossVectors(right, dir).normalize();

  const end = pos.clone().addScaledVector(dir, len);
  const t0 = 1 - depth / maxDepth;
  const t1 = 1 - (depth - 1) / maxDepth;

  // Inherit exact parent normHeight & thinness at attachment root so GPU sway/drape/flutter never detaches pinnae!
  const h0 = lerp(normHStart, normHEnd, t0);
  const h1 = lerp(normHStart, normHEnd, t1);
  const th0 = lerp(thinStart, thinEnd, t0);
  const th1 = lerp(thinStart, thinEnd, t1);
  const ap0 = lerp(apicalStart, apicalEnd, t0);
  const ap1 = lerp(apicalStart, apicalEnd, t1);

  const c0: ColorTriple = { r: 0, g: 0, b: 0 };
  const c1: ColorTriple = { r: 0, g: 0, b: 0 };
  mixColor(colBase, colTip, t0, c0);
  mixColor(colBase, colTip, t1, c1);

  if (depth <= 1) {
    // Crisp tapered 1-triangle terminal needle/thallus tip (50% fewer pinna tris, sharper botanical tip!)
    const wBase = width * 0.58;
    const v0 = mb.pushVertex(
      pos.x - right.x * wBase,
      pos.y - right.y * wBase,
      pos.z - right.z * wBase,
      realUp.x,
      realUp.y,
      realUp.z,
      0.44,
      t0,
      c0.r,
      c0.g,
      c0.b,
      h0,
      th0,
      ap0,
      flexibility
    );
    const v1 = mb.pushVertex(
      pos.x + right.x * wBase,
      pos.y + right.y * wBase,
      pos.z + right.z * wBase,
      realUp.x,
      realUp.y,
      realUp.z,
      0.56,
      t0,
      c0.r,
      c0.g,
      c0.b,
      h0,
      th0,
      ap0,
      flexibility
    );
    const vTip = mb.pushVertex(
      end.x,
      end.y,
      end.z,
      realUp.x,
      realUp.y,
      realUp.z,
      0.5,
      t1,
      c1.r,
      c1.g,
      c1.b,
      h1,
      th1,
      ap1,
      flexibility
    );
    mb.pushTri(v0, v1, vTip);
    return;
  }

  const w0 = width * 0.5;
  const w1 = width * 0.44;
  const v0 = mb.pushVertex(
    pos.x - right.x * w0,
    pos.y - right.y * w0,
    pos.z - right.z * w0,
    realUp.x,
    realUp.y,
    realUp.z,
    0.44,
    t0,
    c0.r,
    c0.g,
    c0.b,
    h0,
    th0,
    ap0,
    flexibility
  );
  const v1 = mb.pushVertex(
    pos.x + right.x * w0,
    pos.y + right.y * w0,
    pos.z + right.z * w0,
    realUp.x,
    realUp.y,
    realUp.z,
    0.56,
    t0,
    c0.r,
    c0.g,
    c0.b,
    h0,
    th0,
    ap0,
    flexibility
  );
  const v2 = mb.pushVertex(
    end.x + right.x * w1,
    end.y + right.y * w1,
    end.z + right.z * w1,
    realUp.x,
    realUp.y,
    realUp.z,
    0.56,
    t1,
    c1.r,
    c1.g,
    c1.b,
    h1,
    th1,
    ap1,
    flexibility
  );
  const v3 = mb.pushVertex(
    end.x - right.x * w1,
    end.y - right.y * w1,
    end.z - right.z * w1,
    realUp.x,
    realUp.y,
    realUp.z,
    0.44,
    t1,
    c1.r,
    c1.g,
    c1.b,
    h1,
    th1,
    ap1,
    flexibility
  );
  mb.pushQuad(v0, v1, v2, v3);

  // Y-fork bifurcation into 2 diverging pads sharing exact (end, h1, th1) at the fork (3D dihedral lift avoids coplanar Z-fighting!)
  const spread = 0.44 + (rng() - 0.5) * 0.14;
  const rawLift = (rng() - 0.42) * 0.24;
  const lift = Math.abs(rawLift) < 0.15 ? (rawLift >= 0 ? 0.15 : -0.15) : rawLift;
  const dLeft = dir
    .clone()
    .addScaledVector(right, -spread)
    .addScaledVector(realUp, lift)
    .normalize();
  const dRight = dir
    .clone()
    .addScaledVector(right, spread)
    .addScaledVector(realUp, -lift * 0.85)
    .normalize();

  const upLeft = realUp.clone().addScaledVector(right, 0.24).normalize();
  const upRight = realUp.clone().addScaledVector(right, -0.24).normalize();

  addDichotomousThallus(
    mb,
    end,
    dLeft,
    upLeft,
    len * 0.82,
    width * 0.84,
    depth - 1,
    maxDepth,
    colBase,
    colTip,
    flexibility,
    rng,
    normHStart,
    normHEnd,
    thinStart,
    thinEnd,
    apicalStart,
    apicalEnd
  );
  addDichotomousThallus(
    mb,
    end,
    dRight,
    upRight,
    len * 0.82,
    width * 0.84,
    depth - 1,
    maxDepth,
    colBase,
    colTip,
    flexibility,
    rng,
    normHStart,
    normHEnd,
    thinStart,
    thinEnd,
    apicalStart,
    apicalEnd
  );
}

function buildMossCushion(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';

  if (spec.leafShape === 'moss_riccia' || spec.leafShape === 'moss_coral') {
    const scultaPad = isHigh ? getScultaPlantMesh('moss_cushion') : null;
    if (scultaPad) {
      stampScultaMossCushion(mb, scultaPad, spec, pal);
    }
    // Riccia fluitans & Riccardia coral moss: hemispherical Y-forking dichotomous thallus cushion
    const sprigCount = scultaPad ? Math.max(12, spec.stemCount - 4) : spec.stemCount;
    const maxDepth = isHigh ? 3 : 2;
    const lenComp = isHigh ? 1.0 : 1.38;
    const widthComp = isHigh ? 1.0 : 1.12;
    for (let i = 0; i < sprigCount; i++) {
      const az = (i / sprigCount) * Math.PI * 2 + (rng() - 0.5) * 0.4;
      const elev = 0.25 + rng() * 1.15;
      const r0 = rng() * spec.clumpRadius * 0.38;
      const start = new THREE.Vector3(Math.cos(az) * r0, -0.003 + rng() * 0.022, Math.sin(az) * r0);
      const dir = new THREE.Vector3(
        Math.cos(az) * Math.cos(elev),
        Math.sin(elev),
        Math.sin(az) * Math.cos(elev)
      ).normalize();
      const up = new THREE.Vector3(-Math.sin(az) * 0.25, 1, Math.cos(az) * 0.25).normalize();
      const subRng = createRng(spec.seed + i * 997 + 41);
      addDichotomousThallus(
        mb,
        start,
        dir,
        up,
        spec.leafLength * (0.8 + 0.35 * rng()) * lenComp,
        spec.leafWidth * widthComp,
        maxDepth,
        maxDepth,
        pal.underside,
        pal.base,
        spec.flexibility,
        subRng
      );
    }
    return;
  }

  if (spec.leafShape === 'moss_flame') {
    // 火焰莫斯 (Flame Moss): upward spiraling twisted flame ribbons with analytical grid normals
    const shootCount = spec.stemCount;
    const segs = isHigh ? 10 : 7;
    const flameWidthMul = isHigh ? 1.0 : 1.1;
    const cTmp: ColorTriple = { r: 0, g: 0, b: 0 };
    const dU = new THREE.Vector3();
    const dV = new THREE.Vector3();
    const nrm = new THREE.Vector3();

    for (let s = 0; s < shootCount; s++) {
      const az = (s / shootCount) * Math.PI * 2 + rng() * 0.4;
      const rad = Math.sqrt(rng()) * spec.clumpRadius * 0.78;
      const bx = Math.cos(az) * rad;
      const bz = Math.sin(az) * rad;
      const hMax = spec.leafLength * (0.62 + 0.55 * rng()) * (1 - 0.22 * (rad / spec.clumpRadius));
      const phase = rng() * Math.PI * 2;
      const spiralAmp = 0.022 + 0.016 * rng();
      const turns = spec.leafTwist * (0.72 + 0.36 * rng());

      const gridPos: THREE.Vector3[] = [];
      const gridCol: ColorTriple[] = [];

      for (let k = 0; k <= segs; k++) {
        const v = k / segs;
        const angle = phase + v * Math.PI * 2 * turns;
        const cx = bx + Math.cos(angle) * spiralAmp * v;
        const cy = -0.02 + (hMax + 0.02) * v;
        const cz = bz + Math.sin(angle) * spiralAmp * v;
        const halfW =
          0.5 *
          spec.leafWidth *
          flameWidthMul *
          (0.6 + 0.5 * Math.sin(v * Math.PI)) *
          (1 - 0.55 * v * v);
        const rx = Math.cos(angle + Math.PI * 0.5);
        const rz = Math.sin(angle + Math.PI * 0.5);

        mixColor(pal.underside, pal.base, v, cTmp);
        if (v > 0.75) mixColor(cTmp, pal.highLight, (v - 0.75) * 2.2, cTmp);

        gridPos.push(
          new THREE.Vector3(cx - rx * halfW, cy, cz - rz * halfW),
          new THREE.Vector3(cx + rx * halfW, cy, cz + rz * halfW)
        );
        gridCol.push({ r: cTmp.r, g: cTmp.g, b: cTmp.b });
      }

      const baseVert = mb.vertexCount;
      for (let k = 0; k <= segs; k++) {
        const v = k / segs;
        const kPrev = Math.max(0, k - 1);
        const kNext = Math.min(segs, k + 1);
        const col = gridCol[k];
        for (let c = 0; c <= 1; c++) {
          dU.subVectors(gridPos[k * 2 + 1], gridPos[k * 2]);
          dV.subVectors(gridPos[kNext * 2 + c], gridPos[kPrev * 2 + c]);
          nrm.crossVectors(dU, dV);
          if (nrm.lengthSq() < 1e-12) nrm.set(0, 1, 0);
          else nrm.normalize();

          const p = gridPos[k * 2 + c];
          mb.pushVertex(
            p.x,
            p.y,
            p.z,
            nrm.x,
            nrm.y,
            nrm.z,
            c === 0 ? 0.44 : 0.56,
            v,
            col.r,
            col.g,
            col.b,
            v,
            0.88,
            v,
            spec.flexibility
          );
        }
      }
      for (let k = 0; k < segs; k++) {
        const r0 = baseVert + k * 2;
        mb.pushQuad(r0, r0 + 1, r0 + 3, r0 + 2);
      }
    }
    return;
  }

  // Pinnate frond mosses: Christmas Moss (fir-branch), Weeping Moss (cascading), Fissidens (feather)
  const scultaMossPad = isHigh ? getScultaPlantMesh('moss_cushion') : null;
  if (scultaMossPad) {
    stampScultaMossCushion(mb, scultaMossPad, spec, pal);
  }
  const frondCount = scultaMossPad ? Math.max(10, spec.stemCount - 3) : spec.stemCount;
  const pinnaPairs = spec.nodesPerStem;
  const isWeeping = spec.leafShape === 'moss_weeping';
  const isFeather = spec.leafShape === 'moss_feather';

  for (let f = 0; f < frondCount; f++) {
    const az = (f / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.4;
    const layer = (f % 3) / 2; // 0=outer low, 1=crown high
    const baseR = (0.15 + 0.65 * (1 - layer * 0.55)) * spec.clumpRadius * 0.5;
    const origin = new THREE.Vector3(
      Math.cos(az) * baseR,
      0.014 + layer * spec.maxHeight * 0.32,
      Math.sin(az) * baseR
    );

    const elevAngle = isWeeping
      ? lerp(0.15, 0.55, layer)
      : isFeather
        ? lerp(0.32, 1.15, (f * 0.618) % 1)
        : lerp(0.18, 0.85, layer);

    const frondLen = spec.leafLength * (0.85 + 0.4 * rng());
    const dirHoriz = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const sideAxis = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));

    // Spine ribbon anchored flush at y=-0.002 so moss cushions nestle flush into bark/stone/soil (zero dangling underside threads!)
    const rootPt = new THREE.Vector3(
      Math.cos(az) * baseR * 0.45,
      -0.002,
      Math.sin(az) * baseR * 0.45
    );
    const spinePts: THREE.Vector3[] = [rootPt];
    for (let p = 0; p <= pinnaPairs; p++) {
      const t = p / pinnaPairs;
      const droop = isWeeping ? -frondLen * 0.72 * t * t : -frondLen * spec.leafCurvature * 0.36 * t * t;
      const pt = origin
        .clone()
        .addScaledVector(dirHoriz, frondLen * Math.cos(elevAngle) * t)
        .add(new THREE.Vector3(0, frondLen * Math.sin(elevAngle) * t + droop, 0));
      // Keep above local -0.06 so cascading moss on driftwood hangs slightly while substrate moss stays clean
      if (!isWeeping && pt.y < 0.01) pt.y = 0.01;
      spinePts.push(pt);
    }

    addSplineTube(
      mb,
      spinePts,
      0.008,
      0.003,
      3,
      pal.stem,
      pal.base,
      0.02,
      0.9,
      0.05,
      0.85,
      spec.flexibility,
      0.6
    );

    // Opposite lateral pinnae forming fir-tree triangle (Christmas) or symmetrical feather (Fissidens)
    const maxSpineIdx = spinePts.length - 1;
    for (let p = 1; p <= pinnaPairs; p++) {
      const t = p / pinnaPairs;
      const spineIdx = p + 1;
      const node = spinePts[spineIdx];
      const prev = spinePts[spineIdx - 1];
      const hNode = lerp(0.02, 0.9, spineIdx / maxSpineIdx);
      const tang = new THREE.Vector3().subVectors(node, prev).normalize();

      const pinnaEnvelope = isFeather
        ? Math.sin(Math.pow(t, 0.65) * Math.PI)
        : 1.05 - 0.82 * t; // Triangular Christmas fir silhouette!

      const pinnaLen = spec.leafWidth * (isFeather ? 0.75 : 0.92) * Math.max(0.18, pinnaEnvelope);
      const pinnaW = (isFeather ? 0.024 : 0.032) * (isHigh ? 1.0 : 1.1);

      for (let side = -1; side <= 1; side += 2) {
        const pinnaDir = tang
          .clone()
          .multiplyScalar(0.52)
          .addScaledVector(sideAxis, side * 0.85)
          .add(new THREE.Vector3(0, isWeeping ? -0.22 : 0.08, 0))
          .normalize();

        addSculptedLeaf(mb, {
          origin: node,
          forward: pinnaDir,
          up: new THREE.Vector3(0, 1, 0),
          length: pinnaLen,
          width: pinnaW,
          cols: 1,
          rows: 2,
          profile: isFeather ? 'serrated' : 'lance',
          curvature: isWeeping ? 0.65 : 0.25,
          cupDepth: 0.08,
          waveAmp: 0.06,
          waveFreq: 2,
          twistRad: side * 0.12,
          serration: spec.leafSerration,
          bullate: 0,
          baseColor: pal.stem,
          tipColor: t > 0.75 ? pal.highLight : pal.base,
          veinColor: pal.underside,
          variegation: 'none',
          leafSeed: f * 3.1 + p,
          normHeightBase: hNode,
          normHeightSpan: 0.08,
          apicalFactor: t,
          flexibility: spec.flexibility,
          thinness: 0.94,
          baseThinness: 0.6,
        });
      }
    }
  }
}

/* ============================================================================
 * 4. RHIZOME EPIPHYTE BUILDER (Anubias, Bucephalandra, Java Fern, Windelov, Bolbitis)
 * ========================================================================== */
function buildRhizomeEpiphyte(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';

  // Flush bark-hugging creeping rhizome seated right at y=0 (curving gently DOWN at both ends to wrap convex logs/stones,
  // eliminating the upward-arched floating bridge and vertical toothpick stilts from #220!).
  const rhizomeLen = Math.min(0.22, spec.clumpRadius * 0.36);
  const rhizomePts: THREE.Vector3[] = [];
  const rSegs = 4;
  const isBuceSpecies = spec.leafShape === 'buce_ruffled';
  for (let i = 0; i <= rSegs; i++) {
    const u = i / rSegs;
    const t = u - 0.5;
    // Gently curves downward at ends (0.008) with flush belly (0.014) so underside rests squarely on y=0!
    const hugY = 0.008 + Math.sin(u * Math.PI) * 0.006;
    rhizomePts.push(
      new THREE.Vector3(
        t * rhizomeLen,
        hugY,
        (0.5 - Math.cos(u * Math.PI) * 0.5 - 0.25) * rhizomeLen * 0.22
      )
    );
  }

  const scultaRhizome = isHigh
    ? getScultaPlantMesh(isBuceSpecies ? 'rhizome_buce' : 'rhizome_anubias')
    : null;
  if (scultaRhizome) {
    stampScultaRhizome(mb, scultaRhizome, rhizomeLen, pal);
  } else {
    addSplineTube(
      mb,
      rhizomePts,
      0.018,
      0.013,
      isHigh ? 5 : 4,
      pal.underside,
      pal.stem,
      0.0,
      0.05,
      0.0,
      0.08,
      0.12,
      0.05
    );

    // Delicate laterally-splayed bark-hugging rootlets (y=-0.003..+0.002 — ZERO vertical toothpick stilts!)
    const rootletCount = 4;
    const darkRoot: ColorTriple = { r: 0.06, g: 0.045, b: 0.03 };
    for (let i = 0; i < rootletCount; i++) {
      const t = 0.16 + (i / Math.max(1, rootletCount - 1)) * 0.68;
      const idx = Math.min(rSegs - 1, Math.floor(t * rSegs));
      const fracR = t * rSegs - idx;
      const base = new THREE.Vector3().lerpVectors(rhizomePts[idx], rhizomePts[idx + 1], fracR);
      const side = i % 2 === 0 ? 1 : -1;
      const tip = new THREE.Vector3(
        base.x + (rng() - 0.5) * 0.018,
        -0.003,
        base.z + side * (0.024 + rng() * 0.018)
      );
      addSplineTube(mb, [base, tip], 0.0048, 0.0022, 3, pal.stem, darkRoot, 0, 0.01, 0, 0, 0.05);
    }
  }

  const leafCount = spec.stemCount;
  const epiphyteWidthMul = isHigh ? 1.0 : 1.05;
  const goldenAngle = 2.39996323;

  for (let i = 0; i < leafCount; i++) {
    const frac = i / Math.max(1, leafCount - 1);
    // Attach spirally along creeping rhizome
    const rPosT = frac;
    const rIdx = Math.min(rSegs - 1, Math.floor(rPosT * rSegs));
    const rFrac = rPosT * rSegs - rIdx;
    const attach = new THREE.Vector3().lerpVectors(rhizomePts[rIdx], rhizomePts[rIdx + 1], rFrac);

    const az = i * goldenAngle + (rng() - 0.5) * 0.35;
    const sizeScale = 0.72 + 0.38 * Math.sin(frac * Math.PI * 0.75 + 0.35);

    if (spec.leafShape === 'anubias_heart' || spec.leafShape === 'buce_ruffled') {
      const isBuce = spec.leafShape === 'buce_ruffled';
      // Compact bouquet petioles arching cleanly outward & upward (+Y away from rock/wood face, never drooping into stone!)
      const petioleLen = spec.maxHeight * (isBuce ? 0.24 : 0.34) * (0.76 + 0.36 * rng());
      const spread = (0.24 + 0.38 * (1 - frac * 0.58)) * (isBuce ? 0.85 : 1.0);
      const bladeBase = new THREE.Vector3(
        attach.x + Math.cos(az) * petioleLen * spread,
        attach.y + petioleLen * (1 - 0.18 * spread),
        attach.z + Math.sin(az) * petioleLen * spread
      );
      const midPt = new THREE.Vector3(
        lerp(attach.x, bladeBase.x, 0.42),
        lerp(attach.y, bladeBase.y, 0.64),
        lerp(attach.z, bladeBase.z, 0.42)
      );

      addSplineTube(
        mb,
        [attach, midPt, bladeBase],
        isBuce ? 0.011 : 0.015,
        isBuce ? 0.008 : 0.0105,
        isHigh ? 4 : 3,
        pal.stem,
        pal.stem,
        lerp(0.0, 0.06, rPosT),
        0.48,
        0.1,
        0.4,
        spec.flexibility
      );

      const pitch = isBuce ? lerp(0.36, 0.84, frac) : lerp(0.34, 0.8, frac);
      const fwd = new THREE.Vector3(
        Math.cos(az) * Math.cos(pitch),
        Math.sin(pitch),
        Math.sin(az) * Math.cos(pitch)
      ).normalize();

      const leafOpts: LeafRenderOptions = {
        origin: bladeBase,
        forward: fwd,
        up: new THREE.Vector3(0, 1, 0),
        length: spec.leafLength * sizeScale,
        width: spec.leafWidth * sizeScale * epiphyteWidthMul,
        cols: isBuce ? 2 : isHigh ? 4 : 2,
        rows: isHigh ? 5 : 4,
        profile: isBuce ? 'spatulate' : 'heart',
        curvature: spec.leafCurvature * 0.72,
        cupDepth: isBuce ? 0.14 : 0.16,
        waveAmp: spec.leafWave,
        waveFreq: isBuce ? 7.5 : 2.5,
        twistRad: (rng() - 0.5) * 0.22,
        serration: spec.leafSerration,
        bullate: spec.bullatePucker,
        baseColor: frac > 0.72 ? pal.highLight : pal.mature,
        tipColor: pal.base,
        veinColor: isBuce ? pal.stem : pal.underside,
        variegation: spec.variegation,
        leafSeed: i * 2.37 + spec.seed * 0.1,
        normHeightBase: 0.48,
        normHeightSpan: 0.52,
        apicalFactor: frac,
        flexibility: spec.flexibility,
        thinness: isBuce ? 0.62 : 0.52,
      };
      const scultaLeaf = isHigh
        ? getScultaPlantMesh(isBuce ? 'leaf_buce' : 'leaf_anubias')
        : null;
      if (scultaLeaf) {
        stampScultaLeaf(mb, scultaLeaf, leafOpts);
      } else {
        addSculptedLeaf(mb, leafOpts);
      }
    } else if (spec.leafShape === 'fern_bolbitis') {
      // 黑木蕨 (Bolbitis heudelotii): arching dark rachis with alternating translucent pinnate lobes
      const frondLen = spec.leafLength * (0.75 + 0.35 * rng());
      const elev = lerp(0.45, 1.08, frac);
      const dirH = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      const sideH = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));
      const segs = 6;
      const rachisPts: THREE.Vector3[] = [];

      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        rachisPts.push(
          attach
            .clone()
            .addScaledVector(dirH, frondLen * Math.cos(elev) * t + frondLen * 0.22 * t * t)
            .add(new THREE.Vector3(0, frondLen * Math.sin(elev) * t - frondLen * 0.26 * t * t, 0))
        );
      }
      addSplineTube(
        mb,
        rachisPts,
        0.013,
        0.005,
        3,
        pal.stem,
        pal.base,
        0.04,
        0.9,
        0.1,
        0.8,
        spec.flexibility
      );

      for (let s = 1; s <= segs; s++) {
        const t = s / segs;
        const node = rachisPts[s];
        const prev = rachisPts[s - 1];
        const tang = new THREE.Vector3().subVectors(node, prev).normalize();
        const pinnaL = spec.leafWidth * 0.62 * Math.sin(Math.pow(t, 0.6) * Math.PI);
        if (pinnaL < 0.03) continue;

        for (let side = -1; side <= 1; side += 2) {
          const pDir = tang
            .clone()
            .multiplyScalar(0.58)
            .addScaledVector(sideH, side * 0.82)
            .normalize();
          addSculptedLeaf(mb, {
            origin: node,
            forward: pDir,
            up: new THREE.Vector3(0, 1, 0),
            length: pinnaL,
            width: pinnaL * 0.42 * epiphyteWidthMul,
            cols: 2,
            rows: isHigh ? 3 : 2,
            profile: 'serrated',
            curvature: 0.35,
            cupDepth: 0.1,
            waveAmp: 0.22,
            waveFreq: 3,
            twistRad: side * 0.18,
            serration: 0.55,
            bullate: 0,
            baseColor: pal.mature,
            tipColor: pal.base,
            veinColor: pal.underside,
            variegation: 'none',
            leafSeed: i * 4.1 + s,
            normHeightBase: lerp(0.04, 0.9, t),
            normHeightSpan: 0.1,
            apicalFactor: t,
            flexibility: spec.flexibility,
            thinness: 0.94,
          });
        }
      }
    } else {
      // Java Fern, Narrow Leaf Java Fern, and Windelov (branched antler tips!)
      const isWindelov = spec.leafShape === 'fern_windelov';
      const stipeLen = spec.leafLength * 0.18;
      const elev = lerp(0.55, 1.25, (i * 0.37 + 0.2) % 1);
      const bladeStart = new THREE.Vector3(
        attach.x + Math.cos(az) * stipeLen * Math.cos(elev),
        attach.y + stipeLen * Math.sin(elev),
        attach.z + Math.sin(az) * stipeLen * Math.cos(elev)
      );
      addSplineTube(
        mb,
        [attach, bladeStart],
        0.014,
        0.01,
        3,
        pal.stem,
        pal.underside,
        lerp(0.0, 0.06, rPosT),
        0.18,
        0,
        0.15,
        spec.flexibility
      );

      const fwd = new THREE.Vector3(
        Math.cos(az) * Math.cos(elev),
        Math.sin(elev),
        Math.sin(az) * Math.cos(elev)
      ).normalize();

      const mainBladeLen = spec.leafLength * (isWindelov ? 0.68 : 0.86) * sizeScale;
      const mainCurv = spec.leafCurvature * (isWindelov ? 0.55 : 1.0);
      const fernMainRows = isHigh ? 5 : 4;
      const fernOpts: LeafRenderOptions = {
        origin: bladeStart,
        forward: fwd,
        up: new THREE.Vector3(0, 1, 0),
        length: mainBladeLen,
        width: spec.leafWidth * sizeScale * epiphyteWidthMul,
        cols: 2,
        rows: fernMainRows,
        profile: 'lance',
        curvature: mainCurv,
        cupDepth: 0.14,
        waveAmp: spec.leafWave,
        waveFreq: 5.5,
        twistRad: (rng() - 0.5) * 0.25,
        serration: 0,
        bullate: spec.bullatePucker,
        baseColor: pal.mature,
        tipColor: pal.base,
        veinColor: pal.stem,
        variegation: spec.variegation,
        leafSeed: i * 1.9,
        normHeightBase: 0.18,
        normHeightSpan: isWindelov ? 0.54 : 0.82,
        apicalFactor: 0.7,
        flexibility: spec.flexibility,
        thinness: 0.85,
      };
      const scultaFern = isHigh && !isWindelov ? getScultaPlantMesh('leaf_fern') : null;
      if (scultaFern) {
        stampScultaLeaf(mb, scultaFern, fernOpts);
      } else {
        addSculptedLeaf(mb, fernOpts);
      }

      if (isWindelov) {
        // Dichotomous antler-forked leaf tips welded to exact vertex row (fernMainRows - 1) / fernMainRows!
        const bladeRight = new THREE.Vector3().crossVectors(fwd, WORLD_UP_REF).normalize();
        const bladeUp = new THREE.Vector3().crossVectors(bladeRight, fwd).normalize();
        const vFork = (fernMainRows - 1) / fernMainRows;
        const archAngle = mainCurv * vFork * vFork * 1.15;
        const alongDist = mainBladeLen * (vFork - 0.14 * mainCurv * vFork * vFork * vFork);
        const dropDist = -mainBladeLen * Math.sin(archAngle) * 0.42 * vFork;
        const forkBase = bladeStart
          .clone()
          .addScaledVector(fwd, alongDist)
          .addScaledVector(bladeUp, dropDist);
        const hFork = 0.18 + 0.54 * vFork;
        const thinFork = lerp(0.08, 0.85, Math.sqrt(vFork));
        const forkCount = 4;

        for (let fk = 0; fk < forkCount; fk++) {
          const spreadT = (fk / (forkCount - 1)) * 2 - 1; // -1..1
          const forkLift = -0.14 + ((fk % 2) * 2 - 1) * 0.055 + fk * 0.014;
          const forkDir = fwd
            .clone()
            .addScaledVector(bladeRight, spreadT * 0.48)
            .addScaledVector(bladeUp, forkLift)
            .normalize();
          addSculptedLeaf(mb, {
            origin: forkBase,
            forward: forkDir,
            up: bladeUp,
            length: spec.leafLength * 0.28 * sizeScale,
            width: spec.leafWidth * 0.24 * sizeScale * (isHigh ? 1.0 : 1.1),
            cols: 1,
            rows: 2,
            profile: 'narrow_strap',
            curvature: 0.42,
            cupDepth: 0.06,
            waveAmp: 0.18,
            waveFreq: 2.5,
            twistRad: spreadT * 0.25,
            serration: 0,
            bullate: 0,
            baseColor: pal.base,
            tipColor: pal.highLight,
            veinColor: pal.base,
            variegation: 'windelov_tips',
            leafSeed: i * 7 + fk,
            normHeightBase: hFork,
            normHeightSpan: 1.0 - hFork,
            apicalFactor: 1.0,
            flexibility: spec.flexibility,
            thinness: 0.96,
            baseThinness: thinFork,
          });
        }
      }
    }
  }
}

/* ============================================================================
 * 5. ROSETTE CROWN BUILDER (Cryptocoryne, Bullosa, Amazon Sword, Tiger Lotus)
 * ========================================================================== */
function buildRosetteCrown(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';
  const leafCount = spec.stemCount;
  const rosetteWidthMul = isHigh ? 1.0 : 1.06;
  const goldenAngle = 2.39996323;

  if (spec.leafShape === 'lotus_pad') {
    // 荷根 / 红虎斑睡莲 (Red Tiger Lotus): slender petioles rooted in buried bulb + broad cleft cordate lily pads
    for (let i = 0; i < leafCount; i++) {
      const frac = i / Math.max(1, leafCount - 1);
      // Clean golden-angle spiral with minimal jitter + strictly tiered heights & outward reach so petioles NEVER pierce lower pads!
      const az = i * goldenAngle + (rng() - 0.5) * 0.14;
      const petioleH = lerp(spec.minHeight * 0.38, spec.maxHeight * 1.08, Math.pow(frac, 0.88));
      const reach = spec.clumpRadius * (0.34 + 0.68 * (1 - frac * 0.56));

      const p0 = new THREE.Vector3(Math.cos(az) * 0.026, -0.075, Math.sin(az) * 0.026);
      const p1 = new THREE.Vector3(
        Math.cos(az) * reach * 0.52,
        petioleH * 0.54,
        Math.sin(az) * reach * 0.52
      );
      const p2 = new THREE.Vector3(Math.cos(az) * reach, petioleH, Math.sin(az) * reach);
      const padBaseH = clamp(petioleH / spec.maxHeight, 0.25, 0.94);

      addSplineTube(
        mb,
        [p0, p1, p2],
        0.016,
        0.01,
        isHigh ? 4 : 3,
        pal.stem,
        pal.base,
        0.0,
        padBaseH,
        0.1,
        0.75,
        spec.flexibility
      );

      // Build organic 3D arched cordate lily pad with rounded basal cleft lobes (even radialSegs keeps U=0.5 midrib exact!)
      const padRadius = spec.leafLength * 0.54 * (0.74 + 0.34 * Math.sin(frac * Math.PI * 0.7 + 0.4));
      const radialSegs = isHigh ? 20 : 14;
      const rings = isHigh ? 5 : 4;
      const padTiltX = Math.cos(az) * 0.24 + (rng() - 0.5) * 0.08;
      const padTiltZ = Math.sin(az) * 0.24 + (rng() - 0.5) * 0.08;
      const padUp = new THREE.Vector3(-padTiltX, 1, -padTiltZ).normalize();
      const padFwd = new THREE.Vector3(Math.cos(az), 0, Math.sin(az))
        .projectOnPlane(padUp)
        .normalize();
      const padRight = new THREE.Vector3().crossVectors(padFwd, padUp).normalize();

      const scultaLotus = isHigh ? getScultaPlantMesh('leaf_lotus') : null;
      if (scultaLotus) {
        stampScultaLotusPad(
          mb,
          scultaLotus,
          p2,
          padFwd,
          padRight,
          padUp,
          padRadius,
          padBaseH,
          frac,
          pal,
          spec,
          i
        );
        continue;
      }

      const cleftHalfAngle = 0.22;
      const stride = radialSegs + 1;
      const padPosGrid: THREE.Vector3[] = [];
      const padColGrid: ColorTriple[] = [];
      const padUvGrid: [number, number][] = [];
      const padHGrid: number[] = [];

      const cPad: ColorTriple = { r: 0, g: 0, b: 0 };
      const veinTint: ColorTriple = { r: pal.stem.r * 1.15, g: pal.stem.g * 0.9, b: pal.stem.b };
      const darkSpot: ColorTriple = { r: 0.065, g: 0.008, b: 0.028 };

      for (let rg = 0; rg <= rings; rg++) {
        const rFrac = rg === 0 ? 0.004 : rg / rings;
        for (let s = 0; s <= radialSegs; s++) {
          const sFrac = s / radialSegs;
          // Smooth angular sweep around petiole with rounded cordate basal auricle lobes
          // theta = PI + cleft -> 2*PI (sFrac=0.5, forward apex along +padFwd!) -> 3*PI - cleft
          const theta = Math.PI + cleftHalfAngle + sFrac * (Math.PI * 2 - cleftHalfAngle * 2);
          const cosT = Math.cos(theta);
          const sinT = Math.sin(theta);

          // Soft heart-cleft rounding near sFrac=0 and sFrac=1 so basal lobes curve smoothly inward
          const lobeRound = Math.pow(Math.sin(sFrac * Math.PI), 0.32);
          const heartOval = 0.94 + 0.18 * cosT + 0.08 * Math.cos(theta * 2);
          const rDist = padRadius * rFrac * heartOval * (0.28 + 0.72 * lobeRound);

          // Natural 3D umbrella dome arch + gentle V-cupping + organic wavy margin
          const domeArch =
            padRadius * (0.14 * Math.sin(rFrac * Math.PI * 0.82) - 0.09 * Math.pow(rFrac, 2.3));
          const waveY =
            domeArch +
            spec.leafWave *
              0.03 *
              rFrac *
              rFrac *
              (Math.sin(theta * 5 + i * 1.9) + 0.45 * Math.cos(theta * 8 - i));

          const lx = cosT * rDist; // Along +padFwd (sinus < 0, petiole = 0, forward apex > 0)
          const lz = sinT * rDist; // Along +padRight (left < 0, midrib = 0, right > 0)
          const vPos = new THREE.Vector3(
            p2.x + padFwd.x * lx + padRight.x * lz + padUp.x * waveY,
            p2.y + padFwd.y * lx + padRight.y * lz + padUp.y * waveY,
            p2.z + padFwd.z * lx + padRight.z * lz + padUp.z * waveY
          );

          mixColor(pal.mature, frac > 0.58 ? pal.highLight : pal.base, rFrac * 0.7, cPad);
          // Primary midrib along lz=0 (theta=2*PI) + symmetrical palmate-pinnate veins from petiole sinus!
          const normZ = lz / Math.max(1e-4, padRadius);
          const normX = lx / Math.max(1e-4, padRadius);
          const midribVein = normX > -0.05 ? Math.exp(-normZ * normZ * 64) * (1 - clamp(normX, 0, 1) * 0.55) * 0.42 : 0;
          const radialVein = Math.pow(Math.max(0, Math.cos((theta - Math.PI * 2) * 5)), 10) * (1 - rFrac * 0.5) * 0.26;
          const totalVein = clamp(midribVein + radialVein, 0, 0.58);
          if (totalVein > 0.01) {
            mixColor(cPad, veinTint, totalVein, cPad);
          }
          // Signature dark maroon-purple Tiger Lotus mottling
          const spotN = fbm2D(lx * 13 + i * 3.7, lz * 13 + i * 2.1, 218);
          if (spotN > 0.5) {
            mixColor(cPad, darkSpot, clamp((spotN - 0.5) * 4.2, 0, 0.88), cPad);
          }

          // Align texture U=0.5 (midrib of plant_leaf_detail.webp & plant_leaf_normal.webp) DEAD-CENTER
          // along lz=0 from petiole sinus (lx=0 -> V≈0.24) straight to forward leaf apex (lx=+1.2*R -> V=0.98),
          // with symmetrical lateral veins fanning outward into left/right halves and rounded basal lobes!
          const uPad = clamp(0.5 + 0.46 * normZ, 0.02, 0.98);
          const vPad = clamp(0.24 + 0.62 * normX + 0.14 * Math.abs(normZ), 0.03, 0.98);

          padPosGrid.push(vPos);
          padColGrid.push({ r: cPad.r, g: cPad.g, b: cPad.b });
          padUvGrid.push([uPad, vPad]);
          padHGrid.push(clamp(padBaseH + 0.06 * (rg / rings), 0.25, 1.0));
        }
      }

      const ringStart = mb.vertexCount;
      const dTheta = new THREE.Vector3();
      const dRad = new THREE.Vector3();
      const padNrm = new THREE.Vector3();

      for (let rg = 0; rg <= rings; rg++) {
        const rgPrev = Math.max(0, rg - 1);
        const rgNext = Math.min(rings, rg + 1);
        const padThin = lerp(0.08, 0.88, Math.sqrt(rg / rings));
        for (let s = 0; s <= radialSegs; s++) {
          const sPrev = Math.max(0, s - 1);
          const sNext = Math.min(radialSegs, s + 1);
          dTheta.subVectors(padPosGrid[rg * stride + sNext], padPosGrid[rg * stride + sPrev]);
          dRad.subVectors(padPosGrid[rgNext * stride + s], padPosGrid[rgPrev * stride + s]);
          padNrm.crossVectors(dTheta, dRad);
          if (padNrm.lengthSq() < 1e-12) padNrm.copy(padUp);
          else {
            padNrm.normalize();
            if (padNrm.dot(padUp) < 0) padNrm.negate();
          }

          const idx = rg * stride + s;
          const vp = padPosGrid[idx];
          const vc = padColGrid[idx];
          const vuv = padUvGrid[idx];
          mb.pushVertex(
            vp.x,
            vp.y,
            vp.z,
            padNrm.x,
            padNrm.y,
            padNrm.z,
            vuv[0],
            vuv[1],
            vc.r,
            vc.g,
            vc.b,
            padHGrid[idx],
            padThin,
            0.65 + 0.35 * frac,
            spec.flexibility
          );
        }
      }

      for (let rg = 0; rg < rings; rg++) {
        const r0 = ringStart + rg * stride;
        const r1 = ringStart + (rg + 1) * stride;
        for (let s = 0; s < radialSegs; s++) {
          mb.pushQuad(r0 + s, r0 + s + 1, r1 + s + 1, r1 + s);
        }
      }
    }
    return;
  }

  // Cryptocoryne (parva, wendtii red/green, bullosa) & Echinodorus / Helanthium sword rosettes
  const isSword = spec.leafShape === 'sword_rosette';
  const isBullosa = spec.leafShape === 'crypt_bullosa';
  const isStrap = spec.leafWidth < 0.09;

  for (let i = 0; i < leafCount; i++) {
    const frac = i / Math.max(1, leafCount - 1); // 0 = low wide outer basal ring, 1 = tall inner young crown
    const az = i * goldenAngle + (rng() - 0.5) * 0.22;
    const elev = lerp(0.24, 1.28, Math.pow(frac, 0.88));
    // Strong dome height & size layering from outer perimeter up to central crown peak
    const domeScale = lerp(0.52, 1.14, Math.pow(frac, 0.75)) * (0.92 + 0.14 * Math.sin(i * 1.9));
    const sizeScale = domeScale;

    const petioleLen = spec.maxHeight * (isStrap ? 0.08 : 0.25) * sizeScale;
    const rootPt = new THREE.Vector3(
      Math.cos(az) * 0.028 * (1.2 - frac),
      -0.075,
      Math.sin(az) * 0.028 * (1.2 - frac)
    );
    const midPetiole = new THREE.Vector3(
      rootPt.x + Math.cos(az) * petioleLen * Math.cos(elev) * 0.46,
      lerp(-0.02, petioleLen * Math.sin(elev), 0.58),
      rootPt.z + Math.sin(az) * petioleLen * Math.cos(elev) * 0.46
    );
    const bladeStart = new THREE.Vector3(
      rootPt.x + Math.cos(az) * petioleLen * Math.cos(elev),
      Math.max(0.02, petioleLen * Math.sin(elev)),
      rootPt.z + Math.sin(az) * petioleLen * Math.cos(elev)
    );

    if (!isStrap) {
      addSplineTube(
        mb,
        [rootPt, midPetiole, bladeStart],
        0.015,
        0.011,
        isHigh ? 4 : 3,
        pal.stem,
        pal.underside,
        0.0,
        0.22,
        0.05,
        0.25,
        spec.flexibility
      );
    }

    const fwd = new THREE.Vector3(
      Math.cos(az) * Math.cos(elev),
      Math.sin(elev),
      Math.sin(az) * Math.cos(elev)
    ).normalize();

    const rosetteOpts: LeafRenderOptions = {
      origin: isStrap ? rootPt : bladeStart,
      forward: fwd,
      up: new THREE.Vector3(0, 1, 0),
      length: spec.leafLength * sizeScale,
      width: spec.leafWidth * sizeScale * rosetteWidthMul,
      cols: isStrap ? 1 : 2,
      rows: isHigh ? (isBullosa ? 6 : 5) : 4,
      profile: isStrap ? 'narrow_strap' : isSword ? 'lance' : 'ovate',
      curvature: spec.leafCurvature * (1.15 - 0.45 * frac),
      cupDepth: isBullosa ? 0.16 : 0.14,
      waveAmp: spec.leafWave,
      waveFreq: isBullosa ? 7 : 5,
      twistRad: (rng() - 0.5) * 0.2,
      serration: 0,
      bullate: spec.bullatePucker,
      baseColor: frac > 0.65 ? pal.mature : pal.underside,
      tipColor: frac > 0.72 ? pal.highLight : pal.base,
      veinColor: pal.stem,
      variegation: spec.variegation,
      leafSeed: i * 3.13 + spec.seed * 0.05,
      normHeightBase: isStrap ? 0.0 : 0.22,
      normHeightSpan: isStrap ? 1.0 : 0.78,
      apicalFactor: 0.35 + 0.65 * frac,
      flexibility: spec.flexibility,
      thinness: isBullosa ? 0.72 : 0.84,
    };
    const scultaSword = isHigh && !isStrap ? getScultaPlantMesh('leaf_sword') : null;
    if (scultaSword) {
      stampScultaLeaf(mb, scultaSword, rosetteOpts);
    } else {
      addSculptedLeaf(mb, rosetteOpts);
    }
  }
}

/* ============================================================================
 * 6. WHORLED / OPPOSITE STEM PLANT BUILDER (Rotala, Alternanthera, Ludwigia, Wallichii, Pantanal, Proserpinaca)
 * ========================================================================== */
function buildWhorledStem(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';

  // Preserve 100% identical stem count, node count, and whorl leaf count across High/Low LOD (zero foliage pop!)
  const stemCount = spec.stemCount + 1;
  const nodes = spec.nodesPerStem;
  const isNeedle = spec.leafShape === 'stem_needle';
  const isSerrated = spec.leafShape === 'stem_serrated';
  const isBroad = spec.leafShape === 'stem_broad';
  const stemLeafWidthMul = isNeedle ? (isHigh ? 1.22 : 1.34) : isHigh ? 1.0 : 1.08;
  const goldenAngle = 2.39996323;

  for (let s = 0; s < stemCount; s++) {
    // Strong organic height & internode phase diversity (0.50x..1.18x) + outward bouquet arch!
    const ringFrac = stemCount <= 1 ? 0 : s / (stemCount - 1);
    const az = s * goldenAngle + (rng() - 0.5) * 0.32;
    const baseDist = (s === 0 ? 0.04 : 0.24 + 0.76 * Math.pow(ringFrac, 0.7)) * spec.clumpRadius * 0.52;
    const bx = Math.cos(az) * baseDist;
    const bz = Math.sin(az) * baseDist;

    const domeHeightMul = lerp(1.18, 0.48, Math.pow(ringFrac, 0.86)) * (0.91 + 0.18 * rng());
    const stemH = spec.maxHeight * 0.72 * domeHeightMul;
    const stemNodes = Math.max(4, Math.round(nodes * (0.62 + 0.38 * Math.min(1.05, domeHeightMul))));
    const whorlPhase = ((s * 0.618034 + 0.23) % 1) * 0.68;

    // Outward parabolic bouquet splay so outer stems fan away from center and never pierce sibling whorls!
    const archSpread = (0.24 + 0.62 * ringFrac) * spec.clumpRadius;
    const swayCurveX = Math.cos(az) * archSpread + (rng() - 0.5) * 0.08;
    const swayCurveZ = Math.sin(az) * archSpread + (rng() - 0.5) * 0.08;

    const stemPts: THREE.Vector3[] = [
      new THREE.Vector3(bx * 0.84, -0.075, bz * 0.84),
      new THREE.Vector3(bx, 0.0, bz),
    ];
    const stemTValues: number[] = [0, 0];

    for (let k = 1; k <= stemNodes; k++) {
      const rawU =
        k === stemNodes
          ? 1.0
          : clamp((k - 0.38 + whorlPhase) / stemNodes, 0.09, 0.94);
      const t = Math.pow(rawU, 0.88);
      const archOut = Math.sin(t * Math.PI * 0.74) * 0.36 + t * t * 0.64;
      stemPts.push(
        new THREE.Vector3(bx + swayCurveX * archOut, stemH * t, bz + swayCurveZ * archOut)
      );
      stemTValues.push(t);
    }

    const stemRadiusBase = isBroad ? 0.021 : isNeedle ? 0.012 : 0.015;
    addSplineTube(
      mb,
      stemPts,
      stemRadiusBase,
      stemRadiusBase * 0.48,
      3,
      pal.underside,
      pal.stem,
      0.0,
      0.96,
      0.05,
      0.95,
      spec.flexibility
    );

    // Opposite-leaved stems keep exact 2-leaf decussate pairs in both LODs!
    const isOpposite = spec.whorlCount === 2;
    const whorlN = isOpposite ? 2 : spec.whorlCount;
    const stemPhaseYaw = rng() * Math.PI * 2;
    const leafColBase: ColorTriple = { r: 0, g: 0, b: 0 };
    const leafColTip: ColorTriple = { r: 0, g: 0, b: 0 };

    // Populate staggered leaf whorls from lower node up to dense 2-tier apical rosette crown!
    const maxStemPtIdx = stemPts.length - 1;
    const startNodeK = stemNodes >= 6 ? 2 : 1;
    for (let k = startNodeK; k <= stemNodes; k++) {
      const ptIdx = k + 1;
      const t = stemTValues[ptIdx];
      const hStemNode = 0.96 * (ptIdx / maxStemPtIdx);
      const nodePos = stemPts[ptIdx];
      const tang = new THREE.Vector3().subVectors(stemPts[ptIdx], stemPts[ptIdx - 1]).normalize();

      // Exact 90-degree decussate alternation on opposite-leaved species
      const nodeYawOffset = isOpposite
        ? k * (Math.PI * 0.5)
        : k * (Math.PI / whorlN + 0.37);

      const sizeScale =
        k === stemNodes
          ? 0.72
          : k === stemNodes - 1
            ? 0.9
            : 0.72 + 0.4 * Math.sin(Math.pow(t, 0.72) * Math.PI * 0.88);

      mixColor(pal.base, pal.mature, Math.pow(t, 1.22), leafColBase);
      mixColor(leafColBase, pal.highLight, Math.pow(t, 2.2) * 0.42, leafColTip);

      // Lush apical rosette crown at stem tip (open multi-leaf star bud!)
      const crownCount =
        k === stemNodes
          ? isNeedle
            ? whorlN + 2
            : Math.max(6, whorlN * 3)
          : k === stemNodes - 1 && !isNeedle
            ? whorlN * 2
            : whorlN;

      for (let w = 0; w < crownCount; w++) {
        const yaw = stemPhaseYaw + nodeYawOffset + (w / crownCount) * Math.PI * 2;
        const radialDir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
        const pitch = isNeedle
          ? lerp(0.24, 0.72, t)
          : k === stemNodes
            ? 0.16 + (w % 2) * 0.24 // Open apical star rosette rather than closed spike!
            : lerp(0.1, 0.38, t);

        const fwd = radialDir
          .clone()
          .multiplyScalar(Math.cos(pitch))
          .addScaledVector(tang, Math.sin(pitch))
          .normalize();

        const crownLeafScale = k === stemNodes && w % 2 === 1 ? sizeScale * 0.72 : sizeScale;

        addSculptedLeaf(mb, {
          origin: nodePos,
          forward: fwd,
          up: tang,
          length: spec.leafLength * crownLeafScale,
          width: spec.leafWidth * crownLeafScale * stemLeafWidthMul,
          cols: isNeedle ? 1 : 2,
          rows: isHigh ? (isSerrated ? 5 : isBroad ? 4 : 2) : isSerrated ? 3 : 2,
          profile: isSerrated
            ? 'serrated'
            : isNeedle
              ? 'narrow_strap'
              : isBroad
                ? spec.id === 'ludwigia_repens_rubin'
                  ? 'diamond'
                  : 'lance'
                : 'ovate',
          curvature: spec.leafCurvature * (isNeedle ? -0.45 : 1.0), // Pine needles curve gently upward!
          cupDepth: isNeedle ? 0.02 : 0.11,
          waveAmp: spec.leafWave,
          waveFreq: 4.5,
          twistRad: (rng() - 0.5) * 0.16,
          serration: spec.leafSerration,
          bullate: spec.bullatePucker,
          baseColor: k % 2 === 0 && isBroad ? pal.underside : leafColBase,
          tipColor: leafColTip,
          veinColor: pal.stem,
          variegation: spec.variegation,
          leafSeed: s * 11 + k * 1.7 + w,
          normHeightBase: hStemNode,
          normHeightSpan: 0.04,
          apicalFactor: Math.pow(t, 1.35),
          flexibility: spec.flexibility,
          thinness: isNeedle ? 0.96 : 0.88,
        });
      }
    }
  }
}

/* ============================================================================
 * 7. FEATHERY WHORL & LACY FROND BUILDER (Limnophila, Cabomba, Myriophyllum, Water Sprite)
 * ========================================================================== */
function buildFeatheryWhorl(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';

  if (spec.leafShape === 'frond_lacy') {
    // 水芹 (Ceratopteris thalictroides / Water Sprite): rosette of tall lacy bi-pinnate antler fronds
    const frondCount = spec.stemCount;
    const pinnaNodes = spec.nodesPerStem;
    const lacyLenComp = isHigh ? 1.0 : 1.72;
    const lacyWidthComp = isHigh ? 1.0 : 1.22;
    const goldenAngle = 2.39996323;

    for (let f = 0; f < frondCount; f++) {
      const frac = f / Math.max(1, frondCount - 1);
      const az = f * goldenAngle + (rng() - 0.5) * 0.3;
      const elev = lerp(0.62, 1.28, frac);
      const frondH = lerp(spec.minHeight * 0.78, spec.maxHeight * 0.72, 0.4 + 0.6 * frac);
      const dirH = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
      const sideH = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));

      const rachisPts: THREE.Vector3[] = [new THREE.Vector3(0, -0.075, 0)];
      for (let k = 0; k <= pinnaNodes; k++) {
        const t = k / pinnaNodes;
        const reach = frondH * Math.cos(elev) * t + frondH * 0.25 * t * t;
        const y = frondH * Math.sin(elev) * t - frondH * 0.16 * t * t;
        rachisPts.push(new THREE.Vector3(dirH.x * reach, Math.max(0.008, y), dirH.z * reach));
      }

      addSplineTube(
        mb,
        rachisPts,
        0.02,
        0.007,
        3,
        pal.stem,
        pal.base,
        0.0,
        0.92,
        0.05,
        0.85,
        spec.flexibility
      );

      const maxRachisIdx = rachisPts.length - 1;
      for (let k = 2; k <= pinnaNodes; k++) {
        const t = k / pinnaNodes;
        const ptIdx = k + 1;
        const node = rachisPts[ptIdx];
        const tang = new THREE.Vector3().subVectors(rachisPts[ptIdx], rachisPts[ptIdx - 1]).normalize();
        const pinnaLen = spec.leafWidth * 0.72 * Math.sin(Math.pow(t, 0.65) * Math.PI);
        if (pinnaLen < 0.025) continue;

        for (let side = -1; side <= 1; side += 2) {
          const pDir = tang
            .clone()
            .multiplyScalar(0.55)
            .addScaledVector(sideH, side * 0.84)
            .normalize();
          const hFrondNode = 0.92 * (ptIdx / maxRachisIdx);
          const subRng = createRng(spec.seed + f * 997 + k * 67 + (side > 0 ? 13 : 29));
          const pinnaUp = new THREE.Vector3(
            -sideH.x * side * 0.18,
            1,
            -sideH.z * side * 0.18
          ).normalize();
          addDichotomousThallus(
            mb,
            node,
            pDir,
            pinnaUp,
            pinnaLen * 0.58 * lacyLenComp,
            0.038 * lacyWidthComp,
            isHigh ? 2 : 1,
            isHigh ? 2 : 1,
            pal.mature,
            pal.base,
            spec.flexibility,
            subRng,
            hFrondNode,
            Math.min(1.0, hFrondNode + 0.06),
            0.08,
            0.94,
            0.05 + 0.8 * t,
            Math.min(1.0, 0.2 + 0.8 * t)
          );
        }
      }
    }
    return;
  }

  // Pagoda Whorl (宝塔草 Limnophila), Fan Whorl (绿菊花草 Cabomba), Plumose Whorl (羽毛草 Myriophyllum)
  // Preserve 100% identical stem count & whorl node count across High/Low LOD so foliage NEVER pops!
  const stemCount = spec.stemCount;
  const nodes = spec.nodesPerStem;
  const goldenAngle = 2.39996323;

  for (let s = 0; s < stemCount; s++) {
    // Strong per-stem height diversity (0.48x..1.18x), staggered node counts, golden-ratio whorl altitude offsets,
    // and outward parabolic bouquet arching so stems NEVER line up horizontal floors or pierce sibling wheels!
    const ringFrac = stemCount <= 1 ? 0 : s / (stemCount - 1);
    const az = s * goldenAngle + (rng() - 0.5) * 0.34;
    const baseDist = (s === 0 ? 0.04 : 0.28 + 0.72 * Math.pow(ringFrac, 0.72)) * spec.clumpRadius * 0.54;
    const bx = Math.cos(az) * baseDist;
    const bz = Math.sin(az) * baseDist;
    const domeMul = lerp(1.18, 0.48, Math.pow(ringFrac, 0.84)) * (0.91 + 0.18 * rng());
    const stemH = spec.maxHeight * 0.72 * domeMul;
    const stemNodes = Math.max(4, Math.round(nodes * (0.58 + 0.42 * Math.min(1.05, domeMul))));
    const whorlPhase = ((s * 0.618034 + 0.19) % 1) * 0.72;

    const driftMag = spec.clumpRadius * (0.24 + 0.62 * ringFrac);
    const driftX = Math.cos(az) * driftMag + (rng() - 0.5) * 0.07;
    const driftZ = Math.sin(az) * driftMag + (rng() - 0.5) * 0.07;

    const stemPts: THREE.Vector3[] = [
      new THREE.Vector3(bx * 0.84, -0.075, bz * 0.84),
      new THREE.Vector3(bx, 0.0, bz),
    ];
    const stemTValues: number[] = [0, 0];

    for (let k = 1; k <= stemNodes; k++) {
      const rawU =
        k === stemNodes
          ? 1.0
          : clamp((k - 0.38 + whorlPhase) / stemNodes, 0.09, 0.94);
      const t = Math.pow(rawU, 0.88);
      const archOut = Math.sin(t * Math.PI * 0.72) * 0.34 + t * t * 0.66;
      stemPts.push(new THREE.Vector3(bx + driftX * archOut, stemH * t, bz + driftZ * archOut));
      stemTValues.push(t);
    }

    addSplineTube(
      mb,
      stemPts,
      0.015,
      0.008,
      3,
      pal.underside,
      pal.stem,
      0.0,
      0.95,
      0.05,
      0.9,
      spec.flexibility
    );

    const maxStemPtIdx = stemPts.length - 1;
    const startNodeK = stemNodes >= 6 ? 2 : 1;
    for (let k = startNodeK; k <= stemNodes; k++) {
      const ptIdx = k + 1;
      const t = stemTValues[ptIdx];
      const hNode = 0.95 * (ptIdx / maxStemPtIdx);
      const node = stemPts[ptIdx];
      const tang = new THREE.Vector3().subVectors(stemPts[ptIdx], stemPts[ptIdx - 1]).normalize();
      const tierScale =
        k === stemNodes
          ? 0.96
          : 0.74 + 0.36 * Math.sin(Math.pow(t, 0.68) * Math.PI * 0.88);
      const baseYaw = k * 0.57 + s * 1.37;

      // Orthonormal stem-local frame (frameX, tang, frameZ) so umbrella wheels tilt naturally with arching stems!
      const frameX = new THREE.Vector3(1, 0, 0).projectOnPlane(tang);
      if (frameX.lengthSq() < 1e-6) frameX.set(0, 0, 1).projectOnPlane(tang);
      frameX.normalize();
      const frameZ = new THREE.Vector3().crossVectors(tang, frameX).normalize();

      if (spec.leafShape === 'whorl_fan') {
        // 绿菊花草 (Cabomba aquatica): opposite semicircular fan-dissected thread whorls with connected petioles!
        const rays = isHigh ? 6 : 5;
        const cabLenComp = isHigh ? 1.0 : 1.74;
        const cabWidth = isHigh ? 0.021 : 0.026;
        for (let side = 0; side < 2; side++) {
          const fanCenterYaw = baseYaw + side * Math.PI;
          const radialOut = frameX
            .clone()
            .multiplyScalar(Math.cos(fanCenterYaw))
            .addScaledVector(frameZ, Math.sin(fanCenterYaw));
          const petioleTip = node
            .clone()
            .addScaledVector(radialOut, 0.028)
            .addScaledVector(tang, 0.006);
          const hPetiole = Math.min(1.0, hNode + 0.012);

          addSplineTube(
            mb,
            [node, petioleTip],
            0.006,
            0.004,
            3,
            pal.stem,
            pal.mature,
            hNode,
            hPetiole,
            0.05 + 0.85 * t,
            0.05 + 0.85 * t,
            spec.flexibility
          );

          for (let ray = 0; ray < rays; ray++) {
            const fanSpread = ((ray / (rays - 1)) * 2 - 1) * 1.12; // Semicircular 130° fan!
            const rayYaw = fanCenterYaw + fanSpread;
            const rayDir = frameX
              .clone()
              .multiplyScalar(Math.cos(rayYaw))
              .addScaledVector(frameZ, Math.sin(rayYaw))
              .addScaledVector(tang, 0.16 + 0.14 * Math.cos(fanSpread))
              .normalize();

            const subRng = createRng(spec.seed + s * 997 + k * 67 + side * 19 + ray * 7);
            addDichotomousThallus(
              mb,
              petioleTip,
              rayDir,
              tang,
              spec.leafLength * 0.58 * tierScale * cabLenComp,
              cabWidth,
              isHigh ? 2 : 1,
              isHigh ? 2 : 1,
              pal.mature,
              t > 0.8 ? pal.highLight : pal.base,
              spec.flexibility,
              subRng,
              hPetiole,
              Math.min(1.0, hPetiole + 0.036),
              0.08,
              0.95,
              Math.pow(t, 1.25),
              Math.min(1.0, Math.pow(t, 1.25) + 0.1)
            );
          }
        }
      } else if (spec.leafShape === 'whorl_pagoda') {
        // 宝塔草 (Limnophila sessiliflora): staggered stem-normal umbrella wheels + open apical chrysanthemum star,
        // with every primary leaflet & horizontal side pinna welded to exact parent 3D coordinates + (hNorm, thinness)!
        const leafCurv = 0.16;
        const leafHSpan = 0.036;
        const leafMaxThin = 0.95;

        const renderPagodaLeaflet = (
          originPt: THREE.Vector3,
          parentH: number,
          yawAngle: number,
          pitchAngle: number,
          radialReach: number,
          isCrownRay: boolean
        ) => {
          const horizInFrame = frameX
            .clone()
            .multiplyScalar(Math.cos(yawAngle))
            .addScaledVector(frameZ, Math.sin(yawAngle));
          const radDir = horizInFrame
            .multiplyScalar(Math.cos(pitchAngle))
            .addScaledVector(tang, Math.sin(pitchAngle))
            .normalize();

          // Match addSculptedLeaf's exact orthonormal frame (right = radDir x upRef, up = right x radDir) with upRef = tang!
          const leafRight = new THREE.Vector3().crossVectors(radDir, tang);
          if (leafRight.lengthSq() < 1e-6) leafRight.set(1, 0, 0).cross(radDir);
          leafRight.normalize();
          const leafUp = new THREE.Vector3().crossVectors(leafRight, radDir).normalize();
          const tipColor = isCrownRay || t > 0.84 ? pal.highLight : pal.base;
          const apicalVal = Math.pow(t, 1.25);

          addSculptedLeaf(mb, {
            origin: originPt,
            forward: radDir,
            up: tang,
            length: radialReach,
            width: radialReach * (isHigh ? 0.18 : 0.195),
            cols: 1,
            rows: 3,
            profile: 'narrow_strap',
            curvature: leafCurv,
            cupDepth: 0.02,
            waveAmp: 0.05,
            waveFreq: 2,
            twistRad: 0,
            serration: 0,
            bullate: 0,
            baseColor: pal.stem,
            tipColor,
            veinColor: pal.mature,
            variegation: 'none',
            leafSeed: yawAngle,
            normHeightBase: parentH,
            normHeightSpan: leafHSpan,
            apicalFactor: apicalVal,
            flexibility: spec.flexibility,
            thinness: leafMaxThin,
            baseThinness: 0.08,
          });

          // Wide-fanned tapered 1-tri feathery side pinnae pairs welded at exact vertex rows r=1,2!
          const pinnaStations = [1 / 3, 2 / 3];
          for (let ps = 0; ps < pinnaStations.length; ps++) {
            const st = pinnaStations[ps];
            const archAngle = leafCurv * st * st * 1.15;
            const alongDist = radialReach * (st - 0.14 * leafCurv * st * st * st);
            const dropDist = -radialReach * Math.sin(archAngle) * 0.42 * st;
            const attachPt = originPt
              .clone()
              .addScaledVector(radDir, alongDist)
              .addScaledVector(leafUp, dropDist);

            const hPinnaBase = clamp(parentH + leafHSpan * st, 0, 1);
            const thinPinnaBase = lerp(0.08, leafMaxThin, Math.sqrt(st));
            const subLen = radialReach * (0.48 - 0.16 * st);

            for (let side = -1; side <= 1; side += 2) {
              const pinnaDir = radDir
                .clone()
                .multiplyScalar(0.72)
                .addScaledVector(leafRight, side * 0.69)
                .normalize();

              addDichotomousThallus(
                mb,
                attachPt,
                pinnaDir,
                leafUp,
                subLen,
                isHigh ? 0.021 : 0.024,
                1,
                1,
                pal.mature,
                tipColor,
                spec.flexibility,
                rng,
                hPinnaBase,
                clamp(hPinnaBase + 0.016, 0, 1),
                thinPinnaBase,
                0.96,
                apicalVal,
                Math.min(1.0, apicalVal + 0.08)
              );
            }
          }
        };

        const fullReach = spec.leafLength * 1.16 * tierScale;
        if (k === stemNodes) {
          const outerCount = 10;
          for (let w = 0; w < outerCount; w++) {
            const yaw = baseYaw + (w / outerCount) * Math.PI * 2;
            renderPagodaLeaflet(node, hNode, yaw, 0.03 + 0.04 * (w % 2), fullReach * 0.96, true);
          }
          const innerCount = 7;
          for (let w = 0; w < innerCount; w++) {
            const yaw = baseYaw + 0.31 + (w / innerCount) * Math.PI * 2;
            renderPagodaLeaflet(node, hNode, yaw, 0.18, fullReach * 0.58, true);
          }
        } else {
          // Slight alternating micro-pitch across leaflets so wheels look organically feathery rather than laser-flat
          const whorlSegs = Math.max(9, spec.whorlCount);
          const wheelPitch = lerp(-0.05, 0.08, t);
          for (let w = 0; w < whorlSegs; w++) {
            const yaw = baseYaw + (w / whorlSegs) * Math.PI * 2;
            const microTilt = ((w % 2) * 2 - 1) * 0.035;
            renderPagodaLeaflet(node, hNode, yaw, wheelPitch + microTilt, fullReach, false);
          }
        }
      } else {
        // 羽毛草 (Myriophyllum): whorls of 4-5 gracefully drooping herringbone feather leaves
        const whorlSegs = spec.whorlCount;
        for (let w = 0; w < whorlSegs; w++) {
          const yaw = baseYaw + (w / whorlSegs) * Math.PI * 2;
          const pitch = k === stemNodes ? 0.48 : 0.18;
          const fwd = frameX
            .clone()
            .multiplyScalar(Math.cos(yaw) * Math.cos(pitch))
            .addScaledVector(frameZ, Math.sin(yaw) * Math.cos(pitch))
            .addScaledVector(tang, Math.sin(pitch))
            .normalize();
          addSculptedLeaf(mb, {
            origin: node,
            forward: fwd,
            up: tang,
            length: spec.leafLength * tierScale,
            width: spec.leafWidth * tierScale * (isHigh ? 1.08 : 1.18),
            cols: 2,
            rows: isHigh ? 4 : 3,
            profile: 'serrated',
            curvature: spec.leafCurvature,
            cupDepth: 0.06,
            waveAmp: 0.1,
            waveFreq: 3,
            twistRad: (rng() - 0.5) * 0.2,
            serration: 0.92,
            bullate: 0,
            baseColor: pal.mature,
            tipColor: t > 0.82 ? pal.highLight : pal.base,
            veinColor: pal.stem,
            variegation: 'none',
            leafSeed: s * 9 + k + w,
            normHeightBase: hNode,
            normHeightSpan: 0.05,
            apicalFactor: Math.pow(t, 1.4),
            flexibility: spec.flexibility,
            thinness: 0.95,
          });
        }
      }
    }
  }
}

/* ============================================================================
 * 8. RIBBON & HELICAL CORKSCREW BLADE BUILDER (Vallisneria spiralis & Corkscrew)
 * ========================================================================== */
function buildRibbonBlade(mb: MeshBuilder, spec: PlantBotanicalSpec, lod: PlantLodLevel): void {
  const rng = createRng(spec.seed);
  const pal = buildPalette(spec);
  const isHigh = lod === 'high';
  const isCorkscrew = spec.leafShape === 'ribbon_corkscrew';

  const bladeCount = spec.stemCount;
  const segs = isHigh ? (isCorkscrew ? 16 : 9) : isCorkscrew ? 11 : 6;
  const cols: number = 1;
  const ribbonWidthMul = isHigh ? 1.0 : 1.06;
  const stride = cols + 1;

  const goldenAngle = 2.39996323;
  for (let b = 0; b < bladeCount; b++) {
    const ringFrac = bladeCount <= 1 ? 0 : b / (bladeCount - 1);
    const az = b * goldenAngle + (rng() - 0.5) * 0.28;
    const r0 = Math.pow(ringFrac, 0.7) * spec.clumpRadius * 0.42;
    const bx = Math.cos(az) * r0;
    const bz = Math.sin(az) * r0;

    // Dome gradation: tall central blades (1.16x) -> mid ring (0.84x) -> outer shoots (0.50x)
    const domeMul = lerp(1.16, 0.5, Math.pow(ringFrac, 0.9)) * (0.92 + 0.16 * rng());
    const bladeH = spec.leafLength * 0.92 * domeMul;
    const leanAmt = spec.leafCurvature * (0.22 + 0.62 * ringFrac);
    const dirX = Math.cos(az);
    const dirZ = Math.sin(az);
    const perpX = -dirZ;
    const perpZ = dirX;

    const twistTurns = isCorkscrew ? spec.leafTwist * (0.85 + 0.3 * rng()) : spec.leafTwist * 0.25;
    const twistSign = b % 2 === 0 ? 1 : -1;
    const initYaw = rng() * Math.PI;

    const gridPos: THREE.Vector3[] = [];
    const cTmp: ColorTriple = { r: 0, g: 0, b: 0 };
    const gridCol: ColorTriple[] = [];

    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      const reach = bladeH * leanAmt * v * v * 0.55 + Math.sin(v * Math.PI * 2.2 + b) * 0.03 * v;
      const rawCy = bladeH * v * (1 - 0.1 * leanAmt * v * v);
      const cy = lerp(-0.075, rawCy, Math.min(1, v * 5.0));
      const cx = bx + dirX * reach;
      const cz = bz + dirZ * reach;

      // Helical rotation angle around ascending blade spine
      const phi = initYaw + twistSign * twistTurns * Math.PI * 2 * v;
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      const wx = perpX * cosP + dirX * sinP;
      const wz = perpZ * cosP + dirZ * sinP;

      const taper = v < 0.85 ? 0.82 + 0.18 * Math.sin((v / 0.85) * Math.PI * 0.5) : 1 - ((v - 0.85) / 0.15) * 0.88;
      const halfW = 0.5 * spec.leafWidth * ribbonWidthMul * taper;

      mixColor(pal.stem, pal.base, Math.min(1, v * 1.4), cTmp);
      if (v > 0.68) {
        mixColor(cTmp, pal.highLight, ((v - 0.68) / 0.32) * 0.45, cTmp);
      }

      for (let c = 0; c <= cols; c++) {
        const u = c / cols;
        const uSign = u * 2 - 1;
        // Longitudinal ribbon venation shading
        const veinFactor = cols === 2 && c === 1 ? 0.88 : 1.04;
        gridPos.push(new THREE.Vector3(cx + wx * uSign * halfW, cy, cz + wz * uSign * halfW));
        gridCol.push({
          r: clamp(cTmp.r * veinFactor, 0, 1),
          g: clamp(cTmp.g * veinFactor, 0, 1),
          b: clamp(cTmp.b * veinFactor, 0, 1),
        });
      }
    }

    const baseVert = mb.vertexCount;
    const dU = new THREE.Vector3();
    const dV = new THREE.Vector3();
    const nrm = new THREE.Vector3();

    for (let s = 0; s <= segs; s++) {
      const sPrev = Math.max(0, s - 1);
      const sNext = Math.min(segs, s + 1);
      const v = s / segs;
      for (let c = 0; c <= cols; c++) {
        const cPrev = Math.max(0, c - 1);
        const cNext = Math.min(cols, c + 1);
        dU.subVectors(gridPos[s * stride + cNext], gridPos[s * stride + cPrev]);
        dV.subVectors(gridPos[sNext * stride + c], gridPos[sPrev * stride + c]);
        nrm.crossVectors(dU, dV);
        if (nrm.lengthSq() < 1e-12) nrm.set(0, 1, 0);
        else nrm.normalize();

        const idx = s * stride + c;
        const p = gridPos[idx];
        const col = gridCol[idx];
        const hRibbon = clamp((v - 0.05) / 0.95, 0, 1);
        mb.pushVertex(
          p.x,
          p.y,
          p.z,
          nrm.x,
          nrm.y,
          nrm.z,
          0.43 + 0.14 * (c / cols),
          v,
          col.r,
          col.g,
          col.b,
          hRibbon,
          0.92,
          v,
          spec.flexibility
        );
      }
    }

    for (let s = 0; s < segs; s++) {
      const r0 = baseVert + s * stride;
      const r1 = baseVert + (s + 1) * stride;
      for (let c = 0; c < cols; c++) {
        mb.pushQuad(r0 + c, r0 + c + 1, r1 + c + 1, r1 + c);
      }
    }
  }
}

/* ============================================================================
 * PUBLIC CACHE & ENTRY POINT
 * ========================================================================== */
const GEOMETRY_CACHE = new Map<string, PlantGeometryPair>();

export function buildSpeciesGeometryLod(
  spec: PlantBotanicalSpec,
  lod: PlantLodLevel
): THREE.BufferGeometry {
  const mb = new MeshBuilder();
  switch (spec.archetype) {
    case 'creeping_carpet':
      buildCreepingCarpet(mb, spec, lod);
      break;
    case 'grass_tuft':
      buildGrassTuft(mb, spec, lod);
      break;
    case 'moss_cushion':
      buildMossCushion(mb, spec, lod);
      break;
    case 'rhizome_epiphyte':
      buildRhizomeEpiphyte(mb, spec, lod);
      break;
    case 'rosette_crown':
      buildRosetteCrown(mb, spec, lod);
      break;
    case 'whorled_stem':
      buildWhorledStem(mb, spec, lod);
      break;
    case 'feathery_whorl':
      buildFeatheryWhorl(mb, spec, lod);
      break;
    case 'ribbon_blade':
      buildRibbonBlade(mb, spec, lod);
      break;
  }
  return mb.toBufferGeometry();
}

export function getOrCreateSpeciesGeometries(spec: PlantBotanicalSpec): PlantGeometryPair {
  const cached = GEOMETRY_CACHE.get(spec.id);
  if (cached) return cached;

  const high = buildSpeciesGeometryLod(spec, 'high');
  const low = buildSpeciesGeometryLod(spec, 'low');
  const boundingRadius = Math.max(
    high.boundingSphere?.radius ?? spec.maxHeight,
    spec.clumpRadius,
    0.25
  );
  const pair: PlantGeometryPair = { high, low, boundingRadius };
  GEOMETRY_CACHE.set(spec.id, pair);
  return pair;
}

export function speciesUsesScultaAssets(spec: PlantBotanicalSpec): boolean {
  if (spec.archetype === 'rhizome_epiphyte') return true;
  if (spec.archetype === 'moss_cushion' && spec.leafShape !== 'moss_flame') return true;
  if (spec.archetype === 'rosette_crown' && (spec.leafShape === 'lotus_pad' || spec.leafWidth >= 0.09)) {
    return true;
  }
  return false;
}

export function rebuildCachedSpeciesGeometry(spec: PlantBotanicalSpec): PlantGeometryPair {
  const prev = GEOMETRY_CACHE.get(spec.id);
  const high = buildSpeciesGeometryLod(spec, 'high');
  const low = prev ? prev.low : buildSpeciesGeometryLod(spec, 'low');
  if (prev) {
    prev.high.dispose();
  }
  const boundingRadius = Math.max(
    high.boundingSphere?.radius ?? spec.maxHeight,
    spec.clumpRadius,
    0.25
  );
  const pair: PlantGeometryPair = { high, low, boundingRadius };
  GEOMETRY_CACHE.set(spec.id, pair);
  return pair;
}

export function disposeAllPlantGeometries(): void {
  for (const pair of GEOMETRY_CACHE.values()) {
    pair.high.dispose();
    pair.low.dispose();
  }
  GEOMETRY_CACHE.clear();
}
