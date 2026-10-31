/** Pure helpers for setup list previews and bulk enqueue outcome grouping. */

import { plainPreview } from "../content/rich-text.ts";

export type TheoryPartPreviewRow = {
  sourceLabel: string;
  prompt: string;
  parentPartId: string | null;
  displayOrder: number;
};

/** Prefer stem text; when the stem is only a number/label, use existing part prompts. Never invents content. */
export function theoryQuestionListPreview(input: {
  questionText: string;
  parts?: TheoryPartPreviewRow[];
  max?: number;
}): string {
  const max = input.max ?? 180;
  const stem = plainPreview(input.questionText || "", max).trim();
  const thin = !stem || /^\d+[.)]?$/.test(stem) || stem.length < 8;
  if (!thin) return stem;

  const parts = [...(input.parts ?? [])]
    .filter((part) => !part.parentPartId)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.sourceLabel.localeCompare(b.sourceLabel));

  const fromParts = parts
    .map((part) => {
      const prompt = plainPreview(part.prompt || "", Math.min(120, max)).trim();
      if (!prompt) return "";
      const label = part.sourceLabel.trim();
      if (label && !prompt.toLowerCase().startsWith(label.toLowerCase())) return `(${label}) ${prompt}`;
      return prompt;
    })
    .filter(Boolean)
    .join(" · ");

  if (fromParts) return plainPreview(fromParts, max);
  return stem || "—";
}

export type TheoryAutoBulkReasonGroup = {
  reason: string;
  count: number;
};

export type TheoryAutoBulkOutcomeSummary = {
  queued: number;
  skipped: number;
  eligibleQueued: number;
  alreadyActive: number;
  groups: TheoryAutoBulkReasonGroup[];
};

const ALREADY_ACTIVE = new Set(["already_queued", "processing", "claimed", "leased"]);

/** Summarise enqueue RPC rows for admin feedback. Preserves every returned reason. */
export function summariseTheoryAutoBulkResults(
  results: Array<{ ok: boolean; skipped: boolean; reason?: string }>,
): TheoryAutoBulkOutcomeSummary {
  const counts = new Map<string, number>();
  let queued = 0;
  let skipped = 0;
  let alreadyActive = 0;

  for (const item of results) {
    if (item.ok && !item.skipped) {
      queued += 1;
      continue;
    }
    skipped += 1;
    const reason = item.reason?.trim() || "other";
    if (ALREADY_ACTIVE.has(reason)) alreadyActive += 1;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }

  const groups = [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

  return { queued, skipped, eligibleQueued: queued, alreadyActive, groups };
}

export type TheoryAutoBulkPreviewSummary = {
  submissions: number;
  answers: number;
  eligible: number;
  alreadyActive: number;
  groups: TheoryAutoBulkReasonGroup[];
};

export function summariseTheoryAutoBulkPreview(
  rows: Array<{ eligible: boolean; reason?: string | null }>,
  submissions: number,
): TheoryAutoBulkPreviewSummary {
  const counts = new Map<string, number>();
  let eligible = 0;
  let alreadyActive = 0;
  for (const row of rows) {
    if (row.eligible) {
      eligible += 1;
      continue;
    }
    const reason = row.reason?.trim() || "other";
    if (ALREADY_ACTIVE.has(reason)) alreadyActive += 1;
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  const groups = [...counts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  return { submissions, answers: rows.length, eligible, alreadyActive, groups };
}

/** Processing badge independent of guide readiness. */
export type TheoryAutoProcessingBadge = "active" | "paused" | "unavailable";

export function theoryAutoProcessingBadge(input: {
  processingEnabled: boolean;
  markingSwitchOn: boolean;
  providerReady: boolean;
}): TheoryAutoProcessingBadge {
  if (input.processingEnabled) return "active";
  if (input.markingSwitchOn && !input.providerReady) return "unavailable";
  return "paused";
}
