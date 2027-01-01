import * as THREE from 'three';

export interface TankGeometryDimensions {
  /** Inner cavity width along X */
  width: number;
  /** Inner cavity height along Y ([0, height]) */
  height: number;
  /** Inner cavity depth along Z */
  depth: number;
  /** Glass wall thickness (0.05..0.12) */
  thickness: number;
}

/**
 * Builds a precision 45-degree chamfered rectangular block geometry
 * centered at (0, 0, 0) with outer dimensions (sizeX, sizeY, sizeZ).
 * Computes true world-scale planar UVs so wood/slate cabinet textures and
 * glass surfaces never stretch or squash across wildly different aspect ratios.
 */
export function createChamferedBoxGeometry(
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  chamfer: number,
  uvWorldScale = 0.65
): THREE.BufferGeometry {
  const c = Math.min(chamfer, sizeX * 0.24, sizeY * 0.24, sizeZ * 0.24);
  const hx = sizeX * 0.5;
  const hy = sizeY * 0.5;
  const hz = sizeZ * 0.5;

  return buildExactChamferedPrism(hx, hy, hz, c, uvWorldScale);
}

type Vec3Tuple = [number, number, number];

/**
 * Exact chamfered rectangular block with flat face normals, 45-degree bevel faces
 * along all 12 edges + 8 corner triangles, and distortion-free world-space UVs.
 */
function buildExactChamferedPrism(
  hx: number,
  hy: number,
  hz: number,
  c: number,
  uvScale: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];

  const ix = Math.max(0.0001, hx - c);
  const iy = Math.max(0.0001, hy - c);
  const iz = Math.max(0.0001, hz - c);

  const projectWorldUv = (
    p: Vec3Tuple,
    axU: Vec3Tuple,
    axV: Vec3Tuple
  ): [number, number] => [
    (p[0] * axU[0] + p[1] * axU[1] + p[2] * axU[2]) * uvScale + 0.5,
    (p[0] * axV[0] + p[1] * axV[1] + p[2] * axV[2]) * uvScale + 0.5,
  ];

  const orthogonalizeAxes = (
    a: Vec3Tuple,
    b: Vec3Tuple,
    ref: Vec3Tuple
  ): [Vec3Tuple, Vec3Tuple] => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const uLen = Math.hypot(ux, uy, uz) || 1;
    const axU: Vec3Tuple = [ux / uLen, uy / uLen, uz / uLen];

    let vx = ref[0] - a[0];
    let vy = ref[1] - a[1];
    let vz = ref[2] - a[2];
    // Gram-Schmidt orthogonalization eliminates affine UV shear on trapezoidal/corner bevels
    const dotUV = vx * axU[0] + vy * axU[1] + vz * axU[2];
    vx -= dotUV * axU[0];
    vy -= dotUV * axU[1];
    vz -= dotUV * axU[2];
    const vLen = Math.hypot(vx, vy, vz) || 1;
    const axV: Vec3Tuple = [vx / vLen, vy / vLen, vz / vLen];
    return [axU, axV];
  };

  const pushQuad = (a: Vec3Tuple, b: Vec3Tuple, d: Vec3Tuple, e: Vec3Tuple) => {
    const [axU, axV] = orthogonalizeAxes(a, b, e);

    const uvA = projectWorldUv(a, axU, axV);
    const uvB = projectWorldUv(b, axU, axV);
    const uvD = projectWorldUv(d, axU, axV);
    const uvE = projectWorldUv(e, axU, axV);

    positions.push(...a, ...b, ...d, ...a, ...d, ...e);
    uvs.push(...uvA, ...uvB, ...uvD, ...uvA, ...uvD, ...uvE);
  };

  const pushTri = (a: Vec3Tuple, b: Vec3Tuple, d: Vec3Tuple) => {
    const [axU, axV] = orthogonalizeAxes(a, b, d);

    positions.push(...a, ...b, ...d);
    uvs.push(
      ...projectWorldUv(a, axU, axV),
      ...projectWorldUv(b, axU, axV),
      ...projectWorldUv(d, axU, axV)
    );
  };

  // 6 Main Faces
  // +Z (Front)
  pushQuad([-ix, -iy, hz], [ix, -iy, hz], [ix, iy, hz], [-ix, iy, hz]);
  // -Z (Back)
  pushQuad([ix, -iy, -hz], [-ix, -iy, -hz], [-ix, iy, -hz], [ix, iy, -hz]);
  // +X (Right)
  pushQuad([hx, -iy, iz], [hx, -iy, -iz], [hx, iy, -iz], [hx, iy, iz]);
  // -X (Left)
  pushQuad([-hx, -iy, -iz], [-hx, -iy, iz], [-hx, iy, iz], [-hx, iy, -iz]);
  // +Y (Top)
  pushQuad([-ix, hy, iz], [ix, hy, iz], [ix, hy, -iz], [-ix, hy, -iz]);
  // -Y (Bottom)
  pushQuad([-ix, -hy, -iz], [ix, -hy, -iz], [ix, -hy, iz], [-ix, -hy, iz]);

  // 12 45-degree Chamfer Edge Quads
  pushQuad([-ix, iy, hz], [ix, iy, hz], [ix, hy, iz], [-ix, hy, iz]);
  pushQuad([ix, iy, -hz], [-ix, iy, -hz], [-ix, hy, -iz], [ix, hy, -iz]);
  pushQuad([-ix, -hy, iz], [ix, -hy, iz], [ix, -iy, hz], [-ix, -iy, hz]);
  pushQuad([ix, -hy, -iz], [-ix, -hy, -iz], [-ix, -iy, -hz], [ix, -iy, -hz]);

  pushQuad([hx, iy, iz], [hx, iy, -iz], [ix, hy, -iz], [ix, hy, iz]);
  pushQuad([-hx, iy, -iz], [-hx, iy, iz], [-ix, hy, iz], [-ix, hy, -iz]);
  pushQuad([ix, -hy, iz], [ix, -hy, -iz], [hx, -iy, -iz], [hx, -iy, iz]);
  pushQuad([-ix, -hy, -iz], [-ix, -hy, iz], [-hx, -iy, iz], [-hx, -iy, -iz]);

  pushQuad([ix, -iy, hz], [hx, -iy, iz], [hx, iy, iz], [ix, iy, hz]);
  pushQuad([-hx, -iy, iz], [-ix, -iy, hz], [-ix, iy, hz], [-hx, iy, iz]);
  pushQuad([hx, -iy, -iz], [ix, -iy, -hz], [ix, iy, -hz], [hx, iy, -iz]);
  pushQuad([-ix, -iy, -hz], [-hx, -iy, -iz], [-hx, iy, -iz], [-ix, iy, -hz]);

  // 8 Corner Chamfer Triangles
  pushTri([ix, iy, hz], [hx, iy, iz], [ix, hy, iz]);
  pushTri([-hx, iy, iz], [-ix, iy, hz], [-ix, hy, iz]);
  pushTri([hx, iy, -iz], [ix, iy, -hz], [ix, hy, -iz]);
  pushTri([-ix, iy, -hz], [-hx, iy, -iz], [-ix, hy, -iz]);

  pushTri([hx, -iy, iz], [ix, -iy, hz], [ix, -hy, iz]);
  pushTri([-ix, -iy, hz], [-hx, -iy, iz], [-ix, -hy, iz]);
  pushTri([ix, -iy, -hz], [hx, -iy, -iz], [ix, -hy, -iz]);
  pushTri([-hx, -iy, -iz], [-ix, -iy, -hz], [-ix, -hy, -iz]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds non-overlapping green-tinted refractive bevelled edge strips along
 * the top rim, 4 vertical miter corners, and bottom glass perimeter band.
 * Carefully miter-trimmed at all 8 corners so semi-transparent strips never
 * overlap or double-blend.
 */
export function createGreenBevelRimGroup(
  dims: TankGeometryDimensions,
  edgeMaterial: THREE.Material,
  includeBackRim: boolean,
  eps = 0.002
): THREE.Group {
  const { width: W, height: H, depth: D, thickness: t } = dims;
  const group = new THREE.Group();
  group.name = 'GlassGreenBevelRims';

  const outerW = W + 2 * t;
  const bevelH = Math.max(0.012, t * 0.24);
  const gap = 0.0008;

  const addStrip = (sx: number, sy: number, sz: number, px: number, py: number, pz: number) => {
    if (sx <= 0.001 || sy <= 0.001 || sz <= 0.001) return;
    const geom = createChamferedBoxGeometry(sx, sy, sz, Math.min(sx, sy, sz) * 0.26);
    const mesh = new THREE.Mesh(geom, edgeMaterial);
    mesh.position.set(px, py, pz);
    mesh.renderOrder = 46;
    mesh.raycast = () => {};
    group.add(mesh);
  };

  const topRimY = H - bevelH * 0.5;
  const rimThick = t * 0.94;

  // 1. Top polished glass edges (Front & Back span outerW; Left & Right fit cleanly between them)
  addStrip(outerW, bevelH, rimThick, 0, topRimY, D * 0.5 + t * 0.5 + eps);
  addStrip(rimThick, bevelH, Math.max(0.02, D - gap * 2), -W * 0.5 - t * 0.5 - eps, topRimY, 0);
  addStrip(rimThick, bevelH, Math.max(0.02, D - gap * 2), W * 0.5 + t * 0.5 + eps, topRimY, 0);
  if (includeBackRim) {
    addStrip(outerW, bevelH, rimThick, 0, topRimY, -D * 0.5 - t * 0.5 - eps);
  }

  // 2. 4 Vertical 45-degree mitered glass thickness corners (strictly between bottom slab & top rim)
  const cornerSize = t * 0.9;
  const vertBottomY = 0;
  const vertTopY = H - bevelH - gap;
  const vertH = Math.max(0.02, vertTopY - vertBottomY);
  const vertCenterY = (vertBottomY + vertTopY) * 0.5;
  const cornerX = W * 0.5 + t * 0.5 + eps;
  const cornerZ = D * 0.5 + t * 0.5 + eps;

  addStrip(cornerSize, vertH, cornerSize, -cornerX, vertCenterY, cornerZ);
  addStrip(cornerSize, vertH, cornerSize, cornerX, vertCenterY, cornerZ);
  addStrip(cornerSize, vertH, cornerSize, -cornerX, vertCenterY, -cornerZ);
  addStrip(cornerSize, vertH, cornerSize, cornerX, vertCenterY, -cornerZ);

  // 3. Bottom slab visible perimeter thickness edge (y in [-t - eps, -eps], non-overlapping corners)
  const botEdgeThick = Math.max(0.014, t * 0.34);
  const botY = -t * 0.5 - eps;
  const botH = t * 0.86;
  const botFrontZ = D * 0.5 + t - botEdgeThick * 0.5 + eps;
  const botSideX = W * 0.5 + t - botEdgeThick * 0.5 + eps;
  const innerBotSideSpan = Math.max(0.02, D + 2 * t - 2 * botEdgeThick - gap * 2);

  addStrip(outerW, botH, botEdgeThick, 0, botY, botFrontZ);
  addStrip(botEdgeThick, botH, innerBotSideSpan, -botSideX, botY, 0);
  addStrip(botEdgeThick, botH, innerBotSideSpan, botSideX, botY, 0);
  if (includeBackRim) {
    addStrip(outerW, botH, botEdgeThick, 0, botY, -botFrontZ);
  }

  return group;
}

/**
 * Builds thin translucent silicone glue seams (超薄透明硅胶接缝) along the 4
 * vertical inner corners and 4 bottom inner perimeter joints of the aquarium,
 * trimmed cleanly at junctions so corner boxes never overlap or double-composite.
 */
export function createSiliconeSeamsGroup(
  dims: TankGeometryDimensions,
  siliconeMaterial: THREE.Material
): THREE.Group {
  const { width: W, height: H, depth: D, thickness: t } = dims;
  const group = new THREE.Group();
  group.name = 'SiliconeSeams';

  const seamWidth = Math.max(0.011, t * 0.18);
  const halfW = W * 0.5;
  const halfD = D * 0.5;
  const gap = 0.0006;

  const addSeam = (sx: number, sy: number, sz: number, px: number, py: number, pz: number) => {
    if (sx <= 0.001 || sy <= 0.001 || sz <= 0.001) return;
    const geom = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geom, siliconeMaterial);
    mesh.position.set(px, py, pz);
    mesh.renderOrder = 42;
    mesh.raycast = () => {};
    group.add(mesh);
  };

  const inset = seamWidth * 0.5 + 0.0005;

  // 4 bottom inner perimeter seams at y = 0 (X-seams full W; Z-seams trimmed between X-seams)
  addSeam(W, seamWidth, seamWidth, 0, inset, halfD - inset);
  addSeam(W, seamWidth, seamWidth, 0, inset, -halfD + inset);
  const zSeamSpan = Math.max(0.02, D - seamWidth * 2 - gap * 2);
  addSeam(seamWidth, seamWidth, zSeamSpan, -halfW + inset, inset, 0);
  addSeam(seamWidth, seamWidth, zSeamSpan, halfW - inset, inset, 0);

  // 4 vertical inner corner fillets starting strictly above the bottom perimeter seam
  const vertBottom = seamWidth + gap;
  const vertTop = H - 0.003;
  const vertH = Math.max(0.02, vertTop - vertBottom);
  const vertCenterY = (vertBottom + vertTop) * 0.5;

  addSeam(seamWidth, vertH, seamWidth, -halfW + inset, vertCenterY, halfD - inset);
  addSeam(seamWidth, vertH, seamWidth, halfW - inset, vertCenterY, halfD - inset);
  addSeam(seamWidth, vertH, seamWidth, -halfW + inset, vertCenterY, -halfD + inset);
  addSeam(seamWidth, vertH, seamWidth, halfW - inset, vertCenterY, -halfD + inset);

  return group;
}

/**
 * Creates a procedural brushed slate/wood grain roughness & albedo canvas texture
 * for the ADA-style architectural aquarium cabinet stand under y = 0.
 */
function createCabinetWoodSlateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#252930';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle vertical architectural satin wood-slate grain
    for (let x = 0; x < 256; x += 2) {
      const v = 34 + Math.sin(x * 0.19) * 3 + ((x * 73) % 7) - 3;
      ctx.fillStyle = `rgb(${v}, ${v + 3}, ${v + 9})`;
      ctx.fillRect(x, 0, 2, 256);
    }

    // Ultra-fine micro noise lines
    ctx.fillStyle = 'rgba(255,255,255,0.018)';
    for (let i = 0; i < 180; i++) {
      const gx = (i * 47) % 256;
      const gy = (i * 89) % 256;
      ctx.fillRect(gx, gy, 1, 28 + (i % 40));
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

let cachedCabinetTex: THREE.CanvasTexture | null = null;

/**
 * Builds the dark EVA leveling mat + sleek ADA Cube Cabinet / Studio Pedestal
 * positioned cleanly under the bottom glass (`y <= -thickness - eps`) with zero overlap.
 */
export function createTankPedestalGroup(
  dims: TankGeometryDimensions,
  bottomClearanceEps = 0.0025
): THREE.Group {
  const { width: W, height: H, depth: D, thickness: t } = dims;
  const group = new THREE.Group();
  group.name = 'AquariumPedestal';

  const outerW = W + 2 * t;
  const outerD = D + 2 * t;

  let cursorY = -t - bottomClearanceEps;

  // 1. Dark charcoal EVA shock-absorbing aquarium mat right under bottom glass
  const matH = Math.max(0.035, t * 0.55);
  const matGeom = new THREE.BoxGeometry(outerW + 0.008, matH, outerD + 0.008);
  const matMaterial = new THREE.MeshStandardMaterial({
    color: 0x15181c,
    roughness: 0.94,
    metalness: 0.02,
  });
  const evaMat = new THREE.Mesh(matGeom, matMaterial);
  evaMat.position.set(0, cursorY - matH * 0.5, 0);
  evaMat.receiveShadow = true;
  evaMat.castShadow = false;
  evaMat.raycast = () => {};
  group.add(evaMat);
  cursorY -= matH;

  // 2. ADA-style Satin Gunmetal-Slate Cabinet Top Plinth & Recessed Reveal Gap
  if (!cachedCabinetTex) {
    cachedCabinetTex = createCabinetWoodSlateTexture();
  }

  const topSlabH = Math.max(0.11, Math.min(0.22, H * 0.045));
  const revealH = Math.max(0.035, topSlabH * 0.28);
  const standBodyH = Math.max(0.45, Math.min(1.65, H * 0.36));

  const cabinetMat = new THREE.MeshStandardMaterial({
    map: cachedCabinetTex,
    color: 0xffffff,
    roughness: 0.48,
    metalness: 0.16,
  });

  const revealMat = new THREE.MeshStandardMaterial({
    color: 0x0e1014,
    roughness: 0.75,
    metalness: 0.3,
  });

  // Top cabinet counter slab
  const topSlab = new THREE.Mesh(
    createChamferedBoxGeometry(outerW + 0.036, topSlabH, outerD + 0.036, 0.015, 0.85),
    cabinetMat
  );
  topSlab.position.set(0, cursorY - topSlabH * 0.5, 0);
  topSlab.receiveShadow = true;
  topSlab.castShadow = false;
  topSlab.raycast = () => {};
  group.add(topSlab);
  cursorY -= topSlabH;

  // Recessed dark shadow-reveal groove (classic ADA cabinet finger-pull gap)
  const revealMesh = new THREE.Mesh(
    new THREE.BoxGeometry(outerW - 0.06, revealH, outerD - 0.06),
    revealMat
  );
  revealMesh.position.set(0, cursorY - revealH * 0.5, 0);
  revealMesh.receiveShadow = true;
  revealMesh.raycast = () => {};
  group.add(revealMesh);
  cursorY -= revealH;

  // Main cabinet body
  const bodyMesh = new THREE.Mesh(
    createChamferedBoxGeometry(outerW + 0.028, standBodyH, outerD + 0.028, 0.015, 0.85),
    cabinetMat
  );
  bodyMesh.position.set(0, cursorY - standBodyH * 0.5, 0);
  bodyMesh.receiveShadow = true;
  bodyMesh.castShadow = false;
  bodyMesh.raycast = () => {};
  group.add(bodyMesh);

  // Proportional vertical cabinet door seam grooves on the +Z front face (offset cleanly outside front face)
  const doorCount = W >= 13 ? 3 : W >= 6 ? 2 : 1;
  const frontCabZ = (outerD + 0.028) * 0.5;
  if (doorCount > 1) {
    const seamDepth = 0.008;
    const seamWidth = 0.016;
    for (let i = 1; i < doorCount; i++) {
      const seamX = -outerW * 0.5 + (outerW * i) / doorCount;
      const doorSeam = new THREE.Mesh(
        new THREE.BoxGeometry(seamWidth, standBodyH * 0.92, seamDepth),
        revealMat
      );
      doorSeam.position.set(seamX, cursorY - standBodyH * 0.5, frontCabZ + seamDepth * 0.5 + 0.0005);
      doorSeam.raycast = () => {};
      group.add(doorSeam);
    }
  }

  // Subtle brushed silver metallic emblem plate on lower-right front cabinet face
  const badgeW = Math.min(0.28, outerW * 0.11);
  const badgeH = badgeW * 0.28;
  const badgeThick = 0.008;
  const badgeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.25,
    metalness: 0.88,
  });
  const badge = new THREE.Mesh(new THREE.BoxGeometry(badgeW, badgeH, badgeThick), badgeMat);
  badge.position.set(
    outerW * 0.5 - badgeW * 1.15,
    cursorY - standBodyH + badgeH * 2.2,
    frontCabZ + badgeThick * 0.5 + 0.001
  );
  badge.raycast = () => {};
  group.add(badge);

  return group;
}
