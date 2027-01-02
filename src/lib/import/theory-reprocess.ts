import type { ExtractedTheoryQuestion } from "@/lib/import/docx/theory";
import type { ImportWorkingAsset } from "@/lib/import/batch-rules";
import { assetMarker } from "@/lib/import/import-asset-recovery";
import type { TheoryStageItem, TheoryWorkingTree } from "@/lib/import/theory-stage";
import { withPrintedMarks } from "@/lib/import/printed-marks";
import { theoryTreeFromQuestion } from "@/lib/import/theory-stage";

export type TheoryReprocessPreview = {
  add: number;
  updateWorking: number;
  keepEdits: number;
  skipSavedProtected: number;
  unchanged: number;
  ambiguous: boolean;
  fingerprint: string | null;
  canApply: boolean;
};

export function mapTheoryReprocessPreview(raw: Record<string, unknown>): TheoryReprocessPreview {
  return {
    add: Number(raw.add) || 0,
    updateWorking: Number(raw.updateWorking) || 0,
    keepEdits: Number(raw.keepEdits) || 0,
    skipSavedProtected: Number(raw.skipSavedProtected) || 0,
    unchanged: Number(raw.unchanged) || 0,
    ambiguous: Boolean(raw.ambiguous),
    fingerprint: raw.fingerprint == null ? null : String(raw.fingerprint),
    canApply: Boolean(raw.canApply),
  };
}

/** Inject recoverable figures into prompt (question) and suggestion blocks (explanation). */
export function theoryTreeWithAssets(
  question: ExtractedTheoryQuestion,
  assets: ImportWorkingAsset[],
): TheoryWorkingTree {
  const tree = withPrintedMarks(theoryTreeFromQuestion(question), null) as TheoryWorkingTree;
  const placed = new Set<string>();
  const attach = (node: Pick<TheoryWorkingTree, "prompt" | "parts" | "suggestion">,
    source: Pick<ExtractedTheoryQuestion, "promptParagraphs" | "parts" | "suggestedAnswer">) => {
    source.parts.forEach((part, index) => attach(node.parts[index], part));
    const append = (role: "question" | "explanation", paragraphs: number[]) => assets
      .filter((asset) => !placed.has(asset.id) && asset.role === role && paragraphs.includes(asset.paragraph))
      .sort((left, right) => left.paragraph - right.paragraph)
      .flatMap((asset) => {
        const marker = assetMarker(asset);
        if (!marker) return [];
        placed.add(asset.id);
        return [marker];
      });
    const promptFigures = append("question", source.promptParagraphs);
    if (promptFigures.length) node.prompt = [node.prompt, ...promptFigures].filter(Boolean).join("\n\n");
    const answer = source.suggestedAnswer;
    if (answer) {
      const blocks = [answer.heading, ...answer.blocks].flatMap((block) => block ? [
        ...(block.text.trim() ? [{ text: block.text.trim() }] : []),
        ...append("explanation", [block.paragraph]).map((text) => ({ text })),
      ] : []);
      if (blocks.length) node.suggestion = { blocks };
    }
  };
  attach(tree, question);
  const attached = assets.filter((asset) => placed.has(asset.id));
  if (attached.length) tree.assets = attached;
  tree.approvals = {};
  tree.rubric = [];
  tree.rubricApproval = null;
  return tree;
}

/** Strip recoverable unsupported_content when every flagged paragraph has a recovered asset. */
export function theoryWarningsAfterAssets(
  warnings: { code: string; severity: string; message?: string; paragraphs?: number[] }[],
  assets: ImportWorkingAsset[],
) {
  const recovered = new Set(assets.filter((asset) => asset.recovered && asset.storagePath).map((asset) => asset.paragraph));
  return warnings.filter((warning) => {
    if (warning.code !== "unsupported_content") return true;
    const paras = warning.paragraphs ?? [];
    if (!paras.length) return true;
    return !paras.every((paragraph) => recovered.has(paragraph));
  });
}

export type TheoryReprocessStageItem = TheoryStageItem & { working?: TheoryWorkingTree };

export function enrichTheoryStageItem(
  item: TheoryStageItem,
  question: ExtractedTheoryQuestion | undefined,
  assets: ImportWorkingAsset[],
): TheoryReprocessStageItem {
  if (!question || !assets.length) {
    return { ...item, working: { ...item.extracted, approvals: {}, rubric: [], rubricApproval: null } };
  }
  const working = theoryTreeWithAssets(question, assets);
  const attached = new Set((working.assets ?? []).map((asset) => asset.id));
  const unresolved = new Set((question.assets ?? []).filter((asset) => !attached.has(asset.key)).map((asset) => asset.paragraph));
  const warnings = [
    ...question.warnings.filter((warning) => warning.code !== "unsupported_content" ||
      !warning.paragraphs?.length || warning.paragraphs.some((paragraph) =>
        unresolved.has(paragraph) || !(working.assets ?? []).some((asset) => asset.paragraph === paragraph)) ||
      !/^Recover or replace the embedded figures at paragraph \d+\.$/.test(warning.message)),
    ...item.warnings.filter((warning) => warning.code.startsWith("missing_")),
  ];
  return {
    ...item,
    extracted: {
      prompt: working.prompt,
      sourceLabel: working.sourceLabel,
      section: working.section,
      totalMarks: working.totalMarks ?? null,
      parts: working.parts,
      ...(working.suggestion ? { suggestion: working.suggestion } : {}),
    },
    working,
    warnings,
  };
}
