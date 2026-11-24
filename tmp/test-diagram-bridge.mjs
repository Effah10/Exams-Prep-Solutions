import assert from "node:assert/strict";
import { extractDocx } from "../src/lib/import/docx/index.ts";
import { readFileSync } from "fs";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const out = extractDocx(buf);
assert.equal(out.status, "ok");
const q31 = out.result.questions.find((q) => q.sourceNumber === 31);
const q32 = out.result.questions.find((q) => q.sourceNumber === 32);
assert.ok(q31 && q32);
assert.ok(!/Use the diagram below to answer question 32/i.test(q31.explanation ?? ""));
assert.match(q32.stem, /Use the diagram below to answer question 32/i);
assert.equal(q31.warnings.some((w) => w.code === "unsupported_content" && w.paragraphs?.includes(258)), false);
assert.ok(q32.assets.some((a) => a.paragraph === 258 && a.recoverable));
console.log("diagram bridge ok");
