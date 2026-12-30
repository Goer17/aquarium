import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraPreset, TankSpec } from '../types/aquarium';

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private currentSpec: TankSpec;
  private viewportWidth: number;
  private viewportHeight: number;
  private targetRightInsetPx = 0;
  private currentRightInsetPx = 0;

  private transitioning = false;
  private transitionElapsed = 0;
  private readonly transitionDuration = 0.72;

  private readonly startPos = new THREE.Vector3();
  private readonly startTarget = new THREE.Vector3();
  private readonly goalPos = new THREE.Vector3();
  private readonly goalTarget = new THREE.Vector3();

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    initialSpec: TankSpec
  ) {
    this.camera = camera;
    this.currentSpec = initialSpec;
    this.viewportWidth = Math.max(1, domElement.clientWidth || window.innerWidth);
    this.viewportHeight = Math.max(1, domElement.clientHeight || window.innerHeight);

    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.rotateSpeed = 0.78;
    this.controls.zoomSpeed = 0.95;
    this.controls.panSpeed = 0.75;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI * 0.53;
    this.controls.minPolarAngle = 0.02;

    // Cancel automatic preset glide whenever user manually orbits/pans/zooms
    this.controls.addEventListener('start', () => {
      this.transitioning = false;
    });

    this.updateBoundsForTank(initialSpec);
    this.applyPreset('iso45', true);
  }

  /**
   * Smoothly shifts the camera projection frustum leftward when the right-side
   * drawer is open (`insetPx > 0`) so the 3D aquarium centers inside `[0, w - insetPx]`,
   * and glides back to full-screen center when collapsed (`insetPx = 0`).
   */
  public setRightInsetPx(insetPx: number, immediate = false): void {
    const clamped = Math.max(0, Math.min(insetPx, this.viewportWidth * 0.6));
    this.targetRightInsetPx = clamped;
    if (immediate) {
      this.currentRightInsetPx = clamped;
      this.applyViewOffset();
    }
  }

  public getRightInsetPx(): number {
    return this.currentRightInsetPx;
  }

  private applyViewOffset(): void {
    const w = Math.max(1, this.viewportWidth);
    const h = Math.max(1, this.viewportHeight);
    if (this.currentRightInsetPx > 0.5) {
      this.camera.setViewOffset(w, h, this.currentRightInsetPx * 0.5, 0, w, h);
    } else {
      this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
    }
  }

  public updateBoundsForTank(spec: TankSpec): void {
    this.currentSpec = spec;
    const maxDim = Math.max(spec.width, spec.height, spec.depth);
    this.controls.minDistance = Math.max(0.6, maxDim * 0.32);
    this.controls.maxDistance = Math.max(12, maxDim * 4.2);
    this.camera.near = Math.max(0.02, maxDim * 0.004);
    this.camera.far = Math.max(120, maxDim * 22);
    this.applyViewOffset();
  }

  public setOrbitEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  public computePresetPose(
    preset: CameraPreset,
    spec: TankSpec = this.currentSpec
  ): { position: THREE.Vector3; target: THREE.Vector3 } {
    const W = spec.width;
    const H = spec.height;
    const D = spec.depth;

    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const aspect = Math.max(0.6, this.camera.aspect || 1.6);
    const uncoveredRatio = THREE.MathUtils.clamp(
      (this.viewportWidth - this.targetRightInsetPx) / Math.max(1, this.viewportWidth),
      0.48,
      1.0
    );
    const visibleAspect = aspect * uncoveredRatio;
    const effectiveHFov = 2 * Math.atan(Math.tan(vFovRad / 2) * visibleAspect) * 0.9;

    if (preset === 'front') {
      const target = new THREE.Vector3(0, H * 0.47, 0);
      const distByWidth = (W * 0.56) / Math.tan(effectiveHFov / 2);
      const distByHeight = (H * 0.76) / Math.tan(vFovRad / 2);
      const dist = Math.max(distByWidth, distByHeight) + D * 0.55;
      const position = new THREE.Vector3(0, H * 0.49, dist);
      return { position, target };
    }

    if (preset === 'top') {
      const target = new THREE.Vector3(0, H * 0.3, 0);
      const distByWidth = (W * 0.56) / Math.tan(effectiveHFov / 2);
      const distByDepth = (D * 0.62) / Math.tan(vFovRad / 2);
      const heightY = H + Math.max(distByWidth, distByDepth) * 1.08;
      // Tiny +Z offset prevents OrbitControls polar=0 gimbal singularity
      const position = new THREE.Vector3(0, heightY, Math.max(0.08, D * 0.045));
      return { position, target };
    }

    // Default: 'iso45' scenic 3/4 nature aquarium showcase angle
    const target = new THREE.Vector3(0, H * 0.44, 0);
    const span = Math.hypot(W * 0.82, D * 0.82);
    const distBySpan = (span * 0.55) / Math.tan(effectiveHFov / 2);
    const distByHeight = (H * 0.82) / Math.tan(vFovRad / 2);
    const radius = Math.max(distBySpan, distByHeight) * 1.04;

    const azimuth = THREE.MathUtils.degToRad(28); // tasteful 28-deg front-right 3/4 view
    const elevation = THREE.MathUtils.degToRad(23);
    const horiz = radius * Math.cos(elevation);
    const position = new THREE.Vector3(
      Math.sin(azimuth) * horiz,
      target.y + radius * Math.sin(elevation),
      Math.cos(azimuth) * horiz
    );
    return { position, target };
  }

  public applyPreset(preset: CameraPreset, immediate = false): void {
    const { position, target } = this.computePresetPose(preset);
    if (immediate) {
      this.transitioning = false;
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      return;
    }

    this.startPos.copy(this.camera.position);
    this.startTarget.copy(this.controls.target);
    this.goalPos.copy(position);
    this.goalTarget.copy(target);
    this.transitionElapsed = 0;
    this.transitioning = true;
  }

  public onTankResize(spec: TankSpec, reframePreset: CameraPreset = 'iso45'): void {
    this.updateBoundsForTank(spec);
    this.applyPreset(reframePreset, false);
  }

  public onViewportResize(width: number, height: number): void {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
    this.camera.aspect = Math.max(0.2, this.viewportWidth / this.viewportHeight);
    this.applyViewOffset();
  }

  public update(dt: number): void {
    const insetDiff = this.targetRightInsetPx - this.currentRightInsetPx;
    if (Math.abs(insetDiff) > 0.15) {
      const alpha = 1 - Math.exp(-12 * dt);
      this.currentRightInsetPx += insetDiff * alpha;
      if (Math.abs(this.targetRightInsetPx - this.currentRightInsetPx) <= 0.15) {
        this.currentRightInsetPx = this.targetRightInsetPx;
      }
      this.applyViewOffset();
    }

    if (this.transitioning) {
      this.transitionElapsed += dt;
      const t = Math.min(1, this.transitionElapsed / this.transitionDuration);
      // Smooth quintic ease-out
      const ease = 1 - Math.pow(1 - t, 4);
      this.camera.position.lerpVectors(this.startPos, this.goalPos, ease);
      this.controls.target.lerpVectors(this.startTarget, this.goalTarget, ease);
      if (t >= 1) {
        this.transitioning = false;
      }
    }
    this.controls.update();
  }

  public dispose(): void {
    this.controls.dispose();
  }
}
