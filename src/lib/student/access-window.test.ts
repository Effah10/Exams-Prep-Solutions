import assert from "node:assert/strict";
import { test } from "node:test";
import { extendAccessWindow } from "./access-window.ts";

test("consecutive purchases extend the displayed window without crossing a gap", () => {
  const result = extendAccessWindow("2026-12-28T10:00:00Z", [
    { starts_at: "2026-12-28T10:00:00+00:00", expires_at: "2027-01-04T10:00:00Z" },
    { starts_at: "2027-01-05T10:00:00Z", expires_at: "2027-01-12T10:00:00Z" },
  ]);
  assert.equal(result.currentPeriodEndsAt, "2026-12-28T10:00:00Z");
  assert.equal(result.expiresAt, "2027-01-04T10:00:00Z");
  assert.equal(result.upcoming.length, 1);
});
