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

// A "?" inside a word or before a lower-case letter is a character lost to a wrong file encoding.
const lostCharacter = /[\p{L}}]\?[\p{L}{]|(?:^|\s)\?\p{L}|\s\?\s+\p{Ll}/u;
for (const locale of locales) {
  for (const line of readFileSync(join(messagesDir, `${locale}.json`), "utf8").split("\n")) {
    const text = /^\s*"[^"]+": "(.*)",?\r?$/.exec(line)?.[1];
    if (text && lostCharacter.test(text.replace(/\\n/g, " ").replace(/https?:\S+/g, ""))) {
      console.error(`Lost character in ${locale}: ${line.trim()}`);
      failed = true;
    }
  }
}

if (failed) {
  process.exit(1);
}

console.log(`i18n keys OK (${allKeys.size} keys × ${locales.length} locales)`);
