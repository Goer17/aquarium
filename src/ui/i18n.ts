import type {
  FaunaSpeciesDef,
  HardscapeAssetDef,
  PlantSpeciesDef,
  SubstrateDef,
  SubstrateTypeId,
  TankPresetId,
  TankSpec,
} from '../types/aquarium';

export type LanguageId = 'zh' | 'en';

export const LANGUAGE_STORAGE_KEY = 'aquarium_lang';

export function getInitialStoredLanguage(fallback: LanguageId = 'en'): LanguageId {
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (raw === 'en' || raw === 'zh') return raw;
  } catch {
    // Ignore storage access restrictions
  }
  return fallback;
}

export function persistLanguage(lang: LanguageId): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage access restrictions
  }
}

/* ==========================================================================
 * 1. TANK PRESETS & SUBSTRATES ENGLISH LOCALIZATION
 * ======================================================================== */

export const TANK_PRESET_EN: Record<
  TankPresetId,
  { label: string; shortBadge: string; subtitle: string }
> = {
  '15': {
    label: '15cm Nano Cube',
    shortBadge: '15cm',
    subtitle: '15 × 15 × 15 cm Desktop Micro Cube',
  },
  '30': {
    label: '30cm Nano Cube',
    shortBadge: '30cm',
    subtitle: '30 × 30 × 30 cm Classic Nano Cube',
  },
  '80': {
    label: '80cm Standard Tank',
    shortBadge: '80cm',
    subtitle: '80 × 40 × 40 cm Golden-Ratio Nature Aquarium',
  },
  '100': {
    label: '100cm Wide Scape',
    shortBadge: '100cm',
    subtitle: '100 × 45 × 45 cm Wide Ecological Aquascape',
  },
  '160': {
    label: '160cm Flagship Tank',
    shortBadge: '160cm',
    subtitle: '160 × 60 × 60 cm Exhibition Master Tank',
  },
};

export const SUBSTRATE_EN: Record<SubstrateTypeId, { name: string; description: string }> = {
  aqua_soil: {
    name: 'Aqua Soil',
    description: 'Humic-rich dark granular pellets ideal for lush root growth and vibrant coloration.',
  },
  stream_sand: {
    name: 'Stream Sand',
    description: 'Warm natural riverbed mineral sand with mixed grains for authentic biotope scapes.',
  },
  pebbles: {
    name: 'River Pebbles',
    description: 'Multi-toned rounded river pebbles and fine gravel creating rich tactile relief.',
  },
  cosmetic_sand: {
    name: 'Cosmetic Sand',
    description: 'Bright fine silica sand tailored for foreground pathways and shimmering caustics.',
  },
  lava_grit: {
    name: 'Volcanic Grit',
    description: 'Porous dark reddish-black basalt granules offering dramatic contrast and bio-filtration.',
  },
};

/* ==========================================================================
 * 2. HARDSCAPE (34 ASSETS) ENGLISH CATEGORIES & DESCRIPTIONS
 * ======================================================================== */

export const HARDSCAPE_SUBCATEGORY_EN: Record<string, string> = {
  all: 'All',
  青龙石: 'Seiryu',
  松皮石: 'Dragon/Ohko',
  火山石: 'Lava',
  特色石材: 'Specialty',
  杜鹃根: 'Azalea Root',
  '流木/蜘蛛木': 'Driftwood/Spider',
  造景石: 'Aquascape Stone',
  沉木: 'Driftwood',
};

export const HARDSCAPE_DESC_EN: Record<string, string> = {
  seiryu_main_a: 'Sharp angular blue-grey Seiryu focal peak threaded with crisp white calcite veins.',
  seiryu_main_b: 'Broad cliff-face Seiryu parent stone with dramatic diagonal fault strata.',
  seiryu_sub: 'Tilted secondary Seiryu stone with distinct quartz veining to balance main peaks.',
  seiryu_accent: 'Compact angular accent stone for base transitions or aquascape glue bonding.',
  seiryu_flat: 'Low horizontal Seiryu ridge ideal for riverbank terraces and retaining aqua soil.',
  seiryu_peaks: 'Triple-spire Seiryu mountain cluster featuring natural canyon saddles and white veins.',
  ohko_main_peak: 'Warm ochre clay Dragon Stone spire riddled with directional honeycomb cavities.',
  ohko_leaning: '55° overhanging Dragon Stone cliff creating shaded shelter for tetras and crabs.',
  ohko_porous_sub: 'Deeply pitted secondary Ohko stone echoing the directional tilt of the main spire.',
  ohko_rubble: 'Natural honeycomb Ohko rubble cluster for accenting sand borders or gluing crevices.',
  lava_black_main: 'Porous jet-black basalt lava boulder ideal for moss anchoring and beneficial bacteria.',
  lava_red_main: 'Iron-rich rust-red scoria lava peak creating bold warm contrast against green foliage.',
  lava_arch: 'Natural volcanic arch tunnel allowing schooling fish to swim through and shrimp to shelter.',
  lava_companion: 'Compact porous volcanic accent rock great for mounting Anubias or Bucephalandra.',
  layered_slate: 'Horizontally stratified sedimentary slate stacked with weathered geological ledges.',
  river_boulder_large: 'Water-worn smooth river boulder with a natural wet sheen when submerged.',
  river_cobble_group: 'Nested multi-sized rounded stream cobbles for authentic riverbed transitions.',
  cloud_mist_stone: 'Dark alpine stone swirled with milky marble bands reminiscent of mountain mist.',
  petrified_wood_stone: 'Ancient mineralized fossil wood column combining wood-grain rings and amber stone.',
  azalea_giant_crown: 'Gnarled multi-branching Azalea root crown radiating outward as a forest centerpiece.',
  azalea_cliff: 'Cascading cliff-style Azalea root designed to drape down over rock ridges.',
  azalea_mini: 'Compact nano Azalea root branchlet suited for nano cubes or gluing onto larger rocks.',
  azalea_claw: 'Dramatic dragon-claw Azalea root gripping substrate slopes and sheltering benthic fauna.',
  hornwood_main_trunk: 'Thick weathered Hornwood trunk with fibrous grain for bold triangular compositions.',
  hornwood_diagonal: 'Dynamic 40° diagonal Hornwood spear reaching toward the water surface.',
  hornwood_y_fork: 'Natural Y-forked driftwood branch offering generous surface area for epiphytes.',
  hornwood_stump: 'Ancient sunken tree stump adding woodland depth and natural territorial boundaries.',
  spiderwood_agile_a: 'Delicate twisting Spiderwood tendrils weaving agile natural lines across the scape.',
  spiderwood_cluster_b: 'Dense multi-twig Spiderwood thicket creating safe sanctuaries for shrimp and fry.',
  spiderwood_hanging: 'Aerial cascading Spiderwood roots mimicking tropical riverbank roots entering water.',
  spiderwood_twig: 'Fine Spiderwood detail twig for gluing onto rocks or extending branch tips.',
  hollow_shelter_log: 'Hollow bark tunnel log with side knot-hole — prime shelter for Chili Crabs and loaches.',
  arch_driftwood: 'Spanning driftwood arch bridge ideal for draping weeping moss and schooling fish beneath.',
  bonsai_driftwood_tree: 'Hand-crafted bonsai driftwood skeleton with flat canopy pads ready for moss crowns.',
};

/* ==========================================================================
 * 3. AQUATIC PLANTS (54 SPECIES) ENGLISH NAMES
 * ======================================================================== */

export const PLANT_NAME_EN: Record<string, string> = {
  // Foreground (18)
  hc_cuba: 'Dwarf Baby Tears (HC Cuba)',
  monte_carlo: 'Monte Carlo',
  micranthemum_umbrosum: 'Baby Tears (Micranthemum)',
  eleocharis_parvula: 'Dwarf Hairgrass',
  eleocharis_mini: 'Mini Hairgrass',
  hydrocotyle_tripartita: 'Hydrocotyle Tripartita Japan',
  utricularia_graminifolia: 'Utricularia Graminifolia (UG)',
  glossostigma: 'Glossostigma',
  riccia_fluitans: 'Crystalwort (Riccia)',
  christmas_moss: 'Christmas Moss',
  weeping_moss: 'Weeping Moss',
  flame_moss: 'Flame Moss',
  fissidens_fontanus: 'Phoenix Moss (Fissidens)',
  coral_moss: 'Coral Moss (Riccardia)',
  lilaeopsis_brasiliensis: 'Brazilian Micro Sword',
  crypt_parva: 'Cryptocoryne Parva',
  staurogyne_repens: 'Staurogyne Repens',
  marsilea_hirsuta: 'Dwarf Four-Leaf Clover',

  // Midground (19)
  anubias_nana: 'Anubias Nana',
  anubias_petite: 'Anubias Nana Petite',
  anubias_golden: 'Anubias Golden Coin',
  anubias_pinto: 'Anubias Nana Pinto',
  buce_ghost: 'Bucephalandra Ghost',
  buce_brownie: 'Bucephalandra Brownie',
  buce_skeleton_king: 'Bucephalandra Skeleton King',
  buce_silver_powder: 'Bucephalandra Silver Powder',
  java_fern: 'Java Fern',
  java_fern_windelov: 'Windelov Java Fern',
  java_fern_narrow: 'Narrow Leaf Java Fern',
  helanthium_tenellum: 'Pygmy Chain Sword',
  echinodorus_bleheri: 'Amazon Sword',
  crypt_wendtii_red: 'Cryptocoryne Wendtii Red',
  crypt_wendtii_green: 'Cryptocoryne Wendtii Green',
  crypt_bullosa: 'Cryptocoryne Bullosa',
  bacopa_caroliniana: 'Bacopa Caroliniana',
  tiger_lotus: 'Red Tiger Lotus',
  bolbitis_heudelotii: 'African Water Fern (Bolbitis)',

  // Background (18)
  rotala_green: 'Rotala Green',
  rotala_hra: "Rotala H'ra",
  rotala_orange_juice: 'Rotala Orange Juice',
  rotala_colorata: 'Rotala Colorata',
  alternanthera_reineckii: 'Scarlet Temple (AR)',
  alternanthera_mini: 'Alternanthera Reineckii Mini',
  ceratopteris_thalictroides: 'Water Sprite',
  limnophila_sessiliflora: 'Asian Marshweed (Limnophila)',
  vallisneria_spiralis: 'Straight Vallisneria',
  vallisneria_corkscrew: 'Corkscrew Vallisneria',
  rotala_macrandra: 'Giant Red Rotala (Macrandra)',
  ludwigia_repens_rubin: 'Ludwigia Rubin',
  rotala_wallichii: 'Green Pine-Needle Rotala',
  rotala_wallichii_red: 'Red Rotala Vietnam',
  ludwigia_pantanal: 'Ludwigia Pantanal',
  cabomba_aquatica: 'Green Cabomba',
  myriophyllum_mattogrossense: 'Red-Stem Milfoil (Myriophyllum)',
  proserpinaca_palustris: 'Mermaid Weed',
};

/* ==========================================================================
 * 4. AQUATIC FAUNA (69 SPECIES) ENGLISH NAMES & HABIT TAGS
 * ======================================================================== */

export const FAUNA_NAME_EN: Record<string, { name: string; habitTags: string[] }> = {
  // Tetras (12)
  cardinal_tetra: { name: 'Cardinal Tetra', habitTags: ['Shade Lover', 'Tight School'] },
  neon_tetra: { name: 'Neon Tetra', habitTags: ['Classic Schooling'] },
  black_neon_tetra: { name: 'Black Neon Tetra', habitTags: ['Mid-Water School'] },
  green_neon_tetra: { name: 'Green Neon Tetra', habitTags: ['Tight Shade School'] },
  rummy_nose: { name: 'Rummy-Nose Tetra', habitTags: ['Synchronized School'] },
  emperor_tetra: { name: 'Emperor Tetra', habitTags: ['Regal Mid-Cruise'] },
  blue_king_tetra: { name: 'Blue King Tetra', habitTags: ['Iridescent School'] },
  ember_tetra: { name: 'Ember Tetra', habitTags: ['Plant-Weaving School'] },
  lemon_tetra: { name: 'Lemon Tetra', habitTags: ['Translucent School'] },
  glass_fish: { name: 'Indian Glassfish', habitTags: ['Crystal Translucent'] },
  penguin_tetra: { name: 'Penguin Tetra', habitTags: ['Oblique Upper School'] },
  rosy_tetra: { name: 'Rosy Tetra', habitTags: ['High-Fin Display'] },

  // Danios, Barbs & Rasboras (11)
  zebra_danio: { name: 'Zebra Danio', habitTags: ['Active Upper-Mid'] },
  leopard_danio: { name: 'Leopard Danio', habitTags: ['Spotted Swift Cruise'] },
  longfin_zebra_danio: { name: 'Longfin Zebra Danio', habitTags: ['Flowing Veil Fins'] },
  pink_danio: { name: 'Coral Pink Danio', habitTags: ['Brisk Upper Swimmer'] },
  celestial_pearl_danio: { name: 'Celestial Pearl Danio (CPD)', habitTags: ['Galaxy Nano Shoal'] },
  white_cloud_minnow: { name: 'White Cloud Mountain Minnow', habitTags: ['Stream Current Shoal'] },
  tiger_barb: { name: 'Tiger Barb', habitTags: ['School & Playful Chase'] },
  green_tiger_barb: { name: 'Green Tiger Barb', habitTags: ['Emerald Shoal Chase'] },
  albino_tiger_barb: { name: 'Albino Tiger Barb', habitTags: ['Gold-Bar Shoal Chase'] },
  harlequin_rasbora: { name: 'Harlequin Rasbora', habitTags: ['Copper Wedge School'] },
  espei_rasbora: { name: 'Lambchop Rasbora (Espei)', habitTags: ['Tight Copper School'] },

  // Livebearers, Bettas, Gouramis & Cichlids (14)
  guppy: { name: 'Red Tuxedo Guppy', habitTags: ['Upper Fantail Cruise'] },
  blue_grass_guppy: { name: 'Blue Grass Guppy', habitTags: ['Mosaic Fantail'] },
  golden_guppy: { name: '24K Golden Guppy', habitTags: ['Golden Upper Swimmer'] },
  red_swordtail: { name: 'Red Swordtail', habitTags: ['Sleek Sword Caudal'] },
  red_mickey_platy: { name: 'Red Mickey Mouse Platy', habitTags: ['Peaceful Grazer'] },
  black_molly: { name: 'Black Velvet Molly', habitTags: ['Surface Film Grazer'] },
  silver_molly: { name: 'Silver Sailfin Molly', habitTags: ['Platinum Sailfin'] },
  betta_red_halfmoon: { name: 'Red Halfmoon Betta', habitTags: ['180° Halfmoon Display'] },
  betta_royal_blue: { name: 'Royal Blue Betta', habitTags: ['Sapphire Flowing Fins'] },
  pearl_gourami: { name: 'Pearl Gourami', habitTags: ['Graceful Feeler Rays'] },
  neon_dwarf_gourami: { name: 'Neon Blue Dwarf Gourami', habitTags: ['Calm Plant Explorer'] },
  koi_angelfish: { name: 'Koi Angelfish', habitTags: ['Majestic Veil Cruise'] },
  turquoise_discus: { name: 'Turquoise Discus', habitTags: ['Regal Mid-Water King'] },
  electric_blue_ram: { name: 'German Blue Ram', habitTags: ['Lower-Mid Jewel Cichlid'] },

  // Corydoras, Plecos & Algae Eaters (9)
  otocinclus: { name: 'Otocinclus Catfish', habitTags: ['Glass & Leaf Algaevore'] },
  panda_cory: { name: 'Panda Corydoras', habitTags: ['Benthic Sand Sifter'] },
  bronze_cory: { name: 'Bronze Corydoras', habitTags: ['Bottom Shoal Forager'] },
  green_laser_cory: { name: 'Green Laser Corydoras', habitTags: ['Neon Stripe Sifter'] },
  julii_cory: { name: 'Julii Corydoras', habitTags: ['Spotted Bottom Shoal'] },
  golden_bristlenose_pleco: { name: 'Blue-Eye Lemon Bristlenose', habitTags: ['Driftwood Algaevore'] },
  siamese_algae_eater: { name: 'Siamese Algae Eater (SAE)', habitTags: ['Brush Algae Grazer'] },
  golden_algae_eater: { name: 'Golden Algae Eater', habitTags: ['Active Sucker Grazer'] },
  kuhli_loach: { name: 'Kuhli Loach', habitTags: ['Crevice Eel Forager'] },

  // Ornamental Shrimp (11)
  black_shrimp: { name: 'Wild Black Neocaridina', habitTags: ['Perch Graze', 'Startle Dart'] },
  fire_red_shrimp: { name: 'Fire Red Shrimp', habitTags: ['Crimson Shell', 'Startle Dart'] },
  cherry_shrimp: { name: 'Red Cherry Shrimp', habitTags: ['Moss Grazer', 'Algae Crew'] },
  yellow_golden_shrimp: { name: 'Golden Back Yellow Shrimp', habitTags: ['Perch & Graze'] },
  blue_velvet_shrimp: { name: 'Blue Dream Velvet Shrimp', habitTags: ['Sapphire Shell', 'Perch'] },
  sunkist_orange_shrimp: { name: 'Sunkist Orange Shrimp', habitTags: ['Amber Shell', 'Startle Dart'] },
  rili_shrimp: { name: 'Red Rili Shrimp', habitTags: ['Clear-Band Carapace'] },
  green_jade_shrimp: { name: 'Green Jade Shrimp', habitTags: ['Foliage Grazer'] },
  crystal_red_shrimp: { name: 'Crystal Red Shrimp (CRS)', habitTags: ['Red-White Porcelain'] },
  crystal_black_shrimp: { name: 'Crystal Black Shrimp (CBS)', habitTags: ['Panda Bee Carapace'] },
  amano_shrimp: { name: 'Amano Algae Shrimp', habitTags: ['Hair-Algae Champion'] },

  // Crabs, Crayfish, Snails & Frog (12)
  chili_crab: { name: 'Chili Micro Crab', habitTags: ['Benthic Crawl', 'Crevice Hider'] },
  thai_micro_crab: { name: 'Thai Micro Spider Crab', habitTags: ['Fully Aquatic Micro Crab'] },
  vampire_crab: { name: 'Violet Vampire Crab', habitTags: ['Rock Cave Prowler'] },
  cpo_dwarf_crayfish: { name: 'Orange Dwarf Crayfish (CPO)', habitTags: ['Bright Claws', 'Bottom Patrol'] },
  zebra_snail: { name: 'Zebra Nerite Snail', habitTags: ['Glass & Rock Algaevore'] },
  onion_nerite_snail: { name: 'Red Onion Nerite Snail', habitTags: ['Spotted Shell', 'Glass Crawl'] },
  horned_nerite_snail: { name: 'Horned Bumblebee Nerite', habitTags: ['Horned Shell', 'Detail Cleaner'] },
  abalone_nerite_snail: { name: 'Abalone Limpet Nerite', habitTags: ['Flat Strong Glass Grip'] },
  ramshorn_snail: { name: 'Ruby Ramshorn Snail', habitTags: ['Spiral Shell', 'Glass & Rock'] },
  golden_snail: { name: 'Golden Mystery Snail', habitTags: ['Ivory Shell', 'Gentle Glider'] },
  orange_rabbit_snail: { name: 'Orange Posso Rabbit Snail', habitTags: ['Turret Shell', 'Sand Rover'] },
  african_dwarf_frog: { name: 'African Dwarf Frog', habitTags: ['Frog Kick', 'Canopy Hover'] },
};

/* ==========================================================================
 * 5. NAME & METADATA LOOKUP HELPERS (Safe Fallbacks + Reverse CN->EN Lookup)
 * ======================================================================== */

function humanizeId(id: string): string {
  return id
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function getTankPresetDisplay(
  spec: TankSpec,
  lang: LanguageId
): { label: string; shortBadge: string; subtitle: string } {
  if (lang === 'zh') {
    return { label: spec.label, shortBadge: spec.label, subtitle: spec.subtitle };
  }
  return (
    TANK_PRESET_EN[spec.id] ?? {
      label: `${spec.id}cm Tank`,
      shortBadge: `${spec.id}cm`,
      subtitle: `${spec.dimensionsCm.length} × ${spec.dimensionsCm.width} × ${spec.dimensionsCm.height} cm Glass Tank`,
    }
  );
}

export function getSubstrateDisplay(
  sub: SubstrateDef,
  lang: LanguageId
): { name: string; description: string } {
  if (lang === 'zh') {
    return { name: sub.name, description: sub.description };
  }
  return (
    SUBSTRATE_EN[sub.id] ?? {
      name: humanizeId(sub.id),
      description: sub.description,
    }
  );
}

export function getHardscapeDisplay(
  item: HardscapeAssetDef,
  lang: LanguageId
): { name: string; subcategory: string; description: string } {
  if (lang === 'zh') {
    return {
      name: item.name,
      subcategory: item.subcategory || (item.category === 'rock' ? '造景石' : '沉木'),
      description: item.description || item.name,
    };
  }
  const name = item.enName || humanizeId(item.id);
  const subKey = item.subcategory || (item.category === 'rock' ? '造景石' : '沉木');
  const subcategory =
    HARDSCAPE_SUBCATEGORY_EN[subKey] ||
    (item.category === 'rock' ? 'Aquascape Stone' : item.category === 'driftwood' ? 'Driftwood' : 'Custom 3D');
  const description = HARDSCAPE_DESC_EN[item.id] || name;
  return { name, subcategory, description };
}

export function getPlantDisplay(
  plant: PlantSpeciesDef,
  lang: LanguageId
): { name: string; tooltip: string } {
  if (lang === 'zh') {
    return {
      name: plant.name,
      tooltip: plant.description || `${plant.name} ${plant.scientificName ?? ''}`.trim(),
    };
  }
  const name = PLANT_NAME_EN[plant.id] || plant.scientificName || humanizeId(plant.id);
  const sci = plant.scientificName ? ` (${plant.scientificName})` : '';
  return {
    name,
    tooltip: `${name}${sci}`,
  };
}

export function getFaunaDisplay(
  sp: FaunaSpeciesDef,
  lang: LanguageId
): { name: string; habitTags: string[]; tooltip: string } {
  if (lang === 'zh') {
    const tags = (sp.habitTag || '')
      .split(/[·、,/|]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sp.prefersShade && !tags.some((t) => t.includes('弱光'))) {
      tags.push('喜弱光林荫');
    }
    return {
      name: sp.name,
      habitTags: tags,
      tooltip: sp.description || sp.name,
    };
  }
  const entry = FAUNA_NAME_EN[sp.id];
  const name = entry?.name || sp.scientificName || humanizeId(sp.id);
  const tags = entry ? [...entry.habitTags] : ['Aquatic Fauna'];
  if (sp.prefersShade && !tags.some((t) => /shade/i.test(t))) {
    tags.push('Shade Lover');
  }
  const sci = sp.scientificName ? `${name} — ${sp.scientificName}` : name;
  return { name, habitTags: tags, tooltip: sci };
}

/**
 * Resolve localized item name from catalogs (by ID or by matching Chinese/English name)
 */
export function resolveLocalizedItemName(
  lang: LanguageId,
  opts: {
    id?: string | null;
    rawLabel?: string | null;
    hardscapeCatalog?: HardscapeAssetDef[];
    plantCatalog?: PlantSpeciesDef[];
    faunaCatalog?: FaunaSpeciesDef[];
  }
): string {
  const { id, rawLabel, hardscapeCatalog = [], plantCatalog = [], faunaCatalog = [] } = opts;

  if (id) {
    const h = hardscapeCatalog.find((x) => x.id === id);
    if (h) return getHardscapeDisplay(h, lang).name;
    const p = plantCatalog.find((x) => x.id === id);
    if (p) return getPlantDisplay(p, lang).name;
    const f = faunaCatalog.find((x) => x.id === id);
    if (f) return getFaunaDisplay(f, lang).name;
  }

  if (rawLabel) {
    for (const h of hardscapeCatalog) {
      if (h.name === rawLabel || h.enName === rawLabel) return getHardscapeDisplay(h, lang).name;
    }
    for (const p of plantCatalog) {
      const en = PLANT_NAME_EN[p.id];
      if (p.name === rawLabel || en === rawLabel) return getPlantDisplay(p, lang).name;
    }
    for (const f of faunaCatalog) {
      const en = FAUNA_NAME_EN[f.id]?.name;
      if (f.name === rawLabel || en === rawLabel) return getFaunaDisplay(f, lang).name;
    }
    if (lang === 'en' && /自定义|模型/.test(rawLabel)) {
      return rawLabel.replace(/自定义硬景模型|自定义模型/g, 'Custom 3D Model');
    }
    return rawLabel;
  }

  return '';
}

const SPOTLIGHT_NAMED_MAP: Array<{ zh: string; en: string }> = [
  { zh: '主景暖阳射灯', en: 'Warm Focal Spotlight' },
  { zh: '副景冷光射灯', en: 'Cool Accent Spotlight' },
];

export function localizeSpotlightName(rawName: string | undefined, idx: number, lang: LanguageId): string {
  const trimmed = rawName?.trim();
  if (!trimmed) {
    return lang === 'en' ? `Accent Spotlight #${idx + 1}` : `造景射灯 #${idx + 1}`;
  }
  for (const pair of SPOTLIGHT_NAMED_MAP) {
    if (trimmed === pair.zh || trimmed.toLowerCase() === pair.en.toLowerCase()) {
      return lang === 'en' ? pair.en : pair.zh;
    }
  }
  const m = trimmed.match(/^(?:造景射灯|聚光射灯|射灯|(?:Accent\s+|Focal\s+)?Spotlight)\s*#?\s*(\d+)$/i);
  if (m) {
    return lang === 'en' ? `Accent Spotlight #${m[1]}` : `造景射灯 #${m[1]}`;
  }
  if (lang === 'en' && /[\u4e00-\u9fff]/.test(trimmed)) {
    return `Accent Spotlight #${idx + 1}`;
  }
  return trimmed;
}

/* ==========================================================================
 * 6. UI STRINGS TABLE (100% BILINGUAL COVERAGE)
 * ======================================================================== */

export const UI_STRINGS = {
  zh: {
    docTitle: 'Aquarium',
    brandTitle: 'Aquarium',
    brandShort: 'Aquarium',
    brandSub: 'NATURE AQUARIUM STUDIO',
    modeAria: '模式切换',
    scapeMode: '造景',
    scapeModeTip: '自由造景编辑与地形塑形模式',
    viewMode: '观赏',
    viewModeTip: '纯净无遮挡生态观赏模式',
    waterBtnTip: '一键平滑注水 / 排空水体，激活水面波纹、焦散与丁达尔光束',
    waterFill: '注水',
    waterFilling: '注水',
    waterDraining: '排水',
    waterDrain: '排水',
    timeTip: '选择水草生长加速倍率',
    timeRunningTip: '点击关闭水草生长',
    timeLabel: '生长',
    timeRunningLabel: (spd: number) => `${Math.round(spd)}x 生长中`,
    timeOff: '关',
    growthOpt2x: '2x 慢速生长',
    growthOpt5x: '5x 标准生长',
    growthOpt10x: '10x 快速生长',
    growthOpt20x: '20x 极速生长',
    camMenuLabel: '视角',
    camMenuTip: '切换鱼缸预设机位或进入全屏沉浸观赏',
    sceneMenuLabel: '场景',
    sceneMenuTip: '示范草缸、保存/导入存档、清空鱼缸与语言设置',
    libraryBtnLabel: '造景库',
    libraryBtnTip: '打开 / 收起右侧造景素材与灯光控制面板',
    menuLangLabel: '界面语言',
    advOpticsTitle: '高级光影与水体参数',
    statShortHard: '石',
    statShortPlant: '草',
    statShortFauna: '鱼',
    camAria: '预设机位',
    camFront: '正视',
    camFrontTip: '正视主观赏面 (Front)',
    camTop: '俯视',
    camTopTip: '俯视造景构图 (Top)',
    camIso: '45° 赏景',
    camIsoTip: '45° 经典黄金赏景视角 (45° Scenic)',
    showcase: '示范草缸',
    showcaseTip: '一键生成大师级自然水草造景示范缸',
    reset: '清空重造',
    resetTip: '清空硬景、水草与生物重新造景',
    saveArchive: '保存存档',
    saveArchiveTip: '导出当前鱼缸造景、灯光与生物为存档文件 (.aquascape.json)',
    importArchive: '导入存档',
    importArchiveTip: '导入本地鱼缸造景与生物存档文件 (.aquascape.json)，也可直接将文件拖入窗口',
    immersive: '沉浸观赏',
    immersiveTip: '隐藏全部 UI 界面进入纯净全屏沉浸观赏 (Esc 恢复)',
    exitImmersive: '退出沉浸观赏 (Esc)',
    langSwitchTip: '切换系统界面语言 (简体中文 / English)',

    // Telemetry
    statFpsTip: '实时渲染帧率',
    statTankTip: '当前鱼缸规格',
    statHard: '硬景',
    statPlant: '水草',
    statFauna: '生物',
    statWater: '水位',
    statGrowth: '生长',
    statGrowthUnit: (d: string) => `${d}天`,
    statGrowthTip: '累计生态生长模拟周期',

    // Bottom Dock & Sub-bars
    viewPillLabel: '注水生态观赏中',
    backToScape: '切回造景工具栏',
    toolMove: '移动',
    toolMoveTip: '选择与平移移动物体 (快捷键 W)',
    toolRotate: '旋转',
    toolRotateTip: '旋转选中硬景或水草角度 (快捷键 E)',
    toolScale: '缩放',
    toolScaleTip: '等比缩放选中硬景或水草尺寸 (快捷键 R)',
    toolShovel: '铲子',
    toolShovelTip: '铲子底砂塑形：拖拽抬高、压低或抹平底床坡度 (快捷键 S)',
    toolScissors: '剪刀',
    toolScissorsTip: '水草剪刀：点击或横扫修剪中景草与后景草高度 (快捷键 C)',
    toolGlue: '造景胶',
    toolGlueTip: '造景胶：将莫斯、水榕、辣椒榕或小石块粘合固定在石头/沉木表面 (快捷键 G)',
    toolDelete: '删除',
    toolDeleteTip: '删除当前选中对象或切换点击删除模式 (Delete)',
    toolUndo: '撤销',
    toolUndoTip: '撤销上一步造景操作 (Ctrl/Cmd + Z)',
    toolRedo: '重做',
    toolRedoTip: '重做造景操作 (Ctrl/Cmd + Shift + Z)',

    shovelBarTitle: '铲子地形塑形',
    shovelRaise: '抬高',
    shovelLower: '压低',
    shovelSmooth: '抹平',
    scissorsBarTitle: '水草剪刀',
    scissorsStep: '阶梯修剪',
    scissorsStepTip: '每次点击或横扫按比例修短约 25–28%',
    scissorsLow: '矮修 35%',
    scissorsMid: '中修 55%',
    scissorsLight: '轻修 75%',
    scissorsRadius: '范围',
    brushRadius: '笔刷半径',
    brushStrength: '力度',
    slopeBack: '前低后高坡度',
    slopeBackTip: '经典前低后高景深坡度',
    slopeIsland: '中央岛式',
    slopeIslandTip: '中央岛式隆起构图',
    slopeTriangle: '三角黄金坡度',
    slopeFlat: '抚平',
    slopeFlatFull: '抚平底床',
    slopeFlatTip: '抚平全部底砂',

    glueBannerPrompt: '造景胶：点击水草或小石块粘合固定在石头/沉木表面',
    glueActivePrefix: '当前粘合：',
    glueNoneSelected: '未选定（请从下方或水草/硬景栏点选附生水草或小添石）',

    placingPrefix: '正在放置：',
    placingMulti: (n: number) => `丛植密种 (${n}株/次)`,
    placingSingle: '点击缸内位置摆放',
    placingHint: '右键或 Esc 退出放置',
    cancelPlace: '取消放置',
    cancelOpLabel: '取消',
    cancelOpTip: '取消当前工具或选中状态 (右键)',
    closeSheetTip: '收起面板',
    selectedPrefix: '当前选中：',

    // Right Drawer & Tabs
    drawerHandle: '面板',
    drawerHandleTip: '收起 / 展开右侧造景物品栏',
    tabTank: '鱼缸',
    tabSubstrate: '底砂',
    tabHardscape: '硬景',
    tabPlants: '水草',
    tabFauna: '生物',
    tabLighting: '灯光',

    // Tab 1: Tank & Language & Backdrop & Archive
    langSectionTitle: '界面语言',
    langSectionMeta: '',
    tankSectionTitle: '鱼缸尺寸',
    tankSectionMeta: '',
    backdropTitle: '鱼缸背板',
    backdropMeta: '',
    backdropClear: '透明',
    backdropBlack: '纯黑',
    backdropCustom: '背景图',
    archiveTitle: '场景存档 (.aquascape.json)',
    archiveDesc: '',
    archiveExportBtn: '保存存档',
    archiveImportBtn: '导入存档',
    archiveTip: '支持将 .aquascape.json 拖入窗口直接还原',

    // Tab 2: Substrate
    subSectionTitle: '底砂材质',
    subSectionMeta: (n: number) => `${n} 款`,
    subActiveBadge: '当前',
    slopeSectionTitle: '地形预设',
    slopeBackShort: '前低后高',
    slopeIslandShort: '中央岛',
    slopeTriangleShort: '三角坡',
    slopeFlatShort: '平整',
    slopeIslandFull: '中央岛',
    shovelSectionTitle: '手工塑形',
    shovelBtnActive: '铲子塑形中（拖拽底床）',
    shovelBtnIdle: '启用铲子工具',
    shovelRadiusLabel: '半径',
    shovelStrengthLabel: '力度',

    // Tab 3: Hardscape
    gltfTitle: '+ 导入 .glb / .gltf 模型',
    gltfDesc: '',
    gltfTip: '上传本地 .glb 或 .gltf 3D 硬景模型并自动创建物理碰撞',
    hardSectionTitle: '石材与沉木',
    hardCountMeta: (n: number) => `${n}`,
    hardSearchPlaceholder: '搜索青龙石、松皮石、杜鹃根、莫斯树...',
    clearSearchTip: '清除搜索',
    hardEmpty: '未找到匹配的硬景素材',
    hardGlueBadge: '可粘',
    hardQuickDrop: '置入',
    hardQuickDropTip: '直接置入鱼缸中央',
    hardSizeLabels: {
      xl: '主峰巨石/主木',
      large: '大型骨架',
      medium: '中型副石/枝',
      small: '小型添石/细枝',
    } as Record<string, string>,

    // Tab 4: Plants
    plantSectionTitle: '水草图鉴',
    speciesCountMeta: (n: number) => `${n}`,
    plantFg: '前景',
    plantMg: '中景',
    plantBg: '后景',
    plantSearchPlaceholder: '搜索矮珍珠、莫斯、辣椒榕、宫廷...',
    plantSingle: '单株',
    plantSingleTip: '每次点击精细栽种 1 丛',
    plantMulti: (_n: number) => '丛植',
    plantMultiTip: '每次点击自然随机成片栽种 5 丛，适合快速铺草坪',
    plantGlueBtn: '造景胶',
    plantGlueBtnTip: '开启造景胶将附生水草粘在沉木与石头上',
    plantEmpty: '未找到匹配的水草品种',
    epiphyteBadge: '附生',
    plantQuickGlue: '胶粘',
    plantQuickGlueTip: '使用造景胶直接粘附到沉木或石头上',
    plantHeight: (cm: number) => `株高 ~${cm}cm`,
    lightDemand: {
      low: '弱光耐阴',
      medium: '中光易养',
      high: '强光发色',
    } as Record<string, string>,

    // Tab 5: Fauna
    faunaDryHint: '尚未注水，注水后鱼虾即可畅游',
    faunaPopTitle: (n: number) => `缸内生物 (${n})`,
    faunaClearBtn: '清空',
    faunaRemoveSpTip: '移除该物种',
    faunaActiveSummary: (n: number) => `共 ${n} 只生物在缸内游动`,
    faunaEmptyPopHint: '点击下方 +1 / +5 投放鱼虾螺蟹',
    faunaSectionTitle: '水生生物',
    faunaSearchPlaceholder: '搜索宝莲灯、虎皮、孔雀、水晶虾、螺蟹...',
    faunaFilters: {
      all: '全部',
      tetra: '灯鱼',
      danio_barb: '斑马/虎皮',
      livebearer_cichlid: '孔雀/神仙',
      bottom_algae: '鼠鱼/除藻',
      shrimp: '观赏虾',
      other: '蟹/螺/奇趣',
    },
    faunaEmpty: '未找到匹配的水生生物',
    faunaInTankBadge: (n: number) => `×${n}`,
    faunaSpawn1: '+1',
    faunaSpawn5Fish: '+5',
    faunaSpawn5Other: '+5',

    // Tab 6: Lighting & Atmosphere
    mainLightTitle: '水草主灯 (WRGB)',
    mainLightPowerTip: '主灯电源开关',
    presetNoon: '6500K 正午',
    presetWrgb: 'WRGB 增艳',
    presetSunset: '夕阳暖光',
    presetNight: '静谧蓝夜',
    mlHeight: '灯架高度',
    mlIntensity: '亮度',
    mlKelvin: '色温',
    mlTint: '色调',
    spotSectionTitle: (n: number) => `聚光射灯 (${n})`,
    addSpotBtn: '添加射灯',
    spotEmpty: '点击上方按钮添加局部聚光射灯',
    spotToggleTip: '射灯开关',
    spotDelete: '删除',
    spotAimX: '横向落点 X',
    spotAimZ: '景深落点 Z',
    spotCone: '光束范围',
    spotIntensity: '强度',
    spotColor: '颜色',
    atmTitle: '水体光学氛围',
    atmCaustics: '水面焦散',
    atmTyndall: '丁达尔光',
    atmFlow: '水流摇曳',

    // Toasts
    toastCustomBackdrop: (name: string) => `已载入自定义背板图：${name}`,
    toastImportGltf: (name: string) => `正在导入 3D 硬景模型：${name}`,
    toastCancelPlace: '已取消物品放置',
    toastCancelAction: '已取消操作',
    toastSpeedOn: (spd: number) => `已开启 ${spd}x 水草生长（再次点击即可关闭）`,
    toastSpeedOff: '已关闭水草生长',
    toastShowcase: '已载入自然水草示范造景缸',
    toastReset: '已清空鱼缸，可重新开始造景',
    toastExportMissing: '存档导出功能尚未接入',
    toastExportFail: '导出存档失败，请重试',
    toastImportMissing: '存档导入功能尚未接入',
    toastBadFileType: (name: string) => `不支持的文件类型：${name}（请选择 .aquascape.json）`,
    toastImportCorrupt: '导入存档失败：文件已损坏或格式不正确',
    toastSlopeApplied: '已应用底床坡度预设',
    toastTankSwitched: (label: string) => `已切换至 ${label}`,
    toastGlueArmed: (name: string) => `造景胶已选定「${name}」，请点击石头或沉木表面粘附`,
    toastFaunaCleared: '已清空鱼缸内全部生物',
    toastLangSwitched: '界面语言已切换为简体中文',
  },

  en: {
    docTitle: 'Aquarium',
    brandTitle: 'Aquarium',
    brandShort: 'Aquarium',
    brandSub: 'NATURE AQUARIUM STUDIO',
    modeAria: 'Mode Switch',
    scapeMode: 'Scape',
    scapeModeTip: 'Free aquascaping & terrain sculpting mode',
    viewMode: 'View',
    viewModeTip: 'Pure unobstructed aquarium viewing mode',
    waterBtnTip: 'Smoothly fill or drain water to activate ripples, caustics & Tyndall rays',
    waterFill: 'Fill',
    waterFilling: 'Filling',
    waterDraining: 'Draining',
    waterDrain: 'Drain',
    timeTip: 'Choose plant growth speed multiplier',
    timeRunningTip: 'Click to stop plant growth',
    timeLabel: 'Growth',
    timeRunningLabel: (spd: number) => `${Math.round(spd)}x Growing`,
    timeOff: 'Off',
    growthOpt2x: '2x Slow',
    growthOpt5x: '5x Normal',
    growthOpt10x: '10x Fast',
    growthOpt20x: '20x Turbo',
    camMenuLabel: 'Camera',
    camMenuTip: 'Switch camera presets or enter fullscreen immersive view',
    sceneMenuLabel: 'Menu',
    sceneMenuTip: 'Load showcase, save/import archive, reset tank & language',
    libraryBtnLabel: 'Library',
    libraryBtnTip: 'Toggle aquascape asset library & lighting panel',
    menuLangLabel: 'Language',
    advOpticsTitle: 'Advanced Fixture & Water Optics',
    statShortHard: 'Scape',
    statShortPlant: 'Plants',
    statShortFauna: 'Fauna',
    camAria: 'Camera Presets',
    camFront: 'Front',
    camFrontTip: 'Front Viewing Glass (Front)',
    camTop: 'Top',
    camTopTip: 'Top-Down Layout View (Top)',
    camIso: '45° View',
    camIsoTip: '45° Golden Scenic Angle (45° Scenic)',
    showcase: 'Showcase',
    showcaseTip: 'Load a curated Nature Aquarium showcase layout',
    reset: 'Reset',
    resetTip: 'Clear all hardscape, plants, and fauna to start fresh',
    saveArchive: 'Save',
    saveArchiveTip: 'Export current aquascape, lighting & fauna to a save file (.aquascape.json)',
    importArchive: 'Import',
    importArchiveTip: 'Import a local aquascape & fauna file (.aquascape.json) — or drag & drop onto window',
    immersive: 'Immersive',
    immersiveTip: 'Hide all UI panels for pure fullscreen viewing (Esc to restore)',
    exitImmersive: 'Exit Immersive (Esc)',
    langSwitchTip: 'Switch System Language (简体中文 / English)',

    // Telemetry
    statFpsTip: 'Live rendering frame rate',
    statTankTip: 'Active tank size preset',
    statHard: 'Hardscape',
    statPlant: 'Plants',
    statFauna: 'Fauna',
    statWater: 'Water',
    statGrowth: 'Day',
    statGrowthUnit: (d: string) => d,
    statGrowthTip: 'Simulated ecological plant growth days',

    // Bottom Dock & Sub-bars
    viewPillLabel: 'Live Aquarium View',
    backToScape: 'Back to Scape Tools',
    toolMove: 'Move',
    toolMoveTip: 'Select & translate placed objects (Shortcut W)',
    toolRotate: 'Rotate',
    toolRotateTip: 'Rotate selected hardscape or plant (Shortcut E)',
    toolScale: 'Scale',
    toolScaleTip: 'Uniformly scale selected hardscape or plant (Shortcut R)',
    toolShovel: 'Shovel',
    toolShovelTip: 'Sculpt substrate terrain: drag to raise, lower, or smooth slopes (Shortcut S)',
    toolScissors: 'Scissors',
    toolScissorsTip: 'Aquascape Scissors: click or sweep to trim midground & background plant heights (Shortcut C)',
    toolGlue: 'Glue',
    toolGlueTip: 'Aquascape Glue: bond moss, Anubias, Bucephalandra, or accent stones onto hardscape (Shortcut G)',
    toolDelete: 'Delete',
    toolDeleteTip: 'Delete currently selected object or toggle click-to-delete tool (Delete)',
    toolUndo: 'Undo',
    toolUndoTip: 'Undo last aquascaping action (Ctrl/Cmd + Z)',
    toolRedo: 'Redo',
    toolRedoTip: 'Redo aquascaping action (Ctrl/Cmd + Shift + Z)',

    shovelBarTitle: 'Shovel Sculpting',
    shovelRaise: 'Raise',
    shovelLower: 'Lower',
    shovelSmooth: 'Smooth',
    scissorsBarTitle: 'Scissors',
    scissorsStep: 'Step Trim',
    scissorsStepTip: 'Trim height down ~25–28% per pass',
    scissorsLow: 'Low 35%',
    scissorsMid: 'Mid 55%',
    scissorsLight: 'Light 75%',
    scissorsRadius: 'Radius',
    brushRadius: 'Radius',
    brushStrength: 'Strength',
    slopeBack: 'Back Slope',
    slopeBackTip: 'Classic front-low back-high depth slope',
    slopeIsland: 'Island',
    slopeIslandTip: 'Central island mound layout',
    slopeTriangle: 'Triangle Slope',
    slopeFlat: 'Flatten',
    slopeFlatFull: 'Flatten Bed',
    slopeFlatTip: 'Level entire substrate bed',

    glueBannerPrompt: 'Glue: Click epiphyte plants or accent stones to bond onto rocks/driftwood',
    glueActivePrefix: 'Active: ',
    glueNoneSelected: 'None selected (pick an epiphyte or accent stone below)',

    placingPrefix: 'Placing: ',
    placingMulti: (n: number) => `Brush (${n} clumps)`,
    placingSingle: 'Click inside tank to place',
    placingHint: 'Right-click or Esc to cancel',
    cancelPlace: 'Cancel',
    cancelOpLabel: 'Cancel',
    cancelOpTip: 'Cancel active tool or selection (Right-click)',
    closeSheetTip: 'Close panel',
    selectedPrefix: 'Selected: ',

    // Right Drawer & Tabs
    drawerHandle: 'Panel',
    drawerHandleTip: 'Collapse / Expand studio panel',
    tabTank: 'Tank',
    tabSubstrate: 'Soil',
    tabHardscape: 'Scape',
    tabPlants: 'Plants',
    tabFauna: 'Fauna',
    tabLighting: 'Lights',

    // Tab 1: Tank & Language & Backdrop & Archive
    langSectionTitle: 'Language',
    langSectionMeta: '',
    tankSectionTitle: 'Tank Size',
    tankSectionMeta: '',
    backdropTitle: 'Backdrop',
    backdropMeta: '',
    backdropClear: 'Clear',
    backdropBlack: 'Black',
    backdropCustom: 'Image',
    archiveTitle: 'Scene File (.aquascape.json)',
    archiveDesc: '',
    archiveExportBtn: 'Save File',
    archiveImportBtn: 'Import File',
    archiveTip: 'Drag & drop .aquascape.json onto window anytime',

    // Tab 2: Substrate
    subSectionTitle: 'Substrate Material',
    subSectionMeta: (n: number) => `${n}`,
    subActiveBadge: 'Active',
    slopeSectionTitle: 'Slope Presets',
    slopeBackShort: 'Back Slope',
    slopeIslandShort: 'Island',
    slopeTriangleShort: 'Triangle',
    slopeFlatShort: 'Flatten',
    slopeIslandFull: 'Island',
    shovelSectionTitle: 'Shovel Sculpting',
    shovelBtnActive: 'Shovel Active (Drag bed)',
    shovelBtnIdle: 'Activate Shovel Tool',
    shovelRadiusLabel: 'Radius',
    shovelStrengthLabel: 'Strength',

    // Tab 3: Hardscape
    gltfTitle: '+ Import .glb / .gltf Model',
    gltfDesc: '',
    gltfTip: 'Upload a local .glb or .gltf 3D hardscape model with physics colliders',
    hardSectionTitle: 'Stones & Driftwood',
    hardCountMeta: (n: number) => `${n}`,
    hardSearchPlaceholder: 'Search Seiryu, Ohko, Azalea, Bonsai...',
    clearSearchTip: 'Clear search',
    hardEmpty: 'No matching hardscape found',
    hardGlueBadge: 'Glue',
    hardQuickDrop: 'Drop',
    hardQuickDropTip: 'Drop directly into tank center',
    hardSizeLabels: {
      xl: 'XL Focal Piece',
      large: 'Large Frame',
      medium: 'Medium Secondary',
      small: 'Small Accent',
    } as Record<string, string>,

    // Tab 4: Plants
    plantSectionTitle: 'Aquatic Plants',
    speciesCountMeta: (n: number) => `${n}`,
    plantFg: 'Foreground',
    plantMg: 'Midground',
    plantBg: 'Background',
    plantSearchPlaceholder: 'Search Monte Carlo, Moss, Buce, Rotala...',
    plantSingle: 'Single',
    plantSingleTip: 'Plant 1 clump precisely per click',
    plantMulti: (_n: number) => 'Brush',
    plantMultiTip: 'Plant 5 randomized clumps per click for fast carpeting',
    plantGlueBtn: 'Glue',
    plantGlueBtnTip: 'Use Aquascape Glue to attach epiphytes onto wood & rocks',
    plantEmpty: 'No matching plants found',
    epiphyteBadge: 'Glue',
    plantQuickGlue: 'Glue',
    plantQuickGlueTip: 'Bond directly onto driftwood or rock surface',
    plantHeight: (cm: number) => `H ~${cm}cm`,
    lightDemand: {
      low: 'Low Light',
      medium: 'Med Light',
      high: 'High Light',
    } as Record<string, string>,

    // Tab 5: Fauna
    faunaDryHint: 'Tank is dry — fill water to swim',
    faunaPopTitle: (n: number) => `In Tank (${n})`,
    faunaClearBtn: 'Clear',
    faunaRemoveSpTip: 'Remove species',
    faunaActiveSummary: (n: number) => `${n} creatures swimming in tank`,
    faunaEmptyPopHint: 'Click +1 / +5 below to add fauna',
    faunaSectionTitle: 'Aquatic Fauna',
    faunaSearchPlaceholder: 'Search Tetra, Barb, Guppy, Shrimp, Snail...',
    faunaFilters: {
      all: 'All',
      tetra: 'Tetras',
      danio_barb: 'Danios/Barbs',
      livebearer_cichlid: 'Guppies/Cichlids',
      bottom_algae: 'Bottom/Algae',
      shrimp: 'Shrimp',
      other: 'Crabs/Snails',
    },
    faunaEmpty: 'No matching fauna found',
    faunaInTankBadge: (n: number) => `×${n}`,
    faunaSpawn1: '+1',
    faunaSpawn5Fish: '+5',
    faunaSpawn5Other: '+5',

    // Tab 6: Lighting & Atmosphere
    mainLightTitle: 'Main WRGB Light',
    mainLightPowerTip: 'Main Light Power Switch',
    presetNoon: '6500K Noon',
    presetWrgb: 'Vivid WRGB',
    presetSunset: 'Warm Sunset',
    presetNight: 'Moonlight',
    mlHeight: 'Fixture Height',
    mlIntensity: 'Brightness',
    mlKelvin: 'Color Temp',
    mlTint: 'Spectrum Tint',
    spotSectionTitle: (n: number) => `Spotlights (${n})`,
    addSpotBtn: 'Add',
    spotEmpty: 'Click "+ Add" for focused Tyndall beams',
    spotToggleTip: 'Spotlight Power',
    spotDelete: 'Delete',
    spotAimX: 'Aim X',
    spotAimZ: 'Aim Z',
    spotCone: 'Cone Angle',
    spotIntensity: 'Intensity',
    spotColor: 'Color',
    atmTitle: 'Water Optics',
    atmCaustics: 'Caustics',
    atmTyndall: 'Tyndall Rays',
    atmFlow: 'Water Flow',

    // Toasts
    toastCustomBackdrop: (name: string) => `Custom backdrop loaded: ${name}`,
    toastImportGltf: (name: string) => `Importing 3D hardscape model: ${name}`,
    toastCancelPlace: 'Placement cancelled',
    toastCancelAction: 'Action cancelled',
    toastSpeedOn: (spd: number) => `${spd}x growth active (click again to stop)`,
    toastSpeedOff: 'Plant growth stopped',
    toastShowcase: 'Nature Aquarium showcase loaded',
    toastReset: 'Tank cleared and ready for a new scape',
    toastExportMissing: 'Save export handler is not connected',
    toastExportFail: 'Failed to export save file. Please try again.',
    toastImportMissing: 'Save import handler is not connected',
    toastBadFileType: (name: string) => `Unsupported file type: ${name} (choose .aquascape.json)`,
    toastImportCorrupt: 'Failed to import save: file is corrupted or invalid format',
    toastSlopeApplied: 'Terrain slope preset applied',
    toastTankSwitched: (label: string) => `Switched to ${label}`,
    toastGlueArmed: (name: string) => `Glue armed with "${name}" — click a rock or driftwood surface`,
    toastFaunaCleared: 'All fauna cleared from the aquarium',
    toastLangSwitched: 'Language switched to English',
  },
} as const;
