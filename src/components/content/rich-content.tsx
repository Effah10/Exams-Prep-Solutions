import { Fragment, type ReactNode } from "react";

import { parseInline, parseRichText, type Inline, type MathNode } from "@/lib/content/rich-text";
import { cn } from "@/utils/cn";
import styles from "@/components/content/rich-content.module.css";

/** Renders question content written in the lightweight syntax from `rich-text.ts`, as React elements only. */
export function RichContent({
  source,
  className,
  resolveAssetUrl,
}: {
  source: string;
  className?: string;
  /** Maps `eps-asset:…` figure sources to a browser-loadable URL. */
  resolveAssetUrl?: (src: string) => string | null | undefined;
}) {
  const blocks = parseRichText(source);
  return (
    <div className={cn(styles.rich, className)}>
      {blocks.map((block, index) => {
        if (block.type === "paragraph") return <p key={index}>{renderInline(block.children)}</p>;
        if (block.type === "math") {
          return (
            <div key={index} className={styles.displayMath}>
              {block.raw !== undefined ? <RawMath source={block.raw} /> : <MathSpan nodes={block.nodes} />}
            </div>
          );
        }
        if (block.type === "figure") {
          const href = resolveAssetUrl?.(block.src) ?? (block.src.startsWith("eps-asset:") ? null : block.src);
          if (!href) {
            return (
              <p key={index} className={styles.figureMissing}>
                {block.alt || "Figure"}
              </p>
            );
          }
          return (
            <figure key={index} className={styles.figure}>
              {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URLs are runtime-only */}
              <img src={href} alt={block.alt} />
              {block.alt ? <figcaption>{block.alt}</figcaption> : null}
            </figure>
          );
        }
        if (block.type === "table-warning") {
          return (
            <p key={index} className={styles.tableWarning} role="status">
              This table could not be displayed. The rest of the question is unchanged.
            </p>
          );
        }
        if (block.type === "table") {
          return (
            <div key={index} className={styles.tableScroll} tabIndex={0} role="region" aria-label="Table">
              <table>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {row.cells.map((cell, cellIndex) => {
                        const Cell = row.heading ? "th" : "td";
                        return <Cell key={cellIndex} colSpan={cell.columns} rowSpan={cell.rows}>{renderInline(parseInline(cell.text))}</Cell>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        const items = block.items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item)}</li>);
        return block.ordered ? (
          <ol key={index} start={block.start === 1 ? undefined : block.start}>
            {items}
          </ol>
        ) : (
          <ul key={index}>{items}</ul>
        );
      })}
    </div>
  );
}

/** Single-line contexts such as answer options: emphasis, maths and line breaks, no block structure. */
export function RichInline({ source, className }: { source: string; className?: string }) {
  return <span className={cn(styles.inline, className)}>{renderInline(parseInline(source))}</span>;
}

function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return <Fragment key={index}>{node.text}</Fragment>;
      case "break":
        return <br key={index} />;
      case "strong":
        return <strong key={index}>{renderInline(node.children)}</strong>;
      case "em":
        return <em key={index}>{renderInline(node.children)}</em>;
      case "u":
        return <u key={index}>{renderInline(node.children)}</u>;
      case "math": {
        const content = node.raw !== undefined ? <RawMath source={node.raw} /> : <MathSpan nodes={node.nodes} />;
        return node.display ? (
          <span key={index} className={styles.displayMath}>
            {content}
          </span>
        ) : (
          <Fragment key={index}>{content}</Fragment>
        );
      }
    }
  });
}

function MathSpan({ nodes }: { nodes: MathNode[] }) {
  return <span className={styles.math}>{renderMath(nodes)}</span>;
}

/** Notation the renderer does not understand, shown exactly as the author typed it. */
function RawMath({ source }: { source: string }) {
  return (
    <code className={styles.mathRaw} data-unsupported-math="">
      {source}
    </code>
  );
}

function srGroup(nodes: MathNode[], content: ReactNode) {
  const simple = nodes.length === 1 && nodes[0].type === "text" && /^[\w.]+$/.test(nodes[0].text);
  return simple ? (
    content
  ) : (
    <>
      <span className="sr-only">(</span>
      {content}
      <span className="sr-only">)</span>
    </>
  );
}

function renderMath(nodes: MathNode[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text":
        return node.upright ? <Fragment key={index}>{node.text}</Fragment> : <Fragment key={index}>{italicLetters(node.text)}</Fragment>;
      case "sup":
        return <sup key={index}>{renderMath(node.nodes)}</sup>;
      case "sub":
        return <sub key={index}>{renderMath(node.nodes)}</sub>;
      case "frac":
        return (
          <span key={index} className={styles.frac}>
            <span className={styles.num}>{srGroup(node.num, renderMath(node.num))}</span>
            <span className="sr-only"> / </span>
            <span className={styles.den}>{srGroup(node.den, renderMath(node.den))}</span>
          </span>
        );
      case "break":
        return <br key={index} />;
      case "sqrt":
        return (
          <span key={index} className={styles.sqrt}>
            {node.index ? <sup className={styles.rootIndex}>{renderMath(node.index)}</sup> : null}
            <span aria-hidden="true">√</span>
            <span className="sr-only">(</span>
            <span className={styles.radicand}>{renderMath(node.nodes)}</span>
            <span className="sr-only">)</span>
          </span>
        );
    }
  });
}

function italicLetters(text: string): ReactNode {
  return text.replace(/-/g, "−").split(/([A-Za-z]+)/).map((part, index) =>
    /^[A-Za-z]+$/.test(part) ? (
      <i key={index} className={styles.variable}>
        {part}
      </i>
    ) : (
      part
    ),
  );
}
