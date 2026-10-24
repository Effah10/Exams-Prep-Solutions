import assert from "node:assert/strict";
import { test } from "node:test";

import { getExampleNumber } from "libphonenumber-js";
import examples from "libphonenumber-js/mobile/examples";

import {
  parseRegisterPhone,
  type CallingCountry,
} from "../phone/parse.ts";
import {
  profileSchema,
  registerSchema,
  STUDENT_PROFILE_UPDATE_COLUMNS,
  studentProfileHasPrivilegedTampering,
  toStudentProfileUpdateRow,
} from "./auth.ts";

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
    password: "Abcdefghijklm1!",
    confirmPassword: "Abcdefghijklm1!",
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

test("profile updates use registration phone validation and allowlisted columns", () => {
  const number = example("GH");
  const parsed = profileSchema.parse({
    fullName: "Ama Mensah",
    phone: number.formatNational(),
    phoneCountry: "GH",
    countryCode: "NG",
    candidateType: "private",
  });

  assert.equal(parsed.phone, number.number);
  assert.equal(parsed.countryCode, "NG");
  assert.deepEqual(toStudentProfileUpdateRow(parsed), {
    full_name: "Ama Mensah",
    phone: number.number,
    country_code: "NG",
    candidate_type: "private",
    school_name: null,
  });
  assert.deepEqual([...STUDENT_PROFILE_UPDATE_COLUMNS], [
    "full_name",
    "phone",
    "country_code",
    "candidate_type",
    "school_name",
    "avatar_path",
  ]);
});

test("profile schema rejects privileged-looking payloads without accepting role fields", () => {
  const number = example("GH");
  const formData = new FormData();
  formData.set("fullName", "Ama Mensah");
  formData.set("phone", number.formatNational());
  formData.set("phoneCountry", "GH");
  formData.set("countryCode", "GH");
  formData.set("candidateType", "private");
  formData.set("role", "admin");
  formData.set("is_active", "false");

  assert.equal(studentProfileHasPrivilegedTampering(formData), true);

  const clean = new FormData();
  clean.set("fullName", "Ama Mensah");
  assert.equal(studentProfileHasPrivilegedTampering(clean), false);

  const avatarTamper = new FormData();
  avatarTamper.set("fullName", "Ama Mensah");
  avatarTamper.set("avatarPath", `${"11111111-1111-4111-8111-111111111111"}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`);
  assert.equal(studentProfileHasPrivilegedTampering(avatarTamper), true);

  const avatarUrlTamper = new FormData();
  avatarUrlTamper.set("avatarUrl", "https://evil.example/x.webp");
  assert.equal(studentProfileHasPrivilegedTampering(avatarUrlTamper), true);
});
