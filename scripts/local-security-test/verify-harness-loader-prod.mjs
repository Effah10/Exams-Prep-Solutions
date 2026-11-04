/**
 * Prove loadHarnessDb fails closed under NODE_ENV=production with fixtures enabled.
 * Stubs the server-only package for this Node process only.
 */
import Module from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = Module.createRequire(path.join(root, "package.json"));

// Replace server-only with a no-op before loading the harness loader.
const serverOnlyPath = require.resolve("server-only");
require.cache[serverOnlyPath] = {
  id: serverOnlyPath,
  filename: serverOnlyPath,
  loaded: true,
  exports: {},
  children: [],
  paths: [],
};

process.env.NODE_ENV = "production";
process.env.EPS_ALLOW_DEV_FIXTURES = "1";
process.env.EPS_IMPORT_HARNESS_URL = "postgresql://localhost/harness";

const { isImportHarnessActive, loadHarnessDb } = await import(
  pathToFileURL(path.join(root, "src/lib/import/harness-loader.ts")).href + `?t=${Date.now()}`
);

if (isImportHarnessActive()) {
  console.error("FAIL: isImportHarnessActive() true in production");
  process.exitCode = 1;
} else {
  console.log("OK isImportHarnessActive() false in production with fixtures");
}

try {
  await loadHarnessDb();
  console.error("FAIL: loadHarnessDb() resolved in production");
  process.exitCode = 1;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (/not available in production/i.test(message)) {
    console.log("OK loadHarnessDb() denied in production");
  } else {
    console.error(`FAIL: unexpected error: ${message}`);
    process.exitCode = 1;
  }
}
