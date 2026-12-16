import assert from "node:assert/strict";
import test from "node:test";

import { encodeRichTable, joinRichSource, splitRichSource, type RichTableRow } from "./rich-table.ts";
import { parseRichText } from "./rich-text.ts";

const rows: RichTableRow[] = [
  { heading: true, cells: [{ text: "x", columns: 1, rows: 1 }, { text: "y = x^2", columns: 1, rows: 1 }] },
  { heading: false, cells: [{ text: "2", columns: 1, rows: 1 }, { text: "4", columns: 1, rows: 1 }] },
];

test("table segments round-trip and keep cell order, headings and notation", () => {
  const source = `Graph of y = x^2\n\n${encodeRichTable(rows)}\n\nRead the coordinates.`;
  const parts = splitRichSource(source);
  assert.deepEqual(parts.map((part) => part.type), ["text", "table", "text"]);
  if (parts[1]?.type !== "table") throw new Error("expected a table");
  assert.equal(parts[1].rows[0]?.heading, true);
  assert.equal(parts[1].rows[0]?.cells[1]?.text, "y = x^2");
  parts[1].rows[1]!.cells[1]!.text = "4.0";
  const joined = joinRichSource(parts);
  const again = splitRichSource(joined);
  if (again[1]?.type !== "table") throw new Error("expected a table");
  assert.equal(again[1].rows[1]?.cells[1]?.text, "4.0");
  assert.equal(again[1].rows[0]?.cells[0]?.columns, 1);
});

test("a malformed table warns and does not throw", () => {
  const source = "Before\n:::eps-table not-json\nAfter";
  const parts = splitRichSource(source);
  assert.equal(parts.some((part) => part.type === "broken"), true);
  const blocks = parseRichText(source);
  assert.equal(blocks.some((block) => block.type === "table-warning"), true);
  assert.equal(blocks.some((block) => block.type === "table"), false);
  assert.doesNotThrow(() => parseRichText(source));
});
