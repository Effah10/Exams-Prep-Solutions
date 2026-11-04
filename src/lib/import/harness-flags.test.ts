import assert from "node:assert/strict";
import test from "node:test";

import { isImportHarnessActive } from "./harness-flags.ts";

function setEnv(name: string, value: string | undefined) {
  const env = process.env as Record<string, string | undefined>;
  if (value === undefined) delete env[name];
  else env[name] = value;
}

test("import harness is inactive in production even when fixture and harness URL env are set", () => {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    EPS_ALLOW_DEV_FIXTURES: process.env.EPS_ALLOW_DEV_FIXTURES,
    EPS_IMPORT_HARNESS_URL: process.env.EPS_IMPORT_HARNESS_URL,
  };
  setEnv("NODE_ENV", "production");
  setEnv("EPS_ALLOW_DEV_FIXTURES", "1");
  setEnv("EPS_IMPORT_HARNESS_URL", "postgresql://localhost/harness");
  try {
    assert.equal(isImportHarnessActive(), false);
  } finally {
    setEnv("NODE_ENV", previous.NODE_ENV);
    setEnv("EPS_ALLOW_DEV_FIXTURES", previous.EPS_ALLOW_DEV_FIXTURES);
    setEnv("EPS_IMPORT_HARNESS_URL", previous.EPS_IMPORT_HARNESS_URL);
  }
});

test("import harness is active only outside production when the harness URL is set", () => {
  const previous = {
    NODE_ENV: process.env.NODE_ENV,
    EPS_IMPORT_HARNESS_URL: process.env.EPS_IMPORT_HARNESS_URL,
  };
  setEnv("NODE_ENV", "development");
  setEnv("EPS_IMPORT_HARNESS_URL", "postgresql://localhost/harness");
  try {
    assert.equal(isImportHarnessActive(), true);
    setEnv("EPS_IMPORT_HARNESS_URL", undefined);
    assert.equal(isImportHarnessActive(), false);
  } finally {
    setEnv("NODE_ENV", previous.NODE_ENV);
    setEnv("EPS_IMPORT_HARNESS_URL", previous.EPS_IMPORT_HARNESS_URL);
  }
});
