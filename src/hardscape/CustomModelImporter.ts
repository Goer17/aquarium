import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HardscapeAssetDef, TankSpec } from '../types/aquarium';
import type { LocalColliderBox } from './ProceduralHardscape';
import { applyWetSubmergedShader } from './ProceduralTextures';

export interface ImportedCustomPrototype {
  assetDef: HardscapeAssetDef;
  templateGroup: THREE.Group;
  localBoundingBox: THREE.Box3;
  boundingRadius: number;
  colliderBoxes: LocalColliderBox[];
  localCrevicePoints: THREE.Vector3[];
  localOverhangPoints: THREE.Vector3[];
  localPerchPoints: THREE.Vector3[];
  mass: number;
}

export class CustomModelImporter {
  private readonly loader = new GLTFLoader();
  private readonly customPrototypes = new Map<string, ImportedCustomPrototype>();
  private counter = 1;

  public getPrototype(assetId: string): ImportedCustomPrototype | undefined {
    return this.customPrototypes.get(assetId);
  }

  public getAllCustomAssetDefs(): HardscapeAssetDef[] {
    return Array.from(this.customPrototypes.values()).map((p) => p.assetDef);
  }

  /**
   * Parses an offline user-uploaded .glb / .gltf File (or ArrayBuffer), auto-centers pivot at bottom base (y=0),
   * normalizes max dimension to ~25% of current tank width, enables shadows & wet shader, and builds compound colliders.
   */
  public async loadFromFile(
    file: File,
    tankSpec: TankSpec
  ): Promise<ImportedCustomPrototype> {
    const buffer = await file.arrayBuffer();
    const cleanBaseName = file.name.replace(/\.(glb|gltf)$/i, '').trim() || `自定义模型 ${this.counter}`;
    return this.loadFromArrayBuffer(buffer, cleanBaseName, tankSpec);
  }

  public async loadFromArrayBuffer(
    buffer: ArrayBuffer,
    displayName: string,
    tankSpec: TankSpec
  ): Promise<ImportedCustomPrototype> {
    const isBinaryGlb = this.detectGlbMagic(buffer);
    const parseInput: ArrayBuffer | string = isBinaryGlb
      ? buffer
      : new TextDecoder('utf-8').decode(buffer);

    const gltf = await new Promise<GLTF>((resolve, reject) => {
      this.loader.parse(
        parseInput,
        '',
        (result) => resolve(result),
        (err) => reject(err instanceof Error ? err : new Error(String(err)))
      );
    });

    const rawScene = gltf.scene || (gltf.scenes && gltf.scenes[0]);
    if (!rawScene) {
      throw new Error('GLTF 文件中未找到有效的 3D 场景网格');
    }

    rawScene.updateMatrixWorld(true);
    const rawBox = new THREE.Box3().setFromObject(rawScene);
    if (rawBox.isEmpty()) {
      throw new Error('导入的 GLTF 模型不包含可见几何体');
    }

    const rawSize = new THREE.Vector3();
    const rawCenter = new THREE.Vector3();
    rawBox.getSize(rawSize);
    rawBox.getCenter(rawCenter);

    const maxRawDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 1e-4);
    // Normalize maximum dimension to ~25% of current tank width (clamped safely within tank height)
    const targetMaxDim = THREE.MathUtils.clamp(
      tankSpec.width * 0.25,
      0.32,
      Math.max(0.45, tankSpec.height * 0.72)
    );
    const normScale = targetMaxDim / maxRawDim;

    const templateGroup = new THREE.Group();
    const assetId = `custom_gltf_${Date.now()}_${this.counter++}`;
    templateGroup.name = `custom-template-${assetId}`;

    const contentGroup = rawScene.clone(true);
    contentGroup.scale.setScalar(normScale);
    contentGroup.position.set(
      -rawCenter.x * normScale,
      -rawBox.min.y * normScale,
      -rawCenter.z * normScale
    );

    let meshIdx = 0;
    contentGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        if (mesh.geometry && !mesh.geometry.attributes.normal) {
          mesh.geometry.computeVertexNormals();
        }

        const upgradeMat = (m: THREE.Material): THREE.Material => {
          const cloned = m.clone();
          if ((cloned as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
            applyWetSubmergedShader(
              cloned as THREE.MeshStandardMaterial,
              `custom-${assetId}-${meshIdx++}`
            );
          }
          return cloned;
        };

        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(upgradeMat);
        } else if (mesh.material) {
          mesh.material = upgradeMat(mesh.material);
        } else {
          const fallback = new THREE.MeshStandardMaterial({
            color: 0x7b7872,
            roughness: 0.75,
            metalness: 0.05,
          });
          applyWetSubmergedShader(fallback, `custom-fb-${assetId}`);
          mesh.material = fallback;
        }
      }
    });

    templateGroup.add(contentGroup);
    templateGroup.updateMatrixWorld(true);

    const normBox = new THREE.Box3().setFromObject(templateGroup);
    const normSize = new THREE.Vector3();
    normBox.getSize(normSize);
    const boundingRadius = normSize.length() * 0.5;

    // Extract compound physics boxes from child meshes (up to 6 boxes) or clean 2-tier bounding fallback
    const colliderBoxes = this.buildCompoundColliders(templateGroup, normBox);

    const hx = normSize.x * 0.5;
    const hz = normSize.z * 0.5;
    const localCrevicePoints = [
      new THREE.Vector3(hx * 0.72, 0.08, hz * 0.4),
      new THREE.Vector3(-hx * 0.72, 0.08, -hz * 0.4),
    ];
    const localOverhangPoints = [new THREE.Vector3(0, normSize.y * 0.42, hz * 0.55)];
    const localPerchPoints = [
      new THREE.Vector3(0, normSize.y * 0.94, 0),
      new THREE.Vector3(hx * 0.4, normSize.y * 0.6, 0),
    ];

    const assetDef: HardscapeAssetDef = {
      id: assetId,
      name: displayName,
      enName: displayName,
      category: 'custom',
      subcategory: '自定义模型',
      description: '用户本地导入的自定义 3D 造景模型 (.glb / .gltf)',
      defaultScale: 1.0,
      sizeClass: normSize.length() < 0.9 ? 'small' : 'large',
      canGlue: normSize.length() < 1.0,
      previewColor: '#637a74',
      accentColor: '#98b8af',
      tags: ['自定义', 'custom', 'glb', 'gltf', displayName],
    };

    const volumeApprox = Math.max(0.15, normSize.x * normSize.y * normSize.z);
    const mass = THREE.MathUtils.clamp(volumeApprox * 2.4, 0.6, 8.0);

    const proto: ImportedCustomPrototype = {
      assetDef,
      templateGroup,
      localBoundingBox: normBox,
      boundingRadius,
      colliderBoxes,
      localCrevicePoints,
      localOverhangPoints,
      localPerchPoints,
      mass,
    };

    this.customPrototypes.set(assetId, proto);
    return proto;
  }

  public instantiateCustomMesh(uid: string, proto: ImportedCustomPrototype): THREE.Group {
    const group = proto.templateGroup.clone(true);
    group.name = `custom-hardscape-${proto.assetDef.id}-${uid}`;

    const meta = {
      kind: 'hardscape',
      surface: 'hardscape',
      hardscapeUid: uid,
      assetId: proto.assetDef.id,
      category: 'custom',
      isCustomModel: true,
      canGlue: Boolean(proto.assetDef.canGlue),
    };

    group.userData = { ...meta };
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        obj.userData = { ...obj.userData, ...meta };
      }
    });

    return group;
  }

  private detectGlbMagic(buffer: ArrayBuffer): boolean {
    if (buffer.byteLength < 4) return false;
    const view = new DataView(buffer);
    // ASCII 'glTF' in little-endian = 0x46546C67
    return view.getUint32(0, true) === 0x46546c67;
  }

  private buildCompoundColliders(
    root: THREE.Group,
    overallBox: THREE.Box3
  ): LocalColliderBox[] {
    const childBoxes: THREE.Box3[] = [];
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const b = new THREE.Box3().setFromObject(obj);
        if (!b.isEmpty()) {
          childBoxes.push(b);
        }
      }
    });

    if (childBoxes.length >= 2 && childBoxes.length <= 6) {
      return childBoxes.map((b) => {
        const sz = new THREE.Vector3();
        const ctr = new THREE.Vector3();
        b.getSize(sz);
        b.getCenter(ctr);
        return {
          halfExtents: new THREE.Vector3(
            Math.max(0.03, sz.x * 0.46),
            Math.max(0.03, sz.y * 0.48),
            Math.max(0.03, sz.z * 0.46)
          ),
          offset: ctr,
        };
      });
    }

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    overallBox.getSize(size);
    overallBox.getCenter(center);

    return [
      {
        halfExtents: new THREE.Vector3(
          Math.max(0.04, size.x * 0.42),
          Math.max(0.04, size.y * 0.26),
          Math.max(0.04, size.z * 0.42)
        ),
        offset: new THREE.Vector3(center.x, size.y * 0.26, center.z),
      },
      {
        halfExtents: new THREE.Vector3(
          Math.max(0.03, size.x * 0.30),
          Math.max(0.03, size.y * 0.24),
          Math.max(0.03, size.z * 0.30)
        ),
        offset: new THREE.Vector3(center.x, size.y * 0.72, center.z),
      },
    ];
  }

  public dispose(): void {
    for (const proto of this.customPrototypes.values()) {
      proto.templateGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mat) => mat.dispose());
          } else {
            m.material?.dispose();
          }
        }
      });
    }
    this.customPrototypes.clear();
  }
}
