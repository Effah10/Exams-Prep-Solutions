import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function flatten(value, prefix = "") {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.entries(value).flatMap(([key, nested]) =>
      flatten(nested, prefix ? `${prefix}.${key}` : key),
    );
  }

  return [prefix];
}

const messagesDir = join(dirname(fileURLToPath(import.meta.url)), "..", "messages");
const locales = ["en", "fr", "it"];
const maps = Object.fromEntries(
  locales.map((locale) => {
    const json = JSON.parse(readFileSync(join(messagesDir, `${locale}.json`), "utf8"));
    return [locale, new Set(flatten(json))];
  }),
);

const allKeys = new Set(locales.flatMap((locale) => [...maps[locale]]));
let failed = false;

for (const locale of locales) {
  for (const key of allKeys) {
    if (!maps[locale].has(key)) {
      console.error(`Missing in ${locale}: ${key}`);
      failed = true;
    }
  }
}

if (failed) {
  process.exit(1);
}

console.log(`i18n keys OK (${allKeys.size} keys × ${locales.length} locales)`);
