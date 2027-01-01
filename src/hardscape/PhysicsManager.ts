import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import type { TankSpec } from '../types/aquarium';
import type { LocalColliderBox } from './ProceduralHardscape';

export interface PhysicsBodyRecord {
  uid: string;
  body: CANNON.Body;
  baseColliderBoxes: LocalColliderBox[];
  unscaledHeight: number;
  baseMass: number;
  scale: THREE.Vector3;
  localComOffset: THREE.Vector3;
  uprightInSoil: boolean;
  soilEmbedDepth: number;
  needsVisualSync: boolean;
  isDragging: boolean;
  isGlued: boolean;
  isPinned: boolean;
}

const _tmpQuat = new THREE.Quaternion();
const _tmpQuat2 = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpVec = new THREE.Vector3();

/**
 * Samples the minimum substrate height across (x, z) and 8 perimeter points around the root footprint
 * so even on steep slopes zero downhill roots float above the soil, while clamping safely above y = 0.015.
 */
export function computeSoilInsertionY(
  x: number,
  z: number,
  soilEmbedDepth: number,
  scaleXZ: number,
  getHeightAt: (wx: number, wz: number) => number
): { plantedY: number; minFootprintY: number; actualEmbed: number } {
  let minFootprintY = getHeightAt(x, z);
  const footprintRadius = 0.32 * Math.max(0.35, scaleXZ);
  for (let k = 0; k < 8; k++) {
    const ang = (k / 8) * Math.PI * 2;
    const h = getHeightAt(
      x + Math.cos(ang) * footprintRadius,
      z + Math.sin(ang) * footprintRadius
    );
    if (h < minFootprintY) {
      minFootprintY = h;
    }
  }
  const maxSafeEmbed = Math.max(0.02, minFootprintY - 0.015);
  const actualEmbed = Math.min(soilEmbedDepth, maxSafeEmbed * 0.78);
  const plantedY = Math.max(0.015, minFootprintY - actualEmbed);
  return { plantedY, minFootprintY, actualEmbed };
}

export class PhysicsManager {
  public readonly world: CANNON.World;

  private readonly substratePhysMat: CANNON.Material;
  private readonly wallPhysMat: CANNON.Material;
  private readonly hardscapePhysMat: CANNON.Material;

  private tankSpec: TankSpec;
  private wallBodies: CANNON.Body[] = [];
  private floorBody: CANNON.Body | null = null;

  private heightfieldBody: CANNON.Body | null = null;
  private heightfieldShape: CANNON.Heightfield | null = null;
  private heightMatrix: number[][] = [];
  private hfNx = 0;
  private hfNz = 0;
  private hfElementSize = 0.15;

  private readonly records = new Map<string, PhysicsBodyRecord>();
  private waterFilledRatio = 0;

  constructor(initialSpec: TankSpec, getHeightAt: (x: number, z: number) => number) {
    this.tankSpec = initialSpec;

    this.world = new CANNON.World();
    this.world.gravity.set(0, -24.0, 0);
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    this.world.allowSleep = true;

    const solver = this.world.solver as CANNON.GSSolver;
    solver.iterations = 14;
    solver.tolerance = 0.001;

    this.substratePhysMat = new CANNON.Material('substrate');
    this.wallPhysMat = new CANNON.Material('tankWall');
    this.hardscapePhysMat = new CANNON.Material('hardscape');

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.hardscapePhysMat, this.substratePhysMat, {
        friction: 0.90,
        restitution: 0.01,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 4,
      })
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.hardscapePhysMat, this.hardscapePhysMat, {
        friction: 0.84,
        restitution: 0.015,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 4,
      })
    );

    this.world.addContactMaterial(
      new CANNON.ContactMaterial(this.hardscapePhysMat, this.wallPhysMat, {
        friction: 0.25,
        restitution: 0.01,
        contactEquationStiffness: 1e7,
        contactEquationRelaxation: 4,
      })
    );

    this.rebuildTankBounds();
    this.rebuildHeightfield(getHeightAt);
  }

  public setWaterLevelRatio(ratio: number): void {
    this.waterFilledRatio = THREE.MathUtils.clamp(ratio, 0, 1);
    // Submerged items experience gentle water drag and slightly buoyant settling
    const g = THREE.MathUtils.lerp(-24.0, -14.5, this.waterFilledRatio);
    this.world.gravity.set(0, g, 0);
  }

  private rebuildTankBounds(): void {
    if (this.floorBody) {
      this.world.removeBody(this.floorBody);
      this.floorBody = null;
    }
    for (const wb of this.wallBodies) {
      this.world.removeBody(wb);
    }
    this.wallBodies = [];

    const W = this.tankSpec.width;
    const H = this.tankSpec.height;
    const D = this.tankSpec.depth;

    // Static inner tank glass floor safety plane at y = 0
    const floor = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.wallPhysMat,
    });
    floor.addShape(new CANNON.Plane());
    floor.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    floor.position.set(0, 0, 0);
    this.world.addBody(floor);
    this.floorBody = floor;

    // 4 thick static wall boxes extending well above top rim so high drops stay inside tank
    const wallThick = 0.8;
    const halfThick = wallThick * 0.5;
    const wallH = Math.max(6.0, H * 3.0);

    const specs: Array<{ pos: [number, number, number]; half: [number, number, number] }> = [
      // Left (-X)
      {
        pos: [-W * 0.5 - halfThick, wallH * 0.5, 0],
        half: [halfThick, wallH * 0.5, D * 0.5 + wallThick],
      },
      // Right (+X)
      {
        pos: [W * 0.5 + halfThick, wallH * 0.5, 0],
        half: [halfThick, wallH * 0.5, D * 0.5 + wallThick],
      },
      // Back (-Z)
      {
        pos: [0, wallH * 0.5, -D * 0.5 - halfThick],
        half: [W * 0.5 + wallThick, wallH * 0.5, halfThick],
      },
      // Front (+Z)
      {
        pos: [0, wallH * 0.5, D * 0.5 + halfThick],
        half: [W * 0.5 + wallThick, wallH * 0.5, halfThick],
      },
    ];

    for (const s of specs) {
      const b = new CANNON.Body({
        mass: 0,
        type: CANNON.Body.STATIC,
        material: this.wallPhysMat,
      });
      b.addShape(new CANNON.Box(new CANNON.Vec3(s.half[0], s.half[1], s.half[2])));
      b.position.set(s.pos[0], s.pos[1], s.pos[2]);
      this.world.addBody(b);
      this.wallBodies.push(b);
    }
  }

  /**
   * Builds uniform-elementSize CANNON.Heightfield aligned 1:1 with world [-W/2, +W/2] x [-D/2, +D/2].
   * Local Heightfield (+X = xi*es, +Y = yi*es, +Z = height) rotated -90deg around X maps to:
   *   worldX = -W/2 + xi * es
   *   worldY = +height
   *   worldZ = +D/2 - yi * es
   */
  public rebuildHeightfield(getHeightAt: (x: number, z: number) => number): void {
    if (this.heightfieldBody) {
      this.world.removeBody(this.heightfieldBody);
      this.heightfieldBody = null;
      this.heightfieldShape = null;
    }

    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;

    const nxSegs = 48;
    this.hfElementSize = W / nxSegs;
    const nzSegs = Math.max(10, Math.ceil(D / this.hfElementSize));

    this.hfNx = nxSegs + 1;
    this.hfNz = nzSegs + 1;
    this.heightMatrix = new Array(this.hfNx);

    for (let xi = 0; xi < this.hfNx; xi++) {
      const col = new Array<number>(this.hfNz);
      const wx = -W * 0.5 + xi * this.hfElementSize;
      for (let yi = 0; yi < this.hfNz; yi++) {
        const wz = D * 0.5 - yi * this.hfElementSize;
        col[yi] = getHeightAt(wx, wz);
      }
      this.heightMatrix[xi] = col;
    }

    const shape = new CANNON.Heightfield(this.heightMatrix, {
      elementSize: this.hfElementSize,
      minValue: -2.0,
    });

    const body = new CANNON.Body({
      mass: 0,
      type: CANNON.Body.STATIC,
      material: this.substratePhysMat,
    });
    body.addShape(shape);
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    body.position.set(-W * 0.5, 0, D * 0.5);

    this.world.addBody(body);
    this.heightfieldShape = shape;
    this.heightfieldBody = body;
  }

  /**
   * Fast in-place Heightfield sync after Shovel sculpting or slope preset changes.
   * Wakes nearby dynamic bodies and prevents rising terrain from burying sleeping rocks.
   */
  public syncHeightfield(
    getHeightAt: (x: number, z: number) => number,
    sculptRegion?: { x: number; z: number; radius: number }
  ): void {
    if (!this.heightfieldShape || !this.heightfieldBody) {
      this.rebuildHeightfield(getHeightAt);
      return;
    }

    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const es = this.hfElementSize;

    for (let xi = 0; xi < this.hfNx; xi++) {
      const wx = -W * 0.5 + xi * es;
      const col = this.heightMatrix[xi];
      for (let yi = 0; yi < this.hfNz; yi++) {
        const wz = D * 0.5 - yi * es;
        col[yi] = getHeightAt(wx, wz);
      }
    }

    this.heightfieldShape.minValue = -2.0;
    this.heightfieldShape.updateMaxValue();
    this.heightfieldShape.update();
    this.heightfieldBody.updateAABB();

    for (const rec of this.records.values()) {
      if (rec.isGlued || rec.isDragging) continue;

      const meshPos = this.getBodyBasePosition(rec, _tmpVec);
      if (sculptRegion) {
        const dist = Math.hypot(meshPos.x - sculptRegion.x, meshPos.z - sculptRegion.z);
        if (dist > sculptRegion.radius + 1.5) continue;
      }

      const groundY = getHeightAt(meshPos.x, meshPos.z);
      if (rec.isPinned) {
        if (rec.uprightInSoil) {
          const { plantedY, minFootprintY } = computeSoilInsertionY(
            meshPos.x,
            meshPos.z,
            rec.soilEmbedDepth * Math.min(1.25, rec.scale.y),
            Math.max(rec.scale.x, rec.scale.z),
            getHeightAt
          );
          // Re-seat planted upright roots if soil rose over trunk or was dug lower beneath roots
          if (meshPos.y > minFootprintY - 0.03 || groundY > meshPos.y + 0.36) {
            meshPos.y = plantedY;
            this.setMeshTransformToBody(rec, meshPos, this.getBodyQuaternion(rec, _tmpQuat));
            rec.needsVisualSync = true;
          }
        } else if (groundY > meshPos.y + 0.02) {
          meshPos.y = groundY - 0.02;
          this.setMeshTransformToBody(rec, meshPos, this.getBodyQuaternion(rec, _tmpQuat));
          rec.needsVisualSync = true;
        }
      } else {
        if (groundY > meshPos.y) {
          meshPos.y = groundY + 0.01;
          this.setMeshTransformToBody(rec, meshPos, this.getBodyQuaternion(rec, _tmpQuat));
          rec.needsVisualSync = true;
        }
        rec.body.wakeUp();
      }
    }
  }

  /**
   * Registers a rigid body for a placed hardscape item or custom imported GLTF mesh.
   */
  public addHardscapeBody(params: {
    uid: string;
    colliderBoxes: LocalColliderBox[];
    unscaledHeight: number;
    mass: number;
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    scale: THREE.Vector3;
    isGlued: boolean;
    skipDropPhysics: boolean;
    uprightInSoil?: boolean;
    soilEmbedDepth?: number;
  }): PhysicsBodyRecord {
    this.removeBody(params.uid);

    const uprightInSoil = Boolean(params.uprightInSoil);
    const soilEmbedDepth = params.soilEmbedDepth ?? 0.055;
    const isKinematic = params.isGlued || params.skipDropPhysics;
    const comRatio = uprightInSoil ? 0.06 : 0.36;
    const localComOffset = new THREE.Vector3(
      0,
      Math.max(0.025, params.unscaledHeight * comRatio * params.scale.y),
      0
    );

    const body = new CANNON.Body({
      mass: isKinematic ? 0 : Math.max(0.25, params.mass),
      type: isKinematic ? CANNON.Body.KINEMATIC : CANNON.Body.DYNAMIC,
      material: this.hardscapePhysMat,
      linearDamping: THREE.MathUtils.lerp(0.55, 0.82, this.waterFilledRatio),
      angularDamping: uprightInSoil
        ? 0.94
        : THREE.MathUtils.lerp(0.78, 0.90, this.waterFilledRatio),
      allowSleep: true,
      sleepSpeedLimit: 0.08,
      sleepTimeLimit: 0.35,
    });

    if (uprightInSoil) {
      // Heavily stabilize pitch & roll so upright trees/stones fall vertically without tipping onto their side
      body.angularFactor.set(0.12, 0.5, 0.12);
    }

    if (params.isGlued) {
      // Glued accents track their parent surface rigidly and must NOT push their parent dynamic body!
      body.collisionResponse = false;
    }

    this.populateCompoundShapes(body, params.colliderBoxes, params.scale, localComOffset);

    const rec: PhysicsBodyRecord = {
      uid: params.uid,
      body,
      baseColliderBoxes: params.colliderBoxes,
      unscaledHeight: params.unscaledHeight,
      baseMass: Math.max(0.25, params.mass),
      scale: params.scale.clone(),
      localComOffset,
      uprightInSoil,
      soilEmbedDepth,
      needsVisualSync: false,
      isDragging: false,
      isGlued: params.isGlued,
      isPinned: params.skipDropPhysics,
    };

    this.setMeshTransformToBody(rec, params.position, params.quaternion);
    this.world.addBody(body);
    this.records.set(params.uid, rec);
    return rec;
  }

  private populateCompoundShapes(
    body: CANNON.Body,
    boxes: LocalColliderBox[],
    scale: THREE.Vector3,
    localComOffset: THREE.Vector3
  ): void {
    while (body.shapes.length > 0) {
      body.shapes.pop();
      body.shapeOffsets.pop();
      body.shapeOrientations.pop();
    }

    for (const box of boxes) {
      const hx = Math.max(0.025, box.halfExtents.x * Math.abs(scale.x));
      const hy = Math.max(0.025, box.halfExtents.y * Math.abs(scale.y));
      const hz = Math.max(0.025, box.halfExtents.z * Math.abs(scale.z));
      const shape = new CANNON.Box(new CANNON.Vec3(hx, hy, hz));

      const offset = new CANNON.Vec3(
        box.offset.x * scale.x - localComOffset.x,
        box.offset.y * scale.y - localComOffset.y,
        box.offset.z * scale.z - localComOffset.z
      );

      if (box.quaternion) {
        const orient = new CANNON.Quaternion(
          box.quaternion.x,
          box.quaternion.y,
          box.quaternion.z,
          box.quaternion.w
        );
        body.addShape(shape, offset, orient);
      } else {
        body.addShape(shape, offset);
      }
    }

    body.updateMassProperties();
    body.updateBoundingRadius();
    body.updateAABB();
  }

  public setMeshTransformToBody(
    rec: PhysicsBodyRecord,
    meshPosition: THREE.Vector3,
    meshQuaternion: THREE.Quaternion
  ): void {
    const worldCom = rec.localComOffset.clone().applyQuaternion(meshQuaternion).add(meshPosition);
    rec.body.position.set(worldCom.x, worldCom.y, worldCom.z);
    rec.body.quaternion.set(
      meshQuaternion.x,
      meshQuaternion.y,
      meshQuaternion.z,
      meshQuaternion.w
    );
    rec.body.velocity.set(0, 0, 0);
    rec.body.angularVelocity.set(0, 0, 0);
    rec.body.updateAABB();
  }

  public getBodyBasePosition(rec: PhysicsBodyRecord, out = new THREE.Vector3()): THREE.Vector3 {
    const q = this.getBodyQuaternion(rec, _tmpQuat);
    const offsetWorld = rec.localComOffset.clone().applyQuaternion(q);
    return out.set(
      rec.body.position.x - offsetWorld.x,
      rec.body.position.y - offsetWorld.y,
      rec.body.position.z - offsetWorld.z
    );
  }

  public getBodyQuaternion(rec: PhysicsBodyRecord, out = new THREE.Quaternion()): THREE.Quaternion {
    return out.set(
      rec.body.quaternion.x,
      rec.body.quaternion.y,
      rec.body.quaternion.z,
      rec.body.quaternion.w
    );
  }

  public updateBodyTransformAndScale(
    uid: string,
    meshPosition: THREE.Vector3,
    meshQuaternion: THREE.Quaternion,
    newScale?: THREE.Vector3,
    isGlued?: boolean
  ): void {
    const rec = this.records.get(uid);
    if (!rec) return;

    if (isGlued !== undefined) {
      rec.isGlued = isGlued;
      rec.body.collisionResponse = !isGlued;
      if (isGlued) {
        rec.body.type = CANNON.Body.KINEMATIC;
        rec.body.mass = 0;
        rec.body.updateMassProperties();
      }
    }

    if (newScale && !newScale.equals(rec.scale)) {
      rec.scale.copy(newScale);
      const comRatio = rec.uprightInSoil ? 0.06 : 0.36;
      rec.localComOffset.set(0, Math.max(0.025, rec.unscaledHeight * comRatio * newScale.y), 0);
      this.populateCompoundShapes(rec.body, rec.baseColliderBoxes, rec.scale, rec.localComOffset);
    }

    this.setMeshTransformToBody(rec, meshPosition, meshQuaternion);
    if (!rec.isDragging && rec.body.type === CANNON.Body.DYNAMIC) {
      rec.body.wakeUp();
    }
  }

  /**
   * Hot-swaps a body's compound collider boxes in place (e.g. once the real CC0 photogrammetry
   * .glb rock geometry replaces the procedural fallback) without moving or re-dropping the body.
   */
  public refreshBodyColliders(
    uid: string,
    colliderBoxes: LocalColliderBox[],
    unscaledHeight: number
  ): void {
    const rec = this.records.get(uid);
    if (!rec) return;
    rec.baseColliderBoxes = colliderBoxes;
    rec.unscaledHeight = unscaledHeight;
    const comRatio = rec.uprightInSoil ? 0.06 : 0.36;
    const prevComY = rec.localComOffset.y;
    rec.localComOffset.set(0, Math.max(0.025, unscaledHeight * comRatio * rec.scale.y), 0);
    this.populateCompoundShapes(rec.body, colliderBoxes, rec.scale, rec.localComOffset);
    // Keep visual base pivot fixed: shift body origin by COM offset delta along body-up axis
    const dy = rec.localComOffset.y - prevComY;
    if (Math.abs(dy) > 1e-6) {
      const up = rec.body.quaternion.vmult(new CANNON.Vec3(0, dy, 0));
      rec.body.position.vadd(up, rec.body.position);
    }
    rec.body.aabbNeedsUpdate = true;
  }

  /**
   * Switches body to temporary kinematic mode while user is dragging/rotating/scaling with gizmos,
   * and restores natural gravity settle (if elevated above substrate) or stable lock on release.
   */
  public setDragging(
    uid: string,
    dragging: boolean,
    getSubstrateHeightAt?: (x: number, z: number) => number
  ): void {
    const rec = this.records.get(uid);
    if (!rec) return;

    rec.isDragging = dragging;
    if (dragging) {
      rec.body.type = CANNON.Body.KINEMATIC;
      rec.body.mass = 0;
      rec.body.velocity.set(0, 0, 0);
      rec.body.angularVelocity.set(0, 0, 0);
      rec.body.updateMassProperties();
    } else {
      if (rec.isGlued) {
        rec.body.type = CANNON.Body.KINEMATIC;
        rec.body.mass = 0;
        rec.body.updateMassProperties();
        return;
      }

      const basePos = this.getBodyBasePosition(rec, _tmpVec);
      const groundY = getSubstrateHeightAt ? getSubstrateHeightAt(basePos.x, basePos.z) : 0.35;

      // If user released the item elevated above the substrate, let cannon-es settle/stack it naturally!
      // If user embedded/tilted it directly into the substrate bed (e.g. Rotate gizmo), preserve their intentional angle.
      if (basePos.y > groundY + 0.10) {
        rec.isPinned = false;
        rec.body.type = CANNON.Body.DYNAMIC;
        rec.body.mass = rec.baseMass;
        rec.body.linearDamping = 0.65;
        rec.body.angularDamping = rec.uprightInSoil ? 0.94 : 0.85;
        if (rec.uprightInSoil) {
          rec.body.angularFactor.set(0.12, 0.5, 0.12);
        } else {
          rec.body.angularFactor.set(1, 1, 1);
        }
        rec.body.velocity.set(0, 0, 0);
        rec.body.angularVelocity.set(0, 0, 0);
        rec.body.updateMassProperties();
        rec.body.wakeUp();
      } else {
        rec.isPinned = true;
        rec.body.type = CANNON.Body.KINEMATIC;
        rec.body.mass = 0;
        rec.body.velocity.set(0, 0, 0);
        rec.body.angularVelocity.set(0, 0, 0);
        rec.body.updateMassProperties();
      }
    }
  }

  public removeBody(uid: string): void {
    const rec = this.records.get(uid);
    if (!rec) return;
    this.world.removeBody(rec.body);
    this.records.delete(uid);
  }

  public clearBodies(): void {
    for (const rec of this.records.values()) {
      this.world.removeBody(rec.body);
    }
    this.records.clear();
  }

  public getRecord(uid: string): PhysicsBodyRecord | undefined {
    return this.records.get(uid);
  }

  /**
   * Steps cannon-es physics world smoothly, auto-plants falling uprightInSoil items upon touching soil,
   * and clamps any stray body safely inside tank bounds.
   */
  public step(dt: number, getSubstrateHeightAt?: (x: number, z: number) => number): void {
    // Fast 0.00ms early-exit when zero dynamic rigid bodies are awake!
    let hasActiveDynamic = false;
    for (const rec of this.records.values()) {
      if (
        rec.body.type === CANNON.Body.DYNAMIC &&
        rec.body.sleepState !== CANNON.Body.SLEEPING
      ) {
        hasActiveDynamic = true;
        break;
      }
    }
    if (!hasActiveDynamic) {
      return;
    }

    const clampedDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.world.step(1 / 60, clampedDt, 4);

    const halfW = this.tankSpec.width * 0.5 - 0.06;
    const halfD = this.tankSpec.depth * 0.5 - 0.06;

    for (const rec of this.records.values()) {
      if (rec.body.type !== CANNON.Body.DYNAMIC || rec.body.sleepState === CANNON.Body.SLEEPING) {
        continue;
      }

      rec.needsVisualSync = true;

      let clamped = false;
      if (rec.body.position.x < -halfW) {
        rec.body.position.x = -halfW;
        rec.body.velocity.x = 0;
        clamped = true;
      } else if (rec.body.position.x > halfW) {
        rec.body.position.x = halfW;
        rec.body.velocity.x = 0;
        clamped = true;
      }
      if (rec.body.position.z < -halfD) {
        rec.body.position.z = -halfD;
        rec.body.velocity.z = 0;
        clamped = true;
      } else if (rec.body.position.z > halfD) {
        rec.body.position.z = halfD;
        rec.body.velocity.z = 0;
        clamped = true;
      }
      if (rec.body.position.y < 0.05) {
        rec.body.position.y = 0.05;
        rec.body.velocity.y = 0;
        clamped = true;
      }

      if (rec.uprightInSoil) {
        // Keep upright keel alignment during mid-air drop and auto-plant roots into soil on contact!
        this.getBodyQuaternion(rec, _tmpQuat);
        _tmpEuler.setFromQuaternion(_tmpQuat, 'YXZ');
        _tmpQuat2.setFromEuler(_tmpEuler.set(0, _tmpEuler.y, 0, 'YXZ'));

        if (getSubstrateHeightAt) {
          const basePos = this.getBodyBasePosition(rec, _tmpVec);
          const groundY = getSubstrateHeightAt(basePos.x, basePos.z);
          if (basePos.y <= groundY + 0.04 && rec.body.velocity.y <= 0.25) {
            const { plantedY } = computeSoilInsertionY(
              basePos.x,
              basePos.z,
              rec.soilEmbedDepth * Math.min(1.25, rec.scale.y),
              Math.max(rec.scale.x, rec.scale.z),
              getSubstrateHeightAt
            );
            basePos.y = plantedY;
            _tmpQuat.slerp(_tmpQuat2, 0.94);
            this.setMeshTransformToBody(rec, basePos, _tmpQuat);
            rec.isPinned = true;
            rec.body.type = CANNON.Body.KINEMATIC;
            rec.body.mass = 0;
            rec.body.velocity.set(0, 0, 0);
            rec.body.angularVelocity.set(0, 0, 0);
            rec.body.updateMassProperties();
            rec.needsVisualSync = true;
            continue;
          }
        }

        // Gentle mid-air keel self-righting so slope/ledge grazes never flip upright trees sideways
        _tmpQuat.slerp(_tmpQuat2, Math.min(1.0, clampedDt * 9.0));
        rec.body.quaternion.set(_tmpQuat.x, _tmpQuat.y, _tmpQuat.z, _tmpQuat.w);
      }

      if (clamped) {
        rec.body.updateAABB();
      }
    }
  }

  public onTankChange(newSpec: TankSpec, getHeightAt: (x: number, z: number) => number): void {
    this.tankSpec = newSpec;
    this.rebuildTankBounds();
    this.rebuildHeightfield(getHeightAt);
  }

  public dispose(): void {
    this.clearBodies();
    if (this.heightfieldBody) {
      this.world.removeBody(this.heightfieldBody);
      this.heightfieldBody = null;
    }
    if (this.floorBody) {
      this.world.removeBody(this.floorBody);
      this.floorBody = null;
    }
    for (const wb of this.wallBodies) {
      this.world.removeBody(wb);
    }
    this.wallBodies = [];
  }
}
