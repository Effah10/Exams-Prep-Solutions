import "server-only";

import type { ExtractedQuestion } from "@/lib/import/docx/extract";
import { extractPaperDocx, recoverDocxAssets } from "@/lib/import/docx";
import type { ImportWorkingAsset } from "@/lib/import/batch-rules";
import { downloadImportSource, importAssetObjectPath, signImportAsset, uploadImportAsset } from "@/lib/import/import-storage";

export function assetMarker(asset: Pick<ImportWorkingAsset, "alt" | "storagePath">) {
  if (!asset.storagePath) return "";
  return `![${asset.alt || "Figure"}](eps-asset:${asset.storagePath})`;
}

export function withAssetMarkers(text: string, assets: ImportWorkingAsset[], roles: ImportWorkingAsset["role"][]) {
  const markers = assets
    .filter((asset) => roles.includes(asset.role) && asset.storagePath)
    .map((asset) => assetMarker(asset))
    .filter(Boolean);
  if (!markers.length) return text;
  const without = text
    .split(/\n+/)
    .filter((line) => !/^!\[[^\]]*\]\(eps-asset:[^)]+\)$/.test(line.trim()))
    .join("\n\n")
    .trim();
  return [without, ...markers].filter(Boolean).join("\n\n");
}

export async function materializeDocxAssets(input: {
  batchId: string;
  storagePath: string;
  items: {
    id: string;
    sourceNumber: number | null;
    sequence: number;
    working: { questionText: string; explanation: string | null; assets?: ImportWorkingAsset[] };
    warnings: { code: string; severity: string; message?: string; paragraphs?: number[] }[];
    resolvedWarnings: string[];
  }[];
}) {
  const bytes = await downloadImportSource(input.storagePath);
  const recovered = recoverDocxAssets(bytes);
  const paper = extractPaperDocx(bytes);
  if (recovered.status === "rejected") throw new Error(recovered.code);
  if (paper.status === "rejected") throw new Error(paper.code);

  const byNumber = new Map<number, ExtractedQuestion>();
  for (const section of paper.result.sections) {
    if (section.kind !== "objective") continue;
    for (const question of section.extraction.questions) {
      if (question.sourceNumber != null) byNumber.set(question.sourceNumber, question);
    }
  }

  const bytesByKey = new Map(recovered.assets.map((asset) => [asset.key, asset]));
  const signed: Record<string, string> = {};
  const updates: {
    itemId: string;
    working: { questionText: string; explanation: string | null; assets: ImportWorkingAsset[] };
    warnings: (typeof input.items)[number]["warnings"];
    resolvedWarnings: string[];
  }[] = [];

  for (const item of input.items) {
    const extracted = item.sourceNumber != null ? byNumber.get(item.sourceNumber) : undefined;
    if (!extracted) continue;
    const assets: ImportWorkingAsset[] = [];
    for (const asset of (extracted.assets ?? []).filter((row) => row.recoverable)) {
      const blob = bytesByKey.get(asset.key);
      if (!blob) continue;
      let mime = asset.mime;
      let payload = blob.bytes;
      if (mime === "image/svg+xml") {
        const { rasterizeSvgToPng } = await import("@/lib/import/docx/rasterize-svg");
        payload = await rasterizeSvgToPng(payload);
        mime = "image/png";
      }
      const objectPath = importAssetObjectPath(input.batchId, item.id, asset.key, mime);
      await uploadImportAsset(objectPath, payload, mime);
      signed[objectPath] = await signImportAsset(objectPath);
      assets.push({
        id: asset.key,
        paragraph: asset.paragraph,
        role: asset.role,
        alt: asset.alt,
        mime,
        sourcePath: asset.path,
        storagePath: objectPath,
        recovered: true,
      });
    }
    const nextWorking = {
      questionText: withAssetMarkers(
        item.working.questionText.includes("Use the diagram below to answer question")
          ? item.working.questionText
          : extracted.questionText.includes("Use the diagram below to answer question")
            ? extracted.questionText
            : item.working.questionText,
        assets,
        ["question", "shared"],
      ),
      explanation: withAssetMarkers(
        stripBridgeFromExplanation(item.working.explanation ?? extracted.explanation ?? ""),
        assets,
        ["explanation"],
      ) || null,
      assets: mergeAssets(item.working.assets ?? [], assets),
    };
    const recoveredParas = new Set<number>();
    for (const asset of extracted.assets ?? []) {
      if (!asset.recoverable) continue;
      for (const paragraph of asset.sourceParagraphs ?? [asset.paragraph]) recoveredParas.add(paragraph);
    }
    for (const asset of assets) recoveredParas.add(asset.paragraph);
    for (const other of byNumber.values()) {
      if (other.sourceNumber === item.sourceNumber) continue;
      for (const asset of other.assets ?? []) {
        if (!asset.recoverable) continue;
        for (const paragraph of asset.sourceParagraphs ?? [asset.paragraph]) recoveredParas.add(paragraph);
      }
    }
    const warnings = item.warnings.filter((warning) => {
      if (warning.code !== "unsupported_content") return true;
      const paras = warning.paragraphs ?? [];
      if (!paras.length) return true;
      return !paras.every((paragraph) => recoveredParas.has(paragraph));
    });
    updates.push({
      itemId: item.id,
      working: nextWorking,
      warnings,
      resolvedWarnings: [
        ...new Set([
          ...item.resolvedWarnings,
          ...[...recoveredParas].map((paragraph) => `unsupported_content:${paragraph}`),
        ]),
      ],
    });
  }

  return { updates, signed };
}

function stripBridgeFromExplanation(text: string) {
  return text
    .split(/\n+/)
    .filter((line) => !/Use the diagram below to answer question\s+\d+/i.test(line.trim()))
    .join("\n\n")
    .trim();
}

function mergeAssets(existing: ImportWorkingAsset[], recovered: ImportWorkingAsset[]) {
  const byId = new Map(existing.map((asset) => [asset.id, asset]));
  for (const asset of recovered) {
    const prior = byId.get(asset.id);
    if (prior?.staffReplacement && prior.storagePath) {
      byId.set(asset.id, prior);
      continue;
    }
    byId.set(asset.id, asset);
  }
  return [...byId.values()];
}
