import * as THREE from 'three';
import type { MainLightConfig, SpotlightConfig, TankSpec } from '../types/aquarium';
import { createTyndallBeamMaterial, type TyndallBeamUniforms } from './WaterShaders';

/**
 * Converts Kelvin color temperature (3000K warm amber .. 10000K cool crisp daylight)
 * into a linear-ready sRGB THREE.Color using Tanner Helland's blackbody approximation.
 */
export function kelvinToColor(kelvin: number): THREE.Color {
  const temp = THREE.MathUtils.clamp(kelvin, 2500, 12000) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  const col = new THREE.Color();
  col.setRGB(
    THREE.MathUtils.clamp(r, 0, 255) / 255,
    THREE.MathUtils.clamp(g, 0, 255) / 255,
    THREE.MathUtils.clamp(b, 0, 255) / 255,
    THREE.SRGBColorSpace
  );
  return col;
}

/**
 * Sleek 3D overhead anodized-aluminum WRGB LED Aquascape Fixture suspended on
 * continuous bent stainless-steel side stands & U-saddle rim brackets that scale
 * cleanly to any tank preset (15..160) without piercing glass or touching water.
 */
export class MainWRGBFixture {
  public readonly group: THREE.Group;
  public readonly directionalLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.HemisphereLight;

  private hardwareGroup: THREE.Group;
  private diffuserMat: THREE.MeshStandardMaterial;
  private diodeMats: THREE.MeshBasicMaterial[];
  private aluminumMat: THREE.MeshStandardMaterial;
  private steelMat: THREE.MeshStandardMaterial;
  private clampMat: THREE.MeshPhysicalMaterial;

  private tyndallGroup: THREE.Group;
  private tyndallUniformsList: TyndallBeamUniforms[] = [];

  constructor(spec: TankSpec, config: MainLightConfig) {
    this.group = new THREE.Group();
    this.group.name = 'MainWRGBFixtureGroup';

    this.hardwareGroup = new THREE.Group();
    this.hardwareGroup.name = 'WRGBHardware3D';
    this.group.add(this.hardwareGroup);

    this.tyndallGroup = new THREE.Group();
    this.tyndallGroup.name = 'MainTyndallCurtains';
    this.group.add(this.tyndallGroup);

    // Hardware PBR materials
    this.aluminumMat = new THREE.MeshStandardMaterial({
      color: 0x262a31,
      roughness: 0.34,
      metalness: 0.86,
    });

    this.steelMat = new THREE.MeshStandardMaterial({
      color: 0xd4dbe3,
      roughness: 0.18,
      metalness: 0.94,
    });

    this.clampMat = new THREE.MeshPhysicalMaterial({
      color: 0xeef7fa,
      roughness: 0.08,
      metalness: 0.05,
      transmission: 0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      ior: 1.49,
    });

    this.diffuserMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xf4fbff),
      emissiveIntensity: 2.2,
      roughness: 0.25,
      metalness: 0.0,
    });

    // Subtle W-R-G-B LED emitter accent rows (polygonOffset prevents far-distance Z-fighting)
    this.diodeMats = [0xff5e7e, 0x6dff9e, 0x5cc8ff].map(
      (hex) =>
        new THREE.MeshBasicMaterial({
          color: hex,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
    );

    // Primary overhead shadow-casting light (sole shadow caster at crisp 1536x1536)
    this.directionalLight = new THREE.DirectionalLight(0xffffff, 2.2);
    this.directionalLight.castShadow = true;
    this.directionalLight.shadow.mapSize.set(1536, 1536);
    this.directionalLight.shadow.bias = -0.00035;
    this.directionalLight.shadow.normalBias = 0.016;
    this.directionalLight.shadow.radius = 1.5;
    this.group.add(this.directionalLight);
    this.group.add(this.directionalLight.target);

    // Soft ambient bounce fill proportional to WRGB fixture so undersides aren't pitch black
    this.fillLight = new THREE.HemisphereLight(0xdff4ff, 0x24322c, 0.55);
    this.group.add(this.fillLight);

    this.rebuildForTank(spec, config);
  }

  public rebuildForTank(spec: TankSpec, config: MainLightConfig): void {
    this.disposeHardwareGeometries();

    const { width: W, height: H, depth: D, glassThickness: t } = spec;
    const suspH = Math.max(0.25, config.fixtureHeight);
    const barY = H + suspH;
    const eps = 0.002;

    // Scale LED bar proportionally to tank dimensions
    const barWidth = Math.max(1.05, W * 0.9);
    const barDepth = THREE.MathUtils.clamp(D * 0.34, 0.4, 1.55);
    const barThick = THREE.MathUtils.clamp(W * 0.014 + 0.042, 0.052, 0.14);

    // 1. Anodized Aluminum Main LED Body + Top Cooling Fins
    const housingGroup = new THREE.Group();
    housingGroup.name = 'LEDBarHousing';
    housingGroup.position.set(0, barY, 0);

    const bodyMesh = new THREE.Mesh(
      new THREE.BoxGeometry(barWidth, barThick, barDepth),
      this.aluminumMat
    );
    bodyMesh.castShadow = false;
    bodyMesh.raycast = () => {};
    housingGroup.add(bodyMesh);

    // Longitudinal heatsink fins on top face
    const finCount = 7;
    const finH = barThick * 0.28;
    const finThick = Math.max(0.008, barDepth * 0.032);
    for (let i = 0; i < finCount; i++) {
      const fz = -barDepth * 0.38 + (barDepth * 0.76 * i) / (finCount - 1);
      const fin = new THREE.Mesh(
        new THREE.BoxGeometry(barWidth * 0.96, finH, finThick),
        this.aluminumMat
      );
      fin.position.set(0, barThick * 0.5 + finH * 0.5, fz);
      fin.raycast = () => {};
      housingGroup.add(fin);
    }

    // Glowing underside WRGB diffuser panel (generous clearance below housing underside)
    const diffuser = new THREE.Mesh(
      new THREE.PlaneGeometry(barWidth * 0.94, barDepth * 0.82),
      this.diffuserMat
    );
    diffuser.rotation.x = Math.PI * 0.5;
    diffuser.position.set(0, -barThick * 0.5 - 0.003, 0);
    diffuser.raycast = () => {};
    housingGroup.add(diffuser);

    // Crisp WRGB micro-LED strip lines cleanly separated below the diffuser
    for (let r = 0; r < 3; r++) {
      const rz = (r - 1) * barDepth * 0.23;
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(barWidth * 0.9, Math.max(0.012, barDepth * 0.035)),
        this.diodeMats[r]
      );
      strip.rotation.x = Math.PI * 0.5;
      strip.position.set(0, -barThick * 0.5 - 0.006, rz);
      strip.raycast = () => {};
      housingGroup.add(strip);
    }

    this.hardwareGroup.add(housingGroup);

    // 2. Left & Right U-Saddle Rim Brackets + Continuous Bent Stainless-Steel Suspension Stands
    const rodRadius = THREE.MathUtils.clamp(W * 0.0035 + 0.011, 0.013, 0.03);
    const standZOffsets = [-barDepth * 0.28, barDepth * 0.28];
    const jawThick = Math.max(0.014, t * 0.34);
    const topPlateH = Math.max(0.016, t * 0.32);
    const outerJawH = Math.max(0.11, Math.min(0.22, H * 0.075));
    // Inner lip stays strictly above maxWaterY (0.88 * H + wave meniscus) on all tank presets!
    const innerLipH = Math.max(0.045, Math.min(0.11, H * 0.065));
    const clampD = barDepth * 0.76;

    for (const sideSign of [-1, 1]) {
      // Side glass slab occupies X in [W/2 + eps, W/2 + t + eps] (multiplied by sideSign)
      const innerGlassX = sideSign * (W * 0.5 + eps);
      const centerGlassX = sideSign * (W * 0.5 + t * 0.5 + eps);
      const outerGlassX = sideSign * (W * 0.5 + t + eps);
      const barEndX = sideSign * (barWidth * 0.5);

      // U-Saddle Top Bridge resting cleanly on top of side glass rim (y = H)
      const saddleSpanX = t + jawThick * 2 + 0.004;
      const topBridge = new THREE.Mesh(
        new THREE.BoxGeometry(saddleSpanX, topPlateH, clampD),
        this.clampMat
      );
      topBridge.position.set(centerGlassX, H + topPlateH * 0.5 + 0.001, 0);
      topBridge.renderOrder = 47;
      topBridge.raycast = () => {};
      this.hardwareGroup.add(topBridge);

      // Outer Acrylic Jaw (outside outerGlassX)
      const outerJawX = outerGlassX + sideSign * (jawThick * 0.5 + 0.0015);
      const outerJaw = new THREE.Mesh(
        new THREE.BoxGeometry(jawThick, outerJawH, clampD),
        this.clampMat
      );
      outerJaw.position.set(outerJawX, H - outerJawH * 0.5 + 0.001, 0);
      outerJaw.renderOrder = 47;
      outerJaw.raycast = () => {};
      this.hardwareGroup.add(outerJaw);

      // Slim Inner Acrylic Lip (inside innerGlassX, well above water surface)
      const innerJawX = innerGlassX - sideSign * (jawThick * 0.45 + 0.0015);
      const innerJaw = new THREE.Mesh(
        new THREE.BoxGeometry(jawThick * 0.9, innerLipH, clampD),
        this.clampMat
      );
      innerJaw.position.set(innerJawX, H - innerLipH * 0.5 + 0.001, 0);
      innerJaw.renderOrder = 47;
      innerJaw.raycast = () => {};
      this.hardwareGroup.add(innerJaw);

      // Two brushed stainless thumbscrews on the outer jaw
      for (const zOff of standZOffsets) {
        const screwLen = jawThick * 1.35;
        const screw = new THREE.Mesh(
          new THREE.CylinderGeometry(rodRadius * 0.95, rodRadius * 0.95, screwLen, 10),
          this.steelMat
        );
        screw.rotation.z = Math.PI * 0.5;
        screw.position.set(
          outerJawX + sideSign * (screwLen * 0.35),
          H - outerJawH * 0.55,
          zOff
        );
        screw.raycast = () => {};
        this.hardwareGroup.add(screw);
      }

      // Pair of continuous bent stainless-steel L-arch suspension rods + housing end-collars
      const baseTopY = H + topPlateH + 0.001;
      const horizSpan = Math.abs(centerGlassX - barEndX);
      const bendR = Math.min(suspH * 0.32, Math.max(0.025, horizSpan * 0.55), 0.14);

      for (const zOff of standZOffsets) {
        const p0 = new THREE.Vector3(centerGlassX, baseTopY, zOff);
        const p1 = new THREE.Vector3(centerGlassX, Math.max(baseTopY + 0.02, barY - bendR), zOff);
        const pCorner = new THREE.Vector3(centerGlassX, barY, zOff);
        const p2 = new THREE.Vector3(
          centerGlassX - sideSign * Math.min(horizSpan * 0.85, bendR),
          barY,
          zOff
        );
        const p3 = new THREE.Vector3(barEndX - sideSign * 0.004, barY, zOff);

        const path = new THREE.CurvePath<THREE.Vector3>();
        path.add(new THREE.LineCurve3(p0, p1));
        path.add(new THREE.QuadraticBezierCurve3(p1, pCorner, p2));
        if (p2.distanceTo(p3) > 0.002) {
          path.add(new THREE.LineCurve3(p2, p3));
        }

        const legTube = new THREE.Mesh(
          new THREE.TubeGeometry(path, 16, rodRadius, 10, false),
          this.steelMat
        );
        legTube.raycast = () => {};
        this.hardwareGroup.add(legTube);

        // Machined stainless mounting collar where rod enters LED housing side
        const collar = new THREE.Mesh(
          new THREE.CylinderGeometry(rodRadius * 1.45, rodRadius * 1.45, 0.018, 12),
          this.steelMat
        );
        collar.rotation.z = Math.PI * 0.5;
        collar.position.set(barEndX + sideSign * 0.007, barY, zOff);
        collar.raycast = () => {};
        this.hardwareGroup.add(collar);
      }
    }

    // 3. Configure DirectionalLight shadow frustum tightly around exact tank cavity
    const lightPos = new THREE.Vector3(W * 0.06, barY + H * 0.65, D * 0.14);
    const targetPos = new THREE.Vector3(0, H * 0.25, 0);
    this.directionalLight.position.copy(lightPos);
    this.directionalLight.target.position.copy(targetPos);

    const viewMat = new THREE.Matrix4().lookAt(lightPos, targetPos, new THREE.Vector3(0, 1, 0));
    const invLightMat = new THREE.Matrix4()
      .compose(
        lightPos,
        new THREE.Quaternion().setFromRotationMatrix(viewMat),
        new THREE.Vector3(1, 1, 1)
      )
      .invert();

    const hx = W * 0.53 + 0.12;
    const hz = D * 0.53 + 0.12;
    const minY = -0.08;
    const maxY = H * 1.06;
    let minLX = Infinity;
    let maxLX = -Infinity;
    let minLY = Infinity;
    let maxLY = -Infinity;
    let minLZ = Infinity;
    let maxLZ = -Infinity;
    const corner = new THREE.Vector3();

    for (const cx of [-hx, hx]) {
      for (const cy of [minY, maxY]) {
        for (const cz of [-hz, hz]) {
          corner.set(cx, cy, cz).applyMatrix4(invLightMat);
          if (corner.x < minLX) minLX = corner.x;
          if (corner.x > maxLX) maxLX = corner.x;
          if (corner.y < minLY) minLY = corner.y;
          if (corner.y > maxLY) maxLY = corner.y;
          const distForward = -corner.z;
          if (distForward < minLZ) minLZ = distForward;
          if (distForward > maxLZ) maxLZ = distForward;
        }
      }
    }

    const cam = this.directionalLight.shadow.camera;
    cam.left = minLX - 0.1;
    cam.right = maxLX + 0.1;
    cam.bottom = minLY - 0.1;
    cam.top = maxLY + 0.1;
    cam.near = Math.max(0.15, minLZ - 0.4);
    cam.far = Math.max(cam.near + 1.0, maxLZ + 0.6);
    cam.updateProjectionMatrix();

    // 4. Build Underwater Volumetric Tyndall Light Shafts/Curtains beneath the WRGB bar
    this.tyndallUniformsList = [];
    const curtainConfigs = [
      { z: 0, tiltX: 0.04, widthScale: 0.88, botD: D * 0.8, freq: 5.2, weight: 1.0 },
      { z: -D * 0.16, tiltX: 0.08, widthScale: 0.82, botD: D * 0.56, freq: 6.8, weight: 0.75 },
      { z: D * 0.15, tiltX: -0.05, widthScale: 0.82, botD: D * 0.56, freq: 4.3, weight: 0.75 },
    ];

    for (const cc of curtainConfigs) {
      const coneGeom = new THREE.CylinderGeometry(0.48, 0.76, H * 0.96, 20, 1, true);
      const { material, uniforms } = createTyndallBeamMaterial(new THREE.Color(0xeafaff), cc.freq);
      uniforms.uHalfW.value = W * 0.5;
      uniforms.uHalfD.value = D * 0.5;
      this.tyndallUniformsList.push(uniforms);

      const mesh = new THREE.Mesh(coneGeom, material);
      mesh.position.set(0, H * 0.49, cc.z);
      mesh.rotation.x = cc.tiltX;
      mesh.scale.set(W * cc.widthScale, 1.0, cc.botD);
      mesh.userData.weight = cc.weight;
      mesh.renderOrder = 25;
      mesh.raycast = () => {};
      this.tyndallGroup.add(mesh);
    }

    this.applyLightState(spec, config, new THREE.Color(config.colorHex), 0, 0, 1.0);
  }

  public applyLightState(
    spec: TankSpec,
    config: MainLightConfig,
    effectiveColor: THREE.Color,
    waterSurfaceY: number,
    elapsed: number,
    tyndallIntensity: number
  ): void {
    const active = config.enabled && config.intensity > 0.001;
    const brightness = active ? config.intensity : 0;

    this.directionalLight.visible = active;
    this.directionalLight.color.copy(effectiveColor);
    this.directionalLight.intensity = brightness * 2.15;
    this.directionalLight.position.y =
      spec.height + Math.max(0.25, config.fixtureHeight) + spec.height * 0.65;

    this.fillLight.color.copy(effectiveColor).lerp(new THREE.Color(0xdff4ff), 0.35);
    this.fillLight.intensity = active ? 0.32 + brightness * 0.28 : 0.14;

    if (active) {
      this.diffuserMat.color.copy(effectiveColor);
      this.diffuserMat.emissive.copy(effectiveColor);
      this.diffuserMat.emissiveIntensity = 0.8 + brightness * 1.45;
      for (const m of this.diodeMats) m.visible = true;
    } else {
      this.diffuserMat.color.setHex(0x2a2f36);
      this.diffuserMat.emissive.setHex(0x000000);
      this.diffuserMat.emissiveIntensity = 0;
      for (const m of this.diodeMats) m.visible = false;
    }

    const baseTyndallAlpha =
      active && waterSurfaceY > 0.08
        ? THREE.MathUtils.clamp(brightness * 0.075 * tyndallIntensity, 0, 0.22)
        : 0;

    this.tyndallGroup.visible = baseTyndallAlpha > 0.001;
    this.tyndallGroup.children.forEach((child, idx) => {
      const u = this.tyndallUniformsList[idx];
      if (!u) return;
      const weight = (child.userData.weight as number) || 1.0;
      u.uTime.value = elapsed;
      u.uColor.value.copy(effectiveColor);
      u.uWaterSurfaceY.value = waterSurfaceY;
      u.uIntensity.value = baseTyndallAlpha * weight;
    });
  }

  public dispose(): void {
    this.disposeHardwareGeometries();
    this.aluminumMat.dispose();
    this.steelMat.dispose();
    this.clampMat.dispose();
    this.diffuserMat.dispose();
    for (const m of this.diodeMats) m.dispose();
  }

  private disposeHardwareGeometries(): void {
    this.hardwareGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        obj.geometry.dispose();
      }
    });
    this.hardwareGroup.clear();

    this.tyndallGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material instanceof THREE.Material) obj.material.dispose();
      }
    });
    this.tyndallGroup.clear();
    this.tyndallUniformsList = [];
  }
}

const BASE_HEAD_RADIUS = 0.082;
const BASE_YOKE_RADIUS = BASE_HEAD_RADIUS * 1.24;

/**
 * Single Clip-on 3D Mini Gooseneck / Gimbal Aquascape Spotlight instance:
 * - U-saddle rim clip straddling glass rim + curved anodized gooseneck connecting
 *   seamlessly into the top swivel ball joint of an articulated U-yoke + glowing TIR lens
 * - Proportional hardware scaling for nano (15/30) through flagship (160) tanks
 * - THREE.SpotLight + matching water-clipped 3D Volumetric Tyndall Light Cone
 */
export class SpotlightInstance3D {
  public config: SpotlightConfig;
  public readonly group: THREE.Group;
  public readonly spotLight: THREE.SpotLight;
  public readonly headWorldPos = new THREE.Vector3();
  public readonly targetWorldPos = new THREE.Vector3();

  private clampGroup: THREE.Group;
  private gimbalHeadGroup: THREE.Group;
  private lensMat: THREE.MeshStandardMaterial;
  private bodyMat: THREE.MeshStandardMaterial;
  private metalAccentMat: THREE.MeshStandardMaterial;

  private coneMesh: THREE.Mesh;
  private coneGeom: THREE.CylinderGeometry;
  private coneUniforms: TyndallBeamUniforms;

  constructor(config: SpotlightConfig, spec: TankSpec, castShadow: boolean) {
    this.config = { ...config };
    this.group = new THREE.Group();
    this.group.name = `Spotlight_${config.id}`;

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1e2229,
      roughness: 0.36,
      metalness: 0.85,
    });

    this.metalAccentMat = new THREE.MeshStandardMaterial({
      color: 0x9aa5b4,
      roughness: 0.24,
      metalness: 0.92,
    });

    this.lensMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(config.colorHex),
      emissiveIntensity: 2.0,
      roughness: 0.15,
      metalness: 0.1,
    });

    // 1. Rim U-Saddle Clamp + Gooseneck tube
    this.clampGroup = new THREE.Group();
    this.group.add(this.clampGroup);

    // 2. Articulated Finned Gimbal Spotlight Head + Upward U-Yoke & Top Swivel Ball
    this.gimbalHeadGroup = new THREE.Group();
    this.buildGimbalHeadGeometry();
    this.group.add(this.gimbalHeadGroup);

    // 3. Three.js SpotLight
    this.spotLight = new THREE.SpotLight(
      new THREE.Color(config.colorHex),
      config.intensity * 3.2,
      0,
      THREE.MathUtils.degToRad(THREE.MathUtils.clamp(config.coneAngleDeg * 0.5, 6, 50)),
      0.58,
      1.15
    );
    this.spotLight.castShadow = castShadow;
    if (castShadow) {
      this.spotLight.shadow.mapSize.set(1024, 1024);
      this.spotLight.shadow.bias = -0.0005;
      this.spotLight.shadow.normalBias = 0.015;
    }
    this.group.add(this.spotLight);
    this.group.add(this.spotLight.target);

    // 4. Matching Volumetric Tyndall Light Cone
    this.coneGeom = new THREE.CylinderGeometry(0.055, 1.0, 1.0, 20, 1, true);
    this.coneGeom.translate(0, -0.5, 0);
    this.coneGeom.rotateX(-Math.PI * 0.5);

    const { material, uniforms } = createTyndallBeamMaterial(
      new THREE.Color(config.colorHex),
      6.4
    );
    this.coneUniforms = uniforms;
    this.coneMesh = new THREE.Mesh(this.coneGeom, material);
    this.coneMesh.name = `SpotlightTyndallCone_${config.id}`;
    this.coneMesh.renderOrder = 26;
    this.coneMesh.raycast = () => {};
    this.group.add(this.coneMesh);

    this.syncGeometryAndLight(spec);
  }

  public setShadowEnabled(enabled: boolean): void {
    if (this.spotLight.castShadow === enabled) return;
    this.spotLight.castShadow = enabled;
    if (enabled) {
      this.spotLight.shadow.mapSize.set(1024, 1024);
      this.spotLight.shadow.bias = -0.0005;
      this.spotLight.shadow.normalBias = 0.015;
    }
  }

  public syncGeometryAndLight(spec: TankSpec): void {
    const { width: W, height: H, depth: D, glassThickness: t } = spec;
    const halfW = W * 0.5;
    const halfD = D * 0.5;
    const eps = 0.002;

    // Scale spotlight hardware proportionally so 15/30 nano tanks stay sleek & balanced
    const spotScale = THREE.MathUtils.clamp(Math.min(W, H) * 0.27, 0.46, 1.04);

    // Clamp mountX onto tank rim width safely clear of side corner joints
    const rimMargin = Math.min(halfW * 0.35, Math.max(0.09, t * 1.8));
    const mountX = THREE.MathUtils.clamp(this.config.mountX, -halfW + rimMargin, halfW - rimMargin);
    const defaultBackRimZ = -halfD - t * 0.5 - eps;
    const mountZ =
      this.config.mountZ !== undefined
        ? THREE.MathUtils.clamp(this.config.mountZ, -halfD - t - eps, halfD + t + eps)
        : defaultBackRimZ;

    // Gooseneck arches upward & slightly inward over the water cavity
    const liftY = THREE.MathUtils.clamp(H * 0.24, 0.34, 1.12);
    const inwardZ = mountZ <= 0 ? Math.min(D * 0.16, 0.52) : -Math.min(D * 0.16, 0.52);
    this.headWorldPos.set(mountX, H + liftY, mountZ + inwardZ);

    // Resolve target world position onto floor/mid-depth
    const targetY = H * 0.12;
    const tx = THREE.MathUtils.clamp(this.config.targetX, -halfW * 1.1, halfW * 1.1);
    const tz = THREE.MathUtils.clamp(this.config.targetZ, -halfD * 1.1, halfD * 1.1);
    this.targetWorldPos.set(tx, targetY, tz);

    // Position, scale & aim 3D gimbal spotlight head FIRST so we can read exact world
    // coordinates of its top U-yoke swivel socket for a seamless zero-pierce gooseneck join!
    this.gimbalHeadGroup.position.copy(this.headWorldPos);
    this.gimbalHeadGroup.scale.setScalar(spotScale);
    this.gimbalHeadGroup.up.set(0, 1, 0);
    this.gimbalHeadGroup.lookAt(this.targetWorldPos);
    this.gimbalHeadGroup.updateMatrix();

    const swivelLocal = new THREE.Vector3(0, BASE_YOKE_RADIUS + 0.022, 0);
    const swivelWorld = swivelLocal.clone().applyMatrix4(this.gimbalHeadGroup.matrix);
    const swivelUpDir = new THREE.Vector3(0, 1, 0)
      .transformDirection(this.gimbalHeadGroup.matrix)
      .normalize();

    this.rebuildClampAndGooseneck(
      new THREE.Vector3(mountX, H, mountZ),
      swivelWorld,
      swivelUpDir,
      H,
      t,
      spotScale,
      mountZ <= 0 ? -1 : 1
    );

    // Configure THREE.SpotLight originating from optical lens face
    const lensOffset = 0.088 * spotScale;
    const aimDir = new THREE.Vector3().subVectors(this.targetWorldPos, this.headWorldPos).normalize();
    const lensWorldPos = this.headWorldPos.clone().addScaledVector(aimDir, lensOffset);

    const col = new THREE.Color(this.config.colorHex || '#fff4e0');
    const halfAngleRad = THREE.MathUtils.degToRad(
      THREE.MathUtils.clamp(this.config.coneAngleDeg * 0.5, 6, 52)
    );
    const active = this.config.enabled && this.config.intensity > 0.001;

    this.spotLight.visible = active;
    this.spotLight.color.copy(col);
    this.spotLight.intensity = active ? this.config.intensity * 4.2 : 0;
    this.spotLight.angle = halfAngleRad;
    this.spotLight.distance = Math.max(W, H, D) * 3.2;
    this.spotLight.position.copy(lensWorldPos);
    this.spotLight.target.position.copy(this.targetWorldPos);

    if (this.spotLight.castShadow) {
      this.spotLight.shadow.camera.near = 0.18;
      this.spotLight.shadow.camera.far = Math.max(W, H, D) * 2.6;
      this.spotLight.shadow.camera.updateProjectionMatrix();
    }

    // Lens emissive feedback
    this.lensMat.color.copy(active ? col : new THREE.Color(0x22262c));
    this.lensMat.emissive.copy(active ? col : new THREE.Color(0x000000));
    this.lensMat.emissiveIntensity = active ? 1.2 + this.config.intensity * 0.9 : 0;

    // Aim & scale volumetric Tyndall cone from lens face through target to tank floor
    const beamVec = new THREE.Vector3().subVectors(this.targetWorldPos, lensWorldPos);
    const distToTarget = Math.max(0.25, beamVec.length());
    const fullConeLen = distToTarget * 1.45;
    const endRadius = Math.tan(halfAngleRad) * fullConeLen;

    this.coneMesh.position.copy(lensWorldPos);
    this.coneMesh.lookAt(this.targetWorldPos);
    this.coneMesh.scale.set(endRadius, endRadius, fullConeLen);

    this.coneUniforms.uHalfW.value = halfW;
    this.coneUniforms.uHalfD.value = halfD;
    this.coneUniforms.uColor.value.copy(col);
  }

  public updateFrame(waterSurfaceY: number, elapsed: number, tyndallIntensity: number): void {
    const active =
      this.config.enabled &&
      this.config.intensity > 0.001 &&
      waterSurfaceY > 0.08 &&
      tyndallIntensity > 0.005;

    this.coneMesh.visible = active;
    if (!active) {
      this.coneUniforms.uIntensity.value = 0;
      return;
    }

    this.coneUniforms.uTime.value = elapsed;
    this.coneUniforms.uWaterSurfaceY.value = waterSurfaceY;
    this.coneUniforms.uIntensity.value = THREE.MathUtils.clamp(
      this.config.intensity * 0.13 * tyndallIntensity,
      0,
      0.34
    );
  }

  public dispose(): void {
    this.clampGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.gimbalHeadGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.coneGeom.dispose();
    if (this.coneMesh.material instanceof THREE.Material) {
      this.coneMesh.material.dispose();
    }
    this.bodyMat.dispose();
    this.metalAccentMat.dispose();
    this.lensMat.dispose();
  }

  private buildGimbalHeadGeometry(): void {
    // Cylindrical Kessil-style anodized spotlight head oriented along +Z (for lookAt)
    const headRadius = BASE_HEAD_RADIUS;
    const headLen = 0.165;

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(headRadius * 0.9, headRadius, headLen, 18),
      this.bodyMat
    );
    barrel.rotation.x = Math.PI * 0.5;
    barrel.raycast = () => {};
    this.gimbalHeadGroup.add(barrel);

    // Rear endcap bevel disc (-Z)
    const rearCap = new THREE.Mesh(
      new THREE.CylinderGeometry(headRadius * 0.72, headRadius * 0.88, 0.018, 18),
      this.bodyMat
    );
    rearCap.rotation.x = Math.PI * 0.5;
    rearCap.position.z = -headLen * 0.5 - 0.009;
    rearCap.raycast = () => {};
    this.gimbalHeadGroup.add(rearCap);

    // Radial heatsink cooling rings
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(headRadius * 1.07, headRadius * 1.07, 0.013, 18),
        this.bodyMat
      );
      ring.rotation.x = Math.PI * 0.5;
      ring.position.z = -0.042 + i * 0.032;
      ring.raycast = () => {};
      this.gimbalHeadGroup.add(ring);
    }

    // U-shaped gimbal yoke bracket arching OVER +Y in XY plane (0..PI) gripping barrel sides
    const yoke = new THREE.Mesh(
      new THREE.TorusGeometry(BASE_YOKE_RADIUS, 0.013, 8, 16, Math.PI),
      this.bodyMat
    );
    yoke.raycast = () => {};
    this.gimbalHeadGroup.add(yoke);

    // Left & right metallic trunnion pivot pins connecting U-yoke ends into barrel sides
    const pinSpan = BASE_YOKE_RADIUS * 2.04;
    const trunnionPin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, pinSpan, 10),
      this.metalAccentMat
    );
    trunnionPin.rotation.z = Math.PI * 0.5;
    trunnionPin.raycast = () => {};
    this.gimbalHeadGroup.add(trunnionPin);

    // Top machined swivel ball-joint socket at apex of U-yoke (0, BASE_YOKE_RADIUS + 0.02, 0)
    const swivelStem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.02, 0.026, 10),
      this.metalAccentMat
    );
    swivelStem.position.set(0, BASE_YOKE_RADIUS + 0.012, 0);
    swivelStem.raycast = () => {};
    this.gimbalHeadGroup.add(swivelStem);

    const swivelBall = new THREE.Mesh(
      new THREE.SphereGeometry(0.021, 12, 10),
      this.metalAccentMat
    );
    swivelBall.position.set(0, BASE_YOKE_RADIUS + 0.024, 0);
    swivelBall.raycast = () => {};
    this.gimbalHeadGroup.add(swivelBall);

    // Front glowing TIR optical lens (+Z end, generous offset to prevent Z-fighting)
    const lens = new THREE.Mesh(new THREE.CircleGeometry(headRadius * 0.82, 18), this.lensMat);
    lens.position.z = headLen * 0.5 + 0.003;
    lens.raycast = () => {};
    this.gimbalHeadGroup.add(lens);
  }

  private rebuildClampAndGooseneck(
    rimPos: THREE.Vector3,
    swivelPos: THREE.Vector3,
    swivelUpDir: THREE.Vector3,
    tankHeight: number,
    glassThickness: number,
    spotScale: number,
    outwardZSign: number
  ): void {
    this.clampGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.clampGroup.clear();

    // U-Saddle Rim Clip straddling the glass rim cleanly (zero intersection through glass/water)
    const clipW = Math.max(0.075, 0.125 * spotScale);
    const jawThick = Math.max(0.014, glassThickness * 0.35);
    const topBridgeH = Math.max(0.018, 0.024 * spotScale);
    const outerJawH = Math.max(0.08, Math.min(0.16 * spotScale, tankHeight * 0.08));
    const innerLipH = Math.max(0.04, Math.min(0.095 * spotScale, tankHeight * 0.06));
    const saddleDepth = glassThickness + jawThick * 2 + 0.004;

    const topBridge = new THREE.Mesh(
      new THREE.BoxGeometry(clipW, topBridgeH, saddleDepth),
      this.bodyMat
    );
    topBridge.position.set(rimPos.x, rimPos.y + topBridgeH * 0.5 + 0.001, rimPos.z);
    topBridge.raycast = () => {};
    this.clampGroup.add(topBridge);

    const outerJawZ = rimPos.z + outwardZSign * (glassThickness * 0.5 + jawThick * 0.5 + 0.0015);
    const outerJaw = new THREE.Mesh(
      new THREE.BoxGeometry(clipW, outerJawH, jawThick),
      this.bodyMat
    );
    outerJaw.position.set(rimPos.x, rimPos.y - outerJawH * 0.5 + 0.001, outerJawZ);
    outerJaw.raycast = () => {};
    this.clampGroup.add(outerJaw);

    const innerJawZ = rimPos.z - outwardZSign * (glassThickness * 0.5 + jawThick * 0.45 + 0.0015);
    const innerJaw = new THREE.Mesh(
      new THREE.BoxGeometry(clipW, innerLipH, jawThick * 0.9),
      this.bodyMat
    );
    innerJaw.position.set(rimPos.x, rimPos.y - innerLipH * 0.5 + 0.001, innerJawZ);
    innerJaw.raycast = () => {};
    this.clampGroup.add(innerJaw);

    // Metallic clamping thumbscrew on the outside jaw
    const screwLen = jawThick * 1.6;
    const screw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.017 * spotScale, 0.017 * spotScale, screwLen, 10),
      this.metalAccentMat
    );
    screw.rotation.x = Math.PI * 0.5;
    screw.position.set(
      rimPos.x,
      rimPos.y - outerJawH * 0.52,
      outerJawZ + outwardZSign * (screwLen * 0.35)
    );
    screw.raycast = () => {};
    this.clampGroup.add(screw);

    // Base collar on top of the rim saddle
    const baseTopY = rimPos.y + topBridgeH + 0.001;
    const tubeRadius = Math.max(0.011, 0.018 * spotScale);
    const baseCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(tubeRadius * 1.5, tubeRadius * 1.65, 0.022 * spotScale, 10),
      this.metalAccentMat
    );
    baseCollar.position.set(rimPos.x, baseTopY + 0.01 * spotScale, rimPos.z);
    baseCollar.raycast = () => {};
    this.clampGroup.add(baseCollar);

    // Smooth curved gooseneck TubeGeometry arching cleanly into the yoke's top swivel ball
    const startPos = new THREE.Vector3(rimPos.x, baseTopY + 0.015 * spotScale, rimPos.z);
    const archPeakY = Math.max(startPos.y + 0.14 * spotScale, swivelPos.y + 0.08 * spotScale);
    const mid1 = new THREE.Vector3(
      rimPos.x,
      THREE.MathUtils.lerp(startPos.y, archPeakY, 0.72),
      rimPos.z
    );
    const mid2 = new THREE.Vector3(
      swivelPos.x + swivelUpDir.x * (0.045 * spotScale),
      Math.max(archPeakY, swivelPos.y + swivelUpDir.y * (0.055 * spotScale)),
      THREE.MathUtils.lerp(rimPos.z, swivelPos.z, 0.65) + swivelUpDir.z * (0.045 * spotScale)
    );
    const curve = new THREE.CatmullRomCurve3([startPos, mid1, mid2, swivelPos]);
    const tubeGeom = new THREE.TubeGeometry(curve, 16, tubeRadius, 9, false);
    const gooseneckMesh = new THREE.Mesh(tubeGeom, this.bodyMat);
    gooseneckMesh.raycast = () => {};
    this.clampGroup.add(gooseneckMesh);
  }
}
