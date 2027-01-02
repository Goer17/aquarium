import * as THREE from 'three';
import type {
  FaunaSpeciesDef,
  GlueAnchor,
  HardscapeAssetDef,
  IEnvironmentModule,
  IFaunaModule,
  IHardscapeModule,
  IPlantModule,
  PlacedHardscape,
  PlantSpeciesDef,
  ShowcasePresetId,
  TankSpec,
} from '../types/aquarium';
import { buildCustomShowcasePreset } from './ShowcasePresets';

export interface ShowcaseDeps {
  spec: TankSpec;
  environment: IEnvironmentModule;
  hardscape: IHardscapeModule;
  plants: IPlantModule;
  fauna: IFaunaModule;
}

function pickHardscape(
  catalog: HardscapeAssetDef[],
  keywords: string[],
  fallbackCategory?: 'rock' | 'driftwood',
  fallbackIndex = 0
): HardscapeAssetDef | undefined {
  for (const kw of keywords) {
    const lower = kw.toLowerCase();
    const found = catalog.find(
      (item) =>
        item.id.toLowerCase().includes(lower) ||
        item.name.toLowerCase().includes(lower) ||
        (item.subcategory && item.subcategory.toLowerCase().includes(lower))
    );
    if (found) return found;
  }
  const pool = fallbackCategory
    ? catalog.filter((item) => item.category === fallbackCategory)
    : catalog;
  return pool[fallbackIndex % Math.max(1, pool.length)] ?? catalog[0];
}

function pickPlant(
  catalog: PlantSpeciesDef[],
  keywords: string[],
  category: 'foreground' | 'midground' | 'background',
  mustGlue = false,
  fallbackIndex = 0
): PlantSpeciesDef | undefined {
  for (const kw of keywords) {
    const lower = kw.toLowerCase();
    const found = catalog.find(
      (p) =>
        (!mustGlue || p.canGlue || p.epiphyte) &&
        (p.id.toLowerCase().includes(lower) ||
          p.name.toLowerCase().includes(lower) ||
          (p.scientificName && p.scientificName.toLowerCase().includes(lower)))
    );
    if (found) return found;
  }
  const pool = catalog.filter(
    (p) => p.category === category && (!mustGlue || p.canGlue || p.epiphyte)
  );
  if (pool.length > 0) {
    return pool[fallbackIndex % pool.length];
  }
  return catalog.find((p) => p.category === category) ?? catalog[0];
}

function pickFauna(
  catalog: FaunaSpeciesDef[],
  keywords: string[],
  fallbackCategory?: 'fish' | 'shrimp' | 'other'
): FaunaSpeciesDef | undefined {
  for (const kw of keywords) {
    const lower = kw.toLowerCase();
    const found = catalog.find(
      (f) =>
        f.id.toLowerCase().includes(lower) ||
        f.name.toLowerCase().includes(lower)
    );
    if (found) return found;
  }
  if (fallbackCategory) {
    return catalog.find((f) => f.category === fallbackCategory);
  }
  return catalog[0];
}

/**
 * Ray-samples broad, supportive exterior ledges on a placed hardscape mesh
 * (verifying 4-point tangent-plane support so rhizomes never cantilever into mid-air
 * or stab sideways into adjacent steep rock spires, plus hemisphere canopy clearance
 * against all sibling hardscape meshes!).
 */
function sampleSurfaceGlueSpot(
  placed: PlacedHardscape,
  dirOffset: THREE.Vector3,
  allMeshes: THREE.Object3D[],
  supportRadius = 0.11,
  canopyRadius = 0.22
): {
  worldPoint: THREE.Vector3;
  worldNormal: THREE.Vector3;
  anchor: GlueAnchor;
  bestRotY: number;
} | null {
  placed.mesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(placed.mesh);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  const otherMeshes = allMeshes.filter((m) => m !== placed.mesh);
  const raycaster = new THREE.Raycaster();
  const probeRay = new THREE.Raycaster();
  const isRock = placed.category === 'rock';

  // Candidate aim offsets: start with requested dirOffset (clamped below needle-sharp rock peaks),
  // then try nearby supportive lower/mid shoulder angles if the first hit is a narrow ridge!
  const candidateOffsets: THREE.Vector3[] = [
    new THREE.Vector3(dirOffset.x, Math.min(dirOffset.y, isRock ? 0.42 : 0.78), dirOffset.z),
    new THREE.Vector3(dirOffset.x * 1.15, isRock ? 0.22 : 0.52, Math.max(0.35, dirOffset.z)),
    new THREE.Vector3(dirOffset.x * 0.75, isRock ? 0.12 : 0.38, Math.max(0.48, dirOffset.z * 1.2)),
    new THREE.Vector3(-dirOffset.x * 0.65, isRock ? 0.18 : 0.45, 0.62),
    new THREE.Vector3(0.08, isRock ? 0.16 : 0.48, 0.72),
  ];

  const tangentU = new THREE.Vector3();
  const tangentV = new THREE.Vector3();
  const tmpRef = new THREE.Vector3();
  const probeOrigin = new THREE.Vector3();
  const probeDir = new THREE.Vector3();

  for (let cIdx = 0; cIdx < candidateOffsets.length; cIdx++) {
    const off = candidateOffsets[cIdx];
    const rayOrigin = center.clone().add(
      new THREE.Vector3(
        off.x * Math.max(0.45, size.x * 1.2),
        Math.max(0.45, size.y * 1.15) * Math.max(0.28, off.y + 0.22),
        off.z * Math.max(0.45, size.z * 1.2)
      )
    );
    const target = center.clone().add(
      new THREE.Vector3(
        off.x * size.x * 0.16,
        THREE.MathUtils.clamp(off.y - 0.18, -0.24, 0.22) * size.y,
        off.z * size.z * 0.16
      )
    );
    const rayDir = target.sub(rayOrigin).normalize();

    raycaster.set(rayOrigin, rayDir);
    raycaster.near = 0.01;
    raycaster.far = size.length() * 2.6;
    const hits = raycaster.intersectObject(placed.mesh, true);
    if (hits.length === 0) continue;

    const h = hits[0];
    const worldNormal = new THREE.Vector3(0, 1, 0);
    if (h.face) {
      worldNormal
        .copy(h.face.normal)
        .transformDirection(h.object.matrixWorld)
        .normalize();
    }

    // 1. Must be an upward-supportive exterior face, and on rocks avoid the razor-thin top 24% spire tip
    const minNormalY = isRock ? 0.34 : 0.22;
    if (worldNormal.y < minNormalY) continue;
    if (isRock && h.point.y > box.min.y + size.y * 0.76) continue;

    // Build orthonormal tangent basis on the attachment surface
    tmpRef.set(Math.abs(worldNormal.y) < 0.9 ? 0 : 1, Math.abs(worldNormal.y) < 0.9 ? 1 : 0, 0);
    tangentU.crossVectors(tmpRef, worldNormal).normalize();
    tangentV.crossVectors(worldNormal, tangentU).normalize();

    // 2. 4-Point Tangent Ledge & Wall-Intrusion Check:
    // Ensures rocks don't have an adjacent spire wall rising into the rhizome AND don't drop off into thin air
    const checkR = isRock ? supportRadius : supportRadius * 0.45;
    const liftProbe = 0.12;
    probeDir.copy(worldNormal).negate();
    let wallBlocked = false;
    let supportedSides = 0;
    const tangentDirs = [
      tangentU,
      tangentU.clone().negate(),
      tangentV,
      tangentV.clone().negate(),
    ];

    for (const tDir of tangentDirs) {
      probeOrigin
        .copy(h.point)
        .addScaledVector(worldNormal, liftProbe)
        .addScaledVector(tDir, checkR);
      probeRay.set(probeOrigin, probeDir);
      probeRay.near = 0.005;
      probeRay.far = liftProbe + (isRock ? 0.16 : 0.24);
      const pHits = probeRay.intersectObject(placed.mesh, true);
      if (pHits.length > 0) {
        // If hit distance < liftProbe - 0.028, an adjacent rock wall rises >2.8cm ABOVE the attachment plane!
        if (pHits[0].distance < liftProbe - 0.028) {
          wallBlocked = true;
          break;
        }
        supportedSides++;
      }
    }

    if (wallBlocked) continue;
    // Require solid ledge backing under at least 3 of 4 sides on rocks (unless last fallback candidate)
    if (isRock && cIdx < candidateOffsets.length - 1 && supportedSides < 3) {
      continue;
    }

    // 3. Hemisphere Canopy Clearance Against ALL Sibling Hardscape Meshes
    // Prevents an epiphyte glued on driftwood from poking its leaves through an adjacent Seiryu stone!
    if (otherMeshes.length > 0) {
      let siblingCollision = false;
      probeOrigin.copy(h.point).addScaledVector(worldNormal, 0.025);
      const coneDirs = [
        worldNormal,
        worldNormal.clone().addScaledVector(tangentU, 0.85).normalize(),
        worldNormal.clone().addScaledVector(tangentU, -0.85).normalize(),
        worldNormal.clone().addScaledVector(tangentV, 0.85).normalize(),
        worldNormal.clone().addScaledVector(tangentV, -0.85).normalize(),
      ];
      for (const cDir of coneDirs) {
        probeRay.set(probeOrigin, cDir);
        probeRay.near = 0.005;
        probeRay.far = canopyRadius;
        if (probeRay.intersectObjects(otherMeshes, true).length > 0) {
          siblingCollision = true;
          break;
        }
      }
      if (siblingCollision) continue;
    }

    const worldPoint = h.point.clone().addScaledVector(worldNormal, -0.002);
    const localPosition = placed.mesh.worldToLocal(worldPoint.clone());
    const worldQuat = new THREE.Quaternion();
    placed.mesh.getWorldQuaternion(worldQuat);
    const localNormal = worldNormal
      .clone()
      .applyQuaternion(worldQuat.invert())
      .normalize();

    const bestRotY = Math.atan2(tangentU.x, tangentU.z);

    return {
      worldPoint,
      worldNormal,
      anchor: {
        parentHardscapeId: placed.uid,
        localPosition,
        localNormal,
      },
      bestRotY,
    };
  }

  return null;
}

/**
 * Builds a breathtaking Nature Aquarium Ryuboku + Seiryu composition scaled to
 * the active TankSpec:
 * 1) Sculpted twin-mound valley aqua-soil substrate
 * 2) Golden-ratio Seiryu stones + arching Azalea root / driftwood + hollow crab shelter
 * 3) Aquascape-glued Christmas/Weeping Moss, Anubias nana/petite, Bucephalandra & Java Fern
 * 4) Layered Monte Carlo/HC foreground carpet, Crypt/Lotus midground, red Rotala & Vallisneria background
 * 5) Filled shimmering water + caustics + WRGB main light + warm accent spotlight
 * 6) Living schooling Cardinal Tetras, Zebra Danios, Tiger Barbs, Red/Black Shrimp, Chili Crab & Snails
 */
export function buildShowcaseAquascape(
  deps: ShowcaseDeps,
  presetId: ShowcasePresetId = 'nature_valley'
): void {
  if (presetId !== 'nature_valley') {
    buildCustomShowcasePreset(presetId, deps);
    return;
  }
  const { spec, environment, hardscape, plants, fauna } = deps;
  const W = spec.width;
  const H = spec.height;
  const D = spec.depth;

  // Clear existing entities cleanly
  fauna.clearAllFauna();
  plants.clearAllPlants();
  hardscape.clearAllHardscape();

  // Scale factor relative to standard 80cm tank (W=8, H=4, D=4)
  const sizeRatio = Math.min(W / 8.0, H / 4.0, D / 4.0);
  const hardscapeScale = THREE.MathUtils.clamp(sizeRatio * 1.05, 0.32, 1.85);
  const densityMult = THREE.MathUtils.clamp((W * D) / 32.0, 0.28, 2.4);

  // 1. Rich Aqua Soil + Golden-Ratio Twin-Mound Valley Sculpting
  hardscape.setSubstrateType('aqua_soil');
  hardscape.applySlopePreset?.('front_low_back_high');

  // Sculpt primary left mound (-0.23 W, -0.10 D) and secondary right mound (+0.26 W, -0.08 D)
  const moundR1 = Math.max(0.45, W * 0.22);
  const moundR2 = Math.max(0.38, W * 0.18);
  for (let pass = 0; pass < 4; pass++) {
    hardscape.sculptSubstrate(-W * 0.23, -D * 0.1, 'raise', moundR1, 0.72, 0.05);
    hardscape.sculptSubstrate(-W * 0.31, -D * 0.22, 'raise', moundR1 * 0.85, 0.65, 0.05);
    hardscape.sculptSubstrate(W * 0.26, -D * 0.12, 'raise', moundR2, 0.58, 0.05);
    // Gentle low central foreground valley pathway
    hardscape.sculptSubstrate(W * 0.03, D * 0.2, 'lower', Math.max(0.35, W * 0.14), 0.36, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', Math.max(0.5, W * 0.25), 0.35, 0.04);

  // 2. Place Focal Hardscape Layout (Seiryu triad + Azalea driftwood + Hollow shelter)
  const hCatalog = hardscape.getCatalog();
  const mainRockA = pickHardscape(hCatalog, ['青龙石', '主石A', 'seiryu'], 'rock', 0);
  const mainRockB = pickHardscape(hCatalog, ['主石B', '群峰', '青龙'], 'rock', 1);
  const subRock = pickHardscape(hCatalog, ['副石', '卧石', '青龙'], 'rock', 2);
  const accentRock = pickHardscape(hCatalog, ['添石', '伴石', '碎石'], 'rock', 3);
  const azaleaMain = pickHardscape(hCatalog, ['大型杜鹃根', '杜鹃根', 'azalea'], 'driftwood', 0);
  const spiderBranch = pickHardscape(hCatalog, ['蜘蛛木', '流木', 'spider', 'hornwood'], 'driftwood', 1);
  const hollowLog = pickHardscape(hCatalog, ['树洞沉木', '拱桥', 'hollow', 'arch'], 'driftwood', 2);

  const placedRocksAndWoods: PlacedHardscape[] = [];

  const placeItem = (
    def: HardscapeAssetDef | undefined,
    nx: number,
    nz: number,
    rotY: number,
    tiltZ = 0,
    scaleMul = 1.0
  ): PlacedHardscape | null => {
    if (!def) return null;
    const wx = nx * (W * 0.5);
    const wz = nz * (D * 0.5);
    const s = hardscapeScale * scaleMul;
    // Sample minimum substrate height around base footprint so rocks/logs nestle into sloped soil with zero floating gap
    let minGroundY = hardscape.getSubstrateHeightAt(wx, wz);
    const footR = 0.22 * s;
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const sy = hardscape.getSubstrateHeightAt(
        wx + Math.cos(ang) * footR,
        wz + Math.sin(ang) * footR
      );
      if (sy < minGroundY) minGroundY = sy;
    }
    // Pass wy = 0 for uprightInSoil items so HardscapeManager runs computeSoilInsertionY deep burial;
    // for horizontal logs/accent cobbles, seat ~4cm below min footprint height into the soil granules.
    const wy = def.uprightInSoil ? 0 : Math.max(0.02, minGroundY - 0.042);
    const item = hardscape.addHardscape(def.id, new THREE.Vector3(wx, wy, wz), {
      rotation: new THREE.Euler(0, rotY, tiltZ),
      scale: new THREE.Vector3(s, s, s),
      skipDropPhysics: true,
    });
    if (item) {
      item.mesh.updateMatrixWorld(true);
      placedRocksAndWoods.push(item);
    }
    return item;
  };

  // Left Golden-Ratio Primary Island (cleanly spaced so stones frame the driftwood base without interpenetration)
  const heroRock = placeItem(mainRockA, -0.47, -0.22, 0.32, -0.08, 1.14);
  const leftSubRock = placeItem(subRock, -0.26, 0.16, 1.15, 0.06, 0.88);
  const leftBackRock = placeItem(mainRockB, -0.71, -0.35, -0.45, 0.05, 0.94);
  const heroWood = placeItem(azaleaMain, -0.35, 0.01, 0.16, -0.1, 1.02);

  // Right Counterpoint Island (clean separation between main stone, foreground crab shelter log & outer spiderwood)
  const rightMainRock = placeItem(mainRockB, 0.49, -0.22, -0.58, 0.09, 1.02);
  const rightShelterWood = placeItem(hollowLog, 0.31, 0.14, -0.68, 0.03, 0.9);
  const rightSpider = placeItem(spiderBranch, 0.64, -0.04, -1.15, 0.1, 0.94);

  // Accent stones framing valley edges
  placeItem(accentRock, -0.1, 0.28, 0.8, 0, 0.68);
  placeItem(accentRock, 0.17, 0.26, -1.2, 0, 0.64);
  if (W >= 6.0) {
    placeItem(subRock, 0.72, 0.16, 2.1, -0.04, 0.8);
    placeItem(accentRock, -0.75, 0.18, 0.4, 0.04, 0.72);
  }

  // 3. Glue Epiphyte Plants (Mosses, Anubias, Bucephalandra, Java Fern) onto Driftwood & Rocks!
  const pCatalog = plants.getCatalog();
  const christmasMoss = pickPlant(pCatalog, ['圣诞莫斯', '垂泪莫斯', 'christmas', 'moss'], 'foreground', true, 0);
  const fissidensMoss = pickPlant(pCatalog, ['凤尾苔', '火焰莫斯', 'fissidens', '珊瑚莫斯'], 'foreground', true, 1);
  const anubiasNana = pickPlant(pCatalog, ['小水榕', '迷你水榕', '黄金水榕', 'anubias'], 'midground', true, 0);
  const buceGhost = pickPlant(pCatalog, ['幽灵辣椒榕', '辣椒榕', 'buce'], 'midground', true, 1);
  const javaFern = pickPlant(pCatalog, ['鹿角铁皇冠', '铁皇冠', 'fern'], 'midground', true, 2);

  const glueTargets: Array<{
    host: PlacedHardscape | null;
    species: PlantSpeciesDef | undefined;
    dirs: THREE.Vector3[];
    scale: number;
  }> = [
    {
      host: heroWood,
      species: christmasMoss,
      dirs: [
        new THREE.Vector3(0.4, 0.9, 0.3),
        new THREE.Vector3(-0.2, 0.85, 0.4),
        new THREE.Vector3(0.65, 0.7, -0.1),
      ],
      scale: 0.95,
    },
    {
      host: heroWood,
      species: buceGhost,
      dirs: [
        new THREE.Vector3(0.15, 0.55, 0.65),
        new THREE.Vector3(-0.35, 0.5, 0.5),
      ],
      scale: 0.92,
    },
    {
      host: heroRock,
      species: anubiasNana,
      dirs: [
        new THREE.Vector3(0.55, 0.55, 0.55),
        new THREE.Vector3(-0.4, 0.6, 0.5),
      ],
      scale: 0.95,
    },
    {
      host: rightSpider,
      species: fissidensMoss,
      dirs: [
        new THREE.Vector3(-0.35, 0.85, 0.35),
        new THREE.Vector3(0.25, 0.8, 0.4),
      ],
      scale: 0.9,
    },
    {
      host: rightMainRock,
      species: javaFern,
      dirs: [new THREE.Vector3(-0.5, 0.65, 0.35)],
      scale: 0.95,
    },
    {
      host: rightShelterWood,
      species: buceGhost,
      dirs: [new THREE.Vector3(0.1, 0.8, 0.45)],
      scale: 0.88,
    },
    {
      host: leftSubRock,
      species: anubiasNana,
      dirs: [new THREE.Vector3(0.3, 0.75, 0.5)],
      scale: 0.85,
    },
  ];

  const hardscapeMeshes = placedRocksAndWoods.map((h) => {
    h.mesh.updateMatrixWorld(true);
    return h.mesh;
  });

  for (const gt of glueTargets) {
    if (!gt.host || !gt.species) continue;
    const isMoss = gt.species.category === 'foreground';
    const supR = isMoss ? 0.055 : 0.095;
    const canR = (isMoss ? 0.14 : 0.24) * THREE.MathUtils.clamp(sizeRatio, 0.6, 1.25);
    for (const dir of gt.dirs) {
      const spot = sampleSurfaceGlueSpot(gt.host, dir, hardscapeMeshes, supR, canR);
      if (spot) {
        plants.addPlant(gt.species.id, spot.worldPoint, {
          glueAnchor: spot.anchor,
          normal: spot.worldNormal,
          rotationY: spot.bestRotY + (Math.random() - 0.5) * 0.45,
          scale: gt.scale * THREE.MathUtils.clamp(sizeRatio, 0.6, 1.25),
          maturity: 0.76 + Math.random() * 0.2,
        });
      }
    }
  }

  // 4. Plant Layered Foreground, Midground & Background Botanical Zones (Undulating Multi-Tier Hills)
  const monteCarlo = pickPlant(pCatalog, ['趴地矮珍珠', 'monte'], 'foreground', false, 0);
  const micranthemum = pickPlant(pCatalog, ['微果草', 'micranthemum', '趴地矮珍珠'], 'foreground', false, 1);
  const hcCuba = pickPlant(pCatalog, ['迷你矮珍珠', '矮珍珠', 'cuba'], 'foreground', false, 2);
  const hairgrass = pickPlant(pCatalog, ['迷你牛毛毡', '牛毛毡', 'eleocharis'], 'foreground', false, 3);
  const hydrocotyle = pickPlant(pCatalog, ['天胡荽', 'hydrocotyle'], 'foreground', false, 4);
  const staurogyne = pickPlant(pCatalog, ['叉柱花', 'staurogyne', '迷你椒草'], 'foreground', false, 5);

  const anubiasPinto = pickPlant(pCatalog, ['白玉水榕', 'pinto', '黄金水榕'], 'midground', true, 3);
  const cryptRed = pickPlant(pCatalog, ['红温蒂椒草', '椒草', 'crypt'], 'midground', false, 3);
  const miniSword = pickPlant(pCatalog, ['迷你皇冠', '虎耳', 'helanthium'], 'midground', false, 4);
  const tigerLotus = pickPlant(pCatalog, ['睡莲', '荷根', 'lotus'], 'midground', false, 5);

  const rotalaHra = pickPlant(pCatalog, ['血红宫廷', '橙色宫廷', 'h\'ra', '宫廷'], 'background', false, 0);
  const rotalaGreen = pickPlant(pCatalog, ['绿宫廷', '绿松尾'], 'background', false, 1);
  const reineckii = pickPlant(pCatalog, ['血心兰', '红蝴蝶', '大红叶'], 'background', false, 2);
  const vallisneria = pickPlant(pCatalog, ['螺旋水兰', '水兰', 'vallisneria'], 'background', false, 3);
  const limnophila = pickPlant(pCatalog, ['宝塔草', 'limnophila'], 'background', false, 4);

  if (heroRock && anubiasPinto) {
    const pintoSpot = sampleSurfaceGlueSpot(
      heroRock,
      new THREE.Vector3(0.28, 0.34, 0.74),
      hardscapeMeshes,
      0.1,
      0.24 * THREE.MathUtils.clamp(sizeRatio, 0.6, 1.25)
    );
    if (pintoSpot) {
      plants.addPlant(anubiasPinto.id, pintoSpot.worldPoint, {
        glueAnchor: pintoSpot.anchor,
        normal: pintoSpot.worldNormal,
        rotationY: pintoSpot.bestRotY,
        scale: 0.94 * THREE.MathUtils.clamp(sizeRatio, 0.6, 1.25),
        maturity: 0.88,
      });
    }
  }

  const hardscapeBoxes = hardscapeMeshes.map((m) => new THREE.Box3().setFromObject(m));
  const clearanceRay = new THREE.Raycaster();
  const upVec = new THREE.Vector3(0, 1, 0);

  /**
   * Verifies 3D mesh, hollow-log tunnel & overhanging-branch clearance across ALL
   * plant categories (foreground, midground & background) so no leaf, stem, or rosette
   * ever spawns inside a hollow shelter log or clips through rock/driftwood walls!
   */
  const has3DHardscapeClearance = (
    wx: number,
    wy: number,
    wz: number,
    canopyRadius: number,
    canopyHeight: number
  ): boolean => {
    if (
      hardscape.hasPlantClearance &&
      !hardscape.hasPlantClearance(new THREE.Vector3(wx, wy, wz), canopyRadius, canopyHeight)
    ) {
      return false;
    }
    const checkColHeight = Math.max(canopyHeight + 0.55, 1.15);

    // 1. Fast XZ AABB check + vertical column reject against BOTH rocks and low-lying/hollow driftwood
    for (let idx = 0; idx < placedRocksAndWoods.length; idx++) {
      const h = placedRocksAndWoods[idx];
      const box = hardscapeBoxes[idx];
      const isHollowOrLowWood =
        h.assetId.includes('hollow') ||
        h.assetId.includes('stump') ||
        h.assetId.includes('arch');
      const pad =
        h.category === 'rock' || isHollowOrLowWood
          ? canopyRadius * 0.95 + 0.04
          : canopyRadius * 0.55;
      if (
        wx >= box.min.x - pad &&
        wx <= box.max.x + pad &&
        wz >= box.min.z - pad &&
        wz <= box.max.z + pad &&
        wy + canopyHeight >= box.min.y - 0.05 &&
        wy - 0.1 <= box.max.y
      ) {
        // Reject immediately inside hollow shelter log / stump footprints so stems never poke out through tunnel walls
        if (isHollowOrLowWood) {
          return false;
        }
        if (h.category === 'rock') {
          clearanceRay.set(new THREE.Vector3(wx, wy - 0.25, wz), upVec);
          clearanceRay.near = 0.01;
          clearanceRay.far = checkColHeight;
          if (clearanceRay.intersectObject(h.mesh, true).length > 0) return false;
        }
      }
    }

    // 2. Vertical column raycast against ALL rocks & overhanging driftwood branches
    clearanceRay.set(new THREE.Vector3(wx, wy - 0.25, wz), upVec);
    clearanceRay.near = 0.01;
    clearanceRay.far = checkColHeight;
    if (clearanceRay.intersectObjects(hardscapeMeshes, true).length > 0) {
      return false;
    }

    // 3. Perimeter cylinder & horizontal radial leaf-reach check for ALL plants (including foreground bushes like Staurogyne!)
    const samples = canopyRadius >= 0.28 ? 8 : 6;
    const rayOrigin = new THREE.Vector3();
    const radialDir = new THREE.Vector3();
    const heightFracs = canopyHeight >= 0.35 ? [0.18, 0.5, 0.82] : [0.25, 0.72];

    for (let s = 0; s < samples; s++) {
      const ang = (s / samples) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      rayOrigin.set(wx + ca * canopyRadius, wy - 0.2, wz + sa * canopyRadius);
      clearanceRay.set(rayOrigin, upVec);
      clearanceRay.near = 0.01;
      clearanceRay.far = Math.max(canopyHeight + 0.38, 0.85);
      if (clearanceRay.intersectObjects(hardscapeMeshes, true).length > 0) {
        return false;
      }

      // Horizontal radial check from stem base outward so spreading leaves never pierce adjacent bark or stone walls
      for (const hFrac of heightFracs) {
        rayOrigin.set(wx, wy + Math.max(0.035, canopyHeight * hFrac), wz);
        radialDir.set(ca, 0, sa);
        clearanceRay.set(rayOrigin, radialDir);
        clearanceRay.near = 0.008;
        clearanceRay.far = canopyRadius + 0.055;
        if (clearanceRay.intersectObjects(hardscapeMeshes, true).length > 0) {
          return false;
        }
      }
    }

    return true;
  };

  /**
   * Scatters a domed / rolling-hill botanical zone where central focal stems stand
   * tall and lush while outer skirt shoots step down gracefully in height & scale,
   * creating authentic multi-tier Nature Aquarium depth & silhouette undulation.
   */
  const scatterDomedZone = (
    species: PlantSpeciesDef | undefined,
    nxMin: number,
    nxMax: number,
    nzMin: number,
    nzMax: number,
    baseCount: number,
    opts?: {
      maturityMin?: number;
      maturityMax?: number;
      domePeakNx?: number;
      domePeakNz?: number;
      trimRange?: [number, number];
      scaleBoost?: number;
    }
  ) => {
    if (!species) return;
    const count = Math.max(2, Math.round(baseCount * densityMult));
    const halfW = W * 0.5 - 0.11;
    const halfD = D * 0.5 - 0.11;
    const matMin = opts?.maturityMin ?? 0.62;
    const matMax = opts?.maturityMax ?? 0.98;
    const peakNx = opts?.domePeakNx ?? (nxMin + nxMax) * 0.5;
    const peakNz = opts?.domePeakNz ?? (nzMin + nzMax) * 0.5;
    const spanX = Math.max(0.18, (nxMax - nxMin) * 0.55);
    const spanZ = Math.max(0.18, (nzMax - nzMin) * 0.55);
    const scaleBoost = opts?.scaleBoost ?? 1.0;

    const isBroadLotus = species.id.includes('lotus') || species.name.includes('睡莲');
    const minCatRadius = isBroadLotus
      ? 0.48
      : species.category === 'midground'
        ? 0.23
        : species.category === 'background'
          ? 0.17
          : 0.145;
    const baseCanopyR =
      Math.max(species.spreadRadius ? species.spreadRadius * 0.85 : 0, minCatRadius) *
      THREE.MathUtils.clamp(sizeRatio, 0.55, 1.25);
    const baseCanopyH =
      Math.max(0.25, species.maxHeight || 0.8) *
      THREE.MathUtils.clamp(sizeRatio, 0.55, 1.25);

    for (let i = 0; i < count; i++) {
      let placedOk = false;
      const maxTries = isBroadLotus ? 28 : 8;
      for (let attempt = 0; attempt < maxTries && !placedOk; attempt++) {
        const nx = THREE.MathUtils.lerp(nxMin, nxMax, Math.random());
        const nz = THREE.MathUtils.lerp(nzMin, nzMax, Math.random());
        const wx = THREE.MathUtils.clamp(nx * (W * 0.5), -halfW, halfW);
        const wz = THREE.MathUtils.clamp(nz * (D * 0.5), -halfD, halfD);
        const wy = hardscape.getSubstrateHeightAt(wx, wz);

        if (!has3DHardscapeClearance(wx, wy, wz, baseCanopyR, baseCanopyH)) {
          continue;
        }

        // Normalized radial distance from dome focal apex (0 at apex -> 1 at skirt edge)
        const dxNorm = (nx - peakNx) / spanX;
        const dzNorm = (nz - peakNz) / spanZ;
        const radial = Math.min(1.15, Math.hypot(dxNorm, dzNorm));
        const domeProfile = Math.cos(Math.min(1, radial) * Math.PI * 0.46); // 1.0 at peak -> ~0.12 at edge
        const hillWave =
          0.5 +
          0.32 * Math.sin(nx * 6.4 + 0.8) * Math.cos(nz * 5.2 - 0.4) +
          0.18 * Math.cos(nx * 11.0 - nz * 7.5);
        const rearLift = THREE.MathUtils.clamp((-nz + 0.9) * 0.52, 0, 1);

        const tierWeight = THREE.MathUtils.clamp(
          domeProfile * 0.58 + hillWave * 0.24 + rearLift * 0.18,
          0.08,
          1.0
        );

        const clumpScale =
          THREE.MathUtils.lerp(0.72, 1.22, tierWeight) *
          scaleBoost *
          THREE.MathUtils.clamp(sizeRatio, 0.55, 1.25);
        const maturity = THREE.MathUtils.lerp(matMin, matMax, tierWeight);
        const trimHeightFactor = opts?.trimRange
          ? THREE.MathUtils.lerp(opts.trimRange[0], opts.trimRange[1], tierWeight)
          : undefined;

        plants.addPlant(species.id, new THREE.Vector3(wx, wy, wz), {
          rotationY: Math.random() * Math.PI * 2,
          scale: clumpScale,
          maturity,
          trimHeightFactor,
        });
        placedOk = true;
      }
    }
  };

  // Foreground rolling meadow & pillowy Micranthemum cushions (+Z front half)
  scatterDomedZone(monteCarlo, -0.88, -0.14, 0.24, 0.88, 22, {
    domePeakNx: -0.48,
    domePeakNz: 0.46,
    scaleBoost: 1.04,
  });
  scatterDomedZone(micranthemum, -0.34, 0.22, 0.14, 0.68, 16, {
    domePeakNx: -0.1,
    domePeakNz: 0.34,
    scaleBoost: 1.08,
    maturityMin: 0.72,
    maturityMax: 0.98,
  });
  scatterDomedZone(hcCuba, -0.05, 0.42, 0.32, 0.88, 18, {
    domePeakNx: 0.18,
    domePeakNz: 0.58,
    scaleBoost: 0.96,
  });
  scatterDomedZone(monteCarlo, 0.28, 0.88, 0.24, 0.88, 20, {
    domePeakNx: 0.56,
    domePeakNz: 0.48,
  });
  scatterDomedZone(hairgrass, -0.86, 0.86, 0.02, 0.32, 14, {
    maturityMin: 0.65,
    maturityMax: 0.96,
  });
  scatterDomedZone(hydrocotyle, -0.56, -0.14, 0.06, 0.36, 10, {
    domePeakNx: -0.35,
    domePeakNz: 0.18,
  });
  scatterDomedZone(staurogyne, 0.16, 0.62, 0.1, 0.42, 9, {
    domePeakNx: 0.44,
    domePeakNz: 0.25,
  });

  // Midground sculpted rosettes & shrubs around rock bases
  scatterDomedZone(cryptRed, -0.76, -0.2, -0.28, 0.1, 11, {
    domePeakNx: -0.46,
    domePeakNz: -0.12,
    trimRange: [0.68, 1.0],
  });
  scatterDomedZone(miniSword, 0.16, 0.76, -0.22, 0.16, 12, {
    domePeakNx: 0.44,
    domePeakNz: -0.06,
    trimRange: [0.64, 0.96],
  });
  // Place Red Tiger Lotus in the open central sunlit alcove, clear of overhanging driftwood branches
  scatterDomedZone(tigerLotus, -0.05, 0.15, -0.3, -0.1, 2, {
    maturityMin: 0.82,
    maturityMax: 0.95,
  });

  // Background terraced Dutch/Nature Aquarium stem hills (-Z back third)
  // Left primary crimson dome (Rotala H'ra + Alternanthera reineckii)
  scatterDomedZone(rotalaHra, -0.9, -0.26, -0.88, -0.38, 24, {
    domePeakNx: -0.58,
    domePeakNz: -0.74,
    maturityMin: 0.74,
    maturityMax: 1.0,
    trimRange: [0.58, 1.0],
    scaleBoost: 1.08,
  });
  scatterDomedZone(reineckii, -0.54, -0.16, -0.64, -0.3, 9, {
    domePeakNx: -0.35,
    domePeakNz: -0.48,
    trimRange: [0.62, 0.92],
  });
  // Center-left emerald transition hill (Green Rotala stepping down toward valley)
  scatterDomedZone(rotalaGreen, -0.34, 0.14, -0.88, -0.46, 16, {
    domePeakNx: -0.14,
    domePeakNz: -0.72,
    trimRange: [0.52, 0.88],
  });
  // Right-center terraced Pagoda hill (Limnophila sessiliflora with wide-open umbrella whorls!)
  scatterDomedZone(limnophila, 0.12, 0.64, -0.88, -0.38, 18, {
    domePeakNx: 0.38,
    domePeakNz: -0.72,
    maturityMin: 0.78,
    maturityMax: 1.0,
    trimRange: [0.56, 1.0],
    scaleBoost: 1.08,
  });
  // Framing Corkscrew Vallisneria curtains at outer rear corners
  scatterDomedZone(vallisneria, 0.54, 0.9, -0.88, -0.34, 14, {
    domePeakNx: 0.76,
    domePeakNz: -0.76,
    trimRange: [0.74, 1.0],
  });
  scatterDomedZone(vallisneria, -0.92, -0.72, -0.88, -0.38, 8, {
    domePeakNx: -0.84,
    domePeakNz: -0.78,
    trimRange: [0.76, 1.0],
  });

  // 5. Fill Crystal-Clear Water & Configure WRGB + Angled Focal Accent Spotlight
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.42,
    colorTempK: 6800,
    colorHex: '#f6fbff',
  });
  for (const existing of [...environment.getSpotlights()]) {
    environment.removeSpotlight(existing.id);
  }
  environment.addSpotlight({
    name: '主景暖阳射灯',
    enabled: true,
    mountX: -W * 0.22,
    targetX: -W * 0.02,
    targetZ: D * 0.08,
    coneAngleDeg: 32,
    intensity: 2.1,
    colorHex: '#ffefd0',
  });

  // 6. Spawn Balanced Ecological Fauna Community (scaled to tank capacity)
  const fCatalog = fauna.getCatalog();
  const cardinal = pickFauna(fCatalog, ['cardinal', '宝莲灯'], 'fish');
  const rummyNose = pickFauna(fCatalog, ['rummy_nose', '红鼻剪刀', '红绿灯'], 'fish');
  const danio = pickFauna(fCatalog, ['zebra_danio', '斑马鱼', '银河斑马'], 'fish');
  const tigerBarb = pickFauna(fCatalog, ['tiger_barb', '虎皮鱼'], 'fish');
  const guppy = pickFauna(fCatalog, ['guppy', '孔雀鱼'], 'fish');
  const otoOrCory = pickFauna(fCatalog, ['otocinclus', '小精灵', '熊猫鼠'], 'fish');
  const redShrimp = pickFauna(fCatalog, ['fire_red', '极火虾', '红白水晶虾'], 'shrimp');
  const blackOrBlueShrimp = pickFauna(fCatalog, ['black_shrimp', '黑壳虾', '蓝丝绒'], 'shrimp');
  const chiliCrab = pickFauna(fCatalog, ['chili_crab', '辣椒蟹', '吸血鬼蟹'], 'other');
  const zebraSnail = pickFauna(fCatalog, ['zebra_snail', '斑马螺', '蜜蜂角螺'], 'other');
  const goldenSnail = pickFauna(fCatalog, ['golden_snail', '黄金螺', '苹果螺'], 'other');

  const faunaScale =
    spec.id === '15' ? 0.32 : spec.id === '30' ? 0.55 : spec.id === '80' ? 1.0 : 1.4;

  const spawnedSpecies = new Set<string>();
  const spawnOnce = (def: FaunaSpeciesDef | undefined, count: number) => {
    if (!def || count <= 0 || spawnedSpecies.has(def.id)) return;
    spawnedSpecies.add(def.id);
    fauna.spawnFauna(def.id, count);
  };

  spawnOnce(cardinal, Math.max(4, Math.round(10 * faunaScale)));
  spawnOnce(danio, Math.max(3, Math.round(6 * faunaScale)));
  if (spec.id !== '15') {
    spawnOnce(rummyNose, Math.max(3, Math.round(6 * faunaScale)));
    spawnOnce(tigerBarb, Math.max(3, Math.round(5 * faunaScale)));
    spawnOnce(guppy, Math.max(2, Math.round(3 * faunaScale)));
  }
  spawnOnce(otoOrCory, Math.max(1, Math.round(3 * faunaScale)));
  spawnOnce(redShrimp, Math.max(3, Math.round(6 * faunaScale)));
  spawnOnce(blackOrBlueShrimp, Math.max(2, Math.round(4 * faunaScale)));
  spawnOnce(chiliCrab, spec.id === '15' ? 1 : 2);
  spawnOnce(zebraSnail, Math.max(1, Math.round(2 * faunaScale)));
  spawnOnce(goldenSnail, Math.max(1, Math.round(2 * faunaScale)));
}
