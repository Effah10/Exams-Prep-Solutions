/**
 * Small non-validating XML reader for Office Open XML parts. It never resolves external entities:
 * any DOCTYPE is rejected outright.
 */
export type XmlElement = {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
};

export type XmlNode = XmlElement | string;

export class XmlError extends Error {}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, ref: string) => {
    if (ref.startsWith("#x")) return String.fromCodePoint(parseInt(ref.slice(2), 16));
    if (ref.startsWith("#")) return String.fromCodePoint(parseInt(ref.slice(1), 10));
    return NAMED[ref] ?? whole;
  });
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g;

export function parseXml(source: string, maxDepth = 256): XmlElement {
  const root: XmlElement = { name: "#document", attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  let i = 0;
  const n = source.length;

  while (i < n) {
    const lt = source.indexOf("<", i);
    if (lt < 0) {
      const text = source.slice(i);
      if (text.trim()) stack[stack.length - 1].children.push(decode(text));
      break;
    }
    if (lt > i) stack[stack.length - 1].children.push(decode(source.slice(i, lt)));

    if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt);
      if (end < 0) throw new XmlError("Unterminated processing instruction.");
      i = end + 2;
    } else if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt);
      if (end < 0) throw new XmlError("Unterminated comment.");
      i = end + 3;
    } else if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt);
      if (end < 0) throw new XmlError("Unterminated CDATA section.");
      stack[stack.length - 1].children.push(source.slice(lt + 9, end));
      i = end + 3;
    } else if (source.startsWith("<!", lt)) {
      throw new XmlError("Document type declarations are not allowed.");
    } else if (source.startsWith("</", lt)) {
      const end = source.indexOf(">", lt);
      if (end < 0) throw new XmlError("Unterminated closing tag.");
      const name = source.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name || stack.length === 0) throw new XmlError(`Mismatched closing tag </${name}>.`);
      i = end + 1;
    } else {
      let end = lt + 1;
      let quote = "";
      while (end < n) {
        const ch = source[end];
        if (quote) {
          if (ch === quote) quote = "";
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === ">") {
          break;
        }
        end += 1;
      }
      if (end >= n) throw new XmlError("Unterminated tag.");
      const selfClosing = source[end - 1] === "/";
      const body = source.slice(lt + 1, selfClosing ? end - 1 : end);
      const nameMatch = /^[^\s/>]+/.exec(body);
      if (!nameMatch) throw new XmlError("Tag without a name.");
      const element: XmlElement = { name: nameMatch[0], attrs: {}, children: [] };
      ATTR.lastIndex = nameMatch[0].length;
      let m: RegExpExecArray | null;
      while ((m = ATTR.exec(body))) element.attrs[m[1]] = decode(m[3] ?? m[4] ?? "");
      stack[stack.length - 1].children.push(element);
      if (!selfClosing) {
        stack.push(element);
        if (stack.length > maxDepth) throw new XmlError("The document is nested too deeply.");
      }
      i = end + 1;
    }
  }

  if (stack.length !== 1) throw new XmlError("The document ended before all tags were closed.");
  return root;
}

export const isElement = (node: XmlNode | undefined): node is XmlElement => typeof node === "object" && node !== null;

export function child(el: XmlElement | undefined, name: string): XmlElement | undefined {
  return el?.children.find((c): c is XmlElement => isElement(c) && c.name === name);
}

export function children(el: XmlElement | undefined, name?: string): XmlElement[] {
  if (!el) return [];
  return el.children.filter((c): c is XmlElement => isElement(c) && (name === undefined || c.name === name));
}

/** Depth-first search for descendants with the given name. */
export function descendants(el: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}
