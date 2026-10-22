import "server-only";

import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { assembleTutorResponse, buildTutorEvidenceEnvelope } from "./retrieve.ts";
import { parseTutorRetrieval } from "./parse.ts";
import type { TutorEvidenceEnvelope, TutorResponseContract, TutorRetrievalRequest } from "./types.ts";

export type TutorKnowledgeLoad =
  | { status: "ok"; contract: TutorResponseContract; envelope: TutorEvidenceEnvelope }
  | { status: "unavailable" | "error" | "forbidden" | "query_too_long" };

function unavailable(message: string) {
  return /tutor_retrieve_knowledge|function .* does not exist|42883|PGRST202/i.test(message);
}

/**
 * Student retrieval. Uses the signed-in session, never the service role.
 * The database function repeats the entitlement and approval checks.
 */
export async function retrieveTutorKnowledge(request: TutorRetrievalRequest): Promise<TutorKnowledgeLoad> {
  await requireStudent();
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("tutor_retrieve_knowledge", {
      p_country_code: request.countryCode,
      p_curriculum_code: request.curriculumCode,
      p_subject_id: request.subjectId,
      p_level_code: request.levelCode,
      p_language_code: request.languageCode,
      p_query: request.query,
      p_version_number: request.versionNumber,
    });
    if (error) {
      if (unavailable(error.message)) return { status: "unavailable" };
      if (error.message.includes("TUTOR_FORBIDDEN") || error.message.includes("42501")) return { status: "forbidden" };
      if (error.message.includes("TUTOR_QUERY_TOO_LONG")) return { status: "query_too_long" };
      return { status: "error" };
    }
    const payload = parseTutorRetrieval(data);
    if (!payload) return { status: "error" };
    const contract = assembleTutorResponse(request, payload);
    return { status: "ok", contract, envelope: buildTutorEvidenceEnvelope(contract, payload.passages) };
  } catch {
    return { status: "error" };
  }
}
