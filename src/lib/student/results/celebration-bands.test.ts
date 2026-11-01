import assert from "node:assert/strict";
import test from "node:test";

import { CELEBRATION_HIGH_SCORE_PERCENT, celebrationScoreBand } from "./celebration-bands.ts";

test("celebration score band uses the existing 80% high-achievement threshold", () => {
  assert.equal(CELEBRATION_HIGH_SCORE_PERCENT, 80);
  assert.equal(celebrationScoreBand(80), "high");
  assert.equal(celebrationScoreBand(90), "high");
  assert.equal(celebrationScoreBand(79.9), "ready");
  assert.equal(celebrationScoreBand(20), "ready");
  assert.equal(celebrationScoreBand(null), "ready");
});
