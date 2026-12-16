import type {
  FaunaSpeciesDef,
  HardscapeAssetDef,
  PlantSpeciesDef,
  SubstrateDef,
  TankSpec,
} from '../types/aquarium';

/** Deterministic 32-bit string hash for consistent procedural artwork per asset */
function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function makeRng(seedStr: string): () => number {
  let s = hashStr(seedStr) || 123456789;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

const iconCache = new Map<string, string>();

/**
 * Isometric proportional ultra-clear glass aquarium diagram for the 5 Tank Presets
 */
export function renderTankPresetSvg(spec: TankSpec): string {
  const key = `tank:${spec.id}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const ratioW = spec.width / Math.max(spec.width, spec.height, spec.depth);
  const ratioH = spec.height / Math.max(spec.width, spec.height, spec.depth);
  const ratioD = spec.depth / Math.max(spec.width, spec.height, spec.depth);

  const w = 16 + ratioW * 22;
  const h = 11 + ratioH * 15;
  const dx = 5 + ratioD * 7;
  const dy = 3 + ratioD * 4.5;

  const cx = 30;
  const cy = 24;
  const x0 = cx - w / 2 - dx / 3;
  const y0 = cy - h / 2 + dy / 3;

  const fx1 = x0;
  const fy1 = y0;
  const fx2 = x0 + w;
  const fy2 = y0;
  const fx3 = x0 + w;
  const fy3 = y0 + h;
  const fx4 = x0;
  const fy4 = y0 + h;

  const bx1 = fx1 + dx;
  const by1 = fy1 - dy;
  const bx2 = fx2 + dx;
  const by2 = fy2 - dy;
  const bx3 = fx3 + dx;
  const by3 = fy3 - dy;

  const waterY = fy1 + h * 0.22;
  const bWaterY = by1 + h * 0.22;

  const svg = `<svg viewBox="0 0 60 44" fill="none" xmlns="http://www.w3.org/2000/svg">
    <!-- Water Fill Volume -->
    <polygon points="${fx1},${waterY} ${fx2},${waterY} ${bx2},${bWaterY} ${bx1},${bWaterY}" fill="#22d3ee" fill-opacity="0.22"/>
    <polygon points="${fx1},${waterY} ${fx2},${waterY} ${fx3},${fy3} ${fx4},${fy4}" fill="#06b6d4" fill-opacity="0.16"/>
    <polygon points="${fx2},${waterY} ${bx2},${bWaterY} ${bx3},${by3} ${fx3},${fy3}" fill="#0891b2" fill-opacity="0.22"/>
    <!-- Back Edges -->
    <line x1="${bx1}" y1="${by1}" x2="${bx1}" y2="${by3}" stroke="#5eead4" stroke-opacity="0.28" stroke-width="0.9"/>
    <line x1="${bx1}" y1="${by3}" x2="${bx3}" y2="${by3}" stroke="#5eead4" stroke-opacity="0.28" stroke-width="0.9"/>
    <line x1="${fx4}" y1="${fy4}" x2="${bx1}" y2="${by3}" stroke="#5eead4" stroke-opacity="0.28" stroke-width="0.9"/>
    <!-- Top Rim & Side Glass -->
    <polygon points="${fx1},${fy1} ${fx2},${fy2} ${bx2},${by2} ${bx1},${by1}" stroke="#6ee7b7" stroke-opacity="0.82" stroke-width="1.15" fill="#a7f3d0" fill-opacity="0.06"/>
    <polygon points="${fx2},${fy2} ${bx2},${by2} ${bx3},${by3} ${fx3},${fy3}" stroke="#5eead4" stroke-opacity="0.7" stroke-width="1.1"/>
    <!-- Front Ultra-Clear Glass -->
    <rect x="${fx1}" y="${fy1}" width="${w}" height="${h}" stroke="#a7f3d0" stroke-opacity="0.92" stroke-width="1.25" fill="#ecfeff" fill-opacity="0.05"/>
  </svg>`;

  iconCache.set(key, svg);
  return svg;
}

/**
 * Procedural granular PBR swatch SVG for substrates (水草泥, 溪流沙, 鹅卵石, 化妆沙, 火山砂)
 */
export function renderSubstrateSwatchSvg(sub: SubstrateDef): string {
  const key = `sub:${sub.id}:${sub.colorHex}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const rng = makeRng(sub.id + sub.colorHex);
  const c1 = sub.colorHex || '#3a3028';
  const c2 = sub.secondaryColorHex || '#57483c';
  const isPebble = sub.id.includes('pebble');
  const isFine = sub.id.includes('cosmetic') || sub.id.includes('sand');
  const count = isPebble ? 26 : isFine ? 68 : 44;

  const grains: string[] = [];
  for (let i = 0; i < count; i++) {
    const cx = 3 + rng() * 42;
    const cy = 3 + rng() * 42;
    const rx = isPebble ? 3.2 + rng() * 4.2 : isFine ? 0.9 + rng() * 1.3 : 1.6 + rng() * 2.1;
    const ry = rx * (0.72 + rng() * 0.45);
    const rot = Math.round(rng() * 180);
    const pick = rng() > 0.48 ? c2 : c1;
    const op = (0.55 + rng() * 0.42).toFixed(2);
    grains.push(
      `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" transform="rotate(${rot} ${cx.toFixed(1)} ${cy.toFixed(1)})" fill="${pick}" fill-opacity="${op}" stroke="rgba(255,255,255,0.12)" stroke-width="0.4"/>`
    );
  }

  const svg = `<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg_${sub.id}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="${c1}"/>
      </linearGradient>
    </defs>
    <rect width="48" height="48" fill="url(#bg_${sub.id})"/>
    ${grains.join('')}
    <rect width="48" height="48" fill="url(#bg_${sub.id})" fill-opacity="0.14"/>
  </svg>`;

  iconCache.set(key, svg);
  return svg;
}

/**
 * Procedural SVG studio preview for 30+ Hardscape Rocks & Driftwood
 */
export function renderHardscapePreviewSvg(item: HardscapeAssetDef): string {
  const key = `hard:${item.id}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const rng = makeRng(`${item.id}:${item.seed ?? ''}:${item.name}`);
  const text = `${item.id} ${item.name} ${item.subcategory ?? ''}`.toLowerCase();

  let bodySvg = '';

  if (item.category === 'driftwood' || /根|木|流木|蜘蛛|树|wood|root|bonsai|arch|log/.test(text)) {
    const baseWood = item.previewColor || '#6e492d';
    const hiWood = item.accentColor || '#9a6b43';
    const isSpider = /蜘蛛|spider/.test(text);
    const isBonsai = /莫斯树|bonsai/.test(text);
    const isArch = /拱|arch/.test(text);
    const isHollow = /洞|hollow/.test(text);

    if (isBonsai) {
      bodySvg = `
        <path d="M46 66 C48 52, 50 43, 50 35 C42 29, 31 27, 24 25 M50 35 C58 28, 69 26, 77 24 M50 38 C46 27, 48 21, 53 18" stroke="${baseWood}" stroke-width="5.5" stroke-linecap="round" fill="none"/>
        <path d="M41 67 C46 58, 54 58, 60 67" stroke="${hiWood}" stroke-width="3.5" stroke-linecap="round" fill="none"/>
        <ellipse cx="26" cy="23" rx="13" ry="5" fill="#10b981" fill-opacity="0.28" stroke="${hiWood}" stroke-width="1.2"/>
        <ellipse cx="73" cy="22" rx="14" ry="5" fill="#10b981" fill-opacity="0.28" stroke="${hiWood}" stroke-width="1.2"/>
        <ellipse cx="52" cy="16" rx="15" ry="5.5" fill="#34d399" fill-opacity="0.32" stroke="${hiWood}" stroke-width="1.2"/>
      `;
    } else if (isArch) {
      bodySvg = `
        <path d="M16 62 C24 28, 74 24, 86 61" stroke="${baseWood}" stroke-width="9" stroke-linecap="round" fill="none"/>
        <path d="M18 61 C26 31, 72 27, 84 60" stroke="${hiWood}" stroke-width="3" stroke-linecap="round" stroke-opacity="0.65" fill="none"/>
        <path d="M44 35 C39 24, 32 19, 25 16 M62 36 C68 25, 76 20, 82 18" stroke="${baseWood}" stroke-width="3.2" stroke-linecap="round" fill="none"/>
      `;
    } else if (isHollow) {
      bodySvg = `
        <path d="M18 56 L30 30 L80 24 L84 48 L68 62 L20 62 Z" fill="${baseWood}" stroke="${hiWood}" stroke-width="1.6"/>
        <ellipse cx="48" cy="46" rx="12" ry="9" fill="#080d12" stroke="${hiWood}" stroke-width="1.5"/>
        <path d="M26 38 L74 31 M24 53 L64 51" stroke="${hiWood}" stroke-opacity="0.5" stroke-width="1.3"/>
      `;
    } else if (isSpider) {
      const branches: string[] = [];
      const cx = 42 + (rng() - 0.5) * 12;
      for (let b = 0; b < 7; b++) {
        const ex = 14 + b * 12 + (rng() - 0.5) * 8;
        const ey = 14 + rng() * 28;
        const mx = (cx + ex) * 0.5 + (rng() - 0.5) * 18;
        const my = 46 - rng() * 16;
        const w = (1.6 + rng() * 2.2).toFixed(1);
        branches.push(
          `<path d="M${cx.toFixed(1)} 63 Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}" stroke="${b % 2 === 0 ? baseWood : hiWood}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`
        );
      }
      bodySvg = branches.join('');
    } else {
      // Azalea root / Hornwood trunk
      const tilt = (rng() - 0.5) * 18;
      bodySvg = `
        <g transform="rotate(${tilt.toFixed(1)} 50 45)">
          <path d="M42 63 C44 48, 40 36, 22 20 M45 62 C48 45, 55 31, 78 17 M46 56 C54 46, 67 44, 83 45 M43 53 C34 45, 24 46, 15 51" stroke="${baseWood}" stroke-width="6.2" stroke-linecap="round" fill="none"/>
          <path d="M44 61 C46 47, 53 33, 75 19 M42 60 C43 48, 39 37, 25 22" stroke="${hiWood}" stroke-width="2.1" stroke-opacity="0.7" stroke-linecap="round" fill="none"/>
          <path d="M35 65 C43 58, 52 58, 60 65" stroke="${baseWood}" stroke-width="4.5" stroke-linecap="round" fill="none"/>
        </g>
      `;
    }
  } else {
    // ROCKS
    const isOhko = /松皮|ohko|dragon/.test(text);
    const isLava = /火山|lava/.test(text);
    const isRedLava = /红火山|red/.test(text);
    const isSlate = /千层|slate|layer/.test(text);
    const isPebble = /鹅卵|河|boulder|pebble|river/.test(text);

    const baseCol =
      item.previewColor ||
      (isOhko
        ? '#8b6843'
        : isRedLava
          ? '#6e2c26'
          : isLava
            ? '#33363b'
            : isSlate
              ? '#5d676e'
              : isPebble
                ? '#7a8288'
                : '#5a6b78');
    const hiCol =
      item.accentColor ||
      (isOhko
        ? '#b88f62'
        : isRedLava
          ? '#9e463c'
          : isLava
            ? '#525760'
            : '#8ea3b4');

    if (isPebble) {
      const rx = 24 + rng() * 6;
      const ry = 15 + rng() * 5;
      bodySvg = `
        <ellipse cx="50" cy="46" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${baseCol}" stroke="${hiCol}" stroke-width="1.4"/>
        <ellipse cx="43" cy="39" rx="${(rx * 0.55).toFixed(1)}" ry="${(ry * 0.42).toFixed(1)}" fill="${hiCol}" fill-opacity="0.32"/>
      `;
    } else {
      // Jagged angular polygon silhouette
      const p1x = 16 + rng() * 8;
      const p2x = 28 + rng() * 12;
      const p2y = 22 + rng() * 14;
      const p3x = 46 + rng() * 14;
      const p3y = 13 + rng() * 11;
      const p4x = 68 + rng() * 10;
      const p4y = 24 + rng() * 15;
      const p5x = 81 + rng() * 6;

      let details = '';
      if (isOhko) {
        // Directional honeycomb erosion cavities
        for (let c = 0; c < 7; c++) {
          const hx = 30 + rng() * 38;
          const hy = 28 + rng() * 28;
          details += `<ellipse cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" rx="${(2.2 + rng() * 2.5).toFixed(1)}" ry="${(1.3 + rng() * 1.4).toFixed(1)}" transform="rotate(-24 ${hx.toFixed(1)} ${hy.toFixed(1)})" fill="#2c1d10" fill-opacity="0.72"/>`;
        }
      } else if (isLava) {
        for (let c = 0; c < 11; c++) {
          const hx = 26 + rng() * 46;
          const hy = 26 + rng() * 32;
          details += `<circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="${(1.1 + rng() * 1.8).toFixed(1)}" fill="#141416" fill-opacity="0.7"/>`;
        }
      } else if (isSlate) {
        for (let y = 26; y <= 56; y += 6) {
          details += `<line x1="22" y1="${y}" x2="78" y2="${y + 2}" stroke="#262d33" stroke-width="1.4" stroke-opacity="0.7"/>`;
        }
      } else {
        // Seiryu white calcite quartz veins!
        details = `
          <path d="M${(p2x + 3).toFixed(1)} ${(p2y + 8).toFixed(1)} L${(p3x + 2).toFixed(1)} 42 L${(p4x - 4).toFixed(1)} 56" stroke="#e2e8f0" stroke-width="1.5" stroke-opacity="0.78" fill="none"/>
          <path d="M${(p3x - 2).toFixed(1)} ${(p3y + 6).toFixed(1)} L${(p3x - 10).toFixed(1)} 52" stroke="#f8fafc" stroke-width="1.1" stroke-opacity="0.65" fill="none"/>
        `;
      }

      bodySvg = `
        <polygon points="${p1x.toFixed(1)},62 ${p2x.toFixed(1)},${p2y.toFixed(1)} ${p3x.toFixed(1)},${p3y.toFixed(1)} ${p4x.toFixed(1)},${p4y.toFixed(1)} ${p5x.toFixed(1)},62" fill="${baseCol}" stroke="${hiCol}" stroke-width="1.3" stroke-linejoin="round"/>
        <polygon points="${p3x.toFixed(1)},${p3y.toFixed(1)} ${p4x.toFixed(1)},${p4y.toFixed(1)} ${p5x.toFixed(1)},62 52,62" fill="#000000" fill-opacity="0.18"/>
        ${details}
      `;
    }
  }

  const svg = `<svg viewBox="0 0 100 74" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="50" cy="63" rx="34" ry="4.5" fill="#000000" fill-opacity="0.35"/>
    ${bodySvg}
  </svg>`;

  iconCache.set(key, svg);
  return svg;
}

/**
 * Procedural botanical SVG illustration for 50+ Aquatic Plant Species
 */
export function renderPlantPreviewSvg(plant: PlantSpeciesDef): string {
  const key = `plant:${plant.id}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const rng = makeRng(`${plant.id}:${plant.name}`);
  const cBase = plant.baseColor || '#22c55e';
  const cTop = plant.highLightColor || plant.matureColor || cBase;
  const text = `${plant.id} ${plant.name} ${plant.archetype ?? ''}`.toLowerCase();

  let foliage = '';

  if (/微果草|umbrosum/.test(text)) {
    // Lush dome cushion of slender arching stems with bright emerald paired round leaflets + O2 pearls
    for (let i = 0; i < 11; i++) {
      const sx = 24 + i * 5.2;
      const tx = sx + (i - 5) * 2.1;
      const ty = 32 + Math.abs(i - 5) * 3.2;
      foliage += `<path d="M${sx.toFixed(1)} 64 Q${((sx + tx) * 0.5).toFixed(1)} 48 ${tx.toFixed(1)} ${ty.toFixed(1)}" stroke="${cBase}" stroke-width="1.3" fill="none"/>`;
      for (let n = 0; n < 4; n++) {
        const t = (n + 1) / 4;
        const lx = sx + (tx - sx) * t;
        const ly = 62 - (62 - ty) * t;
        const col = n >= 2 ? cTop : cBase;
        foliage += `
          <circle cx="${(lx - 2.4).toFixed(1)}" cy="${ly.toFixed(1)}" r="2.2" fill="${col}"/>
          <circle cx="${(lx + 2.4).toFixed(1)}" cy="${ly.toFixed(1)}" r="2.2" fill="${col}"/>
        `;
      }
    }
    foliage += `
      <circle cx="38" cy="30" r="1.4" fill="#e0f2fe" fill-opacity="0.9"/>
      <circle cx="52" cy="27" r="1.6" fill="#e0f2fe" fill-opacity="0.92"/>
      <circle cx="63" cy="32" r="1.3" fill="#e0f2fe" fill-opacity="0.88"/>
    `;
  } else if (/宝塔|limnophila/.test(text)) {
    // Wide-open horizontal umbrella whorls + flat star apical rosette
    const cols = [34, 50, 66];
    for (let s = 0; s < cols.length; s++) {
      const sx = cols[s];
      const topY = s === 1 ? 15 : 21;
      foliage += `<line x1="${sx}" y1="64" x2="${sx}" y2="${topY}" stroke="${cBase}" stroke-width="1.8"/>`;
      for (let w = 0; w < 5; w++) {
        const wy = 56 - w * ((56 - topY) / 4);
        const span = 12 - w * 0.8;
        const col = w >= 3 ? cTop : cBase;
        foliage += `
          <line x1="${(sx - span).toFixed(1)}" y1="${wy.toFixed(1)}" x2="${(sx + span).toFixed(1)}" y2="${wy.toFixed(1)}" stroke="${col}" stroke-width="2.1" stroke-linecap="round"/>
          <line x1="${(sx - span * 0.72).toFixed(1)}" y1="${(wy - 1.8).toFixed(1)}" x2="${(sx + span * 0.72).toFixed(1)}" y2="${(wy + 1.8).toFixed(1)}" stroke="${col}" stroke-width="1.4" stroke-linecap="round"/>
        `;
      }
      foliage += `<ellipse cx="${sx}" cy="${topY}" rx="10.5" ry="3.2" fill="${cTop}" fill-opacity="0.9"/>`;
    }
  } else if (/螺旋|corkscrew/.test(text)) {
    // Corkscrew helical ribbons
    for (let i = 0; i < 6; i++) {
      const x = 30 + i * 8;
      const h = 14 + rng() * 12;
      foliage += `<path d="M${x} 64 C${x - 6} 52, ${x + 6} 44, ${x - 5} 32 C${x + 5} 22, ${x - 4} ${h}, ${x + 2} ${h - 4}" stroke="${i % 2 === 0 ? cBase : cTop}" stroke-width="2.6" stroke-linecap="round" fill="none"/>`;
    }
  } else if (/水兰|牛毛|挖耳|草皮|vallisneria|eleocharis|hair|grass|lilaeopsis/.test(text)) {
    // Slender grass / ribbon blades
    const isShort = plant.category === 'foreground';
    const count = isShort ? 18 : 11;
    for (let i = 0; i < count; i++) {
      const x0 = 26 + (i / (count - 1)) * 48;
      const spread = (x0 - 50) * 0.55 + (rng() - 0.5) * 10;
      const topY = isShort ? 36 + rng() * 14 : 11 + rng() * 15;
      foliage += `<path d="M${x0.toFixed(1)} 64 Q${(x0 + spread * 0.4).toFixed(1)} ${((64 + topY) * 0.5).toFixed(1)} ${(x0 + spread).toFixed(1)} ${topY.toFixed(1)}" stroke="${i % 2 === 0 ? cBase : cTop}" stroke-width="${isShort ? 1.8 : 2.8}" stroke-linecap="round" fill="none"/>`;
    }
  } else if (/莫斯|苔|moss|riccia|fissidens|riccardia/.test(text)) {
    // Moss fronds & cushions
    const isFlame = /火焰|flame/.test(text);
    const isWeep = /垂泪|weep/.test(text);
    for (let i = 0; i < 14; i++) {
      const cx = 24 + rng() * 52;
      const cy = isFlame ? 26 + rng() * 34 : isWeep ? 34 + rng() * 28 : 38 + rng() * 22;
      const r = 5 + rng() * 6;
      foliage += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${i % 2 === 0 ? cBase : cTop}" fill-opacity="0.72"/>`;
      if (isFlame) {
        foliage += `<path d="M${cx.toFixed(1)} 63 Q${(cx + (rng() - 0.5) * 10).toFixed(1)} 42 ${cx.toFixed(1)} ${(18 + rng() * 14).toFixed(1)}" stroke="${cTop}" stroke-width="1.8" fill="none"/>`;
      }
    }
  } else if (/辣椒榕|水榕|buce|anubias/.test(text)) {
    // Rhizome + broad glossy ovate / oblong epiphyte blades
    const isPinto = /白玉|pinto/.test(text);
    foliage += `<path d="M26 60 Q50 56 74 61" stroke="#3f6212" stroke-width="3.2" stroke-linecap="round" fill="none"/>`;
    for (let i = 0; i < 7; i++) {
      const bx = 30 + i * 7;
      const lx = bx + (i - 3) * 4.5;
      const ly = 28 + Math.abs(i - 3) * 4 + rng() * 5;
      const rot = (i - 3) * 16;
      const col = isPinto && i % 2 === 1 ? '#e2f5ea' : i % 2 === 0 ? cBase : cTop;
      foliage += `
        <line x1="${bx}" y1="59" x2="${lx.toFixed(1)}" y2="${(ly + 6).toFixed(1)}" stroke="${cBase}" stroke-width="1.5"/>
        <ellipse cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" rx="6.2" ry="10.5" transform="rotate(${rot} ${lx.toFixed(1)} ${ly.toFixed(1)})" fill="${col}" stroke="rgba(255,255,255,0.22)" stroke-width="0.7"/>
      `;
    }
  } else if (/铁皇冠|睡莲|荷|皇冠|椒草|fern|lotus|echinodorus|crypt/.test(text)) {
    // Rosette arching blades or lotus pads
    const isLotus = /睡莲|荷|lotus/.test(text);
    for (let i = 0; i < 7; i++) {
      const ang = -54 + i * 18;
      const rad = (ang * Math.PI) / 180;
      const tx = 50 + Math.sin(rad) * 28;
      const ty = 20 + Math.abs(i - 3) * 5;
      const col = i % 2 === 0 ? cTop : cBase;
      if (isLotus) {
        foliage += `
          <path d="M50 63 Q${((50 + tx) * 0.5).toFixed(1)} 45 ${tx.toFixed(1)} ${(ty + 6).toFixed(1)}" stroke="${cBase}" stroke-width="1.4" fill="none"/>
          <ellipse cx="${tx.toFixed(1)}" cy="${(ty + 4).toFixed(1)}" rx="8.5" ry="5" fill="${col}" fill-opacity="0.9"/>
        `;
      } else {
        foliage += `<path d="M50 63 Q${(50 + Math.sin(rad) * 12).toFixed(1)} 36 ${tx.toFixed(1)} ${ty.toFixed(1)} Q${(50 + Math.sin(rad) * 20).toFixed(1)} 42 50 63 Z" fill="${col}" fill-opacity="0.88"/>`;
      }
    }
  } else if (plant.category === 'foreground') {
    // Creeping carpet tufts (HC / Monte Carlo / Glosso / Hydrocotyle clover)
    for (let i = 0; i < 16; i++) {
      const cx = 18 + rng() * 64;
      const cy = 44 + rng() * 17;
      const r = 3.2 + rng() * 2.5;
      const col = i % 3 === 0 ? cTop : cBase;
      foliage += `
        <ellipse cx="${(cx - 2).toFixed(1)}" cy="${cy.toFixed(1)}" rx="${r.toFixed(1)}" ry="${(r * 0.72).toFixed(1)}" fill="${col}"/>
        <ellipse cx="${(cx + 2.2).toFixed(1)}" cy="${(cy - 1.5).toFixed(1)}" rx="${(r * 0.9).toFixed(1)}" ry="${(r * 0.68).toFixed(1)}" fill="${cTop}" fill-opacity="0.85"/>
      `;
    }
  } else {
    // Stem plants (Rotala, Ludwigia, Alternanthera, Cabomba, Limnophila, Myriophyllum)
    const isFeathery = /松尾|宝塔|菊|羽毛|水芹|cabomba|limnophila|myrio|wallichii/.test(text);
    const stems = [32, 44, 56, 68];
    for (let s = 0; s < stems.length; s++) {
      const sx = stems[s];
      const topX = sx + (s - 1.5) * 4;
      const topY = 13 + (s % 2) * 5;
      foliage += `<path d="M${sx} 64 Q${(sx + topX) * 0.5} 38 ${topX} ${topY}" stroke="${cBase}" stroke-width="1.8" fill="none"/>`;
      for (let n = 0; n < 6; n++) {
        const t = n / 5;
        const ny = 56 - t * (56 - topY - 2);
        const nx = sx + (topX - sx) * t;
        const col = t > 0.45 ? cTop : cBase;
        if (isFeathery) {
          foliage += `<path d="M${(nx - 8).toFixed(1)} ${(ny - 2).toFixed(1)} Q${nx.toFixed(1)} ${(ny + 2).toFixed(1)} ${(nx + 8).toFixed(1)} ${(ny - 2).toFixed(1)}" stroke="${col}" stroke-width="1.6" fill="none"/>`;
        } else {
          foliage += `
            <ellipse cx="${(nx - 5.2).toFixed(1)}" cy="${ny.toFixed(1)}" rx="5.2" ry="2.4" transform="rotate(-22 ${(nx - 5.2).toFixed(1)} ${ny.toFixed(1)})" fill="${col}"/>
            <ellipse cx="${(nx + 5.2).toFixed(1)}" cy="${ny.toFixed(1)}" rx="5.2" ry="2.4" transform="rotate(22 ${(nx + 5.2).toFixed(1)} ${ny.toFixed(1)})" fill="${col}"/>
          `;
        }
      }
    }
  }

  const svg = `<svg viewBox="0 0 100 74" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="50" cy="64" rx="34" ry="4" fill="#1e293b" fill-opacity="0.55"/>
    ${foliage}
  </svg>`;

  iconCache.set(key, svg);
  return svg;
}

/**
 * Procedural anatomical SVG illustration for 60+ Aquatic Creatures (Fish, Shrimp, Crabs, Snails, Frogs)
 */
export function renderFaunaPreviewSvg(sp: FaunaSpeciesDef): string {
  const key = `fauna:${sp.id}`;
  const cached = iconCache.get(key);
  if (cached) return cached;

  const text = `${sp.id} ${sp.name} ${sp.scientificName ?? ''}`.toLowerCase();
  const c1 =
    sp.previewColor ||
    (sp.category === 'shrimp' ? '#ef4444' : sp.category === 'other' ? '#d97706' : '#38bdf8');
  const c2 =
    sp.accentColor ||
    (sp.category === 'shrimp' ? '#fecaca' : sp.category === 'other' ? '#78350f' : '#f43f5e');

  let artwork = '';

  if (sp.category === 'shrimp' || /虾/.test(text) && !/螯虾|cpo|crayfish/.test(text)) {
    const isCrystal = /水晶|crs|cbs/.test(text);
    const bandColor = /黑白|cbs/.test(text) ? '#1e293b' : c1;
    artwork = `
      <!-- Antennae -->
      <path d="M22 25 C12 18, 6 14, 3 12 M22 27 C11 26, 6 28, 3 31" stroke="${c2}" stroke-width="0.9" fill="none" stroke-opacity="0.8"/>
      <!-- Curved Carapace & Segmented Abdomen -->
      <path d="M21 26 C28 17, 45 17, 54 25 C59 29, 61 34, 57 37 L64 41 L55 40 C51 35, 45 31, 35 31 C28 31, 23 29, 21 26 Z" fill="${c1}" stroke="${c2}" stroke-width="0.9"/>
      ${
        isCrystal
          ? `<path d="M31 20 L35 31 M41 20 L44 32 M50 23 L51 34" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round"/>
             <path d="M26 22 L29 30 M36 20 L39 31 M46 21 L48 33" stroke="${bandColor}" stroke-width="2.4" stroke-linecap="round"/>`
          : ''
      }
      <!-- Grazing Legs -->
      <path d="M27 30 L24 38 M32 31 L30 39 M37 31 L36 39 M42 32 L42 39" stroke="${c2}" stroke-width="1" stroke-linecap="round"/>
      <circle cx="24.5" cy="25" r="1.4" fill="#090d14"/>
    `;
  } else if (/蟹|crab/.test(text)) {
    artwork = `
      <!-- Walking Legs -->
      <path d="M28 28 L16 23 L12 31 M28 31 L15 31 L12 38 M29 34 L18 38 L16 43" stroke="${c1}" stroke-width="1.6" stroke-linecap="round" fill="none"/>
      <path d="M52 28 L64 23 L68 31 M52 31 L65 31 L68 38 M51 34 L62 38 L64 43" stroke="${c1}" stroke-width="1.6" stroke-linecap="round" fill="none"/>
      <!-- Carapace -->
      <ellipse cx="40" cy="30" rx="13" ry="9" fill="${c1}" stroke="${c2}" stroke-width="1.2"/>
      <!-- Bright Claws -->
      <path d="M29 24 C22 17, 17 15, 22 13 C26 12, 29 16, 32 22 Z" fill="${c2}"/>
      <path d="M51 24 C58 17, 63 15, 58 13 C54 12, 51 16, 48 22 Z" fill="${c2}"/>
      <circle cx="35" cy="23" r="1.5" fill="#fef08a"/>
      <circle cx="45" cy="23" r="1.5" fill="#fef08a"/>
    `;
  } else if (/螯虾|cpo|crayfish/.test(text)) {
    artwork = `
      <path d="M26 27 C34 22, 49 23, 61 29 L69 25 L67 34 L61 31 C49 34, 34 34, 26 27 Z" fill="${c1}" stroke="${c2}" stroke-width="1"/>
      <path d="M27 25 L14 17 C10 15, 9 20, 15 22 L25 27 M27 29 L14 36 C10 38, 9 33, 15 31 L25 28" fill="${c2}" stroke="${c1}" stroke-width="0.8"/>
      <circle cx="26" cy="26" r="1.3" fill="#090d14"/>
    `;
  } else if (/蛙|frog/.test(text)) {
    artwork = `
      <ellipse cx="40" cy="28" rx="11" ry="8" fill="${c1}" stroke="${c2}" stroke-width="1"/>
      <path d="M32 23 L21 16 M32 33 L21 40 M49 24 L61 15 L66 19 M49 32 L61 41 L66 37" stroke="${c1}" stroke-width="2.2" stroke-linecap="round" fill="none"/>
      <circle cx="31" cy="25" r="1.6" fill="#111827"/>
      <circle cx="31" cy="31" r="1.6" fill="#111827"/>
    `;
  } else if (sp.category === 'other' || /螺|snail/.test(text)) {
    const isRabbit = /兔螺|rabbit/.test(text);
    const isHorned = /角螺|horn/.test(text);
    artwork = isRabbit
      ? `
        <path d="M18 37 Q34 35 48 37" stroke="#eab308" stroke-width="3.5" stroke-linecap="round"/>
        <polygon points="28,34 66,22 34,22" fill="${c1}" stroke="${c2}" stroke-width="1.1"/>
        <path d="M18 36 L11 31 M19 36 L12 37" stroke="#facc15" stroke-width="1.1"/>
      `
      : `
        <path d="M16 37 C26 34, 48 34, 58 37" stroke="#d6d3d1" stroke-width="4" stroke-linecap="round"/>
        <ellipse cx="41" cy="27" rx="13" ry="10" fill="${c1}" stroke="${c2}" stroke-width="1.3"/>
        <path d="M35 20 C39 25, 39 31, 35 35 M42 18 C46 24, 46 31, 42 36 M48 20 C51 25, 51 30, 48 34" stroke="${c2}" stroke-width="1.8" fill="none"/>
        ${isHorned ? `<path d="M35 18 L32 12 M44 17 L45 11 M52 21 L57 16" stroke="${c2}" stroke-width="2" stroke-linecap="round"/>` : ''}
        <path d="M17 35 L11 29 M18 36 L11 35" stroke="#e7e5e4" stroke-width="1.1"/>
      `;
  } else {
    // FISH ARCHETYPES
    const isAngel = /神仙|燕鱼|angel/.test(text) && !/七彩|discus/.test(text);
    const isDiscus = /七彩|discus/.test(text);
    const isBetta = /斗鱼|betta/.test(text);
    const isGuppy = /孔雀|剑尾|guppy|sword/.test(text);
    const isBarb = /虎皮|扯旗|三角|barb|rasbora/.test(text);
    const isBottom = /鼠|精灵|胡子|异型|飞狐|鳅|cory|oto|pleco|loach/.test(text);

    if (isAngel) {
      artwork = `
        <polygon points="36,27 48,5 45,24" fill="${c2}" fill-opacity="0.85"/>
        <polygon points="37,30 49,49 45,32" fill="${c2}" fill-opacity="0.85"/>
        <polygon points="24,28 40,16 52,28 40,40" fill="${c1}" stroke="${c2}" stroke-width="1"/>
        <polygon points="51,28 63,21 60,28 63,35" fill="${c2}" fill-opacity="0.75"/>
        <line x1="35" y1="20" x2="35" y2="36" stroke="#111827" stroke-width="2" stroke-opacity="0.65"/>
        <line x1="43" y1="18" x2="43" y2="38" stroke="#111827" stroke-width="2" stroke-opacity="0.65"/>
        <circle cx="29" cy="27" r="1.6" fill="#090d14"/>
      `;
    } else if (isDiscus) {
      artwork = `
        <circle cx="39" cy="28" r="14" fill="${c1}" stroke="${c2}" stroke-width="1.5"/>
        <path d="M31 18 C36 24, 36 32, 31 38 M38 15 C43 23, 43 33, 38 41 M45 17 C49 24, 49 32, 45 39" stroke="${c2}" stroke-width="1.6" fill="none"/>
        <polygon points="52,28 63,22 61,28 63,34" fill="${c2}" fill-opacity="0.8"/>
        <circle cx="29" cy="26" r="1.7" fill="#ef4444"/>
      `;
    } else if (isBetta || isGuppy) {
      artwork = `
        <!-- Flowing Veil / Mosaic Tail & Dorsal -->
        <path d="M44 26 C54 11, 69 12, 71 27 C70 42, 54 43, 44 30 Z" fill="${c2}" fill-opacity="0.88"/>
        <path d="M32 23 C39 13, 50 13, 51 24" fill="${c2}" fill-opacity="0.72"/>
        <path d="M16 28 C23 21, 38 21, 48 27 C38 34, 23 34, 16 28 Z" fill="${c1}"/>
        <circle cx="22" cy="27" r="1.5" fill="#090d14"/>
      `;
    } else if (isBarb) {
      artwork = `
        <polygon points="35,18 45,11 46,20" fill="${c2}"/>
        <polygon points="52,28 65,19 61,28 65,37" fill="${c2}"/>
        <polygon points="17,28 36,16 54,28 36,40" fill="${c1}"/>
        <path d="M27 21 L27 35 M34 18 L34 38 M41 19 L41 37 M47 23 L47 33" stroke="#111827" stroke-width="2.3" stroke-opacity="0.72"/>
        <circle cx="23" cy="27" r="1.6" fill="#090d14"/>
      `;
    } else if (isBottom) {
      artwork = `
        <path d="M15 33 C20 22, 39 21, 56 31 L67 24 L64 35 L56 33 C39 36, 22 36, 15 33 Z" fill="${c1}" stroke="${c2}" stroke-width="1"/>
        <polygon points="33,24 40,15 43,25" fill="${c2}" fill-opacity="0.85"/>
        <path d="M15 33 L10 36 M16 34 L12 38" stroke="${c2}" stroke-width="1.1" stroke-linecap="round"/>
        <circle cx="22" cy="29" r="1.5" fill="#090d14"/>
      `;
    } else {
      // Sleek Tetra / Danio torpedo body with iridescent neon lateral stripe
      const isRummy = /红鼻|rummy/.test(text);
      const isStriped = /斑马|danio/.test(text);
      artwork = `
        <polygon points="35,22 43,14 45,23" fill="${c2}" fill-opacity="0.75"/>
        <polygon points="54,28 67,20 62,28 67,36" fill="${isRummy ? '#111827' : c2}" fill-opacity="0.85"/>
        <path d="M15 28 C23 20, 42 20, 56 28 C42 36, 23 36, 15 28 Z" fill="${c1}"/>
        ${
          isStriped
            ? `<path d="M21 26 L52 26 M20 30 L51 30" stroke="${c2}" stroke-width="1.5" stroke-opacity="0.85"/>`
            : `<path d="M20 27 Q37 25 53 28" stroke="${c2}" stroke-width="2.6" stroke-linecap="round" fill="none"/>`
        }
        ${isRummy ? `<ellipse cx="18" cy="28" rx="3.5" ry="2.6" fill="#ef4444"/>` : ''}
        <circle cx="22" cy="26.8" r="1.5" fill="#090d14"/>
      `;
    }
  }

  const svg = `<svg viewBox="0 0 80 54" xmlns="http://www.w3.org/2000/svg">
    ${artwork}
  </svg>`;

  iconCache.set(key, svg);
  return svg;
}
