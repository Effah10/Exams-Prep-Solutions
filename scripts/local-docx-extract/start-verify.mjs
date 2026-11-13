/**
 * Starts Next against the local Supabase stack for import verification.
 * Does not write .env.local. Refuses non-local URLs.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(path.join(root, "package.json"));

function run(cmd, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: root, env, stdio: "inherit", shell: true });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}

async function supabaseEnv() {
  const { execFileSync } = await import("node:child_process");
  const out = execFileSync("npx", ["supabase", "status", "-o", "env"], {
    cwd: root,
    encoding: "utf8",
    shell: true,
  });
  const map = {};
  for (const line of out.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (match) map[match[1]] = match[2];
  }
  if (!/127\.0\.0\.1|localhost/.test(map.API_URL || "")) {
    throw new Error("Refusing non-local Supabase API URL");
  }
  return map;
}

const map = await supabaseEnv();
const env = {
  ...process.env,
  LOCAL_SUPABASE_URL: map.API_URL,
  LOCAL_SUPABASE_SERVICE_ROLE_KEY: map.SERVICE_ROLE_KEY,
  LOCAL_SUPABASE_DB_URL: map.DB_URL,
  NEXT_PUBLIC_SUPABASE_URL: map.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: map.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: map.SERVICE_ROLE_KEY,
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
  THEORY_AUTO_MARKING: "on",
  THEORY_AI_PROVIDER: "fake",
  THEORY_AUTO_MARK_SECRET: "local-synthetic-theory-auto",
};

await run("node", ["scripts/local-security-test/seed-accounts.mjs"], env);
await run("node", ["scripts/local-supabase-walkthrough/seed.mjs"], env);
await run("npm", ["run", "dev"], env);
