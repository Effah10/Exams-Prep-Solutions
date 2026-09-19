import assert from "node:assert/strict";
import { test } from "node:test";

import { getExampleNumber } from "libphonenumber-js";
import examples from "libphonenumber-js/mobile/examples";

import {
  parseRegisterPhone,
  type CallingCountry,
} from "../phone/parse.ts";
import { registerSchema } from "./auth.ts";

function example(country: CallingCountry) {
  const number = getExampleNumber(country, examples);
  assert.ok(number, `Missing example number for ${country}`);
  return number;
}

function registerInput(overrides: Record<string, unknown> = {}) {
  return {
    fullName: "Ama Mensah",
    email: "ama@example.com",
    phone: example("GH").formatNational(),
    phoneCountry: "GH",
    countryCode: "GH",
    candidateType: "private",
    password: "password1",
    confirmPassword: "password1",
    ...overrides,
  };
}

test("registration stores a valid phone number in E.164", () => {
  const number = example("NG");
  const parsed = registerSchema.parse(
    registerInput({
      phone: number.formatNational(),
      phoneCountry: "NG",
      countryCode: "GH",
    }),
  );

  assert.equal(parsed.phone, number.number);
  assert.equal(parsed.countryCode, "GH");
  assert.equal("phoneCountry" in parsed, false);
});

test("candidate country stays independent of the phone calling country", () => {
  const number = example("SL");
  const parsed = registerSchema.parse(
    registerInput({
      phone: number.number,
      phoneCountry: "GH",
      countryCode: "NG",
    }),
  );

  assert.equal(parsed.phone, number.number);
  assert.equal(parsed.countryCode, "NG");
  const phone = parseRegisterPhone(parsed.phone, "GH");
  assert.equal(phone.ok, true);
  if (phone.ok) {
    assert.equal(phone.country, "SL");
  }
});

test("server validation rejects a tampered phone payload", () => {
  const invalidCountry = registerSchema.safeParse(
    registerInput({
      phone: "0241234567",
      phoneCountry: "ZZ",
    }),
  );
  const incomplete = registerSchema.safeParse(
    registerInput({
      phone: "02",
      phoneCountry: "GH",
    }),
  );
  const garbage = registerSchema.safeParse(
    registerInput({
      phone: "not-a-phone",
      phoneCountry: "GH",
    }),
  );

  assert.equal(invalidCountry.success, false);
  assert.equal(incomplete.success, false);
  assert.equal(garbage.success, false);
  if (!incomplete.success) {
    assert.equal(incomplete.error.flatten().fieldErrors.phone?.[0], "phoneInvalid");
  }
});

test("manual school names keep punctuation, accents and long official titles", () => {
  const schoolName =
    "St. Mary's Senior High School — Lycée d'Excellence Émile (Cape Coast Campus)";
  assert.ok(schoolName.length > 60);

  const parsed = registerSchema.parse(
    registerInput({
      candidateType: "school",
      schoolName,
    }),
  );

  assert.equal(parsed.schoolName, schoolName);
});

test("private candidates can omit school name", () => {
  const parsed = registerSchema.parse(registerInput({ candidateType: "private", schoolName: "" }));
  assert.equal(parsed.candidateType, "private");
});
