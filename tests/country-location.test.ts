import { test } from "node:test";
import assert from "node:assert/strict";
import { countryCodeFromRegion, countryCodeToFlagEmoji, localizedCountryName } from "@/lib/geo/country";

test("cluster country resolution accepts codes, localized names and legacy labels", () => {
  for (const [label, expected] of [
    [" de ", "DE"], ["United States", "US"], ["美国", "US"],
    ["Hong Kong", "HK"], ["Hong Kong SAR China", "HK"], ["中国香港", "HK"],
    ["Macao SAR China", "MO"], ["Côte d’Ivoire", "CI"], [" UK ", "GB"],
  ]) {
    assert.equal(countryCodeFromRegion(label), expected, label);
  }
  assert.equal(localizedCountryName("US", "zh-CN"), "美国");
  assert.equal(localizedCountryName("HK", "en"), "Hong Kong");
  assert.equal(countryCodeToFlagEmoji("HK"), "🇭🇰");
});

test("macroregions, unrecognized codes and custom locations do not get a country flag", () => {
  for (const label of [undefined, "", "Asia Pacific", "EU", "ZZ", "us-east-1", "constructor"]) {
    assert.equal(countryCodeFromRegion(label), null, label);
  }
});
