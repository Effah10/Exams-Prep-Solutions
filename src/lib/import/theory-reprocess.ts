import type { ExtractedTheoryQuestion } from "@/lib/import/docx/theory";
import type { ImportWorkingAsset } from "@/lib/import/batch-rules";
import { assetMarker, withAssetMarkers } from "@/lib/import/import-asset-recovery";
import type { TheoryStageItem, TheoryWorkingTree } from "@/lib/import/theory-stage";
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
  const tree = theoryTreeFromQuestion(question) as TheoryWorkingTree;
  const questionAssets = assets.filter((asset) => asset.role === "question" || asset.role === "shared");
  const explanationAssets = assets.filter((asset) => asset.role === "explanation");
  tree.prompt = withAssetMarkers(tree.prompt, questionAssets, ["question", "shared"]);
  if (tree.suggestion && explanationAssets.length) {
    const markers = explanationAssets.map((asset) => assetMarker(asset)).filter(Boolean);
    if (markers.length) {
      tree.suggestion = {
        blocks: [...tree.suggestion.blocks, ...markers.map((text) => ({ text }))],
      };
    }
  }
  if (assets.length) tree.assets = assets;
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
  const warnings = theoryWarningsAfterAssets(
    [
      ...question.warnings.map((warning) => ({
        code: warning.code,
        severity: warning.severity,
        message: warning.message,
        paragraphs: warning.paragraphs,
      })),
      ...item.warnings.filter((warning) => warning.code.startsWith("missing_")),
    ],
    assets,
  );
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
