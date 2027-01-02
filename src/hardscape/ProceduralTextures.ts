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
const pendingTextureLoads = new Set<Promise<void>>();
let sharedTextureLoader: THREE.TextureLoader | null = null;

/**
 * Resolves once every hardscape/substrate .webp texture requested so far has finished decoding
 * (or failed gracefully), looping until no new loads were queued meanwhile.
 */
export async function whenHardscapeTexturesSettled(): Promise<void> {
  while (pendingTextureLoads.size > 0) {
    await Promise.all(Array.from(pendingTextureLoads));
  }
}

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
    let settle: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    pendingTextureLoads.add(pending);
    const done = () => {
      pendingTextureLoads.delete(pending);
      settle();
    };
    tex = sharedTextureLoader.load(url, done, undefined, done);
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

const HARDSCAPE_BASE_MAP: Record<
  HardscapeMaterialFamily,
  {
    fallbackRGB: [number, number, number];
    tintHex: number;
    normalScale: number;
    roughness: number;
    metalness: number;
    /** Object-space physical world-unit triplanar frequency for seamless rock & Sculta wood PBR */
    triplanarScale?: number;
    /** True on wood families so Y-facing top/bottom bark flows longitudinally along horizontal logs */
    triplanarWoodHorizontalY?: boolean;
  }
> = {
  seiryu: {
    fallbackRGB: [104, 109, 113],
    tintHex: 0xffffff,
    normalScale: 1.18,
    roughness: 0.86,
    metalness: 0.04,
    triplanarScale: 0.62,
  },
  cloud_mist: {
    fallbackRGB: [72, 79, 86],
    tintHex: 0xffffff,
    normalScale: 1.08,
    roughness: 0.82,
    metalness: 0.05,
    triplanarScale: 0.58,
  },
  ohko: {
    fallbackRGB: [124, 100, 66],
    tintHex: 0xffffff,
    normalScale: 1.30,
    roughness: 0.92,
    metalness: 0.02,
    triplanarScale: 0.66,
  },
  lava_black: {
    fallbackRGB: [47, 47, 46],
    tintHex: 0xffffff,
    normalScale: 1.32,
    roughness: 0.95,
    metalness: 0.03,
    triplanarScale: 0.74,
  },
  lava_red: {
    fallbackRGB: [99, 61, 52],
    tintHex: 0xffffff,
    normalScale: 1.30,
    roughness: 0.94,
    metalness: 0.03,
    triplanarScale: 0.72,
  },
  slate: {
    fallbackRGB: [82, 86, 89],
    tintHex: 0xffffff,
    normalScale: 1.22,
    roughness: 0.84,
    metalness: 0.04,
    triplanarScale: 0.68,
  },
  petrified_wood: {
    fallbackRGB: [153, 118, 82],
    tintHex: 0xffffff,
    normalScale: 1.14,
    roughness: 0.74,
    metalness: 0.04,
    triplanarScale: 0.64,
  },
  river_boulder: {
    fallbackRGB: [100, 98, 96],
    tintHex: 0xffffff,
    normalScale: 0.72,
    roughness: 0.64,
    metalness: 0.04,
    triplanarScale: 0.56,
  },
  azalea_wood: {
    fallbackRGB: [118, 62, 37],
    tintHex: 0xffffff,
    normalScale: 1.16,
    roughness: 0.86,
    metalness: 0.02,
    triplanarScale: 0.92,
    triplanarWoodHorizontalY: true,
  },
  hornwood: {
    fallbackRGB: [62, 48, 39],
    tintHex: 0xffffff,
    normalScale: 1.22,
    roughness: 0.90,
    metalness: 0.02,
    triplanarScale: 0.84,
    triplanarWoodHorizontalY: true,
  },
  spiderwood: {
    fallbackRGB: [199, 144, 89],
    tintHex: 0xffffff,
    normalScale: 1.10,
    roughness: 0.84,
    metalness: 0.02,
    triplanarScale: 1.08,
    triplanarWoodHorizontalY: true,
  },
};

export function getHardscapeFamilyStyle(family: HardscapeMaterialFamily): {
  tintHex: number;
  normalScale: number;
  roughness: number;
  metalness: number;
  triplanarScale?: number;
  triplanarWoodHorizontalY?: boolean;
} {
  return HARDSCAPE_BASE_MAP[family];
}

/**
 * Loads and caches crisp seamless 1024x1024 Nano Banana 3 .webp PBR maps
 * for all 11 bespoke rock & driftwood material families.
 */
export function getHardscapeTextureBundle(family: HardscapeMaterialFamily): PBRTextureBundle {
  const existing = hardscapeTextureCache.get(family);
  if (existing) return existing;

  const cfg = HARDSCAPE_BASE_MAP[family];
  const base = `./textures/hs_${family}`;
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
  /**
   * When > 0, enables seamless Object-Space Physical-Scale Triplanar PBR sampling
   * (albedo + analytical view-space UDN normal + roughness) for zero-stretch 3D rocks & Sculta driftwoods!
   */
  triplanarScale?: number;
  /** Rotates Y-plane projection 90deg so horizontal logs & arch boughs carry longitudinal V wood fibers along X */
  triplanarWoodHorizontalY?: boolean;
}

/**
 * Enhances a PBR MeshStandardMaterial with real-time submerged wet darkening,
 * calibrated wet surface roughness, capillary waterline rim, InstancedMesh world normals,
 * optional zero-stretch Triplanar PBR rock projection, and a fast 2-tap optical caustics lookup!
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
  const triScaleVal = options?.triplanarScale ?? 0;
  const useTriplanar = triScaleVal > 0.001;
  const triScale = triScaleVal.toFixed(4);
  const woodHorizY = Boolean(options?.triplanarWoodHorizontalY);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterY = SHARED_WET_UNIFORMS.uWaterY;
    shader.uniforms.uWaterActive = SHARED_WET_UNIFORMS.uWaterActive;
    shader.uniforms.uTime = SHARED_WET_UNIFORMS.uTime;
    shader.uniforms.uCausticsIntensity = SHARED_WET_UNIFORMS.uCausticsIntensity;
    shader.uniforms.uCausticsMap = SHARED_WET_UNIFORMS.uCausticsMap;

    const triVaryingsDecl = useTriplanar
      ? `
varying vec3 vHsTriPos;
varying vec3 vHsTriObjN;
varying vec3 vHsTriViewX;
varying vec3 vHsTriViewY;
varying vec3 vHsTriViewZ;`
      : '';

    const triVertexAssign = useTriplanar
      ? `
vec3 hsModelScale = vec3(
  length(modelMatrix[0].xyz),
  length(modelMatrix[1].xyz),
  length(modelMatrix[2].xyz)
);
vHsTriPos = (transformed * hsModelScale) * ${triScale};
vHsTriObjN = normalize(hsObjN);
vHsTriViewX = normalize(mat3(modelViewMatrix) * vec3(1.0, 0.0, 0.0));
vHsTriViewY = normalize(mat3(modelViewMatrix) * vec3(0.0, 1.0, 0.0));
vHsTriViewZ = normalize(mat3(modelViewMatrix) * vec3(0.0, 0.0, 1.0));`
      : '';

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vHsWorldPos;
varying vec3 vHsWorldNormal;${triVaryingsDecl}`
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
vHsWorldNormal = normalize(mat3(modelMatrix) * hsObjN);${triVertexAssign}`
      );

    const uvYExpr = woodHorizY
      ? 'vec2(hsSy * vHsTriPos.z, vHsTriPos.x) + vec2(0.19, 0.57)'
      : 'vec2(vHsTriPos.x, -hsSy * vHsTriPos.z) + vec2(0.19, 0.57)';
    const dNyExpr = woodHorizY
      ? '(hsSy * hsViewZ) * hsNy.x + hsViewX * hsNy.y'
      : 'hsViewX * hsNy.x + (-hsSy * hsViewZ) * hsNy.y';

    const mapChunkReplacement = useTriplanar
      ? `vec3 hsObjN = normalize(vHsTriObjN);
vec3 hsTriW = pow(abs(hsObjN), vec3(4.5));
hsTriW /= max(hsTriW.x + hsTriW.y + hsTriW.z, 1e-5);
float hsSx = hsObjN.x >= 0.0 ? 1.0 : -1.0;
float hsSy = hsObjN.y >= 0.0 ? 1.0 : -1.0;
float hsSz = hsObjN.z >= 0.0 ? 1.0 : -1.0;
vec2 hsTriUvX = vec2(-hsSx * vHsTriPos.z, vHsTriPos.y) + vec2(0.37, 0.13);
vec2 hsTriUvY = ${uvYExpr};
vec2 hsTriUvZ = vec2(hsSz * vHsTriPos.x, vHsTriPos.y);
#ifdef USE_MAP
  vec4 sampledDiffuseColor =
    hsTriW.x * texture2D(map, hsTriUvX) +
    hsTriW.y * texture2D(map, hsTriUvY) +
    hsTriW.z * texture2D(map, hsTriUvZ);
  diffuseColor *= sampledDiffuseColor;
#endif`
      : `#include <map_fragment>`;

    const roughChunkReplacement = useTriplanar
      ? `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  float hsTriRough =
    hsTriW.x * texture2D(roughnessMap, hsTriUvX).g +
    hsTriW.y * texture2D(roughnessMap, hsTriUvY).g +
    hsTriW.z * texture2D(roughnessMap, hsTriUvZ).g;
  roughnessFactor *= hsTriRough;
#endif`
      : `#include <roughnessmap_fragment>`;

    let frag = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uWaterY;
uniform float uWaterActive;
uniform float uTime;
uniform float uCausticsIntensity;
uniform sampler2D uCausticsMap;
varying vec3 vHsWorldPos;
varying vec3 vHsWorldNormal;${triVaryingsDecl}`
      )
      .replace(
        '#include <map_fragment>',
        `${mapChunkReplacement}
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
        `${roughChunkReplacement}
float hsWetRoughMask = (1.0 - smoothstep(-0.02, 0.07, vHsWorldPos.y - uWaterY)) * uWaterActive;
roughnessFactor = mix(roughnessFactor, max(${minWetRough}, roughnessFactor * ${wetRoughScale}), hsWetRoughMask);`
      );

    if (useTriplanar) {
      frag = frag.replace(
        '#include <normal_fragment_maps>',
        `#ifdef USE_NORMALMAP
  vec2 hsNx = (texture2D(normalMap, hsTriUvX).xy * 2.0 - 1.0) * normalScale;
  vec2 hsNy = (texture2D(normalMap, hsTriUvY).xy * 2.0 - 1.0) * normalScale;
  vec2 hsNz = (texture2D(normalMap, hsTriUvZ).xy * 2.0 - 1.0) * normalScale;
  vec3 hsViewX = normalize(vHsTriViewX);
  vec3 hsViewY = normalize(vHsTriViewY);
  vec3 hsViewZ = normalize(vHsTriViewZ);
  vec3 hsDnx = (-hsSx * hsViewZ) * hsNx.x + hsViewY * hsNx.y;
  vec3 hsDny = ${dNyExpr};
  vec3 hsDnz = (hsSz * hsViewX) * hsNz.x + hsViewY * hsNz.y;
  vec3 hsTriPerturb = hsTriW.x * hsDnx + hsTriW.y * hsDny + hsTriW.z * hsDnz;
  hsTriPerturb -= nonPerturbedNormal * dot(hsTriPerturb, nonPerturbedNormal);
  normal = normalize(nonPerturbedNormal + hsTriPerturb);
#else
  #include <normal_fragment_maps>
#endif`
      );
    }

    shader.fragmentShader = frag;
  };

  material.customProgramCacheKey = () =>
    `hardscape-wet-pbr-v5-${cacheKeySuffix}-${wetRoughScale}-${minWetRough}-${wetDarken}-tri-${triScale}-${woodHorizY ? 'wy' : 'st'}`;
  return material;
}
