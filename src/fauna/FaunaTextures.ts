import * as THREE from 'three';
import { getFaunaSpeciesDef, type ExtendedFaunaSpeciesDef } from './FaunaCatalog';

export interface SpeciesTextureBundle {
  map: THREE.Texture;
  roughnessMap: THREE.Texture;
  bumpMap?: THREE.Texture;
  emissiveMap?: THREE.Texture;
  alphaMap?: THREE.Texture;
}

const textureCache = new Map<string, SpeciesTextureBundle>();
const sharedBumpCache = new Map<string, THREE.Texture>();

function createCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function configureCrispTexture<T extends THREE.Texture>(
  tex: T,
  srgb: boolean,
  repeatS = false
): T {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  if (repeatS) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
  }
  tex.needsUpdate = true;
  return tex;
}

function makeFallbackTexture(hex: string, srgb = true): THREE.DataTexture {
  const c = new THREE.Color(hex);
  const data = new Uint8Array([
    Math.round(c.r * 255),
    Math.round(c.g * 255),
    Math.round(c.b * 255),
    255,
  ]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic pseudo-random generator for organic non-grid spots & marbling */
function makeSeededRng(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draws crisp double-rimmed imbricated cycloid scales, lateral-line sensory pores,
 * and sculpted preopercle/operculum gill plates + subtle mouth cleft shading.
 */
function drawScaleOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  bodyBottomY: number,
  cols: number,
  rows: number,
  strokeStyle: string,
  highlightStyle?: string
): void {
  const S = w / 512;
  const cellW = w / cols;
  const cellH = bodyBottomY / rows;
  ctx.save();

  for (let row = 0; row <= rows; row++) {
    const cy = row * cellH;
    const offset = (row % 2) * (cellW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const cx = col * cellW + offset;
      if (cx < w * 0.185) continue;

      ctx.lineWidth = 1.15 * S;
      ctx.beginPath();
      ctx.arc(cx, cy, cellH * 0.68, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.strokeStyle = strokeStyle;
      ctx.stroke();

      if (highlightStyle) {
        ctx.lineWidth = 0.88 * S;
        ctx.beginPath();
        ctx.arc(cx - 1.1 * S, cy, cellH * 0.56, -Math.PI * 0.34, Math.PI * 0.34);
        ctx.strokeStyle = highlightStyle;
        ctx.stroke();
      }
    }
  }

  // Subtle lateral-line sensory pore row along mid-flank
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 0.95 * S;
  ctx.setLineDash([3.2 * S, 4.4 * S]);
  ctx.beginPath();
  ctx.moveTo(w * 0.22, bodyBottomY * 0.47);
  ctx.quadraticCurveTo(w * 0.55, bodyBottomY * 0.51, w * 0.96, bodyBottomY * 0.48);
  ctx.stroke();
  ctx.setLineDash([]);

  // Sculpted dual-arc preopercle & operculum gill plate shadow + specular rim
  ctx.beginPath();
  ctx.strokeStyle = 'rgba(10, 14, 22, 0.44)';
  ctx.lineWidth = 2.3 * S;
  ctx.arc(w * 0.145, bodyBottomY * 0.52, w * 0.075, -Math.PI * 0.37, Math.PI * 0.39);
  ctx.stroke();

  ctx.beginPath();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
  ctx.lineWidth = 1.2 * S;
  ctx.arc(w * 0.142, bodyBottomY * 0.52, w * 0.073, -Math.PI * 0.35, Math.PI * 0.36);
  ctx.stroke();

  ctx.beginPath();
  ctx.strokeStyle = 'rgba(14, 18, 28, 0.28)';
  ctx.lineWidth = 1.45 * S;
  ctx.arc(w * 0.118, bodyBottomY * 0.52, w * 0.055, -Math.PI * 0.3, Math.PI * 0.34);
  ctx.stroke();

  // Subtle mouth commissure lip line at anterior snout
  ctx.beginPath();
  ctx.strokeStyle = 'rgba(12, 14, 20, 0.46)';
  ctx.lineWidth = 2.0 * S;
  ctx.moveTo(0, bodyBottomY * 0.52);
  ctx.quadraticCurveTo(w * 0.025, bodyBottomY * 0.54, w * 0.048, bodyBottomY * 0.58);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a 100%-opaque 1:1 circular glossy cornea eye at `(cx, cy, r)` with optional
 * upper-half bicolor iris (`irisTopColor` for Lemon Tetra, Black Neon, Rummy Nose, Cardinal),
 * albino ruby pupil support, dark limbal ring, radial iris fibers, and studio catchlights.
 */
function drawCircularEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  irisColor: string,
  irisTopColor?: string,
  isAlbino = false
): void {
  ctx.save();
  ctx.globalAlpha = 1.0;

  // Outer scleral limbal ring
  ctx.fillStyle = isAlbino ? '#8c1428' : '#080a10';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.05, 0, Math.PI * 2);
  ctx.fill();

  // Base radial metallic iris
  const irisGrad = ctx.createRadialGradient(cx, cy, r * 0.18, cx, cy, r);
  irisGrad.addColorStop(0, '#ffffff');
  irisGrad.addColorStop(0.3, irisColor);
  irisGrad.addColorStop(0.82, irisColor);
  irisGrad.addColorStop(1, isAlbino ? '#730f20' : '#0c0f16');
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Authentic upper-half split iris glow (e.g., Lemon Tetra ruby-red upper iris!)
  if (irisTopColor) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.97, Math.PI * 1.06, Math.PI * 1.94);
    ctx.lineTo(cx, cy);
    ctx.closePath();
    ctx.clip();
    const topGrad = ctx.createRadialGradient(cx, cy - r * 0.15, r * 0.12, cx, cy, r);
    topGrad.addColorStop(0, '#fff2eb');
    topGrad.addColorStop(0.32, irisTopColor);
    topGrad.addColorStop(0.88, irisTopColor);
    topGrad.addColorStop(1, '#14080a');
    ctx.fillStyle = topGrad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 1.2);
    ctx.restore();
  }

  // Radial metallic iris striations
  ctx.strokeStyle = isAlbino ? 'rgba(160, 20, 45, 0.25)' : 'rgba(10, 12, 18, 0.25)';
  ctx.lineWidth = Math.max(1, r * 0.036);
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r * 0.5, cy + Math.sin(ang) * r * 0.5);
    ctx.lineTo(cx + Math.cos(ang) * r * 0.95, cy + Math.sin(ang) * r * 0.95);
    ctx.stroke();
  }

  // Deep pupil (ruby-crimson on albino morphs, velvet obsidian on standard fish)
  ctx.strokeStyle = isAlbino ? 'rgba(255, 215, 225, 0.72)' : 'rgba(255, 248, 215, 0.62)';
  ctx.lineWidth = Math.max(1, r * 0.046);
  ctx.fillStyle = isAlbino ? '#b00e26' : '#040508';
  ctx.beginPath();
  ctx.arc(cx + r * 0.03, cy, r * 0.52, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Primary crisp overhead WRGB studio specular catchlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.23, cy - r * 0.25, r * 0.22, r * 0.15, -0.45, 0, Math.PI * 2);
  ctx.fill();

  // Secondary lower water-refraction catchlight
  ctx.fillStyle = 'rgba(210, 245, 255, 0.58)';
  ctx.beginPath();
  ctx.arc(cx + r * 0.26, cy + r * 0.26, r * 0.09, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * Draws crisp dichotomously branching cartilaginous fin-ray veins with higher ray opacity
 * than the delicate inter-ray membrane so translucent fins look authentically gossamer.
 */
function drawFinRays(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  width: number,
  height: number,
  rayColor: string,
  horizontal: boolean,
  count = 14,
  rayAlpha = 0.72
): void {
  const S = Math.max(0.85, Math.max(width, height) / 180);
  ctx.save();
  ctx.globalAlpha = rayAlpha;

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    if (horizontal) {
      const yRoot = y0 + height * 0.5 + (t - 0.5) * height * 0.38;
      const yTip = y0 + t * height;
      const xFork = x0 + width * 0.6;
      const yFork = yRoot + (yTip - yRoot) * 0.6;
      const spread = (height / count) * 0.27;

      ctx.strokeStyle = 'rgba(12, 16, 24, 0.2)';
      ctx.lineWidth = 1.45 * S;
      ctx.beginPath();
      ctx.moveTo(x0, yRoot + 0.9 * S);
      ctx.lineTo(x0 + width * 0.98, yTip + 0.9 * S);
      ctx.stroke();

      ctx.strokeStyle = rayColor;
      ctx.lineWidth = 1.28 * S;
      ctx.beginPath();
      ctx.moveTo(x0, yRoot);
      ctx.lineTo(xFork, yFork);
      ctx.stroke();

      ctx.lineWidth = 0.86 * S;
      ctx.beginPath();
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(x0 + width * 0.98, yTip - spread);
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(x0 + width * 0.98, yTip + spread);
      ctx.stroke();
    } else {
      const xRoot = x0 + t * width;
      const xTip = xRoot + (t - 0.5) * width * 0.18;
      const xFork = xRoot + (xTip - xRoot) * 0.6;
      const yFork = y0 + height * 0.38;
      const spread = (width / count) * 0.25;

      ctx.strokeStyle = 'rgba(12, 16, 24, 0.18)';
      ctx.lineWidth = 1.4 * S;
      ctx.beginPath();
      ctx.moveTo(xRoot + 0.9 * S, y0 + height);
      ctx.lineTo(xTip + 0.9 * S, y0 + height * 0.02);
      ctx.stroke();

      ctx.strokeStyle = rayColor;
      ctx.lineWidth = 1.22 * S;
      ctx.beginPath();
      ctx.moveTo(xRoot, y0 + height);
      ctx.lineTo(xFork, yFork);
      ctx.stroke();

      ctx.lineWidth = 0.84 * S;
      ctx.beginPath();
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(xTip - spread, y0 + height * 0.02);
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(xTip + spread, y0 + height * 0.02);
      ctx.stroke();
    }
  }
  ctx.restore();
}

interface FinBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Paints a single fin UV panel with realistic root-to-tip RGBA alpha feathering
 * and crisp branching cartilaginous fin rays.
 */
function paintTranslucentFinPanel(
  ctx: CanvasRenderingContext2D,
  box: FinBox,
  baseColor: string,
  edgeColor: string,
  horizontal: boolean,
  membraneAlpha: number,
  rayCount = 14,
  rayColor = 'rgba(255,255,255,0.62)'
): void {
  ctx.save();
  ctx.clearRect(box.x, box.y, box.w, box.h);

  const cBase = new THREE.Color(baseColor);
  const cEdge = new THREE.Color(edgeColor);
  const r0 = Math.round(cBase.r * 255);
  const g0 = Math.round(cBase.g * 255);
  const b0 = Math.round(cBase.b * 255);
  const r1 = Math.round(cEdge.r * 255);
  const g1 = Math.round(cEdge.g * 255);
  const b1 = Math.round(cEdge.b * 255);

  const rootA = THREE.MathUtils.clamp(membraneAlpha * 1.16, 0.18, 0.98);
  const midA = THREE.MathUtils.clamp(membraneAlpha, 0.14, 0.96);
  const tipA = THREE.MathUtils.clamp(membraneAlpha * 0.78, 0.12, 0.94);

  const grad = horizontal
    ? ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y)
    : ctx.createLinearGradient(box.x, box.y + box.h, box.x, box.y);
  grad.addColorStop(0, `rgba(${r0},${g0},${b0},${rootA.toFixed(3)})`);
  grad.addColorStop(0.65, `rgba(${r0},${g0},${b0},${midA.toFixed(3)})`);
  grad.addColorStop(0.96, `rgba(${r1},${g1},${b1},${tipA.toFixed(3)})`);
  grad.addColorStop(1, `rgba(${r1},${g1},${b1},${(tipA * 0.55).toFixed(3)})`);

  ctx.fillStyle = grad;
  ctx.fillRect(box.x, box.y, box.w, box.h);

  const rayAlpha = THREE.MathUtils.clamp(membraneAlpha + 0.28, 0.45, 0.95);
  drawFinRays(ctx, box.x, box.y, box.w, box.h, rayColor, horizontal, rayCount, rayAlpha);
  ctx.restore();
}

/**
 * Shared cached micro-relief bump maps (only 1 shared texture per anatomical group in VRAM!).
 * Exact UV layout match with v4 fish/shrimp/crab/snail builders.
 */
function getSharedGroupBumpMap(group: 'fish' | 'shrimp' | 'crab' | 'snail'): THREE.Texture | undefined {
  const cached = sharedBumpCache.get(group);
  if (cached) return cached;

  const W = 512;
  const H = group === 'snail' ? 512 : 256;
  const canvas = createCanvas(W, H);
  if (!canvas) return undefined;

  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, W, H);

  if (group === 'fish') {
    const bodyH = Math.round(H * 0.6);
    const finY = Math.round(H * 0.63);
    const finH = Math.round(H * 0.35);
    drawScaleOverlay(ctx, W, bodyH, 32, 11, '#5a5a5a', '#b8b8b8');
    drawFinRays(ctx, W * 0.005, finY, W * 0.3, finH, '#c4c4c4', true, 14, 0.9);
    drawFinRays(ctx, W * 0.32, finY, W * 0.195, finH, '#c4c4c4', false, 12, 0.9);
    drawFinRays(ctx, W * 0.53, finY, W * 0.165, finH, '#c4c4c4', false, 10, 0.9);
    drawFinRays(ctx, W * 0.71, finY, W * 0.095, finH, '#c4c4c4', false, 8, 0.9);
  } else if (group === 'shrimp') {
    const bodyH = Math.round(H * 0.76);
    for (let s = 1; s <= 6; s++) {
      const sx = W * (0.31 + s * 0.078);
      ctx.fillStyle = '#484848';
      ctx.fillRect(sx, 0, 3, bodyH);
      ctx.fillStyle = '#b4b4b4';
      ctx.fillRect(sx + 3, 0, 2, bodyH);
    }
  } else if (group === 'crab') {
    ctx.strokeStyle = '#525252';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(W * 0.23, H * 0.5, W * 0.075, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();
  } else {
    const shellH = Math.round(H * 0.75);
    for (let x = 0; x < W; x += 6) {
      ctx.fillStyle = x % 12 === 0 ? '#a8a8a8' : '#646464';
      ctx.fillRect(x, 0, 2, shellH);
    }
  }

  const bump = configureCrispTexture(new THREE.CanvasTexture(canvas), false, group === 'snail');
  sharedBumpCache.set(group, bump);
  return bump;
}

/* ============================================================================
 * 1. HIGH-DEFINITION REAL-LIFE FISH TEXTURE BUILDER (1024×512 RGBA)
 *    UV Layout:
 *      Body:    u [0.000..1.000], v [0.40..1.00] -> y [0 .. 0.60*H]
 *      Caudal:  u [0.005..0.305], v [0.02..0.37] -> y [0.63*H .. 0.98*H]
 *      Dorsal:  u [0.320..0.515], v [0.02..0.37]
 *      Anal:    u [0.530..0.695], v [0.02..0.37]
 *      Paired:  u [0.710..0.805], v [0.02..0.37]
 *      Adipose: u [0.815..0.855], v [0.02..0.37]
 *      Eye:     u [0.870..0.990], v [0.06..0.30] -> 1:1 circle at (0.93*W, 0.82*H)
 * ========================================================================== */
function buildFishTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 1024;
  const H = 512;
  const S = W / 512;
  const rec = def.textureRecipe;
  const rng = makeSeededRng(def.id);
  const canvas = createCanvas(W, H);
  const roughCanvas = createCanvas(W, H);
  if (!canvas || !roughCanvas) {
    return {
      map: makeFallbackTexture(rec.midColor, true),
      roughnessMap: makeFallbackTexture('#404040', false),
    };
  }

  const ctx = canvas.getContext('2d')!;
  const rctx = roughCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);

  const bodyH = Math.round(H * 0.6);
  const bodyBleed = Math.round(4 * S);
  const finY = Math.round(H * 0.63);
  const finH = Math.round(H * 0.35);

  const caudalBox: FinBox = { x: Math.round(W * 0.005), y: finY, w: Math.round(W * 0.3), h: finH };
  const dorsalBox: FinBox = { x: Math.round(W * 0.32), y: finY, w: Math.round(W * 0.195), h: finH };
  const analBox: FinBox = { x: Math.round(W * 0.53), y: finY, w: Math.round(W * 0.165), h: finH };
  const pairedBox: FinBox = { x: Math.round(W * 0.71), y: finY, w: Math.round(W * 0.095), h: finH };
  const adiposeBox: FinBox = { x: Math.round(W * 0.815), y: finY, w: Math.round(W * 0.04), h: finH };

  // Wet-scale roughness map
  rctx.fillStyle = '#2e2e2e';
  rctx.fillRect(0, 0, W, bodyH + bodyBleed);
  rctx.fillStyle = '#686868';
  rctx.fillRect(0, bodyH + bodyBleed, W, H - bodyH - bodyBleed);
  if (rec.hasScales !== false) {
    drawScaleOverlay(rctx, W, bodyH, 32, 11, 'rgba(94,94,94,0.48)', 'rgba(22,22,22,0.55)');
  }
  rctx.fillStyle = '#0a0a0a';
  rctx.beginPath();
  rctx.arc(W * 0.93, H * 0.82, W * 0.062, 0, Math.PI * 2);
  rctx.fill();

  const bodyAlpha = rec.bodyOpacity ?? 1.0;
  const finAlpha = rec.finOpacity ?? 0.56;

  // Base 3-stop dorsal -> mid -> belly body fill
  ctx.save();
  ctx.globalAlpha = bodyAlpha;
  const bg = ctx.createLinearGradient(0, 0, 0, bodyH);
  bg.addColorStop(0, rec.dorsalColor);
  bg.addColorStop(0.46, rec.midColor);
  bg.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, bodyH + bodyBleed);
  ctx.restore();

  // Default independent per-fin panels before species-specific markings
  const defFin = rec.finColor ?? rec.midColor;
  const defEdge = rec.finEdgeColor ?? defFin;
  const isDarkFin = new THREE.Color(defFin).getHSL({ h: 0, s: 0, l: 0 }).l < 0.25;
  const defaultRayCol = isDarkFin ? 'rgba(210,225,255,0.45)' : 'rgba(255,255,255,0.62)';

  paintTranslucentFinPanel(
    ctx,
    caudalBox,
    rec.caudalFinColor ?? defFin,
    rec.caudalFinEdgeColor ?? defEdge,
    true,
    def.id === 'turquoise_discus' || def.id === 'lemon_tetra' ? 0.34 : finAlpha,
    15,
    defaultRayCol
  );
  paintTranslucentFinPanel(
    ctx,
    dorsalBox,
    rec.dorsalFinColor ?? defFin,
    rec.dorsalFinEdgeColor ?? defEdge,
    false,
    rec.dorsalFinColor && rec.dorsalFinColor.startsWith('#1') ? 0.92 : finAlpha,
    13,
    defaultRayCol
  );
  paintTranslucentFinPanel(
    ctx,
    analBox,
    rec.analFinColor ?? defFin,
    rec.analFinEdgeColor ?? defEdge,
    false,
    finAlpha,
    11,
    defaultRayCol
  );
  // Paired pectoral/pelvic fins are naturally lighter and more gossamer on most fish
  const pairedAlpha =
    def.id.startsWith('betta_') || def.id === 'koi_angelfish'
      ? 0.88
      : Math.min(finAlpha, 0.44);
  paintTranslucentFinPanel(
    ctx,
    pairedBox,
    rec.pairedFinColor ?? '#eef4f8',
    rec.pairedFinColor ?? '#ffffff',
    false,
    pairedAlpha,
    8,
    'rgba(255,255,255,0.58)'
  );
  paintTranslucentFinPanel(
    ctx,
    adiposeBox,
    rec.adiposeFinColor ?? defFin,
    rec.adiposeFinColor ?? defEdge,
    false,
    def.id === 'blue_king_tetra' ? 0.86 : Math.min(0.55, finAlpha + 0.08),
    4,
    'rgba(255,255,255,0.45)'
  );

  let emissiveMap: THREE.Texture | undefined;
  const emCanvas = rec.emissiveNeon ? createCanvas(512, 256) : null;
  const ectx = emCanvas ? emCanvas.getContext('2d')! : null;
  const emW = 512;
  const emBodyH = Math.round(256 * 0.6);
  if (ectx) {
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, 512, 256);
  }

  switch (rec.kind) {
    case 'horizontal_stripes': {
      const count = rec.stripeCount ?? 5;
      const stripeCol = rec.patternColor ?? '#162d73';
      const sheenCol = rec.secondaryColor ?? 'rgba(255,238,165,0.7)';
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      for (let i = 0; i < count; i++) {
        const sy = bodyH * (0.2 + (i / Math.max(1, count - 1)) * 0.62);
        const th = bodyH * (0.4 / count);
        const startX = W * (0.16 + i * 0.012);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(startX, sy - th * 0.5, W - startX, th);
        ctx.fillStyle = sheenCol;
        ctx.fillRect(startX, sy - th * 0.5 - 1.8 * S, W - startX, 1.8 * S);
      }
      ctx.restore();

      // Zebra Danio / Longfin Danio horizontal stripes continue into BOTH caudal AND anal fins!
      ctx.save();
      ctx.globalAlpha = Math.min(0.9, finAlpha + 0.22);
      for (let i = 0; i < Math.min(4, count); i++) {
        const fy = caudalBox.y + caudalBox.h * (0.13 + i * 0.23);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(caudalBox.x, fy, caudalBox.w * 0.94, caudalBox.h * 0.105);
      }
      for (let i = 0; i < 3; i++) {
        const ay = analBox.y + analBox.h * (0.2 + i * 0.25);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(analBox.x, ay, analBox.w, analBox.h * 0.11);
      }
      ctx.restore();
      drawFinRays(ctx, caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h, 'rgba(255,255,255,0.58)', true, 15, 0.78);
      drawFinRays(ctx, analBox.x, analBox.y, analBox.w, analBox.h, 'rgba(255,255,255,0.55)', false, 11, 0.74);

      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.globalAlpha = 0.26;
        ectx.fillRect(emW * 0.08, emBodyH * 0.18, emW * 0.86, emBodyH * 0.58);
        ectx.globalAlpha = 1;
      }
      break;
    }

    case 'vertical_bars': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      // Rosy/crimson snout blush on Tiger Barbs
      const nose = ctx.createRadialGradient(W * 0.04, bodyH * 0.46, 2 * S, W * 0.06, bodyH * 0.48, W * 0.13);
      nose.addColorStop(0, defEdge);
      nose.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = nose;
      ctx.fillRect(0, 0, W * 0.22, bodyH);

      if (def.id === 'green_tiger_barb') {
        // Melanistic lush metallic emerald-moss flank armor behind gill cover
        const emFlank = ctx.createLinearGradient(W * 0.2, 0, W * 0.92, bodyH);
        emFlank.addColorStop(0, 'rgba(12, 58, 42, 0.0)');
        emFlank.addColorStop(0.16, 'rgba(14, 78, 55, 0.88)');
        emFlank.addColorStop(0.85, 'rgba(10, 62, 45, 0.92)');
        emFlank.addColorStop(1, 'rgba(18, 92, 66, 0.55)');
        ctx.fillStyle = emFlank;
        ctx.fillRect(W * 0.18, bodyH * 0.06, W * 0.78, bodyH * 0.84);
      }

      const bars = [
        { cx: 0.125, w: 0.062, skew: 0.01 },
        { cx: 0.36, w: 0.096, skew: -0.02 },
        { cx: 0.62, w: 0.11, skew: -0.015 },
        { cx: 0.88, w: 0.074, skew: 0.0 },
      ];
      ctx.fillStyle = rec.patternColor ?? '#101615';
      for (const bar of bars) {
        ctx.beginPath();
        const xTop = (bar.cx - bar.w * 0.5) * W;
        const xBot = (bar.cx - bar.w * 0.42 + bar.skew) * W;
        ctx.moveTo(xTop, 0);
        ctx.lineTo(xTop + bar.w * W, 0);
        ctx.lineTo(xBot + bar.w * 0.84 * W, bodyH);
        ctx.lineTo(xBot, bodyH);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Tiger Barb dorsal fin: bold dark base + blazing crimson-red upper border!
      ctx.save();
      ctx.clearRect(dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h);
      const dGrad = ctx.createLinearGradient(0, dorsalBox.y + dorsalBox.h, 0, dorsalBox.y);
      const dBaseCol = rec.dorsalFinColor ?? '#121518';
      const dTipCol = rec.dorsalFinEdgeColor ?? '#f52218';
      dGrad.addColorStop(0, dBaseCol);
      dGrad.addColorStop(0.56, dBaseCol);
      dGrad.addColorStop(0.66, dTipCol);
      dGrad.addColorStop(1, dTipCol);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = dGrad;
      ctx.fillRect(dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h);
      ctx.restore();
      drawFinRays(ctx, dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h, 'rgba(255,220,210,0.52)', false, 12, 0.84);
      break;
    }

    case 'neon_bicolor': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.dorsalColor;
      ctx.fillRect(0, 0, W, bodyH * 0.23);

      if (def.id === 'black_neon_tetra') {
        // Real Black Neon: olive back -> neon gold-green pin stripe -> thick velvet black mid-band -> bright silver belly!
        ctx.fillStyle = rec.bellyColor;
        ctx.fillRect(0, bodyH * 0.62, W, bodyH * 0.42);
        ctx.fillStyle = rec.patternColor ?? '#12151c';
        ctx.fillRect(W * 0.04, bodyH * 0.34, W * 0.96, bodyH * 0.3);
        const lineGrad = ctx.createLinearGradient(W * 0.03, 0, W * 0.95, 0);
        lineGrad.addColorStop(0, rec.midColor);
        lineGrad.addColorStop(0.9, rec.midColor);
        lineGrad.addColorStop(1, 'rgba(230,255,163,0)');
        ctx.fillStyle = lineGrad;
        ctx.fillRect(W * 0.03, bodyH * 0.23, W * 0.93, bodyH * 0.115);
        ctx.fillStyle = 'rgba(250, 255, 235, 0.82)';
        ctx.fillRect(W * 0.05, bodyH * 0.265, W * 0.86, bodyH * 0.045);
        if (ectx) {
          ectx.fillStyle = rec.midColor;
          ectx.fillRect(emW * 0.04, emBodyH * 0.23, emW * 0.88, emBodyH * 0.11);
        }
      } else if (def.id === 'white_cloud_minnow') {
        // White Cloud Mountain Minnow: bronze back -> glowing gold-cyan neon line -> black round tail-base spot -> cherry-red fins tipped w/ snow white!
        ctx.fillStyle = rec.bellyColor;
        ctx.fillRect(0, bodyH * 0.52, W, bodyH * 0.52);
        ctx.fillStyle = rec.midColor;
        ctx.fillRect(W * 0.04, bodyH * 0.28, W * 0.88, bodyH * 0.14);
        ctx.fillStyle = 'rgba(255,255,235,0.8)';
        ctx.fillRect(W * 0.06, bodyH * 0.32, W * 0.82, bodyH * 0.055);
        // Signature round jet-black caudal-base spot
        ctx.fillStyle = '#12141a';
        ctx.beginPath();
        ctx.arc(W * 0.92, bodyH * 0.45, bodyH * 0.125, 0, Math.PI * 2);
        ctx.fill();

        // Dorsal & Anal: vivid cherry-red with stark milky-white outer tips!
        for (const box of [dorsalBox, analBox]) {
          ctx.clearRect(box.x, box.y, box.w, box.h);
          const fg = ctx.createLinearGradient(0, box.y + box.h, 0, box.y);
          fg.addColorStop(0, 'rgba(235,30,38,0.88)');
          fg.addColorStop(0.7, 'rgba(235,30,38,0.86)');
          fg.addColorStop(0.78, 'rgba(255,255,255,0.95)');
          fg.addColorStop(1, 'rgba(255,255,255,0.9)');
          ctx.fillStyle = fg;
          ctx.fillRect(box.x, box.y, box.w, box.h);
          drawFinRays(ctx, box.x, box.y, box.w, box.h, 'rgba(255,240,240,0.65)', false, 11, 0.82);
        }
        // Caudal: bright cherry-red center with clear hyaline upper/lower outer margins!
        paintTranslucentFinPanel(ctx, caudalBox, '#eef5fa', '#ffffff', true, 0.32, 15);
        const cg = ctx.createRadialGradient(
          caudalBox.x + caudalBox.w * 0.25,
          caudalBox.y + caudalBox.h * 0.5,
          4 * S,
          caudalBox.x + caudalBox.w * 0.35,
          caudalBox.y + caudalBox.h * 0.5,
          caudalBox.h * 0.46
        );
        cg.addColorStop(0, 'rgba(238,24,34,0.92)');
        cg.addColorStop(0.72, 'rgba(235,30,38,0.78)');
        cg.addColorStop(1, 'rgba(235,30,38,0)');
        ctx.fillStyle = cg;
        ctx.fillRect(caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h);
        drawFinRays(ctx, caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h, 'rgba(255,240,240,0.62)', true, 15, 0.78);

        if (ectx) {
          ectx.fillStyle = rec.midColor;
          ectx.fillRect(emW * 0.05, emBodyH * 0.28, emW * 0.84, emBodyH * 0.13);
        }
      } else {
        // Cardinal Tetra (full red throat->tail), Neon Tetra (silver front + red rear), Green Neon (full emerald line + silver belly)
        ctx.fillStyle = rec.bellyColor;
        ctx.fillRect(0, bodyH * 0.46, W, bodyH * 0.58);

        if (def.id === 'neon_tetra' && rec.patternColor) {
          const postGrad = ctx.createLinearGradient(W * 0.44, 0, W * 0.52, 0);
          postGrad.addColorStop(0, 'rgba(232,23,37,0)');
          postGrad.addColorStop(1, rec.patternColor);
          ctx.fillStyle = postGrad;
          ctx.fillRect(W * 0.44, bodyH * 0.45, W * 0.56, bodyH * 0.58);
        } else if (def.id === 'green_neon_tetra' && rec.patternColor) {
          // Subtle faint ruby blush only near posterior ventral peduncle
          const blush = ctx.createLinearGradient(W * 0.65, 0, W * 0.82, 0);
          blush.addColorStop(0, 'rgba(217,56,72,0)');
          blush.addColorStop(1, 'rgba(217,56,72,0.42)');
          ctx.fillStyle = blush;
          ctx.fillRect(W * 0.65, bodyH * 0.52, W * 0.32, bodyH * 0.32);
        }

        // Crisp dark contrasting dorsal pin-line above neon stripe
        ctx.fillStyle = 'rgba(8, 14, 26, 0.46)';
        ctx.fillRect(W * 0.03, bodyH * 0.215, W * 0.88, bodyH * 0.022);

        const stripeEnd = def.id === 'neon_tetra' ? 0.8 : 0.96;
        const neon = ctx.createLinearGradient(W * 0.02, 0, W * stripeEnd, 0);
        neon.addColorStop(0, rec.midColor);
        neon.addColorStop(0.84, rec.midColor);
        neon.addColorStop(1, 'rgba(0,200,255,0)');
        ctx.fillStyle = neon;
        ctx.fillRect(W * 0.02, bodyH * 0.235, W * stripeEnd, bodyH * 0.235);

        ctx.fillStyle = 'rgba(242, 255, 255, 0.76)';
        ctx.fillRect(W * 0.04, bodyH * 0.31, W * (stripeEnd - 0.1), bodyH * 0.068);

        if (ectx) {
          ectx.fillStyle = rec.midColor;
          ectx.fillRect(emW * 0.03, emBodyH * 0.24, emW * (stripeEnd - 0.05), emBodyH * 0.22);
        }
      }
      ctx.restore();
      break;
    }

    case 'rummy_scissor': {
      ctx.save();
      ctx.globalAlpha = 0.96;
      // Fiery crimson head stopping crisply right at the gill operculum (0 .. 0.21*W)
      const head = ctx.createLinearGradient(0, 0, W * 0.22, 0);
      head.addColorStop(0, rec.patternColor ?? '#eb121e');
      head.addColorStop(0.72, rec.patternColor ?? '#eb121e');
      head.addColorStop(1, 'rgba(235,18,30,0)');
      ctx.fillStyle = head;
      ctx.fillRect(0, 0, W * 0.225, bodyH);

      // Subtle narrow black caudal-peduncle central streak entering tail base
      ctx.fillStyle = rec.secondaryColor ?? '#0e1114';
      ctx.fillRect(W * 0.85, bodyH * 0.46, W * 0.15, bodyH * 0.08);
      ctx.restore();

      // Pure opaque snow-white scissor caudal fin crossed by 3 bold crisp jet-black horizontal bars!
      ctx.save();
      ctx.clearRect(caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h);
      ctx.fillStyle = 'rgba(250, 253, 255, 0.92)';
      ctx.fillRect(caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h);
      ctx.fillStyle = 'rgba(12, 15, 20, 0.96)';
      // Central horizontal black stripe from tail base to fork
      ctx.fillRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.42, caudalBox.w * 0.95, caudalBox.h * 0.16);
      // Upper lobe bold oblique-horizontal black bar
      ctx.fillRect(caudalBox.x + caudalBox.w * 0.28, caudalBox.y + caudalBox.h * 0.1, caudalBox.w * 0.48, caudalBox.h * 0.19);
      // Lower lobe bold oblique-horizontal black bar
      ctx.fillRect(caudalBox.x + caudalBox.w * 0.28, caudalBox.y + caudalBox.h * 0.71, caudalBox.w * 0.48, caudalBox.h * 0.19);
      ctx.restore();
      drawFinRays(ctx, caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h, 'rgba(125,140,155,0.46)', true, 15, 0.84);
      break;
    }

    case 'wedge_rasbora': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#131829';
      if (def.id === 'espei_rasbora') {
        // Espei (Lambchop) Rasbora: distinctly thinner curved lambchop mark pinching into a narrow tail handle!
        ctx.beginPath();
        ctx.moveTo(W * 0.47, bodyH * 0.34);
        ctx.quadraticCurveTo(W * 0.62, bodyH * 0.42, W * 0.97, bodyH * 0.46);
        ctx.lineTo(W * 0.97, bodyH * 0.53);
        ctx.quadraticCurveTo(W * 0.63, bodyH * 0.53, W * 0.53, bodyH * 0.71);
        ctx.quadraticCurveTo(W * 0.46, bodyH * 0.56, W * 0.47, bodyH * 0.34);
        ctx.closePath();
        ctx.fill();
      } else {
        // Harlequin Rasbora: broad sharp-angled blue-black porkchop triangle!
        ctx.beginPath();
        ctx.moveTo(W * 0.45, bodyH * 0.24);
        ctx.lineTo(W * 0.97, bodyH * 0.44);
        ctx.lineTo(W * 0.97, bodyH * 0.57);
        ctx.lineTo(W * 0.51, bodyH * 0.85);
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255, 208, 130, 0.65)';
      ctx.lineWidth = 2.2 * S;
      ctx.beginPath();
      ctx.moveTo(W * 0.45, bodyH * (def.id === 'espei_rasbora' ? 0.34 : 0.24));
      ctx.lineTo(W * 0.51, bodyH * (def.id === 'espei_rasbora' ? 0.7 : 0.85));
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'galaxy_spots': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;

      if (def.id === 'celestial_pearl_danio') {
        // CPD: deep slate-navy flanks with fiery vermilion belly + organic scattered gold-cream galaxy pearls!
        const bellyGlow = ctx.createLinearGradient(0, bodyH * 0.58, 0, bodyH);
        bellyGlow.addColorStop(0, 'rgba(240,85,34,0)');
        bellyGlow.addColorStop(0.35, 'rgba(240,85,34,0.88)');
        bellyGlow.addColorStop(1, '#f25822');
        ctx.fillStyle = bellyGlow;
        ctx.fillRect(W * 0.12, bodyH * 0.55, W * 0.75, bodyH * 0.46);

        ctx.fillStyle = rec.patternColor ?? '#fff1bd';
        for (let i = 0; i < 115; i++) {
          const px = W * (0.2 + rng() * 0.74);
          const py = bodyH * (0.12 + rng() * 0.68);
          const pr = (1.7 + rng() * 1.6) * S;
          ctx.beginPath();
          ctx.ellipse(px, py, pr * 1.15, pr * 0.9, (rng() - 0.5) * 0.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // CPD signature fins: bright vermilion-orange dorsal, anal & caudal crossed by 2 crisp jet-black parallel bars!
        for (const box of [dorsalBox, analBox]) {
          paintTranslucentFinPanel(ctx, box, '#ff3d1c', '#ff5938', false, 0.84, 12, 'rgba(255,220,195,0.6)');
          ctx.save();
          ctx.fillStyle = 'rgba(14, 17, 25, 0.94)';
          ctx.fillRect(box.x, box.y + box.h * 0.68, box.w, box.h * 0.14);
          ctx.fillRect(box.x, box.y + box.h * 0.3, box.w, box.h * 0.14);
          ctx.restore();
          drawFinRays(ctx, box.x, box.y, box.w, box.h, 'rgba(255,215,190,0.45)', false, 12, 0.75);
        }
        // CPD caudal: clear notch center + vermilion upper/lower bands flanked by black stripes!
        paintTranslucentFinPanel(ctx, caudalBox, '#eef3f8', '#ffffff', true, 0.3, 14);
        ctx.save();
        ctx.fillStyle = 'rgba(255, 58, 26, 0.9)';
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.05, caudalBox.y + caudalBox.h * 0.08, caudalBox.w * 0.78, caudalBox.h * 0.28);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.05, caudalBox.y + caudalBox.h * 0.64, caudalBox.w * 0.78, caudalBox.h * 0.28);
        ctx.fillStyle = 'rgba(14, 17, 25, 0.94)';
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.04, caudalBox.y + caudalBox.h * 0.04, caudalBox.w * 0.74, caudalBox.h * 0.08);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.1, caudalBox.y + caudalBox.h * 0.32, caudalBox.w * 0.68, caudalBox.h * 0.08);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.1, caudalBox.y + caudalBox.h * 0.6, caudalBox.w * 0.68, caudalBox.h * 0.08);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.04, caudalBox.y + caudalBox.h * 0.88, caudalBox.w * 0.74, caudalBox.h * 0.08);
        ctx.restore();
        drawFinRays(ctx, caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h, 'rgba(255,225,205,0.52)', true, 14, 0.76);
      } else {
        // Pearl Gourami: fiery orange-red throat/breast + jagged black lateral line + organic mother-of-pearl lace spots on body & fins!
        const breast = ctx.createRadialGradient(W * 0.22, bodyH * 0.92, 8 * S, W * 0.24, bodyH * 0.88, W * 0.32);
        breast.addColorStop(0, '#ff4d17');
        breast.addColorStop(0.6, 'rgba(255,94,36,0.85)');
        breast.addColorStop(1, 'rgba(255,94,36,0)');
        ctx.fillStyle = breast;
        ctx.fillRect(0, bodyH * 0.42, W * 0.58, bodyH * 0.6);

        // Jagged black lateral stripe from mouth/eye to caudal-base spot
        ctx.strokeStyle = rec.secondaryColor ?? '#15161e';
        ctx.lineWidth = 5.5 * S;
        ctx.beginPath();
        for (let s = 0; s <= 24; s++) {
          const sx = W * (0.04 + (s / 24) * 0.9);
          const sy = bodyH * 0.46 + (rng() - 0.5) * 4.5 * S;
          if (s === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
        ctx.fillStyle = '#14151d';
        ctx.beginPath();
        ctx.arc(W * 0.94, bodyH * 0.47, bodyH * 0.09, 0, Math.PI * 2);
        ctx.fill();

        // Organic pearl lace spots on body
        ctx.fillStyle = rec.patternColor ?? '#fcfaff';
        for (let i = 0; i < 165; i++) {
          const px = W * (0.18 + rng() * 0.79);
          const py = bodyH * (0.08 + rng() * 0.84);
          ctx.beginPath();
          ctx.arc(px, py, (1.6 + rng() * 1.8) * S, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // Pearl lace spots across dorsal, anal & caudal fins
        ctx.save();
        ctx.fillStyle = 'rgba(255, 252, 255, 0.84)';
        for (const box of [caudalBox, dorsalBox, analBox]) {
          for (let i = 0; i < 36; i++) {
            const px = box.x + rng() * box.w * 0.92;
            const py = box.y + rng() * box.h * 0.92;
            ctx.beginPath();
            ctx.arc(px, py, (1.5 + rng() * 1.4) * S, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
      break;
    }

    case 'leopard_spots': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#181a20';

      if (def.id === 'julii_cory') {
        // Julii Cory: fine isolated black leopard dots across head, snout AND flanks + dashed mid-lateral black line!
        for (let i = 0; i < 175; i++) {
          const px = W * (0.02 + rng() * 0.95);
          const py = bodyH * (0.06 + rng() * 0.78);
          if (Math.abs(py - bodyH * 0.46) < bodyH * 0.065 && px > W * 0.34) continue;
          ctx.beginPath();
          ctx.arc(px, py, (1.7 + rng() * 1.3) * S, 0, Math.PI * 2);
          ctx.fill();
        }
        // Dashed mid-lateral dark stripe from behind gill to tail
        for (let x = W * 0.34; x < W * 0.95; x += 9.5 * S) {
          ctx.beginPath();
          ctx.roundRect(x, bodyH * 0.44, 6.2 * S, 3.4 * S, 1.6 * S);
          ctx.fill();
        }
        ctx.restore();

        // Julii Cory Dorsal ONLY: clear silver-white base with bold jet-black apical crown patch!
        paintTranslucentFinPanel(ctx, dorsalBox, '#eef0f5', '#ffffff', false, 0.45, 10);
        ctx.save();
        ctx.fillStyle = 'rgba(15, 17, 23, 0.94)';
        ctx.beginPath();
        ctx.ellipse(
          dorsalBox.x + dorsalBox.w * 0.36,
          dorsalBox.y + dorsalBox.h * 0.24,
          dorsalBox.w * 0.34,
          dorsalBox.h * 0.24,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.restore();
        drawFinRays(ctx, dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h, 'rgba(220,225,235,0.55)', false, 10, 0.76);

        // Julii Cory Caudal: clear membrane crossed by 4 neat vertical rows of fine black dots!
        paintTranslucentFinPanel(ctx, caudalBox, '#eef0f5', '#ffffff', true, 0.38, 13);
        ctx.save();
        ctx.fillStyle = 'rgba(18, 20, 26, 0.9)';
        for (let col = 0; col < 4; col++) {
          const cx = caudalBox.x + caudalBox.w * (0.18 + col * 0.2);
          for (let row = 0; row < 9; row++) {
            const cy = caudalBox.y + caudalBox.h * (0.08 + row * 0.105);
            ctx.beginPath();
            ctx.arc(cx + (rng() - 0.5) * 2 * S, cy, 2.0 * S, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      } else {
        // Leopard Danio: organic fine navy spots loosely organized along 4 horizontal tracks + spotted caudal & anal!
        for (let row = 0; row < 4; row++) {
          const baseY = bodyH * (0.22 + row * 0.18);
          for (let i = 0; i < 32; i++) {
            const px = W * (0.17 + (i / 32) * 0.8 + (rng() - 0.5) * 0.024);
            const py = baseY + (rng() - 0.5) * bodyH * 0.09;
            ctx.beginPath();
            ctx.arc(px, py, (1.6 + rng() * 1.4) * S, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();

        ctx.save();
        ctx.fillStyle = 'rgba(26, 44, 97, 0.82)';
        for (const box of [caudalBox, analBox]) {
          for (let i = 0; i < 38; i++) {
            ctx.beginPath();
            ctx.arc(box.x + rng() * box.w * 0.92, box.y + rng() * box.h * 0.92, (1.5 + rng() * 1.2) * S, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
      break;
    }

    case 'tuxedo_half': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      const tux = ctx.createLinearGradient(W * 0.42, 0, W * 0.5, 0);
      tux.addColorStop(0, 'rgba(19,29,61,0)');
      tux.addColorStop(1, rec.patternColor ?? '#131d3d');
      ctx.fillStyle = tux;
      ctx.fillRect(W * 0.42, 0, W * 0.58, bodyH * 0.92);
      ctx.restore();
      break;
    }

    case 'mosaic_fantail': {
      // Blue Grass Guppy: ultra-fine organic dark-navy "grass" micro-stippling across ice-blue Delta caudal & ribbon dorsal!
      ctx.save();
      ctx.fillStyle = rec.patternColor ?? '#111e36';
      ctx.globalAlpha = 0.88;
      for (let i = 0; i < 190; i++) {
        const px = caudalBox.x + caudalBox.w * (0.04 + rng() * 0.92);
        const py = caudalBox.y + caudalBox.h * (0.04 + rng() * 0.92);
        ctx.beginPath();
        ctx.arc(px, py, (1.15 + rng() * 1.1) * S, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 85; i++) {
        const px = dorsalBox.x + dorsalBox.w * (0.05 + rng() * 0.9);
        const py = dorsalBox.y + dorsalBox.h * (0.05 + rng() * 0.9);
        ctx.beginPath();
        ctx.arc(px, py, (1.1 + rng() * 1.0) * S, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }

    case 'mickey_platy': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#111317';
      ctx.beginPath();
      ctx.arc(W * 0.885, bodyH * 0.48, bodyH * 0.165, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W * 0.81, bodyH * 0.3, bodyH * 0.095, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W * 0.81, bodyH * 0.66, bodyH * 0.095, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'hockey_penguin': {
      // Penguin Tetra: jet-black lateral stripe bending sharply downward to fill the ENTIRE lower caudal lobe!
      ctx.save();
      ctx.globalAlpha = 0.96;
      ctx.fillStyle = rec.patternColor ?? '#0e1117';
      ctx.fillRect(W * 0.24, bodyH * 0.39, W * 0.76, bodyH * 0.155);
      // Lower caudal lobe (rayFrac > 0.5 -> lower half of caudalBox)
      ctx.fillRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.48, caudalBox.w * 0.98, caudalBox.h * 0.48);
      // Crisp pale gold/white highlight border right above the black hockey-stick stripe
      ctx.fillStyle = 'rgba(255, 250, 225, 0.75)';
      ctx.fillRect(W * 0.24, bodyH * 0.36, W * 0.76, bodyH * 0.03);
      ctx.fillRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.44, caudalBox.w * 0.92, caudalBox.h * 0.04);
      ctx.restore();
      drawFinRays(ctx, caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h, 'rgba(230,238,248,0.52)', true, 14, 0.78);
      break;
    }

    case 'lateral_band': {
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      const bandCol = rec.patternColor ?? '#1b1e24';

      if (def.id === 'otocinclus') {
        // Otocinclus: mottled olive-brown vermiculated back + continuous dark snout-to-tail stripe ending in diamond caudal-base spot!
        ctx.fillStyle = 'rgba(48, 43, 30, 0.42)';
        for (let i = 0; i < 65; i++) {
          ctx.beginPath();
          ctx.ellipse(W * (0.04 + rng() * 0.92), bodyH * (0.05 + rng() * 0.28), 6 * S, 2.5 * S, rng() * 2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = bandCol;
        ctx.fillRect(0, bodyH * 0.38, W * 0.94, bodyH * 0.17);
        ctx.beginPath();
        ctx.ellipse(W * 0.94, bodyH * 0.465, W * 0.042, bodyH * 0.15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Subtle dark V-chevron markings on clear Otocinclus caudal fin
        ctx.save();
        ctx.fillStyle = 'rgba(36, 32, 25, 0.65)';
        ctx.fillRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.43, caudalBox.w * 0.36, caudalBox.h * 0.14);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.35, caudalBox.y + caudalBox.h * 0.18, caudalBox.w * 0.16, caudalBox.h * 0.18);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.35, caudalBox.y + caudalBox.h * 0.64, caudalBox.w * 0.16, caudalBox.h * 0.18);
        ctx.restore();
      } else if (def.id === 'siamese_algae_eater') {
        // SAE: dark reticulated scale net on back + jagged-edged jet-black stripe running ALL THE WAY to the central tail fork!
        ctx.fillStyle = bandCol;
        ctx.beginPath();
        ctx.moveTo(0, bodyH * 0.41);
        for (let s = 0; s <= 32; s++) {
          ctx.lineTo((s / 32) * W, bodyH * 0.39 + (s % 2 === 0 ? -1.8 : 1.8) * S);
        }
        for (let s = 32; s >= 0; s--) {
          ctx.lineTo((s / 32) * W, bodyH * 0.56 + (s % 2 === 0 ? 1.8 : -1.8) * S);
        }
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Black stripe extends straight through the center of the crystal-clear caudal fin to its fork edge!
        ctx.save();
        ctx.fillStyle = 'rgba(17, 18, 22, 0.94)';
        ctx.fillRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.43, caudalBox.w * 0.96, caudalBox.h * 0.14);
        ctx.restore();
      } else if (def.id === 'emperor_tetra') {
        // Emperor Tetra: broad dark purple-black lower-lateral band extending right through the central trident caudal ray!
        ctx.fillStyle = bandCol;
        ctx.fillRect(W * 0.03, bodyH * 0.42, W * 0.97, bodyH * 0.24);
        // Iridescent violet-blue glow line immediately above the black band
        ctx.fillStyle = 'rgba(180, 150, 255, 0.55)';
        ctx.fillRect(W * 0.12, bodyH * 0.36, W * 0.84, bodyH * 0.065);
        ctx.restore();

        // Central trident caudal ray jet-black + golden-yellow upper/lower caudal margins!
        ctx.save();
        ctx.fillStyle = 'rgba(25, 17, 41, 0.96)';
        ctx.fillRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.42, caudalBox.w * 0.98, caudalBox.h * 0.16);
        ctx.fillStyle = 'rgba(247, 217, 99, 0.85)';
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.1, caudalBox.y, caudalBox.w * 0.85, caudalBox.h * 0.09);
        ctx.fillRect(caudalBox.x + caudalBox.w * 0.1, caudalBox.y + caudalBox.h * 0.91, caudalBox.w * 0.85, caudalBox.h * 0.09);
        ctx.restore();
      } else {
        // Blue King Tetra: dark navy snout-to-tail band beneath electric royal blue-violet sheen
        ctx.fillStyle = bandCol;
        ctx.fillRect(W * 0.03, bodyH * 0.42, W * 0.95, bodyH * 0.15);
        const sheen = ctx.createLinearGradient(0, bodyH * 0.15, 0, bodyH * 0.55);
        sheen.addColorStop(0, 'rgba(95, 130, 255, 0.5)');
        sheen.addColorStop(0.5, 'rgba(115, 155, 255, 0.72)');
        sheen.addColorStop(1, 'rgba(95, 130, 255, 0)');
        ctx.fillStyle = sheen;
        ctx.fillRect(W * 0.08, bodyH * 0.15, W * 0.88, bodyH * 0.42);
        ctx.restore();

        if (ectx) {
          ectx.fillStyle = rec.midColor;
          ectx.globalAlpha = 0.34;
          ectx.fillRect(emW * 0.1, emBodyH * 0.18, emW * 0.84, emBodyH * 0.32);
          ectx.globalAlpha = 1;
        }
      }
      break;
    }

    case 'panda_patches': {
      // Panda Cory: curved black bandit eye mask + nape saddle under black dorsal + black caudal-peduncle band!
      // Caudal, anal & paired fins remain clean translucent cream!
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#131419';
      // Bandit eye mask
      ctx.beginPath();
      ctx.ellipse(W * 0.135, bodyH * 0.42, W * 0.048, bodyH * 0.42, 0.08, 0, Math.PI * 2);
      ctx.fill();
      // Small dorsal-base saddle
      ctx.beginPath();
      ctx.ellipse(W * 0.37, bodyH * 0.08, W * 0.075, bodyH * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      // Caudal peduncle black band
      ctx.beginPath();
      ctx.roundRect(W * 0.83, bodyH * 0.08, W * 0.125, bodyH * 0.8, 10 * S);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'laser_dorsal': {
      // Green Laser Cory: intense glowing neon chartreuse-green shoulder/dorsal laser band + golden-green gill sheen!
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      const laserGrad = ctx.createLinearGradient(0, bodyH * 0.06, 0, bodyH * 0.3);
      laserGrad.addColorStop(0, 'rgba(180,255,41,0.35)');
      laserGrad.addColorStop(0.45, rec.dorsalColor);
      laserGrad.addColorStop(0.75, '#dcff78');
      laserGrad.addColorStop(1, 'rgba(180,255,41,0)');
      ctx.fillStyle = laserGrad;
      ctx.fillRect(W * 0.17, bodyH * 0.05, W * 0.79, bodyH * 0.25);

      // Iridescent green-gold operculum cheek flash
      const cheek = ctx.createRadialGradient(W * 0.16, bodyH * 0.46, 2 * S, W * 0.16, bodyH * 0.46, W * 0.06);
      cheek.addColorStop(0, 'rgba(195,255,85,0.75)');
      cheek.addColorStop(1, 'rgba(195,255,85,0)');
      ctx.fillStyle = cheek;
      ctx.fillRect(W * 0.09, bodyH * 0.28, W * 0.15, bodyH * 0.36);
      ctx.restore();

      if (ectx) {
        ectx.fillStyle = rec.dorsalColor;
        ectx.fillRect(emW * 0.17, emBodyH * 0.07, emW * 0.78, emBodyH * 0.18);
      }
      break;
    }

    case 'koi_tricolor': {
      // Koi Angelfish: vivid tangerine-orange crown/forehead + snow-white pearly body + asymmetrical jet-black koi ink blotches!
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = '#f8f9fc';
      ctx.fillRect(0, 0, W, bodyH + bodyBleed);

      // Tangerine-orange forehead & nape crown
      const crown = ctx.createRadialGradient(W * 0.16, bodyH * 0.14, 6 * S, W * 0.22, bodyH * 0.18, W * 0.28);
      crown.addColorStop(0, '#ff6f0d');
      crown.addColorStop(0.65, '#ff8c24');
      crown.addColorStop(1, 'rgba(255,140,36,0)');
      ctx.fillStyle = crown;
      ctx.fillRect(0, 0, W * 0.54, bodyH * 0.55);

      // Organic irregular black sumi koi patches across body
      ctx.fillStyle = rec.patternColor ?? '#12141a';
      const patches = [
        [0.42, 0.32, 0.095, 0.19, 0.32],
        [0.47, 0.44, 0.065, 0.14, -0.2],
        [0.69, 0.54, 0.115, 0.23, 0.42],
        [0.84, 0.26, 0.08, 0.17, -0.3],
      ];
      for (const [px, py, rx, ry, rot] of patches) {
        ctx.beginPath();
        ctx.ellipse(W * px, bodyH * py, W * rx, bodyH * ry, rot, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Bold black & orange koi streaks extending up onto the towering dorsal & anal sails!
      ctx.save();
      ctx.fillStyle = 'rgba(255, 130, 28, 0.85)';
      ctx.beginPath();
      ctx.ellipse(dorsalBox.x + dorsalBox.w * 0.22, dorsalBox.y + dorsalBox.h * 0.65, dorsalBox.w * 0.24, dorsalBox.h * 0.35, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(18, 20, 26, 0.92)';
      ctx.fillRect(dorsalBox.x + dorsalBox.w * 0.32, dorsalBox.y + dorsalBox.h * 0.22, dorsalBox.w * 0.34, dorsalBox.h * 0.78);
      ctx.fillRect(analBox.x + analBox.w * 0.26, analBox.y + analBox.h * 0.3, analBox.w * 0.38, analBox.h * 0.7);
      ctx.restore();
      drawFinRays(ctx, dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h, 'rgba(230,235,245,0.55)', false, 13, 0.8);
      drawFinRays(ctx, analBox.x, analBox.y, analBox.w, analBox.h, 'rgba(230,235,245,0.55)', false, 12, 0.8);
      break;
    }

    case 'discus_vermiculated': {
      // Turquoise Discus: rich brick-terracotta base + faint mood stress bars + flowing wavy electric-turquoise striations across face, body AND dorsal/anal corona fins!
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#b82e1f';
      ctx.fillRect(0, 0, W, bodyH + bodyBleed);

      // Subtle faint vertical cichlid stress bars underneath turquoise waves
      ctx.fillStyle = 'rgba(55, 12, 10, 0.18)';
      for (let b = 0; b < 8; b++) {
        ctx.fillRect(W * (0.12 + b * 0.105), 0, W * 0.042, bodyH);
      }

      ctx.strokeStyle = rec.midColor;
      ctx.lineCap = 'round';
      for (let row = 0; row < 12; row++) {
        const baseY = bodyH * (0.06 + row * 0.082);
        ctx.lineWidth = (4.8 + (row % 2) * 1.2) * S;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 12 * S) {
          const wy =
            baseY +
            Math.sin((x / S) * 0.052 + row * 1.25) * 4.2 * S +
            Math.cos((x / S) * 0.024 - row * 0.7) * 2.2 * S;
          if (x === 0) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
      ctx.restore();

      // Extend terracotta + turquoise vermiculated striations seamlessly across dorsal & anal corona fins!
      for (const box of [dorsalBox, analBox]) {
        ctx.save();
        ctx.clearRect(box.x, box.y, box.w, box.h);
        ctx.fillStyle = 'rgba(176, 40, 26, 0.9)';
        ctx.fillRect(box.x, box.y, box.w, box.h);
        ctx.strokeStyle = 'rgba(30, 232, 240, 0.92)';
        ctx.lineWidth = 4.2 * S;
        for (let r = 0; r < 5; r++) {
          const ry = box.y + box.h * (0.18 + r * 0.17);
          ctx.beginPath();
          for (let dx = 0; dx <= box.w; dx += 8 * S) {
            const wy = ry + Math.sin((dx / S) * 0.09 + r * 1.4) * 3.0 * S;
            if (dx === 0) ctx.moveTo(box.x + dx, wy);
            else ctx.lineTo(box.x + dx, wy);
          }
          ctx.stroke();
        }
        // Rich dark-red outer corona seam
        ctx.fillStyle = 'rgba(145, 22, 16, 0.92)';
        ctx.fillRect(box.x, box.y, box.w, box.h * 0.09);
        ctx.restore();
        drawFinRays(ctx, box.x, box.y, box.w, box.h, 'rgba(220,250,255,0.42)', false, 15, 0.74);
      }
      break;
    }

    case 'diagonal_bars': {
      // Neon Dwarf Gourami: luminous powder-turquoise blue dominant body with narrow crisp crimson-orange diagonal stripes!
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#eb3b1e';
      for (let i = 0; i < 12; i++) {
        const x0 = W * (0.28 + i * 0.058);
        ctx.beginPath();
        ctx.moveTo(x0, bodyH * 0.04);
        ctx.lineTo(x0 + W * 0.019, bodyH * 0.04);
        ctx.lineTo(x0 - W * 0.022, bodyH * 0.94);
        ctx.lineTo(x0 - W * 0.041, bodyH * 0.94);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // Crimson-orange spots/streaks & vivid red margin on dorsal, anal & caudal fins
      for (const box of [dorsalBox, analBox]) {
        ctx.save();
        ctx.fillStyle = 'rgba(235, 59, 30, 0.85)';
        ctx.fillRect(box.x, box.y, box.w, box.h * 0.14);
        for (let i = 0; i < 7; i++) {
          ctx.fillRect(box.x + box.w * (0.12 + i * 0.12), box.y + box.h * 0.25, box.w * 0.045, box.h * 0.65);
        }
        ctx.restore();
      }
      break;
    }

    case 'ram_jewel': {
      // German Blue Ram (荷兰凤凰): golden head, rosy-pink belly patch, crisp vertical black eye bar, mid-body black blotch,
      // jet-black anterior dorsal mohawk spines, and organic clusters of glowing electric-blue spangles!
      ctx.save();
      ctx.globalAlpha = bodyAlpha;

      // Rosy-pink female/courting belly blush
      const pinkBelly = ctx.createRadialGradient(W * 0.48, bodyH * 0.78, 6 * S, W * 0.48, bodyH * 0.78, W * 0.24);
      pinkBelly.addColorStop(0, '#ff4d88');
      pinkBelly.addColorStop(0.7, 'rgba(255,94,142,0.75)');
      pinkBelly.addColorStop(1, 'rgba(255,94,142,0)');
      ctx.fillStyle = pinkBelly;
      ctx.fillRect(W * 0.24, bodyH * 0.46, W * 0.5, bodyH * 0.54);

      // Posterior sky-blue iridescent wash
      const rearBlue = ctx.createLinearGradient(W * 0.45, 0, W, 0);
      rearBlue.addColorStop(0, 'rgba(66,212,255,0)');
      rearBlue.addColorStop(1, 'rgba(66,212,255,0.58)');
      ctx.fillStyle = rearBlue;
      ctx.fillRect(W * 0.45, 0, W * 0.55, bodyH);

      // Crisp vertical black eye stripe + mid-flank black oval spot
      ctx.fillStyle = rec.patternColor ?? '#11141c';
      ctx.fillRect(W * 0.115, 0, W * 0.04, bodyH * 0.88);
      ctx.beginPath();
      ctx.ellipse(W * 0.5, bodyH * 0.44, W * 0.048, bodyH * 0.17, 0, 0, Math.PI * 2);
      ctx.fill();

      // Organic clusters of glowing electric-blue jewel spangles across body (even inside black spot periphery!)
      ctx.fillStyle = rec.secondaryColor ?? '#38e2ff';
      for (let i = 0; i < 110; i++) {
        const rPct = 0.2 + rng() * 0.76;
        const yPct = 0.1 + rng() * 0.82;
        const sr = (1.5 + rng() * 1.6) * S;
        ctx.beginPath();
        ctx.arc(W * rPct, bodyH * yPct, sr, 0, Math.PI * 2);
        ctx.fill();
        if (ectx) {
          ectx.fillStyle = '#29d8ff';
          ectx.fillRect(emW * rPct - 1.2, emBodyH * yPct - 1.2, 2.4, 2.4);
        }
      }
      ctx.restore();

      // Jet-black anterior dorsal mohawk crest (first 24% of dorsalBox) + electric-blue fin spangles!
      ctx.save();
      ctx.fillStyle = 'rgba(14, 17, 24, 0.96)';
      ctx.fillRect(dorsalBox.x, dorsalBox.y, dorsalBox.w * 0.24, dorsalBox.h);
      ctx.fillStyle = '#52e8ff';
      for (const box of [dorsalBox, analBox, caudalBox]) {
        for (let i = 0; i < 28; i++) {
          ctx.beginPath();
          ctx.arc(box.x + box.w * (0.2 + rng() * 0.75), box.y + box.h * (0.12 + rng() * 0.8), 1.7 * S, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
      break;
    }

    case 'eel_saddles': {
      // Kuhli Loach: 14 dark chocolate-black vertical saddle bands (some forked ventrally) + dark caudal-base blotch!
      const count = rec.stripeCount ?? 14;
      ctx.save();
      ctx.globalAlpha = bodyAlpha;
      ctx.fillStyle = rec.patternColor ?? '#261714';
      for (let i = 0; i < count; i++) {
        const sx = W * (0.04 + i * (0.91 / count));
        const bw = W * 0.042;
        ctx.beginPath();
        ctx.roundRect(sx, 0, bw, bodyH * 0.76, 5 * S);
        ctx.fill();
        // Occasional natural pale pink keyhole split at lower edge of saddle
        if (i % 3 === 1) {
          ctx.fillStyle = rec.midColor;
          ctx.beginPath();
          ctx.ellipse(sx + bw * 0.5, bodyH * 0.68, bw * 0.2, bodyH * 0.12, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = rec.patternColor ?? '#261714';
        }
      }
      ctx.restore();

      // Dark quadrangular blotch on proximal half of rounded Kuhli caudal fin
      ctx.save();
      ctx.fillStyle = 'rgba(38, 23, 20, 0.88)';
      ctx.beginPath();
      ctx.roundRect(caudalBox.x, caudalBox.y + caudalBox.h * 0.18, caudalBox.w * 0.52, caudalBox.h * 0.64, 6 * S);
      ctx.fill();
      ctx.restore();
      break;
    }

    case 'glass_translucent': {
      // Indian Glass Fish: crystal-clear musculature (bodyOpacity ~0.44) + visible internal silver spine, diagonal ribs & silvery visceral sac!
      ctx.save();
      // Internal opaque silvery-pearl swim bladder & visceral cavity behind operculum
      ctx.globalAlpha = 0.9;
      const sacGrad = ctx.createRadialGradient(W * 0.27, bodyH * 0.58, 3 * S, W * 0.28, bodyH * 0.6, W * 0.12);
      sacGrad.addColorStop(0, '#ffffff');
      sacGrad.addColorStop(0.65, '#cfdce6');
      sacGrad.addColorStop(1, 'rgba(200,220,235,0)');
      ctx.fillStyle = sacGrad;
      ctx.beginPath();
      ctx.ellipse(W * 0.28, bodyH * 0.6, W * 0.11, bodyH * 0.22, 0.2, 0, Math.PI * 2);
      ctx.fill();

      // Crisp internal silver vertebral column + fine pleural ribs!
      ctx.strokeStyle = 'rgba(240, 250, 255, 0.86)';
      ctx.lineWidth = 3.0 * S;
      ctx.beginPath();
      ctx.moveTo(W * 0.17, bodyH * 0.44);
      ctx.quadraticCurveTo(W * 0.55, bodyH * 0.41, W * 0.98, bodyH * 0.48);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(225, 245, 255, 0.55)';
      ctx.lineWidth = 1.15 * S;
      for (let r = 0; r < 16; r++) {
        const rx = W * (0.3 + r * 0.04);
        ctx.beginPath();
        ctx.moveTo(rx, bodyH * 0.43);
        ctx.lineTo(rx - W * 0.015, bodyH * 0.22);
        ctx.moveTo(rx, bodyH * 0.45);
        ctx.lineTo(rx - W * 0.012, bodyH * 0.72);
        ctx.stroke();
      }
      ctx.restore();

      // Luminous electric ice-blue outer rim on dorsal & anal fins!
      for (const box of [dorsalBox, analBox]) {
        ctx.save();
        ctx.fillStyle = 'rgba(51, 226, 255, 0.88)';
        ctx.fillRect(box.x, box.y, box.w, box.h * 0.12);
        ctx.restore();
      }
      break;
    }

    case 'solid_iridescent':
    default: {
      if (def.id === 'ember_tetra' && rec.secondaryColor) {
        // Subtle silvery translucent visceral sheen behind gill cover
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = rec.secondaryColor;
        ctx.beginPath();
        ctx.ellipse(W * 0.28, bodyH * 0.58, W * 0.09, bodyH * 0.18, 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (def.id === 'lemon_tetra') {
        // Lemon Tetra: dorsal & anal fins have bright sunshine-yellow anterior leading rays + crisp jet-black outer/anterior edge!
        for (const box of [dorsalBox, analBox]) {
          paintTranslucentFinPanel(ctx, box, '#f7f6d4', '#ffffff', false, 0.34, 11);
          ctx.save();
          // Bright sunshine-yellow leading ray wedge
          ctx.fillStyle = 'rgba(255, 240, 40, 0.94)';
          ctx.fillRect(box.x, box.y, box.w * 0.26, box.h);
          // Crisp jet-black outer margin & leading pinstripe
          ctx.fillStyle = 'rgba(16, 18, 22, 0.95)';
          ctx.fillRect(box.x, box.y, box.w * 0.075, box.h);
          if (box === analBox) {
            ctx.fillRect(box.x, box.y, box.w, box.h * 0.13);
          }
          ctx.restore();
          drawFinRays(ctx, box.x, box.y, box.w, box.h, 'rgba(255,252,210,0.55)', false, 11, 0.72);
        }
      } else if (def.id === 'rosy_tetra') {
        // Rosy Tetra: subtle dusky humeral smudge + jet-black sickle dorsal tipped sharply with opaque snow-white + white-edged rosy anal!
        ctx.save();
        ctx.fillStyle = 'rgba(30, 24, 32, 0.26)';
        ctx.beginPath();
        ctx.ellipse(W * 0.26, bodyH * 0.44, W * 0.038, bodyH * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();

        // Dorsal: solid jet-black lower/mid sickle + stark snow-white apical tip!
        ctx.clearRect(dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h);
        ctx.fillStyle = 'rgba(18, 20, 26, 0.94)';
        ctx.fillRect(dorsalBox.x, dorsalBox.y + dorsalBox.h * 0.24, dorsalBox.w, dorsalBox.h * 0.76);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
        ctx.fillRect(dorsalBox.x, dorsalBox.y, dorsalBox.w * 0.72, dorsalBox.h * 0.26);
        drawFinRays(ctx, dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h, 'rgba(220,225,235,0.45)', false, 12, 0.8);

        // Anal: rosy-crimson with crisp snow-white anterior leading edge
        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.fillRect(analBox.x, analBox.y, analBox.w * 0.16, analBox.h);
        ctx.fillStyle = 'rgba(18, 20, 26, 0.75)';
        ctx.fillRect(analBox.x + analBox.w * 0.16, analBox.y, analBox.w * 0.1, analBox.h * 0.7);
        ctx.restore();
      } else if (def.id === 'red_swordtail') {
        // Red Swordtail: upper caudal fan is translucent red, while lower sword (rayFrac >= 0.76) is opaque fiery orange-red edged in jet-black on BOTH borders!
        ctx.save();
        const sy = caudalBox.y + caudalBox.h * 0.74;
        const sh = caudalBox.h * 0.26;
        ctx.fillStyle = 'rgba(14, 16, 20, 0.98)';
        ctx.fillRect(caudalBox.x, sy, caudalBox.w, sh);
        ctx.fillStyle = 'rgba(255, 72, 30, 0.98)';
        ctx.fillRect(caudalBox.x, sy + sh * 0.24, caudalBox.w * 0.94, sh * 0.52);
        ctx.restore();
      } else if (def.id === 'betta_royal_blue' || def.id === 'betta_red_halfmoon') {
        // Halfmoon Betta: dark velvet head/operculum mask on Royal Blue + rich pleated dark ray inter-veins on 180° fins!
        if (def.id === 'betta_royal_blue') {
          ctx.save();
          const headMask = ctx.createLinearGradient(0, 0, W * 0.24, 0);
          headMask.addColorStop(0, 'rgba(8, 12, 26, 0.92)');
          headMask.addColorStop(0.7, 'rgba(10, 16, 38, 0.75)');
          headMask.addColorStop(1, 'rgba(10, 16, 38, 0)');
          ctx.fillStyle = headMask;
          ctx.fillRect(0, 0, W * 0.25, bodyH);
          ctx.restore();
        }
        const darkRay = def.id === 'betta_royal_blue' ? 'rgba(6, 12, 34, 0.65)' : 'rgba(90, 4, 12, 0.58)';
        drawFinRays(ctx, caudalBox.x, caudalBox.y, caudalBox.w, caudalBox.h, darkRay, true, 18, 0.9);
        drawFinRays(ctx, dorsalBox.x, dorsalBox.y, dorsalBox.w, dorsalBox.h, darkRay, false, 14, 0.88);
        drawFinRays(ctx, analBox.x, analBox.y, analBox.w, analBox.h, darkRay, false, 14, 0.88);
      } else if (def.id === 'bronze_cory' && rec.secondaryColor) {
        // Bronze Cory: soft shimmering emerald-green metallic shoulder-flank glow (no harsh stripe rectangle!)
        ctx.save();
        const sheen = ctx.createRadialGradient(W * 0.45, bodyH * 0.42, 10 * S, W * 0.5, bodyH * 0.44, W * 0.38);
        sheen.addColorStop(0, 'rgba(42, 130, 105, 0.68)');
        sheen.addColorStop(0.65, 'rgba(45, 117, 99, 0.38)');
        sheen.addColorStop(1, 'rgba(45, 117, 99, 0)');
        ctx.fillStyle = sheen;
        ctx.fillRect(W * 0.14, bodyH * 0.14, W * 0.8, bodyH * 0.62);
        ctx.restore();
      }
      break;
    }
  }

  if (rec.hasScales !== false) {
    ctx.save();
    ctx.globalAlpha = bodyAlpha;
    drawScaleOverlay(ctx, W, bodyH, 32, 11, 'rgba(16,20,32,0.24)', 'rgba(255,255,255,0.34)');
    ctx.restore();
  }

  // Exact 1:1 circular eye at (0.93*W, 0.82*H), r = 0.058*W = 59.4 px
  drawCircularEye(
    ctx,
    W * 0.93,
    H * 0.82,
    W * 0.058,
    rec.eyeColor ?? '#d8c27a',
    rec.eyeTopColor,
    def.id === 'albino_tiger_barb'
  );

  const map = configureCrispTexture(new THREE.CanvasTexture(canvas), true);
  const roughnessMap = configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false);
  const bumpMap = rec.hasScales !== false ? getSharedGroupBumpMap('fish') : undefined;

  if (emCanvas) {
    emissiveMap = configureCrispTexture(new THREE.CanvasTexture(emCanvas), true);
  }

  return { map, roughnessMap, bumpMap, emissiveMap };
}

/* ============================================================================
 * 2. CARIDEAN SHRIMP TEXTURE BUILDER (768×384 RGBA)
 *    Dedicated UV separation prevents body bands bleeding onto antennae/legs!
 *      Body:    u [0.02..0.82], v [0.25..0.98] -> y [0.02*H .. 0.75*H]
 *      TailFan: u [0.74..0.86], v [0.28..0.95]
 *      Legs:    u [0.04..0.52], v [0.03..0.20] -> y [0.80*H .. 0.97*H]
 *      Antenna: u [0.56..0.86], v [0.03..0.20] -> y [0.80*H .. 0.97*H]
 *      Eye:     u [0.89..0.99], v [0.30..0.50] -> 1:1 circle at (0.94*W, 0.60*H)
 * ========================================================================== */
function buildShrimpTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 768;
  const H = 384;
  const S = W / 512;
  const rec = def.textureRecipe;
  const rng = makeSeededRng(def.id);
  const canvas = createCanvas(W, H);
  const roughCanvas = createCanvas(W, H);
  if (!canvas || !roughCanvas) {
    return {
      map: makeFallbackTexture(rec.midColor, true),
      roughnessMap: makeFallbackTexture('#242424', false),
    };
  }

  const ctx = canvas.getContext('2d')!;
  const rctx = roughCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  rctx.fillStyle = '#1e1e1e';
  rctx.fillRect(0, 0, W, H);

  const bodyBottom = Math.round(H * 0.77);
  const legY = Math.round(H * 0.79);
  const legH = H - legY;
  const bodyAlpha = rec.bodyOpacity ?? 0.85;

  // 1) Body & Tail Fan Region [x: 0..0.88*W, y: 0..bodyBottom]
  ctx.save();
  ctx.globalAlpha = bodyAlpha;
  const grad = ctx.createLinearGradient(0, 0, 0, bodyBottom);
  grad.addColorStop(0, rec.dorsalColor);
  grad.addColorStop(0.45, rec.midColor);
  grad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W * 0.88, bodyBottom);
  ctx.restore();

  if (rec.kind === 'crystal_banded') {
    // Porcelain-opaque S+/SS-grade CRS & CBS banding + white-tipped tail fan!
    const primary = rec.patternColor ?? '#e6191f';
    const white = rec.secondaryColor ?? '#ffffff';
    ctx.save();
    ctx.globalAlpha = 1.0;
    const segments: [number, number, string][] = [
      [0.0, 0.16, primary],
      [0.16, 0.34, white],
      [0.34, 0.47, primary],
      [0.47, 0.63, white],
      [0.63, 0.73, primary],
      [0.73, 0.8, white],
      [0.8, 0.84, primary],
      [0.84, 0.88, white],
    ];
    for (const [u0, u1, col] of segments) {
      ctx.fillStyle = col;
      ctx.fillRect(W * u0, 0, W * (u1 - u0) + 1, bodyBottom);
    }
    // White lower cheek patch on head
    ctx.fillStyle = white;
    ctx.beginPath();
    ctx.ellipse(W * 0.11, bodyBottom * 0.72, W * 0.04, bodyBottom * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (rec.kind === 'rili_clear_mid') {
    // Red Rili: opaque crimson head/carapace + crystal-clear glass mid-abdomen + opaque crimson tail!
    ctx.clearRect(0, 0, W * 0.88, bodyBottom);
    ctx.save();
    ctx.globalAlpha = 0.96;
    ctx.fillStyle = rec.patternColor ?? '#eb2121';
    ctx.fillRect(0, 0, W * 0.35, bodyBottom);
    ctx.fillRect(W * 0.71, 0, W * 0.17, bodyBottom);
    // Natural organic pigmented border specks at the red-to-clear boundary
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      ctx.arc(W * (0.33 + rng() * 0.05), rng() * bodyBottom, (3 + rng() * 4) * S, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W * (0.68 + rng() * 0.05), rng() * bodyBottom, (3 + rng() * 4) * S, 0, Math.PI * 2);
      ctx.fill();
    }
    // Crystal-clear glass mid-abdomen (alpha = 0.30) with faint internal golden saddle hint
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = rec.midColor;
    ctx.fillRect(W * 0.35, 0, W * 0.36, bodyBottom);
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = '#e8d99b';
    ctx.beginPath();
    ctx.ellipse(W * 0.42, bodyBottom * 0.24, W * 0.055, bodyBottom * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (rec.kind === 'golden_back') {
    // Opaque glowing cream-gold dorsal racing stripe along top spine (v ~ 0.86..0.98 -> y ~ 0..0.18*bodyBottom)
    ctx.save();
    ctx.globalAlpha = 0.98;
    ctx.fillStyle = rec.dorsalColor;
    ctx.fillRect(0, 0, W * 0.86, bodyBottom * 0.2);
    ctx.restore();
  } else if (rec.kind === 'amano_dashed') {
    // Amano Shrimp: pale dorsal line + 3 neat lateral rows of reddish-brown dashes/dots + speckled tail fan!
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = '#f5f3e8';
    ctx.fillRect(W * 0.06, 0, W * 0.78, bodyBottom * 0.09);

    ctx.globalAlpha = 0.88;
    ctx.fillStyle = rec.patternColor ?? '#873323';
    for (let row = 0; row < 3; row++) {
      const ry = bodyBottom * (0.34 + row * 0.18);
      for (let col = 0; col < 11; col++) {
        const rx = W * (0.2 + col * 0.052 + (row % 2) * 0.015);
        const wDash = row === 1 ? 8.5 * S : 5.2 * S;
        ctx.beginPath();
        ctx.roundRect(rx, ry, wDash, 3.2 * S, 1.5 * S);
        ctx.fill();
      }
    }
    // Fine dark-amber & bluish tail-fan dots
    for (let i = 0; i < 24; i++) {
      ctx.beginPath();
      ctx.arc(W * (0.74 + rng() * 0.12), bodyBottom * (0.08 + rng() * 0.84), 1.8 * S, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (rec.kind === 'translucent_speckled') {
    ctx.save();
    if (def.id === 'black_shrimp') {
      // Subtle wild tan dorsal stripe
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#bfb493';
      ctx.fillRect(W * 0.08, 0, W * 0.76, bodyBottom * 0.1);
    }
    ctx.fillStyle = rec.patternColor ?? '#1b1f18';
    ctx.globalAlpha = 0.52;
    for (let i = 0; i < 160; i++) {
      const px = rng() * W * 0.86;
      const py = rng() * bodyBottom;
      ctx.beginPath();
      ctx.ellipse(px, py, (2.2 + rng() * 1.8) * S, (1.4 + rng()) * S, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Crisp chitin carapace posterior margin & 6 abdominal somite sutures
  ctx.save();
  for (let s = 0; s <= 6; s++) {
    const sx = W * (0.31 + s * 0.078);
    ctx.fillStyle = 'rgba(10, 12, 18, 0.28)';
    ctx.fillRect(sx, 0, 2.5 * S, bodyBottom);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(sx + 2.5 * S, 0, 1.6 * S, bodyBottom);
  }
  ctx.restore();

  // 2) Dedicated Grazing Legs & Pleopods Strip [x: 0.02..0.54*W, y: legY..H]
  ctx.save();
  if (rec.kind === 'crystal_banded') {
    ctx.globalAlpha = 0.94;
    for (let b = 0; b < 6; b++) {
      ctx.fillStyle = b % 2 === 0 ? (rec.patternColor ?? '#e6191f') : '#ffffff';
      ctx.fillRect(W * (0.02 + b * 0.086), legY, W * 0.086 + 1, legH);
    }
  } else if (def.id === 'fire_red_shrimp') {
    ctx.globalAlpha = 0.94;
    ctx.fillStyle = rec.midColor;
    ctx.fillRect(W * 0.02, legY, W * 0.52, legH);
  } else if (rec.kind === 'rili_clear_mid' || rec.kind === 'amano_dashed' || def.id === 'black_shrimp') {
    ctx.globalAlpha = 0.46;
    ctx.fillStyle = '#e6eef2';
    ctx.fillRect(W * 0.02, legY, W * 0.52, legH);
  } else {
    ctx.globalAlpha = 0.68;
    ctx.fillStyle = rec.bellyColor;
    ctx.fillRect(W * 0.02, legY, W * 0.52, legH);
  }
  ctx.restore();

  // 3) Dedicated Whip Antennae Strip [x: 0.55..0.88*W, y: legY..H] — Pure snow-white / translucent pearl!
  ctx.save();
  ctx.globalAlpha = rec.kind === 'crystal_banded' ? 0.92 : 0.75;
  ctx.fillStyle = rec.secondaryColor ?? '#f5f8fc';
  ctx.fillRect(W * 0.55, legY, W * 0.33, legH);
  ctx.restore();

  // 4) Glossy Jet-Black Stalked Bead Eye [cx = 0.94*W, cy = 0.60*H, r = 0.048*W]
  drawCircularEye(ctx, W * 0.94, H * 0.6, W * 0.046, '#141720');

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false),
    bumpMap: getSharedGroupBumpMap('shrimp'),
  };
}

/* ============================================================================
 * 3. CRAB & CRAYFISH TEXTURE BUILDER (768×384)
 *    Carapace UV [u: 0.02..0.48, v: 0.05..0.95] uses TOP-DOWN PLANAR DORSAL
 *    mapping: x = 0.02*W is anterior orbital front, x = 0.48*W is posterior back,
 *    and y = 0.50*H is the exact dorsal midline!
 * ========================================================================== */
function buildCrabOrCrayfishTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 768;
  const H = 384;
  const S = W / 512;
  const rec = def.textureRecipe;
  const rng = makeSeededRng(def.id);
  const canvas = createCanvas(W, H);
  const roughCanvas = createCanvas(W, H);
  if (!canvas || !roughCanvas) {
    return {
      map: makeFallbackTexture(rec.dorsalColor, true),
      roughnessMap: makeFallbackTexture('#454545', false),
    };
  }

  const ctx = canvas.getContext('2d')!;
  const rctx = roughCanvas.getContext('2d')!;

  // 1) Carapace Region [x: 0 .. 0.50*W]
  if (rec.kind === 'chili_red_claw') {
    // Geosesarma hagen (Red Devil / Chili Crab): dark charcoal-mahogany front blending into fiery orange-red dorsal back!
    const frontToBack = ctx.createLinearGradient(W * 0.03, 0, W * 0.46, 0);
    frontToBack.addColorStop(0, rec.dorsalColor); // #29171c dark charcoal-brown anterior
    frontToBack.addColorStop(0.34, '#3a1c22');
    frontToBack.addColorStop(0.52, rec.midColor); // #eb3d1a fiery orange-red posterior carapace!
    frontToBack.addColorStop(1, '#d93216');
    ctx.fillStyle = frontToBack;
    ctx.fillRect(0, 0, W * 0.5, H);

    // Subtle dark lateral edge shading so square carapace margins look sculpted
    const edgeVignette = ctx.createLinearGradient(0, 0, 0, H);
    edgeVignette.addColorStop(0, 'rgba(26, 12, 16, 0.72)');
    edgeVignette.addColorStop(0.18, 'rgba(26, 12, 16, 0)');
    edgeVignette.addColorStop(0.82, 'rgba(26, 12, 16, 0)');
    edgeVignette.addColorStop(1, 'rgba(26, 12, 16, 0.72)');
    ctx.fillStyle = edgeVignette;
    ctx.fillRect(0, 0, W * 0.5, H);
  } else if (rec.kind === 'vampire_bicolor') {
    // Geosesarma dennerle (Purple Vampire Crab): deep purple-black anterior + crisp bright cream-yellow rear dorsal saddle!
    ctx.fillStyle = rec.dorsalColor; // #241130
    ctx.fillRect(0, 0, W * 0.5, H);

    // Iconic cream-yellow quadrate/butterfly dorsal saddle patch centered at y = 0.50*H, x = 0.21..0.45*W!
    ctx.fillStyle = rec.secondaryColor ?? '#ffea4d';
    ctx.beginPath();
    ctx.moveTo(W * 0.21, H * 0.24);
    ctx.quadraticCurveTo(W * 0.25, H * 0.36, W * 0.24, H * 0.5);
    ctx.quadraticCurveTo(W * 0.25, H * 0.64, W * 0.21, H * 0.76);
    ctx.quadraticCurveTo(W * 0.35, H * 0.82, W * 0.45, H * 0.68);
    ctx.quadraticCurveTo(W * 0.47, H * 0.5, W * 0.45, H * 0.32);
    ctx.quadraticCurveTo(W * 0.35, H * 0.18, W * 0.21, H * 0.24);
    ctx.closePath();
    ctx.fill();
  } else if (rec.kind === 'cpo_marbled_orange') {
    // CPO Dwarf Crayfish: vivid tangerine body with darker burnt-orange longitudinal marbling stripes!
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, rec.dorsalColor);
    bg.addColorStop(0.5, rec.midColor);
    bg.addColorStop(1, rec.bellyColor);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W * 0.5, H);

    ctx.fillStyle = '#c43808';
    ctx.globalAlpha = 0.44;
    for (let i = 0; i < 64; i++) {
      ctx.beginPath();
      ctx.ellipse(rng() * W * 0.48, rng() * H, (8 + rng() * 8) * S, (2.5 + rng() * 2.5) * S, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  } else {
    // Thai Micro Crab: pale translucent tan-grey mottled disc carapace
    ctx.fillStyle = rec.midColor;
    ctx.fillRect(0, 0, W * 0.5, H);
    ctx.fillStyle = rec.patternColor ?? '#594f40';
    ctx.globalAlpha = 0.46;
    for (let i = 0; i < 75; i++) {
      ctx.beginPath();
      ctx.arc(rng() * W * 0.48, rng() * H, (2.0 + rng() * 2.8) * S, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Sculpted dorsal cardiac H-groove centered at y = 0.50*H!
  ctx.strokeStyle = 'rgba(12, 6, 14, 0.42)';
  ctx.lineWidth = 2.8 * S;
  ctx.beginPath();
  ctx.arc(W * 0.21, H * 0.5, W * 0.055, -0.35 * Math.PI, 0.35 * Math.PI);
  ctx.stroke();

  // 2) Walking Legs Region [x: 0.50 .. 0.77*W]
  const legGrad = ctx.createLinearGradient(W * 0.5, 0, W * 0.77, 0);
  if (rec.kind === 'cpo_marbled_orange') {
    legGrad.addColorStop(0, '#ff731c');
    legGrad.addColorStop(1, '#ffb875');
  } else if (rec.kind === 'micro_mottled') {
    legGrad.addColorStop(0, '#cfc5b0');
    legGrad.addColorStop(1, '#eae3d5');
  } else {
    legGrad.addColorStop(0, rec.dorsalColor);
    legGrad.addColorStop(0.7, rec.bellyColor);
    legGrad.addColorStop(1, rec.kind === 'chili_red_claw' ? '#6e2824' : '#572875');
  }
  ctx.fillStyle = legGrad;
  ctx.fillRect(W * 0.5, 0, W * 0.27, H);

  if (rec.kind === 'micro_mottled') {
    // Fine dark bristle-banding dots along Thai Micro Crab spider legs
    ctx.fillStyle = 'rgba(72, 64, 52, 0.55)';
    for (let b = 0; b < 9; b++) {
      ctx.fillRect(W * (0.52 + b * 0.026), 0, 2.5 * S, H);
    }
  }

  // 3) Claws / Chelipeds Region [x: 0.77 .. 0.92*W]
  const clawColor = rec.patternColor ?? '#ff2b17';
  const tipColor = rec.secondaryColor ?? '#ffd4b8';
  const clawGrad = ctx.createLinearGradient(W * 0.77, 0, W * 0.92, 0);
  clawGrad.addColorStop(0, clawColor);
  clawGrad.addColorStop(0.76, clawColor);
  clawGrad.addColorStop(1, tipColor);
  ctx.fillStyle = clawGrad;
  ctx.fillRect(W * 0.77, 0, W * 0.15, H);

  // 4) Stalked Compound Eyes Region [x: 0.92 .. 1.00*W]
  // Glowing neon-yellow eyes on Geosesarma Vampire & Chili Crabs; glossy black bead on CPO & Micro Crab!
  const eyeCol = rec.eyeColor ?? '#0a0b0f';
  ctx.fillStyle = eyeCol;
  ctx.fillRect(W * 0.92, 0, W * 0.08, H);
  // Subtle dark central pseudopupil + crisp wet catchlight
  ctx.fillStyle = 'rgba(18, 14, 10, 0.65)';
  ctx.beginPath();
  ctx.arc(W * 0.956, H * 0.5, 5.5 * S, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(W * 0.948, H * 0.46, 3.2 * S, 0, Math.PI * 2);
  ctx.fill();

  rctx.fillStyle = rec.kind === 'cpo_marbled_orange' ? '#2c2c2c' : '#4e4e4e';
  rctx.fillRect(0, 0, W * 0.77, H);
  rctx.fillStyle = '#181818';
  rctx.fillRect(W * 0.77, 0, W * 0.23, H);

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false),
    bumpMap: getSharedGroupBumpMap('crab'),
  };
}

/* ============================================================================
 * 4. MALACOLOGICAL SNAIL TEXTURE BUILDER (768×768)
 *      Shell:  u [0.0..2.5] (RepeatWrapping), v [0.26..0.99] -> y [0..0.74*H]
 *      Foot:   u [0.04..0.78], v [0.03..0.23] -> y [0.75*H..1.0*H]
 *      Throat: u [0.82..0.96], v [0.04..0.20] -> dark recessed operculum/aperture!
 * ========================================================================== */
function buildSnailTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 768;
  const H = 768;
  const S = W / 512;
  const rec = def.textureRecipe;
  const rng = makeSeededRng(def.id);
  const canvas = createCanvas(W, H);
  const roughCanvas = createCanvas(W, H);
  if (!canvas || !roughCanvas) {
    return {
      map: makeFallbackTexture(rec.dorsalColor, true),
      roughnessMap: makeFallbackTexture('#323232', false),
    };
  }

  const ctx = canvas.getContext('2d')!;
  const rctx = roughCanvas.getContext('2d')!;
  const shellH = Math.round(H * 0.75);

  rctx.fillStyle = rec.kind === 'dark_ribbed_orange_foot' ? '#464646' : '#242424';
  rctx.fillRect(0, 0, W, shellH);
  rctx.fillStyle = '#686868';
  rctx.fillRect(0, shellH, W, H - shellH);

  const bg = ctx.createLinearGradient(0, 0, W, shellH);
  bg.addColorStop(0, rec.dorsalColor);
  bg.addColorStop(0.55, rec.midColor);
  bg.addColorStop(1, rec.dorsalColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, shellH);

  if (rec.kind === 'zebra_chevron') {
    ctx.fillStyle = rec.patternColor ?? '#141210';
    const numStripes = 16;
    const step = W / numStripes;
    for (let i = -2; i <= numStripes + 2; i++) {
      const baseX = i * step;
      ctx.beginPath();
      const segs = 10;
      const bandW = step * 0.46;
      for (let s = 0; s <= segs; s++) {
        const ty = (s / segs) * shellH;
        const zig = (s % 2 === 0 ? 1 : -1) * step * 0.22 + (s / segs) * step * 0.42;
        if (s === 0) ctx.moveTo(baseX + zig, ty);
        else ctx.lineTo(baseX + zig, ty);
      }
      for (let s = segs; s >= 0; s--) {
        const ty = (s / segs) * shellH;
        const zig = (s % 2 === 0 ? 1 : -1) * step * 0.22 + (s / segs) * step * 0.42;
        ctx.lineTo(baseX + zig + bandW, ty);
      }
      ctx.closePath();
      ctx.fill();
    }
  } else if (rec.kind === 'onion_spotted') {
    for (let row = 0; row < 9; row++) {
      for (let col = 0; col < 15; col++) {
        const px = ((col + (row % 2) * 0.5) / 15) * W;
        const py = ((row + 0.5) / 9) * shellH;
        ctx.fillStyle = rec.patternColor ?? '#120e0c';
        ctx.beginPath();
        ctx.ellipse(px, py, 7.5 * S, 6.2 * S, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rec.secondaryColor ?? '#eba938';
        ctx.beginPath();
        ctx.arc(px + 2.2 * S, py, 3.2 * S, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (rec.kind === 'bumblebee_horned') {
    ctx.fillStyle = rec.patternColor ?? '#141311';
    for (let row = 0; row < 6; row++) {
      if (row % 2 === 1) {
        ctx.fillRect(0, (row / 6) * shellH, W, shellH / 6);
      }
    }
  } else if (rec.kind === 'abalone_checkered') {
    // Organic reticulated tortoiseshell / teardrop scale-net marbling (not a rigid chessboard!)
    ctx.fillStyle = rec.midColor;
    ctx.fillRect(0, 0, W, shellH);
    const cols = 14;
    const rows = 11;
    const cw = W / cols;
    const ch = shellH / rows;
    ctx.fillStyle = rec.patternColor ?? '#331e12';
    for (let r = 0; r <= rows; r++) {
      for (let c = -1; c <= cols; c++) {
        const cx = (c + (r % 2) * 0.5) * cw + (rng() - 0.5) * cw * 0.16;
        const cy = r * ch + (rng() - 0.5) * ch * 0.14;
        ctx.beginPath();
        ctx.moveTo(cx, cy - ch * 0.52);
        ctx.quadraticCurveTo(cx + cw * 0.55, cy, cx, cy + ch * 0.52);
        ctx.quadraticCurveTo(cx - cw * 0.55, cy, cx, cy - ch * 0.52);
        ctx.fill();
        // Warm cream-amber teardrop window inside net cell
        ctx.fillStyle = rec.midColor;
        ctx.beginPath();
        ctx.ellipse(cx, cy + ch * 0.08, cw * 0.24, ch * 0.22, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rec.patternColor ?? '#331e12';
      }
    }
  } else if (rec.kind === 'dark_ribbed_orange_foot') {
    // Tylomelania Rabbit Snail: heavy dark axial & spiral cords + subtle pale weathered mineral apex!
    const apexWear = ctx.createLinearGradient(0, 0, W * 0.18, 0);
    apexWear.addColorStop(0, '#8c7d6b');
    apexWear.addColorStop(0.55, 'rgba(120,105,90,0.4)');
    apexWear.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = apexWear;
    ctx.fillRect(0, 0, W * 0.2, shellH);

    ctx.fillStyle = rec.patternColor ?? '#1c1411';
    for (let x = 0; x < W; x += Math.round(13 * S)) {
      ctx.fillRect(x, 0, 5.5 * S, shellH);
    }
    ctx.fillStyle = 'rgba(18, 12, 10, 0.45)';
    for (let y = 0; y < shellH; y += Math.round(18 * S)) {
      ctx.fillRect(0, y, W, 4 * S);
    }
  } else if (rec.kind === 'ruby_spiral') {
    // Ruby Red Ramshorn: deeper garnet inner whorl & suture shading
    const sGrad = ctx.createLinearGradient(0, 0, 0, shellH);
    sGrad.addColorStop(0, '#6e081c');
    sGrad.addColorStop(0.35, rec.midColor);
    sGrad.addColorStop(0.75, '#ff4d6d');
    sGrad.addColorStop(1, '#7a0c22');
    ctx.fillStyle = sGrad;
    ctx.fillRect(0, 0, W, shellH);
  }

  // Fine enamel growth striae across all shells
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
  ctx.lineWidth = 1.1 * S;
  for (let x = 0; x < W; x += Math.round(6 * S)) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, shellH);
    ctx.stroke();
  }

  // Soft Foot, Wrinkled Proboscis & Tentacles [x: 0..0.80*W, y: shellH..H]
  ctx.fillStyle = rec.bellyColor;
  ctx.fillRect(0, shellH, W * 0.8, H - shellH);
  if (rec.kind === 'dark_ribbed_orange_foot') {
    // Wrinkled transverse rings & golden speckles on Orange Rabbit Snail trunk snout!
    ctx.fillStyle = 'rgba(165, 48, 4, 0.35)';
    for (let x = 0; x < W * 0.8; x += Math.round(10 * S)) {
      ctx.fillRect(x, shellH, 3.2 * S, H - shellH);
    }
  }
  if (rec.secondaryColor) {
    ctx.fillStyle = rec.secondaryColor;
    ctx.globalAlpha = 0.48;
    for (let i = 0; i < 75; i++) {
      const px = rng() * W * 0.78;
      const py = shellH + rng() * (H - shellH);
      ctx.beginPath();
      ctx.arc(px, py, 2.4 * S, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Dark recessed Aperture / Operculum Throat Cap [x: 0.80..1.00*W, y: shellH..H]
  const opGrad = ctx.createRadialGradient(W * 0.9, shellH + (H - shellH) * 0.5, 4 * S, W * 0.9, shellH + (H - shellH) * 0.5, W * 0.1);
  opGrad.addColorStop(0, '#120e0c');
  opGrad.addColorStop(0.7, '#261d18');
  opGrad.addColorStop(1, '#3b2e26');
  ctx.fillStyle = opGrad;
  ctx.fillRect(W * 0.8, shellH, W * 0.2, H - shellH);

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true, true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false, true),
    bumpMap: getSharedGroupBumpMap('snail'),
  };
}

/* ============================================================================
 * 5. AQUATIC DWARF FROG TEXTURE BUILDER (512×512 Square Aspect)
 *      Body: u [0.02..0.98], v [0.20..0.98] -> y [0.02*H .. 0.80*H]
 *            (y=0.02*H dorsal olive back -> y=0.80*H pale speckled cream belly!)
 *      Eye:  u [0.84..0.96], v [0.03..0.15] -> 1:1 circle at (0.90*W, 0.91*H)
 * ========================================================================== */
function buildFrogTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 512;
  const H = 512;
  const S = W / 256;
  const rec = def.textureRecipe;
  const rng = makeSeededRng(def.id);
  const canvas = createCanvas(W, H);
  const roughCanvas = createCanvas(W, H);
  if (!canvas || !roughCanvas) {
    return {
      map: makeFallbackTexture(rec.midColor, true),
      roughnessMap: makeFallbackTexture('#606060', false),
    };
  }

  const ctx = canvas.getContext('2d')!;
  const rctx = roughCanvas.getContext('2d')!;
  rctx.fillStyle = '#545454';
  rctx.fillRect(0, 0, W, H);
  rctx.fillStyle = '#0c0c0c';
  rctx.beginPath();
  rctx.arc(W * 0.9, H * 0.91, W * 0.06, 0, Math.PI * 2);
  rctx.fill();

  const bodyBottom = Math.round(H * 0.82);
  const bg = ctx.createLinearGradient(0, 0, 0, bodyBottom);
  bg.addColorStop(0, rec.dorsalColor);
  bg.addColorStop(0.55, rec.midColor);
  bg.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Organic olive-charcoal camouflage mottling on dorsal back & flanks, fading to fine dots near pale belly
  ctx.fillStyle = rec.patternColor ?? '#333424';
  for (let i = 0; i < 95; i++) {
    const px = rng() * W;
    const yFrac = Math.pow(rng(), 1.35); // denser on back, sparser toward belly
    const py = yFrac * bodyBottom * 0.85;
    const scale = 1 - yFrac * 0.55;
    ctx.globalAlpha = 0.72 * scale + 0.18;
    ctx.beginPath();
    ctx.ellipse(px, py, (4.8 * scale + 1.4) * S, (3.4 * scale + 1.1) * S, rng() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Square-aspect unstretched 1:1 lidless amphibian eye at (0.90*W, 0.91*H)
  drawCircularEye(ctx, W * 0.9, H * 0.91, W * 0.056, rec.eyeColor ?? '#b8a56a');

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false),
  };
}

export function getSpeciesTextures(speciesId: string): SpeciesTextureBundle {
  const def = getFaunaSpeciesDef(speciesId);
  const cacheKey = def ? def.id : speciesId;
  const cached = textureCache.get(cacheKey);
  if (cached) return cached;

  if (!def) {
    const fallback = {
      map: makeFallbackTexture('#cccccc', true),
      roughnessMap: makeFallbackTexture('#555555', false),
    };
    textureCache.set(cacheKey, fallback);
    return fallback;
  }

  let bundle: SpeciesTextureBundle;
  if (def.category === 'fish') {
    bundle = buildFishTextureBundle(def);
  } else if (def.category === 'shrimp') {
    bundle = buildShrimpTextureBundle(def);
  } else if (def.archetype === 'freshwater_crab' || def.archetype === 'dwarf_crayfish') {
    bundle = buildCrabOrCrayfishTextureBundle(def);
  } else if (def.archetype === 'aquatic_frog') {
    bundle = buildFrogTextureBundle(def);
  } else {
    bundle = buildSnailTextureBundle(def);
  }

  textureCache.set(cacheKey, bundle);
  return bundle;
}

export function disposeSpeciesTextures(): void {
  for (const bundle of textureCache.values()) {
    bundle.map.dispose();
    bundle.roughnessMap.dispose();
    bundle.emissiveMap?.dispose();
    bundle.alphaMap?.dispose();
  }
  textureCache.clear();
  for (const bump of sharedBumpCache.values()) {
    bump.dispose();
  }
  sharedBumpCache.clear();
}
