import type {
  FaunaSpeciesDef,
  HardscapeAssetDef,
  LanguageId,
  PlantSpeciesDef,
  SubstrateDef,
  TankSpec,
} from '../types/aquarium';
import { DE_LOCALE } from './locales/de';
import { EN_LOCALE } from './locales/en';
import { ES_LOCALE } from './locales/es';
import { FR_LOCALE } from './locales/fr';
import {
  clearManualLanguage,
  detectLanguageByGeoIP,
  GEO_CACHE_STORAGE_KEY,
  getLastDetectedRegion,
  hasManualLanguagePreference,
  LANGUAGE_STORAGE_KEY,
  mapCountryToLanguage,
  normalizeLanguageId,
  persistLanguage,
  resolveInitialLanguage,
  type DetectedRegionInfo,
  type DetectionSource,
} from './locales/geo';
import { JA_LOCALE } from './locales/ja';
import { KO_LOCALE } from './locales/ko';
import {
  SUPPORTED_LANGUAGE_IDS,
  SUPPORTED_LANGUAGES,
  type CoreMessageKey,
  type LanguageMeta,
  type LocalePack,
  type UIStrings,
} from './locales/types';
import { ZH_LOCALE } from './locales/zh';
import { ZH_TW_LOCALE } from './locales/zh-TW';

export {
  clearManualLanguage,
  detectLanguageByGeoIP,
  GEO_CACHE_STORAGE_KEY,
  getLastDetectedRegion,
  hasManualLanguagePreference,
  LANGUAGE_STORAGE_KEY,
  mapCountryToLanguage,
  normalizeLanguageId,
  persistLanguage,
  resolveInitialLanguage,
  SUPPORTED_LANGUAGE_IDS,
  SUPPORTED_LANGUAGES,
  type CoreMessageKey,
  type DetectedRegionInfo,
  type DetectionSource,
  type LanguageId,
  type LanguageMeta,
  type LocalePack,
  type UIStrings,
};

export const LOCALE_PACKS: Record<LanguageId, LocalePack> = {
  en: EN_LOCALE,
  zh: ZH_LOCALE,
  'zh-TW': ZH_TW_LOCALE,
  ja: JA_LOCALE,
  ko: KO_LOCALE,
  es: ES_LOCALE,
  de: DE_LOCALE,
  fr: FR_LOCALE,
};

export function getLocalePack(lang: LanguageId): LocalePack {
  return LOCALE_PACKS[lang] ?? EN_LOCALE;
}

export function getUIStrings(lang: LanguageId): UIStrings {
  return getLocalePack(lang).ui;
}

export function getLanguageMeta(lang: LanguageId): LanguageMeta {
  return getLocalePack(lang).meta;
}

/**
 * Backwards-compatible entry point returning the synchronously detected initial language
 * (URL override -> manual preference -> cached GeoIP -> timezone -> browser -> fallback).
 */
export function getInitialStoredLanguage(fallback: LanguageId = 'en'): LanguageId {
  return resolveInitialLanguage(fallback);
}

/**
 * Formats a localized core toast/error/prompt message with `{placeholder}` interpolation.
 */
export function formatCoreMessage(
  lang: LanguageId,
  key: CoreMessageKey,
  vars?: Record<string, string | number>
): string {
  const pack = getLocalePack(lang);
  const template = pack.core[key] ?? EN_LOCALE.core[key] ?? key;
  if (!vars) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, k: string) =>
    vars[k] !== undefined ? String(vars[k]) : `{${k}}`
  );
}

/* ==========================================================================
 * Backwards-Compatible Named Exports (used by search, legacy helpers & bakers)
 * ======================================================================== */

export const TANK_PRESET_EN = EN_LOCALE.tankPresets;
export const SUBSTRATE_EN = EN_LOCALE.substrates;
export const HARDSCAPE_SUBCATEGORY_EN = EN_LOCALE.hardscapeSubcategories;
export const HARDSCAPE_DESC_EN = EN_LOCALE.hardscapeDescs;
export const PLANT_NAME_EN = EN_LOCALE.plantNames;

export const FAUNA_NAME_EN: Record<string, { name: string; habitTags: string[] }> =
  Object.fromEntries(
    Object.keys(EN_LOCALE.faunaNames).map((id) => [
      id,
      {
        name: EN_LOCALE.faunaNames[id],
        habitTags: EN_LOCALE.faunaHabitTags[id] ?? [],
      },
    ])
  );

export const UI_STRINGS: Record<LanguageId, UIStrings> = {
  en: LOCALE_PACKS.en.ui,
  zh: LOCALE_PACKS.zh.ui,
  'zh-TW': LOCALE_PACKS['zh-TW'].ui,
  ja: LOCALE_PACKS.ja.ui,
  ko: LOCALE_PACKS.ko.ui,
  es: LOCALE_PACKS.es.ui,
  de: LOCALE_PACKS.de.ui,
  fr: LOCALE_PACKS.fr.ui,
};

/* ==========================================================================
 * Localized Display & Search Helpers across all 8 Languages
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
  const pack = getLocalePack(lang);
  return (
    pack.tankPresets[spec.id] ??
    EN_LOCALE.tankPresets[spec.id] ?? {
      label: `${spec.id}cm`,
      shortBadge: `${spec.id}cm`,
      subtitle: `${spec.dimensionsCm.length} × ${spec.dimensionsCm.width} × ${spec.dimensionsCm.height} cm`,
    }
  );
}

export function getSubstrateDisplay(
  sub: SubstrateDef,
  lang: LanguageId
): { name: string; description: string } {
  const pack = getLocalePack(lang);
  return (
    pack.substrates[sub.id] ??
    EN_LOCALE.substrates[sub.id] ?? {
      name: humanizeId(sub.id),
      description: sub.description,
    }
  );
}

export function getHardscapeDisplay(
  item: HardscapeAssetDef,
  lang: LanguageId
): { name: string; subcategory: string; description: string } {
  const pack = getLocalePack(lang);
  const name =
    pack.hardscapeNames[item.id] ??
    (lang === 'zh' ? item.name : item.enName || EN_LOCALE.hardscapeNames[item.id] || humanizeId(item.id));
  const subKey = item.subcategory || (item.category === 'rock' ? '造景石' : '沉木');
  const subcategory =
    pack.hardscapeSubcategories[subKey] ??
    EN_LOCALE.hardscapeSubcategories[subKey] ??
    (item.category === 'rock'
      ? pack.hardscapeSubcategories['造景石'] ?? 'Aquascape Stone'
      : item.category === 'driftwood'
        ? pack.hardscapeSubcategories['沉木'] ?? 'Driftwood'
        : pack.ui.custom3dLabel);
  const description =
    pack.hardscapeDescs[item.id] ??
    EN_LOCALE.hardscapeDescs[item.id] ??
    item.description ??
    name;
  return { name, subcategory, description };
}

export function getPlantDisplay(
  plant: PlantSpeciesDef,
  lang: LanguageId
): { name: string; tooltip: string } {
  const pack = getLocalePack(lang);
  const name =
    pack.plantNames[plant.id] ??
    EN_LOCALE.plantNames[plant.id] ??
    plant.scientificName ??
    humanizeId(plant.id);
  const sci = plant.scientificName ? ` (${plant.scientificName})` : '';
  const tooltip =
    lang === 'zh' && plant.description
      ? plant.description
      : `${name}${sci}`;
  return { name, tooltip };
}

export function getFaunaDisplay(
  sp: FaunaSpeciesDef,
  lang: LanguageId
): { name: string; habitTags: string[]; tooltip: string } {
  const pack = getLocalePack(lang);
  const name =
    pack.faunaNames[sp.id] ??
    EN_LOCALE.faunaNames[sp.id] ??
    sp.scientificName ??
    humanizeId(sp.id);
  const baseTags = pack.faunaHabitTags[sp.id] ?? EN_LOCALE.faunaHabitTags[sp.id] ?? [];
  const tags = [...baseTags];
  if (
    sp.prefersShade &&
    !tags.some((t) =>
      /shade|弱光|暗|陰|日陰|그늘|sombra|Schatten|ombre/i.test(t)
    )
  ) {
    tags.push(pack.ui.shadeLoverTag);
  }
  const desc = pack.faunaDescs[sp.id] ?? EN_LOCALE.faunaDescs[sp.id];
  const tooltip = desc
    ? sp.scientificName
      ? `${name} (${sp.scientificName}) — ${desc}`
      : `${name} — ${desc}`
    : sp.scientificName
      ? `${name} — ${sp.scientificName}`
      : name;
  return { name, habitTags: tags, tooltip };
}

/**
 * Resolve localized item name from catalogs (by ID or by matching any localized name)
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
  const pack = getLocalePack(lang);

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
      if (
        h.name === rawLabel ||
        h.enName === rawLabel ||
        EN_LOCALE.hardscapeNames[h.id] === rawLabel ||
        pack.hardscapeNames[h.id] === rawLabel
      ) {
        return getHardscapeDisplay(h, lang).name;
      }
    }
    for (const p of plantCatalog) {
      if (
        p.name === rawLabel ||
        EN_LOCALE.plantNames[p.id] === rawLabel ||
        pack.plantNames[p.id] === rawLabel
      ) {
        return getPlantDisplay(p, lang).name;
      }
    }
    for (const f of faunaCatalog) {
      if (
        f.name === rawLabel ||
        EN_LOCALE.faunaNames[f.id] === rawLabel ||
        pack.faunaNames[f.id] === rawLabel
      ) {
        return getFaunaDisplay(f, lang).name;
      }
    }
    if (lang !== 'zh' && /自定义|模型/.test(rawLabel)) {
      return rawLabel.replace(/自定义硬景模型|自定义模型/g, pack.ui.custom3dLabel);
    }
    return rawLabel;
  }

  return '';
}

export function localizeSpotlightName(
  rawName: string | undefined,
  idx: number,
  lang: LanguageId
): string {
  const pack = getLocalePack(lang);
  const defaultTitle = (n: number | string) =>
    pack.spotlightDefaultName.replace('{index}', String(n));

  const trimmed = rawName?.trim();
  if (!trimmed) {
    return defaultTitle(idx + 1);
  }

  const lower = trimmed.toLowerCase();
  // Match canonical warm focal / cool accent names across all languages
  for (const p of Object.values(LOCALE_PACKS)) {
    if (lower === p.spotlightNamed.warmFocal.toLowerCase()) {
      return pack.spotlightNamed.warmFocal;
    }
    if (lower === p.spotlightNamed.coolAccent.toLowerCase()) {
      return pack.spotlightNamed.coolAccent;
    }
  }

  const m = trimmed.match(
    /^(?:造景射灯|聚光射灯|射灯|造景射燈|聚光射燈|スポットライト|스포트라이트|(?:Accent\s+|Focal\s+)?Spotlight|Foco(?:\s+de\s+acento)?|Projecteur(?:\s+d'accent)?)\s*#?\s*(\d+)$/i
  );
  if (m) {
    return defaultTitle(m[1]);
  }
  if (lang !== 'zh' && lang !== 'zh-TW' && /[\u4e00-\u9fff]/.test(trimmed)) {
    return defaultTitle(idx + 1);
  }
  return trimmed;
}
