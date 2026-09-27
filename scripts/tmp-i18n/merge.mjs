// Usage: node scripts/tmp-i18n/merge.mjs <patch.json>
// patch.json: { "en": {...}, "fr": {...}, "it": {...} } deep-merged into messages/<locale>.json
import { readFileSync, writeFileSync } from "node:fs";

const patch = JSON.parse(readFileSync(process.argv[2], "utf8"));

function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      target[key] = merge(target[key] && typeof target[key] === "object" ? target[key] : {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

for (const [locale, values] of Object.entries(patch)) {
  const file = `messages/${locale}.json`;
  const current = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, `${JSON.stringify(merge(current, values), null, 2)}\n`);
  console.log(`merged ${file}`);
}
