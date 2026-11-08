import { tutorActionCode } from "./action-code.ts";
import { prepareTutorOriginal } from "./stage-file.ts";
import { tutorPdfExtractionSeal } from "./pdf-seal.ts";

export type TutorPdfCommitCall = (
  fn: "admin_stage_tutor_pdf_original" | "admin_replace_unlinked_tutor_pdf_original",
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

function hex(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("hex");
}

/**
 * Extracts a PDF only after the caller has already passed content.edit.
 * The database stores that extraction only when the server seal matches.
 */
export async function commitTutorPdfOriginal(input: {
  permitted: boolean;
  filename: string;
  bytes: Uint8Array;
  secret: string;
  originalId?: string;
  call: TutorPdfCommitCall;
}) {
  if (!input.permitted) return { ok: false as const, code: "forbidden" };
  if (input.secret.trim().length < 32) return { ok: false as const, code: "unavailable" };
  const prepared = await prepareTutorOriginal(input.filename, input.bytes);
  if (!prepared.ok) return prepared;
  if (prepared.file.kind !== "pdf" || !prepared.file.extractionText) return { ok: false as const, code: "invalid" };
  const text = prepared.file.extractionText.trim();
  const seal = tutorPdfExtractionSeal(input.bytes, text, prepared.file.notes, input.secret);
  const shared = {
    p_filename: prepared.file.filename,
    p_bytes_hex: hex(input.bytes),
    p_extraction_text: text,
    p_extraction_notes: prepared.file.notes,
    p_seal: seal,
  };
  const { data, error } = input.originalId
    ? await input.call("admin_replace_unlinked_tutor_pdf_original", { p_original_id: input.originalId, ...shared })
    : await input.call("admin_stage_tutor_pdf_original", shared);
  if (error) return { ok: false as const, code: tutorActionCode(error.message) };
  const originalId = data && typeof data === "object" && typeof (data as { originalId?: unknown }).originalId === "string"
    ? (data as { originalId: string }).originalId
    : "";
  if (!originalId) return { ok: false as const, code: "generic" };
  const reused = data && typeof data === "object" && (data as { reused?: unknown }).reused === true;
  return { ok: true as const, originalId, extractionText: text, notes: prepared.file.notes, reused };
}
