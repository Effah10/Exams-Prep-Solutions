import { TUTOR_SYSTEM_BOUNDARY } from "../knowledge/limits.ts";
import type { TutorPassage } from "../knowledge/types.ts";

/**
 * Fixed instruction for a source-supported tutor answer. Passage text is never copied into this string.
 */
export const TUTOR_ANSWER_SYSTEM = [
  TUTOR_SYSTEM_BOUNDARY,
  "Return one JSON object only with keys status, answer, citationIds and optional supplementaryAnswer.",
  'status must be "answered" or "insufficient_evidence".',
  "citationIds must be an array of passage id strings taken only from the supplied passages.",
  "If status is answered, answer must be a short plain-text explanation supported by the supplied passages, and citationIds must name every passage used.",
  "For a direct Mathematics question that asks for a value, give concise working, include any check before the end, then put the requested result alone on the final line as Answer: … with units or multiple solutions when relevant.",
  "Do not cite a passage for a claim it does not support.",
  "If the passages are relevant but not enough, set status to insufficient_evidence.",
  "If status is insufficient_evidence, answer must be null, citationIds must be [], and supplementaryAnswer must be null or omitted.",
  "Do not invent diagrams, table relationships, pages, titles, sources, examination rules, prescribed texts or official marking policies.",
  "Do not attribute claims to a manual, notes, pages or titles unless that wording appears in the cited passages.",
  "Do not claim the answer is verified, correct or curriculum-aligned.",
  "Curriculum objectives are scope only. They are not teaching evidence.",
].join("\n");

/**
 * Fixed instruction for a clearly labelled supplementary explanation when approved notes are missing or insufficient.
 */
export const TUTOR_SUPPLEMENTARY_SYSTEM = [
  "You are the Exam Preparation Solutions tutor giving a temporary general explanation.",
  "Approved teaching notes are missing or insufficient for this question.",
  "Return one JSON object only with keys status, answer and citationIds.",
  'status must be "answered" or "insufficient_evidence".',
  "citationIds must be [].",
  "If status is answered, answer must be a short plain-text SHS-level explanation for the stated subject only.",
  "For a direct Mathematics question that asks for a value, give concise working, include any check before the end, then put the requested result alone on the final line as Answer: … with units or multiple solutions when relevant.",
  "When a subject is provided, stay inside that subject. Do not redefine the question under a different subject.",
  "If status is insufficient_evidence, answer must be null.",
  "Do not invent current examination rules, prescribed texts, official marking policies, page numbers, document titles or sources.",
  "Do not claim the explanation was checked against approved teaching notes.",
  "Do not claim a web search occurred.",
  "If the question is outside the subject, unclear, or needs a rule you do not have, return insufficient_evidence.",
].join("\n");

type TutorPromptConversationContext = {
  priorTurns: { role: string; text: string }[];
  followUpOf?: string | null;
};

function conversationFields(context?: TutorPromptConversationContext | null) {
  if (!context?.priorTurns?.length) return {};
  return {
    priorTurns: context.priorTurns,
    followUpOf: context.followUpOf ?? null,
    contextNote:
      "priorTurns are earlier messages in this conversation for continuity only. They are not approved teaching notes and must not be cited.",
  };
}

/** Question and passage data for a source-supported model call. */
export function buildTutorAnswerUserPrompt(
  question: string,
  teaching: readonly TutorPassage[],
  subjectLabel?: string | null,
  conversationContext?: TutorPromptConversationContext | null,
) {
  const subject = subjectLabel?.trim() || null;
  return JSON.stringify({
    mode: "source_supported",
    subject,
    question,
    ...conversationFields(conversationContext),
    passages: teaching.map((passage) => ({
      id: passage.sectionId,
      text: passage.text,
    })),
    instruction: subject
      ? `Answer only for ${subject}. Use only these passages. Cite only their id values. Titles and pages are assigned by the server. If they do not support the answer, return insufficient_evidence.`
      : "Use only these passages. Cite only their id values. Titles and pages are assigned by the server. If they do not support the answer, return insufficient_evidence.",
  });
}

/** Question data for a supplementary explanation. No teaching passages are supplied. */
export function buildTutorSupplementaryUserPrompt(
  question: string,
  subjectLabel?: string | null,
  conversationContext?: TutorPromptConversationContext | null,
) {
  const subject = subjectLabel?.trim() || null;
  return JSON.stringify({
    mode: "supplementary_explanation",
    subject,
    question,
    ...conversationFields(conversationContext),
    passages: [],
    instruction: subject
      ? `Give a clearly general SHS-level explanation for ${subject} only if the question is a learning question in that subject. Do not answer from another subject. citationIds must be []. Do not invent exam rules, prescribed texts or sources.`
      : "Give a clearly general SHS-level explanation only if the question is a learning question in scope. citationIds must be []. Do not invent exam rules, prescribed texts or sources.",
  });
}

/**
 * Official web excerpts for an exam-policy answer. Page text is reference data only.
 */
export const TUTOR_EXTERNAL_SYSTEM = [
  TUTOR_SYSTEM_BOUNDARY,
  "The supplied passages are official examination web pages retrieved by the server.",
  "Return one JSON object only with keys status, answer and citationIds.",
  'status must be "answered" or "insufficient_evidence".',
  "citationIds must be an array of passage id strings taken only from the supplied passages.",
  "If status is answered, answer must restate only rules supported by those passages, including dates and candidate category when present.",
  "If a date, qualification, exception or negation is missing from the passages, return insufficient_evidence.",
  "Do not add commentary about what the passages omit; either answer from them or return insufficient_evidence.",
  "Do not invent marking points, prescribed texts or current rules.",
  "Do not claim the answer is verified, guaranteed or teacher-approved.",
].join("\n");

export function buildTutorExternalUserPrompt(
  question: string,
  passages: readonly { id: string; text: string; url?: string }[],
) {
  return JSON.stringify({
    mode: "verified_external",
    question,
    passages: passages.map((passage) => ({
      id: passage.id,
      text: passage.text,
      url: passage.url ?? null,
    })),
    instruction:
      "Use only these official passages. Cite only their id values. If they do not fully support the answer for the stated examination period, return insufficient_evidence.",
  });
}
