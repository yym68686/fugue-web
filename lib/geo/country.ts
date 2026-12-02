import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/core";

// Regional-indicator math: an ISO-3166 alpha-2 code maps to a flag emoji by
// offsetting each letter into the Unicode regional-indicator block.
const REGIONAL_INDICATOR_A = 0x1f1e6;
const ASCII_A = 65;

/** Convert a 2-letter country code (e.g. "HK") to its flag emoji, or null. */
export function countryCodeToFlagEmoji(countryCode?: string | null): string | null {
  const normalized = countryCode?.trim().toUpperCase();
  if (!normalized || !/^[A-Z]{2}$/.test(normalized)) {
    return null;
  }
  return [...normalized]
    .map((ch) => String.fromCodePoint(REGIONAL_INDICATOR_A + ch.charCodeAt(0) - ASCII_A))
    .join("");
}

/**
 * Recover the placement country from a managed runtime's id or name. Managed
 * shared runtimes encode their location as `country-<cc>` — e.g. the runtime id
 * "runtime_managed_shared_loc_country-hk-56a83941" and the name
 * "managed-shared-country-hk-56a8" both carry "hk". The backend also tags such
 * runtimes with a `fugue.io/location-country-code` label holding the same
 * 2-letter code, so id/name parsing recovers the authoritative value without an
 * extra runtimes lookup. Returns null for custom/BYO runtimes with no country.
 */
export function readRuntimeCountryCode(
  ...values: Array<string | null | undefined>
): string | null {
  for (const value of values) {
    const match = value?.match(/country[-:]([a-z]{2})(?![a-z])/i);
    if (match) {
      return match[1].toUpperCase();
    }
  }
  return null;
}

// Intl.DisplayNames returns official long names ("Hong Kong SAR China"); prefer
// the shorter forms the console used before the rewrite for these regions.
const COUNTRY_LABEL_OVERRIDES: Record<string, Partial<Record<Locale, string>>> = {
  HK: { en: "Hong Kong", "zh-CN": "中国香港" },
  TW: { en: "Taiwan", "zh-CN": "中国台湾" },
  MO: { en: "Macau", "zh-CN": "中国澳门" },
};

function regionDisplayNames(locale: Locale): Intl.DisplayNames {
  let names = regionNames.get(locale);
  if (!names) {
    names = new Intl.DisplayNames([locale], { type: "region" });
    regionNames.set(locale, names);
  }
  return names;
}

const regionNames = new Map<Locale, Intl.DisplayNames>();

/** Localized country name for a 2-letter code, or null when unknown. */
export function localizedCountryName(
  countryCode?: string | null,
  locale: Locale = "en",
): string | null {
  const cc = countryCode?.trim().toUpperCase();
  if (!cc || !/^[A-Z]{2}$/.test(cc)) {
    return null;
  }
  const override = COUNTRY_LABEL_OVERRIDES[cc]?.[locale];
  if (override) {
    return override;
  }
  try {
    return regionDisplayNames(locale).of(cc) ?? cc;
  } catch {
    return cc;
  }
}

// ISO 3166-1 alpha-2 codes. Do not treat arbitrary two-letter region labels
// or CLDR macroregions (such as "EU") as countries.
const COUNTRIES = new Set(`
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ
  BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR
  CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ
  LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ
  MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF
  PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI
  SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR
  TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW
`.trim().split(/\s+/));

function regionKey(value: string): string {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

let countryCodesByName: Map<string, string> | undefined;

/** The cluster inventory supplies either a country name/code or a free-form region. */
export function countryCodeFromRegion(region?: string | null): string | null {
  if (!region?.trim()) return null;
  const key = regionKey(region);
  const code = key.toUpperCase();
  if (COUNTRIES.has(code)) return code;
  if (!countryCodesByName) {
    countryCodesByName = new Map();
    for (const country of COUNTRIES) {
      for (const locale of SUPPORTED_LOCALES) {
        const label = localizedCountryName(country, locale);
        if (label && label !== country) countryCodesByName.set(regionKey(label), country);
        if (COUNTRY_LABEL_OVERRIDES[country]?.[locale] && typeof Intl.DisplayNames === "function") {
          const standard = regionDisplayNames(locale).of(country);
          if (standard && standard !== country) countryCodesByName.set(regionKey(standard), country);
        }
      }
    }
    // Location names used by older backend/geolocation providers.
    for (const [alias, country] of Object.entries({
      "hong kong sar china": "HK",
      "macao sar china": "MO",
      "macau sar china": "MO",
      macao: "MO",
      usa: "US",
      "united states of america": "US",
      uk: "GB",
      "united kingdom of great britain and northern ireland": "GB",
    })) {
      countryCodesByName.set(alias, country);
    }
  }
  return countryCodesByName.get(key) ?? null;
}
