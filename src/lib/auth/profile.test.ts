import assert from "node:assert/strict";
import { test } from "node:test";

import { AUTH_PROFILE_COLUMNS, mapAuthProfileRow } from "./profile-fields.ts";
import { isAvatarSchemaMissingError, isOwnedAvatarPath } from "../student/avatar/constants.ts";
import { studentInitials } from "../student/profile-display.ts";

test("auth profile select list excludes avatar_path (pre-013 safe)", () => {
  assert.equal(AUTH_PROFILE_COLUMNS.includes("avatar_path"), false);
  assert.match(AUTH_PROFILE_COLUMNS, /\bid\b/);
  assert.match(AUTH_PROFILE_COLUMNS, /\brole\b/);
  assert.match(AUTH_PROFILE_COLUMNS, /\bis_active\b/);
});

test("mapAuthProfileRow maps identity fields and leaves avatarPath null for login", () => {
  const profile = mapAuthProfileRow({
    id: "11111111-1111-4111-8111-111111111111",
    role: "student",
    full_name: "Kwame Mensah",
    phone: "+233241234567",
    country_code: "GH",
    candidate_type: "school",
    school_name: "Fixture School",
    is_active: true,
  });

  assert.ok(profile);
  assert.equal(profile!.role, "student");
  assert.equal(profile!.isActive, true);
  assert.equal(profile!.fullName, "Kwame Mensah");
  assert.equal(profile!.avatarPath, null);
});

test("undefined avatar_path column (42703) is treated as pre-013 schema gap", () => {
  assert.equal(
    isAvatarSchemaMissingError({
      code: "42703",
      message: "column profiles.avatar_path does not exist",
    }),
    true,
  );
  assert.equal(
    isAvatarSchemaMissingError({
      code: "PGRST204",
      message: "Could not find the 'avatar_path' column of 'profiles' in the schema cache",
    }),
    true,
  );
  assert.equal(isAvatarSchemaMissingError({ code: "42501", message: "permission denied" }), false);
});

test("shell initials fallback works without an avatar path", () => {
  const userId = "11111111-1111-4111-8111-111111111111";
  const other = "22222222-2222-4222-8222-222222222222";
  assert.equal(isOwnedAvatarPath(userId, null), false);
  assert.equal(
    isOwnedAvatarPath(userId, `${other}/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp`),
    false,
  );
  assert.equal(studentInitials("Ama Mensah"), "AM");
});
