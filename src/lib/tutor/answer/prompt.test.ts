import assert from "node:assert/strict";
import test from "node:test";

import { TUTOR_ANSWER_SYSTEM, TUTOR_SUPPLEMENTARY_SYSTEM } from "./prompt.ts";

test("source-supported and supplementary prompts ask for a final Answer line on direct Maths questions", () => {
  for (const system of [TUTOR_ANSWER_SYSTEM, TUTOR_SUPPLEMENTARY_SYSTEM]) {
    assert.match(system, /direct Mathematics question/i);
    assert.match(system, /Answer:/);
    assert.match(system, /final line/i);
    assert.match(system, /units or multiple solutions/i);
  }
});
