import * as THREE from 'three';
import type { TankSpec } from '../types/aquarium';

export interface StudioEnvironmentHandle {
  envMap: THREE.Texture;
  studioGroup: THREE.Group;
  updateForTank: (spec: TankSpec) => void;
  dispose: () => void;
}

/**
 * Generates an offline high-dynamic-range procedural PMREM environment map
 * plus gallery studio ambient/fill lighting and subtle showroom floor receiver
 * so ultra-white glass, wet stones, glossy shrimp chitin, and iridescent fish
 * scales look vivid and photorealistic with zero external HDR/CDN dependencies.
 */
export function createStudioEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene
): StudioEnvironmentHandle {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileCubemapShader();

  const envScene = new THREE.Scene();

  // 1. Moody gallery gradient dome so glass has dark contrast + crisp specular highlights
  const domeGeo = new THREE.SphereGeometry(40, 32, 24);
  const posAttr = domeGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cTop = new THREE.Color(0.18, 0.25, 0.34);
  const cMid = new THREE.Color(0.045, 0.065, 0.09);
  const cBot = new THREE.Color(0.025, 0.035, 0.048);
  const tmpColor = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const yNorm = THREE.MathUtils.clamp(posAttr.getY(i) / 40, -1, 1);
    if (yNorm >= 0) {
      tmpColor.copy(cMid).lerp(cTop, Math.pow(yNorm, 0.75));
    } else {
      tmpColor.copy(cMid).lerp(cBot, Math.pow(-yNorm, 0.7));
    }
    colors[i * 3] = tmpColor.r;
    colors[i * 3 + 1] = tmpColor.g;
    colors[i * 3 + 2] = tmpColor.b;
  }
  domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const domeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
  });
  envScene.add(new THREE.Mesh(domeGeo, domeMat));

  // 2. HDR Overhead WRGB Aquascape Softbox Strip (creates realistic water & glass top highlight)
  const topLightGeo = new THREE.PlaneGeometry(24, 10);
  const topLightMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.2, 3.35, 3.5),
    side: THREE.DoubleSide,
  });
  const topPanel = new THREE.Mesh(topLightGeo, topLightMat);
  topPanel.position.set(0, 18, 0);
  topPanel.rotation.x = Math.PI / 2;
  envScene.add(topPanel);

  // 3. Crisp left/right rim softboxes for glass bevel & wet rock edge definition
  const rimGeo = new THREE.PlaneGeometry(8, 16);
  const leftRimMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.35, 1.65, 1.95),
    side: THREE.DoubleSide,
  });
  const leftRim = new THREE.Mesh(rimGeo, leftRimMat);
  leftRim.position.set(-20, 6, 8);
  leftRim.lookAt(0, 2, 0);
  envScene.add(leftRim);

  const rightRimMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.65, 1.48, 1.25),
    side: THREE.DoubleSide,
  });
  const rightRim = new THREE.Mesh(rimGeo, rightRimMat);
  rightRim.position.set(20, 7, 10);
  rightRim.lookAt(0, 2, 0);
  envScene.add(rightRim);

  // 4. Subtle aqua-emerald bounce strip for realistic underwater ambient reflection
  const aquaBounceGeo = new THREE.PlaneGeometry(18, 12);
  const aquaBounceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.22, 0.58, 0.54),
    side: THREE.DoubleSide,
  });
  const aquaBounce = new THREE.Mesh(aquaBounceGeo, aquaBounceMat);
  aquaBounce.position.set(0, -8, 6);
  aquaBounce.lookAt(0, 2, 0);
  envScene.add(aquaBounce);

  // Bake PMREM render target
  const pmremTarget = pmremGenerator.fromScene(envScene, 0.035);
  const envMap = pmremTarget.texture;

  // Clean up temporary bake geometries
  domeGeo.dispose();
  domeMat.dispose();
  topLightGeo.dispose();
  topLightMat.dispose();
  rimGeo.dispose();
  leftRimMat.dispose();
  rightRimMat.dispose();
  aquaBounceGeo.dispose();
  aquaBounceMat.dispose();
  pmremGenerator.dispose();

  scene.environment = envMap;
  if ('environmentIntensity' in scene) {
    (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.85;
  }

  // Build gallery showroom ambient lights + subtle dark studio floor shadow catcher
  const studioGroup = new THREE.Group();
  studioGroup.name = 'StudioGalleryEnvironment';

  // Gentle sky/ground hemisphere fill so shaded rock crevices & front faces remain readable
  const hemiLight = new THREE.HemisphereLight(0xdff2ff, 0x243038, 0.52);
  hemiLight.position.set(0, 15, 0);
  studioGroup.add(hemiLight);

  // Subtle front-angle gallery fill light (no shadow, keeps front viewing glass interior vivid)
  const frontFill = new THREE.DirectionalLight(0xeef7ff, 0.36);
  frontFill.position.set(3, 5, 9);
  studioGroup.add(frontFill);

  // Subtle cool back-rim fill
  const backRim = new THREE.DirectionalLight(0x9fd8ff, 0.22);
  backRim.position.set(-4, 6, -8);
  studioGroup.add(backRim);

  // Radial showroom gradient background canvas texture
  const bgCanvas = document.createElement('canvas');
  bgCanvas.width = 512;
  bgCanvas.height = 512;
  const ctx = bgCanvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(256, 220, 30, 256, 256, 360);
    grad.addColorStop(0, '#182432');
    grad.addColorStop(0.55, '#0f1722');
    grad.addColorStop(1, '#080c12');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
  }
  const bgTexture = new THREE.CanvasTexture(bgCanvas);
  bgTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = bgTexture;

  scene.add(studioGroup);

  const updateForTank = (spec: TankSpec): void => {
    const span = Math.max(spec.width, spec.depth, spec.height);
    frontFill.position.set(span * 0.4, spec.height * 1.3, span * 1.35);
    backRim.position.set(-span * 0.5, spec.height * 1.5, -span * 1.1);
  };

  const dispose = (): void => {
    pmremTarget.dispose();
    bgTexture.dispose();
    scene.remove(studioGroup);
  };

  return {
    envMap,
    studioGroup,
    updateForTank,
    dispose,
  };
}
