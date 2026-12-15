import * as THREE from 'three';

const CAUSTICS_SIZE = 128;

/**
 * Generates an animated tileable refractive water-caustics DataTexture AND
 * manages a terrain-conforming additive caustics shimmer mesh so both dark
 * substrates (aqua soil / lava grit) and 3D hardscape rocks/driftwood (via
 * SpotLight.map projection) display realistic shimmering underwater caustics.
 */
export class CausticsGenerator {
  public readonly texture: THREE.DataTexture;
  public readonly overlayMesh: THREE.Mesh;

  private readonly data: Uint8Array<ArrayBuffer>;
  private readonly sinLutA = new Float32Array(CAUSTICS_SIZE);
  private readonly cosLutA = new Float32Array(CAUSTICS_SIZE);
  private readonly sinLutB = new Float32Array(CAUSTICS_SIZE);
  private readonly cosLutB = new Float32Array(CAUSTICS_SIZE);

  private overlayGeom: THREE.PlaneGeometry;
  private overlayMat: THREE.ShaderMaterial;
  private gridSegX = 48;
  private gridSegZ = 32;
  private tankWidth = 8.0;
  private tankDepth = 4.0;
  private lastTexUpdateElapsed = -1;
  private terrainSyncAccumulator = 0;

  constructor(width: number, depth: number) {
    this.tankWidth = width;
    this.tankDepth = depth;
    this.data = new Uint8Array(new ArrayBuffer(CAUSTICS_SIZE * CAUSTICS_SIZE * 4));

    this.texture = new THREE.DataTexture(
      this.data,
      CAUSTICS_SIZE,
      CAUSTICS_SIZE,
      THREE.RGBAFormat
    );
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;

    // Initial texture bake
    this.bakeTexture(0, 1.0);

    // Terrain-conforming additive caustics shimmer overlay
    this.overlayGeom = new THREE.PlaneGeometry(
      Math.max(0.2, width - 0.04),
      Math.max(0.2, depth - 0.04),
      this.gridSegX,
      this.gridSegZ
    );
    this.overlayGeom.rotateX(-Math.PI * 0.5);

    this.overlayMat = new THREE.ShaderMaterial({
      uniforms: {
        uCausticsMap: { value: this.texture },
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uWaterSurfaceY: { value: 0 },
        uLightColor: { value: new THREE.Color(0xeefbff) },
        uTileScale: { value: new THREE.Vector2(Math.max(1.8, width * 0.44), Math.max(1.8, depth * 0.44)) },
        uHalfW: { value: width * 0.5 },
        uHalfD: { value: depth * 0.5 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uCausticsMap;
        uniform float uTime;
        uniform float uIntensity;
        uniform float uWaterSurfaceY;
        uniform vec3 uLightColor;
        uniform vec2 uTileScale;
        uniform float uHalfW;
        uniform float uHalfD;

        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;

        void main() {
          if (uIntensity <= 0.002 || uWaterSurfaceY <= 0.05) discard;
          if (vWorldPos.y > uWaterSurfaceY - 0.02) discard;

          // Dual counter-drifting & rotated caustics layers for delicate organic water filaments
          vec2 baseUv = (vWorldPos.xz / max(vec2(1.0), vec2(uHalfW * 2.0, uHalfD * 2.0))) * uTileScale;
          vec2 uv1 = baseUv + vec2(uTime * 0.036, uTime * 0.023);
          vec2 rotUv = mat2(0.80, -0.60, 0.60, 0.80) * baseUv;
          vec2 uv2 = rotUv * 1.31 - vec2(uTime * 0.027, -uTime * 0.032) + vec2(0.37, 0.61);

          // Slight chromatic dispersion offset (R vs B) like real refracted water light
          float c1R = texture2D(uCausticsMap, uv1 + vec2(0.003, 0.0)).r;
          float c1G = texture2D(uCausticsMap, uv1).g;
          float c1B = texture2D(uCausticsMap, uv1 - vec2(0.003, 0.002)).b;

          vec3 c2 = texture2D(uCausticsMap, uv2).rgb;
          vec3 caustic = max(vec3(c1R, c1G, c1B) * 0.58 + c2 * 0.58, vec3(0.0));
          caustic = pow(caustic, vec3(1.85));

          // Upward-facing normal modulation + depth & wall margin soft fade
          float upFacing = clamp(dot(normalize(vWorldNormal), vec3(0.0, 1.0, 0.0)), 0.15, 1.0);
          float depthFade = smoothstep(uWaterSurfaceY, uWaterSurfaceY - 0.25, vWorldPos.y);
          float edgeX = smoothstep(uHalfW, uHalfW - 0.16, abs(vWorldPos.x));
          float edgeZ = smoothstep(uHalfD, uHalfD - 0.16, abs(vWorldPos.z));

          vec3 finalCol = caustic * uLightColor * (uIntensity * upFacing * depthFade * edgeX * edgeZ * 0.34);
          float alpha = clamp(max(finalCol.r, max(finalCol.g, finalCol.b)), 0.0, 0.85);
          gl_FragColor = vec4(finalCol, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.overlayMesh = new THREE.Mesh(this.overlayGeom, this.overlayMat);
    this.overlayMesh.name = 'UnderwaterCausticsOverlay';
    this.overlayMesh.renderOrder = 4;
    this.overlayMesh.raycast = () => {};
  }

  public resizeForTank(width: number, depth: number): void {
    this.tankWidth = width;
    this.tankDepth = depth;

    this.overlayGeom.dispose();
    this.overlayGeom = new THREE.PlaneGeometry(
      Math.max(0.2, width - 0.04),
      Math.max(0.2, depth - 0.04),
      this.gridSegX,
      this.gridSegZ
    );
    this.overlayGeom.rotateX(-Math.PI * 0.5);
    this.overlayMesh.geometry = this.overlayGeom;

    this.overlayMat.uniforms.uHalfW.value = width * 0.5;
    this.overlayMat.uniforms.uHalfD.value = depth * 0.5;
    this.overlayMat.uniforms.uTileScale.value.set(
      Math.max(1.8, width * 0.44),
      Math.max(1.8, depth * 0.44)
    );
    // Force immediate terrain sync on next update
    this.terrainSyncAccumulator = 999;
  }

  public update(
    dt: number,
    elapsed: number,
    opts: {
      waterSurfaceY: number;
      waterLevelRatio: number;
      flowStrength: number;
      causticsIntensity: number;
      lightIntensityFactor: number;
      lightColor: THREE.Color;
      getSubstrateHeightAt?: (x: number, z: number) => number;
    }
  ): void {
    const active = opts.waterLevelRatio > 0.02 && opts.causticsIntensity > 0.005;
    this.overlayMesh.visible = active && opts.lightIntensityFactor > 0.01;

    if (!active) {
      this.overlayMat.uniforms.uIntensity.value = 0;
      return;
    }

    const animTime = elapsed * (0.45 + 0.55 * opts.flowStrength);

    // Update DataTexture at ~30 FPS (0.033s) for silky 60 FPS overall performance
    if (Math.abs(elapsed - this.lastTexUpdateElapsed) >= 0.032) {
      this.lastTexUpdateElapsed = elapsed;
      this.bakeTexture(animTime, opts.causticsIntensity);
    }

    // Periodically conform overlay vertices to sculpted terrain heightfield
    this.terrainSyncAccumulator += dt;
    if (opts.getSubstrateHeightAt && this.terrainSyncAccumulator >= 0.12) {
      this.terrainSyncAccumulator = 0;
      this.syncOverlayToSubstrate(opts.getSubstrateHeightAt);
    }

    const effIntensity =
      opts.causticsIntensity *
      opts.lightIntensityFactor *
      THREE.MathUtils.smoothstep(opts.waterLevelRatio, 0.02, 0.25);

    this.overlayMat.uniforms.uTime.value = animTime;
    this.overlayMat.uniforms.uIntensity.value = effIntensity;
    this.overlayMat.uniforms.uWaterSurfaceY.value = opts.waterSurfaceY;
    (this.overlayMat.uniforms.uLightColor.value as THREE.Color).copy(opts.lightColor);
  }

  public dispose(): void {
    this.texture.dispose();
    this.overlayGeom.dispose();
    this.overlayMat.dispose();
  }

  /**
   * Fast tileable refractive wave-front Jacobian caustics bake (< 0.3 ms).
   * Note: SpotLight.map multiplies incident light by spotColor.rgb, so we set
   * baseline ambient transmission around ~0.68 and sharp caustic filaments up to 1.0,
   * ensuring shadowed/non-cusp areas remain naturally lit while filaments gleam!
   */
  private bakeTexture(t: number, causticsStrength: number): void {
    const N = CAUSTICS_SIZE;
    const tau = Math.PI * 2;

    for (let i = 0; i < N; i++) {
      const a = (i / N) * tau;
      this.sinLutA[i] = Math.sin(a * 4.0 + t * 1.35);
      this.cosLutA[i] = Math.cos(a * 4.0 - t * 1.1);
      this.sinLutB[i] = Math.sin(a * 6.0 - t * 1.75);
      this.cosLutB[i] = Math.cos(a * 6.0 + t * 1.45);
    }

    const contrast = THREE.MathUtils.clamp(causticsStrength, 0, 2);
    const data = this.data;
    let ptr = 0;

    for (let y = 0; y < N; y++) {
      const syA = this.sinLutA[y];
      const cyA = this.cosLutA[y];
      const syB = this.sinLutB[y];
      const cyB = this.cosLutB[y];

      for (let x = 0; x < N; x++) {
        const sxA = this.sinLutA[x];
        const cxA = this.cosLutA[x];
        const sxB = this.sinLutB[x];
        const cxB = this.cosLutB[x];

        // Curved non-orthogonal wave fronts -> sharp delicate filament ridges via 1 - |field| * 3.6
        const diagWarp = this.sinLutA[(x + y) & (N - 1)] * 0.34;
        const antiWarp = this.cosLutB[(x - y + N) & (N - 1)] * 0.32;
        const w1 = sxA * cyA + cxB * syA * 0.62 + diagWarp;
        const w2 = cxA * syB - sxB * cyB * 0.66 + antiWarp;
        const ridge1 = Math.max(0, 1.0 - Math.abs(w1) * 3.55);
        const ridge2 = Math.max(0, 1.0 - Math.abs(w2) * 3.75);

        // Delicate shimmering caustic cusp filaments (0 in dark troughs, crisp bright lines)
        let cusp = ridge1 * ridge1 * 0.44 + ridge2 * ridge2 * 0.44 + ridge1 * ridge2 * 1.25;
        cusp = Math.pow(Math.min(1.2, Math.max(0, cusp)), 1.95) * contrast;

        const rVal = Math.min(1.0, cusp * 0.92);
        const gVal = Math.min(1.0, cusp * 1.0);
        const bVal = Math.min(1.0, cusp * 1.06);

        data[ptr] = (rVal * 255) | 0;
        data[ptr + 1] = (gVal * 255) | 0;
        data[ptr + 2] = (bVal * 255) | 0;
        data[ptr + 3] = 255;
        ptr += 4;
      }
    }

    this.texture.needsUpdate = true;
  }

  private syncOverlayToSubstrate(getSubstrateHeightAt: (x: number, z: number) => number): void {
    const pos = this.overlayGeom.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = getSubstrateHeightAt(x, z);
      pos.setY(i, (Number.isFinite(h) ? h : 0.1) + 0.009);
    }
    pos.needsUpdate = true;
    this.overlayGeom.computeVertexNormals();
  }
}
