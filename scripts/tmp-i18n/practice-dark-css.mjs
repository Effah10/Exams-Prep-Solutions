// One-off: route practice.module.css navy usages through theme-aware variables.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("../../src/components/student/practice/practice.module.css", import.meta.url);
let css = readFileSync(file, "utf8");
const eol = css.includes("\r\n") ? "\r\n" : "\n";
css = css.replace(/\r\n/g, "\n");

const replaceOnce = (from, to) => {
  if (!css.includes(from)) throw new Error(`missing: ${from.slice(0, 60)}`);
  css = css.replace(from, to);
};

replaceOnce(
  `.page {\n  --practice-wrong: #b42318;\n`,
  `.page {\n  --practice-wrong: #b42318;\n  --practice-heading: var(--student-navy);\n  --practice-accent: var(--student-navy);\n  --practice-on-accent: #fff;\n`,
);
replaceOnce(
  `:global(.shell[data-theme="dark"]) .page {\n  --practice-wrong: #f97066;\n}`,
  `:global([data-student-shell="true"][data-theme="dark"]) .page {\n  --practice-wrong: #f97066;\n  --practice-heading: var(--student-ink);\n  --practice-accent: var(--student-green);\n  --practice-on-accent: #06120c;\n}`,
);
replaceOnce(`\n:global(.shell[data-theme="dark"]) .title {\n  color: var(--student-ink);\n}\n`, "\n");
if (css.includes(".shell[data-theme")) throw new Error("unexpected remaining .shell selector");

replaceOnce(`.title {\n  margin: 0;\n  color: var(--student-navy);`, `.title {\n  margin: 0;\n  color: var(--practice-heading);`);
replaceOnce(`background: color-mix(in srgb, var(--student-gold) 22%, transparent);\n  color: var(--student-navy);`, `background: color-mix(in srgb, var(--student-gold) 22%, transparent);\n  color: var(--practice-heading);`);
replaceOnce(`.primary {\n  border: 0;\n  background: var(--student-navy);\n  color: #fff;`, `.primary {\n  border: 0;\n  background: var(--practice-accent);\n  color: var(--practice-on-accent);`);
replaceOnce(
  `  border-color: var(--student-navy);\n  background: color-mix(in srgb, var(--student-navy) 8%, var(--student-surface));\n  box-shadow: inset 0 0 0 1px var(--student-navy);`,
  `  border-color: var(--practice-accent);\n  background: color-mix(in srgb, var(--practice-accent) 10%, var(--student-surface));\n  box-shadow: inset 0 0 0 1px var(--practice-accent);`,
);
replaceOnce(
  `.navBtn[data-state="current"] {\n  border-color: var(--student-navy);\n  background: var(--student-navy);\n  color: #fff;`,
  `.navBtn[data-state="current"] {\n  border-color: var(--practice-accent);\n  background: var(--practice-accent);\n  color: var(--practice-on-accent);`,
);
replaceOnce(`.scoreValue {\n  margin: 0;\n  color: var(--student-navy);`, `.scoreValue {\n  margin: 0;\n  color: var(--practice-heading);`);

const left = css.match(/var\(--student-navy\)/g) ?? [];
writeFileSync(file, css.replace(/\n/g, eol));
console.log(`updated; remaining --student-navy uses: ${left.length}`);
