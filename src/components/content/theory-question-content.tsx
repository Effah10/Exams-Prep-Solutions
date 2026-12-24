import type { ReactNode } from "react";

import { RichContent } from "@/components/content/rich-content";
import { theoryDisplayStem, theoryPartPrompt } from "@/lib/content/theory-display";

/**
 * One renderer for theory questions on every surface: import review, admin preview,
 * student exam, results and marking. Surfaces supply their own styling and answer slot;
 * the display rules (each label and prompt once, no raw body above the tree) live here.
 */
export type TheoryContentNode = {
  key: string;
  parentKey: string | null;
  label: string | null;
  prompt: string | null;
  marks?: number | null;
  answerable?: boolean;
  depth?: number;
  displayOrder?: number;
};

type ResolveAssetUrl = (src: string) => string | null | undefined;

function childrenOf<T extends TheoryContentNode>(nodes: T[], parentKey: string | null): T[] {
  return nodes
    .filter((node) => (node.parentKey ?? null) === parentKey)
    .sort((left, right) => (left.displayOrder ?? 0) - (right.displayOrder ?? 0) || left.key.localeCompare(right.key));
}

export function TheoryStem({
  stem,
  nodes,
  className,
  resolveAssetUrl,
}: {
  stem: string | null | undefined;
  nodes: TheoryContentNode[];
  className?: string;
  resolveAssetUrl?: ResolveAssetUrl;
}) {
  const shown = theoryDisplayStem(stem, nodes.filter((node) => node.key));
  if (!shown.stem.trim()) return null;
  return (
    <div data-stem-issue={shown.issue ?? undefined}>
      <RichContent source={shown.stem} className={className} resolveAssetUrl={resolveAssetUrl} />
    </div>
  );
}

export function TheoryPartTree<T extends TheoryContentNode>({
  nodes,
  classNames = {},
  resolveAssetUrl,
  labelText = (node) => (node.label ? `(${node.label})` : null),
  renderAnswer,
}: {
  nodes: T[];
  classNames?: { tree?: string; part?: string; label?: string; prompt?: string };
  resolveAssetUrl?: ResolveAssetUrl;
  labelText?: (node: T) => ReactNode;
  /** Answer field, response or marking control for a node; called for every node. */
  renderAnswer?: (node: T) => ReactNode;
}) {
  const render = (node: T): ReactNode => {
    const label = node.label ? labelText(node) : null;
    // The question-level node ("" key) shares its text with the stem shown above the tree.
    const prompt = node.key ? theoryPartPrompt(node.label, node.prompt) : "";
    return (
      <div
        key={node.key || "question"}
        className={classNames.part}
        data-depth={(node.depth ?? 1) > 1 ? node.depth : undefined}
        data-part-key={node.key || undefined}
      >
        {label ? <p className={classNames.label}>{label}</p> : null}
        {prompt ? <RichContent source={prompt} className={classNames.prompt} resolveAssetUrl={resolveAssetUrl} /> : null}
        {renderAnswer?.(node)}
        {childrenOf(nodes, node.key).map(render)}
      </div>
    );
  };
  return <div className={classNames.tree}>{childrenOf(nodes, null).map(render)}</div>;
}
