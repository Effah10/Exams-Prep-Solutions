import { encodeRichTable, type RichTableCell, type RichTableRow } from "../../content/rich-table.ts";
import { collectShapePieces, type ShapePiece } from "./shape-diagram.ts";
import { child, children, isElement, parseXml, type XmlElement } from "./xml.ts";

export type { ShapePiece };

export type Run = {
  equation?: boolean;
  script?: "superscript" | "subscript" | "baseline";
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  highlight: string | null;
  color: string | null;
};

export type UnsupportedKind =
  | "table"
  | "image"
  | "equation"
  | "text_box"
  | "embedded_object"
  | "symbol"
  | "field"
  | "footnote"
  | "comment"
  | "tracked_change";

export type Unsupported = { kind: UnsupportedKind; detail?: string; /** Relationship id for recoverable drawings (rIdN). */ embedId?: string };

/** Embedded media referenced from a paragraph drawing. */
export type MediaRef = {
  paragraph: number;
  embedId: string;
  /** Relationship target such as media/image1.jpeg once resolved. */
  target?: string;
};

export type ListInfo = {
  numId: string;
  level: number;
  abstractNumId: string;
  format: string;
  /** Rendered label as Word would show it, e.g. "12.", "B.", "III.". */
  label: string;
  /** Counter value at this level (1-based). */
  value: number;
};

export type Paragraph = {
  kind: "paragraph";
  /** 1-based position among the body's block-level elements. */
  index: number;
  styleId: string | null;
  list: ListInfo | null;
  runs: Run[];
  text: string;
  unsupported: Unsupported[];
  mediaRefs: MediaRef[];
  /** Floating DrawingML/VML shapes without a bitmap embed (diagram fragments). */
  shapePieces?: ShapePiece[];
};

export type TableBlock = { kind: "table"; index: number; text: string; unsupported: Unsupported[]; mediaRefs: MediaRef[]; shapePieces?: ShapePiece[] };

export type Block = Paragraph | TableBlock;

type RunProps = Partial<Omit<Run, "text">>;
type NumPr = { numId: string; level: number };
type Style = { basedOn: string | null; run: RunProps; numPr: NumPr | null };

type Level = { format: string; text: string; start: number };
type Numbering = {
  abstracts: Map<string, Map<number, Level>>;
  nums: Map<string, { abstractNumId: string; startOverrides: Map<number, number> }>;
};

const val = (el: XmlElement | undefined) => el?.attrs["w:val"];
const onOff = (el: XmlElement | undefined): boolean | undefined => {
  if (!el) return undefined;
  const v = val(el);
  return v === undefined || !["false", "0", "off", "none"].includes(v);
};

function readRunProps(rPr: XmlElement | undefined): RunProps {
  if (!rPr) return {};
  const props: RunProps = {};
  const b = onOff(child(rPr, "w:b"));
  if (b !== undefined) props.bold = b;
  const i = onOff(child(rPr, "w:i"));
  if (i !== undefined) props.italic = i;
  const u = child(rPr, "w:u");
  if (u) props.underline = val(u) !== "none";
  const h = child(rPr, "w:highlight");
  if (h) props.highlight = val(h) === "none" ? null : (val(h) ?? null);
  const shd = child(rPr, "w:shd");
  if (shd && shd.attrs["w:fill"] && !["auto", "FFFFFF"].includes(shd.attrs["w:fill"])) props.highlight = `shading:${shd.attrs["w:fill"]}`;
  const c = child(rPr, "w:color");
  if (c) props.color = ["auto", "000000"].includes(val(c) ?? "auto") ? null : (val(c) ?? null);
  const script = val(child(rPr, "w:vertAlign"));
  if (script === "superscript" || script === "subscript" || script === "baseline") props.script = script;
  return props;
}

function readNumPr(numPr: XmlElement | undefined): NumPr | null {
  if (!numPr) return null;
  const numId = val(child(numPr, "w:numId"));
  if (numId === undefined) return null;
  return { numId, level: Number(val(child(numPr, "w:ilvl")) ?? 0) };
}

function readStyles(xml: string | null): Map<string, Style> {
  const styles = new Map<string, Style>();
  if (!xml) return styles;
  const root = child(parseXml(xml), "w:styles");
  const defaults = child(child(child(root, "w:docDefaults"), "w:rPrDefault"), "w:rPr");
  styles.set("#defaults", { basedOn: null, run: readRunProps(defaults), numPr: null });
  for (const s of children(root, "w:style")) {
    const id = s.attrs["w:styleId"];
    if (!id) continue;
    styles.set(id, {
      basedOn: val(child(s, "w:basedOn")) ?? null,
      run: readRunProps(child(s, "w:rPr")),
      numPr: readNumPr(child(child(s, "w:pPr"), "w:numPr")),
    });
  }
  return styles;
}

function styleChain(styles: Map<string, Style>, id: string | null): Style[] {
  const chain: Style[] = [];
  const seen = new Set<string>();
  let current = id;
  while (current && !seen.has(current) && styles.has(current)) {
    seen.add(current);
    const style = styles.get(current)!;
    chain.unshift(style);
    current = style.basedOn;
  }
  return chain;
}

function readNumbering(xml: string | null): Numbering {
  const numbering: Numbering = { abstracts: new Map(), nums: new Map() };
  if (!xml) return numbering;
  const root = child(parseXml(xml), "w:numbering");
  for (const a of children(root, "w:abstractNum")) {
    const levels = new Map<number, Level>();
    for (const l of children(a, "w:lvl")) {
      levels.set(Number(l.attrs["w:ilvl"] ?? 0), {
        format: val(child(l, "w:numFmt")) ?? "decimal",
        text: val(child(l, "w:lvlText")) ?? "",
        start: Number(val(child(l, "w:start")) ?? 1),
      });
    }
    numbering.abstracts.set(a.attrs["w:abstractNumId"], levels);
  }
  for (const n of children(root, "w:num")) {
    const startOverrides = new Map<number, number>();
    for (const o of children(n, "w:lvlOverride")) {
      const start = val(child(o, "w:startOverride"));
      if (start !== undefined) startOverrides.set(Number(o.attrs["w:ilvl"] ?? 0), Number(start));
    }
    numbering.nums.set(n.attrs["w:numId"], { abstractNumId: val(child(n, "w:abstractNumId")) ?? "", startOverrides });
  }
  return numbering;
}

const ROMAN: [number, string][] = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

export function toRoman(n: number): string {
  let out = "";
  let rest = n;
  for (const [v, s] of ROMAN) {
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  }
  return out;
}

export function toLetters(n: number): string {
  // Word repeats the letter after Z: 27 -> AA, 28 -> BB.
  const letter = String.fromCharCode(65 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

function formatValue(format: string, n: number): string {
  switch (format) {
    case "upperLetter": return toLetters(n);
    case "lowerLetter": return toLetters(n).toLowerCase();
    case "upperRoman": return toRoman(n);
    case "lowerRoman": return toRoman(n).toLowerCase();
    case "bullet": return "•";
    default: return String(n);
  }
}

/** Tracks Word list counters. Lists sharing an abstract definition continue one another. */
class ListCounter {
  private counters = new Map<string, number[]>();
  private applied = new Set<string>();
  private numbering: Numbering;
  constructor(numbering: Numbering) {
    this.numbering = numbering;
  }

  next(numPr: NumPr): ListInfo | null {
    if (numPr.numId === "0") return null;
    const num = this.numbering.nums.get(numPr.numId);
    if (!num) return null;
    const levels = this.numbering.abstracts.get(num.abstractNumId);
    const level = levels?.get(numPr.level);
    if (!levels || !level) return null;

    const counts = this.counters.get(num.abstractNumId) ?? [];
    const overrideKey = `${numPr.numId}:${numPr.level}`;
    if (num.startOverrides.has(numPr.level) && !this.applied.has(overrideKey)) {
      this.applied.add(overrideKey);
      counts[numPr.level] = num.startOverrides.get(numPr.level)! - 1;
    }
    counts[numPr.level] = (counts[numPr.level] ?? level.start - 1) + 1;
    counts.length = numPr.level + 1;
    this.counters.set(num.abstractNumId, counts);

    const label = level.text.replace(/%(\d)/g, (_, d: string) => {
      const lvl = Number(d) - 1;
      const def = levels.get(lvl);
      return def ? formatValue(def.format, counts[lvl] ?? def.start) : "";
    });
    return {
      numId: numPr.numId,
      level: numPr.level,
      abstractNumId: num.abstractNumId,
      format: level.format,
      label: level.format === "bullet" ? "•" : label,
      value: counts[numPr.level],
    };
  }
}

const TEXT_CONTAINERS = new Set(["w:hyperlink", "w:smartTag", "w:sdt", "w:sdtContent", "w:customXml", "w:fldSimple", "w:ins", "w:moveTo"]);

function collectRuns(
  el: XmlElement,
  base: RunProps,
  styles: Map<string, Style>,
  runs: Run[],
  unsupported: Unsupported[],
) {
  for (const node of el.children) {
    if (!isElement(node)) continue;
    switch (node.name) {
      case "w:r": {
        const rPr = child(node, "w:rPr");
        const charStyle = val(child(rPr, "w:rStyle")) ?? null;
        const props: RunProps = { ...base };
        for (const s of styleChain(styles, charStyle)) Object.assign(props, s.run);
        Object.assign(props, readRunProps(rPr));
        let text = "";
        for (const part of node.children) {
          if (!isElement(part)) continue;
          if (part.name === "w:t") text += part.children.filter((c) => typeof c === "string").join("");
          else if (part.name === "w:tab") text += "\t";
          else if (part.name === "w:br" || part.name === "w:cr") text += part.attrs["w:type"] === "page" ? "" : "\n";
          else if (part.name === "w:noBreakHyphen") text += "\u2011";
          else if (part.name === "w:softHyphen") text += "";
          else if (part.name === "w:sym") unsupported.push({ kind: "symbol", detail: `${part.attrs["w:font"] ?? ""} ${part.attrs["w:char"] ?? ""}`.trim() });
          else if (part.name === "w:drawing" || part.name === "w:pict") {
            const textBox = descendantsNamed(part, "w:txbxContent");
            const embedIds = drawingEmbedIds(part);
            for (const embedId of embedIds.length ? embedIds : [undefined]) {
              unsupported.push({ kind: textBox ? "text_box" : "image", embedId });
            }
          }
          else if (part.name === "w:object") unsupported.push({ kind: "embedded_object" });
          else if (part.name === "mc:AlternateContent") {
            const choice = part.children.find((c) => isElement(c) && c.name === "mc:Choice");
            const source = isElement(choice) ? choice : part;
            const textBox = descendantsNamed(source, "w:txbxContent") || descendantsNamed(part, "w:txbxContent");
            const primary = drawingEmbedIds(source);
            const embeds = primary.length ? primary : drawingEmbedIds(part);
            for (const embedId of embeds.length ? embeds : [undefined]) {
              unsupported.push({ kind: textBox ? "text_box" : "image", embedId });
            }
          }
          else if (part.name === "w:instrText") unsupported.push({ kind: "field", detail: part.children.filter((c) => typeof c === "string").join("").trim().slice(0, 60) });
          else if (part.name === "w:footnoteReference" || part.name === "w:endnoteReference") unsupported.push({ kind: "footnote" });
          else if (part.name === "w:commentReference") unsupported.push({ kind: "comment" });
          else if (part.name === "w:delText") unsupported.push({ kind: "tracked_change", detail: "deleted text" });
        }
        runs.push({
          text,
          script: props.script,
          bold: props.bold ?? false,
          italic: props.italic ?? false,
          underline: props.underline ?? false,
          highlight: props.highlight ?? null,
          color: props.color ?? null,
        });
        break;
      }
      case "m:oMath":
      case "m:oMathPara": {
        const equation = ommlText(node);
        if (equation) {
          runs.push({ equation: true, text: equation, bold: false, italic: false, underline: false, highlight: null, color: null });
        } else {
          unsupported.push({ kind: "equation", detail: "Unsupported native Word equation structure" });
        }
        break;
      }
      case "w:del":
      case "w:moveFrom":
        unsupported.push({ kind: "tracked_change", detail: "deleted text" });
        break;
      default:
        if (node.name === "w:ins" || node.name === "w:moveTo") unsupported.push({ kind: "tracked_change", detail: "inserted text" });
        if (TEXT_CONTAINERS.has(node.name)) collectRuns(node, base, styles, runs, unsupported);
    }
  }
}

/** Convert the common, lossless subset of native Word OMML into readable linear maths. */
function ommlText(node: XmlElement): string | null {
  let lossy = false;
  const renderChildren = (el: XmlElement) => el.children.map((part) => typeof part === "string" ? part : render(part)).join("");
  const argument = (el: XmlElement, name: string) => {
    const value = child(el, name);
    return value ? renderChildren(value) : null;
  };
  const prop = (el: XmlElement, pr: string, name: string) => {
    const props = child(el, pr);
    return props ? child(props, name)?.attrs["m:val"] : undefined;
  };
  const flag = (el: XmlElement, pr: string, name: string) => {
    const value = prop(el, pr, name);
    return value !== undefined && value !== "0" && value !== "off" && value !== "false";
  };
  const functionName = (name: string) => {
    const word = name.trim();
    if (MATH_FUNCTION_WORDS.has(word)) return `\\${word}`;
    return /^[A-Za-z]+$/.test(word) ? `\\operatorname{${word}}` : name;
  };
  // Accents and bars become combining marks; only plain characters can carry them faithfully.
  const combine = (base: string | null, mark: string) => {
    if (base == null || !base || /[\\{}^_]/.test(base)) {
      lossy = true;
      return "";
    }
    return Array.from(base).map((ch) => (/\s/.test(ch) ? ch : ch + mark)).join("");
  };
  const render = (el: XmlElement): string => {
    switch (el.name) {
      case "m:oMath":
      case "m:oMathPara":
      case "m:e":
      case "m:num":
      case "m:den":
      case "m:sup":
      case "m:sub":
      case "m:r":
      case "m:t":
      case "m:box":
      case "m:borderBox":
        return renderChildren(el);
      case "m:rad": {
        const radicand = argument(el, "m:e") ?? "";
        const degree = flag(el, "m:radPr", "m:degHide") ? "" : (argument(el, "m:deg") ?? "").trim();
        return degree ? `\\sqrt[${degree}]{${radicand}}` : `\\sqrt{${radicand}}`;
      }
      case "m:nary": {
        const chr = prop(el, "m:naryPr", "m:chr") ?? "\u222b";
        const operator = NARY_OPERATORS[chr] ?? chr;
        const sub = flag(el, "m:naryPr", "m:subHide") ? "" : (argument(el, "m:sub") ?? "");
        const sup = flag(el, "m:naryPr", "m:supHide") ? "" : (argument(el, "m:sup") ?? "");
        return `${operator}${sub ? `_{${sub}}` : ""}${sup ? `^{${sup}}` : ""}{${argument(el, "m:e") ?? ""}}`;
      }
      case "m:func": {
        const name = argument(el, "m:fName") ?? "";
        return `${functionName(name)}{${argument(el, "m:e") ?? ""}}`;
      }
      case "m:limLow":
      case "m:limUpp": {
        const base = functionName(argument(el, "m:e") ?? "");
        const limit = argument(el, "m:lim") ?? "";
        return `${base}${el.name === "m:limLow" ? "_" : "^"}{${limit}}`;
      }
      case "m:fName":
      case "m:lim":
      case "m:deg":
        return renderChildren(el);
      case "m:acc": {
        const chr = prop(el, "m:accPr", "m:chr") ?? "\u0302";
        const mark = ACCENT_MARKS[chr];
        if (!mark) {
          lossy = true;
          return "";
        }
        return combine(argument(el, "m:e"), mark);
      }
      case "m:bar":
        return combine(argument(el, "m:e"), prop(el, "m:barPr", "m:pos") === "top" ? "\u0305" : "\u0332");
      case "m:eqArr":
        return el.children
          .filter((part): part is XmlElement => isElement(part) && part.name === "m:e")
          .map((part) => renderChildren(part))
          .join(" \\\\ ");
      case "m:f": {
        const numerator = argument(el, "m:num");
        const denominator = argument(el, "m:den");
        return numerator != null && denominator != null ? `\\frac{${numerator}}{${denominator}}` : "";
      }
      case "m:sSup": {
        const base = argument(el, "m:e");
        const sup = argument(el, "m:sup");
        return base != null && sup != null ? `${base}^{${sup}}` : "";
      }
      case "m:sSub": {
        const base = argument(el, "m:e");
        const sub = argument(el, "m:sub");
        return base != null && sub != null ? `${base}_{${sub}}` : "";
      }
      case "m:sSubSup": {
        const base = argument(el, "m:e");
        const sub = argument(el, "m:sub");
        const sup = argument(el, "m:sup");
        return base != null && sub != null && sup != null ? `${base}_{${sub}}^{${sup}}` : "";
      }
      case "m:d": {
        const dPr = child(el, "m:dPr");
        const beg = dPr ? (child(dPr, "m:begChr")?.attrs["m:val"] ?? "(") : "(";
        const end = dPr ? (child(dPr, "m:endChr")?.attrs["m:val"] ?? ")") : ")";
        const sep = dPr ? (child(dPr, "m:sepChr")?.attrs["m:val"] ?? ",") : ",";
        const parts = el.children
          .filter((part): part is XmlElement => isElement(part) && part.name === "m:e")
          .map((part) => renderChildren(part));
        return parts.length ? `${beg}${parts.join(sep)}${end}` : "";
      }
      default:
        // Properties only affect Word layout. Unknown content-bearing structures must
        // remain unsupported so the review UI can retain the source location.
        if (el.name.endsWith("Pr") || el.name === "m:ctrlPr") return "";
        return "";
    }
  };
  const output = render(node).replace(/\u200b/g, "").trim();
  const hasUnknownContent = (() => {
    const walk = (el: XmlElement): boolean => el.children.some((part) => isElement(part) && !part.name.endsWith("Pr") && (!OMML_SUPPORTED.has(part.name) || walk(part)));
    return walk(node);
  })();
  return output && !hasUnknownContent && !lossy ? output : null;
}

const OMML_SUPPORTED = new Set([
  "m:oMath", "m:oMathPara", "m:e", "m:num", "m:den", "m:sup", "m:sub", "m:r", "m:t", "m:f", "m:sSup", "m:sSub", "m:sSubSup", "m:d",
  "m:rad", "m:deg", "m:nary", "m:func", "m:fName", "m:limLow", "m:limUpp", "m:lim", "m:acc", "m:bar", "m:box", "m:borderBox", "m:eqArr",
]);
const MATH_FUNCTION_WORDS = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "exp", "lim", "max", "min", "det", "mod"]);
const NARY_OPERATORS: Record<string, string> = { "\u2211": "\\sum", "\u220f": "\\prod", "\u222b": "\\int" };
const ACCENT_MARKS: Record<string, string> = {
  "\u0302": "\u0302", "^": "\u0302",
  "\u0304": "\u0304", "\u00af": "\u0304", "\u0305": "\u0305",
  "\u0307": "\u0307", "\u0308": "\u0308",
  "\u0303": "\u0303", "~": "\u0303",
  "\u20d7": "\u20d7", "\u2192": "\u20d7",
};

function descendantsNamed(el: XmlElement, name: string): boolean {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.name === name || descendantsNamed(c, name)) return true;
  }
  return false;
}

function drawingEmbedIds(el: XmlElement): string[] {
  const embeds: string[] = [];
  const walk = (node: XmlElement) => {
    const embed = node.attrs["r:embed"] ?? (node.name === "v:imagedata" ? node.attrs["r:id"] : undefined);
    if (embed) embeds.push(embed);
    for (const childNode of node.children) {
      if (isElement(childNode)) walk(childNode);
    }
  };
  walk(el);
  return embeds;
}

function readTable(el: XmlElement, index: number, styles: Map<string, Style>): TableBlock {
  const rows: RichTableRow[] = [];
  const unsupported: Unsupported[] = [];
  let previousMerges = new Map<number, RichTableCell>();
  for (const row of children(el, "w:tr")) {
    const rowProperties = child(row, "w:trPr");
    const cells: RichTableCell[] = [];
    const nextMerges = new Map<number, RichTableCell>();
    let column = 0;
    for (const cell of children(row, "w:tc")) {
      const properties = child(cell, "w:tcPr");
      const span = Number(val(child(properties, "w:gridSpan")) ?? 1);
      const columns = Number.isInteger(span) && span > 0 && span <= 100 ? span : 1;
      const merge = child(properties, "w:vMerge");
      const runs: Run[] = [];
      const text = children(cell, "w:p").map((paragraph) => {
        runs.length = 0;
        collectRuns(paragraph, {}, styles, runs, unsupported);
        return runs.map((run) => run.equation ? `\\(${run.text}\\)` : run.text).join("");
      }).join("\n").trim();
      const origin = merge && val(merge) !== "restart" ? previousMerges.get(column) : undefined;
      if (origin && origin.columns === columns && !text) {
        origin.rows += 1;
        nextMerges.set(column, origin);
      } else {
        if ((merge && val(merge) !== "restart") || descendantsNamed(cell, "w:tbl") ||
            child(properties, "w:hMerge") || span !== columns) {
          unsupported.push({ kind: "table", detail: "Review nested tables or unsupported cell merges in Word." });
        }
        const item = { text, columns, rows: 1 };
        cells.push(item);
        if (merge && val(merge) === "restart") nextMerges.set(column, item);
      }
      column += columns;
    }
    previousMerges = nextMerges;
    const heading = child(rowProperties, "w:tblHeader");
    rows.push({ heading: Boolean(heading && !["0", "false", "off"].includes(val(heading) ?? "")), cells });
  }
  if (!rows.length) unsupported.push({ kind: "table", detail: "The Word table has no readable rows." });
  return {
    kind: "table", index, text: encodeRichTable(rows), unsupported,
    mediaRefs: unsupported.flatMap((item) => item.embedId ? [{ paragraph: index, embedId: item.embedId }] : []),
  };
}

export type DocxParts = { document: string; styles: string | null; numbering: string | null };

/** Reads body blocks in document order with resolved list labels and run formatting. */
export function readBlocks(parts: DocxParts): Block[] {
  const styles = readStyles(parts.styles);
  const counter = new ListCounter(readNumbering(parts.numbering));
  const body = child(child(parseXml(parts.document), "w:document"), "w:body");
  if (!body) throw new Error("The document has no body.");

  const blocks: Block[] = [];
  let index = 0;
  const visit = (el: XmlElement) => {
    for (const node of el.children) {
      if (!isElement(node)) continue;
      if (node.name === "w:sdt") {
        const content = child(node, "w:sdtContent");
        if (content) visit(content);
        continue;
      }
      if (node.name === "w:tbl") {
        index += 1;
        blocks.push(readTable(node, index, styles));
        continue;
      }
      if (node.name !== "w:p") continue;
      index += 1;
      const pPr = child(node, "w:pPr");
      const styleId = val(child(pPr, "w:pStyle")) ?? null;
      const chain = styleChain(styles, styleId);
      const base: RunProps = { ...(styles.get("#defaults")?.run ?? {}) };
      for (const s of chain) Object.assign(base, s.run);
      const numPr = readNumPr(child(pPr, "w:numPr")) ?? [...chain].reverse().find((s) => s.numPr)?.numPr ?? null;
      const runs: Run[] = [];
      const unsupported: Unsupported[] = [];
      collectRuns(node, base, styles, runs, unsupported);
      const text = runs.map((r) => r.text).join("");
      const mediaRefs: MediaRef[] = unsupported
        .filter((item) => item.embedId && (item.kind === "image" || item.kind === "text_box"))
        .map((item) => ({ paragraph: index, embedId: item.embedId! }));
      const shapePieces = mediaRefs.length ? [] : collectShapePieces(node);
      blocks.push({
        kind: "paragraph",
        index,
        styleId,
        list: numPr ? counter.next(numPr) : null,
        runs,
        text,
        unsupported,
        mediaRefs,
        shapePieces,
      });
    }
  };
  visit(body);
  return blocks;
}

/** Resolves document relationship targets for media embed ids. */
export function resolveDocumentRelationships(relsXml: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!relsXml) return map;
  try {
    const root = child(parseXml(relsXml), "Relationships");
    for (const rel of children(root, "Relationship")) {
      const id = rel.attrs.Id;
      const target = rel.attrs.Target;
      if (id && target && rel.attrs.TargetMode !== "External") map.set(id, target.replace(/^\//, "").replace(/\\/g, "/"));
    }
  } catch {
    return map;
  }
  return map;
}
