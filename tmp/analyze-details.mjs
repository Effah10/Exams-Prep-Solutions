import fs from "node:fs";

const sciA = JSON.parse(fs.readFileSync("tmp/inspect-sciA-blocks.json", "utf8"));
console.log("=== sciA idx 50..85 ===");
for (let i = 50; i < Math.min(85, sciA.length); i++) {
  const b = sciA[i];
  console.log(i, b.list ? `list:${b.list.numId}:${b.list.format}` : "    ", (b.text || "").slice(0, 140));
}

const eng = JSON.parse(fs.readFileSync("tmp/inspect-eng-blocks.json", "utf8"));
console.log("\n=== eng idx 428..455 (Passage A) ===");
for (let i = 428; i < 455; i++) {
  const b = eng[i];
  console.log(i, b.list ? `list:${b.list.numId}:${b.list.format}` : "    ", (b.text || "").slice(0, 160));
}
console.log("\n=== eng idx 490..515 (Passage B) ===");
for (let i = 490; i < 515; i++) {
  const b = eng[i];
  console.log(i, b.list ? `list:${b.list.numId}:${b.list.format}` : "    ", (b.text || "").slice(0, 160));
}
console.log("\n=== eng idx 570..605 (Part B Literature) ===");
for (let i = 570; i < 605; i++) {
  const b = eng[i];
  console.log(i, b.list ? `list:${b.list.numId}:${b.list.format}` : "    ", (b.text || "").slice(0, 160));
}
console.log("\n=== eng: count Question N headings ===");
const qNums = [];
for (const b of eng) {
  const m = /^Question\s+(\d+)\b/i.exec((b.text || "").trim());
  if (m) qNums.push(Number(m[1]));
}
console.log("count:", qNums.length, "min:", Math.min(...qNums), "max:", Math.max(...qNums));
const missing = [];
for (let n = 1; n <= 100; n++) if (!qNums.includes(n)) missing.push(n);
console.log("missing 1..100:", missing);
