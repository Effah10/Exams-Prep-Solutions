import "server-only";

import { parseTheoryAiConfig, type TheoryAiConfig } from "./config";

let cached: TheoryAiConfig | undefined;
let reported = false;

export function getTheoryAiConfig(): TheoryAiConfig {
  cached ??= parseTheoryAiConfig(process.env);
  if (!cached.enabled && cached.reason === "invalid" && !reported) {
    reported = true;
    console.error(`[theory-ai] disabled: ${cached.problems.join("; ")}`);
  }
  return cached;
}
