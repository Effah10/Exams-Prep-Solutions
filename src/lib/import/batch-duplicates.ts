import {
  exactDuplicateKey,
  normalizeImportText,
  type ImportDuplicateMatch,
  type ImportWorking,
  type ImportWorkingOption,
} from "@/lib/import/batch-rules";

type BankCandidate = {
  id: string;
  preview: string;
  questionText: string;
  options: ImportWorkingOption[];
};

function overlapScore(a: string, b: string) {
  const left = new Set(normalizeImportText(a).split(" ").filter((word) => word.length > 3));
  const right = new Set(normalizeImportText(b).split(" ").filter((word) => word.length > 3));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.max(left.size, right.size);
}

export function findDuplicateMatches(
  subjectId: string,
  working: ImportWorking,
  bank: BankCandidate[],
  batchPeers: { itemId: string; working: ImportWorking }[],
  selfItemId?: string,
): ImportDuplicateMatch[] {
  const matches: ImportDuplicateMatch[] = [];
  const key = exactDuplicateKey(subjectId, working.questionText, working.options);

  for (const candidate of bank) {
    if (exactDuplicateKey(subjectId, candidate.questionText, candidate.options) === key) {
      matches.push({
        targetType: "bank_question",
        questionId: candidate.id,
        preview: candidate.preview,
        kind: "exact",
      });
    }
  }

  for (const peer of batchPeers) {
    if (peer.itemId === selfItemId) continue;
    if (exactDuplicateKey(subjectId, peer.working.questionText, peer.working.options) === key) {
      matches.push({
        targetType: "import_item",
        itemId: peer.itemId,
        preview: peer.working.questionText.slice(0, 120),
        kind: "batch_exact",
      });
    }
  }

  if (matches.length) return matches;

  for (const candidate of bank) {
    const score = overlapScore(working.questionText, candidate.questionText);
    if (score >= 0.6) {
      matches.push({
        targetType: "bank_question",
        questionId: candidate.id,
        preview: candidate.preview,
        kind: "possible",
        score,
      });
    }
  }

  return matches.slice(0, 8);
}
