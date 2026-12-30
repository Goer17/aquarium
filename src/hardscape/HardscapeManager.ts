import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  DEFAULT_TANK_PRESET_ID,
  SUBSTRATE_DEFS,
  TANK_PRESETS,
  type AquariumContext,
  type GlueAnchor,
  type HardscapeAssetDef,
  type HardscapeObstacle,
  type IHardscapeModule,
  type PlacedHardscape,
  type ShovelAction,
  type SlopePresetId,
  type SubstrateDef,
  type SubstrateTypeId,
  type TankSpec,
  type WaterState,
} from '../types/aquarium';
import { CustomModelImporter, type ImportedCustomPrototype } from './CustomModelImporter';
import { GlueSystem, type HardscapeGlueHit } from './GlueSystem';
import { HARDSCAPE_CATALOG, HARDSCAPE_SPEC_MAP } from './HardscapeCatalog';
import { PhysicsManager, computeSoilInsertionY } from './PhysicsManager';
import {
  disposeCachedHardscapePrototypes,
  getHardscapePrototype,
  instantiateHardscapeMesh,
  type HardscapePrototype,
} from './ProceduralHardscape';
import { updateWetSubmergedUniforms } from './ProceduralTextures';
import { SubstrateSystem } from './SubstrateSystem';

export interface HardscapeManagerOptions {
  context?: AquariumContext;
  scene?: THREE.Scene;
  tankSpec?: TankSpec;
  initialSubstrate?: SubstrateTypeId;
}

interface InternalHardscapeEntry {
  placed: PlacedHardscape;
  proto: HardscapePrototype | ImportedCustomPrototype;
  obstacle: HardscapeObstacle;
  obstacleDirty: boolean;
}

const _tmpVec3 = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();

export class HardscapeManager implements IHardscapeModule {
  public readonly group: THREE.Group;
  public readonly substrate: SubstrateSystem;
  public readonly physics: PhysicsManager;
  public readonly glue: GlueSystem;
  public readonly importer: CustomModelImporter;

  private readonly itemsGroup: THREE.Group;
  private readonly entries = new Map<string, InternalHardscapeEntry>();
  private cachedObstacles: HardscapeObstacle[] = [];
  private obstaclesListDirty = true;

  private ctx: AquariumContext | null = null;
  private tankSpec: TankSpec;
  private manualWaterState: Partial<WaterState> | null = null;
  private uidCounter = 1;

  constructor(
    arg1?: AquariumContext | TankSpec | THREE.Scene | HardscapeManagerOptions,
    arg2?: TankSpec
  ) {
    let initialSpec: TankSpec = TANK_PRESETS[DEFAULT_TANK_PRESET_ID];
    let initialSubstrate: SubstrateTypeId = 'aqua_soil';
    let targetScene: THREE.Scene | null = null;

    if (arg1) {
      if ('getTankDimensions' in arg1 && 'scene' in arg1) {
        this.ctx = arg1;
        initialSpec = arg1.getTankDimensions();
        targetScene = arg1.scene;
      } else if ('dimensionsCm' in arg1 && 'width' in arg1) {
        initialSpec = arg1;
      } else if ((arg1 as THREE.Scene).isScene) {
        targetScene = arg1 as THREE.Scene;
        if (arg2) initialSpec = arg2;
      } else {
        const opts = arg1 as HardscapeManagerOptions;
        if (opts.context) {
          this.ctx = opts.context;
          initialSpec = opts.context.getTankDimensions();
          targetScene = opts.context.scene;
        }
        if (opts.tankSpec) initialSpec = opts.tankSpec;
        if (opts.scene) targetScene = opts.scene;
        if (opts.initialSubstrate) initialSubstrate = opts.initialSubstrate;
      }
    }

    this.tankSpec = initialSpec;
    this.group = new THREE.Group();
    this.group.name = 'hardscape-module-root';

    this.substrate = new SubstrateSystem(this.tankSpec, initialSubstrate);
    this.physics = new PhysicsManager(this.tankSpec, (x, z) =>
      this.substrate.getHeightAt(x, z)
    );
    this.glue = new GlueSystem();
    this.importer = new CustomModelImporter();

    this.itemsGroup = new THREE.Group();
    this.itemsGroup.name = 'placed-hardscape-items';

    this.group.add(this.substrate.group);
    this.group.add(this.itemsGroup);
    this.group.add(this.glue.group);

    if (targetScene) {
      targetScene.add(this.group);
    }
  }

  public setContext(ctx: AquariumContext): void {
    this.ctx = ctx;
  }

  /**
   * Optional manual water state setter if environment updates water state directly without context.
   */
  public setWaterState(state: Partial<WaterState>): void {
    this.manualWaterState = state;
  }

  public getCatalog(): HardscapeAssetDef[] {
    return [...HARDSCAPE_CATALOG, ...this.importer.getAllCustomAssetDefs()];
  }

  public getSubstrateDefinitions(): SubstrateDef[] {
    return SUBSTRATE_DEFS;
  }

  public getSubstrateType(): SubstrateTypeId {
    return this.substrate.getSubstrateType();
  }

  public setSubstrateType(type: SubstrateTypeId): void {
    this.substrate.setSubstrateType(type);
  }

  public getSubstrateHeightAt(x: number, z: number): number {
    return this.substrate.getHeightAt(x, z);
  }

  public getSubstrateNormalAt(
    x: number,
    z: number,
    target = new THREE.Vector3()
  ): THREE.Vector3 {
    return this.substrate.getNormalAt(x, z, target);
  }

  public getSubstrateMesh(): THREE.Object3D {
    return this.substrate.topMesh;
  }

  /**
   * Real-time Shovel Tool sculpting with immediate visual cross-section & cannon-es Heightfield sync.
   */
  public sculptSubstrate(
    x: number,
    z: number,
    action: ShovelAction,
    radius: number,
    strength: number,
    dt = 0.016
  ): void {
    this.substrate.sculpt(x, z, action, radius, strength, dt);
    this.physics.syncHeightfield((px, pz) => this.substrate.getHeightAt(px, pz), {
      x,
      z,
      radius,
    });
    this.markAllObstaclesDirty();
  }

  public applySlopePreset(preset: SlopePresetId): void {
    this.substrate.applySlopePreset(preset);
    this.physics.syncHeightfield((px, pz) => this.substrate.getHeightAt(px, pz));
    this.markAllObstaclesDirty();
  }

  public exportHeightSnapshot(): Float32Array {
    return this.substrate.exportHeightSnapshot();
  }

  public importHeightSnapshot(snapshot: Float32Array): void {
    this.substrate.importHeightSnapshot(snapshot);
    this.physics.syncHeightfield((px, pz) => this.substrate.getHeightAt(px, pz));
    this.markAllObstaclesDirty();
  }

  /**
   * Places a procedural rock/driftwood or custom GLTF asset into the aquarium with physics settling or glue bonding.
   */
  public addHardscape(
    assetId: string,
    position: THREE.Vector3,
    options?: {
      rotation?: THREE.Euler;
      scale?: THREE.Vector3 | number;
      glueAnchor?: GlueAnchor;
      skipDropPhysics?: boolean;
      uid?: string;
    }
  ): PlacedHardscape | null {
    const builtInProto = getHardscapePrototype(assetId);
    const customProto = builtInProto ? undefined : this.importer.getPrototype(assetId);
    const proto = builtInProto ?? customProto;
    if (!proto) {
      return null;
    }

    const uid = options?.uid ?? `hs_${Date.now().toString(36)}_${this.uidCounter++}`;
    if (this.entries.has(uid)) {
      this.removeHardscape(uid);
    }

    const isCustom = !builtInProto && Boolean(customProto);
    const mesh = builtInProto
      ? instantiateHardscapeMesh(uid, builtInProto)
      : this.importer.instantiateCustomMesh(uid, customProto!);

    // Compute appropriate scale (proportionally fitting nano 15/30 tanks if user didn't pass explicit scale)
    const scaleVec = new THREE.Vector3(1, 1, 1);
    if (typeof options?.scale === 'number') {
      scaleVec.setScalar(Math.max(0.1, options.scale));
    } else if (options?.scale instanceof THREE.Vector3) {
      scaleVec.set(
        Math.max(0.1, options.scale.x),
        Math.max(0.1, options.scale.y),
        Math.max(0.1, options.scale.z)
      );
    } else {
      const defScale = builtInProto
        ? builtInProto.spec.defaultScale ?? 1.0
        : customProto!.assetDef.defaultScale ?? 1.0;
      const tankFitScale =
        !isCustom && this.tankSpec.width < 4.5
          ? THREE.MathUtils.clamp(this.tankSpec.width / 5.2, 0.32, 1.0)
          : 1.0;
      scaleVec.setScalar(defScale * tankFitScale);
    }

    const rot = options?.rotation
      ? options.rotation.clone()
      : new THREE.Euler(0, 0, 0);

    // Clamp spawn X/Z inside inner glass cavity
    const margin = 0.14;
    const halfW = Math.max(0.2, this.tankSpec.width * 0.5 - margin);
    const halfD = Math.max(0.2, this.tankSpec.depth * 0.5 - margin);

    const spawnPos = position.clone();
    spawnPos.x = THREE.MathUtils.clamp(spawnPos.x, -halfW, halfW);
    spawnPos.z = THREE.MathUtils.clamp(spawnPos.z, -halfD, halfD);

    const groundY = this.substrate.getHeightAt(spawnPos.x, spawnPos.z);
    const isGlued = Boolean(options?.glueAnchor);
    const uprightInSoil = Boolean(builtInProto?.spec.uprightInSoil);
    const soilEmbedDepth = builtInProto?.spec.soilEmbedDepth ?? 0.055;
    const scaledEmbed = soilEmbedDepth * Math.min(1.25, scaleVec.y);
    let skipDrop = Boolean(options?.skipDropPhysics) || isGlued;

    if (isGlued && options?.glueAnchor) {
      const resolved = this.glue.resolveAnchorWorld(
        options.glueAnchor,
        (id) => this.getHardscapeById(id),
        rot.y
      );
      if (resolved) {
        spawnPos.copy(resolved.position).addScaledVector(resolved.normal, -0.015);
        rot.setFromQuaternion(resolved.quaternion);
      }
    } else if (skipDrop) {
      // Showcase or restored undo state: seat naturally on or deeply embedded in substrate
      if (spawnPos.y < 0.015) {
        if (uprightInSoil) {
          spawnPos.y = computeSoilInsertionY(
            spawnPos.x,
            spawnPos.z,
            scaledEmbed,
            Math.max(scaleVec.x, scaleVec.z),
            (wx, wz) => this.substrate.getHeightAt(wx, wz)
          ).plantedY;
        } else {
          spawnPos.y = Math.max(0.02, groundY - 0.03);
        }
      }
    } else if (uprightInSoil) {
      // Check if an existing hardscape rock/wood sits directly underneath (spawnPos.x, spawnPos.z)
      const underlyingTopY = this.findUnderlyingHardscapeTopY(spawnPos.x, spawnPos.z, groundY);
      const isStackingOnHardscape =
        underlyingTopY !== null && position.y > groundY + 0.15;
      const isExplicitHighAirDrop =
        underlyingTopY === null && position.y > groundY + 0.65;

      if (isStackingOnHardscape) {
        // Let upright-stabilized physics settle onto the supporting rock/driftwood
        spawnPos.y = Math.max(position.y, underlyingTopY + 0.04);
        spawnPos.y = Math.min(spawnPos.y, this.tankSpec.height * 1.15);
      } else if (isExplicitHighAirDrop) {
        // Explicit high mid-air drop: fall vertically with keel stabilization & auto-plant deeply on soil impact
        spawnPos.y = Math.min(spawnPos.y, this.tankSpec.height * 1.15);
      } else {
        // Direct deep soil insertion: sample 8-point root footprint min height & bury root collar into aqua soil!
        const { plantedY } = computeSoilInsertionY(
          spawnPos.x,
          spawnPos.z,
          scaledEmbed,
          Math.max(scaleVec.x, scaleVec.z),
          (wx, wz) => this.substrate.getHeightAt(wx, wz)
        );
        spawnPos.y = plantedY;
        skipDrop = true;
      }
    } else {
      // Loose rubble / flat stones / hollow logs: drop slightly above surface & settle dynamically
      spawnPos.y = Math.max(spawnPos.y, groundY + 0.22);
      spawnPos.y = Math.min(spawnPos.y, this.tankSpec.height * 1.15);
    }

    mesh.position.copy(spawnPos);
    mesh.rotation.copy(rot);
    mesh.scale.copy(scaleVec);
    mesh.updateMatrixWorld(true);

    this.itemsGroup.add(mesh);

    const name = builtInProto ? builtInProto.spec.name : customProto!.assetDef.name;
    const category = builtInProto ? builtInProto.spec.category : 'custom';
    const unscaledSize = new THREE.Vector3();
    proto.localBoundingBox.getSize(unscaledSize);
    const mass = builtInProto ? builtInProto.spec.mass : customProto!.mass;

    const placed: PlacedHardscape = {
      uid,
      assetId,
      name,
      category,
      mesh,
      position: spawnPos.clone(),
      rotation: rot.clone(),
      scale: scaleVec.clone(),
      glueAnchor: options?.glueAnchor
        ? {
            parentHardscapeId: options.glueAnchor.parentHardscapeId,
            localPosition: options.glueAnchor.localPosition.clone(),
            localNormal: options.glueAnchor.localNormal.clone(),
          }
        : undefined,
      isCustomModel: isCustom,
    };

    this.physics.addHardscapeBody({
      uid,
      colliderBoxes: proto.colliderBoxes,
      unscaledHeight: Math.max(0.1, unscaledSize.y),
      mass: mass * ((scaleVec.x + scaleVec.y + scaleVec.z) / 3),
      position: spawnPos,
      quaternion: mesh.quaternion,
      scale: scaleVec,
      isGlued,
      skipDropPhysics: skipDrop,
      uprightInSoil,
      soilEmbedDepth,
    });

    if (isGlued && placed.glueAnchor) {
      this.glue.registerHardscapeBond(uid, placed.glueAnchor, rot.y);
    }

    const obstacle: HardscapeObstacle = {
      id: uid,
      category,
      position: spawnPos.clone(),
      radius: proto.boundingRadius * Math.max(scaleVec.x, scaleVec.y, scaleVec.z),
      boundingBox: new THREE.Box3(),
      mesh,
      crevicePoints: [],
      overhangPoints: [],
      perchPoints: [],
    };

    const entry: InternalHardscapeEntry = {
      placed,
      proto,
      obstacle,
      obstacleDirty: true,
    };

    this.entries.set(uid, entry);
    this.recomputeEntryObstacle(entry);
    this.obstaclesListDirty = true;

    return placed;
  }

  /**
   * Loads a user-uploaded local .glb or .gltf 3D model, normalizes scale & base pivot,
   * attaches compound physics colliders, and drops it into the tank.
   */
  public async importCustomGLTF(
    file: File,
    dropPosition?: THREE.Vector3
  ): Promise<PlacedHardscape | null> {
    const customProto = await this.importer.loadFromFile(file, this.tankSpec);
    const spawn = dropPosition
      ? dropPosition.clone()
      : new THREE.Vector3(
          0,
          this.substrate.getHeightAt(0, 0) + 0.35,
          0
        );
    return this.addHardscape(customProto.assetDef.id, spawn, {
      skipDropPhysics: false,
    });
  }

  public removeHardscape(uid: string): boolean {
    const entry = this.entries.get(uid);
    if (!entry) return false;

    this.itemsGroup.remove(entry.placed.mesh);
    this.physics.removeBody(uid);
    this.glue.removeBond(uid);

    // Release any child hardscapes that were glued onto this removed parent so they settle naturally
    const orphanedChildren = this.glue.removeBondsForParent(uid);
    for (const childUid of orphanedChildren) {
      const childEntry = this.entries.get(childUid);
      if (childEntry) {
        childEntry.placed.glueAnchor = undefined;
        this.physics.updateBodyTransformAndScale(
          childUid,
          childEntry.placed.position,
          childEntry.placed.mesh.quaternion,
          childEntry.placed.scale,
          false
        );
        this.physics.setDragging(childUid, false, (x, z) =>
          this.substrate.getHeightAt(x, z)
        );
      }
    }

    this.entries.delete(uid);
    this.obstaclesListDirty = true;
    return true;
  }

  public getPlacedHardscape(): PlacedHardscape[] {
    return Array.from(this.entries.values()).map((e) => e.placed);
  }

  public getHardscapeById(uid: string): PlacedHardscape | undefined {
    return this.entries.get(uid)?.placed;
  }

  public setDragging(uid: string, dragging: boolean): void {
    const entry = this.entries.get(uid);
    if (!entry) return;
    this.physics.setDragging(uid, dragging, (x, z) =>
      this.substrate.getHeightAt(x, z)
    );
    entry.obstacleDirty = true;
  }

  public updateHardscapeTransform(
    uid: string,
    transform: {
      position?: THREE.Vector3;
      rotation?: THREE.Euler;
      scale?: THREE.Vector3;
      glueAnchor?: GlueAnchor;
    }
  ): void {
    const entry = this.entries.get(uid);
    if (!entry) return;

    const { placed } = entry;
    const halfW = Math.max(0.15, this.tankSpec.width * 0.5 - 0.08);
    const halfD = Math.max(0.15, this.tankSpec.depth * 0.5 - 0.08);

    if (transform.position) {
      placed.position.set(
        THREE.MathUtils.clamp(transform.position.x, -halfW, halfW),
        Math.max(0.02, transform.position.y),
        THREE.MathUtils.clamp(transform.position.z, -halfD, halfD)
      );
      placed.mesh.position.copy(placed.position);
    }

    if (transform.rotation) {
      placed.rotation.copy(transform.rotation);
      placed.mesh.rotation.copy(placed.rotation);
    }

    if (transform.scale) {
      placed.scale.set(
        THREE.MathUtils.clamp(transform.scale.x, 0.12, 5.0),
        THREE.MathUtils.clamp(transform.scale.y, 0.12, 5.0),
        THREE.MathUtils.clamp(transform.scale.z, 0.12, 5.0)
      );
      placed.mesh.scale.copy(placed.scale);
    }

    if ('glueAnchor' in transform) {
      if (transform.glueAnchor) {
        placed.glueAnchor = {
          parentHardscapeId: transform.glueAnchor.parentHardscapeId,
          localPosition: transform.glueAnchor.localPosition.clone(),
          localNormal: transform.glueAnchor.localNormal.clone(),
        };
        this.glue.registerHardscapeBond(uid, placed.glueAnchor, placed.rotation.y);
      } else {
        placed.glueAnchor = undefined;
        this.glue.removeBond(uid);
      }
    }

    placed.mesh.updateMatrixWorld(true);
    this.physics.updateBodyTransformAndScale(
      uid,
      placed.position,
      placed.mesh.quaternion,
      placed.scale,
      Boolean(placed.glueAnchor)
    );

    entry.obstacleDirty = true;
  }

  /**
   * Aquascape Glue Helper: raycasts against all placed hardscape surfaces and returns a ready-to-use GlueAnchor.
   */
  public raycastHardscapeSurface(
    raycaster: THREE.Raycaster,
    excludeUid?: string
  ): HardscapeGlueHit | null {
    return this.glue.raycastSurface(
      raycaster,
      this.getPlacedHardscape(),
      excludeUid
    );
  }

  /**
   * Aquascape Glue Helper: creates a GlueAnchor from any world-space hit point & normal on a target hardscape.
   */
  public createGlueAnchor(
    parentHardscapeId: string,
    worldPoint: THREE.Vector3,
    worldNormal: THREE.Vector3
  ): GlueAnchor | null {
    const parent = this.getHardscapeById(parentHardscapeId);
    if (!parent) return null;
    return this.glue.createAnchorFromWorldHit(parent, worldPoint, worldNormal);
  }

  /**
   * Aquascape Glue Helper: resolves any GlueAnchor into current world position/normal/quaternion
   * (used by epiphyte plants like moss/Anubias/Bucephalandra or glued rocks!).
   */
  public resolveGlueAnchorWorld(
    anchor: GlueAnchor,
    localSpinY = 0
  ): {
    position: THREE.Vector3;
    normal: THREE.Vector3;
    quaternion: THREE.Quaternion;
  } | null {
    return this.glue.resolveAnchorWorld(
      anchor,
      (uid) => this.getHardscapeById(uid),
      localSpinY
    );
  }

  public setGluePreview(point: THREE.Vector3 | null, normal?: THREE.Vector3): void {
    this.glue.setPreview(point, normal);
  }

  /**
   * Returns cached up-to-date HardscapeObstacle descriptors (bounding box, radius, mesh,
   * crevice shelter spots, shaded overhang points, shrimp/snail perches) for Fauna AI & Plant placement.
   */
  public getHardscapeObstacles(): HardscapeObstacle[] {
    for (const entry of this.entries.values()) {
      if (entry.obstacleDirty) {
        this.recomputeEntryObstacle(entry);
      }
    }

    if (this.obstaclesListDirty) {
      this.cachedObstacles = Array.from(this.entries.values()).map((e) => e.obstacle);
      this.obstaclesListDirty = false;
    }

    return this.cachedObstacles;
  }

  private findUnderlyingHardscapeTopY(
    x: number,
    z: number,
    groundY: number
  ): number | null {
    let highestTop: number | null = null;
    for (const entry of this.entries.values()) {
      if (entry.obstacleDirty) {
        this.recomputeEntryObstacle(entry);
      }
      const box = entry.obstacle.boundingBox;
      if (
        x >= box.min.x + 0.03 &&
        x <= box.max.x - 0.03 &&
        z >= box.min.z + 0.03 &&
        z <= box.max.z - 0.03 &&
        box.max.y > groundY + 0.08
      ) {
        if (highestTop === null || box.max.y > highestTop) {
          highestTop = box.max.y;
        }
      }
    }
    return highestTop;
  }

  private markAllObstaclesDirty(): void {
    for (const entry of this.entries.values()) {
      entry.obstacleDirty = true;
    }
  }

  private recomputeEntryObstacle(entry: InternalHardscapeEntry): void {
    const { placed, proto, obstacle } = entry;
    placed.mesh.updateMatrixWorld(true);

    obstacle.boundingBox.setFromObject(placed.mesh);
    if (obstacle.boundingBox.isEmpty()) {
      obstacle.position.copy(placed.position);
      obstacle.radius = 0.4;
    } else {
      obstacle.boundingBox.getCenter(obstacle.position);
      const sz = obstacle.boundingBox.getSize(_tmpVec3);
      obstacle.radius = sz.length() * 0.5;
    }

    const transformLocalPoints = (pts: THREE.Vector3[], minAboveSoil: number): THREE.Vector3[] =>
      pts.map((lp) => {
        const wp = lp.clone().applyMatrix4(placed.mesh.matrixWorld);
        const soilY = this.substrate.getHeightAt(wp.x, wp.z);
        wp.y = Math.max(wp.y, soilY + minAboveSoil);
        return wp;
      });

    obstacle.crevicePoints = transformLocalPoints(proto.localCrevicePoints, 0.03);
    obstacle.overhangPoints = transformLocalPoints(proto.localOverhangPoints, 0.08);
    obstacle.perchPoints = transformLocalPoints(proto.localPerchPoints, 0.04);

    entry.obstacleDirty = false;
  }

  public clearAllHardscape(): void {
    for (const entry of this.entries.values()) {
      this.itemsGroup.remove(entry.placed.mesh);
    }
    this.entries.clear();
    this.physics.clearBodies();
    this.glue.clearAllBonds();
    this.glue.setPreview(null);
    this.cachedObstacles = [];
    this.obstaclesListDirty = false;
  }

  /**
   * Adapts substrate heightfield, physics wall colliders, and placed hardscape positions/scales
   * cleanly when user switches between 15 / 30 / 80 / 100 / 160 tank presets.
   */
  public onTankChange(newSpec: TankSpec): void {
    const prevW = Math.max(0.5, this.tankSpec.width);
    const prevD = Math.max(0.5, this.tankSpec.depth);
    const ratioW = newSpec.width / prevW;
    const ratioD = newSpec.depth / prevD;
    const scaleRatio = Math.cbrt(ratioW * ratioD * (newSpec.height / Math.max(0.5, this.tankSpec.height)));

    this.tankSpec = newSpec;
    this.substrate.onTankChange(newSpec);
    this.physics.onTankChange(newSpec, (x, z) => this.substrate.getHeightAt(x, z));

    const halfW = Math.max(0.15, newSpec.width * 0.5 - 0.14);
    const halfD = Math.max(0.15, newSpec.depth * 0.5 - 0.14);

    for (const entry of this.entries.values()) {
      const { placed } = entry;
      if (placed.glueAnchor) continue;

      const nx = THREE.MathUtils.clamp(placed.position.x * ratioW, -halfW, halfW);
      const nz = THREE.MathUtils.clamp(placed.position.z * ratioD, -halfD, halfD);
      // Gently scale oversized pieces down only when shrinking into a smaller nano tank
      const nextScale = placed.scale.clone();
      if (scaleRatio < 0.95) {
        nextScale.multiplyScalar(Math.max(0.35, scaleRatio));
      }

      const spec = HARDSCAPE_SPEC_MAP.get(placed.assetId);
      const ny = spec?.uprightInSoil
        ? computeSoilInsertionY(
            nx,
            nz,
            (spec.soilEmbedDepth ?? 0.15) * Math.min(1.25, nextScale.y),
            Math.max(nextScale.x, nextScale.z),
            (wx, wz) => this.substrate.getHeightAt(wx, wz)
          ).plantedY
        : Math.max(0.04, this.substrate.getHeightAt(nx, nz) - 0.02);

      placed.position.set(nx, ny, nz);
      placed.scale.copy(nextScale);
      placed.mesh.position.copy(placed.position);
      placed.mesh.scale.copy(placed.scale);
      placed.mesh.updateMatrixWorld(true);

      this.physics.updateBodyTransformAndScale(
        placed.uid,
        placed.position,
        placed.mesh.quaternion,
        placed.scale,
        false
      );
      entry.obstacleDirty = true;
    }

    this.obstaclesListDirty = true;
  }

  public update(dt: number, elapsed: number): void {
    // 1. Sync submerged wet-darkening & caustics uniforms with current water fill level
    const water = this.ctx?.getWaterState() ?? this.manualWaterState;
    const levelRatio = water?.levelRatio ?? water?.fillProgress ?? (water?.filled ? 1 : 0);
    const waterY =
      water?.waterSurfaceY ??
      (levelRatio > 0.001 ? levelRatio * this.tankSpec.height * 0.88 : -10.0);
    const caustics = water?.causticsIntensity ?? 1.0;

    updateWetSubmergedUniforms(
      waterY,
      levelRatio > 0.005 ? 1.0 : 0.0,
      elapsed,
      0.32 * caustics
    );
    this.substrate.setWetLevel(levelRatio);
    this.physics.setWaterLevelRatio(levelRatio);

    // 2. Step cannon-es physics world and sync dynamic / auto-planted rigid bodies back to Three.js meshes
    this.physics.step(dt, (x, z) => this.substrate.getHeightAt(x, z));

    for (const entry of this.entries.values()) {
      const { placed } = entry;
      if (placed.glueAnchor) continue;

      const rec = this.physics.getRecord(placed.uid);
      if (!rec || rec.isDragging) continue;

      const isActiveDynamic =
        rec.body.type === CANNON.Body.DYNAMIC &&
        rec.body.sleepState !== CANNON.Body.SLEEPING;
      if (!isActiveDynamic && !rec.needsVisualSync) continue;

      rec.needsVisualSync = false;
      this.physics.getBodyBasePosition(rec, _tmpVec3);
      this.physics.getBodyQuaternion(rec, _tmpQuat);

      placed.position.copy(_tmpVec3);
      placed.mesh.position.copy(_tmpVec3);
      placed.mesh.quaternion.copy(_tmpQuat);
      placed.rotation.copy(placed.mesh.rotation);

      entry.obstacleDirty = true;
    }

    // 3. Keep glued child hardscapes locked rigidly onto parent hardscape surfaces
    this.glue.update(
      elapsed,
      levelRatio,
      (uid) => this.getHardscapeById(uid),
      (child) => {
        const childEntry = this.entries.get(child.uid);
        if (childEntry) {
          this.physics.updateBodyTransformAndScale(
            child.uid,
            child.position,
            child.mesh.quaternion,
            child.scale,
            true
          );
          childEntry.obstacleDirty = true;
        }
      }
    );
  }

  public dispose(): void {
    this.clearAllHardscape();
    this.substrate.dispose();
    this.physics.dispose();
    this.glue.dispose();
    this.importer.dispose();
    disposeCachedHardscapePrototypes();
  }
}
