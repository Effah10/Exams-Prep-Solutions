import fs from "node:fs";

const labels = { en: "Search", fr: "Recherche", it: "Cerca" };
for (const locale of Object.keys(labels)) {
  const file = `messages/${locale}.json`;
  const source = fs.readFileSync(file, "utf8");
  if (JSON.parse(source).admin.support.searchLabel) continue;
  const placeholder = JSON.stringify(JSON.parse(source).admin.support.searchPlaceholder);
  const needle = `"searchPlaceholder": ${placeholder},`;
  const index = source.indexOf(needle);
  const lineStart = source.lastIndexOf("\n", index) + 1;
  const indent = source.slice(lineStart, index);
  const next = `${source.slice(0, lineStart)}${indent}"searchLabel": "${labels[locale]}",\r\n${source.slice(lineStart)}`;
  fs.writeFileSync(file, next);
  console.log(locale, JSON.parse(next).admin.support.searchLabel);
}
