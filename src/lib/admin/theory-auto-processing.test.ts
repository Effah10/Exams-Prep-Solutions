import assert from "node:assert/strict";
import test from "node:test";

import { theoryAutoDisplayStatus, theoryAutoProcessingStatus } from "./theory-auto-processing.ts";

test("processing status never exposes secrets and ignores guide readiness", () => {
  const off = theoryAutoProcessingStatus({});
  assert.equal(off.processingEnabled, false);
  assert.equal(theoryAutoDisplayStatus(off), "paused");
  assert.equal(theoryAutoDisplayStatus(off, { setupRequired: true }), "paused");

  const switchOnNoProvider = theoryAutoProcessingStatus({
    THEORY_AUTO_MARKING: "on",
    THEORY_AI_PROVIDER: "off",
  });
  assert.equal(switchOnNoProvider.processingEnabled, false);
  assert.equal(theoryAutoDisplayStatus(switchOnNoProvider), "unavailable");

  const on = theoryAutoProcessingStatus({
    THEORY_AUTO_MARKING: "on",
    THEORY_AI_PROVIDER: "fake",
    NODE_ENV: "development",
    THEORY_AUTO_MARK_SECRET: "secret-value",
  });
  assert.equal(on.processingEnabled, true);
  assert.equal(on.workerSecretConfigured, true);
  assert.equal(JSON.stringify(on).includes("secret-value"), false);
  assert.equal(theoryAutoDisplayStatus(on), "active");
  assert.equal(theoryAutoDisplayStatus(on, { setupRequired: true }), "active");
});
