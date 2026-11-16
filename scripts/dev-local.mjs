/**
 * Start Next.js against the local eps-local-isolated Supabase stack only.
 * Does not read hosted credentials from .env.local for the runtime process env.
 *
 *   npm run dev:local
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function parseStatusEnv(raw) {
  const map = {};
  for (const line of String(raw).split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)="?(.*?)"?\s*$/);
    if (match) map[match[1]] = match[2];
  }
  return map;
}

function assertLocal(url, label) {
  if (!/127\.0\.0\.1|localhost/.test(url || "")) {
    throw new Error(`Refusing non-local ${label}: ${url}`);
  }
}

const status = spawn("npx", ["supabase", "status", "-o", "env"], {
  cwd: process.cwd(),
  shell: true,
  stdio: ["ignore", "pipe", "pipe"],
});

let raw = "";
status.stdout.on("data", (chunk) => {
  raw += chunk;
});
status.stderr.on("data", (chunk) => {
  raw += chunk;
});

status.on("exit", (code) => {
  if (code !== 0) {
    console.error("supabase status failed. Is eps-local-isolated running?");
    process.exit(code || 1);
  }
  const map = parseStatusEnv(raw);
  assertLocal(map.API_URL, "API_URL");
  const appUrl = "http://127.0.0.1:3000";
  const env = {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: map.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: map.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: map.SERVICE_ROLE_KEY,
    NEXT_PUBLIC_APP_URL: appUrl,
  };
  console.log(`dev:local → Next ${appUrl} against ${map.API_URL}`);
  const child = spawn("npx", ["next", "dev", "-H", "127.0.0.1", "-p", "3000"], {
    cwd: process.cwd(),
    shell: true,
    env,
    stdio: "inherit",
  });
  child.on("exit", (childCode) => process.exit(childCode ?? 0));
});
