import assert from "node:assert/strict";
import test from "node:test";

import { MATH_SAMPLES } from "./math-samples.ts";
import { deduplicatePageContext, deduplicatePageFigures, isSupportedMath, parseInline, parseMath, parseRichText, plainPreview, richTextToPlain } from "./rich-text.ts";

test("shared figures stay beside the first linked question on each pair", () => {
  const figure = "![Shared diagram](eps-asset:shared.png)";
  const unique = "![Individual figure](eps-asset:individual.png)";
  const prompts = Array.from({ length: 12 }, (_, index) => {
    const number = index + 27;
    return [`Q${number}`, number >= 30 && number <= 35 ? figure : "", number === 32 ? unique : ""].filter(Boolean).join("\n\n");
  });
  for (const [offset, expectedCard] of [-1, 1, 0, 0, 0, -1].entries()) {
    const page = deduplicatePageFigures(prompts.slice(offset * 2, offset * 2 + 2));
    assert.deepEqual(page.map((prompt) => prompt.includes(figure)), page.map((_, index) => index === expectedCard));
    assert.equal(page.some((prompt) => prompt.includes(unique)), offset === 2);
  }
});

const hasRawMath = (source: string) =>
  parseRichText(source).some((block) =>
    block.type === "math"
      ? block.raw !== undefined
      : block.type === "paragraph" && block.children.some((node) => node.type === "math" && node.raw !== undefined),
  );

for (const sample of MATH_SAMPLES) {
  test(`local fixture ${sample.id} (${sample.group}) keeps its meaning`, () => {
    assert.equal(richTextToPlain(sample.source), sample.plain);
    assert.equal(hasRawMath(sample.source), Boolean(sample.unsupported));
  });
}

test("multiplication asterisks between numbers or letters are never emphasis", () => {
  assert.deepEqual(parseInline("2*3*4"), [{ type: "text", text: "2*3*4" }]);
  assert.deepEqual(parseInline("a*b*c"), [{ type: "text", text: "a*b*c" }]);
  assert.deepEqual(parseInline("(*note*)"), [
    { type: "text", text: "(" },
    { type: "em", children: [{ type: "text", text: "note" }] },
    { type: "text", text: ")" },
  ]);
});

test("line breaks inside maths become break nodes, one-sided brackets leave no stray dot", () => {
  assert.deepEqual(parseMath("a \\\\ b"), [{ type: "text", text: "a " }, { type: "break" }, { type: "text", text: " b" }]);
  assert.deepEqual(parseMath("\\left.x\\right|"), [{ type: "text", text: "x|" }]);
});

test("support check flags unknown commands and unbalanced braces only", () => {
  assert.equal(isSupportedMath("\\frac{a}{b} + \\sqrt[3]{x} \\times \\pi"), true);
  assert.equal(isSupportedMath("\\{1, 2\\}"), true);
  assert.equal(isSupportedMath("\\vec{v}"), false);
  assert.equal(isSupportedMath("x^{2"), false);
  assert.equal(isSupportedMath("x}"), false);
});

test("plain text keeps paragraphs and line breaks", () => {
  const blocks = parseRichText("First line\nsecond line\n\nNew paragraph");
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], {
    type: "paragraph",
    children: [{ type: "text", text: "First line" }, { type: "break" }, { type: "text", text: "second line" }],
  });
});

test("bulleted and numbered lists, with the first number kept", () => {
  const blocks = parseRichText("Choose:\n- red\n- blue\n\n3. third\n4. fourth");
  assert.equal(blocks[0].type, "paragraph");
  assert.deepEqual(blocks[1], { type: "list", ordered: false, start: 1, items: [[{ type: "text", text: "red" }], [{ type: "text", text: "blue" }]] });
  assert.equal(blocks[2].type === "list" && blocks[2].ordered && blocks[2].start, 3);
});

test("emphasis needs non-space edges, so arithmetic asterisks stay literal", () => {
  assert.deepEqual(parseInline("**bold** and *it*"), [
    { type: "strong", children: [{ type: "text", text: "bold" }] },
    { type: "text", text: " and " },
    { type: "em", children: [{ type: "text", text: "it" }] },
  ]);
  assert.deepEqual(parseInline("2 * 3 * 4"), [{ type: "text", text: "2 * 3 * 4" }]);
  assert.deepEqual(parseInline("a \\*b\\* c"), [{ type: "text", text: "a *b* c" }]);
});

test("maths: powers, subscripts, fractions, roots and symbols", () => {
  assert.deepEqual(parseMath("x^2"), [{ type: "text", text: "x" }, { type: "sup", nodes: [{ type: "text", text: "2" }] }]);
  assert.deepEqual(parseMath("H_2O"), [
    { type: "text", text: "H" },
    { type: "sub", nodes: [{ type: "text", text: "2" }] },
    { type: "text", text: "O" },
  ]);
  assert.deepEqual(parseMath("\\frac{a+1}{b}"), [{ type: "frac", num: [{ type: "text", text: "a+1" }], den: [{ type: "text", text: "b" }] }]);
  assert.deepEqual(parseMath("\\sqrt[3]{27}"), [{ type: "sqrt", nodes: [{ type: "text", text: "27" }], index: [{ type: "text", text: "3" }] }]);
  assert.equal(richTextToPlain("\\(2 \\times 3 \\leq 7\\), angle \\(90^\\circ\\)"), "2 × 3 ≤ 7, angle 90°");
  assert.equal(richTextToPlain("\\(\\sin \\theta = \\frac{1}{2}\\)"), "sin θ = 1/2");
});

test("unknown commands and unclosed maths render literally rather than disappearing", () => {
  assert.equal(richTextToPlain("\\(\\foo x\\)"), "\\foo x");
  assert.equal(richTextToPlain("cost \\( 5"), "cost \\( 5");
  assert.equal(richTextToPlain("GH₵5 and $10"), "GH₵5 and $10");
});

test("displayed maths on its own lines becomes a block", () => {
  const blocks = parseRichText("Solve:\n\\[\n x^2 - 4 = 0\n\\]\nThen check.");
  assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "math", "paragraph"]);
});

test("deep nesting is bounded and HTML stays text", () => {
  const nested = `\\(${"{".repeat(200)}x${"}".repeat(200)}\\)`;
  assert.doesNotThrow(() => parseRichText(nested));
  assert.equal(richTextToPlain("<script>alert(1)</script>"), "<script>alert(1)</script>");
});

test("previews are plain and truncated", () => {
  assert.equal(plainPreview("**Find** \\(x^2\\)\n- one\n- two"), "Find x² • one • two");
  assert.equal(plainPreview("\\(a^{n+1}\\) and \\(10^{-4}\\)"), "a^(n+1) and 10⁻⁴");
  assert.equal(plainPreview("a".repeat(200), 20).length, 20);
});

test("underline syntax parses to u inline nodes and strips markers in plain text", () => {
  const blocks = parseRichText("She spoke ++impeccable++ English.");
  assert.deepEqual(blocks, [
    {
      type: "paragraph",
      children: [
        { type: "text", text: "She spoke " },
        { type: "u", children: [{ type: "text", text: "impeccable" }] },
        { type: "text", text: " English." },
      ],
    },
  ]);
  assert.equal(richTextToPlain("She spoke ++impeccable++ English."), "She spoke impeccable English.");
});

test("deduplicatePageContext shows shared headings and directions once per section on a page", () => {
  const q1 = "**PART A: LEXIS**\n\n**SECTION I: Antonyms**\n\nChoose the opposite.\n\nStem 1.";
  const q2 = "**PART A: LEXIS**\n\n**SECTION I: Antonyms**\n\nChoose the opposite.\n\nStem 2.";
  const q6 = "**PART A: LEXIS**\n\n**SECTION II: Completion**\n\nChoose the best word.\n\nStem 6.";

  const sameSection = deduplicatePageContext([q1, q2]);
  assert.equal(sameSection[0], q1);
  assert.equal(sameSection[1], "Stem 2.");

  const transition = deduplicatePageContext([q2, q6]);
  assert.equal(transition[0], q2);
  assert.equal(transition[1], "**SECTION II: Completion**\n\nChoose the best word.\n\nStem 6.");

  const single = deduplicatePageContext([q2]);
  assert.equal(single[0], q2);
});
