import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("success refund, duplicate refund, late success after reversal, and one of two renewals", async () => {
  const connectionString = process.env.EPS_LOCAL_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:55431/postgres";
  const url = new URL(connectionString);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname) && !url.search, "Use a disposable local database");
  const require = createRequire(path.join(root, "scripts/local-016-ticket-reads-verify/package.json"));
  const { Client } = require("pg");
  const db = new Client({ connectionString });
  const sql = readFileSync(path.join(root, "scripts/verify-paystack-refund-transitions.sql"), "utf8");
  await db.connect();
  try {
    const results = await db.query(sql);
    assert.ok(results.some((result: { command: string }) => result.command === "DO"));
  } finally {
    await db.end();
  }
});
