import * as THREE from 'three';

export const MAX_SURFACE_RIPPLES = 8;

export interface WaterSurfaceUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uFlowStrength: THREE.IUniform<number>;
  uHalfW: THREE.IUniform<number>;
  uHalfD: THREE.IUniform<number>;
  uWaterLevel: THREE.IUniform<number>;
  uMainLightPos: THREE.IUniform<THREE.Vector3>;
  uMainLightColor: THREE.IUniform<THREE.Color>;
  uMainLightIntensity: THREE.IUniform<number>;
  uDeepColor: THREE.IUniform<THREE.Color>;
  uShallowColor: THREE.IUniform<THREE.Color>;
  uSkyColor: THREE.IUniform<THREE.Color>;
  uRipples: THREE.IUniform<THREE.Vector4[]>;
}

/**
 * Custom vertex + fragment shader for the animated aquarium water surface:
 * - Multi-octave Gerstner + capillary surface waves scaled by uFlowStrength
 * - Dynamic interactive ripple ring impulses (uRipples[8]: x, z, startTime, amp)
 * - Surface-tension meniscus upward curve & bright rim along all 4 inner glass walls
 * - Physical Schlick Fresnel sky/fixture reflection + crisp WRGB specular glints
 */
export function createWaterSurfaceMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: WaterSurfaceUniforms;
} {
  const initialRipples: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_SURFACE_RIPPLES; i++) {
    initialRipples.push(new THREE.Vector4(0, 0, -100, 0));
  }

  const uniforms: WaterSurfaceUniforms = {
    uTime: { value: 0 },
    uFlowStrength: { value: 1.0 },
    uHalfW: { value: 4.0 },
    uHalfD: { value: 2.0 },
    uWaterLevel: { value: 0.0 },
    uMainLightPos: { value: new THREE.Vector3(0, 5.5, 0) },
    uMainLightColor: { value: new THREE.Color(0xf4fbff) },
    uMainLightIntensity: { value: 1.35 },
    uDeepColor: { value: new THREE.Color(0x0c4a56) },
    uShallowColor: { value: new THREE.Color(0x36b5c0) },
    uSkyColor: { value: new THREE.Color(0xdcf4ff) },
    uRipples: { value: initialRipples },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlowStrength;
      uniform float uHalfW;
      uniform float uHalfD;
      uniform vec4 uRipples[${MAX_SURFACE_RIPPLES}];

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vMeniscus;
      varying float vWaveHeight;

      float evalWaveHeight(vec2 p, float t, float flow) {
        float amp = 0.016 * (0.25 + 0.75 * flow);
        float w = 0.0;
        // Multi-directional Gerstner-like gravity + capillary waves
        w += sin(p.x * 2.3 + t * 1.85 + p.y * 0.7) * 0.45;
        w += sin(p.y * 3.1 - t * 1.55 + p.x * 1.1) * 0.32;
        w += cos((p.x + p.y) * 4.6 - t * 2.45) * 0.16;
        w += sin((p.x * 6.8 - p.y * 5.9) + t * 3.2) * 0.07;
        float h = w * amp;

        // Interactive expanding circular ripple packets
        for (int i = 0; i < ${MAX_SURFACE_RIPPLES}; i++) {
          vec4 rip = uRipples[i];
          if (rip.w <= 0.0001) continue;
          float age = t - rip.z;
          if (age >= 0.0 && age < 4.5) {
            float dist = length(p - rip.xy);
            float front = age * 2.4;
            float env = exp(-age * 1.15) * exp(-abs(dist - front) * 2.6);
            h += sin((dist - front) * 16.0) * env * rip.w * 0.045;
          }
        }
        return h;
      }

      void main() {
        vec3 localPos = position;
        vec4 worldBase = modelMatrix * vec4(localPos, 1.0);
        vec2 p = worldBase.xz;

        float flow = max(0.0, uFlowStrength);
        float t = uTime * (0.55 + 0.55 * flow);

        float hCenter = evalWaveHeight(p, t, flow);
        float eps = 0.035;
        float hDx = evalWaveHeight(p + vec2(eps, 0.0), t, flow);
        float hDz = evalWaveHeight(p + vec2(0.0, eps), t, flow);

        // Capillary meniscus upward tension curve right against the 4 glass walls
        float distWallX = max(0.0, uHalfW - abs(p.x));
        float distWallZ = max(0.0, uHalfD - abs(p.y));
        float minWallDist = min(distWallX, distWallZ);
        float meniscus = exp(-minWallDist * 26.0);
        vMeniscus = meniscus;

        // Damp wave amplitude slightly right at glass boundary + lift meniscus
        float wallDamp = smoothstep(0.0, 0.14, minWallDist);
        float finalDy = hCenter * (0.35 + 0.65 * wallDamp) + meniscus * 0.022;
        vWaveHeight = finalDy;

        vec3 displacedWorld = vec3(worldBase.x, worldBase.y + finalDy, worldBase.z);
        vWorldPos = displacedWorld;

        vec3 dX = vec3(eps, (hDx - hCenter) * (0.35 + 0.65 * wallDamp), 0.0);
        vec3 dZ = vec3(0.0, (hDz - hCenter) * (0.35 + 0.65 * wallDamp), eps);
        vWorldNormal = normalize(cross(dZ, dX));

        gl_Position = projectionMatrix * viewMatrix * vec4(displacedWorld, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlowStrength;
      uniform float uWaterLevel;
      uniform vec3 uMainLightPos;
      uniform vec3 uMainLightColor;
      uniform float uMainLightIntensity;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyColor;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying float vMeniscus;
      varying float vWaveHeight;

      void main() {
        if (uWaterLevel <= 0.002) discard;

        vec3 V = normalize(cameraPosition - vWorldPos);
        bool underSurface = cameraPosition.y < vWorldPos.y;
        vec3 N = normalize(underSurface ? -vWorldNormal : vWorldNormal);

        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        // Schlick Fresnel (water IOR 1.333 -> F0 = 0.02)
        float fresnel = 0.02 + 0.98 * pow(1.0 - ndotv, 4.6);
        if (underSurface) {
          fresnel = clamp(fresnel * 1.45 + 0.08, 0.0, 0.92);
        }

        // Subtle high-frequency micro-ripple normal perturbation for crisp glints
        vec2 mp = vWorldPos.xz * 7.5;
        float mt = uTime * (0.8 + 0.5 * uFlowStrength);
        vec3 microN = normalize(N + vec3(
          sin(mp.x + mt * 1.7) * cos(mp.y - mt * 1.3) * 0.045,
          0.0,
          cos(mp.y * 1.2 + mt * 1.9) * sin(mp.x * 0.9 - mt) * 0.045
        ));

        // Overhead WRGB bar light reflection (elongated along X like an LED bar!)
        vec3 lightSamplePos = vec3(
          clamp(vWorldPos.x * 0.72, -6.0, 6.0),
          uMainLightPos.y,
          uMainLightPos.z
        );
        vec3 L = normalize(lightSamplePos - vWorldPos);
        vec3 H = normalize(L + V);
        float specBroad = pow(max(dot(microN, H), 0.0), 42.0);
        float specSharp = pow(max(dot(microN, H), 0.0), 220.0);
        vec3 lightSpec = uMainLightColor * uMainLightIntensity * (specBroad * 0.22 + specSharp * 0.85);

        // Water tint & sky reflection blend
        float crestFactor = clamp(vWaveHeight * 18.0 + 0.5, 0.0, 1.0);
        vec3 waterTint = mix(uDeepColor, uShallowColor, crestFactor * 0.65 + 0.2);
        vec3 reflColor = mix(uSkyColor * 0.65, uMainLightColor * 0.95, clamp(uMainLightIntensity * 0.45, 0.0, 1.0));

        vec3 color = mix(waterTint, reflColor, fresnel) + lightSpec;

        // Crisp silvery-aqua meniscus highlight line along all 4 inner glass walls
        vec3 meniscusColor = mix(vec3(0.75, 0.97, 1.0), uMainLightColor, 0.45);
        color = mix(color, meniscusColor, vMeniscus * 0.72);

        float fillFade = smoothstep(0.0, 0.06, uWaterLevel);
        float baseAlpha = mix(0.20, 0.68, fresnel) + clamp(length(lightSpec) * 0.28, 0.0, 0.28);
        float finalAlpha = clamp(max(baseAlpha, vMeniscus * 0.78), 0.0, 0.90) * fillFade;

        gl_FragColor = vec4(color, finalAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  return { material, uniforms };
}

export interface WaterVolumeUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uFlowStrength: THREE.IUniform<number>;
  uWaterSurfaceY: THREE.IUniform<number>;
  uMaxWaterY: THREE.IUniform<number>;
  uTopColor: THREE.IUniform<THREE.Color>;
  uBottomColor: THREE.IUniform<THREE.Color>;
  uLightScale: THREE.IUniform<number>;
}

/**
 * Enclosed water body side-wall optical tint & meniscus cross-section sheen
 * visible through the front, left, right, and transparent back glass walls.
 * Phase-locked with the perimeter wave height of `createWaterSurfaceMaterial`
 * so the glass waterline never shows gaps or flat lips during wave motion!
 */
export function createWaterVolumeMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: WaterVolumeUniforms;
} {
  const uniforms: WaterVolumeUniforms = {
    uTime: { value: 0 },
    uFlowStrength: { value: 1.0 },
    uWaterSurfaceY: { value: 0 },
    uMaxWaterY: { value: 3.52 },
    uTopColor: { value: new THREE.Color(0x2899a8) },
    uBottomColor: { value: new THREE.Color(0x093844) },
    uLightScale: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFlowStrength;
      uniform float uWaterSurfaceY;
      uniform float uMaxWaterY;
      uniform vec3 uTopColor;
      uniform vec3 uBottomColor;
      uniform float uLightScale;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      float evalWallWaveHeight(vec2 p, float rawTime, float flow) {
        float t = rawTime * (0.55 + 0.55 * flow);
        float amp = 0.016 * (0.25 + 0.75 * flow);
        float w = 0.0;
        w += sin(p.x * 2.3 + t * 1.85 + p.y * 0.7) * 0.45;
        w += sin(p.y * 3.1 - t * 1.55 + p.x * 1.1) * 0.32;
        w += cos((p.x + p.y) * 4.6 - t * 2.45) * 0.16;
        w += sin((p.x * 6.8 - p.y * 5.9) + t * 3.2) * 0.07;
        return w * amp * 0.35 + 0.020;
      }

      void main() {
        if (uWaterSurfaceY <= 0.01) discard;
        float localTopY = uWaterSurfaceY + evalWallWaveHeight(vWorldPos.xz, uTime, max(0.0, uFlowStrength));
        if (vWorldPos.y > localTopY) discard;

        float hNorm = clamp(vWorldPos.y / max(0.15, localTopY), 0.0, 1.0);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndotv = clamp(abs(dot(normalize(vWorldNormal), V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.6);

        vec3 baseCol = mix(uBottomColor, uTopColor, pow(hNorm, 0.75)) * (0.45 + 0.65 * uLightScale);

        // Subtle descending caustic light shimmer inside the water side wall
        float shimmer = sin(vWorldPos.x * 4.5 + uTime * 1.4) * cos(vWorldPos.z * 4.5 - uTime * 1.1);
        baseCol += vec3(0.06, 0.16, 0.18) * max(0.0, shimmer) * hNorm * uLightScale;

        // Crisp phase-locked meniscus bright band right along the undulating glass waterline
        float distToTop = max(0.0, localTopY - vWorldPos.y);
        float meniscusLine = exp(-distToTop * 72.0);
        baseCol = mix(baseCol, vec3(0.78, 0.97, 1.0), meniscusLine * 0.85);

        float alpha = mix(0.055, 0.14, fresnel) * (1.15 - 0.3 * hNorm);
        alpha = max(alpha, meniscusLine * 0.62);
        alpha *= smoothstep(0.0, 0.12, uWaterSurfaceY / max(0.5, uMaxWaterY));

        gl_FragColor = vec4(baseCol, clamp(alpha, 0.0, 0.75));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  return { material, uniforms };
}

/**
 * Procedural refractive micro-bubble / plant pearling particle shader.
 * Renders crisp transparent spheres with specular rim & highlight dot in 1 draw call.
 */
export function createBubbleParticleMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: {
    uWaterSurfaceY: THREE.IUniform<number>;
    uPixelRatio: THREE.IUniform<number>;
    uLightColor: THREE.IUniform<THREE.Color>;
  };
} {
  const uniforms = {
    uWaterSurfaceY: { value: 0 },
    uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    uLightColor: { value: new THREE.Color(0xeaffff) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aAlpha;
      uniform float uPixelRatio;
      varying float vWorldY;
      varying float vAlpha;

      void main() {
        vAlpha = aAlpha;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldY = wp.y;
        vec4 mvPosition = viewMatrix * wp;
        gl_PointSize = clamp(aSize * uPixelRatio * (190.0 / max(0.4, -mvPosition.z)), 1.5, 22.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uWaterSurfaceY;
      uniform vec3 uLightColor;
      varying float vWorldY;
      varying float vAlpha;

      void main() {
        if (uWaterSurfaceY <= 0.05 || vWorldY > uWaterSurfaceY - 0.01) discard;

        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(c, c);
        if (r2 > 1.0) discard;

        float r = sqrt(r2);
        float rim = pow(r, 3.2);
        float glint = exp(-dot(c - vec2(-0.34, -0.36), c - vec2(-0.34, -0.36)) * 18.0);
        float subGlint = exp(-dot(c - vec2(0.32, 0.35), c - vec2(0.32, 0.35)) * 28.0) * 0.35;

        float surfaceFade = smoothstep(uWaterSurfaceY, uWaterSurfaceY - 0.14, vWorldY);
        float alpha = clamp((rim * 0.55 + glint * 0.92 + subGlint + 0.06) * vAlpha * surfaceFade, 0.0, 0.92);
        vec3 col = mix(uLightColor * 0.85, vec3(1.0), glint + rim * 0.35);

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  return { material, uniforms };
}

export interface TyndallBeamUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
  uIntensity: THREE.IUniform<number>;
  uWaterSurfaceY: THREE.IUniform<number>;
  uHalfW: THREE.IUniform<number>;
  uHalfD: THREE.IUniform<number>;
  uRayFreq: THREE.IUniform<number>;
  uFlowStrength: THREE.IUniform<number>;
}

/**
 * Overhead WRGB Main Light Underwater Sunbeam Curtain Shader:
 * - Renders distinct, gently angled underwater Tyndall sun-shafts focused by
 *   surface wave ripples (strongest in upper-mid water column, zero hard edges).
 */
export function createTyndallBeamMaterial(
  color = new THREE.Color(0xdff8ff),
  rayFreq = 5.5
): {
  material: THREE.ShaderMaterial;
  uniforms: TyndallBeamUniforms;
} {
  const uniforms: TyndallBeamUniforms = {
    uTime: { value: 0 },
    uColor: { value: color.clone() },
    uIntensity: { value: 0.0 },
    uWaterSurfaceY: { value: 0.0 },
    uHalfW: { value: 4.0 },
    uHalfD: { value: 2.0 },
    uRayFreq: { value: rayFreq },
    uFlowStrength: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uWaterSurfaceY;
      uniform float uHalfW;
      uniform float uHalfD;
      uniform float uRayFreq;
      uniform float uFlowStrength;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        if (uIntensity <= 0.001 || uWaterSurfaceY <= 0.08) discard;

        float inWaterTop = smoothstep(uWaterSurfaceY - 0.002, uWaterSurfaceY - 0.09, vWorldPos.y);
        float inWaterBottom = smoothstep(0.05, 0.35, vWorldPos.y);
        float inTankX = smoothstep(uHalfW - 0.01, uHalfW - 0.22, abs(vWorldPos.x));
        float inTankZ = smoothstep(uHalfD - 0.01, uHalfD - 0.18, abs(vWorldPos.z));
        float volumeMask = inWaterTop * inWaterBottom * inTankX * inTankZ;
        if (volumeMask <= 0.001) discard;

        vec3 V = cameraPosition - vWorldPos;
        float camDist = length(V);
        vec3 Vdir = V / max(0.0001, camDist);
        float ndotv = clamp(abs(dot(normalize(vWorldNormal), Vdir)), 0.0, 1.0);
        float viewFade = smoothstep(0.06, 0.52, ndotv);
        float camFade = smoothstep(0.20, 0.95, camDist);

        // Soft horizontal curtain end taper (zero rectangular card edges!)
        float lateralFade = pow(sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265), 1.35);

        // Depth attenuation measured from water surface downward (brighter sunbeams in upper half)
        float depthBelow = max(0.0, uWaterSurfaceY - vWorldPos.y);
        float depthFade = exp(-depthBelow * 0.44) * (1.0 + 0.35 * exp(-depthBelow * 2.2));

        // Slanted sunbeam coordinates traced back to surface wave crests
        vec2 surfCoord = vWorldPos.xz - vec2(0.07, 0.12) * depthBelow;
        float wt = uTime * (0.55 + 0.55 * uFlowStrength);
        float s1 = sin(surfCoord.x * uRayFreq + wt * 1.25 + sin(surfCoord.y * 2.6 - wt * 0.8) * 0.9);
        float s2 = cos(surfCoord.x * (uRayFreq * 1.62) - wt * 0.95 + surfCoord.y * 1.9);
        float s3 = sin((surfCoord.x + surfCoord.y * 0.6) * (uRayFreq * 2.35) + wt * 1.75);
        float focus = clamp(0.5 + 0.30 * s1 + 0.24 * s2 + 0.16 * s3, 0.0, 1.0);
        // High-contrast distinct sunbeam shafts separated by transparent water gaps
        float sunShafts = 0.12 + 1.15 * pow(focus, 2.35);

        float alpha = clamp(
          uIntensity * volumeMask * viewFade * camFade * lateralFade * depthFade * sunShafts,
          0.0,
          0.75
        );
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  return { material, uniforms };
}

export interface SpotlightVolumetricUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
  uAirIntensity: THREE.IUniform<number>;
  uWaterIntensity: THREE.IUniform<number>;
  uWaterSurfaceY: THREE.IUniform<number>;
  uTankHeight: THREE.IUniform<number>;
  uHalfW: THREE.IUniform<number>;
  uHalfD: THREE.IUniform<number>;
  uLensPos: THREE.IUniform<THREE.Vector3>;
  uFlowStrength: THREE.IUniform<number>;
  uCoreWeight: THREE.IUniform<number>;
}

/**
 * Dual-Medium Volumetric Spotlight Cone Shader (used on nested Outer Penumbra Cone
 * + Inner Hot-Core Cone):
 * - Above water: subtle optical air-haze beam tapering out from the glowing TIR lens
 * - Inside water: vivid ray-traced Tyndall scattering cone with animated water-wave
 *   refraction striations diverging radially from uLensPos, bright surface entry bloom,
 *   Fresnel silhouette softness, and strict inner glass-wall containment!
 */
export function createSpotlightVolumetricConeMaterial(
  color = new THREE.Color(0xfff1d6),
  coreWeight = 1.0
): {
  material: THREE.ShaderMaterial;
  uniforms: SpotlightVolumetricUniforms;
} {
  const uniforms: SpotlightVolumetricUniforms = {
    uTime: { value: 0 },
    uColor: { value: color.clone() },
    uAirIntensity: { value: 0 },
    uWaterIntensity: { value: 0 },
    uWaterSurfaceY: { value: 0 },
    uTankHeight: { value: 4.0 },
    uHalfW: { value: 4.0 },
    uHalfD: { value: 2.0 },
    uLensPos: { value: new THREE.Vector3(0, 5, -1.2) },
    uFlowStrength: { value: 1.0 },
    uCoreWeight: { value: coreWeight },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uAirIntensity;
      uniform float uWaterIntensity;
      uniform float uWaterSurfaceY;
      uniform float uTankHeight;
      uniform float uHalfW;
      uniform float uHalfD;
      uniform vec3 uLensPos;
      uniform float uFlowStrength;
      uniform float uCoreWeight;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        if (uAirIntensity <= 0.001 && uWaterIntensity <= 0.001) discard;

        vec3 V = cameraPosition - vWorldPos;
        float camDist = length(V);
        vec3 Vdir = V / max(0.0001, camDist);

        // Smooth Fresnel silhouette fade eliminates any hard cone edge from every camera angle
        float ndotv = clamp(abs(dot(normalize(vWorldNormal), Vdir)), 0.0, 1.0);
        float edgeFade = pow(ndotv, 1.42);
        float camFade = smoothstep(0.14, 0.82, camDist);
        float farTipFade = smoothstep(0.0, 0.14, vUv.y);

        // 1. Above-water optical air haze cone exiting the spotlight TIR lens
        float distFromLens = 1.0 - clamp(vUv.y, 0.0, 1.0);
        float airAxial = exp(-distFromLens * 3.1) * farTipFade;
        // Below rim y = uTankHeight (when tank is dry or partially filled), keep inside glass cavity
        float belowRim = smoothstep(uTankHeight + 0.02, uTankHeight - 0.08, vWorldPos.y);
        float dryBoxMask = mix(
          1.0,
          smoothstep(uHalfW, uHalfW - 0.10, abs(vWorldPos.x)) *
            smoothstep(uHalfD, uHalfD - 0.10, abs(vWorldPos.z)) *
            smoothstep(0.02, 0.18, vWorldPos.y),
          belowRim
        );
        float airAlpha = uAirIntensity * uCoreWeight * edgeFade * camFade * airAxial * dryBoxMask;

        // 2. Underwater shimmering Tyndall god-ray cone
        bool hasWater = uWaterSurfaceY > 0.05 && uWaterIntensity > 0.001;
        float finalAlpha = airAlpha;
        vec3 finalColor = uColor;

        if (hasWater) {
          float waterEnter = smoothstep(uWaterSurfaceY + 0.018, uWaterSurfaceY - 0.045, vWorldPos.y);
          if (waterEnter > 0.001) {
            float inTankX = smoothstep(uHalfW - 0.004, uHalfW - 0.12, abs(vWorldPos.x));
            float inTankZ = smoothstep(uHalfD - 0.004, uHalfD - 0.10, abs(vWorldPos.z));
            float inBottom = smoothstep(0.015, 0.18, vWorldPos.y);
            float cavityMask = inTankX * inTankZ * inBottom;

            // Trace optical ray back from vWorldPos toward uLensPos to find exact water-surface hit!
            vec3 rayVec = vWorldPos - uLensPos;
            vec3 rayDir = normalize(rayVec);
            float tSurf = (uWaterSurfaceY - uLensPos.y) / min(-0.04, rayDir.y);
            vec2 surfXZ = uLensPos.xz + rayDir.xz * max(0.0, tSurf);

            float wt = uTime * (0.65 + 0.55 * uFlowStrength);
            float w1 = sin(surfXZ.x * 7.2 + wt * 1.65 + sin(surfXZ.y * 4.4 - wt * 1.15) * 0.85);
            float w2 = cos(surfXZ.y * 8.6 - wt * 1.40 + cos(surfXZ.x * 5.3 + wt * 1.25) * 0.85);
            float w3 = sin((surfXZ.x - surfXZ.y) * 12.8 + wt * 2.15);
            float focus = clamp(0.5 + 0.28 * w1 + 0.24 * w2 + 0.17 * w3, 0.0, 1.0);
            float godRays = 0.36 + 1.05 * pow(focus, 1.9);

            float depthInWater = max(0.0, uWaterSurfaceY - vWorldPos.y);
            float entryBloom = 1.0 + 0.62 * exp(-depthInWater * 2.5);
            float waterAtten = exp(-depthInWater * 0.19) * farTipFade;

            float waterAlpha =
              uWaterIntensity *
              uCoreWeight *
              cavityMask *
              edgeFade *
              camFade *
              waterAtten *
              entryBloom *
              godRays;

            finalAlpha = mix(airAlpha, waterAlpha, waterEnter);
            // Slight warm-white scatter core boost right where beam hits water surface
            finalColor = mix(uColor, mix(uColor, vec3(1.0), 0.28), waterEnter * exp(-depthInWater * 3.0) * 0.6);
          }
        }

        if (finalAlpha <= 0.001) discard;
        gl_FragColor = vec4(finalColor, clamp(finalAlpha, 0.0, 0.82));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  return { material, uniforms };
}

/**
 * Internal Crossed Axial God-Ray Striation Blades Shader (3 crossed tapered planes
 * at 0°, 60°, 120° slicing down the core of each spotlight cone):
 * - Creates distinct high-contrast shimmering sunbeam shafts inside the cone volume
 * - Smooth lateral & view-grazing fade guarantees zero flat-card edges from any angle!
 */
export function createSpotlightRayBladesMaterial(
  sharedUniforms: SpotlightVolumetricUniforms
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: sharedUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uAirIntensity;
      uniform float uWaterIntensity;
      uniform float uWaterSurfaceY;
      uniform float uHalfW;
      uniform float uHalfD;
      uniform vec3 uLensPos;
      uniform float uFlowStrength;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        if (uWaterIntensity <= 0.001 && uAirIntensity <= 0.001) discard;

        vec3 V = cameraPosition - vWorldPos;
        float camDist = length(V);
        vec3 Vdir = V / max(0.0001, camDist);

        // Fade out completely when viewed edge-on (other 60°/120° crossed blades stay face-on!)
        float ndotv = clamp(abs(dot(normalize(vWorldNormal), Vdir)), 0.0, 1.0);
        float viewFade = smoothstep(0.08, 0.48, ndotv);
        if (viewFade <= 0.002) discard;

        // Smooth Gaussian-like radial taper to 0.0 at both lateral edges of the blade
        float rNorm = abs(vUv.x * 2.0 - 1.0);
        float radialFade = pow(max(0.0, 1.0 - rNorm * rNorm), 1.75);
        float farTipFade = smoothstep(0.0, 0.16, vUv.y);
        float camFade = smoothstep(0.16, 0.85, camDist);

        // Subtle hot nozzle filament in air near lens
        float distFromLens = 1.0 - clamp(vUv.y, 0.0, 1.0);
        float airShaft = uAirIntensity * 0.55 * exp(-distFromLens * 4.2) * radialFade * viewFade * camFade;

        float finalAlpha = airShaft;
        vec3 finalCol = mix(uColor, vec3(1.0), 0.18);

        if (uWaterSurfaceY > 0.05 && uWaterIntensity > 0.001) {
          float waterEnter = smoothstep(uWaterSurfaceY + 0.012, uWaterSurfaceY - 0.04, vWorldPos.y);
          if (waterEnter > 0.001) {
            float inTankX = smoothstep(uHalfW - 0.005, uHalfW - 0.12, abs(vWorldPos.x));
            float inTankZ = smoothstep(uHalfD - 0.005, uHalfD - 0.10, abs(vWorldPos.z));
            float inBottom = smoothstep(0.015, 0.18, vWorldPos.y);
            float cavityMask = inTankX * inTankZ * inBottom;

            // Project ray to water surface + fine radial ray-striation coordinate across blade
            vec3 rayDir = normalize(vWorldPos - uLensPos);
            float tSurf = (uWaterSurfaceY - uLensPos.y) / min(-0.04, rayDir.y);
            vec2 surfXZ = uLensPos.xz + rayDir.xz * max(0.0, tSurf);

            float wt = uTime * (0.68 + 0.55 * uFlowStrength);
            float s1 = sin(surfXZ.x * 9.5 + wt * 1.75 + surfXZ.y * 3.8);
            float s2 = cos(surfXZ.y * 11.2 - wt * 1.55 - surfXZ.x * 4.6);
            float s3 = sin((vUv.x * 15.0) + wt * 1.3 + surfXZ.x * 5.0);
            float cusp = clamp(0.5 + 0.28 * s1 + 0.25 * s2 + 0.20 * s3, 0.0, 1.0);
            // Sharp distinct god-ray shafts separated by dark gaps
            float striations = 0.10 + 1.45 * pow(cusp, 2.65);

            float depthInWater = max(0.0, uWaterSurfaceY - vWorldPos.y);
            float entryBoost = 1.0 + 0.70 * exp(-depthInWater * 2.8);
            float depthAtten = exp(-depthInWater * 0.21) * farTipFade;

            float waterShaft =
              uWaterIntensity *
              0.82 *
              cavityMask *
              viewFade *
              camFade *
              radialFade *
              depthAtten *
              entryBoost *
              striations;

            finalAlpha = mix(airShaft, waterShaft, waterEnter);
          }
        }

        if (finalAlpha <= 0.001) discard;
        gl_FragColor = vec4(finalCol, clamp(finalAlpha, 0.0, 0.85));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

export interface SpotlightSurfacePatchUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uColor: THREE.IUniform<THREE.Color>;
  uIntensity: THREE.IUniform<number>;
  uHalfW: THREE.IUniform<number>;
  uHalfD: THREE.IUniform<number>;
  uFlowStrength: THREE.IUniform<number>;
}

/**
 * Sparkling caustic refraction hotspot patch right on the water surface where
 * an overhead spotlight beam pierces `y = waterSurfaceY`.
 */
export function createSpotlightSurfacePatchMaterial(
  color = new THREE.Color(0xfff1d6)
): {
  material: THREE.ShaderMaterial;
  uniforms: SpotlightSurfacePatchUniforms;
} {
  const uniforms: SpotlightSurfacePatchUniforms = {
    uTime: { value: 0 },
    uColor: { value: color.clone() },
    uIntensity: { value: 0 },
    uHalfW: { value: 4.0 },
    uHalfD: { value: 2.0 },
    uFlowStrength: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform float uHalfW;
      uniform float uHalfD;
      uniform float uFlowStrength;

      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        if (uIntensity <= 0.001) discard;

        float inX = smoothstep(uHalfW - 0.005, uHalfW - 0.08, abs(vWorldPos.x));
        float inZ = smoothstep(uHalfD - 0.005, uHalfD - 0.08, abs(vWorldPos.z));
        if (inX * inZ <= 0.001) discard;

        vec2 p = vUv * 2.0 - 1.0;
        float r2 = dot(p, p);
        if (r2 > 1.0) discard;

        float radial = pow(1.0 - r2, 1.85);
        float wt = uTime * (0.75 + 0.55 * uFlowStrength);
        float rip1 = sin(vWorldPos.x * 11.0 + wt * 2.1 + cos(vWorldPos.z * 9.0 - wt * 1.6));
        float rip2 = cos(vWorldPos.z * 13.5 - wt * 1.9 + sin(vWorldPos.x * 8.5 + wt * 1.4));
        float causticSparkle = 0.45 + 0.75 * pow(clamp(0.5 + 0.28 * rip1 + 0.27 * rip2, 0.0, 1.0), 1.6);

        float alpha = clamp(uIntensity * radial * causticSparkle * inX * inZ, 0.0, 0.72);
        vec3 col = mix(uColor, vec3(1.0), radial * 0.38);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  return { material, uniforms };
}
