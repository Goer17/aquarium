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
        // PlaneGeometry rotated to XZ before or local XY -> world XZ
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
          // Total internal reflection Snell's window effect from underwater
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
        // Matches WaterSurface boundary wallDamp (0.35) + capillary meniscus lift (+0.020)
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
        // Refractive bubble rim + upper-left crisp specular glint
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
}

/**
 * Smooth additive Fresnel-faded Volumetric Light / Tyndall God-Ray shader:
 * - Zero hard polygon edges: silhouette Fresnel fade + radial/axial falloff + camera proximity fade
 * - Clipped smoothly strictly inside the water volume [-W/2, W/2] x [0, waterSurfaceY] x [-D/2, D/2]
 * - Shimmering caustic ray shafts drifting inside the water column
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

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;

      void main() {
        if (uIntensity <= 0.001 || uWaterSurfaceY <= 0.08) discard;

        // Strict smooth containment inside the inner water cavity so tilted spotlight cones
        // NEVER protrude above the water surface or bleed outside inner glass walls!
        float inWaterTop = smoothstep(uWaterSurfaceY - 0.002, uWaterSurfaceY - 0.11, vWorldPos.y);
        float inWaterBottom = smoothstep(0.02, 0.24, vWorldPos.y);
        float inTankX = smoothstep(uHalfW - 0.006, uHalfW - 0.14, abs(vWorldPos.x));
        float inTankZ = smoothstep(uHalfD - 0.006, uHalfD - 0.14, abs(vWorldPos.z));
        float volumeMask = inWaterTop * inWaterBottom * inTankX * inTankZ;
        if (volumeMask <= 0.001) discard;

        // Grazing-angle Fresnel fade eliminates all cylinder/cone/curtain polygon edges
        vec3 V = cameraPosition - vWorldPos;
        float camDist = length(V);
        vec3 Vdir = V / max(0.0001, camDist);
        float ndotv = clamp(abs(dot(normalize(vWorldNormal), Vdir)), 0.0, 1.0);
        float edgeFade = pow(ndotv, 1.55);

        // Camera proximity soft fade so flying close never produces harsh clipping
        float camFade = smoothstep(0.18, 0.95, camDist);

        // Vertical / axial attenuation along cone (vUv.y = 1 at top apex, 0 at bottom base)
        float axialFade = pow(clamp(vUv.y, 0.0, 1.0), 0.65) * smoothstep(0.0, 0.12, vUv.y);

        // Shimmering water-surface caustic shaft modulation (Tyndall rays!)
        float phase1 = sin((vWorldPos.x * 1.15 + vWorldPos.z * 0.85) * uRayFreq + uTime * 1.15);
        float phase2 = cos((vWorldPos.x * 0.75 - vWorldPos.z * 1.25) * (uRayFreq * 1.35) - uTime * 0.85);
        float streaks = 0.65 + 0.35 * clamp(phase1 * 0.55 + phase2 * 0.45 + 0.3, 0.0, 1.0);

        float alpha = clamp(uIntensity * volumeMask * edgeFade * camFade * axialFade * streaks, 0.0, 0.85);
        // Note: THREE.AdditiveBlending already multiplies gl_FragColor.rgb by gl_FragColor.a (SRC_ALPHA, ONE)
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  return { material, uniforms };
}
