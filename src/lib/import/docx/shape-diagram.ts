import { children, isElement, type XmlElement } from "./xml.ts";

/** A DrawingML / VML shape captured from a Word paragraph with no bitmap embed. */
export type ShapePiece = {
  name: string | null;
  geom: string;
  /** Horizontal offset in EMUs (from wp:positionH / style margin-left). */
  x: number;
  /** Vertical offset in EMUs within the host paragraph. */
  y: number;
  cx: number;
  cy: number;
  text: string | null;
};

const EMU_PER_PX = 9525;
/** Nominal empty-paragraph advance so stacked floating shapes keep relative spacing. */
const EMPTY_PARA_EMU = 240_000;

function textOf(el: XmlElement): string {
  const parts: string[] = [];
  const walk = (node: XmlElement) => {
    if (node.name === "w:t") {
      parts.push(node.children.filter((c): c is string => typeof c === "string").join(""));
      return;
    }
    for (const childNode of node.children) {
      if (isElement(childNode)) walk(childNode);
    }
  };
  walk(el);
  return parts.join("").replace(/\s+/g, " ").trim();
}

function findFirst(el: XmlElement, name: string): XmlElement | null {
  if (el.name === name) return el;
  for (const childNode of el.children) {
    if (!isElement(childNode)) continue;
    const found = findFirst(childNode, name);
    if (found) return found;
  }
  return null;
}

function findAll(el: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  if (el.name === name) out.push(el);
  for (const childNode of el.children) {
    if (isElement(childNode)) findAll(childNode, name, out);
  }
  return out;
}

function intAttr(el: XmlElement | null | undefined, key: string): number {
  if (!el) return 0;
  const raw = el.attrs[key];
  if (raw == null || raw === "") return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function posOffsetValue(el: XmlElement | null | undefined): number {
  if (!el) return 0;
  const text = el.children.filter((c): c is string => typeof c === "string").join("").trim();
  const n = Number(text);
  return Number.isFinite(n) ? n : 0;
}

function ptToEmu(pt: number): number {
  return Math.round(pt * 12700);
}

function parseVmlStyle(style: string | undefined): { x: number; y: number; cx: number; cy: number } {
  const props: Record<string, string> = {};
  for (const part of (style ?? "").split(";")) {
    const [key, value] = part.split(":").map((s) => s.trim());
    if (key && value) props[key] = value;
  }
  const readPt = (key: string) => {
    const raw = props[key];
    if (!raw) return 0;
    const match = /^(-?[\d.]+)pt$/i.exec(raw);
    return match ? Number(match[1]) : 0;
  };
  return {
    x: ptToEmu(readPt("margin-left")),
    y: ptToEmu(readPt("margin-top")),
    cx: ptToEmu(readPt("width")),
    cy: ptToEmu(readPt("height")),
  };
}

function drawingHasEmbed(el: XmlElement): boolean {
  const walk = (node: XmlElement): boolean => {
    if (node.attrs["r:embed"] || node.attrs["r:link"]) return true;
    return node.children.some((childNode) => isElement(childNode) && walk(childNode));
  };
  return walk(el);
}

function shapeFromAnchor(anchor: XmlElement): ShapePiece | null {
  if (drawingHasEmbed(anchor)) return null;
  const docPr = findFirst(anchor, "wp:docPr");
  const posH = findFirst(anchor, "wp:positionH");
  const posV = findFirst(anchor, "wp:positionV");
  const extent = findFirst(anchor, "wp:extent");
  const xfrm = findFirst(anchor, "a:xfrm");
  const geom = findFirst(anchor, "a:prstGeom");
  const txbx = findFirst(anchor, "w:txbxContent");
  const x = posOffsetValue(findFirst(posH ?? anchor, "wp:posOffset"));
  const y = posOffsetValue(findFirst(posV ?? anchor, "wp:posOffset"));
  const cx = intAttr(extent, "cx") || intAttr(xfrm ? findFirst(xfrm, "a:ext") : null, "cx");
  const cy = intAttr(extent, "cy") || intAttr(xfrm ? findFirst(xfrm, "a:ext") : null, "cy");
  if (cx <= 0 || cy <= 0) return null;
  return {
    name: docPr?.attrs.name ?? null,
    geom: geom?.attrs.prst ?? "rect",
    x,
    y,
    cx,
    cy,
    text: txbx ? textOf(txbx) || null : null,
  };
}

function shapeFromVmlRect(rect: XmlElement): ShapePiece | null {
  if (rect.attrs["r:id"] || rect.attrs["r:embed"]) return null;
  const box = parseVmlStyle(rect.attrs.style);
  if (box.cx <= 0 || box.cy <= 0) return null;
  const txbx = findFirst(rect, "w:txbxContent") ?? findFirst(rect, "v:textbox");
  return {
    name: rect.attrs.id ?? null,
    geom: "rect",
    x: box.x,
    y: box.y,
    cx: box.cx,
    cy: box.cy,
    text: txbx ? textOf(txbx) || null : null,
  };
}

/** Collect floating shapes from a paragraph, preferring DrawingML Choice over VML Fallback. */
export function collectShapePieces(paragraphEl: XmlElement): ShapePiece[] {
  const pieces: ShapePiece[] = [];
  const seen = new Set<string>();
  const push = (piece: ShapePiece | null) => {
    if (!piece) return;
    const key = `${piece.name ?? ""}:${piece.x}:${piece.y}:${piece.cx}:${piece.cy}:${piece.text ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    pieces.push(piece);
  };

  const visit = (el: XmlElement) => {
    if (el.name === "mc:AlternateContent") {
      const choice = children(el, "mc:Choice")[0];
      const fallback = children(el, "mc:Fallback")[0];
      const preferred = choice ?? fallback;
      if (preferred) {
        if (drawingHasEmbed(preferred)) return;
        for (const anchor of findAll(preferred, "wp:anchor")) push(shapeFromAnchor(anchor));
        for (const inline of findAll(preferred, "wp:inline")) push(shapeFromAnchor(inline));
        if (!findAll(preferred, "wp:anchor").length && !findAll(preferred, "wp:inline").length) {
          for (const rect of findAll(preferred, "v:rect")) push(shapeFromVmlRect(rect));
        }
      }
      return;
    }
    if (el.name === "w:drawing") {
      if (drawingHasEmbed(el)) return;
      for (const anchor of findAll(el, "wp:anchor")) push(shapeFromAnchor(anchor));
      for (const inline of findAll(el, "wp:inline")) push(shapeFromAnchor(inline));
      return;
    }
    if (el.name === "w:pict") {
      if (drawingHasEmbed(el)) return;
      for (const rect of findAll(el, "v:rect")) push(shapeFromVmlRect(rect));
      return;
    }
    for (const childNode of el.children) {
      if (isElement(childNode)) visit(childNode);
    }
  };
  visit(paragraphEl);
  return pieces;
}

export type PlacedShape = ShapePiece & { absX: number; absY: number };

/**
 * Place shapes from consecutive diagram paragraphs onto one canvas.
 * Word floats each shape against its host paragraph, so paragraph index
 * supplies the shared vertical band while in-paragraph offsets stay intact.
 */
export function placeShapePieces(
  groups: { paragraph: number; pieces: ShapePiece[] }[],
): PlacedShape[] {
  if (!groups.length) return [];
  const origin = groups[0].paragraph;
  const placed: PlacedShape[] = [];
  for (const group of groups) {
    const bandY = (group.paragraph - origin) * EMPTY_PARA_EMU;
    for (const piece of group.pieces) {
      placed.push({ ...piece, absX: piece.x, absY: bandY + piece.y });
    }
  }
  return placed;
}

function escapeXml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Build an SVG preview that keeps shape boxes, connectors, labels, values and units together. */
export function synthesizeShapeDiagramSvg(pieces: PlacedShape[]): string | null {
  if (!pieces.length) return null;
  const pad = 80_000;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const piece of pieces) {
    minX = Math.min(minX, piece.absX);
    minY = Math.min(minY, piece.absY);
    maxX = Math.max(maxX, piece.absX + piece.cx);
    maxY = Math.max(maxY, piece.absY + piece.cy);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  const widthEmu = Math.max(maxX - minX + pad * 2, 1);
  const heightEmu = Math.max(maxY - minY + pad * 2, 1);
  const width = Math.max(1, Math.round(widthEmu / EMU_PER_PX));
  const height = Math.max(1, Math.round(heightEmu / EMU_PER_PX));
  const toX = (emu: number) => Math.round((emu - minX + pad) / EMU_PER_PX);
  const toY = (emu: number) => Math.round((emu - minY + pad) / EMU_PER_PX);

  const body: string[] = [];
  for (const piece of pieces) {
    const x = toX(piece.absX);
    const y = toY(piece.absY);
    const w = Math.max(1, Math.round(piece.cx / EMU_PER_PX));
    const h = Math.max(1, Math.round(piece.cy / EMU_PER_PX));
    body.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#111" stroke-width="2"/>`,
    );
    if (piece.text) {
      const fontSize = Math.max(12, Math.min(28, Math.round(h * 0.45)));
      body.push(
        `<text x="${x + w / 2}" y="${y + h / 2}" text-anchor="middle" dominant-baseline="middle" font-family="Segoe UI, Arial, sans-serif" font-size="${fontSize}" fill="#111">${escapeXml(piece.text)}</text>`,
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Recovered diagram">${body.join("")}</svg>`;
}

/** True when a synthesised diagram includes enough geometry to show without a screenshot. */
export function shapeDiagramIsUsable(pieces: PlacedShape[]): boolean {
  if (!pieces.length) return false;
  const hasLabel = pieces.some((piece) => Boolean(piece.text?.trim()));
  const hasGeometry = pieces.some((piece) => piece.cx > 0 && piece.cy > 0);
  return hasLabel && hasGeometry;
}
