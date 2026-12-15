import * as THREE from 'three';

export type HardscapeMaterialFamily =
  | 'seiryu'
  | 'ohko'
  | 'lava_black'
  | 'lava_red'
  | 'slate'
  | 'river_boulder'
  | 'cloud_mist'
  | 'petrified_wood'
  | 'azalea_wood'
  | 'hornwood'
  | 'spiderwood';

export type BuiltinSubstrateId =
  | 'aqua_soil'
  | 'stream_sand'
  | 'pebbles'
  | 'cosmetic_sand'
  | 'lava_grit';

export interface PBRTextureBundle {
  albedoMap: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  previewDataUrl: string;
}

export interface WetSubmergedUniformState {
  uWaterY: { value: number };
  uWaterActive: { value: number };
  uTime: { value: number };
  uCausticsIntensity: { value: number };
}

export const SHARED_WET_UNIFORMS: WetSubmergedUniformState = {
  uWaterY: { value: -10.0 },
  uWaterActive: { value: 0.0 },
  uTime: { value: 0.0 },
  uCausticsIntensity: { value: 0.32 },
};

export function updateWetSubmergedUniforms(
  waterSurfaceY: number,
  isFilledOrLevel: number,
  elapsed: number,
  causticsIntensity = 0.32
): void {
  SHARED_WET_UNIFORMS.uWaterY.value = waterSurfaceY;
  SHARED_WET_UNIFORMS.uWaterActive.value = THREE.MathUtils.clamp(isFilledOrLevel, 0, 1);
  SHARED_WET_UNIFORMS.uTime.value = elapsed;
  SHARED_WET_UNIFORMS.uCausticsIntensity.value = causticsIntensity;
}

/**
 * Deterministic seeded PRNG (Mulberry32).
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Seamless tileable 2D value noise over [0, 1)^2 with integer period.
 */
export function tileNoise2(u: number, v: number, period: number, seed = 17): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2Periodic(ix, iy, period, seed);
  const n10 = hash2Periodic(ix + 1, iy, period, seed);
  const n01 = hash2Periodic(ix, iy + 1, period, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, period, seed);

  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}

export function tileFbm2(
  u: number,
  v: number,
  basePeriod: number,
  octaves = 4,
  seed = 17
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileNoise2(u, v, p, seed + i * 97);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / (norm || 1);
}

export interface Worley2Sample {
  f1: number;
  f2: number;
  edge: number;
  cellHash: number;
  cellHash2: number;
}

/**
 * Seamless tileable 2D Worley / cellular noise over [0, 1)^2.
 */
export function tileWorley2(
  u: number,
  v: number,
  cells: number,
  seed = 31,
  jitter = 0.86
): Worley2Sample {
  const x = u * cells;
  const y = v * cells;
  const ix = Math.floor(x);
  const iy = Math.floor(y);

  let f1 = 1e9;
  let f2 = 1e9;
  let bestHash = 0;
  let bestHash2 = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = ix + dx;
      const cy = iy + dy;
      const hx = hash2Periodic(cx, cy, cells, seed);
      const hy = hash2Periodic(cx, cy, cells, seed + 7919);
      const px = cx + 0.5 + (hx - 0.5) * jitter;
      const py = cy + 0.5 + (hy - 0.5) * jitter;
      const ddx = px - x;
      const ddy = py - y;
      const dist = Math.sqrt(ddx * ddx + ddy * ddy);
      if (dist < f1) {
        f2 = f1;
        f1 = dist;
        bestHash = hx;
        bestHash2 = hy;
      } else if (dist < f2) {
        f2 = dist;
      }
    }
  }

  return {
    f1,
    f2,
    edge: Math.max(0, f2 - f1),
    cellHash: bestHash,
    cellHash2: bestHash2,
  };
}

/**
 * Continuous 3D value noise for 3D rock & driftwood procedural displacement.
 */
function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function noise3(x: number, y: number, z: number, seed = 101): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const c000 = hash3(ix, iy, iz, seed);
  const c100 = hash3(ix + 1, iy, iz, seed);
  const c010 = hash3(ix, iy + 1, iz, seed);
  const c110 = hash3(ix + 1, iy + 1, iz, seed);
  const c001 = hash3(ix, iy, iz + 1, seed);
  const c101 = hash3(ix + 1, iy, iz + 1, seed);
  const c011 = hash3(ix, iy + 1, iz + 1, seed);
  const c111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const x00 = lerp(c000, c100, ux);
  const x10 = lerp(c010, c110, ux);
  const x01 = lerp(c001, c101, ux);
  const x11 = lerp(c011, c111, ux);

  return lerp(lerp(x00, x10, uy), lerp(x01, x11, uy), uz);
}

export function fbm3(
  x: number,
  y: number,
  z: number,
  octaves = 4,
  seed = 101,
  lacunarity = 2.05,
  gain = 0.5
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = x;
  let fy = y;
  let fz = z;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(fx, fy, fz, seed + i * 131);
    norm += amp;
    amp *= gain;
    fx *= lacunarity;
    fy *= lacunarity;
    fz *= lacunarity;
  }
  return sum / (norm || 1);
}

export function ridged3(
  x: number,
  y: number,
  z: number,
  octaves = 4,
  seed = 307
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = x;
  let fy = y;
  let fz = z;
  for (let i = 0; i < octaves; i++) {
    const n = noise3(fx, fy, fz, seed + i * 173);
    const ridge = 1.0 - Math.abs(n * 2.0 - 1.0);
    sum += amp * ridge * ridge;
    norm += amp;
    amp *= 0.52;
    fx *= 2.12;
    fy *= 2.12;
    fz *= 2.12;
  }
  return sum / (norm || 1);
}

export function worley3(x: number, y: number, z: number, seed = 509): { f1: number; f2: number } {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let f1 = 1e9;
  let f2 = 1e9;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const px = cx + hash3(cx, cy, cz, seed);
        const py = cy + hash3(cx, cy, cz, seed + 1999);
        const pz = cz + hash3(cx, cy, cz, seed + 4099);
        const ddx = px - x;
        const ddy = py - y;
        const ddz = pz - z;
        const d = Math.sqrt(ddx * ddx + ddy * ddy + ddz * ddz);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) {
          f2 = d;
        }
      }
    }
  }
  return { f1, f2 };
}

interface TexelSample {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
  height: number; // 0..1
  roughness: number; // 0..1
}

function makePreviewDataUrl(albedoData: Uint8Array, size: number): string {
  if (typeof document === 'undefined') {
    return '';
  }
  try {
    const previewSize = 64;
    const canvas = document.createElement('canvas');
    canvas.width = previewSize;
    canvas.height = previewSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(previewSize, previewSize);
    const step = Math.max(1, Math.floor(size / previewSize));
    for (let y = 0; y < previewSize; y++) {
      for (let x = 0; x < previewSize; x++) {
        const sx = Math.min(size - 1, x * step);
        const sy = Math.min(size - 1, y * step);
        const srcIdx = (sy * size + sx) * 4;
        const dstIdx = (y * previewSize + x) * 4;
        img.data[dstIdx] = albedoData[srcIdx];
        img.data[dstIdx + 1] = albedoData[srcIdx + 1];
        img.data[dstIdx + 2] = albedoData[srcIdx + 2];
        img.data[dstIdx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}

function buildPBRBundle(
  size: number,
  normalStrength: number,
  sampler: (u: number, v: number) => TexelSample
): PBRTextureBundle {
  const total = size * size;
  const albedoBytes = new Uint8Array(total * 4);
  const normalBytes = new Uint8Array(total * 4);
  const roughBytes = new Uint8Array(total * 4);
  const heightBuf = new Float32Array(total);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const s = sampler(u, v);
      heightBuf[idx] = s.height;

      const p4 = idx * 4;
      albedoBytes[p4] = Math.round(clamp01(s.r) * 255);
      albedoBytes[p4 + 1] = Math.round(clamp01(s.g) * 255);
      albedoBytes[p4 + 2] = Math.round(clamp01(s.b) * 255);
      albedoBytes[p4 + 3] = 255;

      const rv = Math.round(clamp01(s.roughness) * 255);
      roughBytes[p4] = rv;
      roughBytes[p4 + 1] = rv;
      roughBytes[p4 + 2] = rv;
      roughBytes[p4 + 3] = 255;
    }
  }

  const hAt = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightBuf[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = hAt(x - 1, y - 1);
      const t = hAt(x, y - 1);
      const tr = hAt(x + 1, y - 1);
      const l = hAt(x - 1, y);
      const r = hAt(x + 1, y);
      const bl = hAt(x - 1, y + 1);
      const b = hAt(x, y + 1);
      const br = hAt(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * normalStrength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * normalStrength;

      let nx = -dX;
      let ny = -dY;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const p4 = (y * size + x) * 4;
      normalBytes[p4] = Math.round((nx * 0.5 + 0.5) * 255);
      normalBytes[p4 + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalBytes[p4 + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalBytes[p4 + 3] = 255;
    }
  }

  const configureTex = (tex: THREE.DataTexture, isSRGB: boolean): THREE.DataTexture => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 8;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  const albedoMap = configureTex(new THREE.DataTexture(albedoBytes, size, size, THREE.RGBAFormat), true);
  const normalMap = configureTex(new THREE.DataTexture(normalBytes, size, size, THREE.RGBAFormat), false);
  const roughnessMap = configureTex(new THREE.DataTexture(roughBytes, size, size, THREE.RGBAFormat), false);
  const previewDataUrl = makePreviewDataUrl(albedoBytes, size);

  return {
    albedoMap,
    normalMap,
    roughnessMap,
    previewDataUrl,
  };
}

const substrateTextureCache = new Map<BuiltinSubstrateId, PBRTextureBundle>();
const hardscapeTextureCache = new Map<HardscapeMaterialFamily, PBRTextureBundle>();

/**
 * Generates and caches high-detail granular PBR textures for all 5 substrates.
 */
export function getSubstrateTextureBundle(id: BuiltinSubstrateId): PBRTextureBundle {
  const existing = substrateTextureCache.get(id);
  if (existing) return existing;

  const size = 256;
  let bundle: PBRTextureBundle;

  switch (id) {
    case 'aqua_soil': {
      // Dark rich Amazonia granular soil pellets with subtle earthy umber variation & inter-pellet AO
      bundle = buildPBRBundle(size, 3.4, (u, v) => {
        const w1 = tileWorley2(u, v, 30, 41, 0.9);
        const w2 = tileWorley2(u + 0.17, v + 0.31, 48, 97, 0.88);
        const micro = tileFbm2(u, v, 64, 3, 211);

        const pelletRadius = 0.46 + 0.14 * w1.cellHash2;
        const normDist = clamp01(w1.f1 / pelletRadius);
        const dome1 = Math.sqrt(Math.max(0, 1 - normDist * normDist));
        const dome2 = Math.sqrt(Math.max(0, 1 - clamp01(w2.f1 / 0.5) ** 2)) * 0.42;

        const height = clamp01(Math.max(dome1, dome2) * 0.86 + (micro - 0.5) * 0.18);
        const creviceAO = smoothstep(0.02, 0.24, w1.edge) * (0.48 + 0.52 * height);

        // Rich earthy dark brown / charcoal-umber pellet tone variation
        const tone = w1.cellHash;
        const rBase = lerp(0.125, 0.235, tone) + (micro - 0.5) * 0.035;
        const gBase = lerp(0.102, 0.182, tone) + (w1.cellHash2 - 0.5) * 0.02;
        const bBase = lerp(0.088, 0.148, tone);

        return {
          r: rBase * creviceAO,
          g: gBase * creviceAO,
          b: bBase * creviceAO,
          height,
          roughness: lerp(0.95, 0.78, height) + (micro - 0.5) * 0.06,
        };
      });
      break;
    }

    case 'stream_sand': {
      // Warm natural river sand with quartz, feldspar, mica & dark basalt mineral speckles
      bundle = buildPBRBundle(size, 2.2, (u, v) => {
        const ripple = Math.sin((u * 3 + v * 0.6 + tileFbm2(u, v, 4, 2, 13) * 0.45) * Math.PI * 2) * 0.5 + 0.5;
        const grain1 = tileWorley2(u, v, 72, 151, 0.95);
        const grain2 = tileNoise2(u, v, 128, 311);
        const macro = tileFbm2(u, v, 8, 3, 73);

        let r = lerp(0.62, 0.79, macro) + (grain2 - 0.5) * 0.08;
        let g = lerp(0.50, 0.66, macro) + (grain2 - 0.5) * 0.07;
        let b = lerp(0.35, 0.48, macro) + (grain2 - 0.5) * 0.06;
        let rough = 0.78;

        // Distinct mineral speckles
        if (grain1.cellHash > 0.87 && grain1.f1 < 0.36) {
          // Bright quartz crystal speckle
          r = 0.89;
          g = 0.85;
          b = 0.76;
          rough = 0.38;
        } else if (grain1.cellHash < 0.12 && grain1.f1 < 0.35) {
          // Dark basalt river grain
          r = 0.24;
          g = 0.21;
          b = 0.18;
          rough = 0.72;
        } else if (grain1.cellHash > 0.72 && grain1.cellHash <= 0.87 && grain1.f1 < 0.34) {
          // Warm terracotta/ochre mineral grain
          r = 0.73;
          g = 0.48;
          b = 0.31;
          rough = 0.66;
        }

        const grainDome = clamp01(1 - grain1.f1 * 1.55);
        const height = clamp01(ripple * 0.28 + grainDome * 0.48 + grain2 * 0.24);
        const shade = 0.86 + 0.18 * height;

        return {
          r: r * shade,
          g: g * shade,
          b: b * shade,
          height,
          roughness: rough,
        };
      });
      break;
    }

    case 'pebbles': {
      // Multi-toned rounded river pebbles nestled in natural stream sand pockets
      bundle = buildPBRBundle(size, 4.0, (u, v) => {
        const warpU = u + (tileFbm2(u, v, 6, 2, 53) - 0.5) * 0.035;
        const warpV = v + (tileFbm2(u, v, 6, 2, 89) - 0.5) * 0.035;
        const big = tileWorley2(warpU, warpV, 12, 601, 0.85);
        const small = tileWorley2(u + 0.23, v + 0.41, 26, 709, 0.9);
        const micro = tileFbm2(u, v, 48, 3, 811);

        const bigRad = 0.38 + 0.14 * big.cellHash2;
        const bigMask = big.f1 < bigRad && big.edge > 0.045;

        const smallRad = 0.36 + 0.1 * small.cellHash2;
        const smallMask = !bigMask && small.f1 < smallRad && small.edge > 0.04;

        if (bigMask || smallMask) {
          const w = bigMask ? big : small;
          const rad = bigMask ? bigRad : smallRad;
          const nd = clamp01(w.f1 / rad);
          const dome = Math.sqrt(Math.max(0, 1 - nd * nd)) * (bigMask ? 0.95 : 0.68);
          const rimAO = smoothstep(0.02, 0.14, w.edge);

          // Multi-toned river stone palette: blue-slate, warm buff, cream quartz, olive grey, dark river basalt
          let sr = 0.46;
          let sg = 0.45;
          let sb = 0.43;
          const h = w.cellHash;
          if (h < 0.22) {
            // Charcoal-slate river stone
            sr = 0.26;
            sg = 0.28;
            sb = 0.30;
          } else if (h < 0.45) {
            // Warm ochre-tan river cobble
            sr = 0.60;
            sg = 0.50;
            sb = 0.38;
          } else if (h < 0.64) {
            // Cream-grey quartz cobble
            sr = 0.72;
            sg = 0.69;
            sb = 0.63;
          } else if (h < 0.82) {
            // Olive-grey stream stone
            sr = 0.44;
            sg = 0.46;
            sb = 0.41;
          } else {
            // Reddish-brown porphyry river pebble
            sr = 0.52;
            sg = 0.37;
            sb = 0.31;
          }

          const mottle = (micro - 0.5) * 0.11;
          const light = (0.62 + 0.42 * dome) * (0.55 + 0.45 * rimAO);
          return {
            r: (sr + mottle) * light,
            g: (sg + mottle) * light,
            b: (sb + mottle * 0.8) * light,
            height: clamp01(0.18 + dome * 0.82),
            roughness: lerp(0.34, 0.56, w.cellHash2) + (micro - 0.5) * 0.08,
          };
        }

        // Interstitial wet river sand pocket
        const sandGrain = tileNoise2(u, v, 96, 919);
        return {
          r: 0.34 + sandGrain * 0.10,
          g: 0.29 + sandGrain * 0.08,
          b: 0.22 + sandGrain * 0.06,
          height: 0.08 + sandGrain * 0.09,
          roughness: 0.86,
        };
      });
      break;
    }

    case 'cosmetic_sand': {
      // Bright fine white/cream silica cosmetic sand with delicate crystalline sparkle
      bundle = buildPBRBundle(size, 1.85, (u, v) => {
        const wave = Math.sin((u * 4 - v * 1.2 + tileFbm2(u, v, 5, 2, 19) * 0.5) * Math.PI * 2) * 0.5 + 0.5;
        const crystal = tileWorley2(u, v, 92, 433, 0.95);
        const fine = tileNoise2(u, v, 144, 577);

        let r = 0.90 + (fine - 0.5) * 0.06;
        let g = 0.87 + (fine - 0.5) * 0.06;
        let b = 0.80 + (fine - 0.5) * 0.06;
        let rough = 0.68;

        if (crystal.cellHash > 0.82 && crystal.f1 < 0.34) {
          // Pure white quartz crystal glint
          r = 0.97;
          g = 0.96;
          b = 0.93;
          rough = 0.32;
        } else if (crystal.cellHash < 0.10 && crystal.f1 < 0.3) {
          // Subtle warm beige grain
          r = 0.80;
          g = 0.74;
          b = 0.64;
        }

        const height = clamp01(wave * 0.32 + (1 - clamp01(crystal.f1 * 1.6)) * 0.42 + fine * 0.26);
        const ao = 0.9 + 0.12 * height;
        return {
          r: r * ao,
          g: g * ao,
          b: b * ao,
          height,
          roughness: rough,
        };
      });
      break;
    }

    case 'lava_grit': {
      // Dark reddish-black porous crushed volcanic granules with vesicular pits
      bundle = buildPBRBundle(size, 3.8, (u, v) => {
        const chunk = tileWorley2(u, v, 26, 823, 0.92);
        const pores = tileWorley2(u, v, 84, 947, 0.96);
        const fine = tileFbm2(u, v, 48, 3, 1013);

        const angular = clamp01(chunk.edge * 2.1);
        const porePit = pores.f1 < 0.27 ? (0.27 - pores.f1) * 2.2 : 0;
        const height = clamp01(angular * 0.78 + fine * 0.34 - porePit * 0.55);

        const isRust = chunk.cellHash > 0.46;
        const baseR = isRust ? lerp(0.24, 0.39, chunk.cellHash2) : lerp(0.11, 0.17, chunk.cellHash2);
        const baseG = isRust ? lerp(0.11, 0.16, chunk.cellHash2) : lerp(0.09, 0.13, chunk.cellHash2);
        const baseB = isRust ? lerp(0.09, 0.13, chunk.cellHash2) : lerp(0.09, 0.14, chunk.cellHash2);

        const shade = (0.45 + 0.62 * height) * (porePit > 0.05 ? 0.58 : 1.0);
        return {
          r: baseR * shade,
          g: baseG * shade,
          b: baseB * shade,
          height,
          roughness: clamp01(0.86 + porePit * 0.14 + (fine - 0.5) * 0.08),
        };
      });
      break;
    }
  }

  substrateTextureCache.set(id, bundle);
  return bundle;
}

/**
 * Generates and caches procedural PBR texture maps (albedo, normal, roughness)
 * for all 11 rock & driftwood material families.
 */
export function getHardscapeTextureBundle(family: HardscapeMaterialFamily): PBRTextureBundle {
  const existing = hardscapeTextureCache.get(family);
  if (existing) return existing;

  const size = 256;
  let bundle: PBRTextureBundle;

  switch (family) {
    case 'seiryu': {
      // Angular blue-grey limestone with sharp strata cracks & bright white calcite quartz veins
      bundle = buildPBRBundle(size, 3.2, (u, v) => {
        const warp = tileFbm2(u, v, 6, 4, 37);
        const strata = tileFbm2(u * 1.0 + warp * 0.18, v * 3.0, 8, 4, 71);
        const crack1 = Math.abs(tileFbm2(u + warp * 0.22, v - warp * 0.15, 10, 4, 139) - 0.5) * 2;
        const crack2 = Math.abs(tileFbm2(u * 1.5 - 0.2, v * 1.5 + warp * 0.2, 16, 3, 223) - 0.5) * 2;

        const veinPrimary = 1.0 - smoothstep(0.0, 0.055, crack1);
        const veinFine = (1.0 - smoothstep(0.0, 0.032, crack2)) * 0.72;
        const vein = clamp01(Math.max(veinPrimary, veinFine));

        const micro = tileNoise2(u, v, 64, 331);
        const baseLum = lerp(0.24, 0.44, strata) + (micro - 0.5) * 0.05;

        const r = lerp(baseLum * 0.90, 0.91, vein);
        const g = lerp(baseLum * 0.96, 0.92, vein);
        const b = lerp(baseLum * 1.06, 0.94, vein);

        const height = clamp01(strata * 0.72 + micro * 0.16 + vein * 0.14);
        const roughness = lerp(0.74, 0.38, vein) + (micro - 0.5) * 0.08;

        return { r, g, b, height, roughness };
      });
      break;
    }

    case 'ohko': {
      // Warm ochre-brown clay dragon stone with directional honeycomb erosion cavities
      bundle = buildPBRBundle(size, 3.9, (u, v) => {
        // Stretch cavities along directional diagonal strata
        const su = u;
        const sv = (v * 2.0 + u * 1.0) % 1.0;
        const poresBig = tileWorley2(su, sv, 14, 401, 0.88);
        const poresMed = tileWorley2((u + 0.31) % 1, sv, 28, 463, 0.92);
        const clayBand = tileFbm2(u, v, 8, 4, 521);
        const grit = tileNoise2(u, v, 72, 571);

        const hole1 = 1.0 - smoothstep(0.12, 0.34, poresBig.f1);
        const hole2 = (1.0 - smoothstep(0.10, 0.28, poresMed.f1)) * 0.65;
        const cavity = clamp01(Math.max(hole1, hole2));

        const height = clamp01((1.0 - cavity * 0.82) * (0.65 + 0.35 * clayBand) + (grit - 0.5) * 0.08);
        const ao = lerp(1.0, 0.30, cavity);

        const r = lerp(0.42, 0.64, clayBand) * ao;
        const g = lerp(0.29, 0.47, clayBand) * ao;
        const b = lerp(0.17, 0.29, clayBand) * ao;

        return {
          r,
          g,
          b,
          height,
          roughness: clamp01(0.80 + cavity * 0.16 + (grit - 0.5) * 0.06),
        };
      });
      break;
    }

    case 'lava_black':
    case 'lava_red': {
      const isRed = family === 'lava_red';
      bundle = buildPBRBundle(size, 4.2, (u, v) => {
        const p1 = tileWorley2(u, v, 22, isRed ? 613 : 641, 0.95);
        const p2 = tileWorley2(u, v, 54, isRed ? 677 : 701, 0.95);
        const p3 = tileWorley2(u, v, 108, 733, 0.95);
        const roughFbm = tileFbm2(u, v, 16, 4, 761);

        const pit1 = 1.0 - smoothstep(0.10, 0.30, p1.f1);
        const pit2 = 1.0 - smoothstep(0.10, 0.28, p2.f1);
        const pit3 = 1.0 - smoothstep(0.12, 0.30, p3.f1);
        const vesicles = clamp01(pit1 * 0.65 + pit2 * 0.45 + pit3 * 0.30);

        const height = clamp01(0.75 + (roughFbm - 0.5) * 0.35 - vesicles * 0.72);
        const ao = lerp(1.0, 0.28, vesicles);

        const r = (isRed ? lerp(0.32, 0.52, roughFbm) : lerp(0.13, 0.22, roughFbm)) * ao;
        const g = (isRed ? lerp(0.13, 0.22, roughFbm) : lerp(0.13, 0.21, roughFbm)) * ao;
        const b = (isRed ? lerp(0.11, 0.17, roughFbm) : lerp(0.14, 0.23, roughFbm)) * ao;

        return {
          r,
          g,
          b,
          height,
          roughness: clamp01(0.86 + vesicles * 0.12),
        };
      });
      break;
    }

    case 'slate': {
      // Layered sedimentary slate (千层石) with crisp horizontal wafer bands
      bundle = buildPBRBundle(size, 3.3, (u, v) => {
        const warp = (tileFbm2(u, v, 6, 3, 821) - 0.5) * 0.04;
        const layerCoord = (v + warp) * 22;
        const layerIdx = Math.floor(layerCoord);
        const layerFrac = layerCoord - layerIdx;
        const layerTone = hash2Periodic(layerIdx, 3, 22, 853);
        const micro = tileFbm2(u, v, 32, 3, 887);

        const groove = smoothstep(0.0, 0.14, layerFrac) * (1.0 - smoothstep(0.88, 1.0, layerFrac));
        const height = clamp01(groove * (0.55 + 0.4 * layerTone) + (micro - 0.5) * 0.12);

        const r = lerp(0.34, 0.56, layerTone) * (0.62 + 0.38 * groove);
        const g = lerp(0.31, 0.49, layerTone) * (0.62 + 0.38 * groove);
        const b = lerp(0.26, 0.40, layerTone) * (0.62 + 0.38 * groove);

        return {
          r,
          g,
          b,
          height,
          roughness: lerp(0.76, 0.58, groove) + (micro - 0.5) * 0.07,
        };
      });
      break;
    }

    case 'river_boulder': {
      // Smooth water-worn granite river stone
      bundle = buildPBRBundle(size, 1.5, (u, v) => {
        const base = tileFbm2(u, v, 6, 4, 907);
        const speckle = tileWorley2(u, v, 64, 937, 0.95);
        const fine = tileNoise2(u, v, 96, 977);

        let lum = lerp(0.36, 0.56, base) + (fine - 0.5) * 0.06;
        if (speckle.cellHash > 0.85 && speckle.f1 < 0.3) lum += 0.12;
        if (speckle.cellHash < 0.14 && speckle.f1 < 0.28) lum -= 0.12;

        return {
          r: lum * 1.02,
          g: lum * 0.99,
          b: lum * 0.93,
          height: clamp01(base * 0.7 + fine * 0.3),
          roughness: 0.44 + (base - 0.5) * 0.12,
        };
      });
      break;
    }

    case 'cloud_mist': {
      // Dark alpine stone swirled with misty white marble bands (云雾石)
      bundle = buildPBRBundle(size, 2.5, (u, v) => {
        const swirl = tileFbm2(u, v, 5, 4, 1031);
        const band = Math.sin((v * 2.0 + u * 1.0 + swirl * 1.35) * Math.PI * 2) * 0.5 + 0.5;
        const mist = smoothstep(0.52, 0.86, band * 0.72 + swirl * 0.38);
        const micro = tileFbm2(u, v, 32, 3, 1061);

        const r = lerp(0.18, 0.84, mist) + (micro - 0.5) * 0.04;
        const g = lerp(0.20, 0.86, mist) + (micro - 0.5) * 0.04;
        const b = lerp(0.23, 0.89, mist) + (micro - 0.5) * 0.04;

        return {
          r,
          g,
          b,
          height: clamp01(swirl * 0.55 + mist * 0.25 + micro * 0.2),
          roughness: lerp(0.68, 0.44, mist),
        };
      });
      break;
    }

    case 'petrified_wood': {
      // Mineralized wood fossil bands (amber, agate-cream, iron-oxide, charcoal)
      bundle = buildPBRBundle(size, 2.9, (u, v) => {
        const grainWarp = (tileFbm2(u, v, 6, 3, 1103) - 0.5) * 0.08;
        const fiber = tileFbm2((u + grainWarp) * 1.0, v, 24, 4, 1151);
        const ring = Math.sin((u + grainWarp) * Math.PI * 16) * 0.5 + 0.5;
        const crack = 1.0 - smoothstep(0.0, 0.04, Math.abs(tileNoise2(u, v, 12, 1187) - 0.5));

        const blend = clamp01(ring * 0.6 + fiber * 0.4);
        let r = lerp(0.26, 0.68, blend);
        let g = lerp(0.20, 0.54, blend);
        let b = lerp(0.16, 0.42, blend);

        // Agate silica streak
        if (blend > 0.74) {
          r = lerp(r, 0.82, (blend - 0.74) * 3.2);
          g = lerp(g, 0.77, (blend - 0.74) * 3.2);
          b = lerp(b, 0.68, (blend - 0.74) * 3.2);
        }

        const ao = 1.0 - crack * 0.55;
        return {
          r: r * ao,
          g: g * ao,
          b: b * ao,
          height: clamp01(fiber * 0.55 + ring * 0.35 - crack * 0.35),
          roughness: lerp(0.46, 0.72, crack),
        };
      });
      break;
    }

    case 'azalea_wood':
    case 'hornwood':
    case 'spiderwood': {
      // Longitudinal fibrous driftwood bark grain (u wraps around branch circumference, v along branch length)
      const isAzalea = family === 'azalea_wood';
      const isHorn = family === 'hornwood';
      bundle = buildPBRBundle(size, isHorn ? 3.6 : 2.9, (u, v) => {
        const knot = (tileFbm2(u, v, 4, 3, isHorn ? 1231 : 1277) - 0.5) * 0.09;
        const furrow = tileFbm2((u + knot + 1) % 1, v, isHorn ? 20 : 28, 4, 1301);
        const fineGrain = tileNoise2((u * 2) % 1, v, 64, 1361);
        const ridge = Math.sin(((u + knot) * (isHorn ? 18 : 26)) * Math.PI * 2) * 0.5 + 0.5;

        const height = clamp01(furrow * 0.58 + ridge * 0.26 + fineGrain * 0.16);
        const grooveAO = 0.52 + 0.52 * height;

        let baseR = 0.42;
        let baseG = 0.25;
        let baseB = 0.14;
        if (isAzalea) {
          baseR = lerp(0.32, 0.48, furrow);
          baseG = lerp(0.18, 0.29, furrow);
          baseB = lerp(0.10, 0.17, furrow);
        } else if (isHorn) {
          baseR = lerp(0.20, 0.36, furrow);
          baseG = lerp(0.13, 0.24, furrow);
          baseB = lerp(0.08, 0.16, furrow);
        } else {
          // spiderwood: warm golden-chestnut tendrils
          baseR = lerp(0.42, 0.60, furrow);
          baseG = lerp(0.26, 0.39, furrow);
          baseB = lerp(0.14, 0.22, furrow);
        }

        return {
          r: baseR * grooveAO,
          g: baseG * grooveAO,
          b: baseB * grooveAO,
          height,
          roughness: clamp01((isHorn ? 0.84 : 0.76) - height * 0.12 + (fineGrain - 0.5) * 0.06),
        };
      });
      break;
    }
  }

  hardscapeTextureCache.set(family, bundle);
  return bundle;
}

/**
 * Enhances a PBR MeshStandardMaterial with real-time submerged wet darkening,
 * reduced wet surface roughness (wet specular sheen), capillary waterline rim,
 * and subtle underwater caustics shimmer on upward-facing surfaces.
 */
export function applyWetSubmergedShader(
  material: THREE.MeshStandardMaterial,
  cacheKeySuffix: string
): THREE.MeshStandardMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterY = SHARED_WET_UNIFORMS.uWaterY;
    shader.uniforms.uWaterActive = SHARED_WET_UNIFORMS.uWaterActive;
    shader.uniforms.uTime = SHARED_WET_UNIFORMS.uTime;
    shader.uniforms.uCausticsIntensity = SHARED_WET_UNIFORMS.uCausticsIntensity;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHsWorldPos;
varying vec3 vHsWorldNormal;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 hsWp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  hsWp = instanceMatrix * hsWp;
#endif
hsWp = modelMatrix * hsWp;
vHsWorldPos = hsWp.xyz;
vHsWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWaterY;
uniform float uWaterActive;
uniform float uTime;
uniform float uCausticsIntensity;
varying vec3 vHsWorldPos;
varying vec3 vHsWorldNormal;

float hsCausticPattern(vec2 p, float t) {
  vec2 i = p;
  float c = 0.0;
  float inten = 0.055;
  for (int n = 0; n < 3; n++) {
    float fn = float(n + 1);
    float tt = t * (0.65 + 0.18 * fn);
    i = p + vec2(
      cos(tt - i.x * 1.7) + sin(tt + i.y * 1.9),
      sin(tt - i.y * 1.6) + cos(tt + i.x * 1.8)
    ) * 0.45;
    c += 1.0 / max(0.065, length(vec2(
      sin(i.x * 2.4 + tt) / inten,
      cos(i.y * 2.4 - tt * 0.9) / inten
    )));
  }
  c /= 3.0;
  return pow(clamp(c * 0.16, 0.0, 1.0), 2.2);
}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float hsWetCapillary = 1.0 - smoothstep(-0.02, 0.07, vHsWorldPos.y - uWaterY);
float hsWetness = hsWetCapillary * uWaterActive;
diffuseColor.rgb *= mix(1.0, 0.68, hsWetness);

float hsSubmerged = (1.0 - smoothstep(-0.03, 0.01, vHsWorldPos.y - uWaterY)) * uWaterActive;
float hsUpFacing = clamp(dot(normalize(vHsWorldNormal), vec3(0.0, 1.0, 0.0)), 0.0, 1.0);
if (hsSubmerged > 0.01 && uCausticsIntensity > 0.001 && hsUpFacing > 0.05) {
  float cVal = hsCausticPattern(vHsWorldPos.xz * 1.35 + vHsWorldPos.y * 0.22, uTime);
  float depthFade = clamp(1.0 - (uWaterY - vHsWorldPos.y) * 0.12, 0.35, 1.0);
  diffuseColor.rgb += vec3(0.88, 0.97, 1.0) * (cVal * hsUpFacing * hsSubmerged * depthFade * uCausticsIntensity * 0.45);
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float hsWetRoughMask = (1.0 - smoothstep(-0.02, 0.07, vHsWorldPos.y - uWaterY)) * uWaterActive;
roughnessFactor = mix(roughnessFactor, max(0.18, roughnessFactor * 0.50), hsWetRoughMask);`
      );
  };

  material.customProgramCacheKey = () => `hardscape-wet-pbr-${cacheKeySuffix}`;
  return material;
}
