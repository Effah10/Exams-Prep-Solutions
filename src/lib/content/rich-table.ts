export type RichTableCell = { text: string; columns: number; rows: number };
export type RichTableRow = { heading: boolean; cells: RichTableCell[] };

const PREFIX = ":::eps-table ";

export function encodeRichTable(rows: RichTableRow[]) {
  return PREFIX + JSON.stringify(rows);
}

export type RichSourcePart =
  | { type: "text"; text: string }
  | { type: "table"; rows: RichTableRow[] }
  | { type: "broken"; raw: string };

/** Split authored text into prose and table segments. A bad table line stays intact and is marked broken. */
export function splitRichSource(source: string): RichSourcePart[] {
  const parts: RichSourcePart[] = [];
  const buffer: string[] = [];
  const flush = () => {
    if (!buffer.length) return;
    const text = buffer.join("\n").replace(/^\n+|\n+$/g, "");
    buffer.length = 0;
    if (text.trim()) parts.push({ type: "text", text });
  };
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(PREFIX)) {
      buffer.push(line);
      continue;
    }
    flush();
    const rows = decodeRichTable(trimmed);
    parts.push(rows ? { type: "table", rows } : { type: "broken", raw: trimmed });
  }
  flush();
  return parts.length ? parts : [{ type: "text", text: "" }];
}

export function joinRichSource(parts: RichSourcePart[]) {
  return parts
    .map((part) => (part.type === "text" ? part.text : part.type === "table" ? encodeRichTable(part.rows) : part.raw))
    .filter((part) => part.trim())
    .join("\n\n");
}

export function sourceHasRichTable(source: string) {
  return source.split("\n").some((line) => line.trim().startsWith(PREFIX));
}

export function decodeRichTable(line: string): RichTableRow[] | null {
  if (!line.startsWith(PREFIX)) return null;
  try {
    const rows: unknown = JSON.parse(line.slice(PREFIX.length));
    if (!Array.isArray(rows) || !rows.length || rows.length > 500) return null;
    return rows.every((row) => row && typeof row.heading === "boolean" && Array.isArray(row.cells) &&
      row.cells.length <= 100 && row.cells.every((cell: RichTableCell) =>
        cell && typeof cell.text === "string" &&
        Number.isInteger(cell.columns) && cell.columns >= 1 && cell.columns <= 100 &&
        Number.isInteger(cell.rows) && cell.rows >= 1 && cell.rows <= rows.length))
      ? rows : null;
  } catch {
    return null;
  }
}
