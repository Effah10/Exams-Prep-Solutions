/**
 * Point .env.local at the running Docker Supabase for figure verification.
 * Keeps a backup as .env.local.hosted.bak (gitignored via .env*).
 */
import fs from "node:fs";

function parseEnv(file) {
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
      }),
  );
}

const status = parseEnv("tmp/local-supabase.env");
const source = fs.existsSync(".env.local.hosted.bak")
  ? fs.readFileSync(".env.local.hosted.bak", "utf8")
  : fs.readFileSync(".env.local", "utf8");
if (!fs.existsSync(".env.local.hosted.bak")) {
  fs.writeFileSync(".env.local.hosted.bak", source, "utf8");
}

const replacements = {
  NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
};

let next = source.replace(/^\uFEFF/, "");
for (const [key, value] of Object.entries(replacements)) {
  const pattern = new RegExp(`^${key}=.*$`, "m");
  if (pattern.test(next)) next = next.replace(pattern, `${key}=${value}`);
  else next += `\n${key}=${value}\n`;
}
fs.writeFileSync(".env.local", next, "utf8");
console.log(
  JSON.stringify(
    {
      backedUp: ".env.local.hosted.bak",
      host: new URL(status.API_URL).host,
      appUrl: "http://127.0.0.1:3000",
      urlQuoted: false,
    },
    null,
    2,
  ),
);
