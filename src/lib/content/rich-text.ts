import { decodeRichTable, type RichTableRow } from "./rich-table.ts";

/**
 * Lightweight formatting for question content. Parses a small, documented syntax into a tree that is
 * rendered as React elements, so authored text can never inject HTML.
 *
 *   Blank line            new paragraph (single line breaks are kept)
 *   - item / * item       bulleted list
 *   1. item               numbered list
 *   **bold**  *italic*    emphasis (\* for a literal asterisk)
 *   ![alt](eps-asset:path)  authorised import/question figure
 *   \( ... \)             inline maths      \[ ... \]  displayed maths
 *
 * Maths supports x^2, x^{10}, H_2O, a_{n}, \frac{a}{b}, \sqrt{x}, \sqrt[3]{x}, \text{...}, common
 * functions (\sin, \log, ...), symbols (\times, \div, \pm, \leq, \pi, \theta, 90^\circ, ...),
 * \left( \right) brackets and \\ line breaks.
 *
 * Maths that uses anything else (an unknown command such as \overline or \begin{aligned}, or
 * unbalanced braces) is shown exactly as written, in a monospace span, rather than half-rendered.
 */

export type MathNode =
  | { type: "text"; text: string; upright?: boolean }
  | { type: "sup"; nodes: MathNode[] }
  | { type: "sub"; nodes: MathNode[] }
  | { type: "frac"; num: MathNode[]; den: MathNode[] }
  | { type: "sqrt"; nodes: MathNode[]; index?: MathNode[] }
  | { type: "break" };

export type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "u"; children: Inline[] }
  | { type: "break" }
  | { type: "math"; display: boolean; nodes: MathNode[]; raw?: string };

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "math"; nodes: MathNode[]; raw?: string }
  | { type: "figure"; alt: string; src: string }
  | { type: "table"; rows: RichTableRow[] }
  | { type: "table-warning" };

const ESCAPED_STAR = "\uE000";
const MAX_DEPTH = 12;

export const MATH_SYMBOLS: Record<string, string> = {
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  cdot: "·",
  ast: "∗",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  equiv: "≡",
  propto: "∝",
  sim: "∼",
  infty: "∞",
  circ: "°",
  degree: "°",
  angle: "∠",
  triangle: "△",
  parallel: "∥",
  perp: "⊥",
  therefore: "∴",
  because: "∵",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  Leftarrow: "⇐",
  leftrightarrow: "↔",
  Leftrightarrow: "⇔",
  rightleftharpoons: "⇌",
  uparrow: "↑",
  downarrow: "↓",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  varnothing: "∅",
  forall: "∀",
  exists: "∃",
  sum: "∑",
  prod: "∏",
  int: "∫",
  partial: "∂",
  nabla: "∇",
  ldots: "…",
  cdots: "⋯",
  prime: "′",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  Gamma: "Γ",
  delta: "δ",
  Delta: "Δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  Theta: "Θ",
  kappa: "κ",
  lambda: "λ",
  Lambda: "Λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  Pi: "Π",
  rho: "ρ",
  sigma: "σ",
  Sigma: "Σ",
  tau: "τ",
  phi: "φ",
  varphi: "φ",
  Phi: "Φ",
  chi: "χ",
  psi: "ψ",
  Psi: "Ψ",
  omega: "ω",
  Omega: "Ω",
  quad: "\u2003",
  qquad: "\u2003\u2003",
};

const MATH_FUNCTIONS = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "exp", "lim", "max", "min", "det", "mod"]);
const MATH_PUNCTUATION: Record<string, string> = { ",": "\u2009", ";": "\u2005", ":": "\u2005", " ": " ", "{": "{", "}": "}", "%": "%", "$": "$", "#": "#", "&": "&", "_": "_" };
const IGNORED_COMMANDS = new Set(["left", "right", "displaystyle", "big", "Big", "bigg", "Bigg"]);
const STRUCTURE_COMMANDS = new Set(["frac", "dfrac", "tfrac", "sqrt", "text", "mathrm", "operatorname", "textrm"]);

/** True when every command is one this renderer understands and braces balance. */
export function isSupportedMath(source: string): boolean {
  let depth = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "\\") {
      const word = /^[A-Za-z]+/.exec(source.slice(i + 1))?.[0];
      if (word) {
        if (!STRUCTURE_COMMANDS.has(word) && !IGNORED_COMMANDS.has(word) && !MATH_FUNCTIONS.has(word) && MATH_SYMBOLS[word] === undefined) {
          return false;
        }
        i += word.length;
      } else {
        i += 1;
      }
      continue;
    }
    if (ch === "{") depth += 1;
    if (ch === "}") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/* ------------------------------------------------------------------------------------------------ */
/* Maths                                                                                            */
/* ------------------------------------------------------------------------------------------------ */

class MathReader {
  private pos = 0;
  private readonly src: string;

  constructor(src: string) {
    this.src = src;
  }

  parse(depth = 0, closing?: string): MathNode[] {
    const nodes: MathNode[] = [];
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (closing && ch === closing) {
        this.pos += 1;
        return nodes;
      }
      if (ch === "^" || ch === "_") {
        this.pos += 1;
        const atom = this.atom(depth + 1);
        nodes.push(ch === "^" ? { type: "sup", nodes: atom } : { type: "sub", nodes: atom });
        continue;
      }
      nodes.push(...this.single(depth));
    }
    return nodes;
  }

  /** The operand of ^, _, \frac and \sqrt: a {group}, a command, or one character. */
  private atom(depth: number): MathNode[] {
    this.skipSpaces();
    const ch = this.src[this.pos];
    if (ch === undefined) return [];
    if (ch === "{") {
      this.pos += 1;
      return depth > MAX_DEPTH ? this.rawUntil("}") : this.parse(depth, "}");
    }
    if (ch === "\\") return this.command(depth);
    this.pos += 1;
    return [{ type: "text", text: ch }];
  }

  private single(depth: number): MathNode[] {
    const ch = this.src[this.pos];
    if (ch === "{") {
      this.pos += 1;
      return depth > MAX_DEPTH ? this.rawUntil("}") : this.parse(depth + 1, "}");
    }
    if (ch === "}") {
      this.pos += 1;
      return [];
    }
    if (ch === "\\") return this.command(depth);
    const start = this.pos;
    while (this.pos < this.src.length && !"{}\\^_".includes(this.src[this.pos])) this.pos += 1;
    return [{ type: "text", text: this.src.slice(start, this.pos) }];
  }

  private command(depth: number): MathNode[] {
    this.pos += 1; // backslash
    const rest = this.src.slice(this.pos);
    const word = /^[A-Za-z]+/.exec(rest)?.[0];
    if (!word) {
      const ch = this.src[this.pos] ?? "";
      this.pos += ch.length;
      if (ch === "\\") return [{ type: "break" }];
      return [{ type: "text", text: MATH_PUNCTUATION[ch] ?? ch, upright: true }];
    }
    this.pos += word.length;

    if (word === "frac" || word === "dfrac" || word === "tfrac") {
      const num = this.atom(depth + 1);
      const den = this.atom(depth + 1);
      return [{ type: "frac", num, den }];
    }
    if (word === "sqrt") {
      this.skipSpaces();
      let index: MathNode[] | undefined;
      if (this.src[this.pos] === "[") {
        this.pos += 1;
        index = this.parseUntilBracket(depth + 1);
      }
      return [{ type: "sqrt", nodes: this.atom(depth + 1), ...(index ? { index } : {}) }];
    }
    if (word === "text" || word === "mathrm" || word === "operatorname" || word === "textrm") {
      this.skipSpaces();
      if (this.src[this.pos] !== "{") return [{ type: "text", text: `\\${word}`, upright: true }];
      this.pos += 1;
      return this.rawUntil("}").map((node) => ({ ...node, upright: true }));
    }
    if (IGNORED_COMMANDS.has(word)) {
      if ((word === "left" || word === "right") && this.src[this.pos] === ".") this.pos += 1;
      return [];
    }
    if (MATH_FUNCTIONS.has(word)) return [{ type: "text", text: word, upright: true }];
    const symbol = MATH_SYMBOLS[word];
    if (symbol !== undefined) return [{ type: "text", text: symbol, upright: true }];
    return [{ type: "text", text: `\\${word}`, upright: true }];
  }

  private parseUntilBracket(depth: number): MathNode[] {
    const end = this.src.indexOf("]", this.pos);
    if (end < 0) return [];
    const inner = new MathReader(this.src.slice(this.pos, end)).parse(depth);
    this.pos = end + 1;
    return inner;
  }

  private rawUntil(closing: string): MathNode[] {
    let level = 0;
    const start = this.pos;
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === "{") level += 1;
      if (ch === closing) {
        if (level === 0) break;
        level -= 1;
      }
      this.pos += 1;
    }
    const text = this.src.slice(start, this.pos);
    this.pos += 1;
    return text ? [{ type: "text", text }] : [];
  }

  private skipSpaces() {
    while (this.src[this.pos] === " ") this.pos += 1;
  }
}

export function parseMath(source: string): MathNode[] {
  return mergeText(new MathReader(source).parse());
}

function mergeText(nodes: MathNode[]): MathNode[] {
  const out: MathNode[] = [];
  for (const node of nodes) {
    const last = out[out.length - 1];
    if (node.type === "text" && last?.type === "text" && Boolean(last.upright) === Boolean(node.upright)) {
      out[out.length - 1] = { ...last, text: last.text + node.text };
    } else if (node.type === "text" && node.text === "") {
      continue;
    } else if (node.type === "sup" || node.type === "sub") {
      out.push({ ...node, nodes: mergeText(node.nodes) });
    } else if (node.type === "frac") {
      out.push({ type: "frac", num: mergeText(node.num), den: mergeText(node.den) });
    } else if (node.type === "sqrt") {
      out.push({ type: "sqrt", nodes: mergeText(node.nodes), ...(node.index ? { index: mergeText(node.index) } : {}) });
    } else {
      out.push(node);
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------ */
/* Inline text                                                                                      */
/* ------------------------------------------------------------------------------------------------ */

/** Emphasis markers never sit between letters or digits, so 2*3*4 and a*b*c stay literal. */
const EMPHASIS = /(?<![A-Za-z0-9])(?:\*\*(?=\S)([\s\S]*?\S)\*\*|\+\+(?=\S)([\s\S]*?\S)\+\+|\*(?=[^\s*])([\s\S]*?[^\s*])\*)(?![A-Za-z0-9])/;

function mathInline(inner: string, display: boolean): Inline {
  return isSupportedMath(inner)
    ? { type: "math", display, nodes: parseMath(inner) }
    : { type: "math", display, nodes: [], raw: inner.trim() };
}

function parseEmphasis(text: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let rest = text;
  while (rest) {
    const match = depth < 4 ? EMPHASIS.exec(rest) : null;
    if (!match) {
      out.push(...textWithBreaks(rest));
      break;
    }
    if (match.index > 0) out.push(...textWithBreaks(rest.slice(0, match.index)));
    if (match[1] !== undefined) {
      out.push({ type: "strong", children: parseEmphasis(match[1], depth + 1) });
    } else if (match[2] !== undefined) {
      out.push({ type: "u", children: parseEmphasis(match[2], depth + 1) });
    } else {
      out.push({ type: "em", children: parseEmphasis(match[3], depth + 1) });
    }
    rest = rest.slice(match.index + match[0].length);
  }
  return out;
}

function textWithBreaks(text: string): Inline[] {
  const out: Inline[] = [];
  text.split("\n").forEach((line, index) => {
    if (index > 0) out.push({ type: "break" });
    if (line) out.push({ type: "text", text: line.replaceAll(ESCAPED_STAR, "*") });
  });
  return out;
}

/** Inline content: text with emphasis and line breaks, plus \( \) and \[ \] maths. */
export function parseInline(source: string): Inline[] {
  const text = source.replaceAll("\\*", ESCAPED_STAR);
  const out: Inline[] = [];
  let pos = 0;
  let plainStart = 0;
  while (pos < text.length) {
    const open = text.slice(pos, pos + 2);
    if (open === "\\(" || open === "\\[") {
      const close = open === "\\(" ? "\\)" : "\\]";
      const end = text.indexOf(close, pos + 2);
      if (end > pos) {
        if (pos > plainStart) out.push(...parseEmphasis(text.slice(plainStart, pos)));
        const inner = text.slice(pos + 2, end).replaceAll(ESCAPED_STAR, "\\*");
        out.push(mathInline(inner, open === "\\["));
        pos = end + 2;
        plainStart = pos;
        continue;
      }
    }
    pos += 1;
  }
  if (plainStart < text.length) out.push(...parseEmphasis(text.slice(plainStart)));
  return out;
}

/* ------------------------------------------------------------------------------------------------ */
/* Blocks                                                                                           */
/* ------------------------------------------------------------------------------------------------ */

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const FIGURE = /^!\[([^\]]*)\]\((eps-asset:[^)\s]+)\)$/;

/** Keep a repeated asset beside the first question that references it on this page. */
export function deduplicatePageFigures(prompts: readonly string[]): string[] {
  const previousQuestions = new Set<string>();
  return prompts.map((prompt) => {
    const currentQuestion = new Set<string>();
    const lines = prompt.split(/\r\n?|\n/).filter((line) => {
      const source = FIGURE.exec(line.trim())?.[2];
      if (!source) return true;
      currentQuestion.add(source);
      return !previousQuestions.has(source);
    });
    for (const source of currentQuestion) previousQuestions.add(source);
    return lines.join("\n");
  });
}

const STANDALONE_BOLD_HEADING = /^\*\*[^*\n]+\*\*$/;

/**
 * Show shared leading section headings, directions and passages once per section on a page,
 * while keeping them available when a student starts on a later page or opens one question alone.
 */
export function deduplicatePageContext(prompts: readonly string[]): string[] {
  let previousBlocks: string[] = [];
  return prompts.map((prompt) => {
    const blocks = prompt
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean);
    if (blocks.length <= 1 || !STANDALONE_BOLD_HEADING.test(blocks[0])) {
      previousBlocks = blocks;
      return prompt;
    }
    let sharedPrefix = 0;
    const maxPrefix = Math.min(blocks.length - 1, previousBlocks.length - 1);
    while (sharedPrefix < maxPrefix && blocks[sharedPrefix] === previousBlocks[sharedPrefix]) {
      sharedPrefix += 1;
    }
    previousBlocks = blocks;
    return sharedPrefix > 0 ? blocks.slice(sharedPrefix).join("\n\n") : prompt;
  });
}

export function parseRichText(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n")) });
    paragraph = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: "list", ordered: list.ordered, start: list.start, items: list.items.map(parseInline) });
    list = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    if (trimmed.startsWith(":::eps-table ")) {
      flushParagraph();
      flushList();
      const table = decodeRichTable(trimmed);
      blocks.push(table ? { type: "table", rows: table } : { type: "table-warning" });
      continue;
    }

    const figure = FIGURE.exec(trimmed);
    if (figure) {
      flushParagraph();
      flushList();
      blocks.push({ type: "figure", alt: figure[1], src: figure[2] });
      continue;
    }

    if (trimmed.startsWith("\\[")) {
      const collected: string[] = [];
      let j = i;
      let closed = false;
      for (; j < lines.length; j += 1) {
        collected.push(lines[j]);
        if (collected.join("\n").trim().slice(2).includes("\\]")) {
          closed = true;
          break;
        }
      }
      const joined = collected.join("\n").trim();
      if (closed && joined.endsWith("\\]")) {
        flushParagraph();
        flushList();
        const inner = joined.slice(2, -2).trim();
        blocks.push(isSupportedMath(inner) ? { type: "math", nodes: parseMath(inner) } : { type: "math", nodes: [], raw: inner });
        i = j;
        continue;
      }
    }

    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) {
        flushParagraph();
        flushList();
        list = { ordered, start: numbered ? Number(numbered[1]) : 1, items: [] };
      }
      list.items.push(bullet ? bullet[1] : numbered![2]);
      continue;
    }

    if (list && /^\s{2,}/.test(line)) {
      list.items[list.items.length - 1] += `\n${trimmed}`;
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return blocks;
}

/* ------------------------------------------------------------------------------------------------ */
/* Plain text (list previews, search snippets)                                                      */
/* ------------------------------------------------------------------------------------------------ */

const SUPERSCRIPT: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "−": "⁻" };
const SUBSCRIPT: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉" };

const ROOT_SIGNS: Record<string, string> = { "3": "∛", "4": "∜" };

function mathPlain(nodes: MathNode[]): string {
  let out = "";
  for (const node of nodes) {
    const piece = mathPlainNode(node);
    // A mixed number keeps its gap: 2\frac{1}{2} reads "2 1/2", never "21/2".
    out += node.type === "frac" && /\d$/.test(out) ? ` ${piece}` : piece;
  }
  return out;
}

function mathPlainNode(node: MathNode): string {
  switch (node.type) {
    case "text":
      return node.text;
    case "sup": {
      const inner = mathPlain(node.nodes);
      if (inner === "°") return inner;
      if (/^[-−]?\d+$/.test(inner)) return [...inner].map((ch) => SUPERSCRIPT[ch] ?? ch).join("");
      return `^${inner.length > 1 ? `(${inner})` : inner}`;
    }
    case "sub": {
      const inner = mathPlain(node.nodes);
      if (/^\d+$/.test(inner)) return [...inner].map((ch) => SUBSCRIPT[ch] ?? ch).join("");
      return `_${inner.length > 1 ? `(${inner})` : inner}`;
    }
    case "frac":
      return `${wrap(mathPlain(node.num))}/${wrap(mathPlain(node.den))}`;
    case "sqrt": {
      const radicand = wrap(mathPlain(node.nodes));
      if (!node.index) return `√${radicand}`;
      const index = mathPlain(node.index);
      if (ROOT_SIGNS[index]) return `${ROOT_SIGNS[index]}${radicand}`;
      return `root${wrap(index, true)}${radicand}`;
    }
    case "break":
      return "; ";
  }
}

function wrap(value: string, always = false) {
  return always || !/^[\w.]+$/.test(value) ? `(${value})` : value;
}

function inlinePlain(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return node.text;
        case "strong":
        case "em":
        case "u":
          return inlinePlain(node.children);
        case "break":
          return " ";
        case "math":
          return node.raw ?? mathPlain(node.nodes);
      }
    })
    .join("");
}

export function richTextToPlain(source: string): string {
  return parseRichText(source)
    .map((block) => {
      if (block.type === "paragraph") return inlinePlain(block.children);
      if (block.type === "math") return block.raw ?? mathPlain(block.nodes);
      if (block.type === "figure") return block.alt || "Figure";
      if (block.type === "table") return block.rows.flatMap((row) => row.cells.map((cell) => inlinePlain(parseInline(cell.text)))).join(" ");
      if (block.type === "table-warning") return "";
      return block.items.map((item, index) => `${block.ordered ? `${block.start + index}.` : "•"} ${inlinePlain(item)}`).join(" ");
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function plainPreview(source: string, max = 160): string {
  const plain = richTextToPlain(source);
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}
