import * as THREE from 'three';
import { getFaunaSpeciesDef, type ExtendedFaunaSpeciesDef } from './FaunaCatalog';

export interface SpeciesTextureBundle {
  map: THREE.Texture;
  roughnessMap: THREE.Texture;
  emissiveMap?: THREE.Texture;
  alphaMap?: THREE.Texture;
}

const textureCache = new Map<string, SpeciesTextureBundle>();

function createCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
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
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawScaleOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  bodyBottomY: number,
  cols: number,
  rows: number,
  strokeStyle: string,
  highlightStyle?: string
): void {
  const cellW = w / cols;
  const cellH = bodyBottomY / rows;
  ctx.save();
  ctx.lineWidth = 1.05;
  for (let row = 0; row <= rows; row++) {
    const cy = row * cellH;
    const offset = (row % 2) * (cellW * 0.5);
    for (let col = -1; col <= cols; col++) {
      const cx = col * cellW + offset;
      if (cx < w * 0.18) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, cellH * 0.66, -Math.PI * 0.44, Math.PI * 0.44);
      ctx.strokeStyle = strokeStyle;
      ctx.stroke();

      if (highlightStyle && (row + col) % 2 === 0) {
        ctx.beginPath();
        ctx.arc(cx - 1.1, cy, cellH * 0.5, -Math.PI * 0.28, Math.PI * 0.28);
        ctx.strokeStyle = highlightStyle;
        ctx.stroke();
      }
    }
  }
  // Operculum gill cover arc
  ctx.beginPath();
  ctx.strokeStyle = 'rgba(18, 18, 26, 0.34)';
  ctx.lineWidth = 2.2;
  ctx.arc(w * 0.14, bodyBottomY * 0.52, w * 0.075, -Math.PI * 0.36, Math.PI * 0.38);
  ctx.stroke();
  ctx.restore();
}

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
  const irisGrad = ctx.createRadialGradient(cx, cy, r * 0.22, cx, cy, r);
  irisGrad.addColorStop(0, '#ffffff');
  irisGrad.addColorStop(0.35, irisColor);
  irisGrad.addColorStop(0.82, irisColor);
  irisGrad.addColorStop(1, '#101218');

  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#06070a';
  ctx.beginPath();
  ctx.arc(cx + r * 0.04, cy, r * 0.54, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(cx - r * 0.22, cy - r * 0.24, r * 0.19, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawFinRays(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  width: number,
  height: number,
  rayColor: string,
  horizontal: boolean,
  count = 15
): void {
  ctx.save();
  ctx.strokeStyle = rayColor;
  ctx.lineWidth = 1.15;
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    ctx.beginPath();
    if (horizontal) {
      const y = y0 + t * height;
      ctx.moveTo(x0, y0 + height * 0.5 + (y - (y0 + height * 0.5)) * 0.35);
      ctx.lineTo(x0 + width, y);
    } else {
      const x = x0 + t * width;
      ctx.moveTo(x, y0 + height);
      ctx.lineTo(x + (t - 0.5) * width * 0.18, y0);
    }
    ctx.stroke();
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
  // Caudal fin [0 .. 0.40 * W]
  const cGrad = ctx.createLinearGradient(0, finY, W * 0.4, finY);
  cGrad.addColorStop(0, baseColor);
  cGrad.addColorStop(0.72, baseColor);
  cGrad.addColorStop(1, edgeColor);
  ctx.fillStyle = cGrad;
  ctx.fillRect(0, finY, W * 0.4, finH);
  drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(255,255,255,0.28)', true, 15);

  // Dorsal / Anal / Pectoral / Pelvic fins [0.42 .. 0.80 * W]
  const dGrad = ctx.createLinearGradient(0, finY + finH, 0, finY);
  dGrad.addColorStop(0, baseColor);
  dGrad.addColorStop(0.7, baseColor);
  dGrad.addColorStop(1, edgeColor);
  ctx.fillStyle = dGrad;
  ctx.fillRect(W * 0.42, finY, W * 0.38, finH);
  drawFinRays(ctx, W * 0.42, finY, W * 0.38, finH, 'rgba(255,255,255,0.26)', false, 15);
}

function buildFishTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 512;
  const H = 256;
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
  const finH = H - finY - 4;

  // Base roughness
  rctx.fillStyle = '#343434';
  rctx.fillRect(0, 0, W, bodyH);
  rctx.fillStyle = '#757575';
  rctx.fillRect(0, bodyH, W, H - bodyH);
  if (rec.hasScales !== false) {
    drawScaleOverlay(rctx, W, bodyH, 30, 10, 'rgba(92,92,92,0.42)', 'rgba(26,26,26,0.48)');
  }
  rctx.fillStyle = '#101010';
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
  const emCanvas = rec.emissiveNeon ? createCanvas(W, H) : null;
  const ectx = emCanvas ? emCanvas.getContext('2d')! : null;
  if (ectx) {
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, W, H);
  }

  switch (rec.kind) {
    case 'horizontal_stripes': {
      const count = rec.stripeCount ?? 5;
      const stripeCol = rec.patternColor ?? '#162c6e';
      const sheenCol = rec.secondaryColor ?? 'rgba(255,232,148,0.5)';
      for (let i = 0; i < count; i++) {
        const sy = bodyH * (0.2 + (i / Math.max(1, count - 1)) * 0.62);
        const th = bodyH * (0.42 / count);
        const startX = W * (0.16 + i * 0.012);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(startX, sy - th * 0.5, W - startX, th);
        ctx.fillStyle = sheenCol;
        ctx.fillRect(startX, sy - th * 0.5 - 1.8, W - startX, 1.8);
      }
      // Continue stripes onto caudal fin
      for (let i = 0; i < Math.min(4, count); i++) {
        const fy = finY + finH * (0.14 + i * 0.22);
        ctx.fillStyle = stripeCol;
        ctx.fillRect(0, fy, W * 0.39, finH * 0.11);
      }
      drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(255,255,255,0.35)', true, 14);
      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.globalAlpha = 0.28;
        ectx.fillRect(W * 0.08, bodyH * 0.2, W * 0.86, bodyH * 0.55);
        ectx.globalAlpha = 1;
      }
      break;
    }

    case 'vertical_bars': {
      // Subtle nose blush
      const nose = ctx.createRadialGradient(W * 0.04, bodyH * 0.46, 2, W * 0.06, bodyH * 0.48, W * 0.13);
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
      // Caudal crimson lobes
      const cGrad = ctx.createLinearGradient(0, finY, W * 0.4, finY);
      cGrad.addColorStop(0, rec.midColor);
      cGrad.addColorStop(0.45, finEdge);
      cGrad.addColorStop(1, finEdge);
      ctx.fillStyle = cGrad;
      ctx.fillRect(0, finY, W * 0.4, finH);
      drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(40,15,10,0.3)', true, 15);
      break;
    }

    case 'neon_bicolor': {
      ctx.fillStyle = rec.dorsalColor;
      ctx.fillRect(0, 0, W, bodyH * 0.23);

      // Belly (if patternColor is specified on Neon Tetra, posterior half is red and anterior is bellyColor!)
      ctx.fillStyle = rec.bellyColor;
      ctx.fillRect(0, bodyH * 0.47, W, bodyH * 0.53);
      if (def.id === 'neon_tetra' && rec.patternColor) {
        const postGrad = ctx.createLinearGradient(W * 0.42, 0, W * 0.54, 0);
        postGrad.addColorStop(0, 'rgba(232,24,37,0)');
        postGrad.addColorStop(1, rec.patternColor);
        ctx.fillStyle = postGrad;
        ctx.fillRect(W * 0.42, bodyH * 0.45, W * 0.58, bodyH * 0.55);
      } else if (rec.secondaryColor) {
        // Silvery anterior chest flash
        const chest = ctx.createRadialGradient(W * 0.16, bodyH * 0.84, 3, W * 0.16, bodyH * 0.84, W * 0.17);
        chest.addColorStop(0, rec.secondaryColor);
        chest.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = chest;
        ctx.fillRect(0, bodyH * 0.48, W * 0.36, bodyH * 0.52);
      }

      // Glowing lateral neon band
      const neon = ctx.createLinearGradient(W * 0.03, 0, W * 0.92, 0);
      neon.addColorStop(0, rec.midColor);
      neon.addColorStop(0.76, rec.midColor);
      neon.addColorStop(1, 'rgba(0,180,255,0)');
      ctx.fillStyle = neon;
      ctx.fillRect(W * 0.03, bodyH * 0.24, W * 0.89, bodyH * 0.23);

      ctx.fillStyle = 'rgba(235, 255, 255, 0.58)';
      ctx.fillRect(W * 0.05, bodyH * 0.32, W * 0.78, bodyH * 0.06);

      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.fillRect(W * 0.04, bodyH * 0.24, W * 0.84, bodyH * 0.22);
      }
      break;
    }

    case 'rummy_scissor': {
      // Bright crimson head
      const head = ctx.createLinearGradient(0, 0, W * 0.28, 0);
      head.addColorStop(0, rec.patternColor ?? '#eb121e');
      head.addColorStop(0.62, rec.patternColor ?? '#eb121e');
      head.addColorStop(1, 'rgba(235,18,30,0)');
      ctx.fillStyle = head;
      ctx.fillRect(0, 0, W * 0.29, bodyH);

      // Peduncle black midline
      ctx.fillStyle = rec.secondaryColor ?? '#0e1114';
      ctx.fillRect(W * 0.7, bodyH * 0.44, W * 0.3, bodyH * 0.12);

      // Black & white scissor caudal fin
      ctx.fillStyle = '#f9fcff';
      ctx.fillRect(0, finY, W * 0.4, finH);
      ctx.fillStyle = '#0d0f13';
      ctx.fillRect(0, finY + finH * 0.42, W * 0.38, finH * 0.16);
      ctx.fillRect(W * 0.11, finY + finH * 0.12, W * 0.2, finH * 0.17);
      ctx.fillRect(W * 0.11, finY + finH * 0.71, W * 0.2, finH * 0.17);
      drawFinRays(ctx, 0, finY, W * 0.4, finH, 'rgba(120,130,145,0.32)', true, 14);
      break;
    }

    case 'wedge_rasbora': {
      // Characteristic blue-black posterior triangle / lambchop wedge
      ctx.fillStyle = rec.patternColor ?? '#141929';
      ctx.beginPath();
      ctx.moveTo(W * 0.46, bodyH * 0.26);
      ctx.lineTo(W * 0.96, bodyH * 0.45);
      ctx.lineTo(W * 0.96, bodyH * 0.56);
      ctx.lineTo(W * 0.52, bodyH * 0.82);
      ctx.closePath();
      ctx.fill();
      break;
    }

    case 'galaxy_spots': {
      // Pearl/gold starry dots over mid flank + flame/spotted fins
      ctx.fillStyle = rec.patternColor ?? '#fff3c4';
      for (let ix = 0; ix < 14; ix++) {
        for (let iy = 0; iy < 5; iy++) {
          const px = W * (0.22 + ix * 0.054 + (iy % 2) * 0.022);
          const py = bodyH * (0.18 + iy * 0.14);
          ctx.beginPath();
          ctx.arc(px, py, 2.7, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (def.id === 'celestial_pearl_danio') {
        // Black & vermilion flame bands on fins
        ctx.fillStyle = '#12151f';
        ctx.fillRect(0, finY, W * 0.4, finH);
        ctx.fillStyle = '#ff331c';
        ctx.fillRect(W * 0.08, finY + finH * 0.08, W * 0.18, finH * 0.25);
        ctx.fillRect(W * 0.08, finY + finH * 0.67, W * 0.18, finH * 0.25);
        ctx.fillStyle = '#12151f';
        ctx.fillRect(W * 0.42, finY, W * 0.38, finH);
        ctx.fillStyle = '#ff331c';
        ctx.fillRect(W * 0.42, finY + finH * 0.24, W * 0.38, finH * 0.32);
      }
      break;
    }

    case 'leopard_spots': {
      ctx.fillStyle = rec.patternColor ?? '#181a20';
      for (let i = 0; i < 95; i++) {
        const px = W * (0.16 + ((i * 67) % 82) * 0.01);
        const py = bodyH * (0.08 + ((i * 43) % 78) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, 3.1 + (i % 2), 0, Math.PI * 2);
        ctx.fill();
      }
      // Spotted caudal fin
      for (let i = 0; i < 28; i++) {
        const px = W * (0.03 + ((i * 37) % 35) * 0.01);
        const py = finY + finH * (0.1 + ((i * 53) % 80) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, 2.6, 0, Math.PI * 2);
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
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      for (let i = 0; i < 26; i++) {
        const px = W * (0.44 + ((i * 31) % 34) * 0.01);
        const py = finY + finH * (0.1 + ((i * 47) % 80) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'mickey_platy': {
      ctx.fillStyle = rec.patternColor ?? '#111317';
      // Classic Mickey head + two ears on caudal peduncle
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
      // Lower lobe of caudal fin black hockey-stick continuation
      ctx.fillRect(0, finY + finH * 0.56, W * 0.39, finH * 0.38);
      break;
    }

    case 'lateral_band': {
      ctx.fillStyle = rec.patternColor ?? '#1b1e24';
      ctx.fillRect(W * 0.04, bodyH * 0.4, W * 0.96, bodyH * 0.18);
      if (def.id === 'siamese_algae_eater') {
        // Black band extends straight to fork tip of caudal fin
        ctx.fillRect(0, finY + finH * 0.43, W * 0.38, finH * 0.14);
      }
      if (ectx) {
        ectx.fillStyle = rec.midColor;
        ectx.globalAlpha = 0.3;
        ectx.fillRect(W * 0.1, bodyH * 0.18, W * 0.82, bodyH * 0.3);
        ectx.globalAlpha = 1;
      }
      break;
    }

    case 'panda_patches': {
      ctx.fillStyle = rec.patternColor ?? '#14151a';
      // Bandit eye mask
      ctx.fillRect(W * 0.08, 0, W * 0.085, bodyH * 0.78);
      // Caudal peduncle patch
      ctx.fillRect(W * 0.83, bodyH * 0.12, W * 0.12, bodyH * 0.76);
      break;
    }

    case 'laser_dorsal': {
      ctx.fillStyle = rec.dorsalColor;
      ctx.fillRect(W * 0.18, 0, W * 0.76, bodyH * 0.22);
      if (ectx) {
        ectx.fillStyle = rec.dorsalColor;
        ectx.fillRect(W * 0.18, 0, W * 0.75, bodyH * 0.2);
      }
      break;
    }

    case 'koi_tricolor': {
      // Orange crown on head/anterior back
      ctx.fillStyle = rec.dorsalColor;
      ctx.beginPath();
      ctx.ellipse(W * 0.2, bodyH * 0.15, W * 0.22, bodyH * 0.26, 0, 0, Math.PI * 2);
      ctx.fill();
      // Ink-black Koi marble patches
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
      // Brick-red background with undulating turquoise longitudinal wave stripes
      ctx.fillStyle = rec.patternColor ?? '#c73122';
      ctx.fillRect(0, 0, W, bodyH);
      ctx.strokeStyle = rec.midColor;
      ctx.lineWidth = 7;
      for (let row = 0; row < 8; row++) {
        const baseY = bodyH * (0.09 + row * 0.12);
        ctx.beginPath();
        for (let x = 0; x <= W; x += 16) {
          const wy = baseY + Math.sin(x * 0.045 + row * 1.1) * 4.5;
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
      // Black eye bar + mid lateral blotch + rosy belly + glowing blue spangles
      ctx.fillStyle = rec.patternColor ?? '#12151c';
      ctx.fillRect(W * 0.11, 0, W * 0.045, bodyH * 0.85);
      ctx.beginPath();
      ctx.arc(W * 0.52, bodyH * 0.44, bodyH * 0.16, 0, Math.PI * 2);
      ctx.fill();
      // Black anterior dorsal crest
      ctx.fillRect(W * 0.42, finY, W * 0.09, finH);

      ctx.fillStyle = '#45e6ff';
      for (let i = 0; i < 55; i++) {
        const px = W * (0.24 + ((i * 71) % 72) * 0.01);
        const py = bodyH * (0.14 + ((i * 41) % 72) * 0.01);
        ctx.beginPath();
        ctx.arc(px, py, 2.3, 0, Math.PI * 2);
        ctx.fill();
        if (ectx) {
          ectx.fillStyle = '#29d8ff';
          ectx.fillRect(px - 1.5, py - 1.5, 3, 3);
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
        ctx.roundRect(sx, 0, W * 0.044, bodyH * 0.74, 6);
        ctx.fill();
      }
      break;
    }

    case 'glass_translucent':
    case 'solid_iridescent':
    default: {
      if (def.id === 'red_swordtail') {
        // Black border along lower caudal sword lobe
        ctx.fillStyle = '#101216';
        ctx.fillRect(0, finY + finH * 0.72, W * 0.4, finH * 0.28);
        ctx.fillStyle = finColor;
        ctx.fillRect(0, finY + finH * 0.78, W * 0.38, finH * 0.15);
      }
      break;
    }
  }

  if (rec.hasScales !== false) {
    drawScaleOverlay(ctx, W, bodyH, 30, 10, 'rgba(22,26,38,0.18)', 'rgba(255,255,255,0.24)');
  }
  drawFishEyeUV(ctx, W, H, rec.eyeColor ?? '#d8c27a');

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 2;
  roughnessMap.needsUpdate = true;

  if (emCanvas) {
    emissiveMap = new THREE.CanvasTexture(emCanvas);
    emissiveMap.colorSpace = THREE.SRGBColorSpace;
    emissiveMap.needsUpdate = true;
  }

  return { map, roughnessMap, emissiveMap };
}

function buildShrimpTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 512;
  const H = 256;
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
  rctx.fillStyle = '#222222';
  rctx.fillRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, rec.dorsalColor);
  grad.addColorStop(0.45, rec.midColor);
  grad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (rec.kind === 'crystal_banded') {
    // Alternating porcelain-white and red/black CRS/CBS bands along u [0..0.92]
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
    // Red head [0..0.36] + pale translucent glass mid [0.36..0.76] + red tail [0.76..0.92]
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
        ctx.fillRect(W * (0.2 + col * 0.056), H * (0.28 + row * 0.18), 9, 3.5);
      }
    }
  } else if (rec.kind === 'translucent_speckled') {
    ctx.fillStyle = rec.patternColor ?? '#1b1f18';
    ctx.globalAlpha = 0.42;
    for (let i = 0; i < 110; i++) {
      const px = ((i * 83) % 90) * 0.01 * W;
      const py = ((i * 61) % 100) * 0.01 * H;
      ctx.fillRect(px, py, 4, 3);
    }
    ctx.globalAlpha = 1;
  }

  // Somite segment suture grooves
  ctx.fillStyle = 'rgba(15, 15, 20, 0.22)';
  for (let s = 1; s <= 6; s++) {
    ctx.fillRect(W * (0.34 + s * 0.082), 0, 4, H);
  }

  // Glossy compound eye region [0.92..1.0]
  ctx.fillStyle = '#07080a';
  ctx.fillRect(W * 0.92, 0, W * 0.08, H);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(W * 0.96, H * 0.35, 5.5, 0, Math.PI * 2);
  ctx.fill();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.needsUpdate = true;
  return { map, roughnessMap };
}

function buildCrabOrCrayfishTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 512;
  const H = 256;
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

  // Carapace [0..0.50*W]
  const caraGrad = ctx.createRadialGradient(W * 0.25, H * 0.48, 12, W * 0.25, H * 0.5, W * 0.26);
  caraGrad.addColorStop(0, rec.midColor);
  caraGrad.addColorStop(0.65, rec.dorsalColor);
  caraGrad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = caraGrad;
  ctx.fillRect(0, 0, W * 0.5, H);

  if (rec.kind === 'vampire_bicolor') {
    // Bright canary-yellow dorsal saddle on Vampire Crab carapace
    ctx.fillStyle = rec.secondaryColor ?? '#ffe63b';
    ctx.beginPath();
    ctx.ellipse(W * 0.26, H * 0.56, W * 0.13, H * 0.26, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (rec.kind === 'cpo_marbled_orange' || rec.kind === 'micro_mottled') {
    ctx.fillStyle = rec.patternColor ?? '#b83206';
    ctx.globalAlpha = 0.45;
    for (let i = 0; i < 48; i++) {
      const px = ((i * 59) % 48) * 0.01 * W;
      const py = ((i * 73) % 96) * 0.01 * H;
      ctx.beginPath();
      ctx.ellipse(px, py, 10, 4, (i % 4) * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Walking legs [0.50..0.78*W]
  const legGrad = ctx.createLinearGradient(W * 0.5, 0, W * 0.78, 0);
  legGrad.addColorStop(0, rec.dorsalColor);
  legGrad.addColorStop(1, rec.bellyColor);
  ctx.fillStyle = legGrad;
  ctx.fillRect(W * 0.5, 0, W * 0.28, H);

  // Chelae / Claws [0.78..0.94*W]
  const clawColor = rec.patternColor ?? '#ff2e1c';
  const tipColor = rec.secondaryColor ?? '#ffd8b8';
  const clawGrad = ctx.createLinearGradient(W * 0.78, 0, W * 0.94, H);
  clawGrad.addColorStop(0, clawColor);
  clawGrad.addColorStop(0.75, clawColor);
  clawGrad.addColorStop(1, tipColor);
  ctx.fillStyle = clawGrad;
  ctx.fillRect(W * 0.78, 0, W * 0.16, H);

  // Eyes [0.94..1.0*W]
  ctx.fillStyle = rec.eyeColor ?? '#09090c';
  ctx.fillRect(W * 0.94, 0, W * 0.06, H);

  rctx.fillStyle = '#565656';
  rctx.fillRect(0, 0, W * 0.78, H);
  rctx.fillStyle = '#202020';
  rctx.fillRect(W * 0.78, 0, W * 0.22, H);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.needsUpdate = true;
  return { map, roughnessMap };
}

function buildSnailTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 512;
  const H = 512;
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

  rctx.fillStyle = '#2c2c2c';
  rctx.fillRect(0, 0, W, shellH);
  rctx.fillStyle = '#6e6e6e';
  rctx.fillRect(0, shellH, W, H - shellH);

  // Shell base fill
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
      const segs = 8;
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
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rec.secondaryColor ?? '#e8a838';
        ctx.beginPath();
        ctx.arc(px + 2, py, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (rec.kind === 'bumblebee_horned') {
    // Crisp spiral yellow & jet-black bumblebee bands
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
    // Transverse sculptural ribs on dark chocolate tower shell
    ctx.fillStyle = rec.patternColor ?? '#1f1613';
    for (let x = 0; x < W; x += 14) {
      ctx.fillRect(x, 0, 6, shellH);
    }
  } else {
    // Subtle growth striations for Ruby Ramshorn & Golden Mystery Snail
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.6;
    for (let x = 0; x < W; x += 9) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 4, shellH);
      ctx.stroke();
    }
  }

  // Soft foot & tentacles [shellH..H]
  ctx.fillStyle = rec.bellyColor;
  ctx.fillRect(0, shellH, W, H - shellH);
  if (rec.secondaryColor) {
    ctx.fillStyle = rec.secondaryColor;
    ctx.globalAlpha = 0.4;
    for (let i = 0; i < 60; i++) {
      const px = ((i * 79) % 100) * 0.01 * W;
      const py = shellH + ((i * 47) % 100) * 0.01 * (H - shellH);
      ctx.beginPath();
      ctx.arc(px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;
  roughnessMap.needsUpdate = true;
  return { map, roughnessMap };
}

function buildFrogTextureBundle(def: ExtendedFaunaSpeciesDef): SpeciesTextureBundle {
  const W = 256;
  const H = 256;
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
  rctx.fillStyle = '#5c5c5c';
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
    ctx.ellipse(px, py, 5.5, 3.8, (i % 5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Eye UV in bottom-right corner [0.82..0.98, 0.04..0.32] -> Canvas [0.82..0.98, 0.68..0.96]
  drawFishEyeUV(ctx, W, H, rec.eyeColor ?? '#c9b473');

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.needsUpdate = true;
  return { map, roughnessMap };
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
}
