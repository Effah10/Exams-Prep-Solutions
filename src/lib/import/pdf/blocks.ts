import type { Block } from "../docx/wordml.ts";

/** Build synthetic Word-like paragraphs from selectable PDF text for the existing extractor. */
export function blocksFromPlainText(text: string): Block[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  for (const line of lines) {
    const trimmed = line.trimEnd();
    if (!trimmed.trim()) continue;
    index += 1;
    blocks.push({
      kind: "paragraph",
      index,
      styleId: null,
      list: null,
      runs: [{ text: trimmed, bold: false, italic: false, underline: false, highlight: null, color: null }],
      text: trimmed,
      unsupported: [],
      mediaRefs: [],
      shapePieces: [],
    });
  }
  return blocks;
}
