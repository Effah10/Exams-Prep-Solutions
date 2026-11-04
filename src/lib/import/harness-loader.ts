import "server-only";

import { isImportHarnessActive } from "./harness-flags.ts";

export type HarnessDbModule = typeof import("./harness-db");

export { isImportHarnessActive } from "./harness-flags.ts";

/**
 * Load the disposable Postgres harness. Production always fails closed.
 * webpackIgnore keeps createRequire/pg out of the production bundle.
 */
export async function loadHarnessDb(): Promise<HarnessDbModule> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("The isolated import harness is not available in production.");
  }
  if (!isImportHarnessActive()) {
    throw new Error("EPS_IMPORT_HARNESS_URL is not set");
  }
  return import(
    /* webpackIgnore: true */
    "./harness-db.ts"
  ) as Promise<HarnessDbModule>;
}
