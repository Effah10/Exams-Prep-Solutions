/**
 * Deterministic examination-instruction extraction.
 * Original wording is preserved. Missing instructions are not invented.
 */

export type InstructionParagraph = { text: string; paragraph: number };

export type ExtractedExamInstructions = {
  paperTitle: string | null;
  paperNumber: string | null;
  durationMinutes: number | null;
  durationText: string | null;
  generalInstructions: string[];
  marks: number | null;
};

export type SectionInstructionInput = {
  label: string;
  title: string | null;
  prompts: string[];
  questionNumbers: number[];
};

export type ProposedSectionRule = {
  label: string;
  title: string | null;
  from: number;
  to: number;
  mode: "all" | "choose";
  pick: number | null;
  instruction: string | null;
};

export type SelectionProposal = {
  confident: boolean;
  original: string | null;
  totalAnswers: number | null;
  sections: ProposedSectionRule[];
  reason: "confirmed_pattern" | "needs_admin" | "missing";
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

function clean(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

function numberValue(raw: string): number | null {
  const word = NUMBER_WORDS[raw.toLowerCase()];
  if (word) return word;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function parseDurationMinutes(text: string): { minutes: number; text: string } | null {
  const hoursMinutes = /\b(\d+)\s*(?:hours?|hrs?)\s*(?:and\s*)?(\d+)\s*(?:minutes?|mins?)\b/i.exec(text);
  if (hoursMinutes) return { minutes: Number(hoursMinutes[1]) * 60 + Number(hoursMinutes[2]), text: hoursMinutes[0] };
  const hours = /\b(\d+)\s*(?:hours?|hrs?)\b/i.exec(text);
  if (hours) return { minutes: Number(hours[1]) * 60, text: hours[0] };
  const minutes = /\b(\d+)\s*(?:minutes?|mins?)\b/i.exec(text);
  if (minutes && /time|duration|allowed/i.test(text)) return { minutes: Number(minutes[1]), text: minutes[0] };
  return null;
}

/** True when the paragraph is an examination instruction rather than a question or model answer. */
export function looksLikeExamInstruction(text: string): boolean {
  const value = clean(text);
  if (!value || value.length > 500) return false;
  // Model-answer labels and worked solutions are not examination instructions.
  if (/^(?:suggested\s+|model\s+|sample\s+)?(?:answers?|solutions?)\s*:/i.test(value)) return false;
  if (/^(instructions?|time allowed|duration|candidates? (must|should)|do not|write your)\b/i.test(value)) return true;
  if (/^answer\b/i.test(value) && /\b(questions?|sections?|all|any|only)\b/i.test(value)) return true;
  if (/\banswer\s+(all|any|one|two|three|four|five|\d+)\b/i.test(value) && /\b(questions?|sections?)\b/i.test(value)) return true;
  if (/\b(time allowed|duration)\b/i.test(value) && parseDurationMinutes(value)) return true;
  return false;
}

/** Passage rubrics belong to a section, not to the paper-level answer rule. */
export function looksLikePassageInstruction(text: string): boolean {
  const value = clean(text);
  return Boolean(value) && value.length <= 500 && /^(?:read|study)\s+the\s+following\b/i.test(value) && /\banswer\b/i.test(value);
}

/** Recovers original instruction wording from stored detection and shared prompts. */
export function recoverImportedInstructions(detected: string | null | undefined, sharedPrompts: string[] = []): string {
  const lines = [detected ?? "", ...sharedPrompts]
    .flatMap((value) => value.split(/\n+/))
    .map((value) => value.replace(/\s+/g, " ").trim())
    .filter((value) => value && looksLikeExamInstruction(value));
  return [...new Set(lines)].join("\n");
}

export function extractExamInstructions(paragraphs: InstructionParagraph[]): ExtractedExamInstructions {
  const lines = paragraphs.map((row) => ({ ...row, text: clean(row.text) })).filter((row) => row.text);
  const title = lines.find((row) => /^(english language|mathematics|integrated science|.+)\s+\d{4}\b/i.test(row.text) && row.text.length < 80)?.text
    ?? lines.find((row) => row.text.length < 80 && /\b(19|20)\d{2}\b/.test(row.text) && /language|mathematics|science|studies/i.test(row.text))?.text
    ?? null;
  const paperLine = lines.find((row) => /\bpaper\s*\d+\b/i.test(row.text));
  const paperNumber = paperLine ? (/\bpaper\s*(\d+)\b/i.exec(paperLine.text)?.[1] ?? null) : null;
  const durationLine = lines.find((row) => parseDurationMinutes(row.text) && /time|duration|allowed|hour|minute/i.test(row.text));
  const duration = durationLine ? parseDurationMinutes(durationLine.text) : null;
  const marksLine = lines.find((row) => /\b\d+\s*marks?\b/i.test(row.text) && row.text.length < 80);
  const marks = marksLine ? Number(/\b(\d+)\s*marks?\b/i.exec(marksLine.text)?.[1] ?? "") || null : null;
  const generalInstructions = lines.filter((row) => looksLikeExamInstruction(row.text)).map((row) => row.text);
  return {
    paperTitle: title,
    paperNumber,
    durationMinutes: duration?.minutes ?? null,
    durationText: duration?.text ?? null,
    generalInstructions,
    marks: Number.isFinite(marks) ? marks : null,
  };
}

function sectionRuleFromText(text: string, questionCount: number): { mode: "all" | "choose"; pick: number | null } | null {
  const value = clean(text);
  if (!value) return null;
  if (/\banswer all\b/i.test(value) || /\ball questions\b/i.test(value)) return { mode: "all", pick: null };
  const choose = /\banswer\s+(one|two|three|four|five|\d+)\s+questions?\b/i.exec(value)
    ?? /\bchoose\s+(one|two|three|four|five|\d+)\b/i.exec(value);
  if (choose) {
    const pick = numberValue(choose[1]);
    if (pick && pick <= questionCount) return { mode: "choose", pick };
  }
  if (/\bone question only\b/i.test(value) && questionCount >= 1) return { mode: "choose", pick: 1 };
  return null;
}

/**
 * Propose section rules from original instructions and the extracted section spans.
 * An uncertain reading stays unconfirmed.
 */
export function proposeSelectionRules(
  generalInstructions: string[],
  sections: SectionInstructionInput[],
): SelectionProposal {
  const original = generalInstructions.find((line) => /\banswer\b/i.test(line) && /\bquestion/i.test(line)) ?? generalInstructions[0] ?? null;
  if (!sections.length) return { confident: false, original, totalAnswers: null, sections: [], reason: original ? "needs_admin" : "missing" };

  const proposed: ProposedSectionRule[] = sections.map((section) => {
    const numbers = [...section.questionNumbers].sort((a, b) => a - b);
    const instruction = section.prompts.find((prompt) => looksLikeExamInstruction(prompt))
      ?? section.prompts.find((prompt) => prompt.trim() && prompt.trim().length <= 500 && !/^\d+[.)]/.test(prompt.trim()))
      ?? null;
    const local = instruction ? sectionRuleFromText(instruction, numbers.length) : null;
    return {
      label: section.label,
      title: section.title,
      from: numbers[0] ?? 0,
      to: numbers[numbers.length - 1] ?? 0,
      mode: local?.mode ?? "all",
      pick: local?.pick ?? null,
      instruction,
    };
  });

  const combined = original ?? "";
  const totalMatch = /\banswer\s+(one|two|three|four|five|six|seven|\d+)\s+questions?\s+in all\b/i.exec(combined);
  const totalAnswers = totalMatch ? numberValue(totalMatch[1]) : null;

  // "one question from Section A and all questions in Sections B and C"
  const fromSection = [...combined.matchAll(/\b(?:answer\s+)?(?:any\s+)?(one|two|three|four|five|\d+)\s+questions?\s+from\s+Section\s+([A-Z])/gi)];
  const allSections = [...combined.matchAll(/\ball questions in Sections?\s+([A-Z](?:\s*(?:,|and)\s*[A-Z])*)/gi)];
  if (fromSection.length || allSections.length) {
    for (const match of fromSection) {
      const pick = numberValue(match[1]);
      const target = proposed.find((section) => section.label.toUpperCase() === match[2].toUpperCase());
      if (target && pick) {
        target.mode = "choose";
        target.pick = pick;
      }
    }
    for (const match of allSections) {
      const labels = match[1].toUpperCase().split(/\s*(?:,|AND)\s*/).filter(Boolean);
      for (const label of labels) {
        const target = proposed.find((section) => section.label.toUpperCase() === label);
        if (target) {
          target.mode = "all";
          target.pick = null;
        }
      }
    }
  } else if (/\banswer all questions\b/i.test(combined) && !totalAnswers) {
    for (const section of proposed) {
      section.mode = "all";
      section.pick = null;
    }
  }

  const required = proposed.reduce((sum, section) => {
    const count = section.to >= section.from ? section.to - section.from + 1 : 0;
    return sum + (section.mode === "choose" ? (section.pick ?? 0) : count);
  }, 0);
  const spansValid = proposed.every((section) => section.from > 0 && section.to >= section.from && (section.mode === "all" || (section.pick != null && section.pick >= 1 && section.pick <= section.to - section.from + 1)));
  const totalMatches = totalAnswers == null || totalAnswers === required;
  const hasRuleText = Boolean(original) || proposed.some((section) => section.instruction);
  const confident = spansValid && totalMatches && hasRuleText && required > 0 && (fromSection.length > 0 || allSections.length > 0 || proposed.some((section) => section.instruction) || /\banswer all questions\b/i.test(combined));

  return {
    confident,
    original,
    totalAnswers: totalAnswers ?? (confident ? required : null),
    sections: proposed,
    reason: confident ? "confirmed_pattern" : hasRuleText ? "needs_admin" : "missing",
  };
}
