/**
 * Shared guard: only run fixture scripts against the disposable local Supabase stack.
 * Aborts before clients/fixtures if status fails or URLs are non-local.
 */
import { spawnSync } from "node:child_process";

export function assertLocalUrl(url, label) {
  if (!url || !/127\.0\.0\.1|localhost/.test(String(url))) {
    throw new Error(`Refusing non-local ${label}: ${url ?? "(missing)"}`);
  }
}

/**
 * @param {string} root
 * @returns {{
 *   API_URL: string,
 *   DB_URL: string,
 *   ANON_KEY: string,
 *   SERVICE_ROLE_KEY: string,
 *   NEXT_PUBLIC_SUPABASE_URL: string,
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY: string,
 *   SUPABASE_SERVICE_ROLE_KEY: string,
 * }}
 */
export function requireLocalSupabaseEnv(root) {
  const out = spawnSync("npx", ["supabase", "status", "-o", "env"], {
    cwd: root,
    shell: true,
    encoding: "utf8",
  });
  if (out.status !== 0) {
    throw new Error(
      `supabase status failed (exit ${out.status}). Start the disposable local stack before running this script.\n${out.stderr || out.stdout || ""}`,
    );
  }
  const map = {};
  for (const line of String(out.stdout).split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)="?(.*?)"?$/.exec(line.trim());
    if (m) map[m[1]] = m[2];
  }
  assertLocalUrl(map.API_URL, "API_URL");
  assertLocalUrl(map.DB_URL, "DB_URL");
  if (!map.ANON_KEY || !map.SERVICE_ROLE_KEY) {
    throw new Error("supabase status missing ANON_KEY or SERVICE_ROLE_KEY");
  }
  return {
    API_URL: map.API_URL,
    DB_URL: map.DB_URL,
    ANON_KEY: map.ANON_KEY,
    SERVICE_ROLE_KEY: map.SERVICE_ROLE_KEY,
    NEXT_PUBLIC_SUPABASE_URL: map.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: map.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: map.SERVICE_ROLE_KEY,
  };
}
