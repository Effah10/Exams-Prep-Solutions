/**
 * Hit every import-save-harness route against a production `next start` server.
 * Expects HTTP 404 even when EPS_ALLOW_DEV_FIXTURES=1 and EPS_IMPORT_HARNESS_URL are set
 * on the server process. Also rejects any response that still renders harness UI.
 *
 *   node scripts/local-security-test/verify-prod-harness-deny.mjs [baseUrl]
 */
const base = (process.argv[2] || "http://127.0.0.1:3000").replace(/\/$/, "");
const paths = [
  "/dev/import-save-harness",
  "/dev/import-save-harness/sample",
  "/dev/import-save-harness/00000000-0000-4000-8000-000000000001",
  "/dev/import-save-harness/paper/00000000-0000-4000-8000-000000000010",
];

async function main() {
  const results = [];
  for (const path of paths) {
    const response = await fetch(`${base}${path}`, { redirect: "manual", method: "GET" });
    const text = await response.text();
    const harnessUi = /Kofi Mensah|Import batches|disposable-import|listHarnessBatches/i.test(text);
    results.push({
      path,
      status: response.status,
      denied: response.status === 404,
      harnessUi,
    });
  }

  // Related action gate: production process must keep the harness inactive.
  process.env.NODE_ENV = "production";
  process.env.EPS_ALLOW_DEV_FIXTURES = "1";
  process.env.EPS_IMPORT_HARNESS_URL = "postgresql://localhost/harness";
  const { isImportHarnessActive } = await import("../../src/lib/import/harness-flags.ts");
  const actionGateActive = isImportHarnessActive();

  const failed = results.filter((row) => !row.denied || row.harnessUi);
  for (const row of results) {
    console.log(`${row.denied && !row.harnessUi ? "OK" : "FAIL"} ${row.status} ${row.path}`);
  }
  console.log(`${actionGateActive ? "FAIL" : "OK"} action-gate-active=${actionGateActive}`);

  if (failed.length || actionGateActive) {
    console.error(`Harness deny check failed.`);
    process.exitCode = 1;
    return;
  }
  console.log("All harness routes returned HTTP 404 under production with fixtures enabled; action gate inactive.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
