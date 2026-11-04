/** Pure env gates for the disposable import harness (safe to unit-test without server-only). */

/** True only for local disposable import harness sessions — never in production. */
export function isImportHarnessActive() {
  return process.env.NODE_ENV !== "production" && Boolean(process.env.EPS_IMPORT_HARNESS_URL);
}
