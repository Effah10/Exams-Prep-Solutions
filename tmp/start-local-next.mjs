import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const envFile = fs.readFileSync(path.join(root, "tmp/local-supabase.env"), "utf8").replace(/^\uFEFF/, "");
const fromStatus = Object.fromEntries(
  envFile
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
    }),
);

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: fromStatus.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: fromStatus.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: fromStatus.SERVICE_ROLE_KEY,
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || "http://127.0.0.1:3000",
};

const child = spawn("npm", ["run", "dev", "--", "--port", "3000", "--hostname", "127.0.0.1"], {
  cwd: root,
  env,
  stdio: "inherit",
  shell: true,
});

child.on("exit", (code) => process.exit(code ?? 0));
