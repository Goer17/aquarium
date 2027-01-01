import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraPreset, TankSpec } from '../types/aquarium';

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private currentSpec: TankSpec;
  private viewportWidth: number;
  private viewportHeight: number;
  private lastAspect: number;
  private lastPreset: CameraPreset = 'iso45';
  private targetRightInsetPx = 0;
  private currentRightInsetPx = 0;
  private targetBottomInsetPx = 0;
  private currentBottomInsetPx = 0;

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
    this.lastAspect = this.viewportWidth / this.viewportHeight;

    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.rotateSpeed = 0.78;
    this.controls.zoomSpeed = 0.95;
    this.controls.panSpeed = 0.75;
    this.controls.screenSpacePanning = true;
    this.controls.maxPolarAngle = Math.PI * 0.53;
    this.controls.minPolarAngle = 0.02;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // Cancel automatic preset glide whenever user manually orbits/pans/zooms
    this.controls.addEventListener('start', () => {
      this.transitioning = false;
    });

    this.updateBoundsForTank(initialSpec);
    this.applyPreset('iso45', true);
  }

  /**
   * Smoothly shifts the camera projection frustum leftward on desktop (`rightPx > 0`)
   * and upward on mobile when the bottom sheet opens (`bottomPx > 0`), gliding back to
   * full-screen center when collapsed (`0, 0`).
   */
  public setViewportInsets(rightPx: number, bottomPx = 0, immediate = false): void {
    const clampedRight = Math.max(0, Math.min(rightPx, this.viewportWidth * 0.6));
    const clampedBottom = Math.max(0, Math.min(bottomPx, this.viewportHeight * 0.65));
    this.targetRightInsetPx = clampedRight;
    this.targetBottomInsetPx = clampedBottom;
    if (immediate) {
      this.currentRightInsetPx = clampedRight;
      this.currentBottomInsetPx = clampedBottom;
      this.applyViewOffset();
    }
  }

  public setRightInsetPx(insetPx: number, immediate = false): void {
    this.setViewportInsets(insetPx, this.targetBottomInsetPx, immediate);
  }

  public getRightInsetPx(): number {
    return this.currentRightInsetPx;
  }

  public getBottomInsetPx(): number {
    return this.currentBottomInsetPx;
  }

  private computeAdaptiveFov(aspect: number): number {
    if (aspect >= 1.0) return 38;
    // Widen vertical FOV smoothly up to 45° on narrow portrait smartphones (aspect ~0.46)
    const t = THREE.MathUtils.clamp((aspect - 0.45) / (1.0 - 0.45), 0, 1);
    return THREE.MathUtils.lerp(45, 38, t);
  }

  private applyViewOffset(): void {
    const w = Math.max(1, this.viewportWidth);
    const h = Math.max(1, this.viewportHeight);
    const aspect = Math.max(0.25, w / h);
    this.camera.aspect = aspect;
    this.camera.fov = this.computeAdaptiveFov(aspect);

    if (this.currentRightInsetPx > 0.5 || this.currentBottomInsetPx > 0.5) {
      this.camera.setViewOffset(
        w,
        h,
        this.currentRightInsetPx * 0.5,
        this.currentBottomInsetPx * 0.44,
        w,
        h
      );
    } else {
      this.camera.clearViewOffset();
      this.camera.updateProjectionMatrix();
    }
  }

  public updateBoundsForTank(spec: TankSpec): void {
    this.currentSpec = spec;
    const maxDim = Math.max(spec.width, spec.height, spec.depth);
    this.controls.minDistance = Math.max(0.55, maxDim * 0.28);
    this.controls.maxDistance = Math.max(16, maxDim * 5.4);
    // Keep near plane tight (1.2–1.8 mm) so close-up macro inspection never slices open glass, wood, or stones
    this.camera.near = THREE.MathUtils.clamp(maxDim * 0.002, 0.012, 0.022);
    this.camera.far = Math.max(90, maxDim * 14);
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

    const rawAspect = this.viewportWidth / Math.max(1, this.viewportHeight);
    const aspect = Math.max(0.32, rawAspect || this.camera.aspect || 1.6);
    const vFovRad = THREE.MathUtils.degToRad(this.computeAdaptiveFov(aspect));

    const uncoveredRatioX = THREE.MathUtils.clamp(
      (this.viewportWidth - this.targetRightInsetPx) / Math.max(1, this.viewportWidth),
      0.48,
      1.0
    );
    const uncoveredRatioY = THREE.MathUtils.clamp(
      (this.viewportHeight - this.targetBottomInsetPx) / Math.max(1, this.viewportHeight),
      0.44,
      1.0
    );

    const isPortrait = aspect < 0.85;
    const isShortLandscape = this.viewportHeight <= 500 && aspect >= 1.2;
    const marginScale = isPortrait ? 0.92 : 0.9;
    const vMarginScale = isShortLandscape ? 0.78 : 0.92;
    const visibleAspect = (aspect * uncoveredRatioX) / uncoveredRatioY;
    const effectiveVFov = 2 * Math.atan(Math.tan(vFovRad / 2) * uncoveredRatioY) * vMarginScale;
    const effectiveHFov =
      2 * Math.atan(Math.tan(effectiveVFov / 2) * visibleAspect) * marginScale;

    if (preset === 'front') {
      const target = new THREE.Vector3(0, H * 0.47, 0);
      const distByWidth = (W * 0.56) / Math.tan(effectiveHFov / 2);
      const distByHeight = (H * 0.76) / Math.tan(effectiveVFov / 2);
      const dist = Math.max(distByWidth, distByHeight) + D * 0.55;
      const position = new THREE.Vector3(0, H * 0.49, dist);
      return { position, target };
    }

    if (preset === 'top') {
      const target = new THREE.Vector3(0, H * 0.3, 0);
      const distByWidth = (W * 0.56) / Math.tan(effectiveHFov / 2);
      const distByDepth = (D * 0.62) / Math.tan(effectiveVFov / 2);
      const heightY = H + Math.max(distByWidth, distByDepth) * 1.08;
      // Tiny +Z offset prevents OrbitControls polar=0 gimbal singularity
      const position = new THREE.Vector3(0, heightY, Math.max(0.08, D * 0.045));
      return { position, target };
    }

    // Default: 'iso45' scenic 3/4 nature aquarium showcase angle
    const target = new THREE.Vector3(0, H * 0.44, 0);
    const azimuth = THREE.MathUtils.degToRad(isPortrait ? 22 : 28);
    const elevation = THREE.MathUtils.degToRad(isPortrait ? 24 : 23);
    // Exact projected horizontal half-span of rotated W x D tank bounding box + light brackets
    const projectedWidth = W * Math.cos(azimuth) + D * Math.sin(azimuth);
    const distBySpan = (projectedWidth * 0.55) / Math.tan(effectiveHFov / 2);
    const distByHeight = (H * 0.84) / Math.tan(effectiveVFov / 2);
    const radius = Math.max(distBySpan, distByHeight) * 1.04;

    const horiz = radius * Math.cos(elevation);
    const position = new THREE.Vector3(
      Math.sin(azimuth) * horiz,
      target.y + radius * Math.sin(elevation),
      Math.cos(azimuth) * horiz
    );
    return { position, target };
  }

  public applyPreset(preset: CameraPreset, immediate = false): void {
    this.lastPreset = preset;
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
    const nextAspect = this.viewportWidth / this.viewportHeight;
    const crossedOrientation =
      (this.lastAspect < 0.9 && nextAspect >= 0.9) ||
      (this.lastAspect >= 0.9 && nextAspect < 0.9);
    const largeAspectShift = Math.abs(nextAspect - this.lastAspect) > 0.16;
    this.lastAspect = nextAspect;

    this.targetRightInsetPx = Math.min(this.targetRightInsetPx, this.viewportWidth * 0.6);
    this.currentRightInsetPx = Math.min(this.currentRightInsetPx, this.viewportWidth * 0.6);
    this.targetBottomInsetPx = Math.min(this.targetBottomInsetPx, this.viewportHeight * 0.65);
    this.currentBottomInsetPx = Math.min(this.currentBottomInsetPx, this.viewportHeight * 0.65);

    this.applyViewOffset();

    if (crossedOrientation || largeAspectShift) {
      this.applyPreset(this.lastPreset, false);
    }
  }

  public update(dt: number): void {
    const rightDiff = this.targetRightInsetPx - this.currentRightInsetPx;
    const bottomDiff = this.targetBottomInsetPx - this.currentBottomInsetPx;
    if (Math.abs(rightDiff) > 0.15 || Math.abs(bottomDiff) > 0.15) {
      const alpha = 1 - Math.exp(-12 * dt);
      this.currentRightInsetPx += rightDiff * alpha;
      this.currentBottomInsetPx += bottomDiff * alpha;
      if (Math.abs(this.targetRightInsetPx - this.currentRightInsetPx) <= 0.15) {
        this.currentRightInsetPx = this.targetRightInsetPx;
      }
      if (Math.abs(this.targetBottomInsetPx - this.currentBottomInsetPx) <= 0.15) {
        this.currentBottomInsetPx = this.targetBottomInsetPx;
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
