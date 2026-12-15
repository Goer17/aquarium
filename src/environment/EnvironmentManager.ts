import * as THREE from 'three';
import {
  type AquariumContext,
  DEFAULT_TANK_PRESET_ID,
  type IEnvironmentModule,
  type MainLightConfig,
  type SpotlightConfig,
  TANK_PRESETS,
  type TankSpec,
  type WaterState,
} from '../types/aquarium';
import { CausticsGenerator } from './CausticsGenerator';
import { kelvinToColor, MainWRGBFixture, SpotlightInstance3D } from './LightFixtures';
import {
  createBubbleParticleMaterial,
  createWaterSurfaceMaterial,
  createWaterVolumeMaterial,
  MAX_SURFACE_RIPPLES,
  type WaterSurfaceUniforms,
  type WaterVolumeUniforms,
} from './WaterShaders';

const WATER_FILL_HEIGHT_RATIO = 0.88;
const BUBBLE_COUNT = 220;
const MAX_SHADOWED_USER_SPOTLIGHTS = 2;

interface BubbleParticle {
  x: number;
  y: number;
  z: number;
  speed: number;
  phase: number;
  wobbleAmp: number;
  size: number;
  alpha: number;
}

export class EnvironmentManager implements IEnvironmentModule {
  public readonly group: THREE.Group;

  private ctx: AquariumContext | null = null;
  private sceneRef: THREE.Scene | null = null;
  private spec: TankSpec;

  // Water state
  private targetFilled = false;
  private levelRatio = 0;
  private flowStrength = 1.0;
  private causticsIntensity = 1.0;
  private tyndallIntensity = 1.0;
  private lastElapsed = 0;
  private fillRippleCooldown = 0;

  // Water surface & enclosed water body
  private waterSurfaceMesh: THREE.Mesh;
  private waterSurfaceGeom: THREE.PlaneGeometry;
  private waterSurfaceUniforms: WaterSurfaceUniforms;
  private rippleCursor = 0;

  private waterVolumeMesh: THREE.Mesh;
  private waterVolumeGeom: THREE.BufferGeometry;
  private waterVolumeUniforms: WaterVolumeUniforms;

  // Underwater depth atmosphere plane slices + camera underwater FogExp2
  private depthHazeGroup: THREE.Group;
  private depthHazeMat: THREE.MeshBasicMaterial;
  private underwaterFog: THREE.FogExp2;
  private ownsFog = false;

  // Rising micro-bubble / plant pearling particle system
  private bubblePoints: THREE.Points;
  private bubbleGeom: THREE.BufferGeometry;
  private bubblePosAttr: THREE.BufferAttribute;
  private bubbleSizeAttr: THREE.BufferAttribute;
  private bubbleAlphaAttr: THREE.BufferAttribute;
  private bubbleUniforms: {
    uWaterSurfaceY: THREE.IUniform<number>;
    uPixelRatio: THREE.IUniform<number>;
    uLightColor: THREE.IUniform<THREE.Color>;
  };
  private bubbles: BubbleParticle[] = [];

  // Underwater caustics (DataTexture + 3D SpotLight.map projector + terrain shimmer mesh)
  private causticsGen: CausticsGenerator;
  private causticsSpotLight: THREE.SpotLight;

  // Lighting System (WRGB Main Fixture + Dynamic Multi-Spotlights)
  private mainLightConfig: MainLightConfig;
  private effectiveMainColor = new THREE.Color(0xf6fbff);
  private mainFixture: MainWRGBFixture;

  private spotlights: SpotlightInstance3D[] = [];
  private spotlightsGroup: THREE.Group;
  private spotlightCounter = 1;

  // Scratch vectors for zero-allocation getLightFieldAt
  private readonly _tmpToLight = new THREE.Vector3();
  private readonly _tmpSpotDir = new THREE.Vector3();

  constructor(
    contextOrScene?: AquariumContext | THREE.Scene,
    initialSpec?: TankSpec
  ) {
    this.group = new THREE.Group();
    this.group.name = 'EnvironmentManagerGroup';

    if (contextOrScene) {
      if ('isScene' in contextOrScene && (contextOrScene as THREE.Scene).isScene) {
        this.sceneRef = contextOrScene as THREE.Scene;
        this.sceneRef.add(this.group);
      } else if ('scene' in contextOrScene && contextOrScene.scene) {
        this.ctx = contextOrScene;
        this.sceneRef = contextOrScene.scene;
        this.sceneRef.add(this.group);
      }
    }

    if (initialSpec) {
      this.spec = { ...initialSpec };
    } else if (this.ctx) {
      this.spec = { ...this.ctx.getTankDimensions() };
    } else {
      this.spec = { ...TANK_PRESETS[DEFAULT_TANK_PRESET_ID] };
    }

    // 1. Main WRGB Light Default Configuration
    const defaultKelvin = 6800;
    const initColor = kelvinToColor(defaultKelvin);
    this.mainLightConfig = {
      enabled: true,
      intensity: 1.35,
      colorTempK: defaultKelvin,
      colorHex: `#${initColor.getHexString()}`,
      useCustomColor: false,
      fixtureHeight: THREE.MathUtils.clamp(this.spec.height * 0.24, 0.42, 1.15),
    };
    this.recomputeEffectiveMainColor();

    this.mainFixture = new MainWRGBFixture(this.spec, this.mainLightConfig);
    this.group.add(this.mainFixture.group);

    // 2. Dynamic Spotlights Container
    this.spotlightsGroup = new THREE.Group();
    this.spotlightsGroup.name = 'MultiSpotlightsGroup';
    this.group.add(this.spotlightsGroup);

    // 3. Animated Water Surface Mesh
    const surf = createWaterSurfaceMaterial();
    this.waterSurfaceUniforms = surf.uniforms;
    this.waterSurfaceGeom = this.buildWaterSurfaceGeometry(this.spec);
    this.waterSurfaceMesh = new THREE.Mesh(this.waterSurfaceGeom, surf.material);
    this.waterSurfaceMesh.name = 'WaterSurface';
    this.waterSurfaceMesh.renderOrder = 20;
    this.waterSurfaceMesh.visible = false;
    this.waterSurfaceMesh.raycast = () => {};
    this.group.add(this.waterSurfaceMesh);

    // 4. Enclosed Water Volume Side Body Mesh (4 inner glass contact faces)
    const vol = createWaterVolumeMaterial();
    this.waterVolumeUniforms = vol.uniforms;
    this.waterVolumeGeom = this.buildWaterSideWallsGeometry(this.spec);
    this.waterVolumeMesh = new THREE.Mesh(this.waterVolumeGeom, vol.material);
    this.waterVolumeMesh.name = 'WaterVolumeSides';
    this.waterVolumeMesh.renderOrder = 8;
    this.waterVolumeMesh.visible = false;
    this.waterVolumeMesh.raycast = () => {};
    this.group.add(this.waterVolumeMesh);

    // 5. Subtle Underwater Depth Atmosphere (layered interior depth haze + camera submerged FogExp2)
    this.depthHazeMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0x124c58),
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.depthHazeGroup = new THREE.Group();
    this.depthHazeGroup.name = 'UnderwaterDepthAtmosphere';
    this.rebuildDepthHazeSlices();
    this.group.add(this.depthHazeGroup);

    this.underwaterFog = new THREE.FogExp2(0x0d3642, 0.0);

    // 6. Rising Micro-Bubble / Plant Pearling Particle System
    const bub = createBubbleParticleMaterial();
    this.bubbleUniforms = bub.uniforms;
    this.bubbleGeom = new THREE.BufferGeometry();
    this.bubblePosAttr = new THREE.BufferAttribute(new Float32Array(BUBBLE_COUNT * 3), 3);
    this.bubbleSizeAttr = new THREE.BufferAttribute(new Float32Array(BUBBLE_COUNT), 1);
    this.bubbleAlphaAttr = new THREE.BufferAttribute(new Float32Array(BUBBLE_COUNT), 1);
    this.bubbleGeom.setAttribute('position', this.bubblePosAttr);
    this.bubbleGeom.setAttribute('aSize', this.bubbleSizeAttr);
    this.bubbleGeom.setAttribute('aAlpha', this.bubbleAlphaAttr);

    this.bubblePoints = new THREE.Points(this.bubbleGeom, bub.material);
    this.bubblePoints.name = 'PearlingMicroBubbles';
    this.bubblePoints.renderOrder = 14;
    this.bubblePoints.frustumCulled = false;
    this.bubblePoints.visible = false;
    this.bubblePoints.raycast = () => {};
    this.group.add(this.bubblePoints);
    this.initBubbles();

    // 7. Underwater Caustics Generator + 3D Caustics Projector SpotLight
    this.causticsGen = new CausticsGenerator(this.spec.width, this.spec.depth);
    this.group.add(this.causticsGen.overlayMesh);

    this.causticsSpotLight = new THREE.SpotLight(0xdff9ff, 0, 0, Math.PI / 4, 0.25, 0);
    this.causticsSpotLight.name = 'CausticsProjectorLight';
    this.causticsSpotLight.map = this.causticsGen.texture;
    this.causticsSpotLight.castShadow = true;
    this.causticsSpotLight.shadow.mapSize.set(1024, 1024);
    this.causticsSpotLight.shadow.bias = -0.0005;
    this.causticsSpotLight.shadow.normalBias = 0.015;
    this.causticsSpotLight.visible = false;
    this.group.add(this.causticsSpotLight);
    this.group.add(this.causticsSpotLight.target);
    this.syncCausticsProjectorFrustum();

    this.syncAllVisuals(0, 0);
  }

  public setContext(ctx: AquariumContext): void {
    this.ctx = ctx;
    this.sceneRef = ctx.scene;
    if (!this.group.parent) {
      ctx.scene.add(this.group);
    }
  }

  // ============================================================================
  // Water Fill & Drain (一键注水 / 排空水体)
  // ============================================================================

  public getWaterState(): WaterState {
    const maxWaterY = this.spec.height * WATER_FILL_HEIGHT_RATIO;
    const waterSurfaceY = this.levelRatio * maxWaterY;
    return {
      filled: this.targetFilled,
      levelRatio: this.levelRatio,
      fillProgress: this.levelRatio,
      waterSurfaceY,
      maxWaterY,
      flowStrength: this.flowStrength,
      causticsIntensity: this.causticsIntensity,
      tyndallIntensity: this.tyndallIntensity,
    };
  }

  public setWaterFilled(filled: boolean, immediate = false): void {
    const changed = this.targetFilled !== filled;
    this.targetFilled = filled;

    if (immediate) {
      this.levelRatio = filled ? 1.0 : 0.0;
      if (filled) {
        this.redistributeBubblesInWaterColumn();
      }
      this.syncAllVisuals(0, this.lastElapsed);
      return;
    }

    if (changed && filled) {
      // Trigger gentle pouring center & corner surface ripples as water begins filling
      this.triggerSurfaceRipple(0, 0, 0.9);
      this.triggerSurfaceRipple(-this.spec.width * 0.2, 0.05, 0.6);
    } else if (changed && !filled) {
      this.triggerSurfaceRipple(0, 0, 0.65);
    }
  }

  public toggleWaterFill(): boolean {
    const next = !this.targetFilled;
    this.setWaterFilled(next, false);
    return next;
  }

  public triggerSurfaceRipple(x: number, z: number, strength = 0.75): void {
    const ripples = this.waterSurfaceUniforms.uRipples.value;
    const halfW = this.spec.width * 0.5;
    const halfD = this.spec.depth * 0.5;
    const cx = THREE.MathUtils.clamp(x, -halfW, halfW);
    const cz = THREE.MathUtils.clamp(z, -halfD, halfD);
    const animTime = this.lastElapsed * (0.55 + 0.55 * Math.max(0, this.flowStrength));

    ripples[this.rippleCursor].set(
      cx,
      cz,
      animTime,
      THREE.MathUtils.clamp(strength, 0.05, 2.0)
    );
    this.rippleCursor = (this.rippleCursor + 1) % MAX_SURFACE_RIPPLES;
  }

  // ============================================================================
  // Main WRGB Aquascape Fixture (水草主灯)
  // ============================================================================

  public getMainLightConfig(): MainLightConfig {
    return { ...this.mainLightConfig };
  }

  public updateMainLight(patch: Partial<MainLightConfig>): void {
    const prevHeight = this.mainLightConfig.fixtureHeight;

    if (patch.enabled !== undefined) {
      this.mainLightConfig.enabled = patch.enabled;
    }
    if (patch.intensity !== undefined) {
      this.mainLightConfig.intensity = THREE.MathUtils.clamp(patch.intensity, 0, 4.0);
    }
    if (patch.fixtureHeight !== undefined) {
      this.mainLightConfig.fixtureHeight = THREE.MathUtils.clamp(
        patch.fixtureHeight,
        0.22,
        Math.max(2.5, this.spec.height * 0.85)
      );
    }

    // Intelligent handling of Kelvin Color Temperature vs RGB Color Picker override
    if (patch.colorTempK !== undefined) {
      this.mainLightConfig.colorTempK = THREE.MathUtils.clamp(patch.colorTempK, 3000, 10000);
    }

    if (patch.useCustomColor !== undefined) {
      this.mainLightConfig.useCustomColor = patch.useCustomColor;
    } else if (patch.colorHex !== undefined && patch.colorTempK === undefined) {
      // User explicitly changed RGB color picker
      this.mainLightConfig.useCustomColor = true;
    } else if (patch.colorTempK !== undefined && patch.colorHex === undefined) {
      // User dragged Kelvin temperature slider
      this.mainLightConfig.useCustomColor = false;
    }

    if (patch.colorHex !== undefined) {
      this.mainLightConfig.colorHex = patch.colorHex;
    } else if (!this.mainLightConfig.useCustomColor) {
      const kCol = kelvinToColor(this.mainLightConfig.colorTempK);
      this.mainLightConfig.colorHex = `#${kCol.getHexString()}`;
    }

    this.recomputeEffectiveMainColor();

    if (Math.abs(this.mainLightConfig.fixtureHeight - prevHeight) > 0.002) {
      this.mainFixture.rebuildForTank(this.spec, this.mainLightConfig);
    }

    this.syncAllVisuals(0, this.lastElapsed);
  }

  // ============================================================================
  // Multi-Spotlight Expansion (射灯扩展)
  // ============================================================================

  public getSpotlights(): SpotlightConfig[] {
    return this.spotlights.map((s) => ({ ...s.config }));
  }

  public addSpotlight(partial?: Partial<SpotlightConfig>): SpotlightConfig {
    const id = partial?.id || `spot_${Date.now().toString(36)}_${this.spotlightCounter++}`;
    const idx = this.spotlights.length;
    const W = this.spec.width;
    const D = this.spec.depth;

    // Distribute default mount positions gracefully along the back rim
    const defaultOffsets = [-0.24, 0.24, 0.0, -0.38, 0.38];
    const defaultNormX = defaultOffsets[idx % defaultOffsets.length];
    const defaultColors = ['#fff1d6', '#dff6ff', '#ffe3ec', '#e5ffe8'];

    const cfg: SpotlightConfig = {
      id,
      name: partial?.name || `造景射灯 #${idx + 1}`,
      enabled: partial?.enabled ?? true,
      mountX: partial?.mountX ?? defaultNormX * W,
      mountZ: partial?.mountZ,
      targetX: partial?.targetX ?? defaultNormX * W * 0.7,
      targetZ: partial?.targetZ ?? (idx % 2 === 0 ? -D * 0.05 : D * 0.08),
      azimuthDeg: partial?.azimuthDeg ?? 0,
      tiltDeg: partial?.tiltDeg ?? 22,
      coneAngleDeg: THREE.MathUtils.clamp(partial?.coneAngleDeg ?? 32, 12, 75),
      intensity: THREE.MathUtils.clamp(partial?.intensity ?? 1.6, 0, 5),
      colorHex: partial?.colorHex || defaultColors[idx % defaultColors.length],
    };

    // If azimuthDeg/tiltDeg were explicitly provided without targetX/targetZ, project target
    if (
      (partial?.azimuthDeg !== undefined || partial?.tiltDeg !== undefined) &&
      partial?.targetX === undefined &&
      partial?.targetZ === undefined
    ) {
      this.applyAnglesToTarget(cfg);
    } else {
      this.syncAnglesFromTarget(cfg);
    }

    const canCastShadow = this.countShadowSpotlights() < MAX_SHADOWED_USER_SPOTLIGHTS;
    const instance = new SpotlightInstance3D(cfg, this.spec, canCastShadow);
    this.spotlights.push(instance);
    this.spotlightsGroup.add(instance.group);

    const waterSurfaceY = this.levelRatio * this.spec.height * WATER_FILL_HEIGHT_RATIO;
    instance.updateFrame(waterSurfaceY, this.lastElapsed, this.tyndallIntensity);

    return { ...instance.config };
  }

  public updateSpotlight(id: string, patch: Partial<SpotlightConfig>): void {
    const inst = this.spotlights.find((s) => s.config.id === id);
    if (!inst) return;

    const cfg = inst.config;
    if (patch.name !== undefined) cfg.name = patch.name;
    if (patch.enabled !== undefined) cfg.enabled = patch.enabled;
    if (patch.mountX !== undefined) cfg.mountX = patch.mountX;
    if (patch.mountZ !== undefined) cfg.mountZ = patch.mountZ;
    if (patch.coneAngleDeg !== undefined) {
      cfg.coneAngleDeg = THREE.MathUtils.clamp(patch.coneAngleDeg, 10, 80);
    }
    if (patch.intensity !== undefined) {
      cfg.intensity = THREE.MathUtils.clamp(patch.intensity, 0, 6);
    }
    if (patch.colorHex !== undefined) {
      cfg.colorHex = patch.colorHex;
    }

    const hasTargetPatch = patch.targetX !== undefined || patch.targetZ !== undefined;
    const hasAnglePatch = patch.azimuthDeg !== undefined || patch.tiltDeg !== undefined;

    if (hasTargetPatch) {
      if (patch.targetX !== undefined) cfg.targetX = patch.targetX;
      if (patch.targetZ !== undefined) cfg.targetZ = patch.targetZ;
      this.syncAnglesFromTarget(cfg);
    } else if (hasAnglePatch) {
      if (patch.azimuthDeg !== undefined) cfg.azimuthDeg = patch.azimuthDeg;
      if (patch.tiltDeg !== undefined) {
        cfg.tiltDeg = THREE.MathUtils.clamp(patch.tiltDeg, 0, 68);
      }
      this.applyAnglesToTarget(cfg);
    } else if (patch.mountX !== undefined || patch.mountZ !== undefined) {
      this.syncAnglesFromTarget(cfg);
    }

    inst.syncGeometryAndLight(this.spec);
    const waterSurfaceY = this.levelRatio * this.spec.height * WATER_FILL_HEIGHT_RATIO;
    inst.updateFrame(waterSurfaceY, this.lastElapsed, this.tyndallIntensity);
  }

  public removeSpotlight(id: string): void {
    const idx = this.spotlights.findIndex((s) => s.config.id === id);
    if (idx === -1) return;

    const [removed] = this.spotlights.splice(idx, 1);
    this.spotlightsGroup.remove(removed.group);
    removed.dispose();

    // Rebalance shadow-casting budget among remaining active spotlights
    let shadowCount = 0;
    for (const sp of this.spotlights) {
      const grant = shadowCount < MAX_SHADOWED_USER_SPOTLIGHTS;
      sp.setShadowEnabled(grant);
      if (grant) shadowCount++;
    }
  }

  // ============================================================================
  // Atmosphere & Ecological Light Field Query
  // ============================================================================

  public setAtmosphere(opts: {
    causticsIntensity?: number;
    tyndallIntensity?: number;
    flowStrength?: number;
  }): void {
    if (opts.causticsIntensity !== undefined) {
      this.causticsIntensity = THREE.MathUtils.clamp(opts.causticsIntensity, 0, 2.5);
    }
    if (opts.tyndallIntensity !== undefined) {
      this.tyndallIntensity = THREE.MathUtils.clamp(opts.tyndallIntensity, 0, 2.5);
    }
    if (opts.flowStrength !== undefined) {
      this.flowStrength = THREE.MathUtils.clamp(opts.flowStrength, 0, 2.5);
    }
    this.syncAllVisuals(0, this.lastElapsed);
  }

  public getCausticsTexture(): THREE.Texture | null {
    return this.causticsGen.texture;
  }

  /**
   * Returns normalized 0..1 local PAR / illuminance at world position `pos`,
   * combining Main WRGB light (with water-depth attenuation & hardscape overhang shade)
   * and all active Spotlights (cone falloff + inverse-square distance attenuation).
   * Used by PlantManager growth/reddening and Cardinal Tetra shade-seeking AI!
   */
  public getLightFieldAt(pos: THREE.Vector3): number {
    const W = this.spec.width;
    const H = this.spec.height;
    const D = this.spec.depth;
    const waterSurfaceY = this.levelRatio * H * WATER_FILL_HEIGHT_RATIO;

    let totalLight = 0.04; // Subtle ambient gallery floor

    // 1. Overhead WRGB Main Light contribution
    if (this.mainLightConfig.enabled && this.mainLightConfig.intensity > 0.001) {
      const normIntensity = THREE.MathUtils.clamp(this.mainLightConfig.intensity / 1.8, 0, 1.35);

      // Lateral coverage profile beneath the linear LED bar
      const nx = Math.abs(pos.x) / Math.max(0.5, W * 0.5);
      const nz = Math.abs(pos.z) / Math.max(0.5, D * 0.5);
      const barCoverage =
        (1.0 - 0.18 * THREE.MathUtils.smoothstep(nx, 0.65, 1.05)) *
        (1.0 - 0.25 * THREE.MathUtils.smoothstep(nz, 0.45, 1.05));

      // Vertical water column Beer-Lambert depth attenuation
      const submergence =
        this.levelRatio > 0.05 ? Math.max(0, waterSurfaceY - pos.y) : Math.max(0, H - pos.y) * 0.4;
      const depthAtten = Math.exp(-submergence * 0.13);

      // Fast O(K) hardscape overhang shade check (crucial for Cardinal Tetra & shade mosses!)
      let overhangShade = 1.0;
      if (this.ctx) {
        const obstacles = this.ctx.getHardscapeObstacles();
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          const topY = obs.boundingBox ? obs.boundingBox.max.y : obs.position.y + obs.radius;
          if (pos.y < topY - 0.08) {
            const dx = pos.x - obs.position.x;
            const dz = pos.z - obs.position.z;
            const r = Math.max(0.15, obs.radius * 0.92);
            const distSq = dx * dx + dz * dz;
            if (distSq < r * r) {
              const cover = 1.0 - Math.sqrt(distSq) / r;
              overhangShade *= 1.0 - 0.62 * cover;
            }
          }
        }
      }

      totalLight += normIntensity * barCoverage * depthAtten * Math.max(0.24, overhangShade) * 0.78;
    }

    // 2. Dynamic Spotlights contribution
    for (let i = 0; i < this.spotlights.length; i++) {
      const sp = this.spotlights[i];
      if (!sp.config.enabled || sp.config.intensity <= 0.001) continue;

      this._tmpToLight.subVectors(pos, sp.headWorldPos);
      const dist = this._tmpToLight.length();
      if (dist < 0.001) continue;
      this._tmpToLight.divideScalar(dist);

      this._tmpSpotDir.subVectors(sp.targetWorldPos, sp.headWorldPos).normalize();
      const cosAngle = this._tmpToLight.dot(this._tmpSpotDir);
      const halfRad = THREE.MathUtils.degToRad(
        THREE.MathUtils.clamp(sp.config.coneAngleDeg * 0.5, 6, 52)
      );
      const outerCos = Math.cos(halfRad);
      if (cosAngle <= outerCos) continue;

      const innerCos = Math.cos(halfRad * 0.45);
      const coneFalloff = THREE.MathUtils.smoothstep(cosAngle, outerCos, innerCos);
      const distAtten = 1.0 / (1.0 + 0.065 * dist * dist);

      totalLight += coneFalloff * distAtten * (sp.config.intensity / 2.2) * 0.52;
    }

    return THREE.MathUtils.clamp(totalLight, 0, 1);
  }

  // ============================================================================
  // Lifecycle: Tank Resize & Per-Frame Update
  // ============================================================================

  public onTankChange(spec: TankSpec): void {
    const prevW = this.spec.width;
    const prevD = this.spec.depth;
    this.spec = { ...spec };

    // Scale fixture suspension height proportionally if needed
    this.mainLightConfig.fixtureHeight = THREE.MathUtils.clamp(
      spec.height * 0.24,
      0.4,
      1.2
    );
    this.mainFixture.rebuildForTank(this.spec, this.mainLightConfig);

    // Rescale existing spotlight mounts & targets proportionally to new tank footprint
    const scaleX = prevW > 0 ? spec.width / prevW : 1;
    const scaleZ = prevD > 0 ? spec.depth / prevD : 1;
    for (const sp of this.spotlights) {
      sp.config.mountX *= scaleX;
      if (sp.config.mountZ !== undefined) sp.config.mountZ *= scaleZ;
      sp.config.targetX *= scaleX;
      sp.config.targetZ *= scaleZ;
      this.syncAnglesFromTarget(sp.config);
      sp.syncGeometryAndLight(this.spec);
    }

    // Rebuild water surface & enclosed water volume geometries
    this.waterSurfaceGeom.dispose();
    this.waterSurfaceGeom = this.buildWaterSurfaceGeometry(this.spec);
    this.waterSurfaceMesh.geometry = this.waterSurfaceGeom;

    this.waterVolumeGeom.dispose();
    this.waterVolumeGeom = this.buildWaterSideWallsGeometry(this.spec);
    this.waterVolumeMesh.geometry = this.waterVolumeGeom;

    // Rebuild depth haze slices & caustics
    this.rebuildDepthHazeSlices();
    this.causticsGen.resizeForTank(this.spec.width, this.spec.depth);
    this.syncCausticsProjectorFrustum();

    // Redistribute micro-bubbles inside new tank footprint
    this.redistributeBubblesInWaterColumn();

    this.syncAllVisuals(0, this.lastElapsed);
  }

  public update(dt: number, elapsed: number): void {
    this.lastElapsed = elapsed;

    // 1. Animate One-Click Water Fill / Drain smoothly (~2.1s full transition)
    const targetRatio = this.targetFilled ? 1.0 : 0.0;
    if (Math.abs(targetRatio - this.levelRatio) > 0.0004) {
      const speed = 0.52; // ~1.92 seconds linear + smooth ease near target
      const diff = targetRatio - this.levelRatio;
      const step =
        Math.sign(diff) *
        Math.min(Math.abs(diff), (speed * 0.55 + Math.abs(diff) * 1.15) * dt);
      const prevRatio = this.levelRatio;
      this.levelRatio = THREE.MathUtils.clamp(this.levelRatio + step, 0, 1);

      // When rising from completely dry, seed bubbles into rising water column
      if (prevRatio <= 0.02 && this.levelRatio > 0.02) {
        this.redistributeBubblesInWaterColumn();
      }

      // Emit gentle ripples while actively filling/draining
      this.fillRippleCooldown -= dt;
      if (this.fillRippleCooldown <= 0 && this.levelRatio > 0.04 && this.levelRatio < 0.98) {
        this.fillRippleCooldown = 0.36;
        const rx = (Math.random() - 0.5) * this.spec.width * 0.65;
        const rz = (Math.random() - 0.5) * this.spec.depth * 0.55;
        this.triggerSurfaceRipple(rx, rz, 0.42);
      }

      if (Math.abs(targetRatio - this.levelRatio) <= 0.0006) {
        this.levelRatio = targetRatio;
      }
    }

    this.syncAllVisuals(dt, elapsed);
  }

  public dispose(): void {
    this.mainFixture.dispose();
    for (const sp of this.spotlights) {
      sp.dispose();
    }
    this.spotlights = [];

    this.waterSurfaceGeom.dispose();
    if (this.waterSurfaceMesh.material instanceof THREE.Material) {
      this.waterSurfaceMesh.material.dispose();
    }

    this.waterVolumeGeom.dispose();
    if (this.waterVolumeMesh.material instanceof THREE.Material) {
      this.waterVolumeMesh.material.dispose();
    }

    this.depthHazeGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.depthHazeMat.dispose();

    if (this.ownsFog && this.sceneRef && this.sceneRef.fog === this.underwaterFog) {
      this.sceneRef.fog = null;
    }

    this.bubbleGeom.dispose();
    if (this.bubblePoints.material instanceof THREE.Material) {
      this.bubblePoints.material.dispose();
    }

    this.causticsGen.dispose();
  }

  // ============================================================================
  // Internal Visual Synchronization Helpers
  // ============================================================================

  private syncAllVisuals(dt: number, elapsed: number): void {
    const W = this.spec.width;
    const H = this.spec.height;
    const D = this.spec.depth;
    const maxWaterY = H * WATER_FILL_HEIGHT_RATIO;
    const waterSurfaceY = this.levelRatio * maxWaterY;
    const hasWater = this.levelRatio > 0.004;

    const mainActive = this.mainLightConfig.enabled && this.mainLightConfig.intensity > 0.001;
    const mainStrength = mainActive ? this.mainLightConfig.intensity : 0;

    // Aggregate spotlight power so caustics/water still respond softly even in spotlight-only night scenes
    let spotPower = 0;
    for (const sp of this.spotlights) {
      if (sp.config.enabled) spotPower += sp.config.intensity * 0.22;
    }
    const combinedLightFactor = THREE.MathUtils.clamp(
      (mainStrength + spotPower) / 1.45,
      0.0,
      2.2
    );

    // 1. Update Main WRGB Fixture + Main Underwater Tyndall Curtains
    this.mainFixture.applyLightState(
      this.spec,
      this.mainLightConfig,
      this.effectiveMainColor,
      waterSurfaceY,
      elapsed,
      this.tyndallIntensity
    );

    // 2. Update All Dynamic Spotlights + Individual Tyndall Cones
    for (const sp of this.spotlights) {
      sp.updateFrame(waterSurfaceY, elapsed, this.tyndallIntensity);
    }

    // 3. Update Water Surface Mesh
    this.waterSurfaceMesh.visible = hasWater;
    if (hasWater) {
      this.waterSurfaceMesh.position.y = waterSurfaceY;
      this.waterSurfaceUniforms.uTime.value = elapsed;
      this.waterSurfaceUniforms.uFlowStrength.value = this.flowStrength;
      this.waterSurfaceUniforms.uHalfW.value = W * 0.5;
      this.waterSurfaceUniforms.uHalfD.value = D * 0.5;
      this.waterSurfaceUniforms.uWaterLevel.value = this.levelRatio;
      this.waterSurfaceUniforms.uMainLightPos.value.set(
        0,
        H + this.mainLightConfig.fixtureHeight,
        0
      );
      this.waterSurfaceUniforms.uMainLightColor.value.copy(this.effectiveMainColor);
      this.waterSurfaceUniforms.uMainLightIntensity.value = mainActive
        ? this.mainLightConfig.intensity
        : 0.15 + spotPower * 0.5;
    }

    // 4. Update Enclosed Water Side Volume Mesh
    this.waterVolumeMesh.visible = hasWater;
    if (hasWater) {
      this.waterVolumeUniforms.uTime.value = elapsed;
      this.waterVolumeUniforms.uWaterSurfaceY.value = waterSurfaceY;
      this.waterVolumeUniforms.uMaxWaterY.value = maxWaterY;
      this.waterVolumeUniforms.uLightScale.value = THREE.MathUtils.clamp(
        0.35 + combinedLightFactor * 0.75,
        0.2,
        1.6
      );
    }

    // 5. Update Underwater Caustics (DataTexture + 3D Caustics SpotLight + Terrain Overlay)
    this.causticsGen.update(dt, elapsed, {
      waterSurfaceY,
      waterLevelRatio: this.levelRatio,
      flowStrength: this.flowStrength,
      causticsIntensity: this.causticsIntensity,
      lightIntensityFactor: combinedLightFactor,
      lightColor: this.effectiveMainColor,
      getSubstrateHeightAt: this.ctx ? this.ctx.getSubstrateHeightAt : undefined,
    });

    const causticsActive =
      hasWater && this.causticsIntensity > 0.01 && combinedLightFactor > 0.02;
    this.causticsSpotLight.visible = causticsActive;
    if (causticsActive) {
      this.causticsSpotLight.color
        .copy(this.effectiveMainColor)
        .lerp(new THREE.Color(0xcff7ff), 0.25);
      this.causticsSpotLight.intensity =
        1.65 *
        this.causticsIntensity *
        combinedLightFactor *
        THREE.MathUtils.smoothstep(this.levelRatio, 0.03, 0.28);
    }

    // 6. Update Rising Micro-Bubbles / Plant Pearling Particles
    this.updateBubbles(dt, elapsed, waterSurfaceY, combinedLightFactor);

    // 7. Update Underwater Depth Atmosphere & Submerged Camera Exponential Fog
    this.updateUnderwaterAtmosphere(waterSurfaceY, combinedLightFactor);
  }

  private recomputeEffectiveMainColor(): void {
    if (this.mainLightConfig.useCustomColor && this.mainLightConfig.colorHex) {
      this.effectiveMainColor.set(this.mainLightConfig.colorHex);
    } else {
      const kCol = kelvinToColor(this.mainLightConfig.colorTempK);
      if (this.mainLightConfig.colorHex) {
        // Blend subtle tint if colorHex was also supplied
        this.effectiveMainColor.copy(kCol).lerp(new THREE.Color(this.mainLightConfig.colorHex), 0.35);
      } else {
        this.effectiveMainColor.copy(kCol);
      }
    }
  }

  private buildWaterSurfaceGeometry(spec: TankSpec): THREE.PlaneGeometry {
    const segX = THREE.MathUtils.clamp(Math.round(spec.width * 10), 28, 96);
    const segZ = THREE.MathUtils.clamp(Math.round(spec.depth * 10), 24, 64);
    const geom = new THREE.PlaneGeometry(
      Math.max(0.1, spec.width - 0.006),
      Math.max(0.1, spec.depth - 0.006),
      segX,
      segZ
    );
    geom.rotateX(-Math.PI * 0.5);
    return geom;
  }

  /**
   * Builds the 4 vertical inner water-column side faces (open top & open bottom)
   * inset by 0.003 world units from the inner glass cavity walls.
   */
  private buildWaterSideWallsGeometry(spec: TankSpec): THREE.BufferGeometry {
    const hx = Math.max(0.05, spec.width * 0.5 - 0.003);
    const hz = Math.max(0.05, spec.depth * 0.5 - 0.003);
    const H = spec.height;

    const positions: number[] = [];
    const uvs: number[] = [];

    const addWall = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number]
    ) => {
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
    };

    // Front (+Z), Back (-Z), Right (+X), Left (-X)
    addWall([-hx, 0, hz], [hx, 0, hz], [hx, H, hz], [-hx, H, hz]);
    addWall([hx, 0, -hz], [-hx, 0, -hz], [-hx, H, -hz], [hx, H, -hz]);
    addWall([hx, 0, hz], [hx, 0, -hz], [hx, H, -hz], [hx, H, hz]);
    addWall([-hx, 0, -hz], [-hx, 0, hz], [-hx, H, hz], [-hx, H, -hz]);

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.computeVertexNormals();
    return geom;
  }

  private rebuildDepthHazeSlices(): void {
    this.depthHazeGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.depthHazeGroup.clear();

    const W = Math.max(0.1, this.spec.width - 0.04);
    const H = this.spec.height * WATER_FILL_HEIGHT_RATIO;
    const D = this.spec.depth;

    // 3 soft interior Z-depth atmospheric perspective veil planes inside back half of water
    const zFractions = [-0.12, -0.28, -0.42];
    for (const zf of zFractions) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(W, H), this.depthHazeMat);
      plane.position.set(0, H * 0.5, D * zf);
      plane.renderOrder = 9;
      plane.raycast = () => {};
      this.depthHazeGroup.add(plane);
    }
  }

  private updateUnderwaterAtmosphere(waterSurfaceY: number, lightFactor: number): void {
    const hasWater = waterSurfaceY > 0.08;
    const maxWaterY = Math.max(0.2, this.spec.height * WATER_FILL_HEIGHT_RATIO);

    // Scale interior depth-haze planes cleanly to current waterSurfaceY
    this.depthHazeGroup.visible = hasWater;
    if (hasWater) {
      const yScale = THREE.MathUtils.clamp(waterSurfaceY / maxWaterY, 0.01, 1.0);
      for (const child of this.depthHazeGroup.children) {
        child.scale.y = yScale;
        child.position.y = waterSurfaceY * 0.5;
      }
      this.depthHazeMat.color
        .setHex(0x104452)
        .lerp(this.effectiveMainColor, 0.18);
      this.depthHazeMat.opacity =
        0.022 * THREE.MathUtils.clamp(0.4 + lightFactor * 0.6, 0.2, 1.2) * yScale;
    }

    // Engage smooth THREE.FogExp2 when camera enters or peers intimately into the water volume
    if (this.ctx && this.sceneRef) {
      const camPos = this.ctx.camera.position;
      const halfW = this.spec.width * 0.55;
      const halfD = this.spec.depth * 0.55;
      const camInsideWater =
        hasWater &&
        Math.abs(camPos.x) < halfW &&
        Math.abs(camPos.z) < halfD &&
        camPos.y > -0.1 &&
        camPos.y < waterSurfaceY + 0.12;

      if (camInsideWater) {
        this.underwaterFog.color
          .setHex(0x0c3542)
          .lerp(this.effectiveMainColor, 0.15);
        this.underwaterFog.density = 0.048 / Math.max(1.0, this.spec.depth * 0.35);
        this.sceneRef.fog = this.underwaterFog;
        this.ownsFog = true;
      } else if (this.ownsFog && this.sceneRef.fog === this.underwaterFog) {
        this.sceneRef.fog = null;
        this.ownsFog = false;
      }
    }
  }

  private syncCausticsProjectorFrustum(): void {
    const W = this.spec.width;
    const H = this.spec.height;
    const D = this.spec.depth;
    const span = Math.max(W, D);
    const lightY = H + span * 1.65;

    this.causticsSpotLight.position.set(0, lightY, 0);
    this.causticsSpotLight.target.position.set(0, 0, 0);
    const halfDiag = Math.hypot(W * 0.5, D * 0.5) * 1.08;
    this.causticsSpotLight.angle = Math.min(Math.PI * 0.42, Math.atan2(halfDiag, lightY));
    this.causticsSpotLight.distance = lightY + H * 2.0;
    this.causticsSpotLight.shadow.camera.near = Math.max(0.3, lightY - H * 1.4);
    this.causticsSpotLight.shadow.camera.far = lightY + 1.5;
    this.causticsSpotLight.shadow.camera.updateProjectionMatrix();
  }

  // ============================================================================
  // Micro-Bubble & Plant Pearling Particle System
  // ============================================================================

  private initBubbles(): void {
    this.bubbles = [];
    for (let i = 0; i < BUBBLE_COUNT; i++) {
      this.bubbles.push({
        x: 0,
        y: 0,
        z: 0,
        speed: 0.16 + Math.random() * 0.34,
        phase: Math.random() * Math.PI * 2,
        wobbleAmp: 0.008 + Math.random() * 0.022,
        size: 0.025 + Math.pow(Math.random(), 2.2) * 0.055,
        alpha: 0.35 + Math.random() * 0.55,
      });
    }
    this.redistributeBubblesInWaterColumn();
  }

  private redistributeBubblesInWaterColumn(): void {
    const marginX = Math.max(0.08, this.spec.width * 0.5 - 0.12);
    const marginZ = Math.max(0.08, this.spec.depth * 0.5 - 0.12);
    const maxY = Math.max(0.25, this.spec.height * WATER_FILL_HEIGHT_RATIO);

    for (let i = 0; i < this.bubbles.length; i++) {
      const b = this.bubbles[i];
      b.x = (Math.random() * 2 - 1) * marginX;
      b.z = (Math.random() * 2 - 1) * marginZ;
      const floorY = this.ctx ? this.ctx.getSubstrateHeightAt(b.x, b.z) : 0.25;
      b.y = floorY + Math.random() * Math.max(0.1, maxY - floorY);

      this.bubblePosAttr.setXYZ(i, b.x, b.y, b.z);
      this.bubbleSizeAttr.setX(i, b.size);
      this.bubbleAlphaAttr.setX(i, b.alpha);
    }
    this.bubblePosAttr.needsUpdate = true;
    this.bubbleSizeAttr.needsUpdate = true;
    this.bubbleAlphaAttr.needsUpdate = true;
  }

  private updateBubbles(
    dt: number,
    elapsed: number,
    waterSurfaceY: number,
    lightFactor: number
  ): void {
    const active = waterSurfaceY > 0.12;
    this.bubblePoints.visible = active;
    if (!active) return;

    const marginX = Math.max(0.06, this.spec.width * 0.5 - 0.09);
    const marginZ = Math.max(0.06, this.spec.depth * 0.5 - 0.09);
    const flowScale = 0.45 + 0.65 * this.flowStrength;

    for (let i = 0; i < this.bubbles.length; i++) {
      const b = this.bubbles[i];
      if (dt > 0) {
        b.y += b.speed * flowScale * dt;
        const swayX = Math.sin(elapsed * 2.4 + b.phase) * b.wobbleAmp * flowScale;
        const swayZ = Math.cos(elapsed * 2.1 + b.phase * 1.3) * b.wobbleAmp * flowScale;
        b.x = THREE.MathUtils.clamp(b.x + swayX * dt * 8.0 + this.flowStrength * 0.025 * dt, -marginX, marginX);
        b.z = THREE.MathUtils.clamp(b.z + swayZ * dt * 8.0, -marginZ, marginZ);

        if (b.y >= waterSurfaceY - 0.015) {
          // Respawn bubble near plant/substrate bed (oxygen pearling!)
          b.x = (Math.random() * 2 - 1) * marginX;
          b.z = (Math.random() * 2 - 1) * marginZ;
          const floorY = this.ctx ? this.ctx.getSubstrateHeightAt(b.x, b.z) : 0.22;
          b.y = Math.min(waterSurfaceY - 0.04, floorY + 0.03 + Math.random() * 0.18);
        }
      }
      this.bubblePosAttr.setXYZ(i, b.x, b.y, b.z);
    }

    if (dt > 0) {
      this.bubblePosAttr.needsUpdate = true;
    }

    this.bubbleUniforms.uWaterSurfaceY.value = waterSurfaceY;
    this.bubbleUniforms.uLightColor.value
      .copy(this.effectiveMainColor)
      .multiplyScalar(THREE.MathUtils.clamp(0.45 + lightFactor * 0.6, 0.3, 1.15));
  }

  // ============================================================================
  // Spotlight Angle <-> Target Coordinate Synchronization
  // ============================================================================

  private applyAnglesToTarget(cfg: SpotlightConfig): void {
    const H = this.spec.height;
    const D = this.spec.depth;
    const t = this.spec.glassThickness;
    const mountZ = cfg.mountZ ?? -D * 0.5 - t * 0.5;
    const liftY = THREE.MathUtils.clamp(H * 0.24, 0.38, 1.15);
    const inwardZ = mountZ < 0 ? Math.min(D * 0.16, 0.55) : -Math.min(D * 0.16, 0.55);
    const headX = cfg.mountX;
    const headY = H + liftY;
    const headZ = mountZ + inwardZ;

    const targetY = H * 0.12;
    const dropY = Math.max(0.2, headY - targetY);
    const tiltRad = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(cfg.tiltDeg ?? 20, 0, 68));
    const azimRad = THREE.MathUtils.degToRad(cfg.azimuthDeg ?? 0);
    const horizDist = Math.tan(tiltRad) * dropY;

    cfg.targetX = THREE.MathUtils.clamp(
      headX + Math.sin(azimRad) * horizDist,
      -this.spec.width * 0.55,
      this.spec.width * 0.55
    );
    cfg.targetZ = THREE.MathUtils.clamp(
      headZ + Math.cos(azimRad) * horizDist,
      -D * 0.55,
      D * 0.55
    );
  }

  private syncAnglesFromTarget(cfg: SpotlightConfig): void {
    const H = this.spec.height;
    const D = this.spec.depth;
    const t = this.spec.glassThickness;
    const mountZ = cfg.mountZ ?? -D * 0.5 - t * 0.5;
    const liftY = THREE.MathUtils.clamp(H * 0.24, 0.38, 1.15);
    const inwardZ = mountZ < 0 ? Math.min(D * 0.16, 0.55) : -Math.min(D * 0.16, 0.55);

    const dx = cfg.targetX - cfg.mountX;
    const dz = cfg.targetZ - (mountZ + inwardZ);
    const dropY = Math.max(0.2, H + liftY - H * 0.12);
    const horiz = Math.hypot(dx, dz);

    cfg.tiltDeg = Math.round(THREE.MathUtils.radToDeg(Math.atan2(horiz, dropY)) * 10) / 10;
    cfg.azimuthDeg = Math.round(THREE.MathUtils.radToDeg(Math.atan2(dx, dz)) * 10) / 10;
  }

  private countShadowSpotlights(): number {
    let n = 0;
    for (const s of this.spotlights) {
      if (s.spotLight.castShadow) n++;
    }
    return n;
  }
}

export default EnvironmentManager;
