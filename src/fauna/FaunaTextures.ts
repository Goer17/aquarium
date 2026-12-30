import * as THREE from 'three';
import { getFaunaSpeciesDef, type ExtendedFaunaSpeciesDef } from './FaunaCatalog';

export type FaunaPbrSurfaceClass =
  | 'fish_cycloid'
  | 'fish_fine'
  | 'fish_catfish'
  | 'shrimp_chitin'
  | 'crab_carapace'
  | 'snail_smooth'
  | 'snail_ribbed'
  | 'frog_skin';

const EXTRA_EMISSIVE_SPECIES = new Set<string>([
  'emperor_tetra',
  'vampire_crab',
  'chili_crab',
]);

export function hasSpeciesEmissiveMap(def: ExtendedFaunaSpeciesDef): boolean {
  return Boolean(def.textureRecipe.emissiveNeon) || EXTRA_EMISSIVE_SPECIES.has(def.id);
}

export interface SpeciesTextureBundle {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  emissiveMap?: THREE.Texture;
  pbrClass: FaunaPbrSurfaceClass;
}

const bundleCache = new Map<string, SpeciesTextureBundle>();
const urlTextureCache = new Map<string, THREE.Texture>();
let sharedTextureLoader: THREE.TextureLoader | null = null;

/**
 * Classifies each of the 69 aquatic creatures into its biological micro-surface PBR class
 * for shared tangent-space Normal Maps & Roughness Maps in `public/textures/fauna/pbr/`.
 */
export function getFaunaPbrSurfaceClass(def: ExtendedFaunaSpeciesDef): FaunaPbrSurfaceClass {
  if (def.category === 'shrimp') {
    return 'shrimp_chitin';
  }
  if (def.archetype === 'freshwater_crab' || def.archetype === 'dwarf_crayfish') {
    return 'crab_carapace';
  }
  if (def.archetype === 'aquatic_frog') {
    return 'frog_skin';
  }
  if (def.archetype === 'spiral_snail') {
    return def.modelParams.shellVariant === 'tower' ? 'snail_ribbed' : 'snail_smooth';
  }

  // Fish surface micro-architecture: dermal armor scutes vs fine nano-scales vs distinct cycloid scales
  const bp = def.modelParams.bodyProfile;
  if (
    def.archetype === 'benthic_catfish' &&
    (bp === 'corydoras' || bp === 'pleco' || bp === 'otocinclus')
  ) {
    return 'fish_catfish';
  }

  if (
    def.archetype === 'eel_loach' ||
    def.textureRecipe.hasScales === false ||
    (def.subcategory === '灯鱼群游' && def.id !== 'emperor_tetra') ||
    (def.subcategory === '斑马/虎皮' && !def.id.includes('tiger_barb')) ||
    def.id === 'golden_algae_eater'
  ) {
    return 'fish_fine';
  }

  return 'fish_cycloid';
}

function hexToRgbBytes(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [
    Math.round(THREE.MathUtils.clamp(c.r, 0, 1) * 255),
    Math.round(THREE.MathUtils.clamp(c.g, 0, 1) * 255),
    Math.round(THREE.MathUtils.clamp(c.b, 0, 1) * 255),
  ];
}

/**
 * Loads a pre-baked Nano Banana 3 `.webp` PBR texture via `THREE.TextureLoader.load(url)`.
 * Leaves `tex.image` undefined until the full-resolution `.webp` decodes so WebGL2
 * `gl.texStorage2D` never locks the texture to a 2×2 placeholder!
 * Falls back to a 1×1 `DataTexture` in headless Node verification tests.
 */
function loadCachedFaunaWebp(
  url: string,
  fallbackRGBA: [number, number, number, number],
  srgb: boolean,
  repeatS = false,
  anisotropy = 8
): THREE.Texture {
  const cacheKey = `${url}|${srgb ? 'srgb' : 'lin'}|${repeatS ? 'repS' : 'clamp'}`;
  const existing = urlTextureCache.get(cacheKey);
  if (existing) return existing;

  let tex: THREE.Texture;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (!sharedTextureLoader) {
      sharedTextureLoader = new THREE.TextureLoader();
    }
    tex = sharedTextureLoader.load(url);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = anisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.wrapS = repeatS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  } else {
    const data = new Uint8Array(fallbackRGBA);
    const dTex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    dTex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    dTex.wrapS = repeatS ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    dTex.wrapT = THREE.ClampToEdgeWrapping;
    dTex.anisotropy = anisotropy;
    dTex.needsUpdate = true;
    tex = dTex;
  }

  urlTextureCache.set(cacheKey, tex);
  return tex;
}

/**
 * Returns the Nano Banana 3 photorealistic PBR texture bundle (`map`, `normalMap`,
 * `roughnessMap`, optional structural-neon `emissiveMap`) for `speciesId`.
 */
export function getSpeciesTextures(speciesId: string): SpeciesTextureBundle {
  const def = getFaunaSpeciesDef(speciesId);
  const canonicalId = def ? def.id : speciesId;
  const cached = bundleCache.get(canonicalId);
  if (cached) return cached;

  if (!def) {
    const fallbackBundle: SpeciesTextureBundle = {
      map: loadCachedFaunaWebp('./textures/fauna/species/zebra_danio_albedo.webp', [200, 200, 200, 255], true),
      normalMap: loadCachedFaunaWebp('./textures/fauna/pbr/fish_fine_normal.webp', [128, 128, 255, 255], false),
      roughnessMap: loadCachedFaunaWebp('./textures/fauna/pbr/fish_fine_roughness.webp', [72, 72, 72, 255], false),
      pbrClass: 'fish_fine',
    };
    bundleCache.set(canonicalId, fallbackBundle);
    return fallbackBundle;
  }

  const pbrClass = getFaunaPbrSurfaceClass(def);
  const repeatS = pbrClass === 'snail_smooth' || pbrClass === 'snail_ribbed';
  const [r, g, b] = hexToRgbBytes(def.textureRecipe.midColor);
  const alphaByte = Math.round(THREE.MathUtils.clamp(def.textureRecipe.bodyOpacity ?? 1.0, 0.2, 1.0) * 255);

  const map = loadCachedFaunaWebp(
    `./textures/fauna/species/${def.id}_albedo.webp`,
    [r, g, b, alphaByte],
    true,
    repeatS,
    8
  );

  const normalMap = loadCachedFaunaWebp(
    `./textures/fauna/pbr/${pbrClass}_normal.webp`,
    [128, 128, 255, 255],
    false,
    repeatS,
    8
  );

  const roughnessMap = loadCachedFaunaWebp(
    `./textures/fauna/pbr/${pbrClass}_roughness.webp`,
    [68, 68, 68, 255],
    false,
    repeatS,
    8
  );

  let emissiveMap: THREE.Texture | undefined;
  if (hasSpeciesEmissiveMap(def)) {
    const [er, eg, eb] = hexToRgbBytes(def.previewColor ?? def.textureRecipe.midColor);
    emissiveMap = loadCachedFaunaWebp(
      `./textures/fauna/species/${def.id}_emissive.webp`,
      [er, eg, eb, 255],
      true,
      false,
      4
    );
  }

  const bundle: SpeciesTextureBundle = {
    map,
    normalMap,
    roughnessMap,
    emissiveMap,
    pbrClass,
  };

  bundleCache.set(canonicalId, bundle);
  return bundle;
}

export function disposeSpeciesTextures(): void {
  bundleCache.clear();
  for (const tex of urlTextureCache.values()) {
    tex.dispose();
  }
  urlTextureCache.clear();
}
