import * as THREE from 'three';
import type { HardscapeObstacle } from '../types/aquarium';

const CAUSTICS_TEXTURE_URL = './textures/env_caustics.webp';

/**
 * Pure-GPU underwater caustics system powered by the seamless Nano Banana 3
 * optical caustics map (`./textures/env_caustics.webp`).
 * - Exposes `texture` for shared underwater rock/wood/plant shaders (`0.00 ms` CPU baking!)
 * - Renders a high-resolution terrain-conforming additive caustics shimmer mesh (`+0.0025`
 *   micro-clearance, `polygonOffset: false`) with per-vertex `aHardscapeMask` penumbra
 *   occlusion so caustics NEVER float inside hollow logs/caves or clip sharp lines into rocks!
 * - Syncs vertex heights & hardscape masks ONLY when terrain or hardscape layout changes.
 */
export class CausticsGenerator {
  public readonly texture: THREE.Texture;
  public readonly overlayMesh: THREE.Mesh;

  private overlayGeom: THREE.PlaneGeometry;
  private overlayMat: THREE.ShaderMaterial;
  private maskAttr: THREE.BufferAttribute;
  private readonly gridSegX = 64;
  private readonly gridSegZ = 44;
  private tankWidth = 8.0;
  private tankDepth = 4.0;

  // Dirty-hash terrain + hardscape obstacle tracking (`0.000 ms` idle VBO updates)
  private terrainProbeAccum = 0;
  private lastCombinedHash = Number.NaN;
  private forceTerrainSync = true;
  private trailingSyncPending = false;

  constructor(width: number, depth: number) {
    this.tankWidth = width;
    this.tankDepth = depth;

    const loader = new THREE.TextureLoader();
    this.texture = loader.load(CAUSTICS_TEXTURE_URL, (tex) => {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 4;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.needsUpdate = true;
    });
    this.texture.wrapS = THREE.RepeatWrapping;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 4;
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.overlayGeom = this.createOverlayGeometry(width, depth);
    this.maskAttr = this.overlayGeom.getAttribute('aHardscapeMask') as THREE.BufferAttribute;

    this.overlayMat = new THREE.ShaderMaterial({
      uniforms: {
        uCausticsMap: { value: this.texture },
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uWaterSurfaceY: { value: 0 },
        uLightColor: { value: new THREE.Color(0xeefbff) },
        uTileScale: {
          value: new THREE.Vector2(
            Math.max(1.25, width * 0.32),
            Math.max(1.25, depth * 0.32)
          ),
        },
        uHalfW: { value: width * 0.5 },
        uHalfD: { value: depth * 0.5 },
      },
      vertexShader: /* glsl */ `
        attribute float aHardscapeMask;
        varying vec3 vWorldPos;
        varying vec3 vWorldNormal;
        varying float vHardscapeMask;
        void main() {
          vHardscapeMask = aHardscapeMask;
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
        varying float vHardscapeMask;

        void main() {
          if (uIntensity <= 0.002 || uWaterSurfaceY <= 0.05 || vHardscapeMask <= 0.004) discard;
          if (vWorldPos.y > uWaterSurfaceY - 0.02) discard;

          // Dual counter-drifting & rotated Nano Banana optical caustics layers
          vec2 baseUv = (vWorldPos.xz / max(vec2(1.0), vec2(uHalfW * 2.0, uHalfD * 2.0))) * uTileScale;
          vec2 uv1 = baseUv + vec2(uTime * 0.032, uTime * 0.021);
          vec2 rotUv = mat2(0.80, -0.60, 0.60, 0.80) * baseUv;
          vec2 uv2 = rotUv * 1.23 - vec2(uTime * 0.024, -uTime * 0.029) + vec2(0.37, 0.61);

          float c1R = texture2D(uCausticsMap, uv1 + vec2(0.0025, 0.0)).r;
          float c1G = texture2D(uCausticsMap, uv1).g;
          float c1B = texture2D(uCausticsMap, uv1 - vec2(0.0025, 0.0018)).b;
          vec3 c1 = vec3(c1R, c1G, c1B);
          vec3 c2 = texture2D(uCausticsMap, uv2).rgb;

          vec3 cPos = max((c1 * 0.54 + c2 * 0.50) + (c1 * c2) * 0.75, vec3(0.0));
          vec3 caustic = cPos * (0.72 + 0.36 * cPos);

          float upFacing = clamp(dot(normalize(vWorldNormal), vec3(0.0, 1.0, 0.0)), 0.18, 1.0);
          float depthFade = smoothstep(uWaterSurfaceY, uWaterSurfaceY - 0.24, vWorldPos.y);
          float edgeX = smoothstep(uHalfW, uHalfW - 0.15, abs(vWorldPos.x));
          float edgeZ = smoothstep(uHalfD, uHalfD - 0.15, abs(vWorldPos.z));

          float mask = vHardscapeMask * upFacing * depthFade * edgeX * edgeZ;
          vec3 finalCol = caustic * uLightColor * (uIntensity * mask * 0.22);
          float alpha = clamp(max(finalCol.r, max(finalCol.g, finalCol.b)), 0.0, 0.85);
          if (alpha <= 0.001) discard;
          gl_FragColor = vec4(finalCol, alpha);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: false,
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
    this.overlayGeom = this.createOverlayGeometry(width, depth);
    this.maskAttr = this.overlayGeom.getAttribute('aHardscapeMask') as THREE.BufferAttribute;
    this.overlayMesh.geometry = this.overlayGeom;

    this.overlayMat.uniforms.uHalfW.value = width * 0.5;
    this.overlayMat.uniforms.uHalfD.value = depth * 0.5;
    this.overlayMat.uniforms.uTileScale.value.set(
      Math.max(1.25, width * 0.32),
      Math.max(1.25, depth * 0.32)
    );
    this.invalidateSubstrateSync();
  }

  public invalidateSubstrateSync(): void {
    this.forceTerrainSync = true;
    this.lastCombinedHash = Number.NaN;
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
      getHardscapeObstacles?: () => HardscapeObstacle[];
    }
  ): void {
    const active = opts.waterLevelRatio > 0.02 && opts.causticsIntensity > 0.005;
    this.overlayMesh.visible = active && opts.lightIntensityFactor > 0.01;

    if (!active) {
      this.overlayMat.uniforms.uIntensity.value = 0;
      return;
    }

    if (opts.getSubstrateHeightAt) {
      const obstacles = opts.getHardscapeObstacles ? opts.getHardscapeObstacles() : [];
      if (this.forceTerrainSync) {
        this.forceTerrainSync = false;
        this.lastCombinedHash = this.computeCombinedHash(opts.getSubstrateHeightAt, obstacles);
        this.syncOverlayToSubstrate(opts.getSubstrateHeightAt, obstacles);
      } else {
        this.terrainProbeAccum += dt;
        if (this.terrainProbeAccum >= 0.22) {
          this.terrainProbeAccum = 0;
          const nextHash = this.computeCombinedHash(opts.getSubstrateHeightAt, obstacles);
          if (Math.abs(nextHash - this.lastCombinedHash) > 1e-4) {
            this.lastCombinedHash = nextHash;
            this.trailingSyncPending = true;
            this.syncOverlayToSubstrate(opts.getSubstrateHeightAt, obstacles);
          } else if (this.trailingSyncPending) {
            this.trailingSyncPending = false;
            this.syncOverlayToSubstrate(opts.getSubstrateHeightAt, obstacles);
          }
        }
      }
    }

    const animTime = elapsed * (0.45 + 0.55 * opts.flowStrength);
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

  private createOverlayGeometry(width: number, depth: number): THREE.PlaneGeometry {
    const geom = new THREE.PlaneGeometry(
      Math.max(0.2, width - 0.04),
      Math.max(0.2, depth - 0.04),
      this.gridSegX,
      this.gridSegZ
    );
    geom.rotateX(-Math.PI * 0.5);
    const count = geom.attributes.position.count;
    const masks = new Float32Array(count);
    masks.fill(1.0);
    geom.setAttribute('aHardscapeMask', new THREE.BufferAttribute(masks, 1));
    return geom;
  }

  /**
   * Ultra-fast combined checksum over 25 terrain samples + active hardscape obstacle poses
   * so moving/placing rocks/logs or sculpting soil triggers a clean contour & shadow-mask sync.
   */
  private computeCombinedHash(
    getSubstrateHeightAt: (x: number, z: number) => number,
    obstacles: HardscapeObstacle[]
  ): number {
    const hw = this.tankWidth * 0.45;
    const hd = this.tankDepth * 0.45;
    let hash = obstacles.length * 17.31;
    let weight = 1.0;
    for (let iz = -2; iz <= 2; iz++) {
      const z = iz * 0.5 * hd;
      for (let ix = -2; ix <= 2; ix++) {
        const x = ix * 0.5 * hw;
        const h = getSubstrateHeightAt(x, z);
        hash += (Number.isFinite(h) ? h : 0) * weight;
        weight += 0.137;
      }
    }
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      hash +=
        (o.position.x * 3.1 + o.position.y * 5.7 + o.position.z * 7.3 + o.radius * 11.9) *
        (i + 1);
    }
    return hash;
  }

  /**
   * Conforms caustics vertices tightly (`+0.0025` clearance) to the terrain surface AND
   * fades `aHardscapeMask` smoothly to 0 inside/under hardscape footprints (rocks, hollow logs,
   * driftwood bases) so floating triangles NEVER poke into hollow caves or clip sharp edges!
   */
  private syncOverlayToSubstrate(
    getSubstrateHeightAt: (x: number, z: number) => number,
    obstacles: HardscapeObstacle[]
  ): void {
    const pos = this.overlayGeom.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    const feather = 0.18;

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = getSubstrateHeightAt(x, z);
      const safeH = Number.isFinite(h) ? h : 0.1;
      pos.setY(i, safeH + 0.0025);

      let mask = 1.0;
      for (let k = 0; k < obstacles.length; k++) {
        const obs = obstacles[k];
        const bb = obs.boundingBox;
        if (bb) {
          // Only mask where hardscape sits near or straddles the substrate bed
          if (bb.min.y > safeH + 0.35) continue;
          const dx = Math.max(bb.min.x - x, 0, x - bb.max.x);
          const dz = Math.max(bb.min.z - z, 0, z - bb.max.z);
          const dist = Math.hypot(dx, dz);
          if (dist < feather) {
            const m = THREE.MathUtils.smoothstep(dist, 0.0, feather);
            if (m < mask) mask = m;
            if (mask <= 0.001) break;
          }
        } else {
          const dist = Math.hypot(x - obs.position.x, z - obs.position.z);
          const innerR = Math.max(0.05, obs.radius * 0.72);
          if (dist < innerR + feather) {
            const m = THREE.MathUtils.smoothstep(dist, innerR, innerR + feather);
            if (m < mask) mask = m;
          }
        }
      }
      this.maskAttr.setX(i, mask);
    }

    pos.needsUpdate = true;
    this.maskAttr.needsUpdate = true;
    this.overlayGeom.computeVertexNormals();
  }
}
