import assert from "node:assert/strict";
import test from "node:test";

import { compareImportStamps, importStampMicros } from "./import-stamp.ts";

test("postgres text and jsonb timestamps are the same instant", () => {
  assert.equal(
    compareImportStamps("2026-10-02 12:45:08.668805+00", "2026-10-02T12:45:08.668805+00:00"),
    0,
  );
});

test("millisecond rounding is not the same instant as the stored microseconds", () => {
  assert.equal(
    compareImportStamps("2026-10-02T12:45:08.668Z", "2026-10-02 12:45:08.668805+00"),
    -1,
  );
  assert.notEqual(importStampMicros("2026-10-02T12:45:08.668Z"), importStampMicros("2026-10-02 12:45:08.668805+00"));
});

test("timestamps inside one millisecond stay ordered", () => {
  assert.equal(
    compareImportStamps("2026-10-02 13:41:33.193100+00", "2026-10-02 13:41:33.193900+00"),
    -1,
  );
});

test("a later database write is newer than the editor stamp", () => {
  assert.equal(
    compareImportStamps("2026-10-02 13:44:23.958184+00", "2026-10-02 13:41:33.1936+00"),
    1,
  );
});
