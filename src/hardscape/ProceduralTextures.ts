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
  albedoMap: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  previewDataUrl: string;
}

export interface WetSubmergedUniformState {
  uWaterY: { value: number };
  uWaterActive: { value: number };
  uTime: { value: number };
  uCausticsIntensity: { value: number };
  uCausticsMap: { value: THREE.Texture | null };
}

const urlTextureCache = new Map<string, THREE.Texture>();
let sharedTextureLoader: THREE.TextureLoader | null = null;

function loadCachedWebpTexture(
  url: string,
  fallbackRGB: [number, number, number],
  isSRGB: boolean,
  anisotropy = 8
): THREE.Texture {
  const cached = urlTextureCache.get(url);
  if (cached) return cached;

  let tex: THREE.Texture;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    // IMPORTANT: Use standard THREE.TextureLoader.load(url) so tex.image stays undefined
    // until the full 768x768 / 512x512 .webp decodes — preventing WebGL2 gl.texStorage2D
    // from locking the texture at immutable 2x2 fallback dimensions on Frame 1!
    if (!sharedTextureLoader) {
      sharedTextureLoader = new THREE.TextureLoader();
    }
    tex = sharedTextureLoader.load(url);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = anisotropy;
    tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  } else {
    // Headless Node test environment fallback
    const data = new Uint8Array([fallbackRGB[0], fallbackRGB[1], fallbackRGB[2], 255]);
    const dTex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    dTex.wrapS = THREE.RepeatWrapping;
    dTex.wrapT = THREE.RepeatWrapping;
    dTex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    dTex.needsUpdate = true;
    tex = dTex;
  }

  urlTextureCache.set(url, tex);
  return tex;
}

let envCausticsTex: THREE.Texture | null = null;

export function getEnvCausticsTexture(): THREE.Texture {
  if (envCausticsTex) return envCausticsTex;
  envCausticsTex = loadCachedWebpTexture(
    './textures/env_caustics.webp',
    [0, 0, 0],
    false,
    4
  );
  return envCausticsTex;
}

export const SHARED_WET_UNIFORMS: WetSubmergedUniformState = {
  uWaterY: { value: -10.0 },
  uWaterActive: { value: 0.0 },
  uTime: { value: 0.0 },
  uCausticsIntensity: { value: 0.34 },
  uCausticsMap: { value: null },
};

export function updateWetSubmergedUniforms(
  waterSurfaceY: number,
  isFilledOrLevel: number,
  elapsed: number,
  causticsIntensity = 0.34
): void {
  if (!SHARED_WET_UNIFORMS.uCausticsMap.value) {
    SHARED_WET_UNIFORMS.uCausticsMap.value = getEnvCausticsTexture();
  }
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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Continuous 3D value noise for 3D rock & driftwood procedural vertex sculpting.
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

const SUBSTRATE_FALLBACK_RGB: Record<BuiltinSubstrateId, [number, number, number]> = {
  aqua_soil: [43, 36, 31],
  stream_sand: [184, 155, 114],
  pebbles: [125, 122, 114],
  cosmetic_sand: [226, 219, 204],
  lava_grit: [59, 32, 28],
};

const substrateTextureCache = new Map<BuiltinSubstrateId, PBRTextureBundle>();
const hardscapeTextureCache = new Map<HardscapeMaterialFamily, PBRTextureBundle>();

/**
 * Loads and caches crisp seamless Nano Banana 3 .webp PBR maps for all 5 substrates
 * with instant 2x2 fallback color (0ms startup JS overhead!).
 */
export function getSubstrateTextureBundle(id: BuiltinSubstrateId): PBRTextureBundle {
  const existing = substrateTextureCache.get(id);
  if (existing) return existing;

  const fb = SUBSTRATE_FALLBACK_RGB[id];
  const base = `./textures/sub_${id}`;
  const bundle: PBRTextureBundle = {
    albedoMap: loadCachedWebpTexture(`${base}_albedo.webp`, fb, true, 8),
    normalMap: loadCachedWebpTexture(`${base}_normal.webp`, [128, 128, 255], false, 8),
    roughnessMap: loadCachedWebpTexture(`${base}_roughness.webp`, [215, 215, 215], false, 8),
    previewDataUrl: `${base}_albedo.webp`,
  };

  substrateTextureCache.set(id, bundle);
  return bundle;
}

type WebpHardscapeBaseKey =
  | 'seiryu'
  | 'ohko'
  | 'lava'
  | 'slate'
  | 'driftwood'
  | 'spiderwood';

const HARDSCAPE_BASE_MAP: Record<
  HardscapeMaterialFamily,
  {
    texKey: WebpHardscapeBaseKey;
    fallbackRGB: [number, number, number];
    tintHex: number;
    normalScale: number;
    roughness: number;
    metalness: number;
  }
> = {
  seiryu: {
    texKey: 'seiryu',
    fallbackRGB: [84, 94, 104],
    tintHex: 0xffffff,
    normalScale: 1.35,
    roughness: 0.90,
    metalness: 0.05,
  },
  cloud_mist: {
    texKey: 'seiryu',
    fallbackRGB: [64, 72, 82],
    tintHex: 0xdce5f0,
    normalScale: 1.25,
    roughness: 0.85,
    metalness: 0.06,
  },
  ohko: {
    texKey: 'ohko',
    fallbackRGB: [145, 106, 66],
    tintHex: 0xffffff,
    normalScale: 1.45,
    roughness: 0.94,
    metalness: 0.02,
  },
  lava_black: {
    texKey: 'lava',
    fallbackRGB: [44, 44, 48],
    tintHex: 0xc2c6cc,
    normalScale: 1.42,
    roughness: 0.96,
    metalness: 0.03,
  },
  lava_red: {
    texKey: 'lava',
    fallbackRGB: [112, 48, 38],
    tintHex: 0xf0836c,
    normalScale: 1.42,
    roughness: 0.95,
    metalness: 0.03,
  },
  slate: {
    texKey: 'slate',
    fallbackRGB: [118, 106, 88],
    tintHex: 0xffffff,
    normalScale: 1.32,
    roughness: 0.86,
    metalness: 0.04,
  },
  petrified_wood: {
    texKey: 'slate',
    fallbackRGB: [128, 96, 70],
    tintHex: 0xe6bc94,
    normalScale: 1.25,
    roughness: 0.78,
    metalness: 0.04,
  },
  river_boulder: {
    texKey: 'slate',
    fallbackRGB: [120, 118, 110],
    tintHex: 0xd6d2c8,
    normalScale: 0.65,
    roughness: 0.62,
    metalness: 0.04,
  },
  azalea_wood: {
    texKey: 'driftwood',
    fallbackRGB: [110, 66, 38],
    tintHex: 0xebbda0,
    normalScale: 1.32,
    roughness: 0.88,
    metalness: 0.02,
  },
  hornwood: {
    texKey: 'driftwood',
    fallbackRGB: [72, 48, 31],
    tintHex: 0xb5947d,
    normalScale: 1.38,
    roughness: 0.92,
    metalness: 0.02,
  },
  spiderwood: {
    texKey: 'spiderwood',
    fallbackRGB: [142, 94, 54],
    tintHex: 0xffffff,
    normalScale: 1.28,
    roughness: 0.86,
    metalness: 0.02,
  },
};

export function getHardscapeFamilyStyle(family: HardscapeMaterialFamily): {
  tintHex: number;
  normalScale: number;
  roughness: number;
  metalness: number;
} {
  return HARDSCAPE_BASE_MAP[family];
}

/**
 * Loads and caches crisp seamless Nano Banana 3 .webp PBR maps for all 11 rock & driftwood families.
 */
export function getHardscapeTextureBundle(family: HardscapeMaterialFamily): PBRTextureBundle {
  const existing = hardscapeTextureCache.get(family);
  if (existing) return existing;

  const cfg = HARDSCAPE_BASE_MAP[family];
  const base = `./textures/hs_${cfg.texKey}`;
  const bundle: PBRTextureBundle = {
    albedoMap: loadCachedWebpTexture(`${base}_albedo.webp`, cfg.fallbackRGB, true, 8),
    normalMap: loadCachedWebpTexture(`${base}_normal.webp`, [128, 128, 255], false, 8),
    roughnessMap: loadCachedWebpTexture(`${base}_roughness.webp`, [210, 210, 210], false, 8),
    previewDataUrl: `${base}_albedo.webp`,
  };

  hardscapeTextureCache.set(family, bundle);
  return bundle;
}

export interface WetShaderOptions {
  /** Multiplier applied to roughness when submerged (default 0.52 for wet rock; ~0.88 for matte porous soil) */
  wetRoughnessScale?: number;
  /** Floor on wet roughness (default 0.18 for wet stone; ~0.72 for matte aqua soil) */
  minWetRoughness?: number;
  /** Submerged albedo darkening factor (default 0.72) */
  wetDarken?: number;
}

/**
 * Enhances a PBR MeshStandardMaterial with real-time submerged wet darkening,
 * calibrated wet surface roughness, capillary waterline rim, InstancedMesh world normals,
 * and a fast 2-tap optical caustics lookup into ./textures/env_caustics.webp (zero trig loops!).
 */
export function applyWetSubmergedShader(
  material: THREE.MeshStandardMaterial,
  cacheKeySuffix: string,
  options?: WetShaderOptions
): THREE.MeshStandardMaterial {
  if (!SHARED_WET_UNIFORMS.uCausticsMap.value) {
    SHARED_WET_UNIFORMS.uCausticsMap.value = getEnvCausticsTexture();
  }

  const wetRoughScale = (options?.wetRoughnessScale ?? 0.52).toFixed(3);
  const minWetRough = (options?.minWetRoughness ?? 0.18).toFixed(3);
  const wetDarken = (options?.wetDarken ?? 0.72).toFixed(3);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterY = SHARED_WET_UNIFORMS.uWaterY;
    shader.uniforms.uWaterActive = SHARED_WET_UNIFORMS.uWaterActive;
    shader.uniforms.uTime = SHARED_WET_UNIFORMS.uTime;
    shader.uniforms.uCausticsIntensity = SHARED_WET_UNIFORMS.uCausticsIntensity;
    shader.uniforms.uCausticsMap = SHARED_WET_UNIFORMS.uCausticsMap;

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
vec3 hsObjN = objectNormal;
#ifdef USE_INSTANCING
  hsWp = instanceMatrix * hsWp;
  hsObjN = mat3(instanceMatrix) * hsObjN;
#endif
hsWp = modelMatrix * hsWp;
vHsWorldPos = hsWp.xyz;
vHsWorldNormal = normalize(mat3(modelMatrix) * hsObjN);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWaterY;
uniform float uWaterActive;
uniform float uTime;
uniform float uCausticsIntensity;
uniform sampler2D uCausticsMap;
varying vec3 vHsWorldPos;
varying vec3 vHsWorldNormal;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float hsWetCapillary = 1.0 - smoothstep(-0.02, 0.07, vHsWorldPos.y - uWaterY);
float hsWetness = hsWetCapillary * uWaterActive;
diffuseColor.rgb *= mix(1.0, ${wetDarken}, hsWetness);

float hsSubmerged = (1.0 - smoothstep(-0.03, 0.01, vHsWorldPos.y - uWaterY)) * uWaterActive;
float hsUpFacing = clamp(dot(normalize(vHsWorldNormal), vec3(0.0, 1.0, 0.0)), 0.0, 1.0);
if (hsSubmerged > 0.01 && uCausticsIntensity > 0.001 && hsUpFacing > 0.05) {
  vec2 hsBaseUv = vHsWorldPos.xz * 0.34 + vHsWorldPos.y * 0.08;
  vec2 hsUv1 = hsBaseUv + vec2(uTime * 0.026, uTime * 0.018);
  vec2 hsRotUv = vec2(hsBaseUv.x * 0.7986 - hsBaseUv.y * 0.6018, hsBaseUv.x * 0.6018 + hsBaseUv.y * 0.7986);
  vec2 hsUv2 = hsRotUv * 1.18 - vec2(uTime * 0.022, -uTime * 0.019);
  float hsC1 = texture2D(uCausticsMap, hsUv1).g;
  float hsC2 = texture2D(uCausticsMap, hsUv2).g;
  float hsCVal = (hsC1 * 0.52 + hsC2 * 0.48) + hsC1 * hsC2 * 0.85;
  float hsDepthFade = clamp(1.0 - (uWaterY - vHsWorldPos.y) * 0.12, 0.38, 1.0);
  diffuseColor.rgb += vec3(0.86, 0.97, 1.0) * (hsCVal * hsUpFacing * hsSubmerged * hsDepthFade * uCausticsIntensity * 0.68);
}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float hsWetRoughMask = (1.0 - smoothstep(-0.02, 0.07, vHsWorldPos.y - uWaterY)) * uWaterActive;
roughnessFactor = mix(roughnessFactor, max(${minWetRough}, roughnessFactor * ${wetRoughScale}), hsWetRoughMask);`
      );
  };

  material.customProgramCacheKey = () =>
    `hardscape-wet-pbr-v3-${cacheKeySuffix}-${wetRoughScale}-${minWetRough}-${wetDarken}`;
  return material;
}
