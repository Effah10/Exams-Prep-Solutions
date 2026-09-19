import assert from "node:assert/strict";
import { test } from "node:test";

import { getExampleNumber } from "libphonenumber-js";
import examples from "libphonenumber-js/mobile/examples";

import { COUNTRIES, isCountryCode } from "../constants/countries.ts";
import {
  DEFAULT_PHONE_COUNTRY,
  PRIORITY_CALLING_COUNTRIES,
  detectCallingCountry,
  parseRegisterPhone,
  type CallingCountry,
} from "./parse.ts";

const WAEC_COUNTRIES = ["GH", "NG", "SL", "GM", "LR"] as const;

function example(country: CallingCountry) {
  const number = getExampleNumber(country, examples);
  assert.ok(number, `Missing example number for ${country}`);
  return number;
}

test("candidate country options already include all five WAEC members", () => {
  assert.deepEqual(
    COUNTRIES.map((country) => country.code),
    ["GH", "NG", "SL", "LR", "GM"],
  );
  for (const code of WAEC_COUNTRIES) {
    assert.equal(isCountryCode(code), true);
  }
});

test("Ghana remains the editable phone-country default", () => {
  assert.equal(DEFAULT_PHONE_COUNTRY, "GH");
  assert.deepEqual([...PRIORITY_CALLING_COUNTRIES], ["GH", "NG", "SL", "GM", "LR"]);
});

for (const country of WAEC_COUNTRIES) {
  test(`parses national and international formats for ${country}`, () => {
    const number = example(country);
    const national = number.formatNational();
    const international = number.formatInternational();
    const e164 = number.number;

    const fromNational = parseRegisterPhone(national, country);
    const fromInternational = parseRegisterPhone(international, country);
    const fromE164 = parseRegisterPhone(e164, "US");

    assert.equal(fromNational.ok, true);
    assert.equal(fromInternational.ok, true);
    assert.equal(fromE164.ok, true);
    if (fromNational.ok && fromInternational.ok && fromE164.ok) {
      assert.equal(fromNational.e164, e164);
      assert.equal(fromInternational.e164, e164);
      assert.equal(fromE164.e164, e164);
      assert.equal(fromE164.country, country);
    }
  });
}

test("keeps Ghana national trunk prefixes instead of stripping every leading zero", () => {
  const number = example("GH");
  const withTrunk = number.formatNational();
  assert.match(withTrunk, /^0/);

  const parsed = parseRegisterPhone(withTrunk, "GH");
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.e164, number.number);
    assert.equal(parsed.e164.startsWith("+2330"), false);
  }
});

test("does not duplicate the calling code when a complete international number is pasted", () => {
  const number = example("NG");
  const pasted = `+234${number.nationalNumber}`;
  const parsed = parseRegisterPhone(pasted, "GH");

  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.e164, number.number);
    assert.equal(parsed.country, "NG");
    assert.equal(parsed.e164.includes("+234234"), false);
  }
});

test("accepts spaces, brackets and common separators", () => {
  const number = example("SL");
  const decorated = `+${number.countryCallingCode} (${number.nationalNumber.slice(0, 2)}) ${number.nationalNumber.slice(2, 5)}-${number.nationalNumber.slice(5)}`;
  const parsed = parseRegisterPhone(decorated, "GH");
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.e164, number.number);
    assert.equal(parsed.country, "SL");
  }
});

test("accepts a 00 international prefix without concatenating the selected calling code", () => {
  const number = example("GM");
  const parsed = parseRegisterPhone(`00${number.number.slice(1)}`, "GH");
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.e164, number.number);
    assert.equal(parsed.country, "GM");
  }
});

test("rejects invalid and incomplete numbers", () => {
  assert.equal(parseRegisterPhone("", "GH").ok, false);
  assert.equal(parseRegisterPhone("   ", "GH").ok, false);
  assert.equal(parseRegisterPhone("02", "GH").ok, false);
  assert.equal(parseRegisterPhone("12345", "GH").ok, false);
  assert.equal(parseRegisterPhone("+", "GH").ok, false);
  assert.equal(parseRegisterPhone("not-a-number", "GH").ok, false);
  const required = parseRegisterPhone("", "GH");
  assert.equal(required.ok, false);
  if (!required.ok) {
    assert.equal(required.code, "phoneRequired");
  }
});

test("changing the selected calling country reinterprets the same typed digits", () => {
  const ghana = example("GH");
  const typed = ghana.formatNational();
  const asGhana = parseRegisterPhone(typed, "GH");
  const asNigeria = parseRegisterPhone(typed, "NG");

  assert.equal(asGhana.ok, true);
  if (asGhana.ok) {
    assert.equal(asGhana.e164, ghana.number);
  }

  if (asNigeria.ok) {
    assert.notEqual(asNigeria.e164, ghana.number);
    assert.equal(asNigeria.country, "NG");
  } else {
    assert.equal(asNigeria.ok, false);
  }
});

test("a clearly international number updates the detected country without guessing NANPA", () => {
  const liberia = example("LR");
  assert.equal(detectCallingCountry(liberia.formatInternational()), "LR");
  assert.equal(detectCallingCountry("+1"), undefined);
  assert.equal(detectCallingCountry("0241234567"), undefined);
});

test("ambiguous +1 without an area code is not guessed as a country", () => {
  const parsed = parseRegisterPhone("+1", "GH");
  assert.equal(parsed.ok, false);
  assert.equal(detectCallingCountry("+1"), undefined);
});
