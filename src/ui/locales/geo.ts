import type { LanguageId } from '../../types/aquarium';
import { SUPPORTED_LANGUAGE_IDS } from './types';

export const LANGUAGE_STORAGE_KEY = 'aquarium_lang';
export const GEO_CACHE_STORAGE_KEY = 'aquarium_geo_cache';
const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export type DetectionSource =
  | 'manual'
  | 'url'
  | 'geoip'
  | 'timezone'
  | 'browser'
  | 'fallback';

export interface DetectedRegionInfo {
  source: DetectionSource;
  countryCode?: string;
  lang: LanguageId;
}

interface GeoCacheRecord {
  countryCode: string;
  lang: LanguageId;
  ts: number;
}

const VALID_LANG_SET = new Set<string>(SUPPORTED_LANGUAGE_IDS);

let lastDetectedRegion: DetectedRegionInfo = {
  source: 'fallback',
  lang: 'en',
};

/**
 * Normalizes any BCP-47 / short language string into a supported LanguageId.
 */
export function normalizeLanguageId(raw?: string | null): LanguageId | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (VALID_LANG_SET.has(trimmed)) return trimmed as LanguageId;

  const lower = trimmed.toLowerCase().replace(/_/g, '-');
  if (lower === 'zh-tw' || lower === 'zh-hk' || lower === 'zh-mo' || lower.startsWith('zh-hant')) {
    return 'zh-TW';
  }
  if (lower === 'zh' || lower === 'zh-cn' || lower === 'zh-sg' || lower.startsWith('zh-hans') || lower.startsWith('zh-')) {
    return 'zh';
  }
  if (lower === 'ja' || lower.startsWith('ja-') || lower === 'jp') return 'ja';
  if (lower === 'ko' || lower.startsWith('ko-') || lower === 'kr') return 'ko';
  if (lower === 'es' || lower.startsWith('es-')) return 'es';
  if (lower === 'de' || lower.startsWith('de-')) return 'de';
  if (lower === 'fr' || lower.startsWith('fr-')) return 'fr';
  if (lower === 'en' || lower.startsWith('en-')) return 'en';
  return null;
}

const SPANISH_COUNTRIES = new Set([
  'ES', 'MX', 'AR', 'CO', 'CL', 'PE', 'VE', 'EC', 'GT', 'CU', 'BO',
  'DO', 'HN', 'PY', 'SV', 'NI', 'CR', 'PA', 'UY', 'PR', 'GQ',
]);

const FRENCH_COUNTRIES = new Set([
  'FR', 'MC', 'SN', 'CI', 'CM', 'CD', 'CG', 'GA', 'MG', 'ML', 'BF',
  'NE', 'TD', 'TG', 'BJ', 'GN', 'RW', 'BI', 'HT', 'RE', 'GP', 'MQ',
  'GF', 'PF', 'NC',
]);

const GERMAN_COUNTRIES = new Set(['DE', 'AT', 'LI']);
const TRAD_CHINESE_COUNTRIES = new Set(['TW', 'HK', 'MO']);

function getBrowserLanguages(): readonly string[] {
  if (typeof navigator === 'undefined') return [];
  if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
    return navigator.languages;
  }
  return navigator.language ? [navigator.language] : [];
}

function firstMatchingBrowserLang(
  candidates: readonly LanguageId[],
  browserLangs?: readonly string[]
): LanguageId | null {
  const list = browserLangs ?? getBrowserLanguages();
  const allowed = new Set<LanguageId>(candidates);
  for (const tag of list) {
    const norm = normalizeLanguageId(tag);
    if (norm && allowed.has(norm)) return norm;
  }
  return null;
}

/**
 * Maps an ISO 3166-1 alpha-2 country code (e.g. 'JP', 'CN', 'TW', 'DE') to the
 * best matching supported LanguageId, disambiguating multilingual countries
 * (CH, BE, CA, SG, LU) using browser language hints when available.
 */
export function mapCountryToLanguage(
  countryCode: string,
  browserLangs?: readonly string[]
): LanguageId {
  const cc = (countryCode || '').trim().toUpperCase();
  if (!cc) return 'en';

  if (cc === 'CN') return 'zh';
  if (TRAD_CHINESE_COUNTRIES.has(cc)) return 'zh-TW';
  if (cc === 'JP') return 'ja';
  if (cc === 'KR') return 'ko';
  if (GERMAN_COUNTRIES.has(cc)) return 'de';
  if (SPANISH_COUNTRIES.has(cc)) return 'es';
  if (FRENCH_COUNTRIES.has(cc)) return 'fr';

  if (cc === 'CH') {
    return firstMatchingBrowserLang(['fr', 'de'], browserLangs) ?? 'de';
  }
  if (cc === 'BE' || cc === 'LU') {
    return firstMatchingBrowserLang(['fr', 'de', 'en'], browserLangs) ?? 'fr';
  }
  if (cc === 'CA') {
    return firstMatchingBrowserLang(['fr', 'en'], browserLangs) ?? 'en';
  }
  if (cc === 'SG') {
    return firstMatchingBrowserLang(['zh', 'zh-TW', 'en'], browserLangs) ?? 'en';
  }

  return 'en';
}

const TIMEZONE_TO_COUNTRY: Record<string, string> = {
  // Mainland China
  'Asia/Shanghai': 'CN',
  'Asia/Chongqing': 'CN',
  'Asia/Chungking': 'CN',
  'Asia/Harbin': 'CN',
  'Asia/Urumqi': 'CN',
  'Asia/Kashgar': 'CN',
  PRC: 'CN',
  // Taiwan, Hong Kong, Macau
  'Asia/Taipei': 'TW',
  ROC: 'TW',
  'Asia/Hong_Kong': 'HK',
  Hongkong: 'HK',
  'Asia/Macau': 'MO',
  'Asia/Macao': 'MO',
  // Japan & South Korea
  'Asia/Tokyo': 'JP',
  Japan: 'JP',
  'Asia/Seoul': 'KR',
  ROK: 'KR',
  // Singapore
  'Asia/Singapore': 'SG',
  Singapore: 'SG',
  // German-speaking Europe
  'Europe/Berlin': 'DE',
  'Europe/Busingen': 'DE',
  'Europe/Vienna': 'AT',
  'Europe/Zurich': 'CH',
  'Europe/Vaduz': 'LI',
  // French-speaking Europe & Americas
  'Europe/Paris': 'FR',
  'Europe/Monaco': 'MC',
  'Europe/Brussels': 'BE',
  'Europe/Luxembourg': 'LU',
  'America/Montreal': 'CA',
  'America/Toronto': 'CA',
  'America/Vancouver': 'CA',
  // Spain & Spanish-speaking Americas
  'Europe/Madrid': 'ES',
  'Atlantic/Canary': 'ES',
  'Africa/Ceuta': 'ES',
  'America/Mexico_City': 'MX',
  'America/Cancun': 'MX',
  'America/Merida': 'MX',
  'America/Monterrey': 'MX',
  'America/Matamoros': 'MX',
  'America/Mazatlan': 'MX',
  'America/Chihuahua': 'MX',
  'America/Ojinaga': 'MX',
  'America/Hermosillo': 'MX',
  'America/Tijuana': 'MX',
  'America/Bahia_Banderas': 'MX',
  'America/Bogota': 'CO',
  'America/Lima': 'PE',
  'America/Santiago': 'CL',
  'America/Punta_Arenas': 'CL',
  'Pacific/Easter': 'CL',
  'America/Buenos_Aires': 'AR',
  'America/Argentina/Buenos_Aires': 'AR',
  'America/Argentina/Cordoba': 'AR',
  'America/Argentina/Salta': 'AR',
  'America/Argentina/Jujuy': 'AR',
  'America/Argentina/Tucuman': 'AR',
  'America/Argentina/Catamarca': 'AR',
  'America/Argentina/La_Rioja': 'AR',
  'America/Argentina/San_Juan': 'AR',
  'America/Argentina/Mendoza': 'AR',
  'America/Argentina/San_Luis': 'AR',
  'America/Argentina/Rio_Gallegos': 'AR',
  'America/Argentina/Ushuaia': 'AR',
  'America/Caracas': 'VE',
  'America/Guayaquil': 'EC',
  'Pacific/Galapagos': 'EC',
  'America/Guatemala': 'GT',
  'America/Havana': 'CU',
  'America/La_Paz': 'BO',
  'America/Santo_Domingo': 'DO',
  'America/Tegucigalpa': 'HN',
  'America/Asuncion': 'PY',
  'America/El_Salvador': 'SV',
  'America/Managua': 'NI',
  'America/Costa_Rica': 'CR',
  'America/Panama': 'PA',
  'America/Montevideo': 'UY',
  'America/Puerto_Rico': 'PR',
  // English-speaking major zones
  'America/New_York': 'US',
  'America/Chicago': 'US',
  'America/Denver': 'US',
  'America/Los_Angeles': 'US',
  'America/Phoenix': 'US',
  'America/Anchorage': 'US',
  'Pacific/Honolulu': 'US',
  'Europe/London': 'GB',
  'Europe/Dublin': 'IE',
  'Australia/Sydney': 'AU',
  'Australia/Melbourne': 'AU',
  'Australia/Brisbane': 'AU',
  'Australia/Perth': 'AU',
  'Pacific/Auckland': 'NZ',
};

function detectCountryFromTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!tz) return null;
    if (TIMEZONE_TO_COUNTRY[tz]) return TIMEZONE_TO_COUNTRY[tz];
    if (tz.startsWith('America/Argentina/')) return 'AR';
    if (tz.startsWith('Mexico/')) return 'MX';
    if (tz.startsWith('Australia/')) return 'AU';
    if (tz.startsWith('US/')) return 'US';
    if (tz.startsWith('Canada/')) return 'CA';
  } catch {
    // Ignore Intl errors in restricted environments
  }
  return null;
}

function readUrlOverride(): { lang: LanguageId; countryCode?: string } | null {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const langParam = params.get('lang');
    const normLang = normalizeLanguageId(langParam);
    if (normLang) {
      return { lang: normLang };
    }
    const regionParam = params.get('region') || params.get('country');
    if (regionParam && /^[a-zA-Z]{2}$/.test(regionParam.trim())) {
      const cc = regionParam.trim().toUpperCase();
      return { lang: mapCountryToLanguage(cc), countryCode: cc };
    }
  } catch {
    // Ignore malformed query string
  }
  return null;
}

function readManualStoredLanguage(): LanguageId | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    return normalizeLanguageId(raw);
  } catch {
    return null;
  }
}

function readCachedGeo(): GeoCacheRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GEO_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GeoCacheRecord>;
    if (
      typeof parsed.countryCode === 'string' &&
      typeof parsed.ts === 'number' &&
      Date.now() - parsed.ts < GEO_CACHE_TTL_MS
    ) {
      const norm = normalizeLanguageId(parsed.lang);
      if (norm) {
        return { countryCode: parsed.countryCode.toUpperCase(), lang: norm, ts: parsed.ts };
      }
    }
  } catch {
    // Ignore corrupted cache
  }
  return null;
}

function writeCachedGeo(countryCode: string, lang: LanguageId): void {
  if (typeof window === 'undefined') return;
  try {
    const rec: GeoCacheRecord = {
      countryCode: countryCode.toUpperCase(),
      lang,
      ts: Date.now(),
    };
    window.localStorage.setItem(GEO_CACHE_STORAGE_KEY, JSON.stringify(rec));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function hasManualLanguagePreference(): boolean {
  return readManualStoredLanguage() !== null;
}

export function persistLanguage(lang: LanguageId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage restrictions
  }
  lastDetectedRegion = {
    source: 'manual',
    lang,
  };
}

export function clearManualLanguage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

export function getLastDetectedRegion(): DetectedRegionInfo {
  return { ...lastDetectedRegion };
}

/**
 * Synchronously resolves the best initial language in 0 ms (works 100% offline):
 * 1. URL query override (?lang=ja / ?region=JP / ?country=DE) — session-only
 * 2. Stored manual user preference (localStorage aquarium_lang)
 * 3. Cached GeoIP lookup (< 24h)
 * 4. Timezone -> country heuristic (instant location approximation)
 * 5. navigator.languages / navigator.language
 * 6. Fallback ('en')
 */
export function resolveInitialLanguage(fallback: LanguageId = 'en'): LanguageId {
  // 1. URL override (testing / sharing, does not persist)
  const urlOverride = readUrlOverride();
  if (urlOverride) {
    lastDetectedRegion = {
      source: 'url',
      countryCode: urlOverride.countryCode,
      lang: urlOverride.lang,
    };
    return urlOverride.lang;
  }

  // 2. Manual stored preference
  const manual = readManualStoredLanguage();
  if (manual) {
    lastDetectedRegion = {
      source: 'manual',
      lang: manual,
    };
    return manual;
  }

  // 3. Cached GeoIP (< 24h)
  const cachedGeo = readCachedGeo();
  if (cachedGeo) {
    lastDetectedRegion = {
      source: 'geoip',
      countryCode: cachedGeo.countryCode,
      lang: cachedGeo.lang,
    };
    return cachedGeo.lang;
  }

  // 4. Synchronous timezone -> country heuristic
  const browserLangs = getBrowserLanguages();
  const tzCountry = detectCountryFromTimezone();
  if (tzCountry) {
    const tzLang = mapCountryToLanguage(tzCountry, browserLangs);
    // Special case: if timezone is US/GB/etc. but user's primary browser language is non-English
    // supported language, keep timezone-first for location matching (e.g. JP->ja, CN->zh, DE->de),
    // and only defer to browser when timezone wasn't mapped.
    lastDetectedRegion = {
      source: 'timezone',
      countryCode: tzCountry,
      lang: tzLang,
    };
    return tzLang;
  }

  // 5. Browser preferred languages
  for (const tag of browserLangs) {
    const norm = normalizeLanguageId(tag);
    if (norm) {
      lastDetectedRegion = {
        source: 'browser',
        lang: norm,
      };
      return norm;
    }
  }

  // 6. Fallback
  lastDetectedRegion = {
    source: 'fallback',
    lang: fallback,
  };
  return fallback;
}

async function fetchCountryCodeFromUrl(
  url: string,
  timeoutMs: number
): Promise<string | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { country?: unknown; country_code?: unknown };
    const code =
      typeof data.country === 'string'
        ? data.country
        : typeof data.country_code === 'string'
          ? data.country_code
          : null;
    if (code && /^[A-Za-z]{2}$/.test(code.trim())) {
      return code.trim().toUpperCase();
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Non-blocking async IP geolocation refinement.
 * - No-op when a URL override or manual user preference exists (unless `force: true`).
 * - Skips network calls when offline or when a valid 24h GeoIP cache is already present.
 * - Never throws or logs console errors on offline/blocked networks.
 */
export async function detectLanguageByGeoIP(options?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<DetectedRegionInfo | null> {
  if (typeof window === 'undefined') return null;
  const force = Boolean(options?.force);
  const timeoutMs = options?.timeoutMs ?? 2500;

  // Never override explicit URL test/share params
  if (!force && readUrlOverride()) return null;
  // Never override explicit manual choice
  if (!force && hasManualLanguagePreference()) return null;

  // Use fresh 24h cache unless force-refreshed
  const cached = readCachedGeo();
  if (cached && !force) {
    lastDetectedRegion = {
      source: 'geoip',
      countryCode: cached.countryCode,
      lang: cached.lang,
    };
    return { ...lastDetectedRegion };
  }

  // Respect offline state cleanly without firing failing network calls
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }

  const endpoints = [
    'https://get.geojs.io/v1/ip/country.json',
    'https://api.country.is/',
  ];

  for (const endpoint of endpoints) {
    const countryCode = await fetchCountryCodeFromUrl(endpoint, timeoutMs);
    if (countryCode) {
      const lang = mapCountryToLanguage(countryCode, getBrowserLanguages());
      writeCachedGeo(countryCode, lang);
      // Re-check manual preference in case user clicked a language while fetch was in flight
      if (!force && hasManualLanguagePreference()) {
        return null;
      }
      lastDetectedRegion = {
        source: 'geoip',
        countryCode,
        lang,
      };
      return { ...lastDetectedRegion };
    }
  }

  return null;
}
