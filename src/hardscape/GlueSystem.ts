import * as THREE from 'three';
import type { GlueAnchor, PlacedHardscape } from '../types/aquarium';

export interface HardscapeGlueHit {
  hardscapeUid: string;
  worldPoint: THREE.Vector3;
  worldNormal: THREE.Vector3;
  anchor: GlueAnchor;
  distance: number;
}

interface GlueBondVisual {
  childUid: string;
  anchor: GlueAnchor;
  localSpinY: number;
  gelMesh: THREE.Mesh;
}

const _up = new THREE.Vector3(0, 1, 0);
const _normalMat = new THREE.Matrix3();
const _invMat = new THREE.Matrix4();
const _alignQuat = new THREE.Quaternion();
const _spinQuat = new THREE.Quaternion();

export class GlueSystem {
  public readonly group: THREE.Group;

  private readonly previewGroup: THREE.Group;
  private readonly previewRing: THREE.Mesh;
  private readonly previewDrop: THREE.Mesh;
  private readonly gelGeometry: THREE.BufferGeometry;
  private readonly curedGelMaterial: THREE.MeshPhysicalMaterial;
  private readonly bonds = new Map<string, GlueBondVisual>();

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'aquascape-glue-system';

    // Hover preview indicator for Aquascape Glue tool
    this.previewGroup = new THREE.Group();
    this.previewGroup.name = 'glue-hover-preview';
    this.previewGroup.visible = false;

    const ringGeom = new THREE.RingGeometry(0.055, 0.092, 28);
    ringGeom.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38f2c8,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.previewRing = new THREE.Mesh(ringGeom, ringMat);
    this.previewRing.position.y = 0.004;

    const dropGeom = new THREE.SphereGeometry(0.042, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58);
    dropGeom.scale(1.0, 0.48, 1.0);
    const dropMat = new THREE.MeshPhysicalMaterial({
      color: 0xdffcf7,
      emissive: 0x166e5c,
      emissiveIntensity: 0.35,
      roughness: 0.12,
      transmission: 0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    this.previewDrop = new THREE.Mesh(dropGeom, dropMat);

    const stemGeom = new THREE.CylinderGeometry(0.006, 0.006, 0.11, 8);
    stemGeom.translate(0, 0.055, 0);
    const stemMesh = new THREE.Mesh(
      stemGeom,
      new THREE.MeshBasicMaterial({
        color: 0x56ffe0,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      })
    );

    this.previewGroup.add(this.previewRing, this.previewDrop, stemMesh);
    this.group.add(this.previewGroup);

    // Subtle organic flattened cyanoacrylate cured-glue cushion geometry
    const gel = new THREE.SphereGeometry(0.048, 12, 8);
    gel.scale(1.15, 0.36, 1.05);
    this.gelGeometry = gel;
    this.curedGelMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xebf2f0,
      roughness: 0.32,
      metalness: 0.0,
      transmission: 0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
  }

  /**
   * Updates the visual hover ring + wet gel bead cue on target hardscape surfaces.
   */
  public setPreview(worldPoint: THREE.Vector3 | null, worldNormal?: THREE.Vector3): void {
    if (!worldPoint) {
      this.previewGroup.visible = false;
      return;
    }

    this.previewGroup.visible = true;
    this.previewGroup.position.copy(worldPoint);
    const n = worldNormal ? worldNormal.clone().normalize() : _up;
    this.previewGroup.quaternion.setFromUnitVectors(_up, n);
  }

  /**
   * Converts a world-space surface hit on a parent hardscape object into a parent-local GlueAnchor.
   */
  public createAnchorFromWorldHit(
    parent: PlacedHardscape,
    worldPoint: THREE.Vector3,
    worldNormal: THREE.Vector3
  ): GlueAnchor {
    parent.mesh.updateMatrixWorld(true);
    _invMat.copy(parent.mesh.matrixWorld).invert();

    const localPosition = worldPoint.clone().applyMatrix4(_invMat);
    const localNormal = worldNormal
      .clone()
      .transformDirection(_invMat)
      .normalize();

    return {
      parentHardscapeId: parent.uid,
      localPosition,
      localNormal,
    };
  }

  /**
   * Resolves a GlueAnchor back into live world-space position, normal, and surface-aligned rotation
   * as the parent rock/driftwood moves, settles under physics, rotates, or scales.
   */
  public resolveAnchorWorld(
    anchor: GlueAnchor,
    getHardscapeById: (uid: string) => PlacedHardscape | undefined,
    localSpinY = 0
  ): {
    position: THREE.Vector3;
    normal: THREE.Vector3;
    quaternion: THREE.Quaternion;
  } | null {
    const parent = getHardscapeById(anchor.parentHardscapeId);
    if (!parent) return null;

    parent.mesh.updateMatrixWorld(true);
    const position = anchor.localPosition.clone().applyMatrix4(parent.mesh.matrixWorld);

    _normalMat.getNormalMatrix(parent.mesh.matrixWorld);
    const normal = anchor.localNormal.clone().applyMatrix3(_normalMat).normalize();
    if (normal.lengthSq() < 1e-6) {
      normal.set(0, 1, 0);
    }

    // Align child local +Y with surface normal (blended gently upward for natural epiphyte/stone posture)
    const blendedUp = normal.clone().lerp(_up, 0.22).normalize();
    _alignQuat.setFromUnitVectors(_up, blendedUp);
    _spinQuat.setFromAxisAngle(_up, localSpinY);
    const quaternion = _alignQuat.clone().multiply(_spinQuat);

    return { position, normal, quaternion };
  }

  /**
   * Raycasts against placed hardscape meshes to find an aquascape glue attachment target.
   */
  public raycastSurface(
    raycaster: THREE.Raycaster,
    placedItems: PlacedHardscape[],
    excludeUid?: string
  ): HardscapeGlueHit | null {
    const targets: THREE.Object3D[] = [];
    for (const item of placedItems) {
      if (item.uid === excludeUid) continue;
      if (excludeUid && item.glueAnchor?.parentHardscapeId === excludeUid) continue;
      targets.push(item.mesh);
    }
    if (targets.length === 0) return null;

    const hits = raycaster.intersectObjects(targets, true);
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      let hsUid: string | undefined;
      while (cur) {
        if (cur.userData?.hardscapeUid) {
          hsUid = cur.userData.hardscapeUid as string;
          break;
        }
        cur = cur.parent;
      }
      if (!hsUid || hsUid === excludeUid) continue;

      const parent = placedItems.find((p) => p.uid === hsUid);
      if (!parent) continue;

      const worldNormal = new THREE.Vector3(0, 1, 0);
      if (hit.face) {
        _normalMat.getNormalMatrix(hit.object.matrixWorld);
        worldNormal.copy(hit.face.normal).applyMatrix3(_normalMat).normalize();
      }
      // Ensure outward normal faces toward incoming ray
      if (worldNormal.dot(raycaster.ray.direction) > 0) {
        worldNormal.negate();
      }

      const anchor = this.createAnchorFromWorldHit(parent, hit.point, worldNormal);
      return {
        hardscapeUid: hsUid,
        worldPoint: hit.point.clone(),
        worldNormal,
        anchor,
        distance: hit.distance,
      };
    }

    return null;
  }

  /**
   * Registers a glued child hardscape bond and spawns a subtle cured-glue gel cushion marker.
   */
  public registerHardscapeBond(childUid: string, anchor: GlueAnchor, localSpinY = 0): void {
    this.removeBond(childUid);
    const gelMesh = new THREE.Mesh(this.gelGeometry, this.curedGelMaterial);
    gelMesh.name = `cured-glue-${childUid}`;
    gelMesh.renderOrder = 2;
    this.group.add(gelMesh);

    this.bonds.set(childUid, {
      childUid,
      anchor: {
        parentHardscapeId: anchor.parentHardscapeId,
        localPosition: anchor.localPosition.clone(),
        localNormal: anchor.localNormal.clone(),
      },
      localSpinY,
      gelMesh,
    });
  }

  public removeBond(childUid: string): void {
    const existing = this.bonds.get(childUid);
    if (!existing) return;
    this.group.remove(existing.gelMesh);
    this.bonds.delete(childUid);
  }

  public removeBondsForParent(parentUid: string): string[] {
    const orphaned: string[] = [];
    for (const [childUid, bond] of this.bonds.entries()) {
      if (bond.anchor.parentHardscapeId === parentUid) {
        this.group.remove(bond.gelMesh);
        this.bonds.delete(childUid);
        orphaned.push(childUid);
      }
    }
    return orphaned;
  }

  public clearAllBonds(): void {
    for (const bond of this.bonds.values()) {
      this.group.remove(bond.gelMesh);
    }
    this.bonds.clear();
  }

  /**
   * Updates glued child hardscape transforms and cured-glue visuals every frame.
   */
  public update(
    elapsed: number,
    waterLevelRatio: number,
    getHardscapeById: (uid: string) => PlacedHardscape | undefined,
    onChildSynced?: (child: PlacedHardscape) => void
  ): void {
    if (this.previewGroup.visible) {
      const pulse = 1.0 + Math.sin(elapsed * 5.2) * 0.1;
      this.previewRing.scale.setScalar(pulse);
    }

    // Cured aquascape glue looks subtly frosted white when dry and nearly clear underwater
    this.curedGelMaterial.opacity = THREE.MathUtils.lerp(0.42, 0.16, waterLevelRatio);

    for (const bond of this.bonds.values()) {
      const child = getHardscapeById(bond.childUid);
      const resolved = this.resolveAnchorWorld(bond.anchor, getHardscapeById, bond.localSpinY);
      if (!child || !resolved) {
        bond.gelMesh.visible = false;
        continue;
      }

      bond.gelMesh.visible = true;
      bond.gelMesh.position.copy(resolved.position);
      bond.gelMesh.quaternion.setFromUnitVectors(_up, resolved.normal);

      // Seat child hardscape flush onto parent surface with slight natural embed
      const nextX = resolved.position.x - resolved.normal.x * 0.015;
      const nextY = resolved.position.y - resolved.normal.y * 0.015;
      const nextZ = resolved.position.z - resolved.normal.z * 0.015;
      const dx = child.position.x - nextX;
      const dy = child.position.y - nextY;
      const dz = child.position.z - nextZ;
      const qDot = Math.abs(child.mesh.quaternion.dot(resolved.quaternion));
      if (dx * dx + dy * dy + dz * dz < 1e-10 && qDot > 0.999999) {
        continue;
      }

      child.position.set(nextX, nextY, nextZ);
      child.mesh.position.copy(child.position);
      child.mesh.quaternion.copy(resolved.quaternion);
      child.rotation.copy(child.mesh.rotation);

      onChildSynced?.(child);
    }
  }

  public dispose(): void {
    this.clearAllBonds();
    this.previewRing.geometry.dispose();
    (this.previewRing.material as THREE.Material).dispose();
    this.previewDrop.geometry.dispose();
    (this.previewDrop.material as THREE.Material).dispose();
    this.gelGeometry.dispose();
    this.curedGelMaterial.dispose();
  }
}
