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
 * stainless-steel side stands that automatically scales to any tank width W.
 * Includes soft underwater volumetric Tyndall light curtains beneath the fixture.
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

    // Subtle W-R-G-B LED emitter accent rows
    this.diodeMats = [
      new THREE.MeshBasicMaterial({ color: 0xff5e7e }),
      new THREE.MeshBasicMaterial({ color: 0x6dff9e }),
      new THREE.MeshBasicMaterial({ color: 0x5cc8ff }),
    ];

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

    // Scale LED bar proportionally to tank dimensions
    const barWidth = Math.max(1.1, W * 0.9);
    const barDepth = THREE.MathUtils.clamp(D * 0.34, 0.42, 1.55);
    const barThick = THREE.MathUtils.clamp(W * 0.014 + 0.045, 0.055, 0.14);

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

    // Glowing underside WRGB diffuser panel
    const diffuser = new THREE.Mesh(
      new THREE.PlaneGeometry(barWidth * 0.94, barDepth * 0.82),
      this.diffuserMat
    );
    diffuser.rotation.x = Math.PI * 0.5;
    diffuser.position.set(0, -barThick * 0.5 - 0.002, 0);
    diffuser.raycast = () => {};
    housingGroup.add(diffuser);

    // Crisp WRGB micro-LED strip lines across the diffuser
    for (let r = 0; r < 3; r++) {
      const rz = (r - 1) * barDepth * 0.23;
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(barWidth * 0.9, Math.max(0.012, barDepth * 0.035)),
        this.diodeMats[r]
      );
      strip.rotation.x = Math.PI * 0.5;
      strip.position.set(0, -barThick * 0.5 - 0.004, rz);
      strip.raycast = () => {};
      housingGroup.add(strip);
    }

    this.hardwareGroup.add(housingGroup);

    // 2. Left & Right Stainless-Steel Side Suspension Stands + Rim Clamps
    const rodRadius = THREE.MathUtils.clamp(W * 0.0035 + 0.012, 0.014, 0.032);
    const rimXLeft = -W * 0.5 - t * 0.5;
    const rimXRight = W * 0.5 + t * 0.5;
    const standZOffsets = [-barDepth * 0.28, barDepth * 0.28];

    for (const sideSign of [-1, 1]) {
      const rimX = sideSign < 0 ? rimXLeft : rimXRight;
      const barEndX = sideSign * (barWidth * 0.5);

      // Acrylic/metallic rim bracket gripping the side glass top edge at y = H
      const clampW = t * 2.3;
      const clampH = Math.max(0.12, t * 2.2);
      const clampD = barDepth * 0.78;
      const clampMesh = new THREE.Mesh(
        new THREE.BoxGeometry(clampW, clampH, clampD),
        this.clampMat
      );
      clampMesh.position.set(rimX, H - clampH * 0.32, 0);
      clampMesh.raycast = () => {};
      this.hardwareGroup.add(clampMesh);

      // Pair of bent stainless steel suspension rods
      for (const zOff of standZOffsets) {
        const vertMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(rodRadius, rodRadius, suspH + 0.04, 12),
          this.steelMat
        );
        vertMesh.position.set(rimX, H + suspH * 0.5, zOff);
        vertMesh.raycast = () => {};
        this.hardwareGroup.add(vertMesh);

        const horizSpan = Math.abs(rimX - barEndX);
        if (horizSpan > 0.005) {
          const horizMesh = new THREE.Mesh(
            new THREE.CylinderGeometry(rodRadius, rodRadius, horizSpan + rodRadius * 2, 12),
            this.steelMat
          );
          horizMesh.rotation.z = Math.PI * 0.5;
          horizMesh.position.set((rimX + barEndX) * 0.5, barY, zOff);
          horizMesh.raycast = () => {};
          this.hardwareGroup.add(horizMesh);
        }
      }
    }

    // 3. Configure DirectionalLight shadow frustum tightly around exact tank cavity
    const lightPos = new THREE.Vector3(W * 0.06, barY + H * 0.65, D * 0.14);
    const targetPos = new THREE.Vector3(0, H * 0.25, 0);
    this.directionalLight.position.copy(lightPos);
    this.directionalLight.target.position.copy(targetPos);

    const viewMat = new THREE.Matrix4().lookAt(lightPos, targetPos, new THREE.Vector3(0, 1, 0));
    const invLightMat = new THREE.Matrix4()
      .compose(lightPos, new THREE.Quaternion().setFromRotationMatrix(viewMat), new THREE.Vector3(1, 1, 1))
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
          // In camera space -Z is forward distance from light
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
    // Crossed & layered soft translucent volumetric curtains + wide frustum shaft inside water
    this.tyndallUniformsList = [];
    const curtainConfigs = [
      { z: 0, tiltX: 0.04, widthScale: 0.88, topD: barDepth * 0.65, botD: D * 0.82, freq: 5.2, weight: 1.0 },
      { z: -D * 0.16, tiltX: 0.08, widthScale: 0.82, topD: barDepth * 0.45, botD: D * 0.58, freq: 6.8, weight: 0.75 },
      { z: D * 0.15, tiltX: -0.05, widthScale: 0.82, topD: barDepth * 0.45, botD: D * 0.58, freq: 4.3, weight: 0.75 },
    ];

    for (const cc of curtainConfigs) {
      // Open-ended soft frustum cone stretched along X to match linear WRGB LED bar!
      const coneGeom = new THREE.CylinderGeometry(0.5, 0.78, H, 20, 1, true);
      const { material, uniforms } = createTyndallBeamMaterial(new THREE.Color(0xeafaff), cc.freq);
      uniforms.uHalfW.value = W * 0.5;
      uniforms.uHalfD.value = D * 0.5;
      this.tyndallUniformsList.push(uniforms);

      const mesh = new THREE.Mesh(coneGeom, material);
      mesh.position.set(0, H * 0.48, cc.z);
      mesh.rotation.x = cc.tiltX;
      mesh.scale.set(W * cc.widthScale, 1.05, cc.botD);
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
    // Physical directional light intensity calibrated for ACESFilmicToneMapping
    this.directionalLight.intensity = brightness * 2.15;
    this.directionalLight.position.y = spec.height + Math.max(0.25, config.fixtureHeight) + spec.height * 0.65;

    this.fillLight.color.copy(effectiveColor).lerp(new THREE.Color(0xdff4ff), 0.35);
    this.fillLight.intensity = active ? 0.32 + brightness * 0.28 : 0.14;

    // Update 3D LED diffuser glow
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

    // Update underwater volumetric Tyndall curtains (~0.07..0.13 range at normal WRGB intensity)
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

/**
 * Single Clip-on 3D Mini Gooseneck / Gimbal Aquascape Spotlight instance:
 * - Rim clamp + curved anodized gooseneck + articulated finned gimbal head + glowing lens
 * - THREE.SpotLight with soft penumbra (optional shadow map capped safely across pool)
 * - Matching 3D Volumetric Tyndall Light Cone clipped smoothly inside the water volume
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
  private gooseneckMesh: THREE.Mesh | null = null;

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

    this.lensMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(config.colorHex),
      emissiveIntensity: 2.0,
      roughness: 0.15,
      metalness: 0.1,
    });

    // 1. Rim Clamp + Gooseneck base
    this.clampGroup = new THREE.Group();
    this.group.add(this.clampGroup);

    // 2. Articulated Finned Gimbal Spotlight Head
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
    // Unit height cylinder shifted so top apex (vUv.y = 1) sits at local origin (0,0,0)
    // and cone extends along +Z so coneMesh.lookAt(targetWorldPos) aims it directly!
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

    // Clamp mountX onto tank width (interpret mountX in world coordinates;
    // clamp within [-halfW + 0.12, halfW - 0.12])
    const mountX = THREE.MathUtils.clamp(this.config.mountX, -halfW + 0.12, halfW - 0.12);
    const mountZ =
      this.config.mountZ !== undefined
        ? THREE.MathUtils.clamp(this.config.mountZ, -halfD - t, halfD + t)
        : -halfD - t * 0.5;

    // Gooseneck arches upward & slightly inward over the water cavity
    const liftY = THREE.MathUtils.clamp(H * 0.24, 0.38, 1.15);
    const inwardZ = mountZ < 0 ? Math.min(D * 0.16, 0.55) : -Math.min(D * 0.16, 0.55);
    this.headWorldPos.set(mountX, H + liftY, mountZ + inwardZ);

    // Rebuild rim clamp + smooth curved 3D TubeGeometry gooseneck from rim to head
    this.rebuildClampAndGooseneck(new THREE.Vector3(mountX, H, mountZ), this.headWorldPos, t);

    // Resolve target world position onto floor/mid-depth
    const targetY = H * 0.12;
    const tx = THREE.MathUtils.clamp(this.config.targetX, -halfW * 1.1, halfW * 1.1);
    const tz = THREE.MathUtils.clamp(this.config.targetZ, -halfD * 1.1, halfD * 1.1);
    this.targetWorldPos.set(tx, targetY, tz);

    // Position & aim 3D gimbal spotlight head
    this.gimbalHeadGroup.position.copy(this.headWorldPos);
    this.gimbalHeadGroup.lookAt(this.targetWorldPos);

    // Configure THREE.SpotLight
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
    this.spotLight.position.copy(this.headWorldPos);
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

    // Aim & scale volumetric Tyndall cone from head through target to tank bottom
    const beamVec = new THREE.Vector3().subVectors(this.targetWorldPos, this.headWorldPos);
    const distToTarget = Math.max(0.3, beamVec.length());
    const fullConeLen = distToTarget * 1.45;
    const endRadius = Math.tan(halfAngleRad) * fullConeLen;

    this.coneMesh.position.copy(this.headWorldPos);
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
    this.lensMat.dispose();
  }

  private buildGimbalHeadGeometry(): void {
    // Cylindrical Kessil-style anodized spotlight head oriented along +Z (for lookAt)
    const headRadius = 0.085;
    const headLen = 0.17;

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(headRadius * 0.9, headRadius, headLen, 20),
      this.bodyMat
    );
    barrel.rotation.x = Math.PI * 0.5;
    barrel.raycast = () => {};
    this.gimbalHeadGroup.add(barrel);

    // Radial heatsink cooling rings
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(headRadius * 1.07, headRadius * 1.07, 0.014, 20),
        this.bodyMat
      );
      ring.rotation.x = Math.PI * 0.5;
      ring.position.z = -0.045 + i * 0.032;
      ring.raycast = () => {};
      this.gimbalHeadGroup.add(ring);
    }

    // U-shaped gimbal yoke bracket around barrel
    const yoke = new THREE.Mesh(
      new THREE.TorusGeometry(headRadius * 1.18, 0.014, 8, 18, Math.PI),
      this.bodyMat
    );
    yoke.rotation.x = -Math.PI * 0.5;
    yoke.raycast = () => {};
    this.gimbalHeadGroup.add(yoke);

    // Front glowing TIR optical lens (+Z end)
    const lens = new THREE.Mesh(new THREE.CircleGeometry(headRadius * 0.82, 20), this.lensMat);
    lens.position.z = headLen * 0.5 + 0.002;
    lens.raycast = () => {};
    this.gimbalHeadGroup.add(lens);
  }

  private rebuildClampAndGooseneck(
    rimPos: THREE.Vector3,
    headPos: THREE.Vector3,
    glassThickness: number
  ): void {
    this.clampGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.clampGroup.clear();

    // Rim clip block
    const clipW = Math.max(0.11, glassThickness * 1.8);
    const clipH = Math.max(0.14, glassThickness * 2.2);
    const clipD = Math.max(0.11, glassThickness * 2.2);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(clipW, clipH, clipD), this.bodyMat);
    clip.position.set(rimPos.x, rimPos.y - clipH * 0.3, rimPos.z);
    clip.raycast = () => {};
    this.clampGroup.add(clip);

    // Thumbscrew detail
    const screw = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.022, 0.05, 10),
      this.bodyMat
    );
    screw.rotation.x = Math.PI * 0.5;
    screw.position.set(rimPos.x, rimPos.y - clipH * 0.38, rimPos.z - clipD * 0.55);
    screw.raycast = () => {};
    this.clampGroup.add(screw);

    // Curved flexible gooseneck tube arching cleanly from rimPos to headPos
    const mid1 = new THREE.Vector3(
      rimPos.x,
      rimPos.y + (headPos.y - rimPos.y) * 0.72,
      rimPos.z
    );
    const mid2 = new THREE.Vector3(
      THREE.MathUtils.lerp(rimPos.x, headPos.x, 0.55),
      headPos.y + 0.09,
      THREE.MathUtils.lerp(rimPos.z, headPos.z, 0.55)
    );
    const curve = new THREE.CatmullRomCurve3([rimPos, mid1, mid2, headPos]);
    const tubeGeom = new THREE.TubeGeometry(curve, 18, 0.019, 10, false);
    this.gooseneckMesh = new THREE.Mesh(tubeGeom, this.bodyMat);
    this.gooseneckMesh.raycast = () => {};
    this.clampGroup.add(this.gooseneckMesh);
  }
}
