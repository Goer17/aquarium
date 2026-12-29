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
 * Builds a precision 45-degree chamfered rectangular glass slab geometry
 * centered at (0, 0, 0) with outer dimensions (sizeX, sizeY, sizeZ).
 * Every edge has a crisp 45-degree bevel of width `chamfer`, giving realistic
 * specular highlights along low-iron aquarium glass edges.
 */
export function createChamferedBoxGeometry(
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  chamfer: number
): THREE.BufferGeometry {
  const c = Math.min(chamfer, sizeX * 0.24, sizeY * 0.24, sizeZ * 0.24);
  const hx = sizeX * 0.5;
  const hy = sizeY * 0.5;
  const hz = sizeZ * 0.5;
  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;

  // Build 2D chamfered octagon profile in XY, extruded along Z with 45° front/back bevel
  const shape = new THREE.Shape();
  shape.moveTo(-ix, -hy + c);
  shape.lineTo(-ix + c, -hy);
  shape.lineTo(ix - c, -hy);
  shape.lineTo(ix, -hy + c);
  shape.lineTo(ix, iy - c);
  shape.lineTo(ix - c, iy);
  shape.lineTo(-ix + c, iy);
  shape.lineTo(-ix, iy - c);
  shape.closePath();

  const extrudeDepth = Math.max(0.001, (iz - c) * 2 + c * 0.0001);
  // Better: construct exact chamfered prism vertices directly for crisp normals & zero artifacts!
  void shape;
  void extrudeDepth;

  return buildExactChamferedPrism(hx, hy, hz, c);
}

/**
 * Exact 24-vertex chamfered rectangular block with flat face normals and
 * 45-degree bevel faces along all 12 edges + 8 corner triangles.
 */
function buildExactChamferedPrism(
  hx: number,
  hy: number,
  hz: number,
  c: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];

  const ix = Math.max(0.0001, hx - c);
  const iy = Math.max(0.0001, hy - c);
  const iz = Math.max(0.0001, hz - c);

  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
    e: [number, number, number]
  ) => {
    // Two CCW triangles: (a, b, d) and (a, d, e)
    positions.push(...a, ...b, ...d, ...a, ...d, ...e);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  };

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number]
  ) => {
    positions.push(...a, ...b, ...d);
    uvs.push(0, 0, 1, 0, 0.5, 1);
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
  // Top-Front (+Y, +Z)
  pushQuad([-ix, iy, hz], [ix, iy, hz], [ix, hy, iz], [-ix, hy, iz]);
  // Top-Back (+Y, -Z)
  pushQuad([ix, iy, -hz], [-ix, iy, -hz], [-ix, hy, -iz], [ix, hy, -iz]);
  // Bottom-Front (-Y, +Z)
  pushQuad([-ix, -hy, iz], [ix, -hy, iz], [ix, -iy, hz], [-ix, -iy, hz]);
  // Bottom-Back (-Y, -Z)
  pushQuad([ix, -hy, -iz], [-ix, -hy, -iz], [-ix, -iy, -hz], [ix, -iy, -hz]);

  // Top-Right (+Y, +X)
  pushQuad([hx, iy, iz], [hx, iy, -iz], [ix, hy, -iz], [ix, hy, iz]);
  // Top-Left (+Y, -X)
  pushQuad([-hx, iy, -iz], [-hx, iy, iz], [-ix, hy, iz], [-ix, hy, -iz]);
  // Bottom-Right (-Y, +X)
  pushQuad([ix, -hy, iz], [ix, -hy, -iz], [hx, -iy, -iz], [hx, -iy, iz]);
  // Bottom-Left (-Y, -X)
  pushQuad([-ix, -hy, -iz], [-ix, -hy, iz], [-hx, -iy, iz], [-hx, -iy, -iz]);

  // Front-Right (+Z, +X)
  pushQuad([ix, -iy, hz], [hx, -iy, iz], [hx, iy, iz], [ix, iy, hz]);
  // Front-Left (+Z, -X)
  pushQuad([-hx, -iy, iz], [-ix, -iy, hz], [-ix, iy, hz], [-hx, iy, iz]);
  // Back-Right (-Z, +X)
  pushQuad([hx, -iy, -iz], [ix, -iy, -hz], [ix, iy, -hz], [hx, iy, -iz]);
  // Back-Left (-Z, -X)
  pushQuad([-ix, -iy, -hz], [-hx, -iy, -iz], [-hx, iy, -iz], [-ix, iy, -hz]);

  // 8 Corner Chamfer Triangles
  // (+X, +Y, +Z)
  pushTri([ix, iy, hz], [hx, iy, iz], [ix, hy, iz]);
  // (-X, +Y, +Z)
  pushTri([-hx, iy, iz], [-ix, iy, hz], [-ix, hy, iz]);
  // (+X, +Y, -Z)
  pushTri([hx, iy, -iz], [ix, iy, -hz], [ix, hy, -iz]);
  // (-X, +Y, -Z)
  pushTri([-ix, iy, -hz], [-hx, iy, -iz], [-ix, hy, -iz]);

  // (+X, -Y, +Z)
  pushTri([hx, -iy, iz], [ix, -iy, hz], [ix, -hy, iz]);
  // (-X, -Y, +Z)
  pushTri([-ix, -iy, hz], [-hx, -iy, iz], [-ix, -hy, iz]);
  // (+X, -Y, -Z)
  pushTri([ix, -iy, -hz], [hx, -iy, -iz], [ix, -hy, -iz]);
  // (-X, -Y, -Z)
  pushTri([-hx, -iy, -iz], [-ix, -iy, -hz], [-ix, -hy, -iz]);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds the green-tinted refractive bevelled edge strips along the top rim,
 * 45-degree vertical miter corners, and bottom glass thickness band.
 * Low-iron ultra-clear glass ("超白玻璃") exhibits a crisp crystal-emerald/cyan
 * tint specifically along polished cut edges & 45-degree bevels where optical
 * path length through glass is long.
 */
export function createGreenBevelRimGroup(
  dims: TankGeometryDimensions,
  edgeMaterial: THREE.Material,
  includeBackRim: boolean
): THREE.Group {
  const { width: W, height: H, depth: D, thickness: t } = dims;
  const group = new THREE.Group();
  group.name = 'GlassGreenBevelRims';

  const outerW = W + 2 * t;
  const outerD = D + 2 * t;
  const bevelH = Math.max(0.012, t * 0.24);

  const addStrip = (sx: number, sy: number, sz: number, px: number, py: number, pz: number) => {
    const geom = createChamferedBoxGeometry(sx, sy, sz, Math.min(sx, sy, sz) * 0.28);
    const mesh = new THREE.Mesh(geom, edgeMaterial);
    mesh.position.set(px, py, pz);
    mesh.renderOrder = 46;
    mesh.raycast = () => {};
    group.add(mesh);
  };

  // Top polished glass edges (Front, Left, Right, and Back if transparent)
  // Front top rim (+Z)
  addStrip(outerW, bevelH, t * 0.96, 0, H - bevelH * 0.45, D * 0.5 + t * 0.5);
  // Left top rim (-X)
  addStrip(t * 0.96, bevelH, D, -W * 0.5 - t * 0.5, H - bevelH * 0.45, 0);
  // Right top rim (+X)
  addStrip(t * 0.96, bevelH, D, W * 0.5 + t * 0.5, H - bevelH * 0.45, 0);
  // Back top rim (-Z)
  if (includeBackRim) {
    addStrip(outerW, bevelH, t * 0.96, 0, H - bevelH * 0.45, -D * 0.5 - t * 0.5);
  }

  // 4 Vertical 45-degree mitered glass thickness corners
  const cornerSize = t * 0.92;
  const fullH = H + t;
  const cornerY = (H - t) * 0.5;
  addStrip(cornerSize, fullH, cornerSize, -W * 0.5 - t * 0.5, cornerY, D * 0.5 + t * 0.5);
  addStrip(cornerSize, fullH, cornerSize, W * 0.5 + t * 0.5, cornerY, D * 0.5 + t * 0.5);
  addStrip(cornerSize, fullH, cornerSize, -W * 0.5 - t * 0.5, cornerY, -D * 0.5 - t * 0.5);
  addStrip(cornerSize, fullH, cornerSize, W * 0.5 + t * 0.5, cornerY, -D * 0.5 - t * 0.5);

  // Bottom slab visible perimeter thickness edge (y in [-t, 0])
  const botEdgeThick = Math.max(0.014, t * 0.35);
  addStrip(outerW, t * 0.88, botEdgeThick, 0, -t * 0.5, D * 0.5 + t - botEdgeThick * 0.5);
  addStrip(botEdgeThick, t * 0.88, outerD, -W * 0.5 - t + botEdgeThick * 0.5, -t * 0.5, 0);
  addStrip(botEdgeThick, t * 0.88, outerD, W * 0.5 + t - botEdgeThick * 0.5, -t * 0.5, 0);
  if (includeBackRim) {
    addStrip(outerW, t * 0.88, botEdgeThick, 0, -t * 0.5, -D * 0.5 - t + botEdgeThick * 0.5);
  }

  return group;
}

/**
 * Builds thin translucent silicone glue seams (超薄透明硅胶接缝) along the 4
 * vertical inner corners and 4 bottom inner perimeter joints of the aquarium.
 */
export function createSiliconeSeamsGroup(
  dims: TankGeometryDimensions,
  siliconeMaterial: THREE.Material
): THREE.Group {
  const { width: W, height: H, depth: D, thickness: t } = dims;
  const group = new THREE.Group();
  group.name = 'SiliconeSeams';

  const seamWidth = Math.max(0.011, t * 0.19);
  const halfW = W * 0.5;
  const halfD = D * 0.5;

  const addSeam = (sx: number, sy: number, sz: number, px: number, py: number, pz: number) => {
    const geom = new THREE.BoxGeometry(sx, sy, sz);
    const mesh = new THREE.Mesh(geom, siliconeMaterial);
    mesh.position.set(px, py, pz);
    mesh.renderOrder = 42;
    mesh.raycast = () => {};
    group.add(mesh);
  };

  // 4 vertical inner corner fillets
  const inset = seamWidth * 0.45;
  addSeam(seamWidth, H, seamWidth, -halfW + inset, H * 0.5, halfD - inset);
  addSeam(seamWidth, H, seamWidth, halfW - inset, H * 0.5, halfD - inset);
  addSeam(seamWidth, H, seamWidth, -halfW + inset, H * 0.5, -halfD + inset);
  addSeam(seamWidth, H, seamWidth, halfW - inset, H * 0.5, -halfD + inset);

  // 4 bottom inner perimeter seams at y = 0
  addSeam(W, seamWidth, seamWidth, 0, inset, halfD - inset);
  addSeam(W, seamWidth, seamWidth, 0, inset, -halfD + inset);
  addSeam(seamWidth, seamWidth, D, -halfW + inset, inset, 0);
  addSeam(seamWidth, seamWidth, D, halfW - inset, inset, 0);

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
 * positioned cleanly under the bottom glass (`y <= -thickness`).
 */
export function createTankPedestalGroup(dims: TankGeometryDimensions): THREE.Group {
  const { width: W, height: H, depth: D, thickness: t } = dims;
  const group = new THREE.Group();
  group.name = 'AquariumPedestal';

  const outerW = W + 2 * t;
  const outerD = D + 2 * t;

  // 1. Dark charcoal EVA shock-absorbing aquarium mat right under bottom glass (y = -t - matH .. -t)
  const matH = Math.max(0.035, t * 0.55);
  const matGeom = new THREE.BoxGeometry(outerW + 0.01, matH, outerD + 0.01);
  const matMaterial = new THREE.MeshStandardMaterial({
    color: 0x15181c,
    roughness: 0.94,
    metalness: 0.02,
  });
  const evaMat = new THREE.Mesh(matGeom, matMaterial);
  evaMat.position.set(0, -t - matH * 0.5, 0);
  evaMat.receiveShadow = true;
  evaMat.castShadow = false;
  evaMat.raycast = () => {};
  group.add(evaMat);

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

  let cursorY = -t - matH;

  // Top cabinet counter slab
  const topSlab = new THREE.Mesh(
    createChamferedBoxGeometry(outerW + 0.04, topSlabH, outerD + 0.04, 0.015),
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
    createChamferedBoxGeometry(outerW + 0.03, standBodyH, outerD + 0.03, 0.015),
    cabinetMat
  );
  bodyMesh.position.set(0, cursorY - standBodyH * 0.5, 0);
  bodyMesh.receiveShadow = true;
  bodyMesh.castShadow = false;
  bodyMesh.raycast = () => {};
  group.add(bodyMesh);

  // Proportional vertical cabinet door seam grooves on the +Z front face
  const doorCount = W >= 13 ? 3 : W >= 6 ? 2 : 1;
  if (doorCount > 1) {
    const seamDepth = 0.016;
    const seamWidth = 0.018;
    for (let i = 1; i < doorCount; i++) {
      const seamX = -outerW * 0.5 + (outerW * i) / doorCount;
      const doorSeam = new THREE.Mesh(
        new THREE.BoxGeometry(seamWidth, standBodyH * 0.94, seamDepth),
        revealMat
      );
      doorSeam.position.set(seamX, cursorY - standBodyH * 0.5, (outerD + 0.03) * 0.5 + 0.001);
      doorSeam.raycast = () => {};
      group.add(doorSeam);
    }
  }

  // Subtle brushed silver metallic emblem plate on lower-right front cabinet face
  const badgeW = Math.min(0.32, outerW * 0.12);
  const badgeH = badgeW * 0.28;
  const badgeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.25,
    metalness: 0.88,
  });
  const badge = new THREE.Mesh(new THREE.BoxGeometry(badgeW, badgeH, 0.012), badgeMat);
  badge.position.set(
    outerW * 0.5 - badgeW * 1.1,
    cursorY - standBodyH + badgeH * 2.2,
    (outerD + 0.03) * 0.5 + 0.006
  );
  badge.raycast = () => {};
  group.add(badge);

  return group;
}
