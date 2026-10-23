import { TUTOR_SYSTEM_BOUNDARY } from "../knowledge/limits.ts";
import type { TutorPassage } from "../knowledge/types.ts";

/**
 * Fixed instruction for the tutor answer call. Passage text is never copied into this string.
 */
export const TUTOR_ANSWER_SYSTEM = [
  TUTOR_SYSTEM_BOUNDARY,
  "Return one JSON object only with keys status, answer and citationIds.",
  'status must be "answered" or "insufficient_evidence".',
  "citationIds must be an array of passage id strings taken only from the supplied passages.",
  "If status is answered, answer must be a short plain-text explanation that uses only the supplied passages.",
  "If status is insufficient_evidence, answer must be null and citationIds must be [].",
  "Do not invent diagrams, table relationships, pages, titles or sources.",
  "Do not claim the answer is verified, correct or curriculum-aligned.",
].join("\n");

/** Question and passage data for the model. Metadata for display stays on the server. */
export function buildTutorAnswerUserPrompt(question: string, teaching: readonly TutorPassage[]) {
  return JSON.stringify({
    question,
    passages: teaching.map((passage) => ({
      id: passage.sectionId,
      text: passage.text,
    })),
    instruction:
      "Use only these passages. Cite only their id values. Titles and pages are assigned by the server.",
  });
}
