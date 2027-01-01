import * as THREE from 'three';
import {
  type AquariumContext,
  type BackdropMode,
  DEFAULT_TANK_PRESET_ID,
  type ITankModule,
  TANK_PRESETS,
  type TankPresetId,
  type TankSpec,
} from '../types/aquarium';
import {
  createChamferedBoxGeometry,
  createGreenBevelRimGroup,
  createSiliconeSeamsGroup,
  createTankPedestalGroup,
  type TankGeometryDimensions,
} from './GlassGeometry';

/**
 * Subtle grazing-angle Schlick Fresnel reflection glaze rendered in the late
 * transparent pass (renderOrder 48) so outer ultra-clear glass walls retain
 * realistic studio specular rim highlights even over interior transparent water
 * surfaces and volumetric god-rays.
 */
function createOuterGlassFresnelMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTint: { value: new THREE.Color(0xe8fbf8) },
      uBaseReflect: { value: 0.012 },
      uEdgeReflect: { value: 0.22 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTint;
      uniform float uBaseReflect;
      uniform float uEdgeReflect;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vWorldNormal);
        float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 4.2);
        // Subtle vertical studio softbox sheen gradient
        float studioGrad = smoothstep(-0.2, 0.95, N.y * 0.35 + 0.65);
        float alpha = mix(uBaseReflect, uEdgeReflect, fresnel) * studioGrad;
        gl_FragColor = vec4(uTint, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
}

export class TankManager implements ITankModule {
  public readonly group: THREE.Group;

  private spec: TankSpec;
  private backdropMode: BackdropMode = 'transparent';
  private customBackdropTexture: THREE.Texture | null = null;
  private customImageAspect = 16 / 9;
  private activeObjectUrl: string | null = null;

  // Sub-groups rebuilt on tank spec change
  private structureGroup: THREE.Group;
  private backGlassMesh: THREE.Mesh | null = null;
  private backGlazeMesh: THREE.Mesh | null = null;
  private backdropBoardGroup: THREE.Group | null = null;
  private backdropFrontMat: THREE.MeshStandardMaterial;
  private backdropBackMat: THREE.MeshStandardMaterial;
  private bevelRimGroup: THREE.Group | null = null;

  // Shared physical glass materials
  private glassMaterial: THREE.MeshPhysicalMaterial;
  private greenBevelMaterial: THREE.MeshPhysicalMaterial;
  private siliconeMaterial: THREE.MeshPhysicalMaterial;
  private outerFresnelMaterial: THREE.ShaderMaterial;

  constructor(
    contextOrScene?: AquariumContext | THREE.Scene,
    initialPresetOrSpec?: TankPresetId | TankSpec
  ) {
    this.group = new THREE.Group();
    this.group.name = 'TankManagerGroup';

    this.structureGroup = new THREE.Group();
    this.structureGroup.name = 'TankStructure';
    this.group.add(this.structureGroup);

    // Determine initial TankSpec
    if (typeof initialPresetOrSpec === 'string') {
      this.spec = { ...TANK_PRESETS[initialPresetOrSpec] };
    } else if (initialPresetOrSpec && typeof initialPresetOrSpec === 'object') {
      this.spec = { ...initialPresetOrSpec };
    } else if (
      contextOrScene &&
      !('isScene' in contextOrScene) &&
      typeof contextOrScene.getTankDimensions === 'function'
    ) {
      this.spec = { ...contextOrScene.getTankDimensions() };
    } else {
      this.spec = { ...TANK_PRESETS[DEFAULT_TANK_PRESET_ID] };
    }

    // Attach to scene if provided
    if (contextOrScene) {
      if ('isScene' in contextOrScene && (contextOrScene as THREE.Scene).isScene) {
        (contextOrScene as THREE.Scene).add(this.group);
      } else if ('scene' in contextOrScene && contextOrScene.scene) {
        contextOrScene.scene.add(this.group);
      }
    }

    // 1. Ultra-Clear Low-Iron PBR Glass (超白玻璃)
    // Uses clearcoat + high IOR specular reflection with transmission: 0 so Three.js
    // skips the expensive full-scene second transmission pass and stays at 60 FPS!
    this.glassMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xf8ffff),
      transmission: 0,
      ior: 1.52,
      roughness: 0.02,
      metalness: 0.0,
      reflectivity: 0.95,
      specularIntensity: 1.0,
      specularColor: new THREE.Color(0xffffff),
      envMapIntensity: 1.45,
      clearcoat: 1.0,
      clearcoatRoughness: 0.02,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    // 2. Green-Tinted Refractive Bevelled Glass Edges (超白玻璃翠绿切角折光边)
    // Uses transparent physical clearcoat pass (transmission: 0) so back & side
    // bevel rims remain visible through the front glass at all camera angles.
    this.greenBevelMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0x6ad4b8),
      emissive: new THREE.Color(0x164a3e),
      emissiveIntensity: 0.28,
      roughness: 0.05,
      metalness: 0.05,
      ior: 1.52,
      reflectivity: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMapIntensity: 1.75,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });

    // 3. Thin Translucent Silicone Corner Seams (超薄半透明硅胶胶缝)
    this.siliconeMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(0xdff5f0),
      roughness: 0.28,
      metalness: 0.0,
      ior: 1.43,
      clearcoat: 0.6,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.9,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });

    // 4. Outer Glass Grazing Fresnel Glaze
    this.outerFresnelMaterial = createOuterGlassFresnelMaterial();

    // 5. Backdrop Materials (front face visible into tank, back casing face)
    this.backdropFrontMat = new THREE.MeshStandardMaterial({
      color: 0x07090d,
      roughness: 0.95,
      metalness: 0.0,
    });
    this.backdropBackMat = new THREE.MeshStandardMaterial({
      color: 0x14171d,
      roughness: 0.85,
      metalness: 0.08,
    });

    this.rebuildTankGeometry();
  }

  public getSpec(): TankSpec {
    return { ...this.spec };
  }

  public setTankPreset(id: TankPresetId): void {
    const nextSpec = TANK_PRESETS[id];
    if (!nextSpec) return;
    this.onTankChange(nextSpec);
  }

  public getBackdropMode(): BackdropMode {
    return this.backdropMode;
  }

  public async setBackdrop(
    mode: BackdropMode,
    customTextureOrUrl?: THREE.Texture | string | File
  ): Promise<void> {
    this.backdropMode = mode;

    if (mode === 'custom' && customTextureOrUrl !== undefined) {
      await this.loadCustomBackdrop(customTextureOrUrl);
    }

    this.applyBackdropMaterialState();
  }

  public onTankChange(spec: TankSpec): void {
    this.spec = { ...spec };
    this.rebuildTankGeometry();
    if (this.customBackdropTexture) {
      this.fitCustomTextureToTank(this.customBackdropTexture);
    }
    this.applyBackdropMaterialState();
  }

  public update(_dt: number, _elapsed: number): void {
    // Glass & backdrop are static physical structures; hook kept for ITankModule lifecycle.
  }

  public dispose(): void {
    this.disposeStructureMeshes();
    this.glassMaterial.dispose();
    this.greenBevelMaterial.dispose();
    this.siliconeMaterial.dispose();
    this.outerFresnelMaterial.dispose();
    this.backdropFrontMat.dispose();
    this.backdropBackMat.dispose();
    if (this.customBackdropTexture) {
      this.customBackdropTexture.dispose();
      this.customBackdropTexture = null;
    }
    if (this.activeObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
      this.activeObjectUrl = null;
    }
  }

  // ============================================================================
  // Internal Builders
  // ============================================================================

  private rebuildTankGeometry(): void {
    this.disposeStructureMeshes();

    const { width: W, height: H, depth: D, glassThickness: t } = this.spec;
    const dims: TankGeometryDimensions = { width: W, height: H, depth: D, thickness: t };
    const chamfer = Math.max(0.008, t * 0.18);
    const outerW = W + 2 * t;
    const outerD = D + 2 * t;
    const eps = 0.002; // 0.2mm clearance to prevent z-fighting with inner substrate skirts

    // 1. Pedestal Cabinet & EVA Mat strictly below BottomGlass (-t - eps)
    const pedestal = createTankPedestalGroup(dims, eps + 0.0006);
    this.structureGroup.add(pedestal);

    // 2. Bottom Ultra-Clear Glass Slab (y in [-t - eps, -eps])
    const bottomMesh = new THREE.Mesh(
      createChamferedBoxGeometry(outerW, t, outerD, chamfer),
      this.glassMaterial
    );
    bottomMesh.name = 'BottomGlass';
    bottomMesh.position.set(0, -t * 0.5 - eps, 0);
    bottomMesh.renderOrder = 43;
    bottomMesh.receiveShadow = true;
    bottomMesh.raycast = () => {};
    this.structureGroup.add(bottomMesh);

    // 3. Front Ultra-Clear Glass Pane (+Z)
    const frontGeom = createChamferedBoxGeometry(outerW, H, t, chamfer);
    const frontMesh = new THREE.Mesh(frontGeom, this.glassMaterial);
    frontMesh.name = 'FrontGlass';
    frontMesh.position.set(0, H * 0.5, D * 0.5 + t * 0.5 + eps);
    frontMesh.renderOrder = 44;
    frontMesh.raycast = () => {};
    this.structureGroup.add(frontMesh);

    // 4. Left (-X) & Right (+X) Ultra-Clear Glass Panes
    const sideGeom = createChamferedBoxGeometry(t, H, D, chamfer);
    const leftMesh = new THREE.Mesh(sideGeom, this.glassMaterial);
    leftMesh.name = 'LeftGlass';
    leftMesh.position.set(-W * 0.5 - t * 0.5 - eps, H * 0.5, 0);
    leftMesh.renderOrder = 44;
    leftMesh.raycast = () => {};
    this.structureGroup.add(leftMesh);

    const rightMesh = new THREE.Mesh(sideGeom.clone(), this.glassMaterial);
    rightMesh.name = 'RightGlass';
    rightMesh.position.set(W * 0.5 + t * 0.5 + eps, H * 0.5, 0);
    rightMesh.renderOrder = 44;
    rightMesh.raycast = () => {};
    this.structureGroup.add(rightMesh);

    // 5. Back (-Z) Ultra-Clear Glass Pane
    const backGeom = createChamferedBoxGeometry(outerW, H, t, chamfer);
    this.backGlassMesh = new THREE.Mesh(backGeom, this.glassMaterial);
    this.backGlassMesh.name = 'BackGlass';
    this.backGlassMesh.position.set(0, H * 0.5, -D * 0.5 - t * 0.5 - eps);
    this.backGlassMesh.renderOrder = 43;
    this.backGlassMesh.raycast = () => {};
    this.structureGroup.add(this.backGlassMesh);

    // 6. Outer Grazing Fresnel Glaze Planes (Front, Left, Right) for crisp sheen over water
    const glazeGroup = new THREE.Group();
    glazeGroup.name = 'OuterGlassFresnelGlaze';

    const frontGlaze = new THREE.Mesh(new THREE.PlaneGeometry(outerW, H), this.outerFresnelMaterial);
    frontGlaze.position.set(0, H * 0.5, D * 0.5 + t + eps * 2);
    frontGlaze.renderOrder = 48;
    frontGlaze.raycast = () => {};
    glazeGroup.add(frontGlaze);

    const leftGlaze = new THREE.Mesh(new THREE.PlaneGeometry(outerD, H), this.outerFresnelMaterial);
    leftGlaze.rotation.y = -Math.PI * 0.5;
    leftGlaze.position.set(-W * 0.5 - t - eps * 2, H * 0.5, 0);
    leftGlaze.renderOrder = 48;
    leftGlaze.raycast = () => {};
    glazeGroup.add(leftGlaze);

    const rightGlaze = new THREE.Mesh(new THREE.PlaneGeometry(outerD, H), this.outerFresnelMaterial);
    rightGlaze.rotation.y = Math.PI * 0.5;
    rightGlaze.position.set(W * 0.5 + t + eps * 2, H * 0.5, 0);
    rightGlaze.renderOrder = 48;
    rightGlaze.raycast = () => {};
    glazeGroup.add(rightGlaze);

    this.backGlazeMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(outerW, H),
      this.outerFresnelMaterial
    );
    this.backGlazeMesh.rotation.y = Math.PI;
    this.backGlazeMesh.position.set(0, H * 0.5, -D * 0.5 - t - eps * 2);
    this.backGlazeMesh.renderOrder = 48;
    this.backGlazeMesh.raycast = () => {};
    glazeGroup.add(this.backGlazeMesh);

    this.structureGroup.add(glazeGroup);

    // 7. Translucent Silicone Corner & Floor Seams
    const seams = createSiliconeSeamsGroup(dims, this.siliconeMaterial);
    this.structureGroup.add(seams);

    // 8. Green-Tinted Refractive 45° Bevelled Glass Edge Rims
    this.bevelRimGroup = createGreenBevelRimGroup(dims, this.greenBevelMaterial, true, eps);
    this.structureGroup.add(this.bevelRimGroup);

    // 9. Single Watertight 6-Face Opaque Backdrop Board on -Z (for 'black' & 'custom' modes)
    // Eliminates perimeter air-slit gaps and any plane-vs-box Z-fighting when orbiting 360°!
    this.backdropBoardGroup = new THREE.Group();
    this.backdropBoardGroup.name = 'BackdropBoard';

    const boardThick = 0.02;
    const boardCenterZ = -D * 0.5 - t - eps - boardThick * 0.5 - 0.002;
    const sheetH = H + t + eps;
    const sheetCenterY = (H - t - eps) * 0.5;
    const boardMaterials: THREE.Material[] = [
      this.backdropBackMat, // +X
      this.backdropBackMat, // -X
      this.backdropBackMat, // +Y
      this.backdropBackMat, // -Y
      this.backdropFrontMat, // +Z (faces into tank through back glass)
      this.backdropBackMat, // -Z (rear studio casing)
    ];
    const backdropBox = new THREE.Mesh(
      new THREE.BoxGeometry(outerW, sheetH, boardThick),
      boardMaterials
    );
    backdropBox.position.set(0, sheetCenterY, boardCenterZ);
    backdropBox.receiveShadow = true;
    backdropBox.castShadow = false;
    backdropBox.raycast = () => {};
    this.backdropBoardGroup.add(backdropBox);

    this.structureGroup.add(this.backdropBoardGroup);
    this.applyBackdropMaterialState();
  }

  private applyBackdropMaterialState(): void {
    if (!this.backdropBoardGroup) return;

    if (this.backdropMode === 'transparent') {
      this.backdropBoardGroup.visible = false;
      if (this.backGlassMesh) this.backGlassMesh.visible = true;
      if (this.backGlazeMesh) this.backGlazeMesh.visible = true;
      return;
    }

    this.backdropBoardGroup.visible = true;
    if (this.backGlassMesh) this.backGlassMesh.visible = true;
    if (this.backGlazeMesh) this.backGlazeMesh.visible = false;

    if (this.backdropMode === 'black') {
      this.backdropFrontMat.map = null;
      this.backdropFrontMat.color.setHex(0x07090d);
      this.backdropFrontMat.roughness = 0.96;
      this.backdropFrontMat.metalness = 0.0;
      this.backdropFrontMat.needsUpdate = true;
    } else if (this.backdropMode === 'custom') {
      if (this.customBackdropTexture) {
        this.backdropFrontMat.map = this.customBackdropTexture;
        this.backdropFrontMat.color.setHex(0xffffff);
        this.backdropFrontMat.roughness = 0.65;
        this.backdropFrontMat.metalness = 0.0;
      } else {
        // Fallback sleek deep aqua-slate until user selects an image
        this.backdropFrontMat.map = null;
        this.backdropFrontMat.color.setHex(0x101c24);
        this.backdropFrontMat.roughness = 0.85;
      }
      this.backdropFrontMat.needsUpdate = true;
    }
  }

  private async loadCustomBackdrop(source: THREE.Texture | string | File): Promise<void> {
    if (source instanceof THREE.Texture) {
      this.installCustomTexture(source);
      return;
    }

    let url: string;
    let createdObjectUrl: string | null = null;

    if (source instanceof File) {
      createdObjectUrl = URL.createObjectURL(source);
      url = createdObjectUrl;
    } else {
      url = source;
    }

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    if (this.activeObjectUrl && this.activeObjectUrl !== createdObjectUrl) {
      URL.revokeObjectURL(this.activeObjectUrl);
    }
    this.activeObjectUrl = createdObjectUrl;

    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    this.installCustomTexture(tex, img.naturalWidth || img.width, img.naturalHeight || img.height);
  }

  private installCustomTexture(tex: THREE.Texture, imgW?: number, imgH?: number): void {
    if (this.customBackdropTexture && this.customBackdropTexture !== tex) {
      this.customBackdropTexture.dispose();
    }

    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;

    const width =
      imgW ||
      (tex.image && typeof (tex.image as { width?: number }).width === 'number'
        ? (tex.image as { width: number }).width
        : 16);
    const height =
      imgH ||
      (tex.image && typeof (tex.image as { height?: number }).height === 'number'
        ? (tex.image as { height: number }).height
        : 9);

    this.customImageAspect = height > 0 ? width / height : 16 / 9;
    this.fitCustomTextureToTank(tex);
    this.customBackdropTexture = tex;
  }

  /**
   * Fits the user-uploaded backdrop texture cleanly to the current tank backplate
   * using CSS `object-fit: cover` UV math so images NEVER stretch or distort.
   */
  private fitCustomTextureToTank(tex: THREE.Texture): void {
    const outerW = this.spec.width + 2 * this.spec.glassThickness;
    const totalH = this.spec.height + this.spec.glassThickness;
    const tankAspect = totalH > 0 ? outerW / totalH : 2.0;
    const imgAspect = this.customImageAspect > 0 ? this.customImageAspect : tankAspect;

    if (imgAspect > tankAspect) {
      // Image is wider than tank backplate: fit height 100%, crop left/right symmetrically
      const repeatX = tankAspect / imgAspect;
      tex.repeat.set(repeatX, 1);
      tex.offset.set((1 - repeatX) * 0.5, 0);
    } else {
      // Image is taller than tank backplate: fit width 100%, crop top/bottom symmetrically
      const repeatY = imgAspect / tankAspect;
      tex.repeat.set(1, repeatY);
      tex.offset.set(0, (1 - repeatY) * 0.5);
    }
    tex.needsUpdate = true;
  }

  private disposeStructureMeshes(): void {
    this.structureGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        obj.geometry.dispose();
      }
    });
    this.structureGroup.clear();
    this.backGlassMesh = null;
    this.backGlazeMesh = null;
    this.backdropBoardGroup = null;
    this.bevelRimGroup = null;
  }
}

export default TankManager;
