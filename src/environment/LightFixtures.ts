import * as THREE from 'three';
import type { MainLightConfig, SpotlightConfig, TankSpec } from '../types/aquarium';
import {
  createSpotlightRayBladesMaterial,
  createSpotlightSurfacePatchMaterial,
  createSpotlightVolumetricConeMaterial,
  createTyndallBeamMaterial,
  type SpotlightSurfacePatchUniforms,
  type SpotlightVolumetricUniforms,
  type TyndallBeamUniforms,
} from './WaterShaders';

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

let cachedLensHaloTex: THREE.CanvasTexture | null = null;

/**
 * Creates a shared silky radial optical bloom corona texture for spotlight TIR lenses.
 */
function getSharedLensHaloTexture(): THREE.CanvasTexture {
  if (cachedLensHaloTex) return cachedLensHaloTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.22, 'rgba(255, 252, 245, 0.72)');
    grad.addColorStop(0.52, 'rgba(240, 248, 255, 0.22)');
    grad.addColorStop(1.0, 'rgba(240, 248, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedLensHaloTex = tex;
  return tex;
}

/**
 * Builds a closed watertight TubeGeometry with outward-facing end-cap discs at both
 * `u = 0` and `u = 1` so bent suspension rods and spotlight goosenecks have ZERO
 * open hollow pipe holes even when viewed through translucent acrylic brackets!
 */
function createCappedTubeGeometry(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegments: number,
  radius: number,
  radialSegments: number
): THREE.BufferGeometry {
  const base = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  const nonIndexed = base.index ? base.toNonIndexed() : base;
  base.dispose();

  const srcPos = nonIndexed.getAttribute('position') as THREE.BufferAttribute;
  const srcNorm = nonIndexed.getAttribute('normal') as THREE.BufferAttribute;
  const srcUv = nonIndexed.getAttribute('uv') as THREE.BufferAttribute;

  // Generate start (t=0) and end (t=1) cap rings from Frenet frames
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const capPositions: number[] = [];
  const capNormals: number[] = [];
  const capUvs: number[] = [];

  const appendCap = (segIdx: number, tVal: number, flipNormal: boolean) => {
    const center = curve.getPointAt(tVal);
    const N = frames.normals[segIdx];
    const B = frames.binormals[segIdx];
    const T = frames.tangents[segIdx].clone().multiplyScalar(flipNormal ? -1 : 1).normalize();

    const ring: THREE.Vector3[] = [];
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = -Math.cos(v);
      const pt = new THREE.Vector3(
        center.x + radius * (cos * N.x + sin * B.x),
        center.y + radius * (cos * N.y + sin * B.y),
        center.z + radius * (cos * N.z + sin * B.z)
      );
      ring.push(pt);
    }

    for (let j = 0; j < radialSegments; j++) {
      const pA = flipNormal ? ring[j] : ring[j + 1];
      const pB = flipNormal ? ring[j + 1] : ring[j];
      capPositions.push(center.x, center.y, center.z, pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
      capNormals.push(T.x, T.y, T.z, T.x, T.y, T.z, T.x, T.y, T.z);
      capUvs.push(0.5, 0.5, 1.0, 0.5, 0.5, 1.0);
    }
  };

  appendCap(0, 0, true);
  appendCap(tubularSegments, 1, false);

  const totalFloats = srcPos.array.length + capPositions.length;
  const mergedPos = new Float32Array(totalFloats);
  mergedPos.set(srcPos.array as Float32Array, 0);
  mergedPos.set(capPositions, srcPos.array.length);

  const mergedNorm = new Float32Array(totalFloats);
  mergedNorm.set(srcNorm.array as Float32Array, 0);
  mergedNorm.set(capNormals, srcNorm.array.length);

  const mergedUv = new Float32Array(srcUv.array.length + capUvs.length);
  mergedUv.set(srcUv.array as Float32Array, 0);
  mergedUv.set(capUvs, srcUv.array.length);

  nonIndexed.dispose();

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(mergedPos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(mergedNorm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(mergedUv, 2));
  return out;
}

/**
 * Builds a gently bowed vertical sunbeam curtain ribbon (`width = 1, height = 1`)
 * so overhead WRGB sunbeam curtains remain smoothly curved & readable from both
 * front/45° views and grazing side views without hard flat-card edges.
 */
function createBowedSunbeamCurtainGeometry(bowDepth = 0.12): THREE.PlaneGeometry {
  const geom = new THREE.PlaneGeometry(1.0, 1.0, 10, 1);
  const pos = geom.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i); // [-0.5, +0.5]
    const u = x + 0.5;
    pos.setZ(i, Math.sin(u * Math.PI) * bowDepth);
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds 2 orthogonal crossed internal axial god-ray striation blades (`0°, 90°` around +Z)
 * tapering from `topHalfW` at the lens origin `(0, 0, 0)` (`vUv.y = 1`) out to
 * `botHalfW` at `+Z = 1.0` (`vUv.y = 0`) so they fit 100% inside the unit spotlight cone.
 */
function createCrossedAxialBladesGeometry(
  topHalfW = 0.048,
  botHalfW = 0.92
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const angles = [0, Math.PI * 0.5];

  for (const ang of angles) {
    const c = Math.cos(ang);
    const s = Math.sin(ang);

    // 4 corners: topLeft (z=0, u=0, v=1), topRight (z=0, u=1, v=1),
    //            botRight (z=1, u=1, v=0), botLeft (z=1, u=0, v=0)
    const tl: [number, number, number] = [-topHalfW * c, -topHalfW * s, 0];
    const tr: [number, number, number] = [topHalfW * c, topHalfW * s, 0];
    const br: [number, number, number] = [botHalfW * c, botHalfW * s, 1.0];
    const bl: [number, number, number] = [-botHalfW * c, -botHalfW * s, 1.0];

    positions.push(...tl, ...bl, ...br, ...tl, ...br, ...tr);
    uvs.push(0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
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

    this.diodeMats = [0xff5e7e, 0x6dff9e, 0x5cc8ff].map(
      (hex) =>
        new THREE.MeshBasicMaterial({
          color: hex,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
    );

    // Primary overhead shadow-casting light (sole shadow caster at tight-frustum 1024x1024)
    this.directionalLight = new THREE.DirectionalLight(0xffffff, 2.2);
    this.directionalLight.castShadow = true;
    this.directionalLight.shadow.mapSize.set(1024, 1024);
    this.directionalLight.shadow.bias = -0.00035;
    this.directionalLight.shadow.normalBias = 0.015;
    this.directionalLight.shadow.radius = 1.25;
    this.group.add(this.directionalLight);
    this.group.add(this.directionalLight.target);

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

    const diffuser = new THREE.Mesh(
      new THREE.PlaneGeometry(barWidth * 0.94, barDepth * 0.82),
      this.diffuserMat
    );
    diffuser.rotation.x = Math.PI * 0.5;
    diffuser.position.set(0, -barThick * 0.5 - 0.003, 0);
    diffuser.raycast = () => {};
    housingGroup.add(diffuser);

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
    const innerLipH = Math.max(0.045, Math.min(0.11, H * 0.065));
    const clampD = barDepth * 0.76;

    for (const sideSign of [-1, 1]) {
      const innerGlassX = sideSign * (W * 0.5 + eps);
      const centerGlassX = sideSign * (W * 0.5 + t * 0.5 + eps);
      const outerGlassX = sideSign * (W * 0.5 + t + eps);
      const barEndX = sideSign * (barWidth * 0.5);

      const saddleSpanX = t + jawThick * 2 + 0.004;
      const topBridge = new THREE.Mesh(
        new THREE.BoxGeometry(saddleSpanX, topPlateH, clampD),
        this.clampMat
      );
      topBridge.position.set(centerGlassX, H + topPlateH * 0.5 + 0.001, 0);
      topBridge.renderOrder = 47;
      topBridge.raycast = () => {};
      this.hardwareGroup.add(topBridge);

      const outerJawX = outerGlassX + sideSign * (jawThick * 0.5 + 0.0015);
      const outerJaw = new THREE.Mesh(
        new THREE.BoxGeometry(jawThick, outerJawH, clampD),
        this.clampMat
      );
      outerJaw.position.set(outerJawX, H - outerJawH * 0.5 + 0.001, 0);
      outerJaw.renderOrder = 47;
      outerJaw.raycast = () => {};
      this.hardwareGroup.add(outerJaw);

      const innerJawX = innerGlassX - sideSign * (jawThick * 0.45 + 0.0015);
      const innerJaw = new THREE.Mesh(
        new THREE.BoxGeometry(jawThick * 0.9, innerLipH, clampD),
        this.clampMat
      );
      innerJaw.position.set(innerJawX, H - innerLipH * 0.5 + 0.001, 0);
      innerJaw.renderOrder = 47;
      innerJaw.raycast = () => {};
      this.hardwareGroup.add(innerJaw);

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
          createCappedTubeGeometry(path, 16, rodRadius, 10),
          this.steelMat
        );
        legTube.raycast = () => {};
        this.hardwareGroup.add(legTube);

        // Solid machined stainless base flange sealing rod foot on translucent acrylic saddle
        const baseFlange = new THREE.Mesh(
          new THREE.CylinderGeometry(rodRadius * 1.48, rodRadius * 1.55, 0.012, 12),
          this.steelMat
        );
        baseFlange.position.set(centerGlassX, baseTopY + 0.005, zOff);
        baseFlange.raycast = () => {};
        this.hardwareGroup.add(baseFlange);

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

    const hx = W * 0.502;
    const hz = D * 0.502;
    const minY = 0.0;
    const maxY = H * 0.96;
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
    cam.left = minLX - 0.03;
    cam.right = maxLX + 0.03;
    cam.bottom = minLY - 0.03;
    cam.top = maxLY + 0.03;
    cam.near = Math.max(0.15, minLZ - 0.15);
    cam.far = Math.max(cam.near + 0.5, maxLZ + 0.25);
    cam.updateProjectionMatrix();

    // 4. 2 Softly Layered Wide Underwater Sunbeam Curtains (50% less overdraw, full depth!)
    this.tyndallUniformsList = [];
    const curtainSpecs = [
      { zFrac: -0.14, tiltX: 0.05, tiltZ: -0.04, widthFrac: 0.92, bow: 0.14, freq: 4.7, weight: 1.0 },
      { zFrac: 0.11, tiltX: 0.045, tiltZ: 0.035, widthFrac: 0.90, bow: -0.13, freq: 5.5, weight: 0.95 },
    ];

    for (const cs of curtainSpecs) {
      const curtainGeom = createBowedSunbeamCurtainGeometry(cs.bow * Math.min(2.5, D * 0.45));
      const { material, uniforms } = createTyndallBeamMaterial(new THREE.Color(0xeafaff), cs.freq);
      uniforms.uHalfW.value = W * 0.5;
      uniforms.uHalfD.value = D * 0.5;
      this.tyndallUniformsList.push(uniforms);

      const mesh = new THREE.Mesh(curtainGeom, material);
      mesh.position.set(0, H * 0.48, D * cs.zFrac);
      mesh.rotation.set(cs.tiltX, 0, cs.tiltZ);
      mesh.scale.set(W * cs.widthFrac, H * 0.96, 1.0);
      mesh.userData.weight = cs.weight;
      mesh.renderOrder = 25;
      mesh.raycast = () => {};
      this.tyndallGroup.add(mesh);
    }

    this.applyLightState(spec, config, new THREE.Color(config.colorHex), 0, 0, 1.0, 1.0);
  }

  public applyLightState(
    spec: TankSpec,
    config: MainLightConfig,
    effectiveColor: THREE.Color,
    waterSurfaceY: number,
    elapsed: number,
    tyndallIntensity: number,
    flowStrength = 1.0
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
      active && waterSurfaceY > 0.08 && tyndallIntensity > 0.005
        ? THREE.MathUtils.clamp(brightness * 0.115 * tyndallIntensity, 0, 0.34)
        : 0;

    this.tyndallGroup.visible = baseTyndallAlpha > 0.001;
    this.tyndallGroup.children.forEach((child, idx) => {
      const u = this.tyndallUniformsList[idx];
      if (!u) return;
      const weight = (child.userData.weight as number) || 1.0;
      u.uTime.value = elapsed;
      u.uFlowStrength.value = flowStrength;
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
 * Shared gooseneck forward-reach helper so EnvironmentManager angle<->target math
 * matches SpotlightInstance3D's 3D lamp head coordinates 1:1.
 */
export function computeSpotlightHeadOffset(spec: TankSpec, mountZ: number): {
  liftY: number;
  inwardZ: number;
} {
  const liftY = THREE.MathUtils.clamp(spec.height * 0.25, 0.36, 1.15);
  // Generous Kessil-style forward arch over the open focal midground water column
  const reach = Math.min(spec.depth * 0.24, 0.86);
  const inwardZ = mountZ <= 0 ? reach : -reach;
  return { liftY, inwardZ };
}

/**
 * Single Clip-on 3D Mini Gooseneck / Gimbal Aquascape Spotlight instance:
 * - U-saddle rim clip + curved gooseneck + articulated U-yoke & glowing TIR lens
 * - Calibrated physical THREE.SpotLight producing a vivid focal illumination pool
 * - 4-part Volumetric Tyndall God-Ray Assembly:
 *   1) Camera-facing optical lens corona halo sprite
 *   2) Outer penumbra volumetric cone (above-water air mist + underwater Tyndall scatter)
 *   3) Nested inner hot-core volumetric cone
 *   4) 3 crossed internal axial god-ray striation blades (0°, 60°, 120°) + water-surface entry shimmer patch
 */
export class SpotlightInstance3D {
  public config: SpotlightConfig;
  public readonly group: THREE.Group;
  public readonly spotLight: THREE.SpotLight;
  public readonly headWorldPos = new THREE.Vector3();
  public readonly lensWorldPos = new THREE.Vector3();
  public readonly targetWorldPos = new THREE.Vector3();
  public readonly aimDir = new THREE.Vector3(0, -1, 0);

  private currentSpec: TankSpec;
  private currentSpotScale = 1.0;
  private currentHalfAngleRad = Math.PI / 10;

  private clampGroup: THREE.Group;
  private gimbalHeadGroup: THREE.Group;
  private lensMat: THREE.MeshStandardMaterial;
  private bodyMat: THREE.MeshStandardMaterial;
  private metalAccentMat: THREE.MeshStandardMaterial;

  // Optimized Single-Cone + Crossed-Blades Volumetric Beam Assembly
  private lensHaloSprite: THREE.Sprite;
  private lensHaloMat: THREE.SpriteMaterial;

  private beamRigGroup: THREE.Group;
  private coneGeom: THREE.CylinderGeometry;
  private bladesGeom: THREE.BufferGeometry;

  private coneMesh: THREE.Mesh;
  private rayBladesMesh: THREE.Mesh;
  private coneUniforms: SpotlightVolumetricUniforms;
  private bladesMat: THREE.ShaderMaterial;

  private surfacePatchMesh: THREE.Mesh;
  private surfacePatchGeom: THREE.PlaneGeometry;
  private surfacePatchUniforms: SpotlightSurfacePatchUniforms;

  constructor(config: SpotlightConfig, spec: TankSpec, castShadow: boolean) {
    this.config = { ...config };
    this.currentSpec = { ...spec };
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
      emissiveIntensity: 2.4,
      roughness: 0.12,
      metalness: 0.08,
    });

    // 1. Rim U-Saddle Clamp + Gooseneck tube
    this.clampGroup = new THREE.Group();
    this.group.add(this.clampGroup);

    // 2. Articulated Finned Gimbal Spotlight Head + Upward U-Yoke & Top Swivel Ball
    this.gimbalHeadGroup = new THREE.Group();
    this.buildGimbalHeadGeometry();
    this.group.add(this.gimbalHeadGroup);

    // 3. Calibrated THREE.SpotLight (vivid focal pool across full tank throw)
    this.spotLight = new THREE.SpotLight(
      new THREE.Color(config.colorHex),
      config.intensity * 14.0,
      0,
      THREE.MathUtils.degToRad(THREE.MathUtils.clamp(config.coneAngleDeg * 0.5, 6, 52)),
      0.52,
      0.85
    );
    this.spotLight.castShadow = castShadow;
    if (castShadow) {
      this.spotLight.shadow.mapSize.set(1024, 1024);
      this.spotLight.shadow.bias = -0.0005;
      this.spotLight.shadow.normalBias = 0.015;
    }
    this.group.add(this.spotLight);
    this.group.add(this.spotLight.target);

    // 4A. Optical TIR Lens Bloom Corona Sprite
    this.lensHaloMat = new THREE.SpriteMaterial({
      map: getSharedLensHaloTexture(),
      color: new THREE.Color(config.colorHex),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.lensHaloSprite = new THREE.Sprite(this.lensHaloMat);
    this.lensHaloSprite.name = `SpotlightLensHalo_${config.id}`;
    this.lensHaloSprite.renderOrder = 29;
    this.lensHaloSprite.raycast = () => {};
    this.group.add(this.lensHaloSprite);

    // 4B. Oriented Volumetric Beam Rig (Single Combined Penumbra+HotCore Cone + 2 Crossed Ray Blades)
    this.beamRigGroup = new THREE.Group();
    this.beamRigGroup.name = `SpotlightVolumetricRig_${config.id}`;
    this.group.add(this.beamRigGroup);

    this.coneGeom = new THREE.CylinderGeometry(0.055, 1.0, 1.0, 24, 1, true);
    this.coneGeom.translate(0, -0.5, 0);
    this.coneGeom.rotateX(-Math.PI * 0.5);

    this.bladesGeom = createCrossedAxialBladesGeometry(0.045, 0.92);

    const initCol = new THREE.Color(config.colorHex);
    const cone = createSpotlightVolumetricConeMaterial(initCol);
    this.coneUniforms = cone.uniforms;
    this.coneMesh = new THREE.Mesh(this.coneGeom, cone.material);
    this.coneMesh.renderOrder = 26;
    this.coneMesh.raycast = () => {};
    this.beamRigGroup.add(this.coneMesh);

    this.bladesMat = createSpotlightRayBladesMaterial(this.coneUniforms);
    this.rayBladesMesh = new THREE.Mesh(this.bladesGeom, this.bladesMat);
    this.rayBladesMesh.renderOrder = 27;
    this.rayBladesMesh.raycast = () => {};
    this.beamRigGroup.add(this.rayBladesMesh);

    // 4C. Water-Surface Caustic Entry Hotspot Patch
    this.surfacePatchGeom = new THREE.PlaneGeometry(2.0, 2.0);
    this.surfacePatchGeom.rotateX(-Math.PI * 0.5);
    const patch = createSpotlightSurfacePatchMaterial(initCol);
    this.surfacePatchUniforms = patch.uniforms;
    this.surfacePatchMesh = new THREE.Mesh(this.surfacePatchGeom, patch.material);
    this.surfacePatchMesh.name = `SpotlightWaterEntryPatch_${config.id}`;
    this.surfacePatchMesh.renderOrder = 24;
    this.surfacePatchMesh.visible = false;
    this.surfacePatchMesh.raycast = () => {};
    this.group.add(this.surfacePatchMesh);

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
    this.currentSpec = { ...spec };
    const { width: W, height: H, depth: D, glassThickness: t } = spec;
    const halfW = W * 0.5;
    const halfD = D * 0.5;
    const eps = 0.002;

    const spotScale = THREE.MathUtils.clamp(Math.min(W, H) * 0.27, 0.46, 1.04);
    this.currentSpotScale = spotScale;

    const rimMargin = Math.min(halfW * 0.35, Math.max(0.09, t * 1.8));
    const mountX = THREE.MathUtils.clamp(this.config.mountX, -halfW + rimMargin, halfW - rimMargin);
    const defaultBackRimZ = -halfD - t * 0.5 - eps;
    const mountZ =
      this.config.mountZ !== undefined
        ? THREE.MathUtils.clamp(this.config.mountZ, -halfD - t - eps, halfD + t + eps)
        : defaultBackRimZ;

    const { liftY, inwardZ } = computeSpotlightHeadOffset(spec, mountZ);
    this.headWorldPos.set(mountX, H + liftY, mountZ + inwardZ);

    const targetY = H * 0.12;
    let tx = THREE.MathUtils.clamp(this.config.targetX, -halfW * 1.1, halfW * 1.1);
    let tz = THREE.MathUtils.clamp(this.config.targetZ, -halfD * 1.1, halfD * 1.1);
    if (Math.hypot(tx - this.headWorldPos.x, tz - this.headWorldPos.z) < 0.002) {
      tz += 0.002;
    }
    this.targetWorldPos.set(tx, targetY, tz);

    // Position, scale & aim 3D gimbal spotlight head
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

    // Compute exact TIR optical lens origin & normalized aim vector
    const lensOffset = 0.088 * spotScale;
    this.aimDir.subVectors(this.targetWorldPos, this.headWorldPos).normalize();
    this.lensWorldPos.copy(this.headWorldPos).addScaledVector(this.aimDir, lensOffset);

    const col = new THREE.Color(this.config.colorHex || '#fff4e0');
    const halfAngleRad = THREE.MathUtils.degToRad(
      THREE.MathUtils.clamp(this.config.coneAngleDeg * 0.5, 6, 52)
    );
    this.currentHalfAngleRad = halfAngleRad;
    const active = this.config.enabled && this.config.intensity > 0.001;

    // Calibrated physical THREE.SpotLight output across nano (15) to flagship (160) throws
    const throwRef = Math.max(2.6, Math.hypot(H * 1.15, D * 0.55));
    this.spotLight.visible = active;
    this.spotLight.color.copy(col);
    this.spotLight.decay = 0.85;
    this.spotLight.penumbra = 0.52;
    this.spotLight.intensity = active ? this.config.intensity * (10.5 + throwRef * 0.9) : 0;
    this.spotLight.angle = halfAngleRad;
    this.spotLight.distance = Math.max(W, H, D) * 3.8;
    this.spotLight.position.copy(this.lensWorldPos);
    this.spotLight.target.position.copy(this.targetWorldPos);

    if (this.spotLight.castShadow) {
      this.spotLight.shadow.camera.near = 0.18;
      this.spotLight.shadow.camera.far = Math.max(W, H, D) * 2.6;
      this.spotLight.shadow.camera.updateProjectionMatrix();
    }

    // Lens emissive & camera-facing optical corona sprite
    this.lensMat.color.copy(active ? col : new THREE.Color(0x22262c));
    this.lensMat.emissive.copy(active ? col : new THREE.Color(0x000000));
    this.lensMat.emissiveIntensity = active ? 1.6 + this.config.intensity * 1.1 : 0;

    this.lensHaloSprite.visible = active;
    if (active) {
      this.lensHaloSprite.position
        .copy(this.lensWorldPos)
        .addScaledVector(this.aimDir, 0.015 * spotScale);
      const haloSize =
        spotScale * (0.28 + 0.13 * Math.min(this.config.intensity, 3.5));
      this.lensHaloSprite.scale.set(haloSize, haloSize, 1);
      this.lensHaloMat.color.copy(col).lerp(new THREE.Color(0xffffff), 0.38);
      this.lensHaloMat.opacity = THREE.MathUtils.clamp(
        0.44 + this.config.intensity * 0.2,
        0,
        0.92
      );
    }

    // Aim & scale volumetric Tyndall rig from lens face all the way through tank bottom
    const distToTarget = Math.max(0.25, this.lensWorldPos.distanceTo(this.targetWorldPos));
    const fullConeLen = distToTarget * 1.55 + H * 0.35;
    const endRadius = Math.tan(halfAngleRad) * fullConeLen;

    this.beamRigGroup.position.copy(this.lensWorldPos);
    this.beamRigGroup.lookAt(this.targetWorldPos);
    this.beamRigGroup.scale.set(endRadius, endRadius, fullConeLen);

    this.coneUniforms.uHalfW.value = halfW;
    this.coneUniforms.uHalfD.value = halfD;
    this.coneUniforms.uTankHeight.value = H;
    this.coneUniforms.uColor.value.copy(col);
    this.coneUniforms.uLensPos.value.copy(this.lensWorldPos);

    this.surfacePatchUniforms.uHalfW.value = halfW;
    this.surfacePatchUniforms.uHalfD.value = halfD;
    this.surfacePatchUniforms.uColor.value.copy(col);
  }

  public updateFrame(
    waterSurfaceY: number,
    elapsed: number,
    tyndallIntensity: number,
    flowStrength = 1.0
  ): void {
    const lightEnabled = this.config.enabled && this.config.intensity > 0.001;
    this.lensHaloSprite.visible = lightEnabled;

    if (!lightEnabled || tyndallIntensity <= 0.005) {
      this.beamRigGroup.visible = false;
      this.surfacePatchMesh.visible = false;
      this.coneUniforms.uAirIntensity.value = 0;
      this.coneUniforms.uWaterIntensity.value = 0;
      this.surfacePatchUniforms.uIntensity.value = 0;
      return;
    }

    // Subtle classy optical air-haze cone right below the hot TIR lens (even when tank is dry!)
    const airStrength = THREE.MathUtils.clamp(
      (0.055 + this.config.intensity * 0.042) * Math.min(1.4, tyndallIntensity),
      0,
      0.22
    );

    // Rich unmistakable underwater Tyndall volumetric god-ray intensity when water is filled
    const hasWater = waterSurfaceY > 0.06;
    const waterStrength = hasWater
      ? THREE.MathUtils.clamp(
          (0.075 + this.config.intensity * 0.115) * tyndallIntensity,
          0,
          0.46
        )
      : 0;

    this.beamRigGroup.visible = airStrength > 0.002 || waterStrength > 0.002;

    this.coneUniforms.uTime.value = elapsed;
    this.coneUniforms.uFlowStrength.value = flowStrength;
    this.coneUniforms.uWaterSurfaceY.value = waterSurfaceY;
    this.coneUniforms.uAirIntensity.value = airStrength;
    this.coneUniforms.uWaterIntensity.value = waterStrength;

    // Position shimmering water-surface entry hotspot right where central ray pierces waterSurfaceY
    if (hasWater && this.aimDir.y < -0.05 && this.lensWorldPos.y > waterSurfaceY) {
      const tHit = (waterSurfaceY - this.lensWorldPos.y) / this.aimDir.y;
      const hitX = this.lensWorldPos.x + this.aimDir.x * tHit;
      const hitZ = this.lensWorldPos.z + this.aimDir.z * tHit;
      const halfW = this.currentSpec.width * 0.5;
      const halfD = this.currentSpec.depth * 0.5;

      if (Math.abs(hitX) <= halfW + 0.4 && Math.abs(hitZ) <= halfD + 0.4) {
        const radiusAtWater = Math.max(
          0.12 * this.currentSpotScale,
          Math.tan(this.currentHalfAngleRad) * tHit
        );
        // Elongate slightly along horizontal projection for oblique tilt angles
        const cosTilt = Math.max(0.38, -this.aimDir.y);
        const majorRadius = radiusAtWater / cosTilt;

        this.surfacePatchMesh.visible = true;
        this.surfacePatchMesh.position.set(hitX, waterSurfaceY + 0.011, hitZ);
        const yaw = Math.atan2(this.aimDir.x, this.aimDir.z);
        this.surfacePatchMesh.rotation.set(0, yaw, 0);
        this.surfacePatchMesh.scale.set(radiusAtWater * 1.12, 1, majorRadius * 1.12);

        this.surfacePatchUniforms.uTime.value = elapsed;
        this.surfacePatchUniforms.uFlowStrength.value = flowStrength;
        this.surfacePatchUniforms.uIntensity.value = THREE.MathUtils.clamp(
          waterStrength * 0.85,
          0,
          0.42
        );
      } else {
        this.surfacePatchMesh.visible = false;
      }
    } else {
      this.surfacePatchMesh.visible = false;
    }
  }

  public dispose(): void {
    this.clampGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.gimbalHeadGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
    });
    this.coneGeom.dispose();
    this.bladesGeom.dispose();
    this.surfacePatchGeom.dispose();

    if (this.coneMesh.material instanceof THREE.Material) {
      this.coneMesh.material.dispose();
    }
    this.bladesMat.dispose();
    if (this.surfacePatchMesh.material instanceof THREE.Material) {
      this.surfacePatchMesh.material.dispose();
    }
    this.lensHaloMat.dispose();
    this.bodyMat.dispose();
    this.metalAccentMat.dispose();
    this.lensMat.dispose();
  }

  private buildGimbalHeadGeometry(): void {
    const headRadius = BASE_HEAD_RADIUS;
    const headLen = 0.165;

    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(headRadius * 0.9, headRadius, headLen, 18),
      this.bodyMat
    );
    barrel.rotation.x = Math.PI * 0.5;
    barrel.raycast = () => {};
    this.gimbalHeadGroup.add(barrel);

    const rearCap = new THREE.Mesh(
      new THREE.CylinderGeometry(headRadius * 0.72, headRadius * 0.88, 0.018, 18),
      this.bodyMat
    );
    rearCap.rotation.x = Math.PI * 0.5;
    rearCap.position.z = -headLen * 0.5 - 0.009;
    rearCap.raycast = () => {};
    this.gimbalHeadGroup.add(rearCap);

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

    const yoke = new THREE.Mesh(
      new THREE.TorusGeometry(BASE_YOKE_RADIUS, 0.013, 8, 16, Math.PI),
      this.bodyMat
    );
    yoke.raycast = () => {};
    this.gimbalHeadGroup.add(yoke);

    const pinSpan = BASE_YOKE_RADIUS * 2.02;
    const trunnionPin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, pinSpan, 10),
      this.metalAccentMat
    );
    trunnionPin.rotation.z = Math.PI * 0.5;
    trunnionPin.raycast = () => {};
    this.gimbalHeadGroup.add(trunnionPin);

    // Watertight spherical knuckle caps sealing both ends of the half-torus yoke
    for (const sx of [-1, 1]) {
      const knuckle = new THREE.Mesh(
        new THREE.SphereGeometry(0.0175, 10, 8),
        this.metalAccentMat
      );
      knuckle.position.set(sx * BASE_YOKE_RADIUS, 0, 0);
      knuckle.raycast = () => {};
      this.gimbalHeadGroup.add(knuckle);
    }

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

    // Solid 3D embedded optical TIR lens cylinder seated cleanly inside front barrel bezel
    const lens = new THREE.Mesh(
      new THREE.CylinderGeometry(headRadius * 0.82, headRadius * 0.84, 0.012, 18),
      this.lensMat
    );
    lens.rotation.x = Math.PI * 0.5;
    lens.position.z = headLen * 0.5 - 0.002;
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

    const baseTopY = rimPos.y + topBridgeH + 0.001;
    const tubeRadius = Math.max(0.011, 0.018 * spotScale);
    const baseCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(tubeRadius * 1.5, tubeRadius * 1.65, 0.022 * spotScale, 10),
      this.metalAccentMat
    );
    baseCollar.position.set(rimPos.x, baseTopY + 0.01 * spotScale, rimPos.z);
    baseCollar.raycast = () => {};
    this.clampGroup.add(baseCollar);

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
    const tubeGeom = createCappedTubeGeometry(curve, 16, tubeRadius, 9);
    const gooseneckMesh = new THREE.Mesh(tubeGeom, this.bodyMat);
    gooseneckMesh.raycast = () => {};
    this.clampGroup.add(gooseneckMesh);
  }
}
