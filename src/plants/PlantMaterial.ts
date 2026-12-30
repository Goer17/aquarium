import * as THREE from 'three';
import type { TankSpec, WaterState } from '../types/aquarium';
import type { PlantBotanicalSpec } from './PlantCatalog';

export interface PlantGlobalUniforms {
  uTime: { value: number };
  /** 0..1 global water fill level ratio (0 in dry scape mode, -> 1 as tank fills) */
  uSubmerged: { value: number };
  /** Current water surface Y coordinate in world units */
  uWaterSurfaceY: { value: number };
  /** 1.0 when water is present/filling, 0.0 when completely drained */
  uWaterActive: { value: number };
  /** Current underwater flow wave intensity (0..2, default 1.0) */
  uFlowStrength: { value: number };
  /** Underwater caustics intensity (0..2, default 1.0) */
  uCausticsIntensity: { value: number };
  /** World-space direction toward overhead main WRGB light */
  uMainLightDir: { value: THREE.Vector3 };
  /** Inner glass half-width inset in world units */
  uTankHalfW: { value: number };
  /** Inner glass half-depth inset in world units */
  uTankHalfD: { value: number };
  /** Inner tank top rim Y limit in world units */
  uTankMaxY: { value: number };
}

export function createPlantGlobalUniforms(): PlantGlobalUniforms {
  return {
    uTime: { value: 0 },
    uSubmerged: { value: 0 },
    uWaterSurfaceY: { value: 0 },
    uWaterActive: { value: 0 },
    uFlowStrength: { value: 1.0 },
    uCausticsIntensity: { value: 1.0 },
    uMainLightDir: { value: new THREE.Vector3(0.14, 0.96, 0.24).normalize() },
    uTankHalfW: { value: 3.95 },
    uTankHalfD: { value: 1.95 },
    uTankMaxY: { value: 3.92 },
  };
}

export function syncPlantGlobalUniforms(
  uniforms: PlantGlobalUniforms,
  elapsed: number,
  waterState: WaterState,
  tankSpec?: TankSpec
): void {
  uniforms.uTime.value = elapsed;
  const ratio = Math.max(0, Math.min(1, waterState.levelRatio ?? waterState.fillProgress ?? 0));
  uniforms.uSubmerged.value = ratio;
  uniforms.uWaterSurfaceY.value = waterState.waterSurfaceY;
  uniforms.uWaterActive.value = ratio > 0.003 || waterState.waterSurfaceY > 0.01 ? 1.0 : 0.0;
  uniforms.uFlowStrength.value = waterState.flowStrength ?? 1.0;
  uniforms.uCausticsIntensity.value = waterState.causticsIntensity ?? 1.0;
  if (tankSpec) {
    uniforms.uTankHalfW.value = Math.max(0.2, tankSpec.width * 0.5 - 0.045);
    uniforms.uTankHalfD.value = Math.max(0.2, tankSpec.depth * 0.5 - 0.045);
    const waterCap =
      ratio > 0.15 && waterState.waterSurfaceY > 0.2
        ? Math.min(tankSpec.height - 0.05, waterState.waterSurfaceY - 0.015)
        : tankSpec.height - 0.05;
    uniforms.uTankMaxY.value = Math.max(0.25, waterCap);
  }
}

const VERTEX_DEFORMATION_PARS = /* glsl */ `
attribute vec4 aBotany;
attribute vec4 aInstanceState;
uniform float uTime;
uniform float uSubmerged;
uniform float uWaterSurfaceY;
uniform float uWaterActive;
uniform float uFlowStrength;
uniform float uTankHalfW;
uniform float uTankHalfD;
uniform float uTankMaxY;

vec3 plantWorldToLocal(vec3 w, vec3 c0, vec3 c1, vec3 c2) {
  return vec3(
    dot(w, c0) / max(dot(c0, c0), 1e-6),
    dot(w, c1) / max(dot(c1, c1), 1e-6),
    dot(w, c2) / max(dot(c2, c2), 1e-6)
  );
}
`;

const VERTEX_DEFORMATION_BODY = /* glsl */ `
mat4 plantInstMat = mat4(1.0);
#ifdef USE_INSTANCING
  plantInstMat = instanceMatrix;
#endif
mat4 plantWorldMat = modelMatrix * plantInstMat;
vec3 c0 = plantWorldMat[0].xyz;
vec3 c1 = plantWorldMat[1].xyz;
vec3 c2 = plantWorldMat[2].xyz;

float hNorm = aBotany.x;
float thinness = aBotany.y;
float flex = aBotany.w;
float phase = aInstanceState.x;
float surfaceBend = aInstanceState.z;

vec3 rawWorldPos = (plantWorldMat * vec4(transformed, 1.0)).xyz;
vec3 baseWorldPos = plantWorldMat[3].xyz;

// Per-vertex dry vs submerged buoyancy factor (注水后水下浮力舒展)
float waterDepth = uWaterSurfaceY - rawWorldPos.y;
float localSub = uWaterActive
  * clamp((waterDepth + 0.14) / 0.28, 0.0, 1.0)
  * clamp(uSubmerged * 1.35, 0.0, 1.0);

// 1. Local dry gravity contraction vs submerged buoyant fan-out
float fanOut = mix(1.0 - 0.13 * flex * hNorm, 1.0 + 0.09 * flex * hNorm, localSub);
transformed.xz *= fanOut;
transformed.y *= mix(1.0 - 0.10 * flex * hNorm, 1.0 + 0.03 * flex * hNorm, localSub);

// 2. World-space gravity droop (dry mode) -> buoyant lift + surface draping + current sway
vec3 wDisp = vec3(0.0);
float hCurve = hNorm * hNorm;

float dryFactor = (1.0 - localSub) * flex * hCurve;
vec2 outDir = rawWorldPos.xz - baseWorldPos.xz;
float outLen = length(outDir);
// Smooth C-infinity radial lean (vanishes smoothly over clump center so leaves crossing (0,0) never tear!)
vec2 leanDir = outDir / max(outLen, 0.20);
float clumpScaleEst = max(length(c1), 0.2);

wDisp.y -= dryFactor * 0.21 * min(clumpScaleEst, 1.6);
wDisp.xz += leanDir * dryFactor * 0.13 * min(clumpScaleEst, 1.4);

// Buoyant lift once submerged
wDisp.y += localSub * flex * hNorm * 0.042;

// 2b. Progressive outward lateral bouquet splay during growth (splayVec is C-infinity smooth across clump center!)
float growthArch = surfaceBend;
if (growthArch > 0.001 && hNorm > 0.05) {
  float bendT = clamp((hNorm - 0.14) / 0.86, 0.0, 1.0);
  float archCurve = bendT * bendT;
  vec2 clumpBias = vec2(cos(phase * 1.73), sin(phase * 1.73));
  vec2 splayVec = leanDir * 0.78 + clumpBias * 0.32 + vec2(0.22, 0.08) * localSub;
  float splayScale = growthArch * flex * archCurve * min(clumpScaleEst, 1.45);
  wDisp.xz += splayVec * splayScale * 0.42;
  wDisp.y -= splayScale * 0.16;
}

// 2c. C1-smooth staggered water-surface deflection: converts excess height into outward horizontal drape (ZERO flat ceiling squish!)
if (uWaterActive > 0.5 && uSubmerged > 0.25) {
  float instHash = fract(sin(phase * 12.9898 + 4.1414) * 43758.5453);
  float personalCapY = uWaterSurfaceY - (0.045 + instHash * 0.22);
  float softStart = personalCapY - 0.32;
  float curY = rawWorldPos.y + wDisp.y;
  if (curY > softStart) {
    float over = curY - softStart;
    float softY = softStart + 0.30 * (1.0 - exp(-over / 0.30));
    float deflected = max(0.0, curY - softY) * clamp(hNorm * 1.2, 0.0, 1.0);
    wDisp.y -= deflected;
    vec2 surfFlow = normalize(leanDir * 0.45 + vec2(0.82, 0.30 + 0.26 * sin(phase)));
    wDisp.xz += surfFlow * deflected * (0.95 + 0.35 * flex);
  }
}

// 3. Multi-frequency underwater current sway (hNorm=0 roots stay strictly pinned!)
float swayGate = localSub * uFlowStrength * flex;
if (swayGate > 0.001 && hNorm > 0.001) {
  float bendWeight = pow(hNorm, 1.65);
  float w1 = sin(uTime * 1.25 + baseWorldPos.x * 0.85 + baseWorldPos.z * 0.60 + phase);
  float w2 = cos(uTime * 1.92 - baseWorldPos.z * 1.15 + baseWorldPos.x * 0.45 + phase * 1.37);
  float flutter = sin(uTime * 4.1 + rawWorldPos.x * 4.5 + rawWorldPos.y * 5.0 + phase * 2.3) * thinness;

  float swayScale = 0.056 * clamp(0.45 + 0.55 * clumpScaleEst, 0.35, 1.65);
  wDisp.x += swayGate * (w1 * swayScale * bendWeight + flutter * 0.009 * hNorm);
  wDisp.z += swayGate * (w2 * swayScale * 0.68 * bendWeight + flutter * 0.007 * hNorm);
  wDisp.y -= swayGate * abs(w1) * swayScale * 0.15 * bendWeight;
}

transformed += plantWorldToLocal(wDisp, c0, c1, c2);

// 4. Inner glass wall & waterline containment across all 5 tank presets (15..160cm; y floor 0.002 allows buried soil roots!)
vec3 preClampWorld = (plantWorldMat * vec4(transformed, 1.0)).xyz;
vec3 clampedWorld = vec3(
  clamp(preClampWorld.x, -uTankHalfW, uTankHalfW),
  clamp(preClampWorld.y, 0.002, uTankMaxY),
  clamp(preClampWorld.z, -uTankHalfD, uTankHalfD)
);
vec3 wallPush = clampedWorld - preClampWorld;
if (dot(wallPush, wallPush) > 1e-8) {
  transformed += plantWorldToLocal(wallPush, c0, c1, c2);
}
`;

const PLANT_PROGRAM_CACHE_KEY = 'aquarium-plant-pbr-sss-sway-v6';
const PLANT_DEPTH_CACHE_KEY = 'aquarium-plant-depth-sway-v4';

interface SharedPlantTextures {
  leafDetailMap: THREE.Texture;
  leafNormalMap: THREE.Texture;
  causticsMap: THREE.Texture;
}

let sharedPlantTextures: SharedPlantTextures | null = null;

function loadPlantTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  anisotropy: number
): THREE.Texture {
  if (typeof document === 'undefined') {
    const fallback = new THREE.Texture();
    fallback.colorSpace = colorSpace;
    fallback.wrapS = THREE.RepeatWrapping;
    fallback.wrapT = THREE.RepeatWrapping;
    return fallback;
  }

  const loader = new THREE.TextureLoader();
  const tex = loader.load(url);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Loads & caches shared Nano Banana 3 photographic leaf venation detail map,
 * Sobel midrib/pinnate normal map, and optical caustics map ONCE across all 55 plant species.
 */
export function getSharedPlantTextures(): SharedPlantTextures {
  if (!sharedPlantTextures) {
    sharedPlantTextures = {
      leafDetailMap: loadPlantTexture('./textures/plant_leaf_detail.webp', THREE.SRGBColorSpace, 8),
      leafNormalMap: loadPlantTexture('./textures/plant_leaf_normal.webp', THREE.NoColorSpace, 8),
      causticsMap: loadPlantTexture('./textures/env_caustics.webp', THREE.NoColorSpace, 4),
    };
  }
  return sharedPlantTextures;
}

/**
 * Creates a species-tuned PBR MeshStandardMaterial with Nano Banana photographic leaf venation,
 * midrib/pinnate normal relief, GPU underwater sway, dry-to-submerged buoyancy transition,
 * warm SSS leaf translucency, high-light reddening, and Bucephalandra pearlescent stomatal sparkle.
 *
 * Uses a shared customProgramCacheKey so Three.js compiles the GLSL shader only ONCE across all 55 species!
 */
export function createSpeciesPlantMaterial(
  spec: PlantBotanicalSpec,
  globals: PlantGlobalUniforms
): THREE.MeshStandardMaterial {
  const isPearlescent = spec.pearlSparkle > 0.25;
  const textures = getSharedPlantTextures();

  const mat = new THREE.MeshStandardMaterial({
    map: textures.leafDetailMap,
    normalMap: textures.leafNormalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: spec.roughness,
    metalness: isPearlescent ? 0.16 : 0.03,
    envMapIntensity: isPearlescent ? 0.95 : 0.68,
  });

  const uFlushColor = { value: new THREE.Color(spec.highLightColor) };
  const uSssColor = { value: new THREE.Color(spec.sssColor) };
  const uSssStrength = { value: spec.sssStrength };
  const uPearlSparkle = { value: spec.pearlSparkle };
  const uCausticsMap = { value: textures.causticsMap };

  mat.customProgramCacheKey = () => PLANT_PROGRAM_CACHE_KEY;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = globals.uTime;
    shader.uniforms.uSubmerged = globals.uSubmerged;
    shader.uniforms.uWaterSurfaceY = globals.uWaterSurfaceY;
    shader.uniforms.uWaterActive = globals.uWaterActive;
    shader.uniforms.uFlowStrength = globals.uFlowStrength;
    shader.uniforms.uCausticsIntensity = globals.uCausticsIntensity;
    shader.uniforms.uMainLightDir = globals.uMainLightDir;
    shader.uniforms.uTankHalfW = globals.uTankHalfW;
    shader.uniforms.uTankHalfD = globals.uTankHalfD;
    shader.uniforms.uTankMaxY = globals.uTankMaxY;

    shader.uniforms.uFlushColor = uFlushColor;
    shader.uniforms.uSssColor = uSssColor;
    shader.uniforms.uSssStrength = uSssStrength;
    shader.uniforms.uPearlSparkle = uPearlSparkle;
    shader.uniforms.uCausticsMap = uCausticsMap;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${VERTEX_DEFORMATION_PARS}
varying vec4 vBotany;
varying vec4 vInstanceState;
varying vec3 vPlantWorldPos;
varying vec2 vPlantUv;
`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vBotany = aBotany;
vInstanceState = aInstanceState;
vPlantUv = uv;
${VERTEX_DEFORMATION_BODY}
vPlantWorldPos = (plantWorldMat * vec4(transformed, 1.0)).xyz;
`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTime;
uniform float uSubmerged;
uniform float uWaterSurfaceY;
uniform float uWaterActive;
uniform float uCausticsIntensity;
uniform vec3 uMainLightDir;
uniform vec3 uFlushColor;
uniform vec3 uSssColor;
uniform float uSssStrength;
uniform float uPearlSparkle;
uniform sampler2D uCausticsMap;
varying vec4 vBotany;
varying vec4 vInstanceState;
varying vec3 vPlantWorldPos;
varying vec2 vPlantUv;
`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
// High-light anthocyanin apical color shift (长高发色) while preserving photographic leaf venation!
float camDist = length(vViewPosition);
#ifdef USE_MAP
  // Prevent mipmap vein-groove darkening on ultra-fine feathery pinnae at overview distances
  float fineDistLift = smoothstep(5.5, 16.0, camDist) * smoothstep(0.82, 0.96, vBotany.y) * 0.22;
  diffuseColor.rgb *= (1.0 + fineDistLift);
#endif
float flushAmt = clamp(vInstanceState.y * (0.20 + 0.88 * vBotany.z), 0.0, 1.0);
vec3 flushTarget = uFlushColor;
#ifdef USE_MAP
  flushTarget *= sampledDiffuseColor.rgb;
#endif
diffuseColor.rgb = mix(diffuseColor.rgb, flushTarget, flushAmt * 0.84);

// Bucephalandra microscopic stomatal silver-pearl sparkle
if (uPearlSparkle > 0.01) {
  vec3 viewDirApprox = normalize(vViewPosition);
  vec2 pearlGrid = vPlantUv * vec2(34.0, 86.0);
  vec2 cellId = floor(pearlGrid);
  vec2 cellUv = fract(pearlGrid) - 0.5;
  float rnd = fract(sin(dot(cellId, vec2(127.1, 311.7))) * 43758.5453);
  float dotDist = length(cellUv - (vec2(rnd, fract(rnd * 17.3)) - 0.5) * 0.45);
  float glint = smoothstep(0.19, 0.04, dotDist) * step(0.42, rnd);
  float shimmer = 0.55 + 0.45 * sin(rnd * 31.4 + viewDirApprox.x * 9.0 + viewDirApprox.y * 7.0);
  diffuseColor.rgb += vec3(0.42, 0.52, 0.75) * glint * shimmer * uPearlSparkle * 0.55;
}
`
      )
      .replace(
        'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;',
        `vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;

// 1. Subsurface Scattering (SSS) warm back-lit leaf translucency with cellular vein relief
vec3 viewLightDir = normalize((viewMatrix * vec4(normalize(uMainLightDir), 0.0)).xyz);
vec3 V = normalize(vViewPosition);
float thinMask = vBotany.y;
vec3 sssHalf = normalize(viewLightDir + normal * 0.45);
float backLit = pow(clamp(dot(V, -sssHalf), 0.0, 1.0), 2.4);
float wrapTrans = clamp((dot(-normal, viewLightDir) + 0.45) / 1.45, 0.0, 1.0);
float rimGlow = pow(1.0 - clamp(abs(dot(normal, V)), 0.0, 1.0), 2.6);

vec3 sssTint = mix(
  uSssColor,
  uFlushColor * 1.25 + vec3(0.15, 0.04, 0.02),
  clamp(vInstanceState.y * vBotany.z, 0.0, 0.85)
);
float veinTransMask = 1.0;
#ifdef USE_MAP
  veinTransMask = 0.74 + 0.34 * sampledDiffuseColor.g;
#endif
float sssFactor = thinMask * veinTransMask * uSssStrength * (backLit * 0.68 + wrapTrans * 0.34 + rimGlow * 0.22);
outgoingLight += diffuseColor.rgb * sssTint * sssFactor * 0.85 + sssTint * sssFactor * 0.15;

// 2. Bucephalandra dark purple-blue metallic pearlescent Fresnel sheen
if (uPearlSparkle > 0.01) {
  float fresnel = pow(1.0 - clamp(abs(dot(normal, V)), 0.0, 1.0), 2.2);
  vec3 iridColor = mix(
    vec3(0.26, 0.15, 0.65),
    vec3(0.12, 0.50, 0.70),
    clamp(normal.y * 0.5 + 0.5, 0.0, 1.0)
  );
  outgoingLight += iridColor * fresnel * uPearlSparkle * 0.42;
}

// 3. Fast 1-tap Nano Banana optical caustics dappling on submerged foliage (zero fragment trig/pow!)
if (uWaterActive > 0.5 && vPlantWorldPos.y < uWaterSurfaceY && uCausticsIntensity > 0.01) {
  float subMask = clamp((uWaterSurfaceY - vPlantWorldPos.y) * 4.0, 0.0, 1.0) * uSubmerged;
  vec2 causticsUv = vPlantWorldPos.xz * 0.24 + vec2(uTime * 0.032, -uTime * 0.024);
  float caustic = texture2D(uCausticsMap, causticsUv).g;
  outgoingLight += outgoingLight * caustic * subMask * uCausticsIntensity * 0.28;
}

// 4. Selection / hover highlight glow
if (vInstanceState.w > 0.01) {
  float selRim = 0.35 + 0.65 * pow(1.0 - clamp(abs(dot(normal, V)), 0.0, 1.0), 1.8);
  outgoingLight += vec3(0.18, 0.88, 0.64) * vInstanceState.w * selRim * 0.55;
}
`
      );
  };

  return mat;
}

/**
 * Shared shadow-map depth material with matching vertex sway & buoyancy deformation
 * so shadows cast by tall stems and epiphytes move organically with the underwater current.
 */
export function createSharedPlantDepthMaterial(
  globals: PlantGlobalUniforms
): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    side: THREE.DoubleSide,
  });

  depthMat.customProgramCacheKey = () => PLANT_DEPTH_CACHE_KEY;

  depthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = globals.uTime;
    shader.uniforms.uSubmerged = globals.uSubmerged;
    shader.uniforms.uWaterSurfaceY = globals.uWaterSurfaceY;
    shader.uniforms.uWaterActive = globals.uWaterActive;
    shader.uniforms.uFlowStrength = globals.uFlowStrength;
    shader.uniforms.uTankHalfW = globals.uTankHalfW;
    shader.uniforms.uTankHalfD = globals.uTankHalfD;
    shader.uniforms.uTankMaxY = globals.uTankMaxY;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
${VERTEX_DEFORMATION_PARS}
`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
${VERTEX_DEFORMATION_BODY}
`
      );
  };

  return depthMat;
}
