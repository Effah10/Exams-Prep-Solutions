import fs from "node:fs";

const status = Object.fromEntries(
  fs
    .readFileSync("tmp/local-supabase.env", "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).replace(/^"|"$/g, "").trim()];
    }),
);

const appUrl = "http://127.0.0.1:3000";
const body = [
  `# Generated for local figure verification — do not commit secrets.`,
  `NEXT_PUBLIC_SUPABASE_URL=${status.API_URL}`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY=${status.ANON_KEY}`,
  `NEXT_PUBLIC_APP_URL=${appUrl}`,
  `SUPABASE_SERVICE_ROLE_KEY=${status.SERVICE_ROLE_KEY}`,
  "",
].join("\n");

fs.writeFileSync(".env.development.local", body, "utf8");
console.log(
  JSON.stringify(
    {
      wrote: ".env.development.local",
      host: new URL(status.API_URL).host,
      appUrl,
    },
    null,
    2,
  ),
);
