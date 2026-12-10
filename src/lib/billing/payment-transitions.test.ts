import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("success refund, duplicate refund, late success after reversal, and one of two renewals", () => {
  const sql = readFileSync(path.join(root, "scripts/verify-paystack-refund-transitions.sql"));
  const result = spawnSync(
    "docker",
    ["exec", "-i", "supabase_db_eps-local-isolated", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(`${result.stdout}\n${result.stderr}`, /payment transition regressions passed|DO/);
});
