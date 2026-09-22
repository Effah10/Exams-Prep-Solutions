import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildAvatarObjectPath,
  isOwnedAvatarPath,
  STUDENT_AVATAR_MAX_BYTES,
} from "./constants.ts";
import { processStudentAvatarUpload } from "./process.ts";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

test("isOwnedAvatarPath accepts only the owner's generated webp path", () => {
  const path = buildAvatarObjectPath(USER_A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  assert.equal(isOwnedAvatarPath(USER_A, path), true);
  assert.equal(isOwnedAvatarPath(USER_B, path), false);
  assert.equal(isOwnedAvatarPath(USER_A, `https://cdn.example/${path}`), false);
  assert.equal(isOwnedAvatarPath(USER_A, `${USER_A}/evil.svg`), false);
  assert.equal(isOwnedAvatarPath(USER_A, null), false);
});

function png1x1(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
}

test("processStudentAvatarUpload accepts a real PNG and re-encodes to webp", async () => {
  const file = new File([new Uint8Array(png1x1())], "avatar.png", { type: "image/png" });
  const result = await processStudentAvatarUpload(file);
  assert.equal(result.ok, true);
  if (!result.ok) {
    return;
  }
  assert.equal(result.contentType, "image/webp");
  assert.ok(result.buffer.byteLength > 0);
  assert.ok(result.buffer.byteLength <= STUDENT_AVATAR_MAX_BYTES);
});

test("processStudentAvatarUpload rejects SVG and non-image bytes", async () => {
  const svg = new File([new Uint8Array(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))], "x.svg", {
    type: "image/svg+xml",
  });
  const svgResult = await processStudentAvatarUpload(svg);
  assert.equal(svgResult.ok, false);
  if (!svgResult.ok) {
    assert.equal(svgResult.code, "avatar_unsupported");
  }

  const junk = new File([new Uint8Array(Buffer.from("not-an-image"))], "fake.png", {
    type: "image/png",
  });
  const junkResult = await processStudentAvatarUpload(junk);
  assert.equal(junkResult.ok, false);
  if (!junkResult.ok) {
    assert.equal(junkResult.code, "avatar_unsupported");
  }
});

test("processStudentAvatarUpload rejects oversized payloads", async () => {
  const huge = new File([new Uint8Array(STUDENT_AVATAR_MAX_BYTES + 1)], "big.png", {
    type: "image/png",
  });
  const result = await processStudentAvatarUpload(huge);
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.code, "avatar_too_large");
  }
});
