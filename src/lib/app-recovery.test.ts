import assert from "node:assert/strict";
import test from "node:test";

import { classifyAppRecoveryError } from "./app-recovery.ts";

test("chunk load failures are classified for controlled recovery", () => {
  assert.equal(classifyAppRecoveryError(Object.assign(new Error("Loading chunk 12 failed"), { name: "ChunkLoadError" })), "chunk");
  assert.equal(classifyAppRecoveryError(new Error("Failed to fetch dynamically imported module")), "chunk");
  assert.equal(classifyAppRecoveryError(new Error("Importing a module script failed.")), "chunk");
});

test("session failures point to sign-in", () => {
  assert.equal(classifyAppRecoveryError(new Error("Invalid Refresh Token: Refresh Token Not Found")), "session");
  assert.equal(classifyAppRecoveryError(new Error("Auth session missing!")), "session");
});

test("other errors stay generic", () => {
  assert.equal(classifyAppRecoveryError(new Error("TypeError: undefined is not a function")), "generic");
});
