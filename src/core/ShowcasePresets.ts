import * as THREE from 'three';
import type {
  FaunaSpeciesDef,
  GlueAnchor,
  HardscapeAssetDef,
  LanguageId,
  PlacedHardscape,
  PlantSpeciesDef,
  SubstrateTypeId,
  TankPresetId,
} from '../types/aquarium';
import type { ShowcaseDeps } from './ShowcaseBuilder';

export type ShowcasePresetId =
  | 'nature_valley'
  | 'iwagumi_peaks'
  | 'dragon_canyon'
  | 'volcanic_arch'
  | 'bonsai_forest'
  | 'amazon_biotope'
  | 'dutch_garden'
  | 'nano_zen_cube';

export interface ShowcasePresetText {
  name: string;
  subtitle: string;
  tags: [string, string];
}

export interface ShowcasePresetMeta {
  id: ShowcasePresetId;
  tankPresetId: TankPresetId;
  substrateId: SubstrateTypeId;
  backdropMode: 'black' | 'transparent';
  lightingMood: string;
  thumbnail: string;
  accentColor: string;
  i18n: Record<LanguageId, ShowcasePresetText>;
}

export interface ShowcaseModalStrings {
  title: string;
  subtitle: string;
  loadBtn: string;
  activeBadge: string;
  closeLabel: string;
}

export const SHOWCASE_MODAL_TEXT: Record<LanguageId, ShowcaseModalStrings> = {
  en: {
    title: 'Showcase Aquascape Gallery',
    subtitle: 'Choose from 8 curated aquascapes spanning all 5 tank sizes (15–160 cm) and substrates',
    loadBtn: 'Load Aquascape',
    activeBadge: 'Active',
    closeLabel: 'Close',
  },
  zh: {
    title: '示范草缸灵感库',
    subtitle: '精选 8 款涵盖 15–160 cm 全尺寸与五种底床的大师级生态造景，一键加载体验',
    loadBtn: '加载造景',
    activeBadge: '当前',
    closeLabel: '关闭',
  },
  'zh-TW': {
    title: '示範水草缸靈感庫',
    subtitle: '精選 8 款涵蓋 15–160 cm 全規格與五種底床的大師級生態造景，一鍵載入體驗',
    loadBtn: '載入造景',
    activeBadge: '目前',
    closeLabel: '關閉',
  },
  ja: {
    title: 'レイアウト水景ギャラリー',
    subtitle: '15〜160cmの全5サイズ・5種底床を網羅した8つの本格ネイチャーアクアリウム',
    loadBtn: 'この水景を開く',
    activeBadge: '選択中',
    closeLabel: '閉じる',
  },
  ko: {
    title: '프리셋 수초항 갤러리',
    subtitle: '15~160cm 전 규격과 5가지 바닥재를 아우르는 8가지 마스터 아쿠아스케이프',
    loadBtn: '레이아웃 불러오기',
    activeBadge: '적용 중',
    closeLabel: '닫기',
  },
  es: {
    title: 'Galería de Acuarios de Muestra',
    subtitle: 'Elige entre 8 montajes curados en los 5 tamaños (15–160 cm) y sustratos',
    loadBtn: 'Cargar Montaje',
    activeBadge: 'Activo',
    closeLabel: 'Cerrar',
  },
  de: {
    title: 'Aquascape-Vorlagengalerie',
    subtitle: '8 kuratierte Layouts über alle 5 Beckenmaße (15–160 cm) und Bodengrundarten',
    loadBtn: 'Layout laden',
    activeBadge: 'Aktiv',
    closeLabel: 'Schließen',
  },
  fr: {
    title: 'Galerie d’Aquascapes Modèles',
    subtitle: '8 décors sélectionnés couvrant les 5 formats de cuve (15–160 cm) et 5 substrats',
    loadBtn: 'Charger le décor',
    activeBadge: 'Actif',
    closeLabel: 'Fermer',
  },
};

export const SHOWCASE_PRESETS: readonly ShowcasePresetMeta[] = [
  {
    id: 'nature_valley',
    tankPresetId: '80',
    substrateId: 'aqua_soil',
    backdropMode: 'black',
    lightingMood: '6800K Crisp WRGB + Warm Valley Spot',
    thumbnail: 'thumbnails/presets/nature_valley.webp',
    accentColor: '#38bdf8',
    i18n: {
      en: {
        name: 'Nature Valley',
        subtitle: 'Classic 80cm twin-island Seiryu stone & Azalea root valley with vibrant red stems',
        tags: ['80cm', 'Nature'],
      },
      zh: {
        name: '自然风双岛峡谷',
        subtitle: '80cm 经典青龙石与杜鹃根双岛构图，搭配红宫廷、虎斑睡莲与灯鱼群游',
        tags: ['80cm', '自然风'],
      },
      'zh-TW': {
        name: '自然風雙島峽谷',
        subtitle: '80cm 經典青龍石與杜鵑根雙島構圖，搭配血紅宮廷、紅虎斑睡蓮與燈魚群游',
        tags: ['80cm', '自然風'],
      },
      ja: {
        name: 'ネイチャー渓谷',
        subtitle: '80cm水槽に龍王石と流木の凹型構図、赤系有茎草とカージナルテトラが舞う王道水景',
        tags: ['80cm', 'ネイチャー'],
      },
      ko: {
        name: '네이처 쌍섬 계곡',
        subtitle: '80cm 청룡석과 유목 쌍섬 레이아웃, 붉은 후경수초와 카디널 테트라 군영',
        tags: ['80cm', '네이처'],
      },
      es: {
        name: 'Valle Natural',
        subtitle: 'Clásico 80cm de doble isla con roca Seiryu, raíz Azalea y tallos rojos',
        tags: ['80cm', 'Natural'],
      },
      de: {
        name: 'Naturtal-Aquascape',
        subtitle: 'Klassisches 80cm Doppelinsel-Tal mit Seiryu-Stein, Wurzelholz und roten Stängeln',
        tags: ['80cm', 'Nature'],
      },
      fr: {
        name: 'Vallée Naturelle',
        subtitle: 'Classique 80cm en double îlot de roches Seiryu, racines et massifs rouges',
        tags: ['80cm', 'Nature'],
      },
    },
  },
  {
    id: 'iwagumi_peaks',
    tankPresetId: '80',
    substrateId: 'aqua_soil',
    backdropMode: 'transparent',
    lightingMood: '7500K ADA Daylight + Oyaishi Accent Spot',
    thumbnail: 'thumbnails/presets/iwagumi_peaks.webp',
    accentColor: '#94a3b8',
    i18n: {
      en: {
        name: 'Iwagumi Peaks',
        subtitle: 'Minimalist 80cm Seiryu stone triad rising from a sweeping HC Cuba emerald meadow',
        tags: ['80cm', 'Iwagumi'],
      },
      zh: {
        name: '极简石景三尊峰',
        subtitle: '80cm 经典 ADA 三尊青龙石群峰，搭配漫坡迷你矮珍珠草坪与红鼻剪刀紧群',
        tags: ['80cm', '石景'],
      },
      'zh-TW': {
        name: '極簡石景三尊峰',
        subtitle: '80cm 經典 ADA 三尊青龍石群峰，搭配黑土漫坡迷你矮珍珠草皮與紅鼻剪刀',
        tags: ['80cm', '石景'],
      },
      ja: {
        name: '岩組・三尊石峰',
        subtitle: '80cm水槽に龍王石の三尊石組とキューバパールグラスの草原が映える静謐な水景',
        tags: ['80cm', '岩組'],
      },
      ko: {
        name: '이와구미 석조 봉우리',
        subtitle: '80cm 소일 언덕 위 삼존 청룡석과 쿠바펄 잔디, 러미노즈 테트라 군영',
        tags: ['80cm', '이와구미'],
      },
      es: {
        name: 'Cumbres Iwagumi',
        subtitle: 'Minimalista 80cm con tríada de roca Seiryu sobre pradera de HC Cuba y tetras',
        tags: ['80cm', 'Iwagumi'],
      },
      de: {
        name: 'Iwagumi-Gipfel',
        subtitle: 'Minimalistisches 80cm Seiryu-Steinlayout mit sattem HC-Cuba-Bodendecker',
        tags: ['80cm', 'Iwagumi'],
      },
      fr: {
        name: 'Pics Iwagumi',
        subtitle: 'Épuré 80cm en roches Seiryu sur prairie de HC Cuba et banc de Nez-Rouges',
        tags: ['80cm', 'Iwagumi'],
      },
    },
  },
  {
    id: 'dragon_canyon',
    tankPresetId: '100',
    substrateId: 'stream_sand',
    backdropMode: 'black',
    lightingMood: '6000K Golden Sun + Dual Canyon Spots',
    thumbnail: 'thumbnails/presets/dragon_canyon.webp',
    accentColor: '#d99b52',
    i18n: {
      en: {
        name: 'Dragon Canyon',
        subtitle: '100cm sculpted Ohko dragon stone gorge framing a sunlit stream sand valley',
        tags: ['100cm', 'Ohko Stone'],
      },
      zh: {
        name: '松皮石大峡谷',
        subtitle: '100cm 蜂窝松皮石峭壁夹峙溪流沙谷，点缀辣椒榕、椒草与金光双射灯',
        tags: ['100cm', '松皮石'],
      },
      'zh-TW': {
        name: '松皮石大峽谷',
        subtitle: '100cm 多孔松皮石峭壁夾峙溪流沙谷，點綴辣椒榕、椒草與暖陽雙射燈',
        tags: ['100cm', '松皮石'],
      },
      ja: {
        name: '黄虎石の渓谷',
        subtitle: '100cm水槽に黄虎石の断崖と化粧砂の渓流、ブセファランドラとクリプトが彩る峡谷',
        tags: ['100cm', '黄虎石'],
      },
      ko: {
        name: '황호석 대협곡',
        subtitle: '100cm 웅장한 황호석 협곡과 계류사 계곡, 부세파란드라와 크립토코리네 조화',
        tags: ['100cm', '황호석'],
      },
      es: {
        name: 'Cañón Dragón',
        subtitle: 'Garganta de 100cm en roca Ohko sobre arena de río con Bucephalandra y Crypts',
        tags: ['100cm', 'Roca Ohko'],
      },
      de: {
        name: 'Drachenstein-Canyon',
        subtitle: '100cm Ohko-Drachensteinschlucht mit Flusssand-Tal, Bucephalandra & Crypts',
        tags: ['100cm', 'Drachenstein'],
      },
      fr: {
        name: 'Canyon Dragon',
        subtitle: 'Gorge de 100cm en roches Ohko sur sable de rivière, Bucephalandra et Crypts',
        tags: ['100cm', 'Roche Ohko'],
      },
    },
  },
  {
    id: 'volcanic_arch',
    tankPresetId: '80',
    substrateId: 'lava_grit',
    backdropMode: 'black',
    lightingMood: 'Vivid WRGB + Dramatic Arch Keystone Spot',
    thumbnail: 'thumbnails/presets/volcanic_arch.webp',
    accentColor: '#f87171',
    i18n: {
      en: {
        name: 'Volcanic Arch',
        subtitle: '80cm dark lava basalt arch crowned in Flame Moss with blazing red stem flora',
        tags: ['80cm', 'Lava Rock'],
      },
      zh: {
        name: '炽焰火山石拱门',
        subtitle: '80cm 黑红火山岩拱桥与火山砂底床，烈焰莫斯、血心兰与洞下辣椒蟹相映成趣',
        tags: ['80cm', '火山岩'],
      },
      'zh-TW': {
        name: '熾焰火山石拱門',
        subtitle: '80cm 黑紅火山岩拱橋搭配火山砂底床，火焰莫斯、血心蘭與拱下辣椒蟹生機盎然',
        tags: ['80cm', '火山岩'],
      },
      ja: {
        name: '溶岩石のアーチ',
        subtitle: '80cm溶岩砂にそびえる溶岩石アーチ、フレームモスと深紅の有茎草・カニの隠れ家',
        tags: ['80cm', '溶岩石'],
      },
      ko: {
        name: '화산석 아치 협곡',
        subtitle: '80cm 화산사 위 화산석 아치와 플레임 모스, 강렬한 적색 수초와 칠리크랩',
        tags: ['80cm', '화산석'],
      },
      es: {
        name: 'Arco Volcánico',
        subtitle: 'Arco de 80cm en roca volcánica con musgo llama, tallos carmesí y cangrejos',
        tags: ['80cm', 'Volcánico'],
      },
      de: {
        name: 'Vulkanbogen',
        subtitle: '80cm Lavastein-Bogen auf Vulkangrus mit Flammenmoos, roten Stängeln & Krabben',
        tags: ['80cm', 'Lavastein'],
      },
      fr: {
        name: 'Arche Volcanique',
        subtitle: 'Arche de 80cm en lave basaltique, mousse flamme, plantes rouges et crabes',
        tags: ['80cm', 'Volcanique'],
      },
    },
  },
  {
    id: 'bonsai_forest',
    tankPresetId: '30',
    substrateId: 'cosmetic_sand',
    backdropMode: 'transparent',
    lightingMood: '7000K Pure Gallery + Canopy Sunbeam',
    thumbnail: 'thumbnails/presets/bonsai_forest.webp',
    accentColor: '#34d399',
    i18n: {
      en: {
        name: 'Bonsai Forest Cube',
        subtitle: '30cm fairytale nano cube with a moss-crowned bonsai tree over bright cosmetic sand',
        tags: ['30cm', 'Bonsai Tree'],
      },
      zh: {
        name: '莫斯盆景树纳米方缸',
        subtitle: '30cm 精致纳米方缸，洁白化妆沙上矗立莫斯古树，蓝丝绒虾与火翅金钻环绕',
        tags: ['30cm', '莫斯树'],
      },
      'zh-TW': {
        name: '莫斯盆景樹奈米方缸',
        subtitle: '30cm 精緻奈米方缸，細白化妝沙上矗立莫斯古樹，藍絲絨蝦與銀河斑馬環繞',
        tags: ['30cm', '莫斯樹'],
      },
      ja: {
        name: '盆栽モスツリー30',
        subtitle: '30cmキューブの白い化粧砂に佇むモス盆栽ツリー、ハナビとブルーシュリンプの童話水景',
        tags: ['30cm', '盆栽流木'],
      },
      ko: {
        name: '분재 모스 트리 큐브',
        subtitle: '30cm 나노 큐브의 밝은 화장사 위 모스 분재 나무와 블루벨벳 새우',
        tags: ['30cm', '모스 트리'],
      },
      es: {
        name: 'Bosque Bonsái 30',
        subtitle: 'Cubo nano de 30cm con árbol bonsái de musgo sobre arena cosmética blanca',
        tags: ['30cm', 'Bonsái'],
      },
      de: {
        name: 'Bonsai-Nano-Würfel',
        subtitle: '30cm Nano-Cube mit moosgekröntem Bonsai-Baum über hellem Quarzsand',
        tags: ['30cm', 'Bonsai'],
      },
      fr: {
        name: 'Forêt Bonsaï 30',
        subtitle: 'Nano-cube 30cm avec arbre bonsaï couvert de mousse sur sable cosmétique clair',
        tags: ['30cm', 'Bonsaï'],
      },
    },
  },
  {
    id: 'amazon_biotope',
    tankPresetId: '160',
    substrateId: 'pebbles',
    backdropMode: 'black',
    lightingMood: '4800K Warm Amber Biotope + Dual Canopy Rays',
    thumbnail: 'thumbnails/presets/amazon_biotope.webp',
    accentColor: '#f59e0b',
    i18n: {
      en: {
        name: 'Amazon River Biotope',
        subtitle: '160cm flagship blackwater riverbed with giant roots, river pebbles, Angelfish & Discus',
        tags: ['160cm', 'Biotope'],
      },
      zh: {
        name: '亚马逊旗舰原生巨缸',
        subtitle: '160cm 展览级鹅卵石河床与巨型垂根沉木，暖阳丁达尔下神仙、七彩与鼠鱼共游',
        tags: ['160cm', '原生缸'],
      },
      'zh-TW': {
        name: '亞馬遜旗艦原生巨缸',
        subtitle: '160cm 展覽級鵝卵石河床與巨型垂根沉木，暖陽丁達爾下神仙、七彩與鼠魚共游',
        tags: ['160cm', '原生缸'],
      },
      ja: {
        name: 'アマゾン原生巨水槽',
        subtitle: '160cm旗艦水槽に巨木流木と川砂利、暖色の木漏れ日にエンゼルとディスカスが舞う',
        tags: ['160cm', 'ビオトープ'],
      },
      ko: {
        name: '아마존 대형 비오톱',
        subtitle: '160cm 플래그십 강자갈 하상과 거대 유목, 엔젤피쉬·디스커스·코리도라스 생태계',
        tags: ['160cm', '비오톱'],
      },
      es: {
        name: 'Biotopo Amazónico',
        subtitle: 'Acuario insignia de 160cm con raíces gigantes, cantos rodados, escalares y discos',
        tags: ['160cm', 'Biotopo'],
      },
      de: {
        name: 'Amazonas-Biotop 160',
        subtitle: '160cm Flaggschiff-Flussbiotop mit Riesenwurzeln, Flusskiesel, Skalaren & Diskus',
        tags: ['160cm', 'Biotop'],
      },
      fr: {
        name: 'Biotope Amazonien',
        subtitle: 'Cuve amirale 160cm à racines géantes, galets de rivière, scalaires et discus',
        tags: ['160cm', 'Biotope'],
      },
    },
  },
  {
    id: 'dutch_garden',
    tankPresetId: '100',
    substrateId: 'aqua_soil',
    backdropMode: 'black',
    lightingMood: '7200K High-PAR Vivid WRGB + Dual Street Spots',
    thumbnail: 'thumbnails/presets/dutch_garden.webp',
    accentColor: '#fb7185',
    i18n: {
      en: {
        name: 'Dutch Botanical Garden',
        subtitle: '100cm color-blocked Dutch plant streets contrasting scarlet, orange & lime stem tiers',
        tags: ['100cm', 'Dutch Style'],
      },
      zh: {
        name: '荷兰式缤纷草缸花园',
        subtitle: '100cm 经典荷兰街景阶梯色块构图，血心兰、橙红宫廷与宝塔草层次分明',
        tags: ['100cm', '荷兰景'],
      },
      'zh-TW': {
        name: '荷蘭式繽紛草缸花園',
        subtitle: '100cm 經典荷蘭街景階梯色塊構圖，血心蘭、橙色宮廷與寶塔草色彩對比鮮明',
        tags: ['100cm', '荷蘭景'],
      },
      ja: {
        name: 'ダッチ・ボタニカル園',
        subtitle: '100cm水槽に赤・橙・翠の有茎草を階段状に配した華麗なダッチアクアリウム',
        tags: ['100cm', 'ダッチ式'],
      },
      ko: {
        name: '더치 보태니컬 가든',
        subtitle: '100cm 계단식 수초 거리 구도, 선명한 적색·오렌지·연두빛 수초의 색채 대비',
        tags: ['100cm', '더치 스타일'],
      },
      es: {
        name: 'Jardín Holandés',
        subtitle: '100cm de calles botánicas holandesas en terrazas de tallos rojos, naranjas y lima',
        tags: ['100cm', 'Holandés'],
      },
      de: {
        name: 'Holländischer Garten',
        subtitle: '100cm Pflanzenstraßen im Holland-Stil mit kräftigen Rot-, Orange- & Grüntönen',
        tags: ['100cm', 'Holland-Stil'],
      },
      fr: {
        name: 'Jardin Hollandais',
        subtitle: '100cm de rues végétales hollandaises en terrasses pourpres, orangées et émeraude',
        tags: ['100cm', 'Hollandais'],
      },
    },
  },
  {
    id: 'nano_zen_cube',
    tankPresetId: '15',
    substrateId: 'aqua_soil',
    backdropMode: 'transparent',
    lightingMood: '6800K Crisp Studio + Focused Nano Spot',
    thumbnail: 'thumbnails/presets/nano_zen_cube.webp',
    accentColor: '#a78bfa',
    i18n: {
      en: {
        name: 'Micro Zen Cube',
        subtitle: '15cm intimate desktop micro-cube with Cloud Mist stone, Fissidens moss & Crystal Shrimp',
        tags: ['15cm', 'Micro Cube'],
      },
      zh: {
        name: '掌心禅意微景方缸',
        subtitle: '15cm 桌面微景超白方缸，云雾石、迷你杜鹃根、凤尾苔与红白水晶虾雅致共生',
        tags: ['15cm', '微景方缸'],
      },
      'zh-TW': {
        name: '掌心禪意微景方缸',
        subtitle: '15cm 桌面微景超白方缸，雲霧石、迷你杜鵑根、鳳尾苔與紅白水晶蝦雅緻共生',
        tags: ['15cm', '微景方缸'],
      },
      ja: {
        name: '卓上禅ミニキューブ',
        subtitle: '15cm極小キューブに雲霧石・ミニ流木・ウォーターフェザーとレッドビーシュリンプ',
        tags: ['15cm', '超小型'],
      },
      ko: {
        name: '마이크로 젠 큐브',
        subtitle: '15cm 데스크톱 초미니 큐브, 운무석·피시덴스 모스와 CRS 새우의 고요한 풍경',
        tags: ['15cm', '마이크로'],
      },
      es: {
        name: 'Micro Cubo Zen',
        subtitle: 'Micro cubo de 15cm de escritorio con piedra niebla, musgo Fissidens y gambas CRS',
        tags: ['15cm', 'Micro 15'],
      },
      de: {
        name: 'Mikro-Zen-Würfel',
        subtitle: '15cm Schreibtisch-Mikrocube mit Wolkenstein, Fissidens-Moos & Crystal Red Garnelen',
        tags: ['15cm', 'Mikro 15'],
      },
      fr: {
        name: 'Micro Cube Zen',
        subtitle: 'Micro-cube de bureau 15cm avec pierre brume, mousse Fissidens et crevettes CRS',
        tags: ['15cm', 'Micro 15'],
      },
    },
  },
] as const;

export function getShowcasePresetMeta(id: ShowcasePresetId): ShowcasePresetMeta {
  return SHOWCASE_PRESETS.find((p) => p.id === id) ?? SHOWCASE_PRESETS[0];
}

export function getShowcasePresetText(
  id: ShowcasePresetId,
  lang: LanguageId
): ShowcasePresetText {
  const meta = getShowcasePresetMeta(id);
  return meta.i18n[lang] ?? meta.i18n.en;
}

/* ============================================================================
 * Placement Helper Contract (compatible with ShowcaseBuilder.ts helpers)
 * ========================================================================== */

export interface SurfaceGlueSpotResult {
  worldPoint: THREE.Vector3;
  worldNormal: THREE.Vector3;
  anchor: GlueAnchor;
  bestRotY: number;
}

export interface ShowcaseScatterOptions {
  maturityMin?: number;
  maturityMax?: number;
  domePeakNx?: number;
  domePeakNz?: number;
  trimRange?: [number, number];
  scaleBoost?: number;
  /** Optional explicit density override (e.g. for 15cm micro cube or 160cm flagship 60 FPS cap) */
  densityOverride?: number;
}

export interface ShowcasePlacementHelpers {
  pickHardscape: (
    catalog: HardscapeAssetDef[],
    keywords: string[],
    fallbackCategory?: 'rock' | 'driftwood',
    fallbackIndex?: number
  ) => HardscapeAssetDef | undefined;
  pickPlant: (
    catalog: PlantSpeciesDef[],
    keywords: string[],
    category: 'foreground' | 'midground' | 'background',
    mustGlue?: boolean,
    fallbackIndex?: number
  ) => PlantSpeciesDef | undefined;
  pickFauna: (
    catalog: FaunaSpeciesDef[],
    keywords: string[],
    fallbackCategory?: 'fish' | 'shrimp' | 'other'
  ) => FaunaSpeciesDef | undefined;
  sampleSurfaceGlueSpot: (
    placed: PlacedHardscape,
    dirOffset: THREE.Vector3,
    allMeshes: THREE.Object3D[],
    supportRadius?: number,
    canopyRadius?: number
  ) => SurfaceGlueSpotResult | null;
  has3DHardscapeClearance: (
    wx: number,
    wy: number,
    wz: number,
    canopyRadius: number,
    canopyHeight: number,
    placedRocksAndWoods: PlacedHardscape[],
    hardscapeMeshes: THREE.Object3D[],
    hardscapeBoxes: THREE.Box3[]
  ) => boolean;
  settleHardscape: (
    def: HardscapeAssetDef | undefined,
    nx: number,
    nz: number,
    rotY: number,
    tiltZ?: number,
    scaleMul?: number,
    placedOut?: PlacedHardscape[]
  ) => PlacedHardscape | null;
  placeEpiphyteSafe: (
    host: PlacedHardscape | null,
    species: PlantSpeciesDef | undefined,
    dirs: THREE.Vector3[],
    scale: number,
    allMeshes: THREE.Object3D[],
    maturityRange?: [number, number]
  ) => number;
  placeRootedSafe: (
    species: PlantSpeciesDef | undefined,
    nxMin: number,
    nxMax: number,
    nzMin: number,
    nzMax: number,
    baseCount: number,
    placedRocksAndWoods: PlacedHardscape[],
    hardscapeMeshes: THREE.Object3D[],
    hardscapeBoxes: THREE.Box3[],
    opts?: ShowcaseScatterOptions
  ) => number;
}

/**
 * Default rock-safe placement helper factory (zero-duplication fallback when
 * callers invoke `buildCustomShowcasePreset(presetId, deps)` directly).
 */
export function createShowcasePlacementHelpers(deps: ShowcaseDeps): ShowcasePlacementHelpers {
  const { spec, hardscape, plants } = deps;
  const W = spec.width;
  const H = spec.height;
  const D = spec.depth;

  const sizeRatio = Math.min(W / 8.0, H / 4.0, D / 4.0);
  // Cube-friendly scale so 15cm/30cm nano tanks stay delicate & inside glass while 160cm scales grandly
  const hardscapeScale =
    spec.id === '15'
      ? 0.28
      : spec.id === '30'
        ? 0.56
        : THREE.MathUtils.clamp(sizeRatio * 1.04, 0.32, 1.62);
  const plantSizeScale =
    spec.id === '15'
      ? 0.44
      : spec.id === '30'
        ? 0.68
        : THREE.MathUtils.clamp(sizeRatio, 0.55, 1.28);
  // Cap density cleanly on 160cm so flagship remains locked at 60 FPS
  const defaultDensity =
    spec.id === '15'
      ? 0.34
      : spec.id === '30'
        ? 0.56
        : THREE.MathUtils.clamp((W * D) / 32.0, 0.45, 1.38);

  const pickHardscape: ShowcasePlacementHelpers['pickHardscape'] = (
    catalog,
    keywords,
    fallbackCategory,
    fallbackIndex = 0
  ) => {
    for (const kw of keywords) {
      const lower = kw.toLowerCase();
      const exact = catalog.find((item) => item.id.toLowerCase() === lower);
      if (exact) return exact;
    }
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
  };

  const pickPlant: ShowcasePlacementHelpers['pickPlant'] = (
    catalog,
    keywords,
    category,
    mustGlue = false,
    fallbackIndex = 0
  ) => {
    for (const kw of keywords) {
      const lower = kw.toLowerCase();
      const exact = catalog.find(
        (p) => (!mustGlue || p.canGlue || p.epiphyte) && p.id.toLowerCase() === lower
      );
      if (exact) return exact;
    }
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
    if (pool.length > 0) return pool[fallbackIndex % pool.length];
    return catalog.find((p) => p.category === category) ?? catalog[0];
  };

  const pickFauna: ShowcasePlacementHelpers['pickFauna'] = (
    catalog,
    keywords,
    fallbackCategory
  ) => {
    for (const kw of keywords) {
      const lower = kw.toLowerCase();
      const exact = catalog.find((f) => f.id.toLowerCase() === lower);
      if (exact) return exact;
    }
    for (const kw of keywords) {
      const lower = kw.toLowerCase();
      const found = catalog.find(
        (f) => f.id.toLowerCase().includes(lower) || f.name.toLowerCase().includes(lower)
      );
      if (found) return found;
    }
    if (fallbackCategory) {
      return catalog.find((f) => f.category === fallbackCategory);
    }
    return catalog[0];
  };

  const sampleSurfaceGlueSpot: ShowcasePlacementHelpers['sampleSurfaceGlueSpot'] = (
    placed,
    dirOffset,
    allMeshes,
    supportRadius = 0.1,
    canopyRadius = 0.2
  ) => {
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

    const candidateOffsets: THREE.Vector3[] = [
      new THREE.Vector3(dirOffset.x, Math.min(dirOffset.y, isRock ? 0.44 : 0.85), dirOffset.z),
      new THREE.Vector3(dirOffset.x * 1.15, isRock ? 0.24 : 0.56, Math.max(0.32, dirOffset.z)),
      new THREE.Vector3(dirOffset.x * 0.72, isRock ? 0.14 : 0.42, Math.max(0.45, dirOffset.z * 1.1)),
      new THREE.Vector3(-dirOffset.x * 0.6, isRock ? 0.2 : 0.5, 0.58),
      new THREE.Vector3(0.06, isRock ? 0.18 : 0.55, 0.68),
    ];

    const tangentU = new THREE.Vector3();
    const tangentV = new THREE.Vector3();
    const tmpRef = new THREE.Vector3();
    const probeOrigin = new THREE.Vector3();
    const probeDir = new THREE.Vector3();

    const maxAllowedY = H * 0.82;
    const wallSafeX = W * 0.5 - 0.08;
    const wallSafeZ = D * 0.5 - 0.08;

    for (let cIdx = 0; cIdx < candidateOffsets.length; cIdx++) {
      const off = candidateOffsets[cIdx];
      const rayOrigin = center.clone().add(
        new THREE.Vector3(
          off.x * Math.max(0.35, size.x * 1.2),
          Math.max(0.35, size.y * 1.15) * Math.max(0.28, off.y + 0.22),
          off.z * Math.max(0.35, size.z * 1.2)
        )
      );
      const target = center.clone().add(
        new THREE.Vector3(
          off.x * size.x * 0.16,
          THREE.MathUtils.clamp(off.y - 0.16, -0.22, 0.28) * size.y,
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
      // Keep glued epiphytes strictly inside tank glass walls and submerged below waterline
      if (
        Math.abs(h.point.x) > wallSafeX ||
        Math.abs(h.point.z) > wallSafeZ ||
        h.point.y > maxAllowedY
      ) {
        continue;
      }

      const worldNormal = new THREE.Vector3(0, 1, 0);
      if (h.face) {
        worldNormal
          .copy(h.face.normal)
          .transformDirection(h.object.matrixWorld)
          .normalize();
      }

      const minNormalY = isRock ? 0.34 : 0.22;
      if (worldNormal.y < minNormalY) continue;
      if (isRock && h.point.y > box.min.y + size.y * 0.76) continue;

      tmpRef.set(
        Math.abs(worldNormal.y) < 0.9 ? 0 : 1,
        Math.abs(worldNormal.y) < 0.9 ? 1 : 0,
        0
      );
      tangentU.crossVectors(tmpRef, worldNormal).normalize();
      tangentV.crossVectors(worldNormal, tangentU).normalize();

      const checkR = isRock ? supportRadius : supportRadius * 0.45;
      const liftProbe = Math.min(0.12, Math.max(0.05, size.y * 0.18));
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
        probeRay.near = 0.004;
        probeRay.far = liftProbe + (isRock ? 0.16 : 0.24);
        const pHits = probeRay.intersectObject(placed.mesh, true);
        if (pHits.length > 0) {
          if (pHits[0].distance < liftProbe - 0.025) {
            wallBlocked = true;
            break;
          }
          supportedSides++;
        }
      }

      if (wallBlocked) continue;
      if (isRock && cIdx < candidateOffsets.length - 1 && supportedSides < 3) continue;

      if (otherMeshes.length > 0) {
        let siblingCollision = false;
        probeOrigin.copy(h.point).addScaledVector(worldNormal, 0.02);
        const coneDirs = [
          worldNormal,
          worldNormal.clone().addScaledVector(tangentU, 0.85).normalize(),
          worldNormal.clone().addScaledVector(tangentU, -0.85).normalize(),
          worldNormal.clone().addScaledVector(tangentV, 0.85).normalize(),
          worldNormal.clone().addScaledVector(tangentV, -0.85).normalize(),
        ];
        for (const cDir of coneDirs) {
          probeRay.set(probeOrigin, cDir);
          probeRay.near = 0.004;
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

      return {
        worldPoint,
        worldNormal,
        anchor: {
          parentHardscapeId: placed.uid,
          localPosition,
          localNormal,
        },
        bestRotY: Math.atan2(tangentU.x, tangentU.z),
      };
    }

    return null;
  };

  const clearanceRay = new THREE.Raycaster();
  const upVec = new THREE.Vector3(0, 1, 0);

  const has3DHardscapeClearance: ShowcasePlacementHelpers['has3DHardscapeClearance'] = (
    wx,
    wy,
    wz,
    canopyRadius,
    canopyHeight,
    placedRocksAndWoods,
    hardscapeMeshes,
    hardscapeBoxes
  ) => {
    if (
      hardscape.hasPlantClearance &&
      !hardscape.hasPlantClearance(new THREE.Vector3(wx, wy, wz), canopyRadius, canopyHeight)
    ) {
      return false;
    }

    const checkColHeight = Math.max(canopyHeight + 0.45, 0.9);
    for (let idx = 0; idx < placedRocksAndWoods.length; idx++) {
      const h = placedRocksAndWoods[idx];
      const box = hardscapeBoxes[idx];
      const isHollowOrLowWood =
        h.assetId.includes('hollow') ||
        h.assetId.includes('stump') ||
        h.assetId.includes('arch');
      const pad =
        h.category === 'rock' || isHollowOrLowWood
          ? canopyRadius * 0.95 + 0.035
          : canopyRadius * 0.55;
      if (
        wx >= box.min.x - pad &&
        wx <= box.max.x + pad &&
        wz >= box.min.z - pad &&
        wz <= box.max.z + pad &&
        wy + canopyHeight >= box.min.y - 0.04 &&
        wy - 0.08 <= box.max.y
      ) {
        if (isHollowOrLowWood) return false;
        if (h.category === 'rock') {
          clearanceRay.set(new THREE.Vector3(wx, wy - 0.22, wz), upVec);
          clearanceRay.near = 0.01;
          clearanceRay.far = checkColHeight;
          if (clearanceRay.intersectObject(h.mesh, true).length > 0) return false;
        }
      }
    }

    clearanceRay.set(new THREE.Vector3(wx, wy - 0.22, wz), upVec);
    clearanceRay.near = 0.01;
    clearanceRay.far = checkColHeight;
    if (clearanceRay.intersectObjects(hardscapeMeshes, true).length > 0) return false;

    const samples = canopyRadius >= 0.26 ? 8 : 6;
    const rayOrigin = new THREE.Vector3();
    const radialDir = new THREE.Vector3();
    const heightFracs = canopyHeight >= 0.35 ? [0.18, 0.5, 0.82] : [0.28, 0.72];

    for (let s = 0; s < samples; s++) {
      const ang = (s / samples) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      rayOrigin.set(wx + ca * canopyRadius, wy - 0.18, wz + sa * canopyRadius);
      clearanceRay.set(rayOrigin, upVec);
      clearanceRay.near = 0.01;
      clearanceRay.far = Math.max(canopyHeight + 0.32, 0.75);
      if (clearanceRay.intersectObjects(hardscapeMeshes, true).length > 0) return false;

      for (const hFrac of heightFracs) {
        rayOrigin.set(wx, wy + Math.max(0.03, canopyHeight * hFrac), wz);
        radialDir.set(ca, 0, sa);
        clearanceRay.set(rayOrigin, radialDir);
        clearanceRay.near = 0.006;
        clearanceRay.far = canopyRadius + 0.045;
        if (clearanceRay.intersectObjects(hardscapeMeshes, true).length > 0) return false;
      }
    }

    return true;
  };

  const settleHardscape: ShowcasePlacementHelpers['settleHardscape'] = (
    def,
    nx,
    nz,
    rotY,
    tiltZ = 0,
    scaleMul = 1.0,
    placedOut
  ) => {
    if (!def) return null;
    const safeMarginX = Math.min(W * 0.14, 0.24);
    const safeMarginZ = Math.min(D * 0.14, 0.24);
    const wx = THREE.MathUtils.clamp(nx * (W * 0.5), -W * 0.5 + safeMarginX, W * 0.5 - safeMarginX);
    const wz = THREE.MathUtils.clamp(nz * (D * 0.5), -D * 0.5 + safeMarginZ, D * 0.5 - safeMarginZ);
    const s = hardscapeScale * scaleMul;

    let minGroundY = hardscape.getSubstrateHeightAt(wx, wz);
    const footR = Math.min(0.24 * s, Math.min(W, D) * 0.18);
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const sy = hardscape.getSubstrateHeightAt(
        wx + Math.cos(ang) * footR,
        wz + Math.sin(ang) * footR
      );
      if (sy < minGroundY) minGroundY = sy;
    }

    const wy = def.uprightInSoil ? 0 : Math.max(0.015, minGroundY - 0.038 * Math.min(1, s + 0.25));
    const item = hardscape.addHardscape(def.id, new THREE.Vector3(wx, wy, wz), {
      rotation: new THREE.Euler(0, rotY, tiltZ),
      scale: new THREE.Vector3(s, s, s),
      skipDropPhysics: true,
    });
    if (item) {
      item.mesh.updateMatrixWorld(true);
      // Verify the placed hardscape stays cleanly inside tank glass walls (especially 15cm/30cm cubes!)
      const box = new THREE.Box3().setFromObject(item.mesh);
      const pad = 0.035;
      let shiftX = 0;
      let shiftZ = 0;
      if (box.min.x < -W * 0.5 + pad) shiftX = -W * 0.5 + pad - box.min.x;
      else if (box.max.x > W * 0.5 - pad) shiftX = W * 0.5 - pad - box.max.x;
      if (box.min.z < -D * 0.5 + pad) shiftZ = -D * 0.5 + pad - box.min.z;
      else if (box.max.z > D * 0.5 - pad) shiftZ = D * 0.5 - pad - box.max.z;

      // Also clamp top height gently inside waterline on compact nano cubes
      const maxTopY = H * 0.92;
      if (shiftX !== 0 || shiftZ !== 0 || box.max.y > maxTopY) {
        const nextPos = item.position.clone();
        nextPos.x += shiftX;
        nextPos.z += shiftZ;
        let nextScale = item.scale.clone();
        if (box.max.y > maxTopY && box.max.y - box.min.y > 0.1) {
          const fitRatio = THREE.MathUtils.clamp(
            (maxTopY - box.min.y) / (box.max.y - box.min.y),
            0.52,
            0.96
          );
          nextScale.multiplyScalar(fitRatio);
        }
        hardscape.updateHardscapeTransform?.(item.uid, {
          position: nextPos,
          scale: nextScale,
        });
        item.mesh.updateMatrixWorld(true);
      }

      placedOut?.push(item);
    }
    return item;
  };

  const placeEpiphyteSafe: ShowcasePlacementHelpers['placeEpiphyteSafe'] = (
    host,
    species,
    dirs,
    scale,
    allMeshes,
    maturityRange = [0.76, 0.96]
  ) => {
    if (!host || !species) return 0;
    let added = 0;
    const isMoss = species.category === 'foreground';
    const supR = (isMoss ? 0.05 : 0.09) * Math.max(0.55, plantSizeScale);
    const canR = (isMoss ? 0.12 : 0.22) * plantSizeScale;
    for (const dir of dirs) {
      const spot = sampleSurfaceGlueSpot(host, dir, allMeshes, supR, canR);
      if (spot) {
        plants.addPlant(species.id, spot.worldPoint, {
          glueAnchor: spot.anchor,
          normal: spot.worldNormal,
          rotationY: spot.bestRotY + (Math.random() - 0.5) * 0.45,
          scale: scale * plantSizeScale,
          maturity: THREE.MathUtils.lerp(maturityRange[0], maturityRange[1], Math.random()),
        });
        added++;
      }
    }
    return added;
  };

  const placeRootedSafe: ShowcasePlacementHelpers['placeRootedSafe'] = (
    species,
    nxMin,
    nxMax,
    nzMin,
    nzMax,
    baseCount,
    placedRocksAndWoods,
    hardscapeMeshes,
    hardscapeBoxes,
    opts
  ) => {
    if (!species) return 0;
    const density = opts?.densityOverride ?? defaultDensity;
    const count = Math.max(1, Math.round(baseCount * density));
    const margin = Math.min(0.11, Math.min(W, D) * 0.07);
    const halfW = W * 0.5 - margin;
    const halfD = D * 0.5 - margin;
    const matMin = opts?.maturityMin ?? 0.65;
    const matMax = opts?.maturityMax ?? 0.96;
    const peakNx = opts?.domePeakNx ?? (nxMin + nxMax) * 0.5;
    const peakNz = opts?.domePeakNz ?? (nzMin + nzMax) * 0.5;
    const spanX = Math.max(0.16, (nxMax - nxMin) * 0.55);
    const spanZ = Math.max(0.16, (nzMax - nzMin) * 0.55);
    const scaleBoost = opts?.scaleBoost ?? 1.0;

    const isBroadLotus = species.id.includes('lotus') || species.name.includes('睡莲');
    const minCatRadius = isBroadLotus
      ? 0.44
      : species.category === 'midground'
        ? 0.21
        : species.category === 'background'
          ? 0.16
          : 0.13;
    const baseCanopyR =
      Math.max(species.spreadRadius ? species.spreadRadius * 0.8 : 0, minCatRadius) *
      plantSizeScale;
    const baseCanopyH = Math.max(0.2, species.maxHeight || 0.75) * plantSizeScale;

    let added = 0;
    for (let i = 0; i < count; i++) {
      let placedOk = false;
      const maxTries = isBroadLotus ? 28 : 10;
      for (let attempt = 0; attempt < maxTries && !placedOk; attempt++) {
        const nx = THREE.MathUtils.lerp(nxMin, nxMax, Math.random());
        const nz = THREE.MathUtils.lerp(nzMin, nzMax, Math.random());
        const wx = THREE.MathUtils.clamp(nx * (W * 0.5), -halfW, halfW);
        const wz = THREE.MathUtils.clamp(nz * (D * 0.5), -halfD, halfD);
        const wy = hardscape.getSubstrateHeightAt(wx, wz);

        if (
          !has3DHardscapeClearance(
            wx,
            wy,
            wz,
            baseCanopyR,
            baseCanopyH,
            placedRocksAndWoods,
            hardscapeMeshes,
            hardscapeBoxes
          )
        ) {
          continue;
        }

        const dxNorm = (nx - peakNx) / spanX;
        const dzNorm = (nz - peakNz) / spanZ;
        const radial = Math.min(1.15, Math.hypot(dxNorm, dzNorm));
        const domeProfile = Math.cos(Math.min(1, radial) * Math.PI * 0.46);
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
          THREE.MathUtils.lerp(0.74, 1.2, tierWeight) * scaleBoost * plantSizeScale;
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
        added++;
      }
    }
    return added;
  };

  return {
    pickHardscape,
    pickPlant,
    pickFauna,
    sampleSurfaceGlueSpot,
    has3DHardscapeClearance,
    settleHardscape,
    placeEpiphyteSafe,
    placeRootedSafe,
  };
}

/* ============================================================================
 * Internal Shared Utilities for All 7 Custom Showcase Builders
 * ========================================================================== */

function clearAllSpotlights(deps: ShowcaseDeps): void {
  for (const existing of [...deps.environment.getSpotlights()]) {
    deps.environment.removeSpotlight(existing.id);
  }
}

function collectHardscapeBounds(placed: PlacedHardscape[]): {
  meshes: THREE.Object3D[];
  boxes: THREE.Box3[];
} {
  const meshes = placed.map((h) => {
    h.mesh.updateMatrixWorld(true);
    return h.mesh;
  });
  const boxes = meshes.map((m) => new THREE.Box3().setFromObject(m));
  return { meshes, boxes };
}

function createFaunaSpawner(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers) {
  const fCatalog = deps.fauna.getCatalog();
  const spawnedSpecies = new Set<string>();
  return (keywords: string[], count: number, fallbackCategory?: 'fish' | 'shrimp' | 'other') => {
    const def = helpers.pickFauna(fCatalog, keywords, fallbackCategory);
    if (!def || count <= 0 || spawnedSpecies.has(def.id)) return;
    spawnedSpecies.add(def.id);
    deps.fauna.spawnFauna(def.id, count);
  };
}

/* ============================================================================
 * Main Custom Showcase Dispatcher (7 Curated Multi-Size Aquascapes)
 * ========================================================================== */

export function buildCustomShowcasePreset(
  presetId: Exclude<ShowcasePresetId, 'nature_valley'>,
  deps: ShowcaseDeps,
  helpers?: ShowcasePlacementHelpers
): void {
  const h = helpers ?? createShowcasePlacementHelpers(deps);

  // Clean slate before populating preset
  deps.fauna.clearAllFauna();
  deps.plants.clearAllPlants();
  deps.hardscape.clearAllHardscape();
  clearAllSpotlights(deps);

  switch (presetId) {
    case 'iwagumi_peaks':
      buildIwagumiPeaks(deps, h);
      break;
    case 'dragon_canyon':
      buildDragonCanyon(deps, h);
      break;
    case 'volcanic_arch':
      buildVolcanicArch(deps, h);
      break;
    case 'bonsai_forest':
      buildBonsaiForest(deps, h);
      break;
    case 'amazon_biotope':
      buildAmazonBiotope(deps, h);
      break;
    case 'dutch_garden':
      buildDutchGarden(deps, h);
      break;
    case 'nano_zen_cube':
      buildNanoZenCube(deps, h);
      break;
  }
}

/* ============================================================================
 * Preset 2: Iwagumi Peaks (80cm · Aqua Soil · Classic ADA Seiryu Triad)
 * ========================================================================== */
function buildIwagumiPeaks(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Steep sculpted ADA back slope + golden-ratio left hill
  hardscape.setSubstrateType('aqua_soil');
  hardscape.applySlopePreset?.('front_low_back_high');
  for (let pass = 0; pass < 5; pass++) {
    hardscape.sculptSubstrate(-W * 0.18, -D * 0.16, 'raise', W * 0.24, 0.78, 0.05);
    hardscape.sculptSubstrate(-W * 0.34, -D * 0.24, 'raise', W * 0.2, 0.65, 0.05);
    hardscape.sculptSubstrate(W * 0.26, -D * 0.14, 'raise', W * 0.2, 0.56, 0.05);
    hardscape.sculptSubstrate(W * 0.05, D * 0.22, 'lower', W * 0.15, 0.32, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.28, 0.42, 0.04);

  // 2. Pure Seiryu Stone Iwagumi (Oyaishi, Fukuishi, Soeishi, Suteishi)
  const mainA = helpers.pickHardscape(hCatalog, ['seiryu_main_a', 'seiryu_main_b'], 'rock', 0);
  const peaks = helpers.pickHardscape(hCatalog, ['seiryu_peaks', 'seiryu_main_b'], 'rock', 1);
  const sub = helpers.pickHardscape(hCatalog, ['seiryu_sub'], 'rock', 2);
  const flat = helpers.pickHardscape(hCatalog, ['seiryu_flat'], 'rock', 3);
  const accent = helpers.pickHardscape(hCatalog, ['seiryu_accent'], 'rock', 4);

  const placed: PlacedHardscape[] = [];
  const oyaishi = helpers.settleHardscape(mainA, -0.27, -0.14, 0.28, -0.14, 1.32, placed);
  const fukuishi = helpers.settleHardscape(peaks, 0.36, -0.13, -0.52, 0.12, 1.06, placed);
  const soeishi = helpers.settleHardscape(sub, -0.52, 0.06, 0.88, 0.08, 0.92, placed);
  helpers.settleHardscape(flat, 0.12, 0.14, -0.35, -0.04, 0.82, placed);
  helpers.settleHardscape(accent, -0.08, 0.25, 1.1, 0.05, 0.72, placed);
  helpers.settleHardscape(accent, 0.58, 0.12, -1.4, -0.06, 0.74, placed);
  helpers.settleHardscape(sub, -0.68, -0.26, -0.42, 0.04, 0.88, placed);
  helpers.settleHardscape(accent, 0.22, -0.32, 0.45, 0.03, 0.76, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Minimalist Iwagumi carpet (HC Cuba rolling meadow + Hairgrass + Marsilea + subtle stone accents)
  const hcCuba = helpers.pickPlant(pCatalog, ['hc_cuba'], 'foreground', false, 0);
  const hairgrass = helpers.pickPlant(pCatalog, ['eleocharis_parvula'], 'foreground', false, 1);
  const hairgrassMini = helpers.pickPlant(pCatalog, ['eleocharis_mini'], 'foreground', false, 2);
  const marsilea = helpers.pickPlant(pCatalog, ['marsilea_hirsuta'], 'foreground', false, 3);
  const fissidens = helpers.pickPlant(pCatalog, ['fissidens_fontanus'], 'foreground', true, 0);
  const anubiasPetite = helpers.pickPlant(pCatalog, ['anubias_petite'], 'midground', true, 0);

  helpers.placeEpiphyteSafe(oyaishi, fissidens, [new THREE.Vector3(0.45, 0.3, 0.65)], 0.75, meshes);
  helpers.placeEpiphyteSafe(fukuishi, fissidens, [new THREE.Vector3(-0.4, 0.32, 0.6)], 0.72, meshes);
  helpers.placeEpiphyteSafe(soeishi, anubiasPetite, [new THREE.Vector3(0.35, 0.35, 0.62)], 0.72, meshes);

  helpers.placeRootedSafe(hcCuba, -0.9, -0.04, 0.14, 0.88, 34, placed, meshes, boxes, {
    domePeakNx: -0.42,
    domePeakNz: 0.48,
    scaleBoost: 1.02,
  });
  helpers.placeRootedSafe(hcCuba, -0.06, 0.9, 0.12, 0.88, 34, placed, meshes, boxes, {
    domePeakNx: 0.44,
    domePeakNz: 0.46,
    scaleBoost: 1.0,
  });
  helpers.placeRootedSafe(marsilea, -0.78, 0.78, -0.18, 0.3, 18, placed, meshes, boxes, {
    maturityMin: 0.7,
    maturityMax: 0.94,
  });
  helpers.placeRootedSafe(hairgrassMini, -0.84, 0.84, -0.35, 0.12, 20, placed, meshes, boxes, {
    maturityMin: 0.68,
    maturityMax: 0.96,
  });
  helpers.placeRootedSafe(hairgrass, -0.9, 0.9, -0.88, -0.34, 34, placed, meshes, boxes, {
    domePeakNx: -0.22,
    domePeakNz: -0.72,
    trimRange: [0.62, 0.95],
    scaleBoost: 1.12,
  });

  // 4. Crisp 7500K ADA Daylight + Oyaishi Accent Spotlight
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.48,
    colorTempK: 7500,
    colorHex: '#f0f8ff',
    useCustomColor: false,
  });
  environment.addSpotlight({
    name: 'Oyaishi Daylight Spot',
    enabled: true,
    mountX: -W * 0.24,
    targetX: -W * 0.12,
    targetZ: -D * 0.02,
    coneAngleDeg: 34,
    intensity: 1.85,
    colorHex: '#eef8ff',
  });

  // 5. Tight synchronized Iwagumi schooling community
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['rummy_nose'], 14, 'fish');
  spawn(['otocinclus'], 4, 'fish');
  spawn(['amano_shrimp'], 6, 'shrimp');
  spawn(['zebra_snail'], 2, 'other');
}

/* ============================================================================
 * Preset 3: Dragon Canyon (100cm · Stream Sand · Ohko Dragon Stone Gorge)
 * ========================================================================== */
function buildDragonCanyon(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Central stream sand gorge flanked by towering twin canyon banks
  hardscape.setSubstrateType('stream_sand');
  hardscape.applySlopePreset?.('front_low_back_high');
  for (let pass = 0; pass < 5; pass++) {
    hardscape.sculptSubstrate(-W * 0.34, -D * 0.14, 'raise', W * 0.24, 0.85, 0.05);
    hardscape.sculptSubstrate(W * 0.34, -D * 0.14, 'raise', W * 0.24, 0.82, 0.05);
    hardscape.sculptSubstrate(0, D * 0.08, 'lower', W * 0.16, 0.52, 0.05);
    hardscape.sculptSubstrate(-W * 0.02, -D * 0.2, 'lower', W * 0.13, 0.36, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.22, 0.35, 0.04);

  // 2. Sculptural Ohko Dragon Stone canyon walls
  const ohkoPeak = helpers.pickHardscape(hCatalog, ['ohko_main_peak'], 'rock', 0);
  const ohkoLean = helpers.pickHardscape(hCatalog, ['ohko_leaning'], 'rock', 1);
  const ohkoSub = helpers.pickHardscape(hCatalog, ['ohko_porous_sub'], 'rock', 2);
  const ohkoRubble = helpers.pickHardscape(hCatalog, ['ohko_rubble'], 'rock', 3);

  const placed: PlacedHardscape[] = [];
  const leftMonolith = helpers.settleHardscape(ohkoPeak, -0.52, -0.18, 0.34, -0.16, 1.24, placed);
  const rightMonolith = helpers.settleHardscape(ohkoPeak, 0.52, -0.16, -2.55, 0.15, 1.18, placed);
  const leftCliff = helpers.settleHardscape(ohkoLean, -0.32, 0.06, 0.58, -0.14, 1.04, placed);
  const rightCliff = helpers.settleHardscape(ohkoLean, 0.33, 0.08, -0.78, 0.13, 1.0, placed);
  const leftOuter = helpers.settleHardscape(ohkoSub, -0.74, 0.02, 1.2, -0.06, 0.96, placed);
  const rightOuter = helpers.settleHardscape(ohkoSub, 0.74, -0.04, -1.1, 0.08, 0.94, placed);
  helpers.settleHardscape(ohkoRubble, -0.18, 0.3, 0.4, 0, 0.74, placed);
  helpers.settleHardscape(ohkoRubble, 0.19, 0.28, -1.1, 0, 0.72, placed);
  helpers.settleHardscape(ohkoSub, -0.24, -0.44, 0.18, -0.08, 0.88, placed);
  helpers.settleHardscape(ohkoSub, 0.26, -0.42, -0.42, 0.07, 0.86, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Bucephalandra & Bolbitis on Ohko ledges + Crypts, Staurogyne & warm Rotala canyon crown
  const buceGhost = helpers.pickPlant(pCatalog, ['buce_ghost'], 'midground', true, 0);
  const buceBrownie = helpers.pickPlant(pCatalog, ['buce_brownie'], 'midground', true, 1);
  const bolbitis = helpers.pickPlant(pCatalog, ['bolbitis_heudelotii'], 'midground', true, 2);
  const cryptRed = helpers.pickPlant(pCatalog, ['crypt_wendtii_red'], 'midground', false, 0);
  const cryptGreen = helpers.pickPlant(pCatalog, ['crypt_wendtii_green'], 'midground', false, 1);
  const staurogyne = helpers.pickPlant(pCatalog, ['staurogyne_repens'], 'foreground', false, 0);
  const hairgrass = helpers.pickPlant(pCatalog, ['eleocharis_mini'], 'foreground', false, 1);
  const rotalaHra = helpers.pickPlant(pCatalog, ['rotala_hra'], 'background', false, 0);
  const rotalaOrange = helpers.pickPlant(pCatalog, ['rotala_orange_juice'], 'background', false, 1);

  helpers.placeEpiphyteSafe(
    leftMonolith,
    buceGhost,
    [new THREE.Vector3(0.55, 0.34, 0.52), new THREE.Vector3(0.28, 0.26, 0.7)],
    0.94,
    meshes
  );
  helpers.placeEpiphyteSafe(
    rightMonolith,
    buceBrownie,
    [new THREE.Vector3(-0.55, 0.34, 0.52), new THREE.Vector3(-0.25, 0.26, 0.7)],
    0.94,
    meshes
  );
  helpers.placeEpiphyteSafe(leftCliff, bolbitis, [new THREE.Vector3(0.45, 0.32, 0.62)], 0.92, meshes);
  helpers.placeEpiphyteSafe(rightCliff, bolbitis, [new THREE.Vector3(-0.45, 0.32, 0.62)], 0.92, meshes);
  helpers.placeEpiphyteSafe(leftOuter, buceBrownie, [new THREE.Vector3(0.3, 0.32, 0.65)], 0.85, meshes);
  helpers.placeEpiphyteSafe(rightOuter, buceGhost, [new THREE.Vector3(-0.3, 0.32, 0.65)], 0.85, meshes);

  // Keep central sand gorge open (-0.16..+0.16) while framing canyon flanks!
  helpers.placeRootedSafe(staurogyne, -0.84, -0.22, 0.14, 0.72, 16, placed, meshes, boxes, {
    domePeakNx: -0.52,
    domePeakNz: 0.36,
  });
  helpers.placeRootedSafe(staurogyne, 0.22, 0.84, 0.14, 0.72, 16, placed, meshes, boxes, {
    domePeakNx: 0.52,
    domePeakNz: 0.36,
  });
  helpers.placeRootedSafe(hairgrass, -0.34, -0.14, 0.12, 0.72, 10, placed, meshes, boxes);
  helpers.placeRootedSafe(hairgrass, 0.14, 0.34, 0.12, 0.72, 10, placed, meshes, boxes);

  helpers.placeRootedSafe(cryptRed, -0.86, -0.24, -0.36, 0.18, 12, placed, meshes, boxes, {
    domePeakNx: -0.58,
    domePeakNz: -0.12,
  });
  helpers.placeRootedSafe(cryptGreen, 0.24, 0.86, -0.36, 0.18, 12, placed, meshes, boxes, {
    domePeakNx: 0.58,
    domePeakNz: -0.12,
  });

  helpers.placeRootedSafe(rotalaHra, -0.92, -0.26, -0.88, -0.44, 20, placed, meshes, boxes, {
    domePeakNx: -0.62,
    domePeakNz: -0.72,
    trimRange: [0.64, 1.0],
  });
  helpers.placeRootedSafe(rotalaOrange, 0.26, 0.92, -0.88, -0.44, 20, placed, meshes, boxes, {
    domePeakNx: 0.62,
    domePeakNz: -0.72,
    trimRange: [0.62, 0.98],
  });

  // 4. Warm Golden 6000K + Dual Opposing Canyon Spotlights
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.32,
    colorTempK: 6000,
    colorHex: '#fff3df',
    useCustomColor: false,
  });
  environment.addSpotlight({
    name: 'West Canyon Sunbeam',
    enabled: true,
    mountX: -W * 0.28,
    targetX: -W * 0.06,
    targetZ: D * 0.06,
    coneAngleDeg: 30,
    intensity: 2.0,
    colorHex: '#ffe4b5',
  });
  environment.addSpotlight({
    name: 'East Canyon Sunbeam',
    enabled: true,
    mountX: W * 0.28,
    targetX: W * 0.06,
    targetZ: D * 0.04,
    coneAngleDeg: 30,
    intensity: 1.9,
    colorHex: '#ffdfb0',
  });

  // 5. Golden Canyon Shoals & Shrimp
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['harlequin_rasbora'], 10, 'fish');
  spawn(['ember_tetra'], 10, 'fish');
  spawn(['panda_cory'], 4, 'fish');
  spawn(['crystal_red_shrimp'], 8, 'shrimp');
  spawn(['orange_rabbit_snail'], 3, 'other');
  spawn(['horned_nerite_snail'], 2, 'other');
}

/* ============================================================================
 * Preset 4: Volcanic Arch (80cm · Lava Grit · Lava Basalt Arch & Red Stems)
 * ========================================================================== */
function buildVolcanicArch(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Dark volcanic grit terrain with twin outer shoulders & low central swim-through cave floor
  hardscape.setSubstrateType('lava_grit');
  hardscape.applySlopePreset?.('front_low_back_high');
  for (let pass = 0; pass < 4; pass++) {
    hardscape.sculptSubstrate(-W * 0.3, -D * 0.14, 'raise', W * 0.22, 0.72, 0.05);
    hardscape.sculptSubstrate(W * 0.3, -D * 0.14, 'raise', W * 0.22, 0.68, 0.05);
    hardscape.sculptSubstrate(0, D * 0.06, 'lower', W * 0.16, 0.38, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.22, 0.36, 0.04);

  // 2. Dramatic Lava Arch centerpiece flanked by Black & Red Volcanic Basalt
  const lavaArch = helpers.pickHardscape(hCatalog, ['lava_arch'], 'rock', 0);
  const lavaBlack = helpers.pickHardscape(hCatalog, ['lava_black_main'], 'rock', 1);
  const lavaRed = helpers.pickHardscape(hCatalog, ['lava_red_main'], 'rock', 2);
  const lavaComp = helpers.pickHardscape(hCatalog, ['lava_companion'], 'rock', 3);

  const placed: PlacedHardscape[] = [];
  const arch = helpers.settleHardscape(lavaArch, -0.02, -0.04, 0.14, 0, 1.24, placed);
  const leftBlack = helpers.settleHardscape(lavaBlack, -0.52, -0.16, 0.42, -0.08, 1.08, placed);
  const rightBlack = helpers.settleHardscape(lavaBlack, 0.52, -0.18, -0.68, 0.1, 1.04, placed);
  const leftRed = helpers.settleHardscape(lavaRed, -0.34, 0.14, 1.15, 0.06, 0.9, placed);
  const rightRed = helpers.settleHardscape(lavaRed, 0.36, 0.12, -1.25, -0.05, 0.88, placed);
  helpers.settleHardscape(lavaComp, -0.68, 0.18, 0.55, 0, 0.78, placed);
  helpers.settleHardscape(lavaComp, 0.68, 0.16, -0.9, 0, 0.76, placed);
  helpers.settleHardscape(lavaComp, -0.18, 0.32, 0.2, 0, 0.64, placed);
  helpers.settleHardscape(lavaComp, 0.2, 0.3, -0.6, 0, 0.62, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Flame Moss crowning the volcanic arch + Java Fern Windelov + blazing red stems & Tiger Lotus
  const flameMoss = helpers.pickPlant(pCatalog, ['flame_moss'], 'foreground', true, 0);
  const windelov = helpers.pickPlant(pCatalog, ['java_fern_windelov'], 'midground', true, 0);
  const buceSkel = helpers.pickPlant(pCatalog, ['buce_skeleton_king'], 'midground', true, 1);
  const cryptParva = helpers.pickPlant(pCatalog, ['crypt_parva'], 'foreground', false, 0);
  const hairgrass = helpers.pickPlant(pCatalog, ['eleocharis_parvula'], 'foreground', false, 1);
  const tigerLotus = helpers.pickPlant(pCatalog, ['tiger_lotus'], 'midground', false, 0);
  const reineckii = helpers.pickPlant(pCatalog, ['alternanthera_reineckii'], 'background', false, 0);
  const rotalaColorata = helpers.pickPlant(pCatalog, ['rotala_colorata'], 'background', false, 1);
  const ludwigiaRubin = helpers.pickPlant(pCatalog, ['ludwigia_repens_rubin'], 'background', false, 2);

  helpers.placeEpiphyteSafe(
    arch,
    flameMoss,
    [
      new THREE.Vector3(-0.35, 0.75, 0.35),
      new THREE.Vector3(0.05, 0.8, 0.3),
      new THREE.Vector3(0.38, 0.72, 0.32),
    ],
    0.96,
    meshes
  );
  helpers.placeEpiphyteSafe(leftBlack, windelov, [new THREE.Vector3(0.42, 0.34, 0.58)], 0.96, meshes);
  helpers.placeEpiphyteSafe(rightBlack, windelov, [new THREE.Vector3(-0.42, 0.34, 0.58)], 0.96, meshes);
  helpers.placeEpiphyteSafe(leftRed, buceSkel, [new THREE.Vector3(0.32, 0.35, 0.62)], 0.9, meshes);
  helpers.placeEpiphyteSafe(rightRed, buceSkel, [new THREE.Vector3(-0.32, 0.35, 0.62)], 0.9, meshes);

  helpers.placeRootedSafe(cryptParva, -0.86, 0.86, 0.24, 0.86, 30, placed, meshes, boxes, {
    maturityMin: 0.72,
    maturityMax: 0.96,
  });
  helpers.placeRootedSafe(hairgrass, -0.86, 0.86, -0.05, 0.34, 18, placed, meshes, boxes);
  helpers.placeRootedSafe(tigerLotus, 0.24, 0.48, -0.34, -0.1, 2, placed, meshes, boxes, {
    maturityMin: 0.84,
    maturityMax: 0.96,
  });
  helpers.placeRootedSafe(reineckii, -0.88, -0.22, -0.86, -0.38, 20, placed, meshes, boxes, {
    domePeakNx: -0.58,
    domePeakNz: -0.68,
    trimRange: [0.64, 1.0],
  });
  helpers.placeRootedSafe(rotalaColorata, -0.28, 0.36, -0.88, -0.44, 22, placed, meshes, boxes, {
    domePeakNx: 0.04,
    domePeakNz: -0.74,
    trimRange: [0.6, 0.98],
  });
  helpers.placeRootedSafe(ludwigiaRubin, 0.32, 0.9, -0.86, -0.38, 18, placed, meshes, boxes, {
    domePeakNx: 0.64,
    domePeakNz: -0.7,
    trimRange: [0.62, 0.96],
  });

  // 4. Rich Color-Enhancing WRGB + Focused Arch Beam Spotlight
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.46,
    colorTempK: 7600,
    colorHex: '#ffe6f0',
    useCustomColor: true,
  });
  environment.addSpotlight({
    name: 'Volcanic Arch Key Beam',
    enabled: true,
    mountX: 0,
    targetX: 0,
    targetZ: D * 0.04,
    coneAngleDeg: 34,
    intensity: 2.35,
    colorHex: '#ffdfb8',
  });

  // 5. Volcanic Community + Chili Crabs sheltering under the arch!
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['black_neon_tetra'], 10, 'fish');
  spawn(['espei_rasbora'], 8, 'fish');
  spawn(['fire_red_shrimp'], 8, 'shrimp');
  spawn(['chili_crab'], 3, 'other');
  spawn(['vampire_crab'], 2, 'other');
  spawn(['zebra_snail'], 2, 'other');
}

/* ============================================================================
 * Preset 5: Bonsai Forest Cube (30cm · Cosmetic Sand · Nano Bonsai Moss Tree)
 * ========================================================================== */
function buildBonsaiForest(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Bright cosmetic sand with gentle curved island mound for the bonsai tree
  hardscape.setSubstrateType('cosmetic_sand');
  hardscape.applySlopePreset?.('island_center');
  for (let pass = 0; pass < 3; pass++) {
    hardscape.sculptSubstrate(-W * 0.1, -D * 0.1, 'raise', W * 0.34, 0.52, 0.05);
    hardscape.sculptSubstrate(W * 0.22, D * 0.26, 'lower', W * 0.24, 0.35, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.32, 0.42, 0.04);

  // 2. Fairytale Bonsai Driftwood Tree scaled cleanly inside 30×30×30cm cube
  const bonsai = helpers.pickHardscape(hCatalog, ['bonsai_driftwood_tree'], 'driftwood', 0);
  const spider = helpers.pickHardscape(hCatalog, ['spiderwood_agile_a', 'spiderwood_twig'], 'driftwood', 1);
  const cobbles = helpers.pickHardscape(hCatalog, ['river_cobble_group'], 'rock', 0);
  const accent = helpers.pickHardscape(hCatalog, ['seiryu_accent', 'river_boulder_large'], 'rock', 1);

  const placed: PlacedHardscape[] = [];
  const tree = helpers.settleHardscape(bonsai, -0.14, -0.12, 0.28, -0.04, 1.05, placed);
  const sideRoot = helpers.settleHardscape(spider, 0.42, -0.22, -1.1, 0.06, 0.68, placed);
  const cobbleLeft = helpers.settleHardscape(cobbles, -0.46, 0.2, 0.65, 0, 0.72, placed);
  helpers.settleHardscape(cobbles, 0.24, 0.22, -0.8, 0, 0.68, placed);
  helpers.settleHardscape(accent, -0.52, -0.34, 0.35, 0, 0.62, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Lush moss-crowned bonsai canopy + Anubias Petite at roots + Monte Carlo & Hydrocotyle meadow
  const xmasMoss = helpers.pickPlant(pCatalog, ['christmas_moss'], 'foreground', true, 0);
  const weepingMoss = helpers.pickPlant(pCatalog, ['weeping_moss'], 'foreground', true, 1);
  const fissidens = helpers.pickPlant(pCatalog, ['fissidens_fontanus'], 'foreground', true, 2);
  const anubiasPetite = helpers.pickPlant(pCatalog, ['anubias_petite'], 'midground', true, 0);
  const monteCarlo = helpers.pickPlant(pCatalog, ['monte_carlo'], 'foreground', false, 0);
  const hydrocotyle = helpers.pickPlant(pCatalog, ['hydrocotyle_tripartita'], 'foreground', false, 1);
  const rotalaGreen = helpers.pickPlant(pCatalog, ['rotala_green'], 'background', false, 0);

  helpers.placeEpiphyteSafe(
    tree,
    xmasMoss,
    [
      new THREE.Vector3(-0.4, 0.9, 0.25),
      new THREE.Vector3(0.05, 0.95, 0.35),
      new THREE.Vector3(0.45, 0.88, 0.2),
      new THREE.Vector3(-0.2, 0.85, -0.35),
    ],
    0.96,
    meshes
  );
  helpers.placeEpiphyteSafe(
    tree,
    weepingMoss,
    [new THREE.Vector3(0.32, 0.82, 0.45), new THREE.Vector3(-0.36, 0.78, 0.4)],
    0.92,
    meshes
  );
  helpers.placeEpiphyteSafe(
    tree,
    anubiasPetite,
    [new THREE.Vector3(-0.1, 0.24, 0.65), new THREE.Vector3(0.28, 0.26, 0.52)],
    0.85,
    meshes
  );
  helpers.placeEpiphyteSafe(sideRoot, fissidens, [new THREE.Vector3(-0.2, 0.78, 0.4)], 0.85, meshes);
  helpers.placeEpiphyteSafe(cobbleLeft, fissidens, [new THREE.Vector3(0.2, 0.4, 0.6)], 0.78, meshes);

  // Leave bright cosmetic sand corner open in front-right (+0.15..+0.82, +0.25..+0.82)
  helpers.placeRootedSafe(monteCarlo, -0.86, 0.12, 0.08, 0.78, 28, placed, meshes, boxes, {
    domePeakNx: -0.38,
    domePeakNz: 0.38,
    densityOverride: 0.78,
  });
  helpers.placeRootedSafe(hydrocotyle, -0.78, 0.28, -0.32, 0.18, 14, placed, meshes, boxes, {
    densityOverride: 0.72,
  });
  helpers.placeRootedSafe(rotalaGreen, -0.86, 0.82, -0.86, -0.48, 14, placed, meshes, boxes, {
    domePeakNx: 0.28,
    domePeakNz: -0.72,
    trimRange: [0.55, 0.88],
    densityOverride: 0.68,
  });

  // 4. Cool Bright 7000K Gallery Lighting + Soft Volumetric Shaft over Bonsai Crown
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.4,
    colorTempK: 7000,
    colorHex: '#f2faff',
    useCustomColor: false,
  });
  environment.addSpotlight({
    name: 'Bonsai Canopy Beam',
    enabled: true,
    mountX: -W * 0.14,
    targetX: -W * 0.06,
    targetZ: D * 0.04,
    coneAngleDeg: 34,
    intensity: 1.85,
    colorHex: '#eaf8ff',
  });

  // 5. Fairytale Nano Community
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['neon_tetra'], 7, 'fish');
  spawn(['celestial_pearl_danio'], 6, 'fish');
  spawn(['blue_velvet_shrimp'], 6, 'shrimp');
  spawn(['zebra_snail'], 2, 'other');
  spawn(['onion_nerite_snail'], 2, 'other');
}

/* ============================================================================
 * Preset 6: Amazon River Biotope (160cm · River Pebbles · Exhibition Giant)
 * ========================================================================== */
function buildAmazonBiotope(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Natural river pebble bed with riverbank mound on left & sweeping riverbed toward right
  hardscape.setSubstrateType('pebbles');
  hardscape.applySlopePreset?.('triangle');
  for (let pass = 0; pass < 4; pass++) {
    hardscape.sculptSubstrate(-W * 0.34, -D * 0.16, 'raise', W * 0.22, 0.72, 0.05);
    hardscape.sculptSubstrate(W * 0.32, -D * 0.18, 'raise', W * 0.18, 0.56, 0.05);
    hardscape.sculptSubstrate(W * 0.06, D * 0.14, 'lower', W * 0.18, 0.42, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.25, 0.4, 0.04);

  // 2. Grand Exhibition Amazonian Root Bank, Hollow Shelter Log & Smooth River Boulders
  const azaleaGiant = helpers.pickHardscape(hCatalog, ['azalea_giant_crown'], 'driftwood', 0);
  const hornMain = helpers.pickHardscape(hCatalog, ['hornwood_main_trunk'], 'driftwood', 1);
  const hornDiag = helpers.pickHardscape(hCatalog, ['hornwood_diagonal'], 'driftwood', 2);
  const archWood = helpers.pickHardscape(hCatalog, ['arch_driftwood'], 'driftwood', 3);
  const hollowLog = helpers.pickHardscape(hCatalog, ['hollow_shelter_log'], 'driftwood', 4);
  const riverBoulder = helpers.pickHardscape(hCatalog, ['river_boulder_large'], 'rock', 0);
  const riverCobble = helpers.pickHardscape(hCatalog, ['river_cobble_group'], 'rock', 1);

  const placed: PlacedHardscape[] = [];
  const giantRoot = helpers.settleHardscape(azaleaGiant, -0.56, -0.14, 0.28, -0.1, 1.18, placed);
  const mainTrunk = helpers.settleHardscape(hornMain, -0.22, -0.2, 0.42, -0.08, 1.12, placed);
  const archBridge = helpers.settleHardscape(archWood, 0.12, 0.04, -0.24, 0.04, 1.06, placed);
  const rightTrunk = helpers.settleHardscape(hornDiag, 0.46, -0.16, -0.82, 0.1, 1.1, placed);
  const shelterLog = helpers.settleHardscape(hollowLog, 0.62, 0.14, -0.62, 0.02, 0.96, placed);
  const boulderL = helpers.settleHardscape(riverBoulder, -0.44, 0.16, 0.75, 0.04, 1.04, placed);
  const boulderC = helpers.settleHardscape(riverBoulder, -0.06, 0.22, -0.4, -0.03, 0.88, placed);
  const boulderR = helpers.settleHardscape(riverBoulder, 0.36, 0.18, 1.2, 0.04, 0.96, placed);
  helpers.settleHardscape(riverCobble, -0.74, 0.22, 0.3, 0, 0.92, placed);
  helpers.settleHardscape(riverCobble, 0.76, -0.08, -1.1, 0, 0.9, placed);
  helpers.settleHardscape(riverCobble, 0.16, 0.36, 0.9, 0, 0.8, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Lush Exhibition Amazon Swords, Corkscrew Vallisneria, Crypt Bullosa, Anubias Golden & Java Fern
  // Kept at clean ~110–130 plant count for locked 60 FPS on the 160cm flagship!
  const anubiasGold = helpers.pickPlant(pCatalog, ['anubias_golden'], 'midground', true, 0);
  const anubiasNana = helpers.pickPlant(pCatalog, ['anubias_nana'], 'midground', true, 1);
  const javaFern = helpers.pickPlant(pCatalog, ['java_fern'], 'midground', true, 2);
  const xmasMoss = helpers.pickPlant(pCatalog, ['christmas_moss'], 'foreground', true, 0);
  const sword = helpers.pickPlant(pCatalog, ['echinodorus_bleheri'], 'midground', false, 0);
  const cryptBullosa = helpers.pickPlant(pCatalog, ['crypt_bullosa'], 'midground', false, 1);
  const helanthium = helpers.pickPlant(pCatalog, ['helanthium_tenellum'], 'midground', false, 2);
  const valCork = helpers.pickPlant(pCatalog, ['vallisneria_corkscrew'], 'background', false, 0);
  const valSpiral = helpers.pickPlant(pCatalog, ['vallisneria_spiralis'], 'background', false, 1);

  helpers.placeEpiphyteSafe(
    giantRoot,
    javaFern,
    [new THREE.Vector3(0.45, 0.55, 0.5), new THREE.Vector3(-0.25, 0.62, 0.45)],
    1.12,
    meshes
  );
  helpers.placeEpiphyteSafe(
    mainTrunk,
    anubiasGold,
    [new THREE.Vector3(0.35, 0.55, 0.55), new THREE.Vector3(-0.3, 0.5, 0.5)],
    1.05,
    meshes
  );
  helpers.placeEpiphyteSafe(
    archBridge,
    xmasMoss,
    [new THREE.Vector3(-0.1, 0.85, 0.3), new THREE.Vector3(0.25, 0.82, 0.32)],
    1.05,
    meshes
  );
  helpers.placeEpiphyteSafe(
    rightTrunk,
    javaFern,
    [new THREE.Vector3(-0.4, 0.55, 0.52), new THREE.Vector3(0.2, 0.58, 0.48)],
    1.08,
    meshes
  );
  helpers.placeEpiphyteSafe(shelterLog, anubiasNana, [new THREE.Vector3(0.1, 0.72, 0.45)], 0.98, meshes);
  helpers.placeEpiphyteSafe(boulderL, anubiasNana, [new THREE.Vector3(0.35, 0.45, 0.58)], 0.95, meshes);
  helpers.placeEpiphyteSafe(boulderC, anubiasGold, [new THREE.Vector3(0.15, 0.48, 0.62)], 0.92, meshes);
  helpers.placeEpiphyteSafe(boulderR, anubiasNana, [new THREE.Vector3(-0.3, 0.45, 0.58)], 0.94, meshes);

  // Foreground grass fringes leaving wide open pebble riverbed
  helpers.placeRootedSafe(helanthium, -0.88, -0.18, 0.16, 0.74, 18, placed, meshes, boxes, {
    densityOverride: 1.0,
    scaleBoost: 1.12,
  });
  helpers.placeRootedSafe(helanthium, 0.24, 0.88, 0.14, 0.72, 16, placed, meshes, boxes, {
    densityOverride: 1.0,
    scaleBoost: 1.1,
  });

  // Midground bold Amazon Swords & puckered Cryptocoryne bullosa
  helpers.placeRootedSafe(sword, -0.84, -0.34, -0.58, -0.12, 10, placed, meshes, boxes, {
    domePeakNx: -0.62,
    domePeakNz: -0.36,
    densityOverride: 1.0,
    scaleBoost: 1.24,
  });
  helpers.placeRootedSafe(sword, 0.3, 0.84, -0.58, -0.12, 10, placed, meshes, boxes, {
    domePeakNx: 0.58,
    domePeakNz: -0.36,
    densityOverride: 1.0,
    scaleBoost: 1.22,
  });
  helpers.placeRootedSafe(cryptBullosa, -0.36, 0.32, -0.44, 0.08, 12, placed, meshes, boxes, {
    densityOverride: 1.0,
    scaleBoost: 1.1,
  });

  // Sweeping rear Vallisneria river-current curtains
  helpers.placeRootedSafe(valSpiral, -0.94, -0.46, -0.9, -0.52, 16, placed, meshes, boxes, {
    densityOverride: 1.0,
    scaleBoost: 1.18,
  });
  helpers.placeRootedSafe(valCork, -0.44, 0.44, -0.9, -0.54, 18, placed, meshes, boxes, {
    densityOverride: 1.0,
    scaleBoost: 1.16,
  });
  helpers.placeRootedSafe(valSpiral, 0.46, 0.94, -0.9, -0.52, 16, placed, meshes, boxes, {
    densityOverride: 1.0,
    scaleBoost: 1.18,
  });

  // 4. Warm 4800K Amber Blackwater Mood + Dual Canopy-Piercing Golden Spotlights
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.24,
    colorTempK: 4800,
    colorHex: '#ffdca8',
    useCustomColor: false,
  });
  environment.addSpotlight({
    name: 'Amazon West Canopy Ray',
    enabled: true,
    mountX: -W * 0.26,
    targetX: -W * 0.14,
    targetZ: D * 0.06,
    coneAngleDeg: 34,
    intensity: 2.35,
    colorHex: '#ffd28e',
  });
  environment.addSpotlight({
    name: 'Amazon East River Ray',
    enabled: true,
    mountX: W * 0.22,
    targetX: W * 0.12,
    targetZ: D * 0.08,
    coneAngleDeg: 36,
    intensity: 2.25,
    colorHex: '#ffe0a8',
  });

  // 5. Iconic Amazonian Flagship Fauna
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['koi_angelfish'], 4, 'fish');
  spawn(['turquoise_discus'], 3, 'fish');
  spawn(['cardinal_tetra'], 14, 'fish');
  spawn(['electric_blue_ram'], 2, 'fish');
  spawn(['panda_cory'], 5, 'fish');
  spawn(['green_laser_cory'], 4, 'fish');
  spawn(['kuhli_loach'], 4, 'fish');
  spawn(['golden_bristlenose_pleco'], 2, 'fish');
  spawn(['amano_shrimp'], 6, 'shrimp');
  spawn(['golden_snail'], 3, 'other');
}

/* ============================================================================
 * Preset 7: Dutch Botanical Garden (100cm · Aqua Soil · Color-Blocked Streets)
 * ========================================================================== */
function buildDutchGarden(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Terraced aqua soil bed sloping steadily upward for maximum botanical display
  hardscape.setSubstrateType('aqua_soil');
  hardscape.applySlopePreset?.('front_low_back_high');
  for (let pass = 0; pass < 3; pass++) {
    hardscape.sculptSubstrate(0, -D * 0.28, 'raise', W * 0.36, 0.45, 0.05);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.32, 0.42, 0.04);

  // 2. Minimal low Layered Slate terrace anchors framing diagonal Dutch plant streets
  const slate = helpers.pickHardscape(hCatalog, ['layered_slate'], 'rock', 0);
  const placed: PlacedHardscape[] = [];
  helpers.settleHardscape(slate, -0.58, 0.14, 0.24, 0, 0.72, placed);
  helpers.settleHardscape(slate, -0.14, 0.22, -0.32, 0, 0.66, placed);
  helpers.settleHardscape(slate, 0.34, 0.16, 0.42, 0, 0.7, placed);
  helpers.settleHardscape(slate, 0.68, -0.02, -0.25, 0, 0.64, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Vibrant Color-Blocked Dutch Botanical Streets (distinct contrasting hues & textures!)
  const glosso = helpers.pickPlant(pCatalog, ['glossostigma'], 'foreground', false, 0);
  const cryptParva = helpers.pickPlant(pCatalog, ['crypt_parva'], 'foreground', false, 1);
  const staurogyne = helpers.pickPlant(pCatalog, ['staurogyne_repens'], 'foreground', false, 2);
  const altMini = helpers.pickPlant(pCatalog, ['alternanthera_mini'], 'background', false, 0);
  const bacopa = helpers.pickPlant(pCatalog, ['bacopa_caroliniana'], 'midground', false, 0);
  const tigerLotus = helpers.pickPlant(pCatalog, ['tiger_lotus'], 'midground', false, 1);
  const cryptRed = helpers.pickPlant(pCatalog, ['crypt_wendtii_red'], 'midground', false, 2);

  const reineckii = helpers.pickPlant(pCatalog, ['alternanthera_reineckii'], 'background', false, 1);
  const rotalaOrange = helpers.pickPlant(pCatalog, ['rotala_orange_juice'], 'background', false, 2);
  const rotalaGreen = helpers.pickPlant(pCatalog, ['rotala_green'], 'background', false, 3);
  const limnophila = helpers.pickPlant(pCatalog, ['limnophila_sessiliflora'], 'background', false, 4);
  const proserpinaca = helpers.pickPlant(pCatalog, ['proserpinaca_palustris'], 'background', false, 5);

  // Foreground emerald carpet & low street borders
  helpers.placeRootedSafe(glosso, -0.9, -0.22, 0.32, 0.88, 22, placed, meshes, boxes, {
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(cryptParva, -0.22, 0.24, 0.34, 0.88, 16, placed, meshes, boxes, {
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(glosso, 0.24, 0.9, 0.32, 0.88, 20, placed, meshes, boxes, {
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(staurogyne, -0.84, -0.36, 0.02, 0.32, 10, placed, meshes, boxes, {
    densityOverride: 1.0,
  });

  // Midground color-blocked terraces (crimson, lime, bronze, scarlet lotus focal)
  helpers.placeRootedSafe(altMini, -0.34, -0.02, -0.1, 0.32, 10, placed, meshes, boxes, {
    densityOverride: 1.0,
    trimRange: [0.58, 0.86],
  });
  helpers.placeRootedSafe(tigerLotus, 0.04, 0.26, -0.18, 0.12, 2, placed, meshes, boxes, {
    densityOverride: 1.0,
    maturityMin: 0.86,
    maturityMax: 0.98,
  });
  helpers.placeRootedSafe(bacopa, 0.28, 0.66, -0.16, 0.26, 12, placed, meshes, boxes, {
    densityOverride: 1.0,
    trimRange: [0.64, 0.92],
  });
  helpers.placeRootedSafe(cryptRed, 0.62, 0.9, 0.02, 0.34, 8, placed, meshes, boxes, {
    densityOverride: 1.0,
  });

  // Background 5-band Dutch stem boulevard (alternating red -> green -> orange -> feathery lime -> serrated crimson)
  helpers.placeRootedSafe(reineckii, -0.92, -0.56, -0.88, -0.24, 16, placed, meshes, boxes, {
    domePeakNx: -0.74,
    domePeakNz: -0.62,
    trimRange: [0.68, 1.0],
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(rotalaGreen, -0.56, -0.2, -0.88, -0.26, 16, placed, meshes, boxes, {
    domePeakNx: -0.38,
    domePeakNz: -0.66,
    trimRange: [0.64, 0.98],
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(rotalaOrange, -0.2, 0.18, -0.88, -0.32, 16, placed, meshes, boxes, {
    domePeakNx: -0.02,
    domePeakNz: -0.68,
    trimRange: [0.66, 1.0],
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(limnophila, 0.18, 0.56, -0.88, -0.28, 16, placed, meshes, boxes, {
    domePeakNx: 0.38,
    domePeakNz: -0.66,
    trimRange: [0.66, 1.0],
    densityOverride: 1.0,
  });
  helpers.placeRootedSafe(proserpinaca, 0.56, 0.92, -0.88, -0.22, 14, placed, meshes, boxes, {
    domePeakNx: 0.74,
    domePeakNz: -0.62,
    trimRange: [0.64, 0.98],
    densityOverride: 1.0,
  });

  // 4. High-PAR Vivid WRGB + Dual Street Highlight Spotlights
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.56,
    colorTempK: 7200,
    colorHex: '#fff0f6',
    useCustomColor: true,
  });
  environment.addSpotlight({
    name: 'Dutch Street Spot Left',
    enabled: true,
    mountX: -W * 0.22,
    targetX: -W * 0.14,
    targetZ: -D * 0.04,
    coneAngleDeg: 36,
    intensity: 1.75,
    colorHex: '#fff4ee',
  });
  environment.addSpotlight({
    name: 'Dutch Street Spot Right',
    enabled: true,
    mountX: W * 0.24,
    targetX: W * 0.14,
    targetZ: -D * 0.02,
    coneAngleDeg: 36,
    intensity: 1.75,
    colorHex: '#f4faff',
  });

  // 5. Vibrant Botanical Garden Community
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['zebra_danio'], 8, 'fish');
  spawn(['lemon_tetra'], 8, 'fish');
  spawn(['rosy_tetra'], 8, 'fish');
  spawn(['pearl_gourami'], 3, 'fish');
  spawn(['neon_dwarf_gourami'], 3, 'fish');
  spawn(['otocinclus'], 3, 'fish');
  spawn(['yellow_golden_shrimp'], 8, 'shrimp');
  spawn(['ramshorn_snail'], 3, 'other');
}

/* ============================================================================
 * Preset 8: Micro Zen Cube (15cm · Aqua Soil · Intimate Desktop Micro-Cube)
 * ========================================================================== */
function buildNanoZenCube(deps: ShowcaseDeps, helpers: ShowcasePlacementHelpers): void {
  const { spec, environment, hardscape, plants } = deps;
  const W = spec.width;
  const D = spec.depth;
  const hCatalog = hardscape.getCatalog();
  const pCatalog = plants.getCatalog();

  // 1. Delicate angled slope inside the 15×15×15cm micro cube
  hardscape.setSubstrateType('aqua_soil');
  hardscape.applySlopePreset?.('front_low_back_high');
  for (let pass = 0; pass < 2; pass++) {
    hardscape.sculptSubstrate(-W * 0.18, -D * 0.16, 'raise', W * 0.38, 0.45, 0.04);
  }
  hardscape.sculptSubstrate(0, 0, 'smooth', W * 0.35, 0.45, 0.04);

  // 2. Delicately proportioned Zen hardscape strictly clear of 15cm glass panes
  const cloudMist = helpers.pickHardscape(hCatalog, ['cloud_mist_stone'], 'rock', 0);
  const petrified = helpers.pickHardscape(hCatalog, ['petrified_wood_stone'], 'rock', 1);
  const azaleaMini = helpers.pickHardscape(hCatalog, ['azalea_mini'], 'driftwood', 0);
  const spiderTwig = helpers.pickHardscape(hCatalog, ['spiderwood_twig'], 'driftwood', 1);

  const placed: PlacedHardscape[] = [];
  const mainStone = helpers.settleHardscape(cloudMist, -0.22, -0.14, 0.35, -0.1, 0.92, placed);
  const subStone = helpers.settleHardscape(petrified, 0.28, -0.08, -0.52, 0.08, 0.78, placed);
  const miniRoot = helpers.settleHardscape(azaleaMini, -0.04, -0.18, 0.48, -0.08, 0.84, placed);
  helpers.settleHardscape(spiderTwig, 0.22, -0.26, -0.95, 0.08, 0.74, placed);

  const { meshes, boxes } = collectHardscapeBounds(placed);

  // 3. Delicate micro-flora: Fissidens, Anubias Petite, Buce Skeleton King, HC Cuba & Mini Hairgrass
  const fissidens = helpers.pickPlant(pCatalog, ['fissidens_fontanus'], 'foreground', true, 0);
  const anubiasPetite = helpers.pickPlant(pCatalog, ['anubias_petite'], 'midground', true, 0);
  const buceSkel = helpers.pickPlant(pCatalog, ['buce_skeleton_king'], 'midground', true, 1);
  const hcCuba = helpers.pickPlant(pCatalog, ['hc_cuba'], 'foreground', false, 0);
  const hairgrassMini = helpers.pickPlant(pCatalog, ['eleocharis_mini'], 'foreground', false, 1);

  helpers.placeEpiphyteSafe(
    miniRoot,
    fissidens,
    [new THREE.Vector3(0.25, 0.78, 0.38), new THREE.Vector3(-0.28, 0.72, 0.4)],
    0.85,
    meshes
  );
  helpers.placeEpiphyteSafe(mainStone, anubiasPetite, [new THREE.Vector3(0.35, 0.34, 0.62)], 0.82, meshes);
  helpers.placeEpiphyteSafe(subStone, buceSkel, [new THREE.Vector3(-0.32, 0.34, 0.6)], 0.8, meshes);

  helpers.placeRootedSafe(hcCuba, -0.78, 0.78, 0.14, 0.78, 28, placed, meshes, boxes, {
    domePeakNx: 0.0,
    domePeakNz: 0.46,
    densityOverride: 0.75,
  });
  helpers.placeRootedSafe(hairgrassMini, -0.78, 0.78, -0.76, -0.22, 18, placed, meshes, boxes, {
    domePeakNx: -0.1,
    domePeakNz: -0.58,
    trimRange: [0.55, 0.85],
    densityOverride: 0.75,
  });

  // 4. Crisp Studio Lighting + Focused Nano Spotlight
  environment.setWaterFilled(true, true);
  environment.updateMainLight({
    enabled: true,
    intensity: 1.38,
    colorTempK: 6800,
    colorHex: '#f5fbff',
    useCustomColor: false,
  });
  environment.addSpotlight({
    name: 'Nano Zen Spot',
    enabled: true,
    mountX: -W * 0.16,
    targetX: 0,
    targetZ: D * 0.05,
    coneAngleDeg: 32,
    intensity: 1.75,
    colorHex: '#fff4e0',
  });

  // 5. Intimate Micro-Cube Fauna (proportionally gentle for 15cm cube!)
  const spawn = createFaunaSpawner(deps, helpers);
  spawn(['ember_tetra'], 4, 'fish');
  spawn(['espei_rasbora'], 3, 'fish');
  spawn(['crystal_red_shrimp'], 5, 'shrimp');
  spawn(['horned_nerite_snail'], 2, 'other');
}
