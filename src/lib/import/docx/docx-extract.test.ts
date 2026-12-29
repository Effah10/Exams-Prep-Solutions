import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { deflateRawSync } from "node:zlib";

import { decodeRichTable } from "../../content/rich-table.ts";
import { extractDocx, extractPaperDocx } from "./index.ts";
import { runsToRich } from "./extract.ts";

test("part-level model answers stay with their parent and a split command completes both nested prompts", () => {
  const source = [
    p("THEORY"),
    p("1. (a) Define atmospheric pressure."),
    p("(b) State"),
    p("(i) two effects of air masses on the environment"),
    p("(ii) three ways by which global warming can be reduced"),
    p("Model Answer:"),
    p("Effects of air masses on the environment:"),
    p("They bring changes in temperature and humidity."),
    p("Ways by which global warming can be reduced:"),
    p("Reducing deforestation and planting more trees."),
    p("2. Explain the water cycle."),
  ].join("");
  const result = extractPaperDocx(docx(source, WORD_LISTS));
  assert.equal(result.status, "ok");
  const section = result.result.sections.find((item) => item.kind === "theory");
  assert.ok(section);
  const part = section.extraction.questions[0].parts.find((item) => item.label === "b");
  assert.ok(part);
  assert.equal(part.prompt, "");
  assert.deepEqual(part.parts.map((item) => item.prompt), [
    "State two effects of air masses on the environment",
    "State three ways by which global warming can be reduced",
  ]);
  assert.equal(part.suggestedAnswer, null);
  assert.match(part.parts[0].suggestedAnswer?.blocks[0]?.text ?? "", /humidity/);
  assert.match(part.parts[1].suggestedAnswer?.blocks[0]?.text ?? "", /deforestation/);
});

// ---------------------------------------------------------------- Synthetic DOCX builder

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Buffer) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function zip(files: Record<string, string>, deflate = true): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content, "utf8");
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc32(raw), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

type R = string | { t: string; b?: boolean; i?: boolean; hl?: string; sup?: boolean; sub?: boolean };
const run = (r: R) => {
  const { t, b, i, hl, sup, sub } = typeof r === "string" ? { t: r } : r;
  const script = sup ? '<w:vertAlign w:val="superscript"/>' : sub ? '<w:vertAlign w:val="subscript"/>' : "";
  const props = `${b ? "<w:b/>" : ""}${i ? "<w:i/>" : ""}${hl ? `<w:highlight w:val="${hl}"/>` : ""}${script}`;
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
};

const structuredTable = (rows: { heading?: boolean; cells: { text: string; span?: number }[] }[]) =>
  `<w:tbl>${rows
    .map(
      (row) =>
        `<w:tr>${row.heading ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${row.cells
          .map((cell) => {
            const span = cell.span && cell.span > 1 ? `<w:gridSpan w:val="${cell.span}"/>` : "";
            return `<w:tc>${span ? `<w:tcPr>${span}</w:tcPr>` : ""}<w:p>${run(cell.text)}</w:p></w:tc>`;
          })
          .join("")}</w:tr>`,
    )
    .join("")}</w:tbl>`;
/** A paragraph; `num` is [numId, ilvl] for Word list numbering. */
const p = (runs: R[] | R, num?: [number, number], extra = "") =>
  `<w:p>${num ? `<w:pPr><w:numPr><w:ilvl w:val="${num[1]}"/><w:numId w:val="${num[0]}"/></w:numPr></w:pPr>` : ""}${(Array.isArray(runs) ? runs : [runs]).map(run).join("")}${extra}</w:p>`;

type Abstract = { id: number; levels: [string, string][] };
function numberingXml(abstracts: Abstract[], nums: { id: number; abstract: number; start?: [number, number] }[]) {
  const a = abstracts
    .map((x) => `<w:abstractNum w:abstractNumId="${x.id}">${x.levels.map(([fmt, text], i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`).join("")}</w:abstractNum>`)
    .join("");
  const n = nums
    .map((x) => `<w:num w:numId="${x.id}"><w:abstractNumId w:val="${x.abstract}"/>${x.start ? `<w:lvlOverride w:ilvl="${x.start[0]}"><w:startOverride w:val="${x.start[1]}"/></w:lvlOverride>` : ""}</w:num>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${NS}>${a}${n}</w:numbering>`;
}

function docx(body: string, numbering?: string, extra: Record<string, string> = {}) {
  return zip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ...(numbering ? { "word/numbering.xml": numbering } : {}),
    ...extra,
  });
}

function extract(buf: Buffer) {
  const out = extractDocx(buf);
  assert.equal(out.status, "ok", out.status === "rejected" ? out.message : "");
  return (out as Extract<typeof out, { status: "ok" }>).result;
}

const codes = (q: { warnings: { code: string }[] }) => q.warnings.map((w) => w.code);

// Question list uses numId 7; each option list has its own abstract, as Word produces.
const WORD_LISTS = numberingXml(
  [
    { id: 30, levels: [["decimal", "%1."]] },
    { id: 31, levels: [["upperLetter", "%1."]] },
    { id: 32, levels: [["upperRoman", "%1."]] },
    { id: 33, levels: [["upperLetter", "%1."]] },
    { id: 34, levels: [["upperLetter", "%1."]] },
  ],
  [
    { id: 7, abstract: 30 },
    { id: 11, abstract: 31 },
    { id: 12, abstract: 32 },
    { id: 13, abstract: 33 },
    { id: 14, abstract: 34 },
  ],
);

// ---------------------------------------------------------------- Tests

test("Word-numbered questions keep order, statements, options and bold candidates", () => {
  const body = [
    p({ t: "MOCK PAPER 2031", b: true }),
    p(["Synthetic stem one with ", { t: "emphasis", b: true }, " inside"], [7, 0]),
    p("alpha", [11, 0]),
    p({ t: "beta", b: true }, [11, 0]),
    p("gamma", [11, 0]),
    p("delta", [11, 0]),
    p({ t: "Explanation for one.", b: true, i: true }),
    p(""),
    p("Synthetic stem two", [7, 0]),
    p("first statement", [12, 0]),
    p("second statement", [12, 0]),
    p("third statement", [12, 0]),
    p(""),
    p({ t: "I only", b: true }, [13, 0]),
    p("II only", [13, 0]),
    p("I and III only", [13, 0]),
    p("I, II and III", [13, 0]),
    p({ t: "Explanation for two.", i: true }),
    p("Synthetic stem three", [7, 0]),
    p("one", [14, 0]),
    p("two", [14, 0]),
    p({ t: "three", b: true }, [14, 0]),
    p("four", [14, 0]),
    p({ t: "Explanation for three.", i: true }),
  ].join("");
  const result = extract(docx(body, WORD_LISTS));

  assert.equal(result.questions.length, 3);
  assert.deepEqual(result.questions.map((q) => q.sourceNumber), [1, 2, 3]);
  const [q1, q2, q3] = result.questions;
  assert.equal(q1.stem, "Synthetic stem one with **emphasis** inside");
  assert.deepEqual(q1.options.map((o) => o.label), ["A", "B", "C", "D"]);
  assert.equal(q1.options[1].text, "beta");
  assert.equal(q1.answer.status, "candidate");
  assert.equal(q1.answer.label, "B");
  assert.equal(q1.answer.basis, "formatting");
  assert.equal(q1.explanation, "Explanation for one.");
  assert.equal(q1.reviewStatus, "needs_confirmation");

  assert.deepEqual(q2.statements.map((s) => s.label), ["I", "II", "III"]);
  assert.equal(q2.options.length, 4, "statements are not options");
  assert.equal(q2.questionText, "Synthetic stem two\n\nI. first statement\nII. second statement\nIII. third statement");
  assert.equal(q2.answer.label, "A");
  assert.equal(q3.answer.label, "C");
  assert.deepEqual(result.preamble.map((x) => x.text), ["MOCK PAPER 2031"]);
  assert.equal(result.paperSuggestions.find((s) => s.field === "year")?.value, "2031");
  assert.equal(result.paperSuggestions.find((s) => s.field === "session")?.source, "missing");
});

test("no bold option leaves the answer unset and asks for review", () => {
  const body = [p("Stem", [7, 0]), p("a", [11, 0]), p("b", [11, 0]), p(["c ", { t: "partly", b: true }], [11, 0]), p({ t: "d", hl: "yellow" }, [11, 0]), p("Why.")].join("");
  const [q] = extract(docx(body, WORD_LISTS)).questions;
  assert.equal(q.answer.status, "missing");
  assert.equal(q.answer.label, null);
  assert.ok(codes(q).includes("missing_answer_candidate"));
  assert.ok(codes(q).includes("weak_answer_signal"), "partial bold and highlight are reported, not used");
  assert.equal(q.reviewStatus, "needs_attention");
});

test("several bold options are never resolved automatically", () => {
  const body = [p("Stem", [7, 0]), p({ t: "a", b: true }, [11, 0]), p({ t: "b", b: true }, [11, 0]), p("c", [11, 0]), p("d", [11, 0]), p("Why.")].join("");
  const [q] = extract(docx(body, WORD_LISTS)).questions;
  assert.equal(q.answer.status, "multiple");
  assert.equal(q.answer.optionIndex, null);
  assert.ok(codes(q).includes("multiple_answer_candidates"));
});

test("bold words in the stem do not count as answer marking", () => {
  const body = [p(["Which is ", { t: "NOT", b: true }, " true?"], [7, 0]), p("a", [11, 0]), p("b", [11, 0]), p("c", [11, 0]), p("d", [11, 0]), p("Why.")].join("");
  const [q] = extract(docx(body, WORD_LISTS)).questions;
  assert.equal(q.stem, "Which is **NOT** true?");
  assert.equal(q.answer.status, "missing");
});

test("typed numbering variations are recognised and flagged as typed", () => {
  const body = [
    p("1. First typed stem"),
    p("A. one"),
    p({ t: "B. two", b: true }),
    p("C. three"),
    p("D. four"),
    p("An explanation."),
    p("Q2) Second typed stem"),
    p("(i) statement one"),
    p("(ii) statement two"),
    p("(a) yes"),
    p("(b) no"),
    p({ t: "(c) both", b: true }),
    p("(d) neither"),
  ].join("");
  const result = extract(docx(body));
  assert.equal(result.questions.length, 2);
  const [q1, q2] = result.questions;
  assert.equal(q1.stem, "First typed stem");
  assert.equal(q1.answer.label, "B");
  assert.equal(q1.options[1].text, "two");
  assert.equal(q1.numbering, "typed");
  assert.ok(!codes(q1).includes("manual_numbering"));
  assert.equal(q2.sourceNumber, 2);
  assert.deepEqual(q2.statements.map((s) => s.label), ["I", "II"]);
  assert.deepEqual(q2.options.map((o) => o.label), ["A", "B", "C", "D"]);
  assert.equal(q2.answer.label, "C");
  assert.ok(codes(q2).includes("missing_explanation"));
});

test("continued option lists and numbering gaps are flagged, not corrected", () => {
  const numbering = numberingXml(
    [
      { id: 1, levels: [["decimal", "%1."]] },
      { id: 2, levels: [["upperLetter", "%1."]] },
    ],
    [
      { id: 1, abstract: 1 },
      { id: 3, abstract: 1, start: [0, 5] },
      { id: 2, abstract: 2 },
      { id: 4, abstract: 2 },
    ],
  );
  const body = [
    p("First", [1, 0]),
    ...["a", "b", "c"].map((t) => p(t, [2, 0])),
    p({ t: "d", b: true }, [2, 0]),
    p("Why."),
    p("Restarted at five", [3, 0]),
    ...["e", "f", "g"].map((t) => p(t, [4, 0])),
    p({ t: "h", b: true }, [4, 0]),
    p("Why."),
  ].join("");
  const result = extract(docx(body, numbering));
  const [q1, q2] = result.questions;
  assert.equal(q1.sourceNumber, 1);
  assert.equal(q2.sourceNumber, 5);
  assert.ok(codes(q2).includes("numbering_gap"));
  assert.deepEqual(q2.options.map((o) => o.label), ["E", "F", "G", "H"], "labels are kept as Word shows them");
  assert.ok(codes(q2).includes("option_labels_irregular"));
});

test("one drawing with multiple embedded images records each embed separately", () => {
  const multiEmbed =
    '<w:r><w:drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<a:blip r:embed="rId7"/><a:blip r:embed="rId8"/>' +
    "</w:drawing></w:r>";
  const body = [
    p("1. Identify the labelled structures", undefined, multiEmbed),
    p("A. nucleus"),
    p("B. mitochondrion"),
    p("C. ribosome"),
    p("D. chloroplast"),
    p("Answer: B"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  const images = q.unsupported.filter((item) => item.kind === "image");
  assert.equal(images.length, 2);
  assert.deepEqual(images.map((item) => item.embedId).sort(), ["rId7", "rId8"]);
});

test("structured tables are encoded for rich rendering instead of flattened pipe text", () => {
  const table = structuredTable([
    { heading: true, cells: [{ text: "Gas", span: 2 }] },
    { cells: [{ text: "Nitrogen" }, { text: "78%" }] },
  ]);
  const body = [
    p("31. According to the table, which gas is most abundant?"),
    table,
    p("A. Nitrogen"),
    p("B. Oxygen"),
    p("C. Argon"),
    p("D. Carbon dioxide"),
    p("Answer: A"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.match(q.questionText, /:::eps-table /);
  assert.equal(q.questionText.includes("Nitrogen | 78%"), false, "cells are not lossily joined with pipes");
  const line = q.questionText.split("\n").find((part) => part.startsWith(":::eps-table "))!;
  const rows = decodeRichTable(line);
  assert.ok(rows);
  assert.equal(rows![0].heading, true);
  assert.equal(rows![0].cells[0].columns, 2);
  assert.equal(rows![1].cells.length, 2);
});

test("tables after the answer line attach to the explanation, not the stem", () => {
  const table = structuredTable([{ cells: [{ text: "Workings", span: 2 }] }, { cells: [{ text: "n" }, { text: "0.4" }] }]);
  const body = [
    p("9. How many moles are in 14.6 g of HCl?"),
    p("A. 0.4 mol"),
    p("B. 0.04 mol"),
    p("C. 0.004 mol"),
    p("D. 4.0 mol"),
    p("Answer: A"),
    table,
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.equal(q.stem.includes(":::eps-table"), false);
  assert.match(q.explanation ?? "", /^:::eps-table /);
});

test("Word run superscript and subscript are preserved in rich text", () => {
  const body = [
    p("1. The formula for water is ", undefined, run("H") + run({ t: "2", sub: true }) + run("O")),
    p("A. CO"),
    p("B. H2O"),
    p("C. O2"),
    p("D. NaCl"),
    p("Answer: B"),
    p("Explanation: Reactants include Fe", undefined, run({ t: "3+", sup: true })),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.match(q.stem, /H₂O/);
  assert.match(q.explanation ?? "", /Fe³⁺/);
});

test("tables and images are flagged while supported native Word equations remain text", () => {
  const drawing = '<w:r><w:drawing><wp:inline xmlns:wp="x"/></w:drawing></w:r>';
  const body = [
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell text</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    p("Stem with a picture", [7, 0], drawing),
    ...["a", "b", "c"].map((t) => p(t, [11, 0])),
    p({ t: "d", b: true }, [11, 0]),
    p("Stem with maths", [7, 0], "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>"),
    ...["a", "b", "c"].map((t) => p(t, [13, 0])),
    p({ t: "d", b: true }, [13, 0]),
  ].join("");
  const result = extract(docx(body, WORD_LISTS));
  assert.equal(result.documentWarnings[0].code, "unsupported_content");
  assert.match(result.documentWarnings[0].message, /table at paragraph 1/);
  const [q1, q2] = result.questions;
  assert.equal(q1.unsupported[0].kind, "image");
  assert.equal(q1.reviewStatus, "blocked");
  assert.equal(q2.unsupported.length, 0);
  assert.match(q2.questionText, /x/);
});

test("native Word fractions, powers and subscripts preserve order in explanations", () => {
  const equation = '<m:oMath><m:f><m:fPr><m:ctrlPr><w:rPr><w:rFonts w:ascii="Cambria Math"/><w:i/></w:rPr></m:ctrlPr></m:fPr><m:num><m:r><w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr><m:t>14.6 g</m:t></m:r></m:num><m:den><m:r><m:t>36.5 g </m:t></m:r><m:sSup><m:e><m:r><m:t>mol</m:t></m:r></m:e><m:sup><m:r><m:t>-1</m:t></m:r></m:sup></m:sSup></m:den></m:f></m:oMath>';
  const subscript = '<m:oMath><m:sSub><m:e><m:r><m:t>H</m:t></m:r></m:e><m:sub><m:r><m:t>2</m:t></m:r></m:sub></m:sSub></m:oMath>';
  const body = [
    p("9. How many moles are contained in the sample?"),
    p("A. 0.2"), p("B. 0.4"), p("C. 2.5"), p("D. 5.0"),
    p("Answer: B"),
    p("Explanation: n = ", undefined, `${equation}<w:r><w:t>; molecule </w:t></w:r>${subscript}`),
  ].join("");
  const q9 = extract(docx(body, WORD_LISTS)).questions[0];
  assert.equal(q9.questionText.includes("14.6"), false, "calculation stays out of the student prompt");
  assert.equal(q9.explanation, String.raw`n = \(\frac{14.6 g}{36.5 g mol^{-1}}\); molecule \(H_{2}\)`);
  assert.equal(q9.unsupported.length, 0);
});

test("native Word roots, sums, functions, limits and bars convert; unknown accents stay flagged", () => {
  const r = (text: string) => `<m:r><m:t>${text}</m:t></m:r>`;
  const omml = (inner: string) => `<m:oMath>${inner}</m:oMath>`;
  const root = omml(`<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${r("b")}<m:sSup><m:e>${r("")}</m:e><m:sup>${r("2")}</m:sup></m:sSup>${r("-4ac")}</m:e></m:rad>`);
  const cube = omml(`<m:rad><m:deg>${r("3")}</m:deg><m:e>${r("27")}</m:e></m:rad>`);
  const sum = omml(`<m:nary><m:naryPr><m:chr m:val="\u2211"/></m:naryPr><m:sub>${r("i=1")}</m:sub><m:sup>${r("n")}</m:sup><m:e>${r("x")}</m:e></m:nary>`);
  const sine = omml(`<m:func><m:fName>${r("sin")}</m:fName><m:e>${r("30°")}</m:e></m:func>`);
  const limit = omml(`<m:func><m:fName><m:limLow><m:e>${r("lim")}</m:e><m:lim>${r("x→0")}</m:lim></m:limLow></m:fName><m:e>${r("f(x)")}</m:e></m:func>`);
  const mean = omml(`<m:bar><m:barPr><m:pos m:val="top"/></m:barPr><m:e>${r("x")}</m:e></m:bar>`);
  const unknownAccent = omml(`<m:acc><m:accPr><m:chr m:val="\u02d8"/></m:accPr><m:e>${r("x")}</m:e></m:acc>`);
  const body = [
    p("1. Evaluate the expressions below."),
    p("A. one"), p("B. two"), p("C. three"), p("D. four"),
    p("Answer: A"),
    p("Explanation: ", undefined, `${root}<w:r><w:t>; </w:t></w:r>${cube}<w:r><w:t>; </w:t></w:r>${sum}<w:r><w:t>; </w:t></w:r>${sine}<w:r><w:t>; </w:t></w:r>${limit}<w:r><w:t>; </w:t></w:r>${mean}`),
    p("2. Which accent is shown?", undefined, unknownAccent),
    p("A. one"), p("B. two"), p("C. three"), p("D. four"),
    p("Answer: B"),
  ].join("");
  const [q1, q2] = extract(docx(body, WORD_LISTS)).questions;
  assert.equal(
    q1.explanation,
    String.raw`\(\sqrt{b^{2}-4ac}\); \(\sqrt[3]{27}\); \(\sum_{i=1}^{n}{x}\); \(\sin{30°}\); \(\lim_{x→0}{f(x)}\); \(x̅\)`,
  );
  assert.equal(q1.unsupported.length, 0);
  assert.equal(q2.unsupported.some((item) => item.kind === "equation"), true);
});

test("Science-style paired Word fractions keep units in the explanation only", () => {
  const frac = (num: string, den: string) =>
    `<m:oMath><m:f><m:fPr><m:ctrlPr><w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr></m:ctrlPr></m:fPr><m:num><m:r><m:t>${num}</m:t></m:r></m:num><m:den><m:r><m:t>${den}</m:t></m:r></m:den></m:f></m:oMath>`;
  const body = [
    p("9. How many moles of HCl is contained in 14.6 g of HCl?"),
    p("A. 0.4 mol"),
    p("B. 0.04 mol"),
    p("C. 0.004 mol"),
    p("D. 4.0 mol"),
    p("Answer: A"),
    p("Explanation: n = ", undefined, `${frac("m", "M")}<w:r><w:t> </w:t></w:r>${frac("14.6g", "36.5g/mol")}<w:r><w:t> = 0.4 mol</w:t></w:r>`),
  ].join("");
  const q9 = extract(docx(body, WORD_LISTS)).questions[0];
  assert.equal(q9.options[0].text, "0.4 mol");
  assert.equal(q9.questionText.includes("14.6g"), false);
  assert.equal(q9.explanation, String.raw`n = \(\frac{m}{M}\) \(\frac{14.6g}{36.5g/mol}\) = 0.4 mol`);
  assert.equal(q9.unsupported.length, 0);
});

test("optional template lines give an explicit answer, explanation and metadata", () => {
  const body = [
    p("1. Template stem"),
    p("A. one"),
    p("B. two"),
    p("C. three"),
    p("D. four"),
    p("Answer: C"),
    p("Explanation: Because three."),
    p("Topic: Numbers"),
    p("Difficulty: Standard"),
    p("2. Conflicting stem"),
    p({ t: "A. one", b: true }),
    p("B. two"),
    p("Answer: B"),
  ].join("");
  const [q1, q2] = extract(docx(body)).questions;
  assert.equal(q1.answer.label, "C");
  assert.equal(q1.answer.basis, "explicit");
  assert.equal(q1.explanation, "Because three.");
  assert.deepEqual(q1.metadata, { topic: "Numbers", difficulty: "Standard" });
  assert.equal(q2.answer.status, "conflict");
  assert.ok(codes(q2).includes("answer_conflict"));
});

function shapeDrawing(label: string | null, x: number, y: number, cx: number, cy: number) {
  const text = label
    ? `<wps:txbx><w:txbxContent><w:p><w:r><w:t>${esc(label)}</w:t></w:r></w:p></w:txbxContent></wps:txbx>`
    : "";
  return `<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps"><w:drawing xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wp:anchor><wp:positionH><wp:posOffset>${x}</wp:posOffset></wp:positionH><wp:positionV><wp:posOffset>${y}</wp:posOffset></wp:positionV><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="1" name="Rectangle"/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></wps:spPr>${text}<wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r>`;
}

test("grouped shape diagrams recover into one question SVG without hardcoding the source number", () => {
  const body = [
    p("7. The diagram below shows two resistors connected in parallel. Find the effective resistance."),
    p("", undefined, shapeDrawing("5Ω", 100000, 1000, 1200000, 500000)),
    p(""),
    p("", undefined, `${shapeDrawing(null, 900000, 2000, 200000, 100000)}${shapeDrawing("10Ω", 400000, 8000, 900000, 400000)}`),
    p(""),
    p("", undefined, shapeDrawing(null, 950000, 3000, 200000, 100000)),
    p("A. 15.0 Ω"),
    p("B. 3.3 Ω"),
    p("C. 2.0 Ω"),
    p("D. 50.0 Ω"),
    p("Answer: B"),
    p("Explanation: (1)/(R)=(1)/(5)+(1)/(10) → R=3.3Ω"),
    p("9. How many moles are contained in the sample?"),
    p("A. 0.2"),
    p("B. 0.4"),
    p("C. 2.5"),
    p("D. 5.0"),
    p("Answer: B"),
    p("Explanation: n = 0.4 mol"),
  ].join("");
  const result = extract(docx(body, WORD_LISTS));
  const q7 = result.questions.find((question) => question.sourceNumber === 7);
  const q9 = result.questions.find((question) => question.sourceNumber === 9);
  assert.ok(q7);
  assert.ok(q9);
  assert.equal(q7.reviewStatus, "needs_confirmation");
  assert.equal(q7.warnings.some((warning) => warning.code === "unsupported_content"), false);
  assert.equal(q7.assets?.length, 1);
  assert.equal(q7.assets?.[0]?.mime, "image/svg+xml");
  assert.equal(q7.assets?.[0]?.role, "question");
  assert.deepEqual(q7.assets?.[0]?.sourceParagraphs, [2, 4, 6]);
  const svg = new TextDecoder().decode(q7.assets?.[0]?.bytes ?? new Uint8Array());
  assert.match(svg, /5Ω/);
  assert.match(svg, /10Ω/);
  assert.equal(q7.stem.includes("3.3"), false);
  assert.match(q7.explanation ?? "", /3\.3Ω/);
  assert.equal(q9.unsupported.length, 0);
  assert.equal(q9.explanation, "n = 0.4 mol");
});

test("explicit letter-equals lines provide both the objective answer and explanation", () => {
  const body = [
    p("1. Explicit answer stem"),
    p("A. one"),
    p("B. two"),
    p("C. three"),
    p("D. four"),
    p({ t: "B = Two is the supported answer.", b: true, i: true }),
  ].join("");
  const [question] = extract(docx(body)).questions;
  assert.equal(question.answer.label, "B");
  assert.equal(question.answer.basis, "explicit");
  assert.equal(question.explanation, "Two is the supported answer.");
});

test("answer restatement after A-D becomes the answer and explanation, not a fifth option", () => {
  // Separate option lists per question, matching Word's usual numId restart between items.
  const numbering = numberingXml(
    [
      { id: 1, levels: [["decimal", "%1."]] },
      { id: 2, levels: [["upperLetter", "%1."]] },
      { id: 3, levels: [["upperLetter", "%1."]] },
    ],
    [
      { id: 1, abstract: 1 },
      { id: 2, abstract: 2 },
      { id: 3, abstract: 3 },
    ],
  );
  const body = [
    p("A body has a mass of 70 kg. what is the force due to the earth acting on it?", [1, 0]),
    p("3500 N", [2, 0]),
    p("700 N", [2, 0]),
    p("70 N", [2, 0]),
    p("7000 N", [2, 0]),
    // Word often continues the letter list onto the answer line (typed B, list E).
    p("B. 700 N"),
    p("Weight = mass × gravity = 70 × 10 = 700 N."),
    p("The main practice carried in the nursery is", [1, 0]),
    p("Shading", [3, 0]),
    p("Pricking-out", [3, 0]),
    p("Hardening-off", [3, 0]),
    p("Thinning", [3, 0]),
    p("C. Hardening-off"),
    p("Hardening-off is done just before transplanting."),
  ].join("");
  const [q1, q2] = extract(docx(body, numbering)).questions;
  assert.equal(q1.options.length, 4);
  assert.deepEqual(q1.options.map((o) => o.text), ["3500 N", "700 N", "70 N", "7000 N"]);
  assert.equal(q1.answer.label, "B");
  assert.equal(q1.answer.basis, "explicit");
  assert.match(q1.explanation ?? "", /Weight = mass/);
  assert.equal(q2.options.length, 4);
  assert.equal(q2.answer.label, "C");
  assert.match(q2.explanation ?? "", /Hardening-off is done/);
});

test("bare answer letter after choices selects that option without inventing text", () => {
  const body = [
    p("1. The functional group of alkanol is"),
    p("A. structure A"),
    p("B. structure B"),
    p("C. structure C"),
    p("D. structure D"),
    p("D."),
    p("This structure represents a hydroxyl group."),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.equal(q.options.length, 4);
  assert.equal(q.answer.label, "D");
  assert.equal(q.answer.basis, "explicit");
  assert.equal(q.explanation, "This structure represents a hydroxyl group.");
});

test("unambiguous option wording in the explanation recovers a missing answer letter", () => {
  const body = [
    p("1. How many moles of HCl is contained in 14.6 g of HCl?"),
    p("A. 0.4 mol"),
    p("B. 0.04 mol"),
    p("C. 0.004 mol"),
    p("D. 4.0 mol"),
    p("Molar mass of HCl = 1 + 35.5 = 36.5 g/mol."),
    p("n = = 0.4 mol"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.equal(q.options.length, 4);
  assert.equal(q.answer.label, "A");
  assert.equal(q.answer.basis, "explicit");
  assert.match(q.answer.evidence, /Unambiguous option text/);
});

test("a genuine fifth option after A-D is kept and flagged, not treated as the answer", () => {
  const body = [
    p("1. Choose the best answer"),
    p("A. one"),
    p("B. two"),
    p("C. three"),
    p("D. four"),
    p("E. five"),
    p("Answer: C"),
    p("Because three."),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.equal(q.options.length, 5);
  assert.deepEqual(q.options.map((o) => o.label), ["A", "B", "C", "D", "E"]);
  assert.equal(q.answer.label, "C");
  assert.ok(codes(q).includes("unexpected_option_count"));
});

test("mixed papers keep objective and theory sections separate with nested parts and numbered solutions", () => {
  const numbering = numberingXml(
    [
      { id: 1, levels: [["decimal", "%1."]] },
      { id: 2, levels: [["lowerLetter", "%1."]] },
      { id: 3, levels: [["decimal", "%1."]] },
      { id: 4, levels: [["decimal", "%1."]] },
      { id: 5, levels: [["lowerRoman", "(%1)"]] },
    ],
    [
      { id: 10, abstract: 1 },
      { id: 11, abstract: 2 },
      { id: 20, abstract: 3 },
      { id: 21, abstract: 4 },
      { id: 22, abstract: 5 },
    ],
  );
  const body = [
    p({ t: "WASSCE 2032", b: true }),
    p({ t: "SOCIAL STUDIES", b: true }),
    p({ t: "OBJECTIVE TEST", b: true }),
    p("Objective stem", [10, 0]),
    p("one", [11, 0]),
    p("two", [11, 0]),
    p("three", [11, 0]),
    p("four", [11, 0]),
    p("B = Supported explanation."),
    p({ t: "THEORY", b: true }),
    p({ t: "SECTION A", b: true }),
    p({ t: "CIVIC LIFE", b: true }),
    p("Use examples where needed."),
    p("(a) Explain the first idea.", [20, 0]),
    p({ t: "Suggested first answer", b: true }),
    p("Numbered answer point one", [21, 0]),
    p("Numbered answer point two", [21, 0]),
    p("(b) State another idea."),
    p({ t: "Suggested second answer", b: true }),
    p("Answer detail."),
    p("(a) Outline features of the following:", [20, 0]),
    p("First kind", [22, 0]),
    p({ t: "First kind answer", b: true }),
    p("First detail."),
    p("Second kind", [22, 0]),
    p({ t: "Second kind answer", b: true }),
    p("Second detail."),
    p("Mention one final effect.", [20, 0]),
    p({ t: "a. Effects on the nation", b: true }),
    p("Final detail."),
  ].join("");

  const out = extractPaperDocx(docx(body, numbering));
  assert.equal(out.status, "ok");
  const result = (out as Extract<typeof out, { status: "ok" }>).result;
  assert.equal(result.summary.objectiveQuestions, 1);
  assert.equal(result.summary.theoryQuestions, 3);
  assert.deepEqual(result.summary.sectionKinds, ["objective", "theory"]);
  assert.ok(result.summary.diagnostics);
  const objective = result.sections[0];
  assert.equal(objective.kind, "objective");
  if (objective.kind === "objective") {
    assert.equal(objective.extraction.questions[0].answer.label, "B");
    assert.equal(objective.extraction.questions[0].explanation, "Supported explanation.");
  }
  const theory = result.sections[1];
  assert.equal(theory.kind, "theory");
  if (theory.kind === "theory") {
    assert.equal(theory.extraction.sections[0].sharedPrompts[0].text, "Use examples where needed.");
    assert.deepEqual(theory.extraction.questions.map((question) => question.sourceNumber), [1, 2, 3]);
    assert.equal(theory.extraction.questions[0].parts.length, 2);
    assert.equal(theory.extraction.questions[0].parts[0].suggestedAnswer?.blocks.filter((block) => block.kind === "list_item").length, 2, "numbered solution points remain answer content");
    assert.deepEqual(theory.extraction.questions[1].parts[0].parts.map((part) => part.label), ["i", "ii"]);
    assert.ok(theory.extraction.questions[2].warnings.some((warning) => warning.code === "ambiguous_boundary"));
  }
});

test("QUESTION headings and SECTION A suffix recover data-response theory items", () => {
  const body = [
    p({ t: "2025 THEORY", b: true }),
    p("SECTION A: DATA RESPONSE QUESTIONS"),
    p("The diagram below represent the tax revenues for a country from 2010 to 2015. Study it and answer the questions that follow."),
    p("(a) Calculate the total Direct tax."),
    p("(b) Which year recorded the highest amount of direct tax? Explain your answer."),
    p({ t: "SUGGESTED SOLUTION", b: true }),
    p("Total direct tax equals 220."),
    p("QUESTION 2"),
    p("The percentage population distribution of a hypothetical country is given below."),
    p("(a) Calculate the total number of youthful population."),
    p("(b) If 60% of the working population decides to emigrate, what will be the number left?"),
    p({ t: "SUGGESTED SOLUTION", b: true }),
    p("Youthful population is 12 million."),
    p("QUESTION 3"),
    p("(a) Define production possibility curve."),
    p("(b) Draw a production possibility curve."),
    p("4. (a) Define the following agents in the chain of distribution:"),
    p("(b) Explain two functions of a retailer."),
    p({ t: "SUGGESTED SOLUTION", b: true }),
    p("(a) Wholesaler and retailer."),
  ].join("");
  const out = extractPaperDocx(docx(body));
  assert.equal(out.status, "ok");
  if (out.status !== "ok") return;
  const theory = out.result.sections.find((section) => section.kind === "theory");
  assert.ok(theory && theory.kind === "theory");
  if (!theory || theory.kind !== "theory") return;
  assert.equal(theory.extraction.sections[0]?.title, "DATA RESPONSE QUESTIONS");
  assert.equal(theory.extraction.sections[0]?.sharedPrompts.length, 0);
  assert.deepEqual(theory.extraction.questions.map((question) => question.sourceNumber), [1, 2, 3, 4]);
  assert.ok(theory.extraction.questions[0].prompt.toLowerCase().includes("tax revenues"));
  assert.deepEqual(theory.extraction.questions[0].parts.map((part) => part.label), ["a", "b"]);
  assert.deepEqual(theory.extraction.questions[1].parts.map((part) => part.label), ["a", "b"]);
  assert.ok(theory.extraction.questions[3].parts.some((part) => part.label === "a"));
});

test("MODEL ANSWER headings put the following table into the suggested answer", () => {
  const stimulus = structuredTable([
    { cells: [{ text: "Substance" }, { text: "Source" }] },
    { cells: [{ text: "i. Ammonia" }, { text: "lime water" }] },
  ]);
  const model = structuredTable([
    { cells: [{ text: "Substance" }, { text: "Source" }] },
    { cells: [{ text: "Ammonia" }, { text: "Decomposed organic matter" }] },
  ]);
  const body = [
    p({ t: "2020 THEORY", b: true }),
    p("SECTION A"),
    p("5. (a) (i) What is germination?"),
    p("(ii) State one condition."),
    p("(d) Match each chemical substance with its source."),
    stimulus,
    p("Model Answer:"),
    model,
    p("6. (a) (i) What is meant by insanitary condition?"),
  ].join("");
  const out = extractPaperDocx(docx(body));
  assert.equal(out.status, "ok");
  if (out.status !== "ok") return;
  const theory = out.result.sections.find((section) => section.kind === "theory");
  assert.ok(theory && theory.kind === "theory");
  if (!theory || theory.kind !== "theory") return;
  const question = theory.extraction.questions.find((item) => item.sourceNumber === 5);
  assert.ok(question);
  const partD = question!.parts.find((part) => part.label === "d");
  assert.ok(partD);
  assert.match(partD!.prompt, /:::eps-table /);
  assert.match(partD!.prompt, /lime water/);
  assert.equal(partD!.prompt.includes("Decomposed organic matter"), false);
  const answerText = JSON.stringify(partD!.suggestedAnswer ?? question!.suggestedAnswer);
  assert.match(answerText, /:::eps-table /);
  assert.match(answerText, /Decomposed organic matter/);
  assert.equal(out.result.summary.diagnostics?.tablesDetected, 2);
  assert.equal(out.result.summary.diagnostics?.tablesExtracted, 2);
});

test("year-prefixed objective and theory headings split a mixed document", () => {
  const body = [
    p({ t: "2025 OBJECTIVE QUESTIONS", b: true }),
    p("1. Capital is best described as"),
    p("A. money only."),
    p("B. physical assets used in production."),
    p("C. labour input."),
    p("D. consumer goods."),
    p("Answer: B"),
    p("Explanation: Capital means physical assets."),
    p({ t: "2025 THEORY", b: true }),
    p("SECTION A"),
    p("1. (a) Explain three causes of inflation."),
    p({ t: "Suggested answer", b: true }),
    p("Demand-pull inflation."),
  ].join("");
  const out = extractPaperDocx(docx(body));
  assert.equal(out.status, "ok");
  if (out.status === "ok") {
    assert.equal(out.result.contentKind, "mixed");
    assert.deepEqual(out.result.summary.sectionKinds, ["objective", "theory"]);
    assert.equal(out.result.summary.objectiveQuestions, 1);
    assert.ok(out.result.summary.theoryQuestions >= 1);
    const objective = out.result.sections[0];
    assert.equal(objective.kind, "objective");
    if (objective.kind === "objective") {
      assert.equal(objective.extraction.questions[0].answer.label, "B");
      assert.ok(!objective.extraction.questions.some((question) => question.options.some((option) => /explain three/i.test(option.text))));
    }
  }
});

test("theory prompts staged as objective options are flagged", () => {
  const body = [
    p("1. Which item is not an option?"),
    p("A. one"),
    p("B. Explain three problems associated with the distribution of goods in your country."),
    p("C. three"),
    p("D. four"),
    p("Answer: A"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.ok(codes(q).includes("theory_prompt_in_option"));
});

test("the paper prototype leaves existing objective-only extraction behavior intact", () => {
  const body = [p("1. Stem"), p("A. one"), p({ t: "B. two", b: true }), p("C. three"), p("D. four"), p("Why two.")].join("");
  const legacy = extractDocx(docx(body));
  const paper = extractPaperDocx(docx(body));
  assert.equal(legacy.status, "ok");
  assert.equal(paper.status, "ok");
  if (legacy.status === "ok" && paper.status === "ok") {
    assert.equal(paper.result.sections[0].kind, "objective");
    assert.deepEqual(paper.result.sections[0].extraction, legacy.result);
    assert.equal(paper.result.warnings[0].code, "section_boundary_ambiguous");
  }
});

test("inline ANSWER/EXPLANATION on the last option is split out of the choice text", () => {
  const body = [
    p("1. Which was not an aspect of assimilation?"),
    p("A. Economic integration"),
    p({ t: "B. Ruling through chiefs", b: true }),
    p("C. Representation in the chamber"),
    p("D. Treating educated Africans as Frenchmen ANSWER: B EXPLANATION: assimilation was a direct rule system."),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.equal(q.options[3]?.text, "Treating educated Africans as Frenchmen");
  assert.equal(q.answer.label, "B");
  assert.match(q.explanation ?? "", /direct rule system/i);
  assert.ok(!q.options.some((option) => /ANSWER:/i.test(option.text)));
});

test("heads of state option text is not flagged as a theory prompt", () => {
  const body = [
    p("1. Which is not an organ of ECOWAS?"),
    p("A. The Assembly of Heads of state"),
    p({ t: "B. The Authority of Heads of state", b: true }),
    p("C. The Tribunal"),
    p("D. The council of ministers"),
    p("Answer: B"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.ok(!codes(q).includes("theory_prompt_in_option"));
  assert.equal(q.reviewStatus, "needs_confirmation");
});

test("subject-prefixed Objective/Theory headings and Q-prefixed theory stems split correctly", () => {
  const body = [
    p({ t: "Government 1993 - Objectives Test", b: true }),
    p("1. In a monarchical government, succession is by…"),
    p("A. Inheritance"),
    p({ t: "B. Nomination", b: true }),
    p("C. Appointment"),
    p("D. Election"),
    p("Answer: A"),
    p({ t: "Government 1993 - Theory", b: true }),
    p("Q1. Explain the functions and limitations on the legislature."),
    p("The points explained below are some of the functions of the legislature:"),
    p("Enactment of laws is the basic function."),
    p("Q2. How is a public corporation controlled?"),
    p("Judicial and legislative controls apply."),
  ].join("");
  const out = extractPaperDocx(docx(body));
  assert.equal(out.status, "ok");
  if (out.status === "ok") {
    assert.equal(out.result.contentKind, "mixed");
    assert.deepEqual(out.result.summary.sectionKinds, ["objective", "theory"]);
    assert.equal(out.result.summary.objectiveQuestions, 1);
    assert.equal(out.result.summary.theoryQuestions, 2);
    const theory = out.result.sections[1];
    assert.equal(theory.kind, "theory");
    if (theory.kind === "theory") {
      assert.equal(theory.heading?.text, "Government 1993 - Theory");
      assert.equal(theory.extraction.questions[0]?.sourceNumber, 1);
      assert.match(theory.extraction.questions[0]?.prompt ?? "", /functions and limitations/i);
      assert.doesNotMatch(theory.extraction.questions[0]?.prompt ?? "", /explained below/i);
      assert.match(theory.extraction.questions[0]?.suggestedAnswer?.heading?.text ?? "", /explained below/i);
      assert.match(theory.extraction.questions[0]?.suggestedAnswer?.blocks?.[0]?.text ?? "", /Enactment of laws/i);
      assert.equal(theory.extraction.questions[1]?.sourceNumber, 2);
      assert.match(theory.extraction.questions[1]?.prompt ?? "", /public corporation/i);
    }
  }
});

test("Government-style answer lead-ins stay out of the student theory prompt", () => {
  const numbering = numberingXml([{ id: 9, levels: [["upperRoman", "%1."]] }], [{ id: 90, abstract: 9 }]);
  const body = [
    p({ t: "Government 1993 - Theory", b: true }),
    p({ t: "Q3. What are the duties and obligations of citizens?", b: true }),
    p("Some of the duties and obligations of citizens are discussed below:"),
    p("Citizens must obey rules and regulations.", [90, 0]),
    p("Payment of taxes.", [90, 0]),
    p({ t: "Q4. What functions does the Electoral Commission perform?", b: true }),
    p("Functions of the Electoral Commission include the following:"),
    p("The Electoral Commission organizes and supervises elections.", [90, 0]),
  ].join("");
  const out = extractPaperDocx(docx(body, numbering));
  assert.equal(out.status, "ok");
  if (out.status === "ok") {
    const theory = out.result.sections[0];
    assert.equal(theory.kind, "theory");
    if (theory.kind === "theory") {
      const [q3, q4] = theory.extraction.questions;
      assert.equal(q3.prompt.trim(), "What are the duties and obligations of citizens?");
      assert.match(q3.suggestedAnswer?.heading?.text ?? "", /discussed below/i);
      assert.match(q3.suggestedAnswer?.blocks?.[0]?.text ?? "", /obey rules/i);
      assert.equal(q4.prompt.trim(), "What functions does the Electoral Commission perform?");
      assert.match(q4.suggestedAnswer?.heading?.text ?? "", /include the following/i);
      assert.doesNotMatch(q4.prompt, /include the following/i);
    }
  }
});

test("Q-prefixed essay stems beat bare numbered marking points and keep lettered parts unique", () => {
  const numbering = numberingXml([{ id: 11, levels: [["lowerLetter", "%1)"]] }], [{ id: 110, abstract: 11 }]);
  const body = [
    p({ t: "ESSAY", b: true }),
    p("Q2. (a) List any three non-documentary sources of history."),
    p("(b) Identify any four reasons for the use of written documents as sources of history."),
    p("1). Detailed information"),
    p("2. Easy to handle"),
    p("3. Promotion of further research"),
    p("4. Verification of other sources"),
    p("Q3. Identify any five achievements of Pharaoh Menes (Narmer) in Egypt."),
    p({ t: "Achievements of Pharaoh Menes", b: true }),
    p("(i) Unification of Lower and Upper Egypt"),
    p("Q6. (a) List any three Akan groups."),
    p("Bono f) Ahanta", [110, 0]),
    p("Akyem g) Wassa", [110, 0]),
    p("(b) Outline any four features of the Akan."),
    p("Q7. Identify any five socio-economic problems Ghana faced between 1957 and 1991."),
  ].join("");
  const out = extractPaperDocx(docx(body, numbering));
  assert.equal(out.status, "ok");
  if (out.status !== "ok") return;
  const theory = out.result.sections.find((section) => section.kind === "theory");
  assert.ok(theory && theory.kind === "theory");
  if (!theory || theory.kind !== "theory") return;
  assert.deepEqual(
    theory.extraction.questions.map((question) => question.sourceNumber),
    [2, 3, 6, 7],
  );
  assert.match(theory.extraction.questions[0]?.parts[1]?.prompt ?? "", /written documents/i);
  assert.doesNotMatch(theory.extraction.questions[0]?.parts[1]?.prompt ?? "", /Promotion of further research/i);
  assert.match(theory.extraction.questions[1]?.prompt ?? "", /Pharaoh Menes/i);
  const q6 = theory.extraction.questions.find((question) => question.sourceNumber === 6);
  assert.deepEqual(q6?.parts.map((part) => part.label), ["a", "b"]);
  assert.match(q6?.parts[1]?.prompt ?? "", /features of the Akan/i);
  assert.match(theory.extraction.questions.find((question) => question.sourceNumber === 7)?.prompt ?? "", /socio-economic problems/i);
});

test("Word-list letters under a 'the following:' stem are parts until an answer starts", () => {
  const numbering = numberingXml([{ id: 12, levels: [["lowerLetter", "(%1)"]] }], [{ id: 120, abstract: 12 }]);
  const body = [
    p({ t: "THEORY", b: true }),
    p("Q4. With the aid of diagrams, describe the formation of each of the following:"),
    p("Orographic rainfall", [120, 0]),
    p("Convectional rainfall", [120, 0]),
    p("When warm, humid air is forced to climb a mountain barrier, it cools and condenses."),
    p("Q5. Describe population distribution in India under the following headings:"),
    p("Factors responsible", [120, 0]),
    p("Advantages", [120, 0]),
    p("Problems", [120, 0]),
  ].join("");
  const out = extractPaperDocx(docx(body, numbering));
  assert.equal(out.status, "ok");
  if (out.status !== "ok") return;
  const theory = out.result.sections.find((section) => section.kind === "theory");
  assert.ok(theory && theory.kind === "theory");
  if (!theory || theory.kind !== "theory") return;
  const [q4, q5] = theory.extraction.questions;
  assert.deepEqual(q4?.parts.map((part) => part.prompt.trim()), ["Orographic rainfall", "Convectional rainfall"]);
  assert.equal(q4?.suggestedAnswer?.heading ?? null, null);
  assert.match(JSON.stringify(q4?.parts[1]?.suggestedAnswer ?? null), /mountain barrier/);
  assert.deepEqual(q5?.parts.map((part) => part.prompt.trim()), ["Factors responsible", "Advantages", "Problems"]);
  assert.ok(!q5?.warnings.some((warning) => warning.code === "ambiguous_boundary"));
});

test("theory extraction flags missing answers and embeds stimulus tables in the prompt", () => {
  const numbering = numberingXml([{ id: 8, levels: [["decimal", "%1."]] }], [{ id: 80, abstract: 8 }]);
  const body = [
    p({ t: "THEORY", b: true }),
    p("A prompt with no answer", [80, 0]),
    p("A second prompt", [80, 0]),
    '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Marking content in a table</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
  ].join("");
  const out = extractPaperDocx(docx(body, numbering));
  assert.equal(out.status, "ok");
  if (out.status === "ok") {
    const section = out.result.sections[0];
    assert.equal(section.kind, "theory");
    if (section.kind === "theory") {
      assert.ok(section.extraction.questions[0].warnings.some((warning) => warning.code === "missing_suggested_answer"));
      assert.match(section.extraction.questions[1].prompt ?? "", /Marking content in a table/i);
      assert.ok(!section.extraction.questions[1].warnings.some((warning) => warning.code === "unsupported_content"));
    }
  }
});

test("ANSWER C without a colon is still an explicit answer line", () => {
  const body = [
    p("41. Frictional unemployment occurs as a result of"),
    p("A. physical disability."),
    p("B. economic depression."),
    p("C. individuals changing jobs."),
    p("D. change in taste and fashion."),
    p("ANSWER C"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.equal(q.answer.status, "candidate");
  assert.equal(q.answer.label, "C");
  assert.equal(q.answer.basis, "explicit");
});

test("ANS: D shorthand and a missing typed question number still split items", () => {
  const body = [
    p("9. The two commodities which greatly influenced trade were"),
    p("A. Gold and silver."),
    p("B. Copper and bronze."),
    p("C. Copper and diamond."),
    p("D. Salt and gold."),
    p("ANS: D"),
    p("EXPLANATION: Salt and gold were the most valuable commodities."),
    p("Prior to the introduction of Islam, the people of West Africa were"),
    p("A. Buddhists."),
    p("B. Traditionalists."),
    p("C. Hindus."),
    p("D. Coptic."),
    p("ANS: B"),
    p("EXPLANATION: Pre-Islam West Africans practiced indigenous religions."),
    p("11. All the following were factors responsible for the spread of Islam except"),
    p("A. Almoravid invasion."),
    p("B. intermarriages with North Africans."),
    p("C. trade with Europeans."),
    p("D. trade with the Berbers."),
    p("ANS: C"),
  ].join("");
  const result = extract(docx(body));
  assert.equal(result.questions.length, 3);
  const [q9, q10, q11] = result.questions;
  assert.equal(q9.sourceNumber, 9);
  assert.equal(q9.answer.label, "D");
  assert.equal(q10.sourceNumber, 10);
  assert.equal(q10.stem, "Prior to the introduction of Islam, the people of West Africa were");
  assert.equal(q10.answer.label, "B");
  assert.equal(q11.sourceNumber, 11);
  assert.ok(codes(q10).includes("manual_numbering"));
});

test("a missing-dot option is recovered after A./B. options have started", () => {
  const body = [
    p("41. Frictional unemployment occurs as a result of"),
    p("A. physical disability."),
    p("B. economic depression."),
    p("C individuals changing jobs."),
    p("D. change in taste and fashion."),
    p("ANSWER C"),
  ].join("");
  const [q] = extract(docx(body)).questions;
  assert.deepEqual(
    q.options.map((o) => o.label),
    ["A", "B", "C", "D"],
  );
  assert.equal(q.options[2]?.text, "individuals changing jobs.");
  assert.equal(q.answer.label, "C");
  assert.ok(!codes(q).includes("option_labels_irregular"));
});

test("an explanation that describes a neighbouring answer is flagged on both questions", () => {
  const body = [
    p("How are disputes usually settled by a neutral party?", [7, 0]),
    p("Warfare", [11, 0]),
    p({ t: "Mediation", b: true }, [11, 0]),
    p("Taxation", [11, 0]),
    p("Migration", [11, 0]),
    p(""),
    p("Loyalty to one's country is called", [7, 0]),
    p("identity", [13, 0]),
    p({ t: "patriotism", b: true }, [13, 0]),
    p("awareness", [13, 0]),
    p("citizenship", [13, 0]),
    p({ t: "Mediation involves a neutral third party helping both sides agree.", i: true }),
  ].join("");
  const [q1, q2] = extract(docx(body, WORD_LISTS)).questions;
  assert.ok(codes(q1).includes("missing_explanation"));
  assert.ok(codes(q1).includes("explanation_possibly_displaced"));
  assert.ok(codes(q2).includes("explanation_mismatch_suspected"));
  assert.equal(q2.warnings.find((w) => w.code === "explanation_mismatch_suspected")?.relatedQuestion, 1);
  assert.equal(q2.explanation, "Mediation involves a neutral third party helping both sides agree.", "content is not moved");
});

test("malformed and unsafe packages are rejected with a reason", () => {
  assert.deepEqual(extractDocx(Buffer.from("not a zip at all, just text.")).status, "rejected");
  const noDoc = extractDocx(zip({ "other.xml": "<a/>" }));
  assert.equal(noDoc.status === "rejected" && noDoc.code, "not_docx");
  const doctype = extractDocx(zip({ "word/document.xml": '<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><w:document/>' }));
  assert.equal(doctype.status === "rejected" && doctype.code, "malformed_xml");
  const macro = extractDocx(docx(p("x"), undefined, { "word/vbaProject.bin": "x" }));
  assert.equal(macro.status === "rejected" && macro.code, "macro_document");
  const big = extractDocx(docx(p("x".repeat(5000))), { limits: { maxEntries: 50, maxEntryBytes: 1000, maxTotalBytes: 5000 } });
  assert.equal(big.status === "rejected" && big.code, "entry_too_large");
  const stored = extractDocx(zip({ "word/document.xml": `<w:document ${NS}><w:body>${p("1. Stored stem")}${p("A. x")}${p({ t: "B. y", b: true })}</w:body></w:document>` }, false));
  assert.equal(stored.status, "ok");
});

test("rich text keeps partial emphasis, drops whole-paragraph styling and escapes asterisks", () => {
  const r = (text: string, bold = false, italic = false, underline = false) => ({ text, bold, italic, underline, highlight: null, color: null });
  assert.equal(runsToRich([r("All bold", true)]), "All bold");
  assert.equal(runsToRich([r("Keep ", false), r("this ", true), r("one", false)]), "Keep **this** one");
  assert.equal(runsToRich([r("Spoke ", false), r("impeccable", false, false, true), r(" English", false)]), "Spoke ++impeccable++ English");
  assert.equal(runsToRich([r("2 * 3  =\t6")]), "2 \\* 3 = 6");
});

test("implicit objective-to-theory boundary keeps objective and theory numbering separate", () => {
  const body = [
    p("1. First objective stem"),
    p("A. alpha"),
    p("B. beta"),
    p("C. gamma"),
    p("D. delta"),
    p("5. Objective after a gap"),
    p("A. one"),
    p("B. two"),
    p("C. three"),
    p("D. four"),
    p(""),
    p("1. (a) (i) What are chromosomes?"),
    p("(ii) State two functions of chromosomes."),
    p("(b) Explain osmosis."),
    p("2.(a) Give two examples of legumes."),
    p("(b) Mention one benefit of crop rotation."),
  ].join("");
  const paper = extractPaperDocx(docx(body));
  assert.equal(paper.status, "ok");
  if (paper.status !== "ok") return;
  assert.equal(paper.result.contentKind, "mixed");
  const obj = paper.result.sections.find((s) => s.kind === "objective");
  const th = paper.result.sections.find((s) => s.kind === "theory");
  assert.deepEqual(obj?.extraction.questions.map((q) => q.sourceNumber), [1, 5]);
  assert.deepEqual(th?.extraction.questions.map((q) => q.sourceNumber), [1, 2]);
});

test("combined English-style mixed paper extracts standalone Question N, underlines, cloze passages, inline pipe options, and comprehension/summary", () => {
  const body = [
    p("PART A: LEXIS AND STRUCTURE"),
    p("SECTION I: Antonyms"),
    p("Question 1"),
    `<w:p><w:r><w:t xml:space="preserve">Her work was </w:t></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>impeccable</w:t></w:r><w:r><w:t xml:space="preserve"> while his was ____.</w:t></w:r></w:p>`,
    p("A. bright"),
    p("B. calm"),
    p("C. faulty"),
    p("D. quick"),
    p("Correct Answer: C. faulty"),
    p("Explanation: Faulty is the opposite of impeccable."),
    p("SECTION II: Cloze Passages"),
    p("In the following passage, choose the best word for each numbered gap."),
    p("Passage A (Questions 2–3)"),
    p("Good stories —2— listeners and build —3—."),
    p("Question 2"),
    p("A. inspire"),
    p("B. forget"),
    p("C. break"),
    p("D. hide"),
    p("Correct Answer: A. inspire (Stories inspire listeners.)"),
    p("Question 3"),
    p("A. dust"),
    p("B. empathy"),
    p("C. noise"),
    p("D. silence"),
    p("Correct Answer: B. empathy"),
    p("PART B: LITERATURE"),
    p("Question 4"),
    p("A character who changes over time is a (A. flat | B. static | C. round | D. minor) — Correct Answer: C. round. (Round characters develop.)"),
    p("COMPREHENSION & SUMMARY"),
    p("Comprehension 1"),
    p("Read the passage carefully."),
    `<w:p><w:r><w:t xml:space="preserve">He </w:t></w:r><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>sneaked</w:t></w:r><w:r><w:t xml:space="preserve"> into the room.</w:t></w:r></w:p>`,
    p("Questions to Comprehension 1"),
    p("a) Where did he go?"),
    p("b) Give another word for sneaked."),
    p("Answers to Comprehension 1"),
    p("a) Into the room."),
    p("b) Tiptoed."),
    p("Summary"),
    p("Read the summary passage."),
    p("Advertising attracts attention."),
    p("Questions to Summary"),
    p("a) State one effect of advertising."),
    p("Answers to Summary"),
    p("a) It attracts attention."),
  ].join("");
  const paper = extractPaperDocx(docx(body));
  assert.equal(paper.status, "ok");
  if (paper.status !== "ok") return;
  assert.equal(paper.result.contentKind, "mixed");
  const obj = paper.result.sections.find((s) => s.kind === "objective")?.extraction.questions ?? [];
  const th = paper.result.sections.find((s) => s.kind === "theory")?.extraction.questions ?? [];

  assert.deepEqual(obj.map((q) => q.sourceNumber), [1, 2, 3, 4]);
  assert.equal(obj[0]?.stem, "**PART A: LEXIS AND STRUCTURE**\n\n**SECTION I: Antonyms**\n\nHer work was ++impeccable++ while his was ____.");
  assert.equal(obj[0]?.answer.label, "C");
  assert.equal(obj[0]?.explanation, "Faulty is the opposite of impeccable.");
  assert.ok(obj[1]?.stem.includes("Passage A (Questions 2–3)"));
  assert.ok(obj[1]?.stem.includes("—2—"));
  assert.equal(obj[1]?.answer.label, "A");
  assert.equal(obj[3]?.options.length, 4);
  assert.equal(obj[3]?.answer.label, "C");
  assert.equal(obj[3]?.explanation, "Round characters develop.");

  assert.equal(th.length, 2);
  assert.equal(th[0]?.sourceLabel, "Comprehension 1");
  assert.ok(th[0]?.prompt.includes("++sneaked++"));
  assert.equal(th[0]?.parts.length, 2);
  assert.ok(th[0]?.parts[0]?.suggestedAnswer?.blocks[0]?.text.includes("Into the room."));
  assert.equal(th[1]?.sourceLabel, "Summary");
  assert.equal(th[1]?.parts.length, 1);
});

test("soil-air Roman and sub-numbered instructions stay under the open stem", () => {
  const SOIL_AIR_LISTS = numberingXml(
    [
      { id: 30, levels: [["decimal", "%1."]] },
      { id: 40, levels: [["decimal", "%1."]] },
      { id: 31, levels: [["upperLetter", "%1."]] },
      { id: 32, levels: [["upperRoman", "%1."]] },
    ],
    [
      { id: 7, abstract: 30, start: [0, 31] },
      { id: 8, abstract: 40 },
      { id: 11, abstract: 31 },
      { id: 12, abstract: 32 },
    ],
  );
  const body = [
    p("The composition of soil air by volume is best described by which of the following?", [7, 0]),
    p("Nitrogen occupies about four-fifths of soil air.", [8, 0]),
    p("Oxygen occupies about one-fifth.", [8, 0]),
    p("Carbon dioxide is present in small amounts.", [8, 0]),
    p({ t: "I only", b: true }, [11, 0]),
    p("II only", [11, 0]),
    p("I and III only", [11, 0]),
    p("I, II and III", [11, 0]),
    p("Answer: A"),
    p("Which gas is fixed by bacteria in the soil?", [7, 0]),
    p({ t: "Nitrogen", b: true }, [11, 0]),
    p("Oxygen", [11, 0]),
    p("Carbon dioxide", [11, 0]),
    p("Hydrogen", [11, 0]),
    p("Answer: A"),
  ].join("");
  const result = extract(docx(body, SOIL_AIR_LISTS));
  assert.equal(result.questions.length, 2, `expected 2 questions, got ${result.questions.length}`);
  const [q31, q32] = result.questions;
  assert.equal(q31.sourceNumber, 31);
  assert.equal(q32.sourceNumber, 32);
  assert.ok(
    q31.stem.includes("Nitrogen") || q31.statements.length >= 3,
    "sub-numbered instruction lines belong to Q31",
  );
  assert.equal(q31.options.length, 4);
  assert.equal(q31.answer.label, "A");
  assert.equal(q32.options.length, 4);
});

test("a mirror diagram before the options is question content, and a later figure stays an explanation", () => {
  const image =
    '<w:r><w:drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><a:blip r:embed="rId9"/></w:drawing></w:r>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>';
  const extra = { "word/_rels/document.xml.rels": rels, "word/media/image1.png": "png" };
  const stem = [
    p("20. The diagram below illustrates a ray of light incident on a plane mirror."),
    p("", undefined, image),
    p("A. 20 degrees"),
    p("B. 40 degrees"),
    p("C. 50 degrees"),
    p("D. 70 degrees"),
    p("Answer: B"),
    p("Explanation: The angle of reflection equals the angle of incidence."),
  ].join("");
  const q20 = extract(docx(stem, undefined, extra)).questions[0];
  assert.equal(q20.assets?.[0]?.role, "question");
  assert.match(q20.assets?.[0]?.path ?? "", /image1\.png$/);

  const answer = [
    p("21. Which ray is reflected?"),
    p("A. P"),
    p("B. Q"),
    p("C. R"),
    p("D. S"),
    p("Answer: C"),
    p("Explanation: The reflected ray is shown below."),
    p("", undefined, image),
  ].join("");
  const q21 = extract(docx(answer, undefined, extra)).questions[0];
  assert.equal(q21.assets?.[0]?.role, "explanation");
});

test("synthetic core mathematics keeps fractions, indices, roots, equations and a graph table", () => {
  // This is not the representative Core Mathematics paper. It only guards the notation the extractor already understands.
  const frac =
    '<m:oMath><m:f><m:num><m:r><m:t>3</m:t></m:r></m:num><m:den><m:r><m:t>4</m:t></m:r></m:den></m:f></m:oMath>';
  const power =
    '<m:oMath><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath>';
  const table = structuredTable([
    { heading: true, cells: [{ text: "x" }, { text: "y" }] },
    { cells: [{ text: "1" }, { text: "1" }] },
    { cells: [{ text: "2" }, { text: "4" }] },
  ]);
  const body = [
    p("1. The graph of y = ", undefined, `${power}<w:r><w:t> passes through which point? Use √9 = 3 and </w:t></w:r>${frac}`),
    table,
    p("A. (1, 1)"),
    p("B. (2, 2)"),
    p("C. (2, 8)"),
    p("D. (3, 6)"),
    p("Answer: A"),
    p("Explanation: At x = 2, y = 4."),
  ].join("");
  const [question] = extract(docx(body)).questions;
  assert.match(question.questionText, /\\frac\{3\}\{4\}/);
  assert.match(question.questionText, /x\^\{2\}/);
  assert.match(question.questionText, /√9/);
  const line = question.questionText.split("\n").find((part) => part.startsWith(":::eps-table "));
  const decoded = line ? decodeRichTable(line) : null;
  assert.equal(decoded?.[0]?.heading, true);
  assert.equal(decoded?.[2]?.cells[1]?.text, "4");
  assert.equal(question.answer.label, "A");
  assert.equal(question.explanation?.includes(":::eps-table"), false);
});

test("compact part paths place every line at its own depth and keep inline answers out of prompts", () => {
  const body = [
    p("CORE MATHEMATICS THEORY"),
    p("1(a) A jet flies at 850 km/h. Calculate the fuel needed for 3,400 km."),
    p("Answer: Time = 4 h. Fuel = 20,000 litres."),
    p("1(b) Find the speed at which it uses 10% less fuel."),
    p("Answer: 765 km/h."),
    p("2. Solve (10^x + 14^x)/(15^x + 21^x) = 2¼."),
    p("Answer: x = −2."),
    p("3(a)(i) D is 35 km from S on bearing 050°. Sketch their positions."),
    p("Answer: Angle DSK is 90°."),
    p("3(a)(ii)(I) Find the distance between D and K."),
    p("Answer: 37 km."),
    p("3(a)(ii)(II) Find the bearing of S from K."),
    p("Answer: 320°."),
    p("3(b) Determine x if x/(x + 1) = 1/4."),
    p("Answer: x = 1/3."),
  ].join("");
  const paper = extractPaperDocx(docx(body));
  assert.equal(paper.status, "ok");
  if (paper.status !== "ok") return;
  const theory = paper.result.sections.find((section) => section.kind === "theory");
  assert.ok(theory && theory.kind === "theory");
  if (!theory || theory.kind !== "theory") return;
  const questions = theory.extraction.questions;
  assert.deepEqual(questions.map((q) => q.sourceNumber), [1, 2, 3]);

  const outline = (parts: typeof questions[number]["parts"], path = ""): string[] =>
    parts.flatMap((part) => [`${path}(${part.label})`, ...outline(part.parts, `${path}(${part.label})`)]);
  assert.deepEqual(outline(questions[0].parts), ["(a)", "(b)"]);
  assert.deepEqual(outline(questions[2].parts), ["(a)", "(a)(i)", "(a)(ii)", "(a)(ii)(I)", "(a)(ii)(II)", "(b)"]);

  // Grouping parts that only exist through deeper paths have no text of their own.
  assert.equal(questions[2].parts[0].prompt, "");
  assert.equal(questions[2].parts[0].parts[1].prompt, "");
  assert.equal(questions[2].parts[0].parts[1].parts[0].prompt, "Find the distance between D and K.");

  // Worked answers attach to the part above them and never appear in a student prompt.
  const prompts = JSON.stringify(questions.map((q) => [q.prompt, outline(q.parts)]));
  assert.doesNotMatch(prompts, /Answer:/);
  assert.equal(questions[1].prompt, "Solve (10^x + 14^x)/(15^x + 21^x) = 2¼.");
  assert.equal(questions[1].suggestedAnswer?.blocks[0]?.text, "x = −2.");
  assert.equal(questions[2].parts[0].parts[1].parts[1].suggestedAnswer?.blocks[0]?.text, "320°.");
  for (const question of questions) {
    assert.ok(!question.warnings.some((warning) => warning.code === "missing_suggested_answer"), `Q${question.sourceNumber}`);
  }
});

test("Core Mathematics 2026 theory fixture extracts 13 questions with four-level paths and keeps every figure", () => {
  const file = "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/CORE MATHEMATICS/THEORY/Core Mathematics 2026 Theory.docx";
  // Fixture not on this machine — skip without failing CI.
  if (!fs.existsSync(file)) return;
  const paper = extractPaperDocx(new Uint8Array(fs.readFileSync(file)));
  assert.equal(paper.status, "ok");
  if (paper.status !== "ok") return;
  const theory = paper.result.sections.find((section) => section.kind === "theory");
  if (!theory || theory.kind !== "theory") return assert.fail("theory section missing");
  const { questions, summary } = theory.extraction;
  assert.deepEqual(questions.map((q) => q.sourceNumber), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.equal(summary.parts, 41);
  assert.equal(summary.suggestedAnswers, 35);
  const q11 = questions.find((q) => q.sourceNumber === 11)!;
  assert.deepEqual(q11.parts[0].parts[1].parts.map((part) => part.label), ["I", "II"]);
  // Four drawings: the Q3 figure belongs to the question; the others are worked-solution sketches.
  const assets = questions.flatMap((q) => (q.assets ?? []).map((asset) => `${q.sourceNumber}:${asset.role}`));
  assert.deepEqual(assets, ["3:question", "8:explanation", "11:explanation", "13:explanation"]);
  assert.doesNotMatch(JSON.stringify(questions.map((q) => q.prompt)), /Answer:/);
});

test("literature alternatives scope extracts by section even with identical numbering", () => {
  const items = ["PART B: LITERATURE", "Answer one set in each category."];
  for (const category of ["PROSE","DRAMA","POETRY"]) {
    items.push(category);
    for (const set of ["I","II"]) {
      items.push("SECTION " + set, "Read the extract below and answer questions 51 to 52.", category + " text " + set + ".");
      for (const number of [51,52]) items.push(number + ". What happened?", "A. First", "B. Second", "C. Third", "D. Fourth");
    }
  }
  const questions = extract(docx(items.map(line=>p(line)).join(""))).questions;
  assert.equal(questions.length,12);
  for (const [i,q] of questions.entries()) {
    assert.equal(q.sourceNumber,51+i%2);
    const category = ["PROSE","DRAMA","POETRY"][Math.floor(i/4)];
    const set = i%4 < 2 ? "I" : "II";
    assert.ok(q.stem.includes(category+" text "+set+"."), q.stem);
    assert.equal(q.stem.match(/ text /g)?.length,1);
  }
});

test("comprehension, mathematics and science ranges stop at the last source number", () => {
  for (const instruction of ["Read the passage for questions 1-2.", "Use the following information for questions 1 to 2.", "Study the diagram below to answer questions 1 and 2."]) {
    const result = extract(docx([instruction,"Let x = 3.", ...[1,2,3].flatMap(n=>[n+". Which is true?","A. Yes","B. No","C. Possibly","D. Never"])].map(line=>p(line)).join("")));
    assert.deepEqual(result.questions.map(q=>q.stem.includes("Let x = 3.")), [true,true,false]);
  }
});
