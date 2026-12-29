import * as THREE from 'three';
import type {
  ShovelAction,
  SlopePresetId,
  SubstrateTypeId,
  TankSpec,
} from '../types/aquarium';
import {
  applyWetSubmergedShader,
  fbm3,
  getSubstrateTextureBundle,
} from './ProceduralTextures';

const SEG_X = 96;
const SEG_Z = 64;
const COLS = SEG_X + 1; // 97
const ROWS = SEG_Z + 1; // 65
const SKIRT_LAYERS = 4; // 5 horizontal rows from top contour down to y=0
const WALL_INSET = 0.004; // Avoid Z-fighting against inner tank glass at +-W/2, +-D/2
const FLOOR_Y = 0.003;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class SubstrateSystem {
  public readonly group: THREE.Group;
  public readonly topMesh: THREE.Mesh;
  public readonly skirtMesh: THREE.Mesh;

  private tankSpec: TankSpec;
  private substrateType: SubstrateTypeId = 'aqua_soil';
  private readonly heights: Float32Array;
  private readonly scratchSmooth: Float32Array;

  private readonly topGeometry: THREE.BufferGeometry;
  private readonly skirtGeometry: THREE.BufferGeometry;
  private readonly materials = new Map<SubstrateTypeId, THREE.MeshStandardMaterial>();

  /** Number of skirt perimeter columns: front (COLS) + right (ROWS) + back (COLS) + left (ROWS) */
  private readonly perimeterCount = (COLS + ROWS) * 2;

  constructor(initialSpec: TankSpec, initialType: SubstrateTypeId = 'aqua_soil') {
    this.tankSpec = initialSpec;
    this.substrateType = initialType;
    this.heights = new Float32Array(COLS * ROWS);
    this.scratchSmooth = new Float32Array(COLS * ROWS);

    this.group = new THREE.Group();
    this.group.name = 'substrate-system';

    this.topGeometry = this.createTopGeometry();
    this.skirtGeometry = this.createSkirtGeometry();

    const mat = this.getOrCreateMaterial(this.substrateType);

    this.topMesh = new THREE.Mesh(this.topGeometry, mat);
    this.topMesh.name = 'substrate-top-surface';
    this.topMesh.receiveShadow = true;
    this.topMesh.castShadow = false;
    this.topMesh.userData = {
      kind: 'substrate',
      surface: 'substrate',
    };

    this.skirtMesh = new THREE.Mesh(this.skirtGeometry, mat);
    this.skirtMesh.name = 'substrate-cross-section-skirts';
    this.skirtMesh.receiveShadow = true;
    this.skirtMesh.castShadow = false;
    this.skirtMesh.userData = {
      kind: 'substrate_skirt',
      surface: 'substrate',
    };

    this.group.add(this.topMesh);
    this.group.add(this.skirtMesh);

    this.applySlopePreset('front_low_back_high');
    this.syncMaterialTiling();
  }

  public get cols(): number {
    return COLS;
  }

  public get rows(): number {
    return ROWS;
  }

  public getHeightBounds(): [number, number] {
    const minH = 0.08;
    const maxH = Math.max(0.26, 0.65 * this.tankSpec.height);
    return [minH, maxH];
  }

  public getSubstrateType(): SubstrateTypeId {
    return this.substrateType;
  }

  public setSubstrateType(type: SubstrateTypeId): void {
    this.substrateType = type;
    const mat = this.getOrCreateMaterial(type);
    this.topMesh.material = mat;
    this.skirtMesh.material = mat;
    this.syncMaterialTiling();
    this.syncTopAndSkirtGeometry();
  }

  private getTileDensity(type: SubstrateTypeId): number {
    // Calibrated to 768x768 Nano Banana 3 macro .webp tiles so ADA soil pellets,
    // river pebbles, and volcanic grains read crisply at normal 45-deg viewing distance
    switch (type) {
      case 'aqua_soil':
        return 0.36;
      case 'stream_sand':
        return 0.44;
      case 'pebbles':
        return 0.34;
      case 'cosmetic_sand':
        return 0.48;
      case 'lava_grit':
        return 0.38;
    }
  }

  private getOrCreateMaterial(type: SubstrateTypeId): THREE.MeshStandardMaterial {
    const cached = this.materials.get(type);
    if (cached) return cached;

    const bundle = getSubstrateTextureBundle(type);
    const bumpScale =
      type === 'pebbles'
        ? 1.45
        : type === 'aqua_soil' || type === 'lava_grit'
        ? 1.35
        : type === 'stream_sand'
        ? 1.0
        : 0.9;

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: bundle.albedoMap,
      normalMap: bundle.normalMap,
      normalScale: new THREE.Vector2(bumpScale, bumpScale),
      roughnessMap: bundle.roughnessMap,
      roughness: 1.0,
      metalness: type === 'cosmetic_sand' ? 0.04 : 0.02,
      vertexColors: true,
    });

    applyWetSubmergedShader(mat, `substrate-${type}`);
    this.materials.set(type, mat);
    return mat;
  }

  private syncMaterialTiling(): void {
    // Note: UVs are authored directly in world-space * tileDensity so top surface
    // and vertical glass cross-section skirts share identical unstretched granule size!
    const bundle = getSubstrateTextureBundle(this.substrateType);
    bundle.albedoMap.repeat.set(1, 1);
    bundle.normalMap.repeat.set(1, 1);
    bundle.roughnessMap.repeat.set(1, 1);
  }

  private createTopGeometry(): THREE.BufferGeometry {
    const vertCount = COLS * ROWS;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);
    const indices = new Uint32Array(SEG_X * SEG_Z * 6);

    let ptr = 0;
    for (let j = 0; j < SEG_Z; j++) {
      for (let i = 0; i < SEG_X; i++) {
        const a = j * COLS + i;
        const b = a + 1;
        const c = (j + 1) * COLS + i;
        const d = c + 1;
        // Counter-clockwise upward (+Y) winding since +Z is front and +X is right:
        // (a: back-left, c: front-left, b: back-right) -> (c - a) x (b - a) = (0,0,+dz) x (+dx,0,0) = (0,+dx*dz,0)
        indices[ptr++] = a;
        indices[ptr++] = c;
        indices[ptr++] = b;
        indices[ptr++] = b;
        indices[ptr++] = c;
        indices[ptr++] = d;
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setIndex(new THREE.BufferAttribute(indices, 1));
    return geom;
  }

  private createSkirtGeometry(): THREE.BufferGeometry {
    const layerRows = SKIRT_LAYERS + 1;
    const vertCount = this.perimeterCount * layerRows;
    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);

    // 4 walls: front (SEG_X), right (SEG_Z), back (SEG_X), left (SEG_Z)
    const wallSegments = [
      { startCol: 0, segs: SEG_X },
      { startCol: COLS, segs: SEG_Z },
      { startCol: COLS + ROWS, segs: SEG_X },
      { startCol: COLS + ROWS + COLS, segs: SEG_Z },
    ];

    const indices: number[] = [];
    for (const wall of wallSegments) {
      for (let layer = 0; layer < SKIRT_LAYERS; layer++) {
        for (let s = 0; s < wall.segs; s++) {
          const c0 = wall.startCol + s;
          const c1 = c0 + 1;
          const a = layer * this.perimeterCount + c0;
          const b = layer * this.perimeterCount + c1;
          const c = (layer + 1) * this.perimeterCount + c0;
          const d = (layer + 1) * this.perimeterCount + c1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geom.setIndex(indices);
    return geom;
  }

  /**
   * Applies one of the quick aquascape terrain slope presets:
   * - 'front_low_back_high' (前低后高, default: y~0.35 front rising to y~0.85 back on 80 tank)
   * - 'island_center' (岛式中央隆起)
   * - 'triangle' (三角构图坡度)
   * - 'flat' (抚平底床)
   */
  public applySlopePreset(preset: SlopePresetId): void {
    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const H = this.tankSpec.height;
    const hScale = clamp(H / 4.0, 0.34, 1.55);
    const [minH, maxH] = this.getHeightBounds();

    for (let j = 0; j < ROWS; j++) {
      // tz: 0 at back (-Z), 1 at front (+Z)
      const tz = j / SEG_Z;
      const depthFromFront = 1.0 - tz; // 0 at front (+Z), 1 at back (-Z)
      const wz = lerp(-D * 0.5, D * 0.5, tz);

      for (let i = 0; i < COLS; i++) {
        const tx = i / SEG_X; // 0 left (-X), 1 right (+X)
        const wx = lerp(-W * 0.5, W * 0.5, tx);

        const organic =
          (fbm3(wx * 0.65 + 4.2, 0.5, wz * 0.65 - 2.1, 3, 701) - 0.5) * 0.08 * hScale;

        let h = 0.35 * hScale;

        switch (preset) {
          case 'front_low_back_high': {
            // Classic ADA Nature Aquarium slope: ~0.35 front rising smoothly to ~0.85 back
            const slopeCurve = depthFromFront ** 1.18;
            const subtleValley = Math.sin((tx - 0.58) * Math.PI) * 0.04 * hScale * depthFromFront;
            h = lerp(0.35, 0.86, slopeCurve) * hScale + subtleValley + organic;
            break;
          }
          case 'island_center': {
            // Central island mound tapering down to clean perimeter sand beach
            const nx = (tx - 0.5) * 2.0;
            const nz = (tz - 0.44) * 2.0;
            const rSq = nx * nx * 0.92 + nz * nz * 1.15;
            const mound = Math.exp(-rSq * 1.85);
            h = (0.24 + mound * 0.82) * hScale + organic * 1.15;
            break;
          }
          case 'triangle': {
            // Diagonal triangle composition: high left-back focal mound sloping to right-front open beach
            const diag = ((1.0 - tx) * 0.62 + depthFromFront * 0.52);
            const curve = clamp(diag, 0, 1.15) ** 1.35;
            h = (0.23 + curve * 0.82) * hScale + organic * 1.1;
            break;
          }
          case 'flat': {
            h = 0.36 * hScale + organic * 0.22;
            break;
          }
        }

        this.heights[j * COLS + i] = clamp(h, minH, maxH);
      }
    }

    this.syncTopAndSkirtGeometry();
  }

  /**
   * Real-time Shovel Tool sculpting at world (x, z) with smooth Gaussian falloff.
   */
  public sculpt(
    worldX: number,
    worldZ: number,
    action: ShovelAction,
    radius: number,
    strength: number,
    dt = 0.016
  ): void {
    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const [minH, maxH] = this.getHeightBounds();

    const safeRadius = Math.max(0.08, radius);
    const safeStrength = clamp(strength, 0.02, 2.0);
    const stepDt = clamp(dt, 0.004, 0.05);

    const halfW = W * 0.5;
    const halfD = D * 0.5;

    const iMin = Math.max(0, Math.floor(((worldX - safeRadius + halfW) / W) * SEG_X));
    const iMax = Math.min(SEG_X, Math.ceil(((worldX + safeRadius + halfW) / W) * SEG_X));
    const jMin = Math.max(0, Math.floor(((worldZ - safeRadius + halfD) / D) * SEG_Z));
    const jMax = Math.min(SEG_Z, Math.ceil(((worldZ + safeRadius + halfD) / D) * SEG_Z));

    if (iMin > iMax || jMin > jMax) return;

    if (action === 'smooth') {
      this.scratchSmooth.set(this.heights);
    }

    const rSq = safeRadius * safeRadius;
    const sigmaSq = rSq * 0.36;
    const deltaScale = safeStrength * stepDt * 1.85 * clamp(this.tankSpec.height / 4.0, 0.45, 1.45);

    for (let j = jMin; j <= jMax; j++) {
      const vz = -halfD + (j / SEG_Z) * D;
      const dz = vz - worldZ;

      for (let i = iMin; i <= iMax; i++) {
        const vx = -halfW + (i / SEG_X) * W;
        const dx = vx - worldX;
        const distSq = dx * dx + dz * dz;
        if (distSq >= rSq) continue;

        const edgeTaper = 1.0 - Math.sqrt(distSq) / safeRadius;
        const gauss = Math.exp(-distSq / (2.0 * sigmaSq)) * Math.sqrt(edgeTaper);

        const idx = j * COLS + i;
        let h = this.heights[idx];

        if (action === 'raise') {
          h += deltaScale * gauss;
        } else if (action === 'lower') {
          h -= deltaScale * gauss;
        } else if (action === 'smooth') {
          // Local 3x3 weighted neighborhood average
          let sum = 0;
          let weightSum = 0;
          for (let nj = Math.max(0, j - 2); nj <= Math.min(SEG_Z, j + 2); nj++) {
            for (let ni = Math.max(0, i - 2); ni <= Math.min(SEG_X, i + 2); ni++) {
              const kw = ni === i && nj === j ? 2.0 : 1.0;
              sum += this.scratchSmooth[nj * COLS + ni] * kw;
              weightSum += kw;
            }
          }
          const avg = sum / weightSum;
          const blend = clamp(safeStrength * stepDt * 11.0 * gauss, 0, 0.85);
          h = lerp(h, avg, blend);
        }

        this.heights[idx] = clamp(h, minH, maxH);
      }
    }

    this.syncTopAndSkirtGeometry();
  }

  /**
   * Fast O(1) bilinear height interpolation at any world (x, z) inside the tank.
   */
  public getHeightAt(worldX: number, worldZ: number): number {
    const W = this.tankSpec.width;
    const D = this.tankSpec.depth;
    const u = clamp((worldX + W * 0.5) / W, 0, 1) * SEG_X;
    const v = clamp((worldZ + D * 0.5) / D, 0, 1) * SEG_Z;

    const i0 = Math.min(SEG_X - 1, Math.floor(u));
    const j0 = Math.min(SEG_Z - 1, Math.floor(v));
    const i1 = i0 + 1;
    const j1 = j0 + 1;

    const fu = u - i0;
    const fv = v - j0;

    const h00 = this.heights[j0 * COLS + i0];
    const h10 = this.heights[j0 * COLS + i1];
    const h01 = this.heights[j1 * COLS + i0];
    const h11 = this.heights[j1 * COLS + i1];

    return lerp(lerp(h00, h10, fu), lerp(h01, h11, fu), fv);
  }

  /**
   * Computes world-space surface normal at (x, z) for orienting planted carpet tufts & benthic crab tilt.
   */
  public getNormalAt(worldX: number, worldZ: number, target = new THREE.Vector3()): THREE.Vector3 {
    const epsX = this.tankSpec.width / SEG_X;
    const epsZ = this.tankSpec.depth / SEG_Z;
    const hL = this.getHeightAt(worldX - epsX, worldZ);
    const hR = this.getHeightAt(worldX + epsX, worldZ);
    const hB = this.getHeightAt(worldX, worldZ - epsZ);
    const hF = this.getHeightAt(worldX, worldZ + epsZ);

    return target
      .set((hL - hR) / (2 * epsX), 1.0, (hB - hF) / (2 * epsZ))
      .normalize();
  }

  public exportHeightSnapshot(): Float32Array {
    return new Float32Array(this.heights);
  }

  public importHeightSnapshot(snapshot: Float32Array): void {
    if (snapshot.length !== this.heights.length) return;
    this.heights.set(snapshot);
    this.syncTopAndSkirtGeometry();
  }

  /**
   * Rescales substrate footprint and proportional height smoothly when switching tank presets (15..160).
   */
  public onTankChange(newSpec: TankSpec): void {
    const oldH = Math.max(0.5, this.tankSpec.height);
    const ratioH = newSpec.height / oldH;
    this.tankSpec = newSpec;
    const [minH, maxH] = this.getHeightBounds();

    for (let k = 0; k < this.heights.length; k++) {
      this.heights[k] = clamp(this.heights[k] * ratioH, minH, maxH);
    }

    this.syncMaterialTiling();
    this.syncTopAndSkirtGeometry();
  }

  /**
   * Updates top heightfield vertices, finite-difference normals, vertex colors,
   * and all 4 glass-wall cross-sectional side-skirt meshes in sync.
   */
  private syncTopAndSkirtGeometry(): void {
    const spanX = Math.max(0.2, this.tankSpec.width - WALL_INSET * 2);
    const spanZ = Math.max(0.2, this.tankSpec.depth - WALL_INSET * 2);
    const halfX = spanX * 0.5;
    const halfZ = spanZ * 0.5;
    const dx = spanX / SEG_X;
    const dz = spanZ / SEG_Z;
    const density = this.getTileDensity(this.substrateType);
    const [minH, maxH] = this.getHeightBounds();

    const posAttr = this.topGeometry.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = this.topGeometry.getAttribute('normal') as THREE.BufferAttribute;
    const uvAttr = this.topGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const colAttr = this.topGeometry.getAttribute('color') as THREE.BufferAttribute;

    const posArr = posAttr.array as Float32Array;
    const normArr = normAttr.array as Float32Array;
    const uvArr = uvAttr.array as Float32Array;
    const colArr = colAttr.array as Float32Array;

    for (let j = 0; j < ROWS; j++) {
      const z = -halfZ + j * dz;
      const jm = j > 0 ? j - 1 : j;
      const jp = j < SEG_Z ? j + 1 : j;
      const zSpan = (jp - jm) * dz || dz;

      for (let i = 0; i < COLS; i++) {
        const x = -halfX + i * dx;
        const idx = j * COLS + i;
        const y = this.heights[idx];

        const im = i > 0 ? i - 1 : i;
        const ip = i < SEG_X ? i + 1 : i;
        const xSpan = (ip - im) * dx || dx;

        const hL = this.heights[j * COLS + im];
        const hR = this.heights[j * COLS + ip];
        const hB = this.heights[jm * COLS + i];
        const hF = this.heights[jp * COLS + i];

        let nx = -(hR - hL) / xSpan;
        let ny = 1.0;
        let nz = -(hF - hB) / zSpan;
        const invLen = 1.0 / Math.hypot(nx, ny, nz);
        nx *= invLen;
        ny *= invLen;
        nz *= invLen;

        const p3 = idx * 3;
        posArr[p3] = x;
        posArr[p3 + 1] = y;
        posArr[p3 + 2] = z;

        normArr[p3] = nx;
        normArr[p3 + 1] = ny;
        normArr[p3 + 2] = nz;

        const p2 = idx * 2;
        uvArr[p2] = (x + halfX) * density;
        uvArr[p2 + 1] = (z + halfZ) * density;

        // Subtle height & slope cavity shading + organic earthy patch variation
        const hNorm = clamp((y - minH) / Math.max(0.1, maxH - minH), 0, 1);
        const patch = fbm3(x * 0.9, y * 0.9, z * 0.9, 2, 313);
        const shade = clamp(0.84 + hNorm * 0.16 + (ny - 0.85) * 0.25 + (patch - 0.5) * 0.14, 0.68, 1.12);

        colArr[p3] = shade;
        colArr[p3 + 1] = shade * (0.98 + (patch - 0.5) * 0.04);
        colArr[p3 + 2] = shade * (0.96 - (patch - 0.5) * 0.04);
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.topGeometry.computeBoundingBox();
    this.topGeometry.computeBoundingSphere();

    // Update all 4 vertical cross-section side skirts seamlessly
    const sPosAttr = this.skirtGeometry.getAttribute('position') as THREE.BufferAttribute;
    const sNormAttr = this.skirtGeometry.getAttribute('normal') as THREE.BufferAttribute;
    const sUvAttr = this.skirtGeometry.getAttribute('uv') as THREE.BufferAttribute;
    const sColAttr = this.skirtGeometry.getAttribute('color') as THREE.BufferAttribute;

    const sPos = sPosAttr.array as Float32Array;
    const sNorm = sNormAttr.array as Float32Array;
    const sUv = sUvAttr.array as Float32Array;
    const sCol = sColAttr.array as Float32Array;

    const writeSkirtColumn = (
      colIdx: number,
      wx: number,
      wz: number,
      topY: number,
      nx: number,
      nz: number,
      uAlong: number
    ) => {
      for (let layer = 0; layer <= SKIRT_LAYERS; layer++) {
        const fracDown = layer / SKIRT_LAYERS; // 0 at top contour, 1 at floor y=FLOOR_Y
        const wy = lerp(topY, FLOOR_Y, fracDown);
        const vIdx = layer * this.perimeterCount + colIdx;
        const p3 = vIdx * 3;
        sPos[p3] = wx;
        sPos[p3 + 1] = wy;
        sPos[p3 + 2] = wz;

        sNorm[p3] = nx;
        sNorm[p3 + 1] = 0;
        sNorm[p3 + 2] = nz;

        const p2 = vIdx * 2;
        sUv[p2] = uAlong * density;
        sUv[p2 + 1] = wy * density;

        // Cross-sectional soil compaction darkening & subtle strata banding near bottom glass
        const strata = Math.sin(wy * 26.0 + uAlong * 1.8) * 0.04;
        const depthDarken = lerp(0.95, 0.54, fracDown ** 0.85) + strata;
        sCol[p3] = depthDarken;
        sCol[p3 + 1] = depthDarken * 0.97;
        sCol[p3 + 2] = depthDarken * 0.94;
      }
    };

    // 1) Front wall (+Z): left (-X) -> right (+X), outward normal (0, 0, +1)
    for (let i = 0; i < COLS; i++) {
      const wx = -halfX + i * dx;
      const topY = this.heights[SEG_Z * COLS + i];
      writeSkirtColumn(i, wx, halfZ, topY, 0, 1, i * dx);
    }

    // 2) Right wall (+X): front (+Z) -> back (-Z), outward normal (+1, 0, 0)
    const rightBase = COLS;
    for (let k = 0; k < ROWS; k++) {
      const j = SEG_Z - k;
      const wz = -halfZ + j * dz;
      const topY = this.heights[j * COLS + SEG_X];
      writeSkirtColumn(rightBase + k, halfX, wz, topY, 1, 0, k * dz);
    }

    // 3) Back wall (-Z): right (+X) -> left (-X), outward normal (0, 0, -1)
    const backBase = COLS + ROWS;
    for (let k = 0; k < COLS; k++) {
      const i = SEG_X - k;
      const wx = -halfX + i * dx;
      const topY = this.heights[i]; // j = 0
      writeSkirtColumn(backBase + k, wx, -halfZ, topY, 0, -1, k * dx);
    }

    // 4) Left wall (-X): back (-Z) -> front (+Z), outward normal (-1, 0, 0)
    const leftBase = COLS + ROWS + COLS;
    for (let j = 0; j < ROWS; j++) {
      const wz = -halfZ + j * dz;
      const topY = this.heights[j * COLS]; // i = 0
      writeSkirtColumn(leftBase + j, -halfX, wz, topY, -1, 0, j * dz);
    }

    sPosAttr.needsUpdate = true;
    sNormAttr.needsUpdate = true;
    sUvAttr.needsUpdate = true;
    sColAttr.needsUpdate = true;
    this.skirtGeometry.computeBoundingBox();
    this.skirtGeometry.computeBoundingSphere();
  }

  public dispose(): void {
    this.topGeometry.dispose();
    this.skirtGeometry.dispose();
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.materials.clear();
  }
}
