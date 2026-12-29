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

/**
 * Draws crisp double-rimmed imbricated cycloid scales, lateral-line sensory pores,
 * and sculpted preopercle/operculum gill plates.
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
        ctx.lineWidth = 0.9 * S;
        ctx.beginPath();
        ctx.arc(cx - 1.1 * S, cy, cellH * 0.56, -Math.PI * 0.34, Math.PI * 0.34);
        ctx.strokeStyle = highlightStyle;
        ctx.stroke();
      }
    }
  }

  // Subtle lateral-line sensory pore row along mid-flank
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1.0 * S;
  ctx.setLineDash([3.5 * S, 4.5 * S]);
  ctx.beginPath();
  ctx.moveTo(w * 0.22, bodyBottomY * 0.47);
  ctx.quadraticCurveTo(w * 0.55, bodyBottomY * 0.51, w * 0.96, bodyBottomY * 0.48);
  ctx.stroke();
  ctx.setLineDash([]);

  // Sculpted dual-arc preopercle & operculum gill plate shadow + specular rim
  ctx.beginPath();
  ctx.strokeStyle = 'rgba(12, 14, 22, 0.42)';
  ctx.lineWidth = 2.4 * S;
  ctx.arc(w * 0.14, bodyBottomY * 0.52, w * 0.076, -Math.PI * 0.37, Math.PI * 0.39);
  ctx.stroke();

  ctx.beginPath();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
  ctx.lineWidth = 1.25 * S;
  ctx.arc(w * 0.137, bodyBottomY * 0.52, w * 0.074, -Math.PI * 0.35, Math.PI * 0.36);
  ctx.stroke();

  ctx.beginPath();
  ctx.strokeStyle = 'rgba(16, 18, 28, 0.26)';
  ctx.lineWidth = 1.5 * S;
  ctx.arc(w * 0.115, bodyBottomY * 0.52, w * 0.056, -Math.PI * 0.3, Math.PI * 0.34);
  ctx.stroke();

  ctx.restore();
}

/**
 * Draws a high-clarity glossy eye cornea with metallic radial iris fibers,
 * dark limbal ring, deep pupil, and dual studio specular catchlights.
 */
function drawFishEyeUV(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  irisColor: string
): void {
  const cx = w * 0.9;
  const cy = h * 0.82;
  const r = Math.min(w * 0.075, h * 0.13);

  ctx.save();

  // Outer dark scleral limbal ring
  ctx.fillStyle = '#0a0c12';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.03, 0, Math.PI * 2);
  ctx.fill();

  const irisGrad = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
  irisGrad.addColorStop(0, '#ffffff');
  irisGrad.addColorStop(0.32, irisColor);
  irisGrad.addColorStop(0.8, irisColor);
  irisGrad.addColorStop(1, '#0d1017');

  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Radial metallic iris striations
  ctx.strokeStyle = 'rgba(10, 12, 18, 0.25)';
  ctx.lineWidth = Math.max(1, r * 0.035);
  for (let i = 0; i < 18; i++) {
    const ang = (i / 18) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * r * 0.52, cy + Math.sin(ang) * r * 0.52);
    ctx.lineTo(cx + Math.cos(ang) * r * 0.96, cy + Math.sin(ang) * r * 0.96);
    ctx.stroke();
  }

  // Deep velvet pupil + golden pupillary rim highlight
  ctx.strokeStyle = 'rgba(255, 250, 225, 0.65)';
  ctx.lineWidth = Math.max(1, r * 0.045);
  ctx.fillStyle = '#040508';
  ctx.beginPath();
  ctx.arc(cx + r * 0.04, cy, r * 0.53, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Primary crisp overhead WRGB studio specular catchlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
  ctx.beginPath();
  ctx.ellipse(cx - r * 0.23, cy - r * 0.25, r * 0.21, r * 0.15, -0.45, 0, Math.PI * 2);
  ctx.fill();

  // Secondary lower water-refraction catchlight
  ctx.fillStyle = 'rgba(210, 245, 255, 0.55)';
  ctx.beginPath();
  ctx.arc(cx + r * 0.26, cy + r * 0.26, r * 0.09, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * Draws crisp dichotomously branching cartilaginous fin-ray veins and inter-ray membrane shading.
 */
function drawFinRays(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  width: number,
  height: number,
  rayColor: string,
  horizontal: boolean,
  count = 16
): void {
  const S = Math.max(1, width / 200);
  ctx.save();

  for (let i = 0; i <= count; i++) {
    const t = i / count;
    if (horizontal) {
      const yRoot = y0 + height * 0.5 + (t - 0.5) * height * 0.36;
      const yTip = y0 + t * height;
      const xFork = x0 + width * 0.62;
      const yFork = yRoot + (yTip - yRoot) * 0.62;
      const spread = (height / count) * 0.28;

      // Subtle dark ray shadow beside vein
      ctx.strokeStyle = 'rgba(12, 16, 24, 0.22)';
      ctx.lineWidth = 1.6 * S;
      ctx.beginPath();
      ctx.moveTo(x0, yRoot + 1 * S);
      ctx.lineTo(x0 + width, yTip + 1 * S);
      ctx.stroke();

      // Primary ray + Y-bifurcation near distal margin
      ctx.strokeStyle = rayColor;
      ctx.lineWidth = 1.35 * S;
      ctx.beginPath();
      ctx.moveTo(x0, yRoot);
      ctx.lineTo(xFork, yFork);
      ctx.stroke();

      ctx.lineWidth = 0.9 * S;
      ctx.beginPath();
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(x0 + width, yTip - spread);
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(x0 + width, yTip + spread);
      ctx.stroke();
    } else {
      const xRoot = x0 + t * width;
      const xTip = xRoot + (t - 0.5) * width * 0.2;
      const xFork = xRoot + (xTip - xRoot) * 0.62;
      const yFork = y0 + height * 0.38;
      const spread = (width / count) * 0.26;

      ctx.strokeStyle = 'rgba(12, 16, 24, 0.2)';
      ctx.lineWidth = 1.5 * S;
      ctx.beginPath();
      ctx.moveTo(xRoot + 1 * S, y0 + height);
      ctx.lineTo(xTip + 1 * S, y0);
      ctx.stroke();

      ctx.strokeStyle = rayColor;
      ctx.lineWidth = 1.3 * S;
      ctx.beginPath();
      ctx.moveTo(xRoot, y0 + height);
      ctx.lineTo(xFork, yFork);
      ctx.stroke();

      ctx.lineWidth = 0.88 * S;
      ctx.beginPath();
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(xTip - spread, y0);
      ctx.moveTo(xFork, yFork);
      ctx.lineTo(xTip + spread, y0);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function paintDefaultFins(
  ctx: CanvasRenderingContext2D,
  W: number,
  finY: number,
  finH: number,
  baseColor: string,
  edgeColor: string
): void {
  const cGrad = ctx.createLinearGradient(0, finY, W * 0.4, finY);
  cGrad.addColorStop(0, baseColor);
  cGrad.addColorStop(0.68, baseColor);
  cGrad.addColorStop(1, edgeColor);
  ctx.fillStyle = cGrad;
  ctx.fillRect(0, finY, W * 0.4, finH);
  drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(255,255,255,0.38)', true, 16);

  const dGrad = ctx.createLinearGradient(0, finY + finH, 0, finY);
  dGrad.addColorStop(0, baseColor);
  dGrad.addColorStop(0.66, baseColor);
  dGrad.addColorStop(1, edgeColor);
  ctx.fillStyle = dGrad;
  ctx.fillRect(W * 0.42, finY, W * 0.38, finH);
  drawFinRays(ctx, W * 0.42, finY, W * 0.38, finH, 'rgba(255,255,255,0.36)', false, 16);
}

/**
 * Shared cached micro-relief bump maps (only 1 shared texture per anatomical group in VRAM!).
 */
function getSharedGroupBumpMap(group: 'fish' | 'shrimp' | 'crab' | 'snail'): THREE.Texture | undefined {
  const cached = sharedBumpCache.get(group);
  if (cached) return cached;

  const W = group === 'snail' ? 512 : 512;
  const H = group === 'snail' ? 512 : 256;
  const canvas = createCanvas(W, H);
  if (!canvas) return undefined;

  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, W, H);

  if (group === 'fish') {
    const bodyH = Math.round(H * 0.65);
    const finY = Math.round(H * 0.67);
    const finH = H - finY - 4;
    drawScaleOverlay(ctx, W, bodyH, 32, 11, '#5a5a5a', '#b8b8b8');
    drawFinRays(ctx, 0, finY, W * 0.4, finH, '#c4c4c4', true, 16);
    drawFinRays(ctx, W * 0.42, finY, W * 0.38, finH, '#c4c4c4', false, 16);
  } else if (group === 'shrimp') {
    for (let s = 1; s <= 6; s++) {
      const sx = W * (0.34 + s * 0.082);
      ctx.fillStyle = '#484848';
      ctx.fillRect(sx, 0, 3, H);
      ctx.fillStyle = '#b4b4b4';
      ctx.fillRect(sx + 3, 0, 2, H);
    }
  } else if (group === 'crab') {
    ctx.strokeStyle = '#525252';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(W * 0.25, H * 0.45, W * 0.09, 0.15 * Math.PI, 0.85 * Math.PI);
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

function buildFishTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 1024;
  const H = 512;
  const S = W / 512;
  const rec = def.textureRecipe;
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
  const bodyH = Math.round(H * 0.65);
  const finY = Math.round(H * 0.67);
  const finH = H - finY - Math.round(4 * S);

  // Glossy wet-scale roughness map
  rctx.fillStyle = '#303030';
  rctx.fillRect(0, 0, W, bodyH);
  rctx.fillStyle = '#6c6c6c';
  rctx.fillRect(0, bodyH, W, H - bodyH);
  if (rec.hasScales !== false) {
    drawScaleOverlay(rctx, W, bodyH, 32, 11, 'rgba(96,96,96,0.48)', 'rgba(22,22,22,0.55)');
  }
  rctx.fillStyle = '#0c0c0c';
  rctx.beginPath();
  rctx.arc(W * 0.9, H * 0.82, H * 0.13, 0, Math.PI * 2);
  rctx.fill();

  // Base 3-stop dorsal -> mid -> belly body fill
  const bg = ctx.createLinearGradient(0, 0, 0, bodyH);
  bg.addColorStop(0, rec.dorsalColor);
  bg.addColorStop(0.45, rec.midColor);
  bg.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, bodyH);

  const finColor = rec.finColor ?? rec.midColor;
  const finEdge = rec.finEdgeColor ?? finColor;
  paintDefaultFins(ctx, W, finY, finH, finColor, finEdge);

  let emissiveMap: THREE.Texture | undefined;
  const emCanvas = rec.emissiveNeon ? createCanvas(512, 256) : null;
  const ectx = emCanvas ? emCanvas.getContext('2d')! : null;
  const emW = 512;
  const emBodyH = Math.round(256 * 0.65);
  if (ectx) {
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, 512, 256);
  }

  switch (rec.kind) {
    case 'horizontal_stripes': {
      const count = rec.stripeCount ?? 5;
      const stripeCol = rec.patternColor ?? '#162c6e';
      const sheenCol = rec.secondaryColor ?? 'rgba(255,236,155,0.65)';
      for (let i = 0; i < count; i++) {
        const sy = bodyH * (0.2 + (i / Math.max(1, count - 1)) * 0.62);
        const th = bodyH * (0.42 / count);
        const startX = W * (0.16 + i * 0.012);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(startX, sy - th * 0.5, W - startX, th);
        ctx.fillStyle = sheenCol;
        ctx.fillRect(startX, sy - th * 0.5 - 2 * S, W - startX, 2 * S);
      }
      for (let i = 0; i < Math.min(4, count); i++) {
        const fy = finY + finH * (0.14 + i * 0.22);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(0, fy, W * 0.39, finH * 0.11);
      }
      drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(255,255,255,0.42)', true, 16);
      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.globalAlpha = 0.28;
        ectx.fillRect(emW * 0.08, emBodyH * 0.2, emW * 0.86, emBodyH * 0.55);
        ectx.globalAlpha = 1;
      }
      break;
    }

    case 'vertical_bars': {
      const nose = ctx.createRadialGradient(W * 0.04, bodyH * 0.46, 2 * S, W * 0.06, bodyH * 0.48, W * 0.13);
      nose.addColorStop(0, finEdge);
      nose.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = nose;
      ctx.fillRect(0, 0, W * 0.22, bodyH);

      const bars = [
        { cx: 0.13, w: 0.065, skew: 0.01 },
        { cx: 0.37, w: 0.095, skew: -0.02 },
        { cx: 0.63, w: 0.105, skew: -0.015 },
        { cx: 0.87, w: 0.075, skew: 0.0 },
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
      const cGrad = ctx.createLinearGradient(0, finY, W * 0.4, finY);
      cGrad.addColorStop(0, rec.midColor);
      cGrad.addColorStop(0.45, finEdge);
      cGrad.addColorStop(1, finEdge);
      ctx.fillStyle = cGrad;
      ctx.fillRect(0, finY, W * 0.4, finH);
      drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(40,15,10,0.34)', true, 16);
      break;
    }

    case 'neon_bicolor': {
      ctx.fillStyle = rec.dorsalColor;
      ctx.fillRect(0, 0, W, bodyH * 0.23);

      ctx.fillStyle = rec.bellyColor;
      ctx.fillRect(0, bodyH * 0.47, W, bodyH * 0.53);
      if (def.id === 'neon_tetra' && rec.patternColor) {
        const postGrad = ctx.createLinearGradient(W * 0.42, 0, W * 0.54, 0);
        postGrad.addColorStop(0, 'rgba(232,24,37,0)');
        postGrad.addColorStop(1, rec.patternColor);
        ctx.fillStyle = postGrad;
        ctx.fillRect(W * 0.42, bodyH * 0.45, W * 0.58, bodyH * 0.55);
      } else if (rec.secondaryColor) {
        const chest = ctx.createRadialGradient(W * 0.16, bodyH * 0.84, 3 * S, W * 0.16, bodyH * 0.84, W * 0.17);
        chest.addColorStop(0, rec.secondaryColor);
        chest.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = chest;
        ctx.fillRect(0, bodyH * 0.48, W * 0.36, bodyH * 0.52);
      }

      // Crisp dark contrasting dorsal pin-line above vivid neon lateral stripe
      ctx.fillStyle = 'rgba(10, 16, 28, 0.45)';
      ctx.fillRect(W * 0.03, bodyH * 0.22, W * 0.88, bodyH * 0.022);

      const neon = ctx.createLinearGradient(W * 0.03, 0, W * 0.92, 0);
      neon.addColorStop(0, rec.midColor);
      neon.addColorStop(0.78, rec.midColor);
      neon.addColorStop(1, 'rgba(0,180,255,0)');
      ctx.fillStyle = neon;
      ctx.fillRect(W * 0.03, bodyH * 0.24, W * 0.89, bodyH * 0.23);

      // Luminous white-cyan iridescent core
      ctx.fillStyle = 'rgba(242, 255, 255, 0.72)';
      ctx.fillRect(W * 0.05, bodyH * 0.315, W * 0.79, bodyH * 0.068);

      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.fillRect(emW * 0.04, emBodyH * 0.24, emW * 0.84, emBodyH * 0.22);
      }
      break;
    }

    case 'rummy_scissor': {
      const head = ctx.createLinearGradient(0, 0, W * 0.28, 0);
      head.addColorStop(0, rec.patternColor ?? '#eb121e');
      head.addColorStop(0.62, rec.patternColor ?? '#eb121e');
      head.addColorStop(1, 'rgba(235,18,30,0)');
      ctx.fillStyle = head;
      ctx.fillRect(0, 0, W * 0.29, bodyH);

      ctx.fillStyle = rec.secondaryColor ?? '#0e1114';
      ctx.fillRect(W * 0.7, bodyH * 0.44, W * 0.3, bodyH * 0.12);

      ctx.fillStyle = '#f9fcff';
      ctx.fillRect(0, finY, W * 0.4, finH);
      ctx.fillStyle = '#0d0f13';
      ctx.fillRect(0, finY + finH * 0.42, W * 0.38, finH * 0.16);
      ctx.fillRect(W * 0.11, finY + finH * 0.12, W * 0.2, finH * 0.17);
      ctx.fillRect(W * 0.11, finY + finH * 0.71, W * 0.2, finH * 0.17);
      drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(110,125,140,0.38)', true, 15);
      break;
    }

    case 'wedge_rasbora': {
      ctx.fillStyle = rec.patternColor ?? '#141929';
      ctx.beginPath();
      ctx.moveTo(W * 0.46, bodyH * 0.26);
      ctx.lineTo(W * 0.96, bodyH * 0.45);
      ctx.lineTo(W * 0.96, bodyH * 0.56);
      ctx.lineTo(W * 0.52, bodyH * 0.82);
      ctx.closePath();
      ctx.fill();
      // Subtle copper-gold glow border along anterior edge of black wedge
      ctx.strokeStyle = 'rgba(255, 210, 130, 0.6)';
      ctx.lineWidth = 2.2 * S;
      ctx.beginPath();
      ctx.moveTo(W * 0.455, bodyH * 0.26);
      ctx.lineTo(W * 0.515, bodyH * 0.82);
      ctx.stroke();
      break;
    }

    case 'galaxy_spots': {
      ctx.fillStyle = rec.patternColor ?? '#fff3c4';
      for (let ix = 0; ix < 14; ix++) {
        for (let iy = 0; iy < 5; iy++) {
          const px = W * (0.22 + ix * 0.054 + (iy % 2) * 0.022);
          const py = bodyH * (0.18 + iy * 0.14);
          ctx.beginPath();
          ctx.arc(px, py, 2.8 * S, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (def.id === 'celestial_pearl_danio') {
        ctx.fillStyle = '#12151f';
        ctx.fillRect(0, finY, W * 0.4, finH);
        ctx.fillStyle = '#ff331c';
        ctx.fillRect(W * 0.08, finY + finH * 0.08, W * 0.18, finH * 0.25);
        ctx.fillRect(W * 0.08, finY + finH * 0.67, W * 0.18, finH * 0.25);
        drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(255,220,190,0.35)', true, 14);
        ctx.fillStyle = '#12151f';
        ctx.fillRect(W * 0.42, finY, W * 0.38, finH);
        ctx.fillStyle = '#ff331c';
        ctx.fillRect(W * 0.42, finY + finH * 0.24, W * 0.38, finH * 0.32);
        drawFinRays(ctx, W * 0.42, finY, W * 0.38, finH, 'rgba(255,220,190,0.35)', false, 14);
      }
      break;
    }

    case 'leopard_spots': {
      ctx.fillStyle = rec.patternColor ?? '#181a20';
      for (let i = 0; i < 95; i++) {
        const px = W * (0.16 + ((i * 67) % 82) * 0.01);
        const py = bodyH * (0.08 + ((i * 43) % 78) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, (3.1 + (i % 2)) * S, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 28; i++) {
        const px = W * (0.03 + ((i * 37) % 35) * 0.01);
        const py = finY + finH * (0.1 + ((i * 53) % 80) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, 2.6 * S, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'tuxedo_half': {
      const tux = ctx.createLinearGradient(W * 0.4, 0, W * 0.5, 0);
      tux.addColorStop(0, 'rgba(21,32,66,0)');
      tux.addColorStop(1, rec.patternColor ?? '#152042');
      ctx.fillStyle = tux;
      ctx.fillRect(W * 0.4, 0, W * 0.6, bodyH * 0.88);
      break;
    }

    case 'mosaic_fantail': {
      ctx.fillStyle = rec.patternColor ?? '#132038';
      for (let ix = 0; ix < 8; ix++) {
        for (let iy = 0; iy < 6; iy++) {
          const px = W * (0.03 + ix * 0.046 + (iy % 2) * 0.018);
          const py = finY + finH * (0.08 + iy * 0.16);
          ctx.beginPath();
          ctx.arc(px, py, 2.6 * S, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      for (let i = 0; i < 26; i++) {
        const px = W * (0.44 + ((i * 31) % 34) * 0.01);
        const py = finY + finH * (0.1 + ((i * 47) % 80) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, 2.5 * S, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'mickey_platy': {
      ctx.fillStyle = rec.patternColor ?? '#111317';
      ctx.beginPath();
      ctx.arc(W * 0.87, bodyH * 0.48, bodyH * 0.16, 0, Math.PI * 2);
      ctx.arc(W * 0.8, bodyH * 0.31, bodyH * 0.095, 0, Math.PI * 2);
      ctx.arc(W * 0.8, bodyH * 0.65, bodyH * 0.095, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'hockey_penguin': {
      ctx.fillStyle = rec.patternColor ?? '#11141a';
      ctx.fillRect(W * 0.22, bodyH * 0.38, W * 0.78, bodyH * 0.16);
      ctx.fillRect(0, finY + finH * 0.56, W * 0.39, finH * 0.38);
      break;
    }

    case 'lateral_band': {
      ctx.fillStyle = rec.patternColor ?? '#1b1e24';
      ctx.fillRect(W * 0.04, bodyH * 0.4, W * 0.96, bodyH * 0.18);
      if (def.id === 'siamese_algae_eater') {
        ctx.fillRect(0, finY + finH * 0.43, W * 0.38, finH * 0.14);
      }
      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.globalAlpha = 0.3;
        ectx.fillRect(emW * 0.1, emBodyH * 0.18, emW * 0.82, emBodyH * 0.3);
        ectx.globalAlpha = 1;
      }
      break;
    }

    case 'panda_patches': {
      ctx.fillStyle = rec.patternColor ?? '#14151a';
      ctx.fillRect(W * 0.08, 0, W * 0.085, bodyH * 0.78);
      ctx.fillRect(W * 0.83, bodyH * 0.12, W * 0.12, bodyH * 0.76);
      break;
    }

    case 'laser_dorsal': {
      ctx.fillStyle = rec.dorsalColor;
      ctx.fillRect(W * 0.18, 0, W * 0.76, bodyH * 0.22);
      if (ectx) {
        ectx.fillStyle = rec.dorsalColor;
        ectx.fillRect(emW * 0.18, 0, emW * 0.75, emBodyH * 0.2);
      }
      break;
    }

    case 'koi_tricolor': {
      ctx.fillStyle = rec.dorsalColor;
      ctx.beginPath();
      ctx.ellipse(W * 0.2, bodyH * 0.15, W * 0.22, bodyH * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = rec.patternColor ?? '#14161c';
      const patches = [
        [0.44, 0.36, 0.11, 0.22],
        [0.68, 0.55, 0.13, 0.25],
        [0.82, 0.25, 0.09, 0.18],
      ];
      for (const [px, py, rx, ry] of patches) {
        ctx.beginPath();
        ctx.ellipse(W * px, bodyH * py, W * rx, bodyH * ry, 0.35, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillRect(W * 0.45, finY + finH * 0.3, W * 0.18, finH * 0.55);
      break;
    }

    case 'discus_vermiculated': {
      ctx.fillStyle = rec.patternColor ?? '#c73122';
      ctx.fillRect(0, 0, W, bodyH);
      ctx.strokeStyle = rec.midColor;
      ctx.lineWidth = 7 * S;
      for (let row = 0; row < 8; row++) {
        const baseY = bodyH * (0.09 + row * 0.12);
        ctx.beginPath();
        for (let x = 0; x <= W; x += 14 * S) {
          const wy = baseY + Math.sin((x / S) * 0.045 + row * 1.1) * 4.5 * S;
          if (x === 0) ctx.moveTo(x, wy);
          else ctx.lineTo(x, wy);
        }
        ctx.stroke();
      }
      break;
    }

    case 'diagonal_bars': {
      ctx.fillStyle = rec.patternColor ?? '#eb381c';
      for (let i = 0; i < 11; i++) {
        const x0 = W * (0.22 + i * 0.068);
        ctx.beginPath();
        ctx.moveTo(x0, 0);
        ctx.lineTo(x0 + W * 0.032, 0);
        ctx.lineTo(x0 - W * 0.025, bodyH);
        ctx.lineTo(x0 - W * 0.057, bodyH);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }

    case 'ram_jewel': {
      ctx.fillStyle = rec.patternColor ?? '#12151c';
      ctx.fillRect(W * 0.11, 0, W * 0.045, bodyH * 0.85);
      ctx.beginPath();
      ctx.arc(W * 0.52, bodyH * 0.44, bodyH * 0.16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(W * 0.42, finY, W * 0.09, finH);

      ctx.fillStyle = '#45e6ff';
      for (let i = 0; i < 55; i++) {
        const rPct = 0.24 + ((i * 71) % 72) * 0.01;
        const yPct = 0.14 + ((i * 41) % 72) * 0.01;
        ctx.beginPath();
        ctx.arc(W * rPct, bodyH * yPct, 2.4 * S, 0, Math.PI * 2);
        ctx.fill();
        if (ectx) {
          ectx.fillStyle = '#29d8ff';
          ectx.fillRect(emW * rPct - 1.5, emBodyH * yPct - 1.5, 3, 3);
        }
      }
      break;
    }

    case 'eel_saddles': {
      const count = rec.stripeCount ?? 13;
      ctx.fillStyle = rec.patternColor ?? '#291915';
      for (let i = 0; i < count; i++) {
        const sx = W * (0.06 + i * (0.9 / count));
        ctx.beginPath();
        ctx.roundRect(sx, 0, W * 0.044, bodyH * 0.74, 6 * S);
        ctx.fill();
      }
      break;
    }

    case 'glass_translucent':
    case 'solid_iridescent':
    default: {
      if (def.id === 'red_swordtail') {
        ctx.fillStyle = '#101216';
        ctx.fillRect(0, finY + finH * 0.72, W * 0.4, finH * 0.28);
        ctx.fillStyle = finColor;
        ctx.fillRect(0, finY + finH * 0.78, W * 0.38, finH * 0.15);
      }
      break;
    }
  }

  if (rec.hasScales !== false) {
    drawScaleOverlay(ctx, W, bodyH, 32, 11, 'rgba(18,22,34,0.24)', 'rgba(255,255,255,0.34)');
  }
  drawFishEyeUV(ctx, W, H, rec.eyeColor ?? '#d8c27a');

  const map = configureCrispTexture(new THREE.CanvasTexture(canvas), true);
  const roughnessMap = configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false);
  const bumpMap = rec.hasScales !== false ? getSharedGroupBumpMap('fish') : undefined;

  if (emCanvas) {
    emissiveMap = configureCrispTexture(new THREE.CanvasTexture(emCanvas), true);
  }

  return { map, roughnessMap, bumpMap, emissiveMap };
}

function buildShrimpTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 768;
  const H = 384;
  const S = W / 512;
  const rec = def.textureRecipe;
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
  rctx.fillStyle = '#202020';
  rctx.fillRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, rec.dorsalColor);
  grad.addColorStop(0.45, rec.midColor);
  grad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (rec.kind === 'crystal_banded') {
    const primary = rec.patternColor ?? '#e6191f';
    const white = rec.secondaryColor ?? '#f8fafc';
    const bands = [0.0, 0.16, 0.34, 0.5, 0.66, 0.8];
    for (let i = 0; i < bands.length; i++) {
      const x0 = bands[i] * W;
      const x1 = (bands[i + 1] ?? 0.92) * W;
      ctx.fillStyle = i % 2 === 0 ? primary : white;
      ctx.fillRect(x0, 0, x1 - x0, H);
    }
  } else if (rec.kind === 'rili_clear_mid') {
    ctx.fillStyle = rec.patternColor ?? '#eb2323';
    ctx.fillRect(0, 0, W * 0.36, H);
    ctx.fillStyle = rec.midColor;
    ctx.fillRect(W * 0.36, 0, W * 0.4, H);
    ctx.fillStyle = rec.patternColor ?? '#eb2323';
    ctx.fillRect(W * 0.76, 0, W * 0.16, H);
  } else if (rec.kind === 'golden_back') {
    ctx.fillStyle = rec.dorsalColor;
    ctx.fillRect(0, 0, W * 0.92, H * 0.22);
  } else if (rec.kind === 'amano_dashed') {
    ctx.fillStyle = rec.patternColor ?? '#853324';
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 12; col++) {
        ctx.fillRect(W * (0.2 + col * 0.056), H * (0.28 + row * 0.18), 9 * S, 3.6 * S);
      }
    }
  } else if (rec.kind === 'translucent_speckled') {
    ctx.fillStyle = rec.patternColor ?? '#1b1f18';
    ctx.globalAlpha = 0.46;
    for (let i = 0; i < 130; i++) {
      const px = ((i * 83) % 90) * 0.01 * W;
      const py = ((i * 61) % 100) * 0.01 * H;
      ctx.fillRect(px, py, 3.6 * S, 2.6 * S);
    }
    ctx.globalAlpha = 1;
  }

  // Crisp chitin somite suture shadow & specular highlight edge
  for (let s = 1; s <= 6; s++) {
    const sx = W * (0.34 + s * 0.082);
    ctx.fillStyle = 'rgba(12, 12, 18, 0.28)';
    ctx.fillRect(sx, 0, 3 * S, H);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(sx + 3 * S, 0, 1.8 * S, H);
  }

  // Glossy compound eye region [0.92..1.0]
  ctx.fillStyle = '#06070a';
  ctx.fillRect(W * 0.92, 0, W * 0.08, H);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.beginPath();
  ctx.arc(W * 0.958, H * 0.34, 6 * S, 0, Math.PI * 2);
  ctx.fill();

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false),
    bumpMap: getSharedGroupBumpMap('shrimp'),
  };
}

function buildCrabOrCrayfishTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 768;
  const H = 384;
  const S = W / 512;
  const rec = def.textureRecipe;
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

  const caraGrad = ctx.createRadialGradient(W * 0.25, H * 0.48, 12 * S, W * 0.25, H * 0.5, W * 0.26);
  caraGrad.addColorStop(0, rec.midColor);
  caraGrad.addColorStop(0.65, rec.dorsalColor);
  caraGrad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = caraGrad;
  ctx.fillRect(0, 0, W * 0.5, H);

  // Subtle carapace micro-granules & cardiac groove
  ctx.strokeStyle = 'rgba(12, 6, 12, 0.45)';
  ctx.lineWidth = 3.2 * S;
  ctx.beginPath();
  ctx.arc(W * 0.25, H * 0.42, W * 0.085, 0.18 * Math.PI, 0.82 * Math.PI);
  ctx.stroke();

  if (rec.kind === 'vampire_bicolor') {
    ctx.fillStyle = rec.secondaryColor ?? '#ffe63b';
    ctx.beginPath();
    ctx.ellipse(W * 0.26, H * 0.56, W * 0.13, H * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (rec.kind === 'cpo_marbled_orange' || rec.kind === 'micro_mottled') {
    ctx.fillStyle = rec.patternColor ?? '#b83206';
    ctx.globalAlpha = 0.48;
    for (let i = 0; i < 56; i++) {
      const px = ((i * 59) % 48) * 0.01 * W;
      const py = ((i * 73) % 96) * 0.01 * H;
      ctx.beginPath();
      ctx.ellipse(px, py, 9 * S, 3.8 * S, (i % 4) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const legGrad = ctx.createLinearGradient(W * 0.5, 0, W * 0.78, 0);
  legGrad.addColorStop(0, rec.dorsalColor);
  legGrad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = legGrad;
  ctx.fillRect(W * 0.5, 0, W * 0.28, H);

  const clawColor = rec.patternColor ?? '#ff2e1c';
  const tipColor = rec.secondaryColor ?? '#ffd8b8';
  const clawGrad = ctx.createLinearGradient(W * 0.78, 0, W * 0.94, H);
  clawGrad.addColorStop(0, clawColor);
  clawGrad.addColorStop(0.75, clawColor);
  clawGrad.addColorStop(1, tipColor);
  ctx.fillStyle = clawGrad;
  ctx.fillRect(W * 0.78, 0, W * 0.16, H);

  ctx.fillStyle = rec.eyeColor ?? '#09090c';
  ctx.fillRect(W * 0.94, 0, W * 0.06, H);

  rctx.fillStyle = '#525252';
  rctx.fillRect(0, 0, W * 0.78, H);
  rctx.fillStyle = '#1c1c1c';
  rctx.fillRect(W * 0.78, 0, W * 0.22, H);

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false),
    bumpMap: getSharedGroupBumpMap('crab'),
  };
}

function buildSnailTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 768;
  const H = 768;
  const S = W / 512;
  const rec = def.textureRecipe;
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

  rctx.fillStyle = '#282828';
  rctx.fillRect(0, 0, W, shellH);
  rctx.fillStyle = '#6a6a6a';
  rctx.fillRect(0, shellH, W, H - shellH);

  const bg = ctx.createLinearGradient(0, 0, W, shellH);
  bg.addColorStop(0, rec.dorsalColor);
  bg.addColorStop(0.6, rec.midColor);
  bg.addColorStop(1, rec.dorsalColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, shellH);

  if (rec.kind === 'zebra_chevron') {
    ctx.fillStyle = rec.patternColor ?? '#141210';
    const numStripes = 18;
    const step = W / numStripes;
    for (let i = -2; i <= numStripes + 2; i++) {
      const baseX = i * step;
      ctx.beginPath();
      const segs = 10;
      const bandW = step * 0.46;
      for (let s = 0; s <= segs; s++) {
        const ty = (s / segs) * shellH;
        const zig = (s % 2 === 0 ? 1 : -1) * step * 0.24 + (s / segs) * step * 0.4;
        if (s === 0) ctx.moveTo(baseX + zig, ty);
        else ctx.lineTo(baseX + zig, ty);
      }
      for (let s = segs; s >= 0; s--) {
        const ty = (s / segs) * shellH;
        const zig = (s % 2 === 0 ? 1 : -1) * step * 0.24 + (s / segs) * step * 0.4;
        ctx.lineTo(baseX + zig + bandW, ty);
      }
      ctx.closePath();
      ctx.fill();
    }
  } else if (rec.kind === 'onion_spotted') {
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 14; col++) {
        const px = ((col + (row % 2) * 0.5) / 14) * W;
        const py = ((row + 0.5) / 8) * shellH;
        ctx.fillStyle = rec.patternColor ?? '#14100e';
        ctx.beginPath();
        ctx.arc(px, py, 8 * S, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rec.secondaryColor ?? '#e8a838';
        ctx.beginPath();
        ctx.arc(px + 2 * S, py, 3.6 * S, 0, Math.PI * 2);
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
    ctx.fillStyle = rec.patternColor ?? '#362114';
    const cols = 16;
    const rows = 10;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r + c) % 2 === 0) {
          ctx.fillRect((c / cols) * W, (r / rows) * shellH, (W / cols) * 0.85, (shellH / rows) * 0.85);
        }
      }
    }
  } else if (rec.kind === 'dark_ribbed_orange_foot') {
    ctx.fillStyle = rec.patternColor ?? '#1f1613';
    for (let x = 0; x < W; x += Math.round(14 * S)) {
      ctx.fillRect(x, 0, 6 * S, shellH);
    }
  } else {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.6 * S;
    for (let x = 0; x < W; x += Math.round(8 * S)) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 4 * S, shellH);
      ctx.stroke();
    }
  }

  // Fine enamel growth striae across all shells
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.lineWidth = 1.1 * S;
  for (let x = 0; x < W; x += Math.round(6 * S)) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, shellH);
    ctx.stroke();
  }

  // Soft foot & tentacles [shellH..H]
  ctx.fillStyle = rec.bellyColor;
  ctx.fillRect(0, shellH, W, H - shellH);
  if (rec.secondaryColor) {
    ctx.fillStyle = rec.secondaryColor;
    ctx.globalAlpha = 0.42;
    for (let i = 0; i < 65; i++) {
      const px = ((i * 79) % 100) * 0.01 * W;
      const py = shellH + ((i * 47) % 100) * 0.01 * (H - shellH);
      ctx.beginPath();
      ctx.arc(px, py, 2.5 * S, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  return {
    map: configureCrispTexture(new THREE.CanvasTexture(canvas), true, true),
    roughnessMap: configureCrispTexture(new THREE.CanvasTexture(roughCanvas), false, true),
    bumpMap: getSharedGroupBumpMap('snail'),
  };
}

function buildFrogTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 512;
  const H = 512;
  const S = W / 256;
  const rec = def.textureRecipe;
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
  rctx.fillStyle = '#585858';
  rctx.fillRect(0, 0, W, H);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, rec.dorsalColor);
  bg.addColorStop(0.62, rec.midColor);
  bg.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = rec.patternColor ?? '#373828';
  for (let i = 0; i < 65; i++) {
    const px = ((i * 67) % 96) * 0.01 * W;
    const py = ((i * 43) % 72) * 0.01 * H;
    ctx.beginPath();
    ctx.ellipse(px, py, 5.5 * S, 3.8 * S, (i % 5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  drawFishEyeUV(ctx, W, H, rec.eyeColor ?? '#c9b473');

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
