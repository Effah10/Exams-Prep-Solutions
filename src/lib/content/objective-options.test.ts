import assert from "node:assert/strict";
import test from "node:test";

import { parseObjectiveOptions } from "./objective-options.ts";

const prose = [{ label: "Prose", options: [[1, 10], [11, 20]] }];

test("alternative sets accept hyphens and the dashes Word inserts", () => {
  for (const dash of ["-", "\u2013", "\u2014"]) {
    assert.deepEqual(parseObjectiveOptions(`Prose: 1${dash}10 | 11 ${dash} 20`, 50), prose);
  }
  assert.equal(parseObjectiveOptions("Prose: 1?10 | 11?20", 50), null);
});

test("several sections and Windows line endings are kept in order", () => {
  assert.deepEqual(parseObjectiveOptions("Prose: 1-5 | 6-10\r\nDrama: 11-15 | 16-20 | 21-25", 30), [
    { label: "Prose", options: [[1, 5], [6, 10]] },
    { label: "Drama", options: [[11, 15], [16, 20], [21, 25]] },
  ]);
  assert.deepEqual(parseObjectiveOptions("  ", 30), []);
});

test("overlapping, unequal, single or out-of-range sets are refused", () => {
  for (const value of ["Prose: 1-10 | 10-19", "Prose: 1-10 | 11-15", "Prose: 1-10", "Prose: 1-10 | 11-51", "Prose: 0-9 | 10-19", ": 1-10 | 11-20", "Prose: 1-5 | 6-10\nDrama: 5-9 | 11-15"]) {
    assert.equal(parseObjectiveOptions(value, 50), null, value);
  }
});
