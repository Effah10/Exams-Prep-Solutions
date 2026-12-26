export type ImportSetupLifecycle = "pending" | "saving" | "confirmed" | "modified";

function norm(value: string | null | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function importSetupMatchesStored(input: {
  instructions: string;
  durationMinutes: number | null;
  expectedQuestionCount: number | null;
  storedInstructions: string | null;
  storedDurationMinutes: number | null;
  storedExpectedQuestionCount: number | null;
  storedStructure: boolean;
}) {
  if (!input.storedStructure && !norm(input.storedInstructions)) return false;
  if (norm(input.instructions) && norm(input.storedInstructions) !== norm(input.instructions)) return false;
  if (input.durationMinutes != null && input.storedDurationMinutes !== input.durationMinutes) return false;
  if (input.expectedQuestionCount != null && input.storedExpectedQuestionCount != null
    && input.storedExpectedQuestionCount !== input.expectedQuestionCount) return false;
  return Boolean(norm(input.storedInstructions) || input.storedStructure);
}

export function importSetupWouldReplace(input: {
  instructions: string;
  durationMinutes: number | null;
  expectedQuestionCount: number | null;
  storedInstructions: string | null;
  storedDurationMinutes: number | null;
  storedExpectedQuestionCount: number | null;
  storedStructure: boolean;
}) {
  const hasStored = Boolean(norm(input.storedInstructions) || input.storedStructure
    || input.storedDurationMinutes != null || input.storedExpectedQuestionCount != null);
  if (!hasStored) return false;
  return !importSetupMatchesStored(input);
}

export function importSetupLifecycle(input: {
  saving: boolean;
  matches: boolean;
  wouldReplace: boolean;
}): ImportSetupLifecycle {
  if (input.saving) return "saving";
  if (input.matches) return "confirmed";
  if (input.wouldReplace) return "modified";
  return "pending";
}
