import CountryLabel from "@/components/geo/CountryLabel";
import { countryCodeFromRegion } from "@/lib/geo/country";
import type { TranslateFn } from "@/lib/i18n/translate";

const REGION_LABELS = new Map([
  ["africa", "Africa"],
  ["asia", "Asia"],
  ["asia pacific", "Asia Pacific"],
  ["asia-pacific", "Asia Pacific"],
  ["apac", "Asia Pacific"],
  ["europe", "Europe"],
  ["latin america", "Latin America"],
  ["middle east", "Middle East"],
  ["north america", "North America"],
  ["oceania", "Oceania"],
  ["south america", "South America"],
]);

export default function NodeRegion({ region, t }: { region?: string; t: TranslateFn }) {
  const label = region?.trim();
  if (!label) return t("Unknown region");
  const countryCode = countryCodeFromRegion(label);
  if (countryCode) return <CountryLabel countryCode={countryCode} />;
  const regionLabel = REGION_LABELS.get(label.toLowerCase());
  return regionLabel ? t(regionLabel) : label;
}
