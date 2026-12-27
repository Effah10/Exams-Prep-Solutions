"use server";

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import { parseExamPaperSession, type ExamPaperSession } from "@/lib/content/exam-paper-rules";
import {
  EXTRACTOR_VERSION,
  IMPORT_BUCKET,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_PDF_BYTES,
  importDocumentKind,
  importPaperTypeConflict,
  importResolvedPaperTypeConflict,
  importSectionPaperCompatible,
  importUiStatus,
  objectiveSaveAcknowledgements,
  type ImportWorking,
} from "@/lib/import/batch-rules";
import {
  attachDuplicateMatches,
  findOpenImportBatchByHash,
  type ImportBatchHashLookup,
  finalizeExtractedBatch,
  finalizePaperBatch,
  importBatchProgressSummary,
  loadImportBatch,
  mapImportItemRow,
  type ImportBatchItemRecord,
} from "@/lib/import/import-batch-supabase";
import type { ImportExtractionRepairAction, ImportExtractionRepairPreview } from "@/lib/import/import-extraction-repair";
import {
  answerMatchWouldChangeWorking,
  applyDisplayNumberToWorking,
  convertImportTextToInstructionPreamble,
  mergeImportWorkingIntoPrevious,
  previewImportExtractionRepair,
  revalidateItemAnswerMatch,
} from "@/lib/import/import-extraction-repair";
import { downloadImportSource, removeImportSource, safeImportFilename, sha256Hex, uploadImportSource } from "@/lib/import/import-storage";
import {
  createImportPdfSignedUpload,
  downloadImportPdfForFinalize,
  removeImportPdfObject,
} from "@/lib/import/import-signed-storage";
import { importSaveError, type ImportSaveError } from "@/lib/import/rpc-errors";
import { extractAnswerKeyDocx, extractDocx, extractPaperDocx } from "@/lib/import/docx";
import {
  checkEnglishComponentUpload,
  englishComponentPaper,
  parseEnglishComponent,
  parseExamStructure,
  type EnglishComponent,
} from "@/lib/content/exam-structure";
import { extractQuestions } from "@/lib/import/docx/extract";
import { chunkAnswerKeySource, parseAnswerKeyText } from "@/lib/import/answer-key";
import { matchAnswerKeyToQuestions } from "@/lib/import/answer-match";
import { detectImportFileKind } from "@/lib/import/import-queue";
import { blocksFromPlainText } from "@/lib/import/pdf/blocks";
import { extractImportPdf } from "@/lib/import/pdf/extract";
import { buildPaperImportPlan, paperHasTheorySection, theoryPartSignature, theoryReuseScan } from "@/lib/import/theory-stage";
import {
  batchNeedsMixedPaperRecovery,
  mixedRecoveryBlockedByLinkedItems,
  mixedRecoveryPreviewFingerprint,
  parseMixedRecoveryFingerprint,
  preservedEditsForRecovery,
  snapshotImportItemForRecovery,
  type PreservedImportSnapshot,
} from "@/lib/import/mixed-recovery";
import { mixedImportCapacityViolation } from "@/lib/import/mixed-destination";
import { classifyImportUploadFailure } from "@/lib/import/upload-errors";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";
import {
  theoryReuseDetailsFromParts,
  verifiedExactBankReuse,
  type BankReuseCandidate,
  type ExactReusePreviewRow,
  type ExactReuseRejectReason,
  type TheoryReuseDetails,
} from "@/lib/import/exact-reuse";
import {
  DraftResetPreviewParseError,
  parseDraftResetCounts,
  parseDraftResetExpected,
  parseDraftResetPreview,
  type DraftResetCounts,
  type DraftResetExpected,
  type DraftResetMode,
  type DraftResetPreview,
} from "@/lib/import/draft-reset-preview";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const importRoot = `${adminRoutes.questions}/import`;

function importHome() {
  return isImportHarnessActive() ? "/dev/import-save-harness" : importRoot;
}

function importPath(batchId: string, query?: Record<string, string>) {
  const params = new URLSearchParams(query);
  const suffix = params.toString();
  const root = importHome();
  return suffix ? `${root}/${batchId}?${suffix}` : `${root}/${batchId}`;
}

function parseDeclaredContentKind(raw: FormDataEntryValue | string | null | undefined) {
  const value = String(raw ?? "").trim();
  return value === "objective" || value === "theory" || value === "mixed" ? value : null;
}

/** Re-extraction must route a stored source the same way its upload did. */
function storedDeclaredKind(summary: unknown): "theory" | undefined {
  const declared = summary && typeof summary === "object" ? (summary as Record<string, unknown>).declaredContentKind : null;
  return declared === "theory" ? "theory" : undefined;
}

async function linkCompatibleSectionPaper(
  supabase: NonNullable<Awaited<ReturnType<typeof editor>>>["supabase"],
  batch: NonNullable<Awaited<ReturnType<typeof loadImportBatch>>>,
  paperId: string,
) {
  const { data: paper } = await supabase.from("exam_papers").select("paper_type").eq("id", paperId).maybeSingle();
  const paperType = paper?.paper_type ? String(paper.paper_type) : null;
  if (!paperType || paperType === "practical") return;
  // Starting from a Mixed draft links both sections to that one paper.
  if (paperType === "mixed") {
    const unlinked = batch.sections.filter(
      (entry) =>
        !entry.examPaperId &&
        (entry.kind === "objective" || entry.kind === "theory") &&
        importSectionPaperCompatible(entry.kind, paperType),
    );
    if (unlinked.length >= 2) {
      await supabase.rpc("admin_link_import_mixed_paper", {
        p_batch_id: batch.id,
        p_paper_id: paperId,
      });
      return;
    }
  }
  const section = batch.sections.find(
    (entry) =>
      !entry.examPaperId &&
      (entry.kind === "objective" || entry.kind === "theory") &&
      importSectionPaperCompatible(entry.kind, paperType),
  );
  if (!section) return;
  await supabase.rpc("admin_link_import_section_paper", {
    p_section_id: section.id,
    p_paper_id: paperId,
  });
}

async function editor(): Promise<{ supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string } | null> {
  if (isImportHarnessActive()) {
    const { harnessEditor } = await loadHarnessDb();
    return harnessEditor() as unknown as { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string };
  }
  const gate = await requireAdminPermission("content.draftWrite");
  if (!gate.ok) return null;
  const supabase = await createSupabaseServerClient();
  return { supabase, adminId: gate.auth.profile.id };
}

async function catalogueEditor(): Promise<{ supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string } | null> {
  if (isImportHarnessActive()) {
    const { harnessEditor } = await loadHarnessDb();
    return harnessEditor() as unknown as { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string };
  }
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return null;
  const supabase = await createSupabaseServerClient();
  return { supabase, adminId: gate.auth.profile.id };
}

async function contentDeleter(): Promise<{ supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string } | null> {
  if (isImportHarnessActive()) {
    const { harnessEditor } = await loadHarnessDb();
    return harnessEditor() as unknown as { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string };
  }
  const gate = await requireAdminPermission("content.delete");
  if (!gate.ok) return null;
  const supabase = await createSupabaseServerClient();
  return { supabase, adminId: gate.auth.profile.id };
}

function parseWorking(raw: FormData): ImportWorking {
  const options = JSON.parse(String(raw.get("optionsJson") ?? "[]")) as ImportWorking["options"];
  let assets: ImportWorking["assets"];
  const assetsRaw = String(raw.get("assetsJson") ?? "").trim();
  if (assetsRaw) {
    try {
      const parsed = JSON.parse(assetsRaw) as unknown;
      if (Array.isArray(parsed)) assets = parsed as NonNullable<ImportWorking["assets"]>;
    } catch {
      assets = undefined;
    }
  }
  return {
    questionText: String(raw.get("questionText") ?? ""),
    options,
    correctOptionLabel: String(raw.get("correctOptionLabel") ?? "") || null,
    explanation: String(raw.get("explanation") ?? "") || null,
    topicId: String(raw.get("topicId") ?? "") || null,
    difficulty: (String(raw.get("difficulty") ?? "") || null) as ImportWorking["difficulty"],
    sourceLabel: String(raw.get("sourceLabel") ?? "") || null,
    ...(assets?.length ? { assets } : {}),
  };
}

export async function signImportAssetAction(storagePath: string): Promise<{ ok: true; url: string } | { error: string }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!storagePath || storagePath.includes("..") || !/^[0-9a-f-]{36}\/assets\//i.test(storagePath)) {
    return { error: "invalid" };
  }
  try {
    const { signImportAsset } = await import("@/lib/import/import-storage");
    return { ok: true, url: await signImportAsset(storagePath) };
  } catch {
    return { error: "storageFailed" };
  }
}

export type ImportDuplicateExisting = {
  batchId: string;
  sourceFilename: string;
  createdAt: string;
  status: string;
  progress: { total: number; saved: number; ready: number; needs: number };
};

export type ImportDuplicatePublished = {
  batchId: string;
  paperId: string;
  paperTitle: string;
  sourceFilename: string;
};

export type ImportUploadState = {
  error?: string;
  batchId?: string;
  resume?: boolean;
  /** Present when an identical file hash already has an open import — show the dialog instead of creating another. */
  duplicateExisting?: ImportDuplicateExisting;
  /** Same source file already imported onto a published exam paper. */
  duplicatePublished?: ImportDuplicatePublished;
  role?: string;
  /** Which step failed when error is set — upload vs opening Review. */
  failureStage?: "storage" | "parse" | "batch" | "stage" | "review";
  /** Safe reference for support; usually the attempted batch id. */
  referenceId?: string;
  matchSummary?: {
    matched: number;
    conflicts: number;
    unmatchedQuestions: number;
    unmatchedAnswers: number;
  };
  /** English component upload that was refused before staging. */
  componentCheck?: {
    detected: string | null;
    evidence: string | null;
    provenance: string | null;
    outOfRange: number[];
  };
};

async function loadComponentPaper(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  paperId: string | null,
  component: EnglishComponent,
) {
  if (!paperId) return null;
  const { data } = await supabase
    .from("exam_papers")
    .select("structure, source_classification, paper_number, status")
    .eq("id", paperId)
    .maybeSingle();
  const structure = parseExamStructure(data?.structure);
  if (!data || data.status === "archived" || !structure) return null;
  const expectedProfile = englishComponentPaper(component) === 1 ? "english_language_paper1" : "english_language_paper2";
  if (structure.profile !== expectedProfile || String(data.paper_number ?? "").trim() !== String(englishComponentPaper(component))) {
    return null;
  }
  return { structure, source: (data.source_classification as string | null) ?? null };
}

async function duplicateExistingPayload(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  existing: Extract<ImportBatchHashLookup, { outcome: "resume" }>,
): Promise<ImportDuplicateExisting> {
  const progress = await importBatchProgressSummary(supabase, existing.id);
  return {
    batchId: existing.id,
    sourceFilename: existing.sourceFilename,
    createdAt: existing.createdAt,
    status: existing.status,
    progress: {
      total: progress.total,
      saved: progress.saved,
      ready: progress.ready,
      needs: progress.needs,
    },
  };
}

function duplicatePublishedPayload(existing: Extract<ImportBatchHashLookup, { outcome: "published" }>): ImportDuplicatePublished {
  return {
    batchId: existing.batchId,
    paperId: existing.paperId,
    paperTitle: existing.paperTitle,
    sourceFilename: existing.sourceFilename,
  };
}

/** An older open import may predate session capture; record the session chosen for this upload. */
async function rememberImportSession(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  batchId: string,
  paperSession: ExamPaperSession | null,
) {
  if (!paperSession) return;
  const { error } = await supabase
    .from("import_batches")
    .update({ paper_session: paperSession })
    .eq("id", batchId)
    .is("paper_session", null);
  if (error) logImportUploadFailure("batch", error);
}

async function importUploadHashCollisionState(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  lookup: ImportBatchHashLookup | null,
  documentRole: string,
  queueMode: boolean,
  paperSession: ExamPaperSession | null = null,
): Promise<ImportUploadState | null> {
  if (!lookup) return null;
  if (lookup.outcome === "published") {
    return {
      error: "duplicatePublishedPaper",
      duplicatePublished: duplicatePublishedPayload(lookup),
      role: documentRole,
    };
  }
  await rememberImportSession(supabase, lookup.id, paperSession);
  const duplicateExisting = await duplicateExistingPayload(supabase, lookup);
  if (queueMode) return { batchId: lookup.id, resume: true, role: documentRole, duplicateExisting };
  redirect(importPath(lookup.id, { resume: "1" }));
}

export type ImportPdfSignedBegin =
  | {
      status: "ok";
      batchId: string;
      storagePath: string;
      token: string;
      bucket: string;
      resume?: boolean;
      duplicateExisting?: ImportDuplicateExisting;
      duplicatePublished?: ImportDuplicatePublished;
    }
  | { status: "error"; error: string; duplicatePublished?: ImportDuplicatePublished };

export type ImportPdfSignedFinalize = ImportUploadState;

function logImportUploadFailure(stage: string, error: unknown) {
  const record = error && typeof error === "object" ? (error as { message?: unknown; name?: unknown; code?: unknown }) : null;
  const name = typeof record?.name === "string" ? record.name : "Error";
  const code = typeof record?.code === "string" ? record.code : "unknown";
  console.error("[import-upload]", stage, name, code);
}

/** Next.js redirect() throws; must propagate so navigation still works outside queue mode. */
function isNextRedirectError(error: unknown) {
  return (
    typeof error === "object"
    && error !== null
    && "digest" in error
    && typeof (error as { digest?: unknown }).digest === "string"
    && String((error as { digest: string }).digest).startsWith("NEXT_REDIRECT")
  );
}

function parseDocumentRole(raw: FormDataEntryValue | null): "questions" | "answers" | "combined" {
  const value = String(raw ?? "combined");
  if (value === "questions" || value === "answers" || value === "combined") return value;
  return "combined";
}

/** Upload DOCX/PDF question or answer documents. Queue mode returns without redirect. */
export async function uploadImportDocxAction(_previous: ImportUploadState, formData: FormData): Promise<ImportUploadState> {
  try {
    return await uploadImportDocxActionBody(_previous, formData);
  } catch (error) {
    if (isNextRedirectError(error)) throw error;
    logImportUploadFailure("unexpected", error);
    return {
      error: classifyImportUploadFailure(error),
      failureStage: "review",
    };
  }
}

async function uploadImportDocxActionBody(_previous: ImportUploadState, formData: FormData): Promise<ImportUploadState> {
  const session = await editor();
  if (!session) return { error: "permission" };

  const file = formData.get("file");
  const examPaperId = String(formData.get("examPaperId") ?? "") || null;
  const documentRole = parseDocumentRole(formData.get("documentRole"));
  const queueMode = String(formData.get("queue") ?? "") === "1";
  const matchBatchId = String(formData.get("matchBatchId") ?? "") || null;
  const paperSession = documentRole === "answers" ? null : parseExamPaperSession(formData.get("paperSession"));
  if (documentRole !== "answers" && !paperSession) return { error: "sessionRequired" };
  if (!(file instanceof File) || file.size === 0) return { error: "missingFile" };
  const originalName = file.name.split(/[/\\]/).pop()?.trim() ?? "";
  const kind = detectImportFileKind(originalName, file.type);
  if (kind === "unsupported") return { error: "unsupportedFormat" };
  // PDFs use signed private storage so they never cross the ~12 MB server-action body limit.
  if (kind === "pdf") return { error: "useSignedUpload" };
  const examComponent = documentRole === "answers" ? null : parseEnglishComponent(formData.get("examComponent"));
  const componentPaper = examComponent ? await loadComponentPaper(session.supabase, examPaperId, examComponent) : null;
  if (examComponent && !componentPaper) return { error: "componentPaperMismatch" };
  const declaredContentKind = examComponent
    ? englishComponentPaper(examComponent) === 2 ? "theory" : "objective"
    : parseDeclaredContentKind(formData.get("declaredContentKind"));
  // Answers-only documents must not auto-create an exam paper.
  const linkedPaperId = documentRole === "answers" ? null : examPaperId;
  const filename = safeImportFilename(originalName, kind);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const limit = MAX_IMPORT_BYTES;
  if (bytes.byteLength > limit) return { error: "file_too_large" };
  const sha256 = sha256Hex(bytes);
  const forceNew = String(formData.get("forceNew") ?? "") === "1";
  let lookup = forceNew
    ? null
    : await findOpenImportBatchByHash(session.supabase, sha256, session.adminId, linkedPaperId, documentRole);
  if (lookup?.outcome === "resume" && lookup.status === "failed") {
    await retireEmptyFailedImport(session.supabase, lookup.id, session.adminId);
    lookup = await findOpenImportBatchByHash(session.supabase, sha256, session.adminId, linkedPaperId, documentRole);
  }
  const collision = await importUploadHashCollisionState(session.supabase, lookup, documentRole, queueMode, paperSession);
  if (collision) return collision;

  const batchId = randomUUID();
  let storagePath = "";
  try {
    storagePath = await uploadImportSource(batchId, sha256, bytes, kind);
  } catch (error) {
    logImportUploadFailure("storage", error);
    return {
      error: classifyImportUploadFailure(error),
      failureStage: "storage",
      referenceId: batchId,
    };
  }

  if (documentRole === "answers") {
    const answerResult = await stageAnswerDocument({
      session,
      batchId,
      storagePath,
      filename,
      sha256,
      bytes,
      kind,
      matchBatchId,
      separateImport: forceNew,
    });
    if (answerResult.error) {
      return { error: answerResult.error, failureStage: "stage", referenceId: batchId };
    }
    revalidatePath(importRoot);
    if (queueMode) {
      return {
        batchId,
        role: "answers",
        matchSummary: answerResult.matchSummary,
      };
    }
    redirect(importPath(batchId));
  }

  const extracted = extractPaperDocx(bytes, { declaredKind: declaredContentKind === "theory" ? "theory" : undefined });
  if (extracted.status === "rejected") {
    logImportUploadFailure("parse", new Error(extracted.code));
    await removeImportSource(storagePath);
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload_rejected",
      entityType: "import_batches",
      metadata: { code: extracted.code, sha256, bytes: bytes.byteLength },
    });
    return { error: extracted.code, failureStage: "parse", referenceId: batchId };
  }

  if (examComponent && componentPaper) {
    const check = checkEnglishComponentUpload({
      component: examComponent,
      structure: componentPaper.structure,
      sourceNumbers: extracted.result.sections.flatMap((section) =>
        section.kind === "objective"
          ? section.extraction.questions.map((question) => question.sourceNumber)
          : section.extraction.questions.map((question) => question.sourceNumber),
      ),
      documentText: extracted.result.documentHead ?? "",
      paperSource: componentPaper.source,
      confirmedMismatch: String(formData.get("confirmComponent") ?? "") === "1",
    });
    if (!check.ok) {
      await removeImportSource(storagePath);
      return {
        error: check.error,
        failureStage: "parse",
        referenceId: batchId,
        componentCheck: {
          detected: check.detection.component,
          evidence: check.detection.evidence,
          provenance: check.provenance,
          outOfRange: check.outOfRange ?? [],
        },
      };
    }
  }

  const theoryDocument = paperHasTheorySection(extracted.result);
  if (theoryDocument) {
    try {
      buildPaperImportPlan(extracted.result);
    } catch (error) {
      logImportUploadFailure("parse", error);
      await removeImportSource(storagePath);
      return {
        error: classifyImportUploadFailure(error),
        failureStage: "parse",
        referenceId: batchId,
      };
    }
  }

  const { error: createError } = await session.supabase
    .from("import_batches")
    .insert({
      id: batchId,
      created_by: session.adminId,
      status: "uploaded",
      source_filename: filename,
      source_bytes: bytes.byteLength,
      source_sha256: sha256,
      separate_import: forceNew,
      exam_paper_id: linkedPaperId,
      storage_path: storagePath,
      source_kind: "docx",
      document_role: documentRole,
      paper_session: paperSession,
      ...(examComponent ? { exam_component: examComponent } : {}),
    });
  if (createError) {
    if (!forceNew && isImportResumeShaConflict(createError)) {
      const raced = await findOpenImportBatchByHash(session.supabase, sha256, session.adminId, linkedPaperId, documentRole);
      if (raced) {
        await removeImportSource(storagePath);
        const collision = await importUploadHashCollisionState(session.supabase, raced, documentRole, queueMode, paperSession);
        if (collision) return collision;
      }
    }
    logImportUploadFailure("batch", createError);
    await removeImportSource(storagePath);
    return { error: "uploadFailed", failureStage: "batch", referenceId: batchId };
  }

  try {
    if (theoryDocument) {
      await finalizePaperBatch(session.supabase, {
        batchId,
        storagePath,
        result: extracted.result,
        declaredContentKind,
      });
    } else {
      const objective = extracted.result.sections.find((section) => section.kind === "objective");
      if (!objective || objective.kind !== "objective") throw new Error("objective_section_missing");
      await finalizeExtractedBatch(session.supabase, {
        batchId,
        storagePath,
        result: objective.extraction,
        declaredContentKind,
      });
    }
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload",
      entityType: "import_batches",
      entityId: batchId,
      metadata: {
        sha256,
        bytes: bytes.byteLength,
        questions: theoryDocument
          ? extracted.result.summary.objectiveQuestions + extracted.result.summary.theoryQuestions
          : extracted.result.summary.objectiveQuestions,
        theory: theoryDocument,
        sourceKind: "docx",
        documentRole,
      },
    });
  } catch (error) {
    logImportUploadFailure("stage", error);
    const code = classifyImportUploadFailure(error);
    await removeImportSource(storagePath);
    await discardUnsavedImport(batchId);
    return { error: code, failureStage: "stage", referenceId: batchId };
  }

  // Batch rows already exist. Never throw from linking/duplicate refresh — that left admins on the
  // Documents page with a teal dead-end while Retry + forceNew created a duplicate batch.
  try {
  const batch = await loadImportBatch(session.supabase, batchId);
  if (batch?.examPaperId) {
      await linkCompatibleSectionPaper(session.supabase, batch, batch.examPaperId);
    const { data: paper } = await session.supabase.from("exam_papers").select("subject_id").eq("id", batch.examPaperId).maybeSingle();
    if (paper?.subject_id) await attachDuplicateMatches(session.supabase, batch);
  }
  } catch (error) {
    logImportUploadFailure("review", error);
  }
  try {
  revalidatePath(importRoot);
  } catch (error) {
    logImportUploadFailure("review", error);
  }
  if (queueMode) return { batchId, role: documentRole };
  redirect(importPath(batchId));
}

async function stageAnswerDocument(input: {
  session: { supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>; adminId: string };
  batchId: string;
  storagePath: string;
  filename: string;
  sha256: string;
  bytes: Uint8Array;
  kind: "docx" | "pdf";
  matchBatchId: string | null;
  /** When true, the batch row already exists (signed PDF upload). */
  skipInsert?: boolean;
  separateImport?: boolean;
}): Promise<{ error?: string; matchSummary?: ImportUploadState["matchSummary"] }> {
  let parsed: ReturnType<typeof parseAnswerKeyText>;
  if (input.kind === "docx") {
    const extracted = extractAnswerKeyDocx(input.bytes);
    if (extracted.status === "rejected") {
      await removeImportSource(input.storagePath);
      return { error: extracted.code };
    }
    parsed = extracted.result;
  } else {
    const pdf = await extractImportPdf(input.bytes);
    if (pdf.status === "rejected") {
      await removeImportSource(input.storagePath);
      return { error: pdf.code === "scanned" ? "needsOcr" : pdf.code };
    }
    parsed = parseAnswerKeyText(chunkAnswerKeySource([pdf.text]));
  }

  let matchSummary: ImportUploadState["matchSummary"];
  let answerMatchSummary: ReturnType<typeof matchAnswerKeyToQuestions> | null = null;
  const targetBatch = input.matchBatchId
    ? await loadImportBatch(input.session.supabase, input.matchBatchId)
    : null;
  // A visible, explicitly selected question import can link an answer document
  // to an existing paper. An answer document never creates a paper.
  const answerPaperId = targetBatch?.examPaperId ?? null;
  if (targetBatch) {
    const objectiveTargets = targetBatch.items.filter((item) => item.itemKind !== "theory");
    answerMatchSummary = matchAnswerKeyToQuestions(
      parsed,
      objectiveTargets.map((item) => ({
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        exam: null,
        year: targetBatch.paperYear,
        session: null,
        paper: null,
        optionLabels: item.working.options.map((option) => option.label),
        existingAnswer: item.working.correctOptionLabel,
      })),
    );
    matchSummary = {
      matched: answerMatchSummary.matched.length,
      conflicts: answerMatchSummary.conflicts.length + answerMatchSummary.ambiguous.length,
      unmatchedQuestions: answerMatchSummary.unmatchedQuestions.length,
      unmatchedAnswers: answerMatchSummary.unmatchedAnswers.length,
    };
  }

  if (input.skipInsert) {
    const { error: updateError } = await input.session.supabase
      .from("import_batches")
      .update({
        status: "in_review",
        source_bytes: input.bytes.byteLength,
        source_sha256: input.sha256,
        document_role: "answers",
        answer_key: parsed,
        answer_match_summary: answerMatchSummary,
        exam_paper_id: answerPaperId,
      })
      .eq("id", input.batchId);
    if (updateError) {
      logImportUploadFailure("batch", updateError);
      return { error: "uploadFailed" };
    }
  } else {
    const { error: createError } = await input.session.supabase.from("import_batches").insert({
      id: input.batchId,
      separate_import: input.separateImport ?? false,
      created_by: input.session.adminId,
      status: "in_review",
      source_filename: input.filename,
      source_bytes: input.bytes.byteLength,
      source_sha256: input.sha256,
      exam_paper_id: answerPaperId,
      storage_path: input.storagePath,
      source_kind: input.kind,
      document_role: "answers",
      answer_key: parsed,
      answer_match_summary: answerMatchSummary,
    });
    if (createError) {
      logImportUploadFailure("batch", createError);
      await removeImportSource(input.storagePath);
      return { error: "uploadFailed" };
    }
  }

  // Persist the source before touching question drafts. A rejected or duplicate
  // document must never make changes to the question import.
  if (targetBatch && answerMatchSummary && matchSummary) {
    const items = new Map(targetBatch.items.map((item) => [item.id, item]));
    let unapplied = 0;
    for (const hit of answerMatchSummary.matched) {
      const item = items.get(hit.itemId);
      if (!item || item.reviewState === "saved" || item.reviewState === "excluded") {
        unapplied += 1;
        continue;
      }
      const { error } = await input.session.supabase.rpc("admin_update_import_batch_item", {
        p_item_id: item.id,
        p_expected_updated_at: item.updatedAt,
        p_working: {
          ...item.working,
          correctOptionLabel: hit.answerLabel,
          explanation: hit.explanation ?? item.working.explanation,
        },
        p_review_state: "pending",
        p_duplicate_decision: item.duplicateDecision,
        p_linked_question_id: item.linkedQuestionId,
        p_answer_confirmed: false,
        p_review_event: "correction",
      });
      if (error) unapplied += 1;
    }
    matchSummary.matched -= unapplied;
    matchSummary.conflicts += unapplied;
  }

  await writeAuditLog({
    adminId: input.session.adminId,
    action: "import_answer_upload",
    entityType: "import_batches",
    entityId: input.batchId,
    metadata: {
      sha256: input.sha256,
      entries: parsed.entries.length,
      conflicts: parsed.conflicts.length,
      matchBatchId: input.matchBatchId,
    },
  });
  return { matchSummary };
}

/**
 * Begin a private signed PDF upload. File bytes never enter the server-action body.
 * Only content.edit (catalogue) admins may permanently delete abandoned imports.
 */
export async function beginImportPdfSignedUploadAction(input: {
  filename: string;
  byteSize: number;
  contentSha256: string;
  documentRole?: string;
  examPaperId?: string | null;
  matchBatchId?: string | null;
  declaredContentKind?: string | null;
  paperSession?: string | null;
  forceNew?: boolean;
}): Promise<ImportPdfSignedBegin> {
  const session = await editor();
  if (!session) return { status: "error", error: "permission" };
  const documentRole = parseDocumentRole(input.documentRole ?? "combined");
  const paperSession = documentRole === "answers" ? null : parseExamPaperSession(input.paperSession);
  if (documentRole !== "answers" && !paperSession) return { status: "error", error: "sessionRequired" };
  const originalName = input.filename.split(/[/\\]/).pop()?.trim() ?? "";
  if (detectImportFileKind(originalName, "application/pdf") !== "pdf") {
    return { status: "error", error: "unsupportedFormat" };
  }
  if (!/^[a-f0-9]{64}$/i.test(input.contentSha256)) return { status: "error", error: "invalid" };
  if (!Number.isFinite(input.byteSize) || input.byteSize < 1 || input.byteSize > MAX_IMPORT_PDF_BYTES) {
    return { status: "error", error: "file_too_large" };
  }

  const sha256 = input.contentSha256.toLowerCase();
  const linkedPaperId = documentRole === "answers" ? null : (input.examPaperId || null);
  if (!input.forceNew) {
    let lookup = await findOpenImportBatchByHash(session.supabase, sha256, session.adminId, linkedPaperId, documentRole);
    if (lookup?.outcome === "resume" && lookup.status === "failed") {
      await retireEmptyFailedImport(session.supabase, lookup.id, session.adminId);
      lookup = await findOpenImportBatchByHash(session.supabase, sha256, session.adminId, linkedPaperId, documentRole);
    }
    if (lookup?.outcome === "published") {
      return { status: "error", error: "duplicatePublishedPaper", duplicatePublished: duplicatePublishedPayload(lookup) };
    }
    if (lookup?.outcome === "resume") {
      await rememberImportSession(session.supabase, lookup.id, paperSession);
      const duplicateExisting = await duplicateExistingPayload(session.supabase, lookup);
      return {
        status: "ok",
        batchId: lookup.id,
        storagePath: "",
        token: "",
        bucket: IMPORT_BUCKET,
        resume: true,
        duplicateExisting,
      };
    }
  }

  const batchId = randomUUID();
  const signed = await createImportPdfSignedUpload(batchId, sha256);
  if (!signed.ok) {
    logImportUploadFailure("sign", new Error(signed.error));
    return { status: "error", error: "storageFailed" };
  }

  const filename = safeImportFilename(originalName, "pdf");
  const declaredContentKind = parseDeclaredContentKind(input.declaredContentKind);
  const { error: createError } = await session.supabase.from("import_batches").insert({
    id: batchId,
    created_by: session.adminId,
    status: "uploaded",
    source_filename: filename,
    source_bytes: Math.floor(input.byteSize),
    source_sha256: sha256,
    separate_import: input.forceNew === true,
    exam_paper_id: linkedPaperId,
    storage_path: signed.storagePath,
    source_kind: "pdf",
    document_role: documentRole,
    paper_session: paperSession,
  });
  if (createError) {
    if (!input.forceNew && isImportResumeShaConflict(createError)) {
      const raced = await findOpenImportBatchByHash(session.supabase, sha256, session.adminId, linkedPaperId, documentRole);
      if (raced?.outcome === "published") {
        await removeImportPdfObject(signed.storagePath);
        return { status: "error", error: "duplicatePublishedPaper", duplicatePublished: duplicatePublishedPayload(raced) };
      }
      if (raced?.outcome === "resume") {
        await removeImportPdfObject(signed.storagePath);
        await rememberImportSession(session.supabase, raced.id, paperSession);
        const duplicateExisting = await duplicateExistingPayload(session.supabase, raced);
        return {
          status: "ok",
          batchId: raced.id,
          storagePath: "",
          token: "",
          bucket: IMPORT_BUCKET,
          resume: true,
          duplicateExisting,
        };
      }
    }
    logImportUploadFailure("batch", createError);
    await removeImportPdfObject(signed.storagePath);
    return { status: "error", error: "uploadFailed" };
  }

  await writeAuditLog({
    adminId: session.adminId,
    action: "import_pdf_signed_begin",
    entityType: "import_batches",
    entityId: batchId,
    metadata: {
      sha256,
      bytes: input.byteSize,
      documentRole,
      matchBatchId: input.matchBatchId ?? null,
      declaredContentKind,
    },
  });

  return {
    status: "ok",
    batchId,
    storagePath: signed.storagePath,
    token: signed.token,
    bucket: signed.bucket,
  };
}

/** After the browser uploads to the signed URL, extract and stage from private storage. */
export async function finalizeImportPdfSignedUploadAction(input: {
  batchId: string;
  documentRole?: string;
  matchBatchId?: string | null;
  declaredContentKind?: string | null;
}): Promise<ImportPdfSignedFinalize> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!/^[0-9a-f-]{36}$/i.test(input.batchId)) return { error: "invalid" };
  const documentRole = parseDocumentRole(input.documentRole ?? "combined");

  const { data: batch, error: batchError } = await session.supabase
    .from("import_batches")
    .select("id, status, storage_path, source_sha256, source_filename, exam_paper_id, created_by")
    .eq("id", input.batchId)
    .maybeSingle();
  if (batchError || !batch) return { error: "notFound" };
  if (batch.created_by !== session.adminId) return { error: "permission" };
  if (batch.status !== "uploaded") return { error: "invalid" };
  const storagePath = typeof batch.storage_path === "string" ? batch.storage_path : "";
  if (!storagePath) return { error: "storageFailed" };

  const downloaded = await downloadImportPdfForFinalize(storagePath);
  if (!downloaded.ok) {
    await discardUnsavedImport(input.batchId);
    await removeImportPdfObject(storagePath);
    return { error: downloaded.error === "file_too_large" ? "file_too_large" : "storageFailed" };
  }
  const bytes = downloaded.bytes;
  const sha256 = sha256Hex(bytes);
  if (typeof batch.source_sha256 === "string" && batch.source_sha256.toLowerCase() !== sha256) {
    await discardUnsavedImport(input.batchId);
    await removeImportPdfObject(storagePath);
    return { error: "uploadFailed" };
  }

  if (documentRole === "answers") {
    const answerResult = await stageAnswerDocument({
      session,
      batchId: input.batchId,
      storagePath,
      filename: String(batch.source_filename ?? "answers.pdf"),
      sha256,
      bytes,
      kind: "pdf",
      matchBatchId: input.matchBatchId ?? null,
      skipInsert: true,
    });
    if (answerResult.error) {
      await discardUnsavedImport(input.batchId);
      await removeImportPdfObject(storagePath);
      return { error: answerResult.error };
    }
    revalidatePath(importRoot);
    return { batchId: input.batchId, role: "answers", matchSummary: answerResult.matchSummary };
  }

  const pdf = await extractImportPdf(bytes);
  if (pdf.status === "rejected") {
    logImportUploadFailure("parse", new Error(pdf.code));
    await discardUnsavedImport(input.batchId);
    await removeImportPdfObject(storagePath);
    return { error: pdf.code === "scanned" ? "needsOcr" : pdf.code };
  }
  const objective = extractQuestions(blocksFromPlainText(pdf.text));
  if (objective.questions.length === 0) {
    await discardUnsavedImport(input.batchId);
    await removeImportPdfObject(storagePath);
    return { error: "unreadable" };
  }
  const declaredContentKind = parseDeclaredContentKind(input.declaredContentKind);
  try {
    await session.supabase
      .from("import_batches")
      .update({ source_bytes: bytes.byteLength, source_sha256: sha256, document_role: documentRole })
      .eq("id", input.batchId);
    await finalizeExtractedBatch(session.supabase, {
      batchId: input.batchId,
      storagePath,
      result: objective,
      declaredContentKind,
    });
    await writeAuditLog({
      adminId: session.adminId,
      action: "import_upload",
      entityType: "import_batches",
      entityId: input.batchId,
      metadata: {
        sha256,
        bytes: bytes.byteLength,
        questions: objective.questions.length,
        sourceKind: "pdf",
        signed: true,
        notes: pdf.notes,
      },
    });
  } catch (error) {
    logImportUploadFailure("stage", error);
    const code = classifyImportUploadFailure(error);
    await discardUnsavedImport(input.batchId);
    await removeImportPdfObject(storagePath);
    return { error: code };
  }

  try {
    const loaded = await loadImportBatch(session.supabase, input.batchId);
    if (loaded?.examPaperId) {
      await linkCompatibleSectionPaper(session.supabase, loaded, loaded.examPaperId);
      const { data: paper } = await session.supabase.from("exam_papers").select("subject_id").eq("id", loaded.examPaperId).maybeSingle();
      if (paper?.subject_id) await attachDuplicateMatches(session.supabase, loaded);
    }
  } catch (error) {
    logImportUploadFailure("review", error);
  }
  try {
    revalidatePath(importRoot);
  } catch (error) {
    logImportUploadFailure("review", error);
  }
  return { batchId: input.batchId, role: documentRole };
}

export async function abortImportPdfSignedUploadAction(batchId: string): Promise<{ ok: true } | { error: string }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return { error: "invalid" };
  const { data: batch } = await session.supabase
    .from("import_batches")
    .select("id, status, storage_path, created_by")
    .eq("id", batchId)
    .maybeSingle();
  if (!batch || batch.created_by !== session.adminId) return { error: "permission" };
  if (batch.status !== "uploaded") return { error: "invalid" };
  const storagePath = typeof batch.storage_path === "string" ? batch.storage_path : null;
  await discardUnsavedImport(batchId);
  await removeImportPdfObject(storagePath);
  revalidatePath(importRoot);
  return { ok: true };
}

export async function attachImportPaperAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const examPaperId = String(formData.get("examPaperId") ?? "");
  if (!batchId || !examPaperId) return { error: "invalid" };
  const batch = await loadImportBatch(session.supabase, batchId);
  const { data: paper } = await session.supabase.from("exam_papers").select("paper_type").eq("id", examPaperId).maybeSingle();
  if (batch) {
    const kinds = batch.items.map((item) => item.itemKind);
    const documentKind = importDocumentKind(kinds, (batch.summary.contentKind as string | null) ?? null) ?? importDocumentKind(kinds, null);
    const conflict = importPaperTypeConflict(documentKind, paper?.paper_type ? String(paper.paper_type) : null);
    if (conflict !== "none") return { error: "paperTypeConflict" };
  }
  const { error } = await session.supabase.from("import_batches").update({ exam_paper_id: examPaperId }).eq("id", batchId);
  if (error) return { error: "saveFailed" };
  const linkedBatch = await loadImportBatch(session.supabase, batchId);
  if (linkedBatch?.examPaperId) {
    const objectiveSection = linkedBatch.sections.find((section) => section.kind === "objective" && !section.examPaperId);
    if (objectiveSection) {
      await session.supabase.rpc("admin_link_import_section_paper", {
        p_section_id: objectiveSection.id,
        p_paper_id: linkedBatch.examPaperId,
      });
    }
    const { data: subjectPaper } = await session.supabase.from("exam_papers").select("subject_id").eq("id", linkedBatch.examPaperId).maybeSingle();
    if (subjectPaper?.subject_id) await attachDuplicateMatches(session.supabase, linkedBatch);
  }
  revalidatePath(importRoot, "layout");
  redirect(importPath(batchId));
}

export type ImportItemState = {
  updatedAt: string;
  reviewState?: string;
  answerConfirmed?: boolean;
  savedQuestionId?: string | null;
  resolvedWarnings?: string[];
  explanation?: string | null;
  held?: boolean;
};

export type UpdateImportItemResult =
  | ({ ok: true } & ImportItemState)
  | { error: ImportSaveError };

function acknowledgeCodes(raw: FormData) {
  const text = String(raw.get("acknowledgeWarnings") ?? "").trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!Array.isArray(parsed)) return null;
    const codes = objectiveSaveAcknowledgements(parsed.filter((code): code is string => typeof code === "string"));
    return codes.length ? codes : null;
  } catch {
    return null;
  }
}

export async function resolveImportWarningAction(formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  const warningCode = String(formData.get("warningCode") ?? "");
  const note = String(formData.get("resolutionNote") ?? "") || null;
  if (!itemId || !expectedUpdatedAt || !warningCode) return { error: "invalid" };

  const { data, error } = await session.supabase.rpc("admin_resolve_import_item_warning", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_warning_code: warningCode,
    p_resolution_note: note,
  });
  if (error) return { error: importSaveError(error) };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  return { ok: true, updatedAt: data as string };
}

export async function saveImportItemAction(_previous: unknown, formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  let expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };
  const working = parseWorking(formData);
  const duplicateDecision = String(formData.get("duplicateDecision") ?? "") || null;
  const linkedQuestionId = String(formData.get("linkedQuestionId") ?? "") || null;
  const reviewCodes = acknowledgeCodes(formData);
  // Persist review acknowledgements first so Confirm and save cannot hang when the
  // generic update path silently skips theory_prompt_in_option (or legacy null item_kind).
  if (reviewCodes?.length) {
    const acknowledged = await session.supabase.rpc("admin_acknowledge_objective_review_warnings", {
      p_item_id: itemId,
      p_expected_updated_at: expectedUpdatedAt,
      p_warning_codes: reviewCodes,
    });
    if (acknowledged.error) {
      const message = acknowledged.error.message ?? "";
      const missingRpc =
        acknowledged.error.code === "PGRST202" ||
        /could not find the function|schema cache/i.test(message);
      if (!missingRpc) return { error: importSaveError(acknowledged.error) };
      // Migration not applied yet — fall through to admin_save_import_item acknowledgements.
    } else {
      const payload = (acknowledged.data ?? {}) as { updatedAt?: string; resolvedWarnings?: string[] };
      if (payload.updatedAt) expectedUpdatedAt = String(payload.updatedAt);
    }
  }
  const { data, error } = await session.supabase.rpc("admin_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: working,
    p_answer_confirmed: formData.get("answerConfirmed") === "true",
    p_acknowledge_warnings: reviewCodes,
    p_duplicate_decision: duplicateDecision,
    p_linked_question_id: linkedQuestionId,
  });
  if (error) return { error: importSaveError(error) };
  const state = (data ?? {}) as {
    updatedAt?: string;
    reviewState?: string;
    answerConfirmed?: boolean;
    savedQuestionId?: string | null;
    resolvedWarnings?: string[];
    explanation?: string | null;
    held?: boolean;
  };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return {
    ok: true,
    updatedAt: String(state.updatedAt ?? ""),
    reviewState: state.reviewState,
    answerConfirmed: state.answerConfirmed,
    savedQuestionId: state.savedQuestionId ?? null,
    resolvedWarnings: state.resolvedWarnings,
    explanation: state.explanation ?? working.explanation,
    held: Boolean(state.held),
  };
}

export async function updateImportItemAction(_previous: unknown, formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };

  const working = parseWorking(formData);
  const reviewState = String(formData.get("reviewState") ?? "pending");
  const duplicateDecision = String(formData.get("duplicateDecision") ?? "") || null;
  const linkedQuestionId = String(formData.get("linkedQuestionId") ?? "") || null;
  const answerConfirmed = formData.get("answerConfirmed") === "true";
  const reviewEvent = String(formData.get("reviewEvent") ?? "") || null;
  const eventRef = String(formData.get("eventRef") ?? "") || null;

  const { data, error } = await session.supabase.rpc("admin_update_import_batch_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: working,
    p_review_state: reviewState,
    p_duplicate_decision: duplicateDecision,
    p_linked_question_id: linkedQuestionId,
    p_answer_confirmed: answerConfirmed,
    p_review_event: reviewEvent,
    p_event_ref: eventRef,
    p_acknowledge_warnings: acknowledgeCodes(formData),
  });
  if (error) return { error: importSaveError(error) };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  return { ok: true, updatedAt: data as string };
}

export async function approveAndSaveImportItemAction(_previous: unknown, formData: FormData): Promise<UpdateImportItemResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const itemId = String(formData.get("itemId") ?? "");
  const expectedUpdatedAt = String(formData.get("expectedUpdatedAt") ?? "");
  if (!itemId || !expectedUpdatedAt) return { error: "invalid" };
  const working = parseWorking(formData);
  const duplicateDecision = String(formData.get("duplicateDecision") ?? "") || null;
  const linkedQuestionId = String(formData.get("linkedQuestionId") ?? "") || null;
  const { data, error } = await session.supabase.rpc("admin_approve_and_save_import_item", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_working: working,
    p_answer_confirmed: formData.get("answerConfirmed") === "true",
    p_acknowledge_warnings: acknowledgeCodes(formData),
    p_duplicate_decision: duplicateDecision,
    p_linked_question_id: linkedQuestionId,
  });
  if (error) return { error: importSaveError(error) };
  const state = (data ?? {}) as {
    updatedAt?: string;
    reviewState?: string;
    answerConfirmed?: boolean;
    savedQuestionId?: string | null;
    resolvedWarnings?: string[];
    explanation?: string | null;
  };
  const batchId = String(formData.get("batchId") ?? "");
  revalidatePath(importRoot, "layout");
  if (batchId) revalidatePath(importPath(batchId));
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return {
    ok: true,
    updatedAt: String(state.updatedAt ?? ""),
    reviewState: state.reviewState,
    answerConfirmed: state.answerConfirmed,
    savedQuestionId: state.savedQuestionId ?? null,
    resolvedWarnings: state.resolvedWarnings,
    explanation: state.explanation ?? working.explanation,
  };
}

export type ImportItemVersion = {
  id: string;
  updatedAt: string;
};

export async function bulkConfirmImportAnswersAction(
  formData: FormData,
  itemIds?: string[],
): Promise<
  | { error: "permission" | "notFound" | "saveFailed" }
  | { ok: true; count: number; items: ImportItemVersion[] }
> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  const ids = (itemIds ?? formData.getAll("itemId").map((value) => String(value)).filter(Boolean));
  // Rollout: migrate 100 before shipping selected-item confirms. Until then, omit
  // p_item_ids so the currently deployed one-argument RPC still accepts confirm-all.
  // After 100, PostgreSQL default null keeps one-argument PostgREST calls valid.
  const rpcArgs: { p_batch_id: string; p_item_ids?: string[] } = { p_batch_id: batchId };
  if (ids.length) rpcArgs.p_item_ids = ids;
  const { data, error } = await session.supabase.rpc("admin_bulk_confirm_import_answers", rpcArgs);
  if (error) return { error: "saveFailed" };
  const payload = (data ?? {}) as { count?: number; items?: { id?: string; updatedAt?: string }[] } | number;
  const count = typeof payload === "number" ? payload : Number(payload.count ?? 0);
  const items = typeof payload === "number"
    ? []
    : (payload.items ?? []).flatMap((item) => {
        const id = String(item.id ?? "");
        const updatedAt = String(item.updatedAt ?? "");
        return id && updatedAt ? [{ id, updatedAt }] : [];
      });
  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_confirm",
    entityType: "import_batches",
    entityId: batchId,
    metadata: { count },
  });
  revalidatePath(importPath(batchId));
  return { ok: true, count, items };
}

export type ConfirmAndSaveSelectedReport = {
  saved: { itemId: string; sourceNumber: number | null; questionId: string | null }[];
  alreadySaved: { itemId: string; sourceNumber: number | null }[];
  needsReview: { itemId: string; sourceNumber: number | null; reason: string }[];
  updatedVersions: ImportItemVersion[];
};

/**
 * Confirms and saves selected eligible objective items (including answers attached from a
 * separate answer key) through the same per-item confirmation and draft-save RPCs.
 * Unselected items are untouched; already-saved items are skipped; blockers are reported by number.
 */
export async function confirmAndSaveSelectedImportItemsAction(
  batchId: string,
  itemIds: string[],
): Promise<{ error: "permission" | "notFound" | "invalid" } | ({ ok: true } & ConfirmAndSaveSelectedReport)> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const uniqueIds = [...new Set(itemIds.filter(Boolean))];
  if (!batchId || uniqueIds.length === 0) return { error: "invalid" };

  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };

  const byId = new Map(batch.items.map((item) => [item.id, item]));
  const saved: ConfirmAndSaveSelectedReport["saved"] = [];
  const alreadySaved: ConfirmAndSaveSelectedReport["alreadySaved"] = [];
  const needsReview: ConfirmAndSaveSelectedReport["needsReview"] = [];
  const updatedVersions: ImportItemVersion[] = [];

  for (const id of uniqueIds) {
    const item = byId.get(id);
    if (!item) continue;

    if (item.reviewState === "saved" || item.savedQuestionId) {
      alreadySaved.push({ itemId: item.id, sourceNumber: item.sourceNumber });
      continue;
    }
    if (item.reviewState === "excluded") {
      needsReview.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: "excluded" });
      continue;
    }
    if (item.itemKind === "theory") {
      needsReview.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: "theory_separate" });
      continue;
    }

    const unresolvedBlocking = item.warnings.filter(
      (warning) =>
        warning.severity === "error" &&
        warning.code !== "missing_answer_candidate" &&
        !item.resolvedWarnings.includes(warning.code),
    );
    if (unresolvedBlocking.length > 0) {
      const hasFigure = unresolvedBlocking.some((w) => w.code === "unsupported_content");
      needsReview.push({
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        reason: hasFigure ? "missing_figure" : "blocking_warning",
      });
      continue;
    }

    const options = item.working.options;
    const labels = options.map((opt) => opt.label.trim().toUpperCase()).filter(Boolean);
    const uniqueLabels = new Set(labels);
    const selectedLabel = item.working.correctOptionLabel?.trim().toUpperCase() ?? "";
    const matchingOptions = options.filter((opt) => opt.label.trim().toUpperCase() === selectedLabel);

    if (options.length < 2 || uniqueLabels.size !== options.length || !selectedLabel || matchingOptions.length !== 1) {
      needsReview.push({
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        reason: "missing_or_ambiguous_answer",
      });
      continue;
    }

    let currentUpdatedAt = item.updatedAt;
    if (!item.answerConfirmed) {
      const { data: confirmedRow, error: confirmError } = await session.supabase.rpc("admin_update_import_batch_item", {
        p_item_id: item.id,
        p_expected_updated_at: currentUpdatedAt,
        p_working: item.working,
        p_review_state: "approved",
        p_duplicate_decision: item.duplicateDecision,
        p_linked_question_id: item.linkedQuestionId,
        p_answer_confirmed: true,
        p_review_event: "answer_confirmed",
      });
      if (confirmError) {
        needsReview.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: "confirm_failed" });
        continue;
      }
      const returnedUpdatedAt =
        typeof confirmedRow === "string"
          ? confirmedRow
          : confirmedRow && typeof confirmedRow === "object" && "updated_at" in confirmedRow
            ? String((confirmedRow as { updated_at?: unknown }).updated_at ?? "")
            : "";
      if (returnedUpdatedAt) {
        currentUpdatedAt = returnedUpdatedAt;
        updatedVersions.push({ id: item.id, updatedAt: returnedUpdatedAt });
      }
    }

    const acknowledgeWarnings = item.warnings
      .filter((w) => w.code === "missing_answer_candidate" && !item.resolvedWarnings.includes(w.code))
      .map((w) => w.code);

    const { data: saveData, error: saveError } = await session.supabase.rpc("admin_save_import_item", {
      p_item_id: item.id,
      p_expected_updated_at: currentUpdatedAt,
      p_working: item.working,
      p_answer_confirmed: true,
      p_acknowledge_warnings: acknowledgeWarnings.length > 0 ? acknowledgeWarnings : null,
      p_duplicate_decision: item.duplicateDecision,
      p_linked_question_id: item.linkedQuestionId,
    });
    if (saveError) {
      const parsed = importSaveError(saveError);
      needsReview.push({
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        reason: parsed ?? "save_failed",
      });
      continue;
    }
    const savePayload = (saveData ?? {}) as {
      savedQuestionId?: unknown;
      updatedAt?: unknown;
      reviewState?: unknown;
    };
    const savedUpdatedAt = savePayload.updatedAt ? String(savePayload.updatedAt) : currentUpdatedAt;
    if (savedUpdatedAt) updatedVersions.push({ id: item.id, updatedAt: savedUpdatedAt });
    if (savePayload.reviewState && savePayload.reviewState !== "saved") {
      needsReview.push({
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        reason: "save_failed",
      });
      continue;
    }
    saved.push({
      itemId: item.id,
      sourceNumber: item.sourceNumber,
      questionId: savePayload.savedQuestionId ? String(savePayload.savedQuestionId) : null,
    });
  }

  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_confirm",
    entityType: "import_batches",
    entityId: batchId,
    metadata: {
      selected: uniqueIds.length,
      saved: saved.length,
      alreadySaved: alreadySaved.length,
      needsReview: needsReview.length,
    },
  });
  revalidatePath(importPath(batchId));
  return { ok: true, saved, alreadySaved, needsReview, updatedVersions };
}

export async function loadImportItemVersionAction(itemId: string): Promise<
  | { error: "permission" | "notFound" }
  | {
      ok: true;
      updatedAt: string;
      questionText: string;
      explanation: string;
      answerLabel: string;
      answerConfirmed: boolean;
      working: ImportWorking;
    }
> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase
    .from("import_batch_items")
    .select("working, updated_at, answer_confirmed")
    .eq("id", itemId)
    .maybeSingle();
  if (error || !data) return { error: "notFound" };
  const raw = data.working && typeof data.working === "object" ? data.working as Partial<ImportWorking> : {};
  const working: ImportWorking = {
    questionText: String(raw.questionText ?? ""),
    options: Array.isArray(raw.options) ? raw.options.map((option) => ({
      label: String(option.label ?? ""),
      text: String(option.text ?? ""),
    })) : [],
    correctOptionLabel: raw.correctOptionLabel ?? null,
    explanation: raw.explanation ?? null,
    topicId: raw.topicId ?? null,
    difficulty: raw.difficulty ?? null,
    sourceLabel: raw.sourceLabel ?? null,
  };
  return {
    ok: true,
    updatedAt: String(data.updated_at ?? ""),
    questionText: working.questionText,
    explanation: String(working.explanation ?? ""),
    answerLabel: String(working.correctOptionLabel ?? ""),
    answerConfirmed: Boolean(data.answer_confirmed),
    working,
  };
}

export type BulkSaveEntry = { itemId: string; expectedUpdatedAt: string };

export async function listReadyWorkspaceImportItemsAction(batchIds: string[]) {
  const session = await editor();
  if (!session || !Array.isArray(batchIds) || batchIds.length > 12) return [];
  const valid = [...new Set(batchIds)].filter((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id));
  const snapshots: { batchId: string; entries: BulkSaveEntry[] }[] = [];
  for (const batchId of valid) {
    const batch = await loadImportBatch(session.supabase, batchId);
    if (!batch) continue;
    snapshots.push({
      batchId,
      entries: batch.items
        .filter((item) => item.itemKind === "objective" && !item.savedQuestionId && importUiStatus(item) === "ready")
        .map((item) => ({ itemId: item.id, expectedUpdatedAt: item.updatedAt })),
    });
  }
  return snapshots;
}

export type BulkSaveItemResult = {
  itemId: string;
  outcome: "saved" | "already_saved" | "needs_review" | "skipped" | "failed";
  /** The row's version after this call, exactly as PostgreSQL returned it. */
  updatedAt?: string;
  reviewState?: string;
  savedQuestionId?: string | null;
  error?: ImportSaveError | "busy" | "paperTypeConflict";
};

export type BulkSaveResult =
  | { error: "permission" | "notFound" | "paperRequired" | "invalid" | "paperTypeConflict" | "mixedCapacity" }
  | { ok: true; results: BulkSaveItemResult[] };

/** A few items per call keeps progress visible without one request per question. */
const BULK_SAVE_CHUNK_LIMIT = 8;

/**
 * One at a time, in the order given. Saves lock the batch row and the paper, so parallel calls
 * would only queue behind each other.
 */
async function inOrder<T, R>(values: T[], run: (value: T) => Promise<R>) {
  const results: R[] = [];
  for (const value of values) results.push(await run(value));
  return results;
}

/**
 * Saves stored working copies through admin_save_import_item, the same function as the editor's Save.
 * It never confirms answers or acknowledges warnings: only items that already pass every check are written,
 * each against the exact version the caller last saw.
 */
export async function saveReadyImportItemsAction(batchId: string, entries: BulkSaveEntry[]): Promise<BulkSaveResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!batchId || !Array.isArray(entries) || entries.length === 0 || entries.length > BULK_SAVE_CHUNK_LIMIT) return { error: "invalid" };
  if (entries.some((entry) => !entry?.itemId || !entry.expectedUpdatedAt)) return { error: "invalid" };

  const { data: batchRow } = await session.supabase.from("import_batches").select("id, exam_paper_id").eq("id", batchId).maybeSingle();
  if (!batchRow) return { error: "notFound" };

  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  const kinds = batch.items.map((item) => item.itemKind);
  const documentKind = importDocumentKind(kinds, (batch.summary.contentKind as string | null) ?? null) ?? importDocumentKind(kinds, null);
  const sectionPaperFacts = batch.sections.map((section) => ({
    kind: section.kind,
    paperType: section.linkedPaper?.paperType ?? null,
  }));
  const mixedResolved = importResolvedPaperTypeConflict({
    documentKind,
    batchPaperType: batch.paperType ?? null,
    sections: sectionPaperFacts,
  }) === "none";
  // Section-linked items save against their own paper. Only fall back to the batch Mixed check
  // when an entry has no section paper of its own.
  const entryPaperOk = entries.every((entry) => {
    const item = batch.items.find((row) => row.id === entry.itemId);
    if (!item) return false;
    const section = item.sectionId ? batch.sections.find((row) => row.id === item.sectionId) : null;
    if (section?.examPaperId) {
      const kind = item.itemKind === "theory" ? "theory" : "objective";
      return importSectionPaperCompatible(kind, section.linkedPaper?.paperType ?? null);
    }
    return mixedResolved && Boolean(batchRow.exam_paper_id);
  });
  if (!entryPaperOk) {
    const anyPaper = entries.some((entry) => {
      const item = batch.items.find((row) => row.id === entry.itemId);
      if (!item) return false;
      if (item.sectionId && batch.sections.some((row) => row.id === item.sectionId && row.examPaperId)) return true;
      return Boolean(batchRow.exam_paper_id);
    });
    return { error: anyPaper ? "paperTypeConflict" : "paperRequired" };
  }

  const savingOntoMixed = entries.some((entry) => {
    const item = batch.items.find((row) => row.id === entry.itemId);
    if (!item) return false;
    const section = item.sectionId ? batch.sections.find((row) => row.id === item.sectionId) : null;
    return (section?.linkedPaper?.paperType ?? batch.paperType) === "mixed";
  });
  if (savingOntoMixed) {
    const capacity = mixedImportCapacityViolation(
      entries.map((entry) => {
        const item = batch.items.find((row) => row.id === entry.itemId);
        return { itemKind: item?.itemKind, sourceNumber: item?.sourceNumber ?? null };
      }),
    );
    if (capacity) return { error: "mixedCapacity" };
  }

  const { data: rows, error: rowsError } = await session.supabase
    .from("import_batch_items")
    .select("*")
    .eq("batch_id", batchId)
    .in("id", entries.map((entry) => entry.itemId));
  if (rowsError) return { error: "notFound" };
  const byId = new Map((rows ?? []).map((row) => [String((row as { id: unknown }).id), row as Record<string, unknown>]));

  const results = await inOrder(entries, async (entry): Promise<BulkSaveItemResult> => {
    const raw = byId.get(entry.itemId);
    if (!raw) return { itemId: entry.itemId, outcome: "failed", error: "saveFailed" };
    const item = mapImportItemRow(raw);
    const status = importUiStatus(item);
    const current = { itemId: item.id, updatedAt: item.updatedAt, reviewState: item.reviewState, savedQuestionId: item.savedQuestionId };
    if (status === "saved") return { ...current, outcome: "already_saved" };
    if (status === "skipped") return { ...current, outcome: "skipped" };
    if (status === "needs_review") return { ...current, outcome: "needs_review" };

    if (raw.item_kind === "theory") return { itemId: entry.itemId, outcome: "needs_review" };
    const { data, error } = await session.supabase.rpc("admin_save_import_item", {
      p_item_id: item.id,
      p_expected_updated_at: entry.expectedUpdatedAt,
      p_working: raw.working,
      p_answer_confirmed: item.answerConfirmed,
      p_acknowledge_warnings: null,
      p_duplicate_decision: item.duplicateDecision,
      p_linked_question_id: item.linkedQuestionId,
    });
    if (error) {
      return { itemId: item.id, outcome: "failed", error: error.code === "55P03" ? "busy" : importSaveError(error) };
    }
    const state = (data ?? {}) as { updatedAt?: string; reviewState?: string; savedQuestionId?: string | null };
    return {
      itemId: item.id,
      outcome: state.reviewState === "saved" ? "saved" : "needs_review",
      updatedAt: String(state.updatedAt ?? ""),
      reviewState: state.reviewState,
      savedQuestionId: state.savedQuestionId ?? null,
    };
  });

  if (results.some((result) => result.outcome === "saved")) {
    revalidatePath(importRoot, "layout");
    revalidatePath(importPath(batchId));
    revalidatePath(adminRoutes.questions, "layout");
    revalidatePath(adminRoutes.examPapers, "layout");
  }
  return { ok: true, results };
}

export async function recordBulkImportSaveAction(batchId: string, summary: { saved: number; alreadySaved: number; needsReview: number; failed: number }) {
  const session = await editor();
  if (!session) return { error: "permission" as const };
  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_save",
    entityType: "import_batches",
    entityId: batchId,
    metadata: {
      saved: Number(summary.saved) || 0,
      alreadySaved: Number(summary.alreadySaved) || 0,
      needsReview: Number(summary.needsReview) || 0,
      failed: Number(summary.failed) || 0,
    },
  });
  return { ok: true as const };
}

export type ExactReusePreviewResult =
  | { error: "permission" | "notFound" | "paperRequired" }
  | {
      ok: true;
      matches: ExactReusePreviewRow[];
      rejected: { itemId: string; sourceNumber: number | null; reason: ExactReuseRejectReason }[];
    };

export type ExactReuseConfirmResult =
  | { error: "permission" | "notFound" | "paperRequired" | "invalid" }
  | {
      ok: true;
      linked: number;
      alreadySaved: number;
      failed: { itemId: string; sourceNumber: number | null; reason: ExactReuseRejectReason | ImportSaveError | "busy" | "stale" }[];
      results: BulkSaveItemResult[];
    };

function theoryReuseFromImportItem(theory: Parameters<typeof theoryReuseScan>[0], rubric: { partKey: string; pointText: string; marks: number }[] = [], assetPaths: string[] = []): TheoryReuseDetails {
  const scan = theoryReuseScan(theory);
  return theoryReuseDetailsFromParts({
    parts: scan.parts,
    solutions: scan.solutions,
    rubric,
    assetTexts: scan.assetTexts,
    assetPaths,
  });
}

function isImportResumeShaConflict(error: { code?: string | null; message?: string | null } | null | undefined) {
  if (!error) return false;
  if (error.code === "23505") return true;
  const message = error.message ?? "";
  return /import_batches_resume_sha_idx|source_sha256/i.test(message);
}

async function loadBankReuseCandidates(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  questionIds: string[],
): Promise<Map<string, BankReuseCandidate>> {
  const map = new Map<string, BankReuseCandidate>();
  const unique = [...new Set(questionIds.filter(Boolean))];
  if (!unique.length) return map;
  const { data: questions } = await supabase
    .from("questions")
    .select("id, subject_id, question_type, question_text")
    .in("id", unique);
  const { data: options } = await supabase
    .from("question_options")
    .select("question_id, option_label, option_text, is_correct, display_order")
    .in("question_id", unique)
    .order("display_order", { ascending: true });
  const { data: parts } = await supabase
    .from("theory_question_parts")
    .select("question_id, stable_key, prompt, marks, display_order, source_label")
    .in("question_id", unique)
    .order("display_order", { ascending: true });
  const { data: solutions } = await supabase
    .from("theory_suggested_solutions")
    .select("question_id, stable_key, working_content")
    .in("question_id", unique);
  const { data: markingPoints } = await supabase
    .from("theory_marking_points")
    .select("question_id, point_text, marks, display_order, part_id, theory_question_parts(stable_key)")
    .in("question_id", unique)
    .order("display_order", { ascending: true });
  const optionsByQuestion = new Map<string, { label: string; text: string; isCorrect: boolean }[]>();
  for (const row of options ?? []) {
    const questionId = String((row as { question_id: unknown }).question_id);
    const list = optionsByQuestion.get(questionId) ?? [];
    list.push({
      label: String((row as { option_label: unknown }).option_label ?? ""),
      text: String((row as { option_text: unknown }).option_text ?? ""),
      isCorrect: Boolean((row as { is_correct: unknown }).is_correct),
    });
    optionsByQuestion.set(questionId, list);
  }
  const partsByQuestion = new Map<string, string>();
  const reuseParts = new Map<string, { stableKey: string; prompt: string; marks: number | null; label: string }[]>();
  const assetTexts = new Map<string, string[]>();
  for (const row of parts ?? []) {
    const questionId = String((row as { question_id: unknown }).question_id);
    const prompt = String((row as { prompt: unknown }).prompt ?? "");
    const stableKey = String((row as { stable_key: unknown }).stable_key ?? "");
    const piece = `${stableKey}|${prompt.replace(/\s+/g, " ").trim()}`;
    const previous = partsByQuestion.get(questionId);
    partsByQuestion.set(questionId, previous ? `${previous}::${piece}` : piece);
    const list = reuseParts.get(questionId) ?? [];
    const marksRaw = (row as { marks: unknown }).marks;
    list.push({
      stableKey,
      prompt,
      marks: marksRaw == null || marksRaw === "" ? null : Number(marksRaw),
      label: String((row as { source_label: unknown }).source_label ?? ""),
    });
    reuseParts.set(questionId, list);
    const texts = assetTexts.get(questionId) ?? [];
    texts.push(prompt);
    assetTexts.set(questionId, texts);
  }
  const solutionsByQuestion = new Map<string, { key: string; text: string }[]>();
  for (const row of solutions ?? []) {
    const questionId = String((row as { question_id: unknown }).question_id);
    const key = String((row as { stable_key: unknown }).stable_key ?? "");
    const content = (row as { working_content: unknown }).working_content;
    const blocks = content && typeof content === "object" && Array.isArray((content as { blocks?: unknown }).blocks)
      ? ((content as { blocks: { text?: string }[] }).blocks ?? [])
      : [];
    const text = blocks.map((block) => String(block?.text ?? "")).join("\n");
    const list = solutionsByQuestion.get(questionId) ?? [];
    list.push({ key, text });
    solutionsByQuestion.set(questionId, list);
    const texts = assetTexts.get(questionId) ?? [];
    texts.push(text);
    assetTexts.set(questionId, texts);
  }
  const rubricByQuestion = new Map<string, { partKey: string; pointText: string; marks: number | string }[]>();
  for (const row of markingPoints ?? []) {
    const questionId = String((row as { question_id: unknown }).question_id);
    const part = (row as { theory_question_parts?: { stable_key?: string } | { stable_key?: string }[] | null }).theory_question_parts;
    const partKey = Array.isArray(part) ? String(part[0]?.stable_key ?? "") : String(part?.stable_key ?? "");
    const list = rubricByQuestion.get(questionId) ?? [];
    list.push({
      partKey,
      pointText: String((row as { point_text: unknown }).point_text ?? ""),
      marks: (row as { marks: unknown }).marks as number | string,
    });
    rubricByQuestion.set(questionId, list);
  }
  for (const row of questions ?? []) {
    const id = String((row as { id: unknown }).id);
    const opts = optionsByQuestion.get(id) ?? [];
    const correct = opts.find((option) => option.isCorrect)?.label ?? null;
    const questionText = String((row as { question_text: unknown }).question_text ?? "");
    const questionType = String((row as { question_type: unknown }).question_type ?? "");
    const texts = [...(assetTexts.get(id) ?? []), questionText];
    map.set(id, {
      id,
      subjectId: String((row as { subject_id: unknown }).subject_id ?? ""),
      questionType,
      questionText,
      options: opts.map((option) => ({ label: option.label, text: option.text })),
      correctOptionLabel: correct,
      preview: questionText.slice(0, 160),
      theoryPartSignature: questionType === "theory" ? partsByQuestion.get(id) ?? "" : null,
      theoryReuse:
        questionType === "theory"
          ? theoryReuseDetailsFromParts({
              parts: reuseParts.get(id) ?? [],
              solutions: solutionsByQuestion.get(id) ?? [],
              rubric: rubricByQuestion.get(id) ?? [],
              assetTexts: texts,
            })
          : null,
    });
  }
  return map;
}

function subjectIdForImportItem(
  batch: NonNullable<Awaited<ReturnType<typeof loadImportBatch>>>,
  item: (typeof batch.items)[number],
  papersById: Map<string, string | null>,
): string | null {
  const section = item.sectionId ? batch.sections.find((row) => row.id === item.sectionId) : null;
  const paperId = section?.examPaperId ?? batch.examPaperId;
  if (!paperId) return null;
  return papersById.get(paperId) ?? null;
}

/** Preview verified exact bank matches eligible for reuse (never uses similarity alone). */
export async function previewBulkLinkExactMatchesAction(batchId: string): Promise<ExactReusePreviewResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  await attachDuplicateMatches(session.supabase, batch);

  const paperIds = [
    batch.examPaperId,
    ...batch.sections.map((section) => section.examPaperId),
  ].filter((id): id is string => Boolean(id));
  if (!paperIds.length) return { error: "paperRequired" };
  const { data: paperRows } = await session.supabase.from("exam_papers").select("id, subject_id").in("id", paperIds);
  const papersById = new Map((paperRows ?? []).map((row) => [String(row.id), row.subject_id ? String(row.subject_id) : null]));

  const candidateIds = batch.items.flatMap((item) =>
    item.duplicateMatches.filter((match) => match.kind === "exact" && match.questionId).map((match) => String(match.questionId)),
  );
  const bankById = await loadBankReuseCandidates(session.supabase, candidateIds);
  const paperQuestionIds = new Set<string>();
  const { data: memberships } = await session.supabase.from("exam_paper_questions").select("question_id").in("paper_id", paperIds);
  for (const row of memberships ?? []) paperQuestionIds.add(String((row as { question_id: unknown }).question_id));

  const matches: ExactReusePreviewRow[] = [];
  const rejected: { itemId: string; sourceNumber: number | null; reason: ExactReuseRejectReason }[] = [];
  for (const item of batch.items) {
    if (item.reviewState === "saved" && item.savedQuestionId) {
      rejected.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: "saved" });
      continue;
    }
    const subjectId = subjectIdForImportItem(batch, item, papersById);
    if (!subjectId) {
      rejected.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: "conflict" });
      continue;
    }
    const verified = verifiedExactBankReuse({
      subjectId,
      itemKind: item.itemKind,
      working: item.working,
      matches: item.duplicateMatches,
      bankById,
      theoryPartSignature: item.itemKind === "theory" ? theoryPartSignature(item.theory) : null,
      theoryReuse:
        item.itemKind === "theory"
          ? theoryReuseFromImportItem(
              item.theory,
              item.theory?.rubric ?? [],
              (item.theory?.assets ?? []).map((asset) => asset.storagePath).filter((path): path is string => Boolean(path)),
            )
          : null,
    });
    if (!verified.ok) {
      rejected.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: verified.reason });
      continue;
    }
    matches.push({
      itemId: item.id,
      sourceNumber: item.sourceNumber,
      itemKind: item.itemKind === "theory" ? "theory" : "objective",
      stemPreview: item.working.questionText.slice(0, 160),
      bankQuestionId: verified.bank.id,
      bankPreview: verified.bank.preview,
      correctLabel: item.working.correctOptionLabel,
      bankCorrectLabel: verified.bank.correctOptionLabel,
      alreadyOnLinkedPaper: paperQuestionIds.has(verified.bank.id),
    });
  }
  return { ok: true, matches, rejected };
}

/** Link and complete verified exact matches without creating new bank questions. */
export async function confirmBulkLinkExactMatchesAction(
  batchId: string,
  itemIds: string[],
): Promise<ExactReuseConfirmResult> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!itemIds.length) return { error: "invalid" };
  const batch = await loadImportBatch(session.supabase, batchId);
  if (!batch) return { error: "notFound" };
  await attachDuplicateMatches(session.supabase, batch);

  const paperIds = [
    batch.examPaperId,
    ...batch.sections.map((section) => section.examPaperId),
  ].filter((id): id is string => Boolean(id));
  if (!paperIds.length) return { error: "paperRequired" };
  const { data: paperRows } = await session.supabase.from("exam_papers").select("id, subject_id").in("id", paperIds);
  const papersById = new Map((paperRows ?? []).map((row) => [String(row.id), row.subject_id ? String(row.subject_id) : null]));

  const wanted = new Set(itemIds);
  const candidates = batch.items.filter((item) => wanted.has(item.id));
  const bankById = await loadBankReuseCandidates(
    session.supabase,
    candidates.flatMap((item) =>
      item.duplicateMatches.filter((match) => match.kind === "exact" && match.questionId).map((match) => String(match.questionId)),
    ),
  );

  let linked = 0;
  let alreadySaved = 0;
  const failed: {
    itemId: string;
    sourceNumber: number | null;
    reason: ExactReuseRejectReason | ImportSaveError | "busy" | "stale";
  }[] = [];
  const results: BulkSaveItemResult[] = [];

  for (const item of candidates) {
    if (item.reviewState === "saved" && item.savedQuestionId) {
      alreadySaved += 1;
      results.push({
        itemId: item.id,
        outcome: "already_saved",
        updatedAt: item.updatedAt,
        reviewState: item.reviewState,
        savedQuestionId: item.savedQuestionId,
      });
      continue;
    }
    const subjectId = subjectIdForImportItem(batch, item, papersById);
    if (!subjectId) {
      failed.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: "conflict" });
      continue;
    }
    const verified = verifiedExactBankReuse({
      subjectId,
      itemKind: item.itemKind,
      working: item.working,
      matches: item.duplicateMatches,
      bankById,
      theoryPartSignature: item.itemKind === "theory" ? theoryPartSignature(item.theory) : null,
      theoryReuse:
        item.itemKind === "theory"
          ? theoryReuseFromImportItem(
              item.theory,
              item.theory?.rubric ?? [],
              (item.theory?.assets ?? []).map((asset) => asset.storagePath).filter((path): path is string => Boolean(path)),
            )
          : null,
    });
    if (!verified.ok) {
      failed.push({ itemId: item.id, sourceNumber: item.sourceNumber, reason: verified.reason });
      continue;
    }

    if (item.itemKind === "theory") {
      const { data, error } = await session.supabase.rpc("admin_link_theory_import_item", {
        p_item_id: item.id,
        p_expected_updated_at: item.updatedAt,
        p_linked_question_id: verified.bank.id,
      });
      if (error) {
        failed.push({
          itemId: item.id,
          sourceNumber: item.sourceNumber,
          reason: error.code === "55P03" ? "busy" : error.message?.includes("IMPORT_CONFLICT") ? "stale" : importSaveError(error),
        });
        results.push({ itemId: item.id, outcome: "failed", error: importSaveError(error) });
        continue;
      }
      linked += 1;
      results.push({
        itemId: item.id,
        outcome: "saved",
        updatedAt: new Date().toISOString(),
        reviewState: "saved",
        savedQuestionId: data ? String(data) : verified.bank.id,
      });
      continue;
    }

    const { data, error } = await session.supabase.rpc("admin_save_import_item", {
      p_item_id: item.id,
      p_expected_updated_at: item.updatedAt,
      p_working: item.working,
      p_answer_confirmed: true,
      p_acknowledge_warnings: null,
      p_duplicate_decision: "link_existing",
      p_linked_question_id: verified.bank.id,
    });
    if (error) {
      failed.push({
        itemId: item.id,
        sourceNumber: item.sourceNumber,
        reason: error.code === "55P03" ? "busy" : error.message?.includes("UPDATED_AT") ? "stale" : importSaveError(error),
      });
      results.push({ itemId: item.id, outcome: "failed", error: importSaveError(error) });
      continue;
    }
    const state = (data ?? {}) as { updatedAt?: string; reviewState?: string; savedQuestionId?: string | null };
    if (state.reviewState === "saved") linked += 1;
    results.push({
      itemId: item.id,
      outcome: state.reviewState === "saved" ? "saved" : "needs_review",
      updatedAt: String(state.updatedAt ?? ""),
      reviewState: state.reviewState,
      savedQuestionId: state.savedQuestionId ?? verified.bank.id,
    });
  }

  await writeAuditLog({
    adminId: session.adminId,
    action: "import_bulk_link_exact",
    entityType: "import_batches",
    entityId: batchId,
    metadata: { linked, alreadySaved, failed: failed.length, requested: itemIds.length },
  });
  revalidatePath(importRoot, "layout");
  revalidatePath(importPath(batchId));
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true, linked, alreadySaved, failed, results };
}

export async function abandonImportBatchAction(formData: FormData) {
  const session = await editor();
  if (!session) return { error: "permission" };
  const batchId = String(formData.get("batchId") ?? "");
  if (!batchId) return { error: "invalid" };
  const { data: batch } = await session.supabase.from("import_batches").select("id, status").eq("id", batchId).maybeSingle();
  if (!batch) return { error: "notFound" };
  const { error } = await session.supabase.rpc("admin_set_import_archive_state", {
    p_batch_id: batchId, p_archived: true, p_expected_status: batch.status,
  });
  if (error) return { error: "saveFailed" };
  revalidatePath(importRoot);
  return { ok: true };
}

/** Restore an archived (abandoned) import to in_review without touching saved questions or paper links. */
export async function restoreImportBatchAction(batchId: string): Promise<{ ok: true } | { error: ImportSaveError | "notFound" }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!batchId) return { error: "invalid" };
  const { data: batch } = await session.supabase.from("import_batches").select("id, status").eq("id", batchId).maybeSingle();
  if (!batch) return { error: "notFound" };
  if (batch.status !== "abandoned") return { error: "invalid" };
  const { error } = await session.supabase.rpc("admin_set_import_archive_state", {
    p_batch_id: batchId, p_archived: false, p_expected_status: "abandoned",
  });
  if (error) return { error: "saveFailed" };
  revalidatePath(importRoot);
  revalidatePath(importPath(batchId));
  return { ok: true };
}

export async function archiveImportBatchAction(batchId: string): Promise<{ ok: true } | { error: ImportSaveError | "notFound" }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!batchId) return { error: "invalid" };
  const formData = new FormData();
  formData.set("batchId", batchId);
  const result = await abandonImportBatchAction(formData);
  if ("error" in result && result.error) return { error: result.error as ImportSaveError };
  return { ok: true };
}

export type ImportReparsePreview = {
  matched: number;
  unchanged: number;
  updateWorking: number;
  keepEdits: number;
  savedLinks: number;
  blockedPublished: number;
  newQuestions: number;
  missingFromSource: number;
  draftNeedsReview: number;
  ambiguous: boolean;
  reason: string | null;
  fingerprint: string | null;
  canApply: boolean;
};

function mapReparsePreview(raw: Record<string, unknown>): ImportReparsePreview {
  return {
    matched: Number(raw.matched) || 0,
    unchanged: Number(raw.unchanged) || 0,
    updateWorking: Number(raw.updateWorking) || 0,
    keepEdits: Number(raw.keepEdits) || 0,
    savedLinks: Number(raw.savedLinks) || 0,
    blockedPublished: Number(raw.blockedPublished) || 0,
    newQuestions: Number(raw.newQuestions) || 0,
    missingFromSource: Number(raw.missingFromSource) || 0,
    draftNeedsReview: Number(raw.draftNeedsReview) || 0,
    ambiguous: Boolean(raw.ambiguous),
    reason: raw.reason == null ? null : String(raw.reason),
    fingerprint: raw.fingerprint == null ? null : String(raw.fingerprint),
    canApply: Boolean(raw.canApply),
  };
}

async function loadObjectiveReparseQuestions(session: NonNullable<Awaited<ReturnType<typeof editor>>>, batchId: string) {
  const { data: batch } = await session.supabase
    .from("import_batches")
    .select("storage_path")
    .eq("id", batchId)
    .maybeSingle();
  if (!batch?.storage_path) return { error: "notFound" as const };
  const bytes = await downloadImportSource(batch.storage_path);
  const extracted = extractPaperDocx(bytes);
  if (extracted.status === "rejected") return { error: extracted.code ?? "rejected" };
  const objective = extracted.result.sections.find((section) => section.kind === "objective");
  if (!objective || objective.kind !== "objective") {
    // Pure objective DOCX still flows through extractDocx for older batches.
    const legacy = extractDocx(bytes);
    if (legacy.status !== "ok") {
      return { error: legacy.status === "rejected" ? legacy.code ?? "rejected" : "invalid" };
    }
    return { questions: legacy.result.questions, storagePath: batch.storage_path as string };
  }
  return { questions: objective.extraction.questions, storagePath: batch.storage_path as string };
}

async function loadMixedRecoveryContext(session: NonNullable<Awaited<ReturnType<typeof editor>>>, batchId: string) {
  const { data: batch } = await session.supabase.from("import_batches").select("storage_path, summary").eq("id", batchId).maybeSingle();
  if (!batch?.storage_path) return { error: "notFound" as const };
  const bytes = await downloadImportSource(batch.storage_path);
  const paper = extractPaperDocx(bytes, { declaredKind: storedDeclaredKind(batch.summary) });
  if (paper.status === "rejected") return { error: (paper.code ?? "rejected") as string };
  const { count: sectionCount } = await session.supabase
    .from("import_batch_sections")
    .select("id", { count: "exact", head: true })
    .eq("batch_id", batchId);
  const { data: items } = await session.supabase
    .from("import_batch_items")
    .select("id, item_kind, source_number, sequence, working, extracted, answer_confirmed, saved_question_id, review_state, updated_at")
    .eq("batch_id", batchId)
    .order("sequence", { ascending: true });
  const rows = items ?? [];
  const theoryItemCount = rows.filter((row) => row.item_kind === "theory").length;
  const needsRecovery = batchNeedsMixedPaperRecovery({
    paper: paper.result,
    sectionCount: sectionCount ?? 0,
    theoryItemCount,
    items: rows.map((row) => ({
      itemKind: row.item_kind === "theory" || row.item_kind === "objective" ? row.item_kind : null,
      questionText: String((row.working as { questionText?: string } | null)?.questionText ?? ""),
    })),
  });
  return {
    storagePath: String(batch.storage_path),
    paper: paper.result,
    needsRecovery,
    rows,
  };
}

function mixedRecoveryBatchPatch(
  mixed: Exclude<Awaited<ReturnType<typeof loadMixedRecoveryContext>>, { error: string }>,
  plan: ReturnType<typeof buildPaperImportPlan>,
) {
  const objective = mixed.paper.sections.find((section) => section.kind === "objective");
  return {
    status: "in_review",
    storage_path: mixed.storagePath,
    extractor_version: EXTRACTOR_VERSION,
    format: plan.format,
    paper_suggestions: plan.paperSuggestions,
    summary: {
      paragraphs: objective?.kind === "objective" ? objective.extraction.summary.paragraphs : 0,
      questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
      objectiveQuestions: plan.summary.objectiveQuestions,
      theoryQuestions: plan.summary.theoryQuestions,
      options: objective?.kind === "objective" ? objective.extraction.summary.options : 0,
      extractorVersion: EXTRACTOR_VERSION,
      contentKind: mixed.paper.contentKind,
    },
  };
}

function snapshotMixedRows(rows: { review_state?: string | null; saved_question_id?: unknown }[]) {
  const snapshots: PreservedImportSnapshot[] = [];
  for (const row of rows) {
    const mapped = mapImportItemRow(row as Record<string, unknown>);
    snapshots.push(
      snapshotImportItemForRecovery({
        itemKind: mapped.itemKind,
        sourceNumber: mapped.sourceNumber,
        sequence: mapped.sequence,
        working: mapped.working,
        extracted: mapped.extracted,
        answerConfirmed: mapped.answerConfirmed,
        savedQuestionId: mapped.savedQuestionId,
        reviewState: mapped.reviewState,
      }),
    );
  }
  return snapshots;
}

async function applyMixedClassificationRecovery(
  session: NonNullable<Awaited<ReturnType<typeof editor>>>,
  batchId: string,
  mixed: Exclude<Awaited<ReturnType<typeof loadMixedRecoveryContext>>, { error: string }>,
  previewFingerprint: string,
) {
  if (
    mixedRecoveryBlockedByLinkedItems(
      mixed.rows.map((row) => ({
        reviewState: row.review_state,
        savedQuestionId: row.saved_question_id ? String(row.saved_question_id) : null,
      })),
    )
  ) {
    return { error: "reparseBlocked" as const };
  }

  if (!parseMixedRecoveryFingerprint(previewFingerprint)) return { error: "reparseStale" as const };

  const plan = buildPaperImportPlan(mixed.paper);
  const snapshots = snapshotMixedRows(mixed.rows);
  const preserved = preservedEditsForRecovery(snapshots);
  const batchPatch = mixedRecoveryBatchPatch(mixed, plan);

  const restaged = await session.supabase.rpc("admin_restage_mixed_import_batch", {
    p_batch_id: batchId,
    p_preview_fingerprint: previewFingerprint,
    p_sections: plan.sections,
    p_theory_items: plan.theoryItems,
    p_objective_items: plan.objectiveItems,
    p_batch_patch: batchPatch,
    p_preserved_edits: preserved,
  });
  if (restaged.error) {
    if (restaged.error.message.includes("IMPORT_REEXTRACT_SAVED_ITEMS")) return { error: "reparseBlocked" as const };
    if (restaged.error.message.includes("IMPORT_REPARSE_STALE")) return { error: "reparseStale" as const };
    if (restaged.error.message.includes("IMPORT_RECOVERY_EDIT_CONFLICT")) return { error: "reparseAmbiguous" as const };
    return { error: "saveFailed" as const };
  }

  const result = (restaged.data ?? {}) as { keptEdits?: number; editConflicts?: number };
  const keptEdits = Number(result.keptEdits) || 0;
  const draftNeedsReview = keptEdits + (Number(result.editConflicts) || 0);

  return {
    ok: true as const,
    updated: plan.summary.objectiveQuestions,
    keptEdits,
    inserted: plan.summary.theoryQuestions,
    missingFlagged: Math.max(0, mixed.rows.length - plan.summary.objectiveQuestions - plan.summary.theoryQuestions),
    draftNeedsReview,
  };
}

/** Show what a reparse would change before replacing review content. */
export async function previewImportReparseAction(batchId: string): Promise<
  { ok: true; preview: ImportReparsePreview } | { error: string }
> {
  const session = await editor();
  if (!session) return { error: "permission" };

  const mixed = await loadMixedRecoveryContext(session, batchId);
  if (!("error" in mixed) && mixed.needsRecovery) {
    const plan = buildPaperImportPlan(mixed.paper);
    const batchPatch = mixedRecoveryBatchPatch(mixed, plan);
    const { data: proposalFp, error: fpError } = await session.supabase.rpc(
      "import_mixed_recovery_proposal_fingerprint",
      {
        p_batch_id: batchId,
        p_sections: plan.sections,
        p_theory_items: plan.theoryItems,
        p_objective_items: plan.objectiveItems,
        p_batch_patch: batchPatch,
      },
    );
    if (fpError || !proposalFp) return { error: "saveFailed" };
    const fingerprint = mixedRecoveryPreviewFingerprint(String(proposalFp));
    const snapshots = snapshotMixedRows(mixed.rows);
    const keepEdits = snapshots.filter((snap) => snap.staffEdited).length;
    const linkedBlocked = mixedRecoveryBlockedByLinkedItems(
      mixed.rows.map((row) => ({
        reviewState: row.review_state,
        savedQuestionId: row.saved_question_id ? String(row.saved_question_id) : null,
      })),
    );
    return {
      ok: true,
      preview: {
        matched: plan.summary.objectiveQuestions,
        updateWorking: plan.summary.objectiveQuestions,
        keepEdits,
        unchanged: 0,
        savedLinks: mixed.rows.filter((row) => row.saved_question_id).length,
        blockedPublished: 0,
        newQuestions: plan.summary.theoryQuestions,
        missingFromSource: Math.max(0, mixed.rows.length - plan.summary.objectiveQuestions - plan.summary.theoryQuestions),
        draftNeedsReview: keepEdits,
        ambiguous: false,
        reason: "mixed_classification_recovery",
        fingerprint,
        canApply: !linkedBlocked,
      },
    };
  }

  const loaded = await loadObjectiveReparseQuestions(session, batchId);
  if ("error" in loaded) return { error: loaded.error || "notFound" };
  const { data, error } = await session.supabase.rpc("admin_preview_import_reparse", {
    p_batch_id: batchId,
    p_questions: loaded.questions,
  });
  if (error) return { error: error.message.includes("ADMIN_PERMISSION") ? "permission" : "saveFailed" };
  return { ok: true, preview: mapReparsePreview((data ?? {}) as Record<string, unknown>) };
}

/**
 * Apply a reparse revision: refresh extracted fields, update untouched working copies,
 * preserve staff edits and saved question links, never overwrite published bank content.
 * Requires the fingerprint from previewImportReparseAction; stale or ambiguous previews are rejected.
 */
export async function applyImportReparseAction(
  batchId: string,
  previewFingerprint?: string | null,
): Promise<
  { ok: true; updated: number; keptEdits: number; inserted: number; missingFlagged: number; draftNeedsReview: number } | { error: string }
> {
  const session = await editor();
  if (!session) return { error: "permission" };

  const mixed = await loadMixedRecoveryContext(session, batchId);
  if (!("error" in mixed) && mixed.needsRecovery) {
    if (!parseMixedRecoveryFingerprint(previewFingerprint)) return { error: "reparseStale" };
    const recovered = await applyMixedClassificationRecovery(session, batchId, mixed, previewFingerprint ?? "");
    if ("error" in recovered) return recovered;
    revalidatePath(importPath(batchId));
    return recovered;
  }

  const loaded = await loadObjectiveReparseQuestions(session, batchId);
  if ("error" in loaded) return { error: loaded.error || "notFound" };

  const { count: itemCount } = await session.supabase
    .from("import_batch_items")
    .select("id", { count: "exact", head: true })
    .eq("batch_id", batchId)
    .not("item_kind", "eq", "theory");

  // Empty / failed batches with no reviewable items can still use a full restage.
  if ((itemCount ?? 0) === 0) {
    const legacy = extractDocx(await downloadImportSource(loaded.storagePath));
    if (legacy.status !== "ok") return { error: legacy.status === "rejected" ? legacy.code ?? "rejected" : "invalid" };
  await session.supabase.rpc("admin_reset_import_batch_items", { p_batch_id: batchId });
    await finalizeExtractedBatch(session.supabase, {
      batchId,
      storagePath: loaded.storagePath,
      result: legacy.result,
    });
  revalidatePath(importPath(batchId));
    return { ok: true, updated: legacy.result.questions.length, keptEdits: 0, inserted: 0, missingFlagged: 0, draftNeedsReview: 0 };
  }

  if (!previewFingerprint) return { error: "reparseStale" };

  const { data, error } = await session.supabase.rpc("admin_apply_import_reparse", {
    p_batch_id: batchId,
    p_questions: loaded.questions,
    p_preview_fingerprint: previewFingerprint,
  });
  if (error) {
    if (error.message.includes("IMPORT_REPARSE_BLOCKED_PUBLISHED")) return { error: "reparseBlocked" };
    if (error.message.includes("IMPORT_REPARSE_AMBIGUOUS")) return { error: "reparseAmbiguous" };
    if (error.message.includes("IMPORT_REPARSE_STALE")) return { error: "reparseStale" };
    if (error.message.includes("ADMIN_PERMISSION")) return { error: "permission" };
    return { error: "saveFailed" };
  }
  const result = (data ?? {}) as {
    updated?: number;
    keptEdits?: number;
    inserted?: number;
    missingFlagged?: number;
    draftNeedsReview?: number;
  };
  revalidatePath(importPath(batchId));
  return {
    ok: true,
    updated: Number(result.updated) || 0,
    keptEdits: Number(result.keptEdits) || 0,
    inserted: Number(result.inserted) || 0,
    missingFlagged: Number(result.missingFlagged) || 0,
    draftNeedsReview: Number(result.draftNeedsReview) || 0,
  };
}

/** @deprecated Prefer previewImportReparseAction + applyImportReparseAction. */
export async function reextractImportBatchAction(formData: FormData) {
  const batchId = String(formData.get("batchId") ?? "");
  const preview = await previewImportReparseAction(batchId);
  if ("error" in preview) return preview;
  if (!preview.preview.canApply || !preview.preview.fingerprint) {
    return { error: preview.preview.ambiguous ? "reparseAmbiguous" : "reparseBlocked" };
  }
  return applyImportReparseAction(batchId, preview.preview.fingerprint);
}

export type { TheoryReprocessPreview } from "@/lib/import/theory-reprocess";

async function loadTheoryReprocessPlan(session: NonNullable<Awaited<ReturnType<typeof editor>>>, batchId: string) {
  const { data: batch } = await session.supabase
    .from("import_batches")
    .select("storage_path, summary, format, paper_suggestions, extractor_version")
    .eq("id", batchId)
    .maybeSingle();
  if (!batch?.storage_path) return { error: "notFound" as const };
  const bytes = await downloadImportSource(String(batch.storage_path));
  const paper = extractPaperDocx(bytes, { declaredKind: storedDeclaredKind(batch.summary) });
  if (paper.status === "rejected") return { error: (paper.code ?? "rejected") as string };
  if (!paperHasTheorySection(paper.result)) return { error: "invalid" as const };
  const plan = buildPaperImportPlan(paper.result);
  const { recoverDocxAssets } = await import("@/lib/import/docx");
  const recovered = recoverDocxAssets(bytes);
  const bytesByKey = recovered.status === "ok" ? new Map(recovered.assets.map((asset) => [asset.key, asset])) : new Map();

  type TheoryQuestion = Extract<
    (typeof paper.result.sections)[number],
    { kind: "theory" }
  >["extraction"]["questions"][number];
  const theoryQuestions = new Map<number, TheoryQuestion>();
  for (const section of paper.result.sections) {
    if (section.kind !== "theory") continue;
    for (const question of section.extraction.questions) {
      if (question.sourceNumber != null) theoryQuestions.set(question.sourceNumber, question);
    }
  }

  // Preview/apply fingerprint uses extracted trees; asset materialisation runs after apply.
  return {
    plan,
    batchPatch: {
      status: "in_review",
      extractor_version: EXTRACTOR_VERSION,
      format: plan.format,
      paper_suggestions: plan.paperSuggestions,
      summary: {
        ...(typeof batch.summary === "object" && batch.summary ? (batch.summary as object) : {}),
        questions: plan.summary.objectiveQuestions + plan.summary.theoryQuestions,
        objectiveQuestions: plan.summary.objectiveQuestions,
        theoryQuestions: plan.summary.theoryQuestions,
        extractorVersion: EXTRACTOR_VERSION,
        contentKind: paper.result.contentKind,
      },
    },
    storagePath: String(batch.storage_path),
    paper: paper.result,
    bytes,
    bytesByKey,
    theoryQuestions,
  };
}

/** Preview theory-only reprocess (upsert by source_number; objectives untouched). */
export async function previewReprocessTheoryAction(
  batchId: string,
): Promise<{ ok: true; preview: import("@/lib/import/theory-reprocess").TheoryReprocessPreview } | { error: string }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const loaded = await loadTheoryReprocessPlan(session, batchId);
  if ("error" in loaded) return { error: loaded.error || "notFound" };
  const { mapTheoryReprocessPreview } = await import("@/lib/import/theory-reprocess");
  const { data, error } = await session.supabase.rpc("admin_preview_reprocess_theory", {
    p_batch_id: batchId,
    p_sections: loaded.plan.sections,
    p_theory_items: loaded.plan.theoryItems,
    p_batch_patch: loaded.batchPatch,
  });
  if (error) return { error: error.message.includes("ADMIN_PERMISSION") ? "permission" : "saveFailed" };
  return { ok: true, preview: mapTheoryReprocessPreview((data ?? {}) as Record<string, unknown>) };
}

/**
 * Apply theory-only upsert. Never deletes objective items or rewrites saved objective bank rows / Q32 assets.
 * Materialises recoverable theory figures into working prompts after insert/update.
 */
export async function applyReprocessTheoryAction(
  batchId: string,
  previewFingerprint: string,
): Promise<
  | {
      ok: true;
      add: number;
      updateWorking: number;
      keepEdits: number;
      skipSavedProtected: number;
      unchanged: number;
    }
  | { error: string }
> {
  const session = await editor();
  if (!session) return { error: "permission" };
  if (!previewFingerprint) return { error: "reparseStale" };

  const loaded = await loadTheoryReprocessPlan(session, batchId);
  if ("error" in loaded) return { error: loaded.error || "notFound" };

  const applied = await session.supabase.rpc("admin_apply_reprocess_theory", {
    p_batch_id: batchId,
    p_preview_fingerprint: previewFingerprint,
    p_sections: loaded.plan.sections,
    p_theory_items: loaded.plan.theoryItems,
    p_batch_patch: loaded.batchPatch,
  });
  if (applied.error) {
    if (applied.error.message.includes("IMPORT_REPARSE_STALE")) return { error: "reparseStale" };
    if (applied.error.message.includes("IMPORT_REPARSE_AMBIGUOUS")) return { error: "reparseAmbiguous" };
    if (applied.error.message.includes("ADMIN_PERMISSION")) return { error: "permission" };
    return { error: "saveFailed" };
  }

  // Second pass: materialise recoverable assets now that new item ids exist.
  const { data: theoryRows } = await session.supabase
    .from("import_batch_items")
    .select("id, source_number, working, warnings, extracted, updated_at, review_state, saved_question_id")
    .eq("batch_id", batchId)
    .eq("item_kind", "theory");
  const { importAssetObjectPath, uploadImportAsset } = await import("@/lib/import/import-storage");
  const { enrichTheoryStageItem } = await import("@/lib/import/theory-reprocess");
  const { theoryTreeFromQuestion } = await import("@/lib/import/theory-stage");
  type AssetRow = NonNullable<ImportWorking["assets"]>[number];

  for (const row of theoryRows ?? []) {
    if (row.saved_question_id || row.review_state !== "pending" || !row.working) continue;
    const { approvals, rubric, rubricApproval, ...content } = row.working;
    if (Object.keys(approvals ?? {}).length || rubric?.length || rubricApproval ||
        !isDeepStrictEqual(content, row.extracted)) continue;
    const sourceNumber = row.source_number == null ? null : Number(row.source_number);
    if (sourceNumber == null) continue;
    const question = loaded.theoryQuestions.get(sourceNumber);
    if (!question?.assets?.length) continue;
    const assets: AssetRow[] = [];
    for (const asset of question.assets.filter((entry) => entry.recoverable)) {
      const blob = loaded.bytesByKey.get(asset.key);
      if (!blob) continue;
      let mime = asset.mime;
      let payload = blob.bytes;
      if (mime === "image/svg+xml") {
        const { rasterizeSvgToPng } = await import("@/lib/import/docx/rasterize-svg");
        payload = await rasterizeSvgToPng(payload);
        mime = "image/png";
      }
      const objectPath = importAssetObjectPath(batchId, String(row.id), asset.key, mime);
      try {
        await uploadImportAsset(objectPath, payload, mime);
      } catch {
        continue;
      }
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
    if (!assets.length) continue;
    const staged = enrichTheoryStageItem(
      {
        sequence: 0,
        sourceNumber,
        sectionOrdinal: 1,
        extracted: theoryTreeFromQuestion(question),
        warnings: question.warnings.map((warning) => ({
          code: warning.code,
          severity: warning.severity,
          message: warning.message,
        })),
      },
      question,
      assets,
    );
    await session.supabase
      .from("import_batch_items")
      .update({
        working: staged.working,
        extracted: staged.extracted,
        warnings: staged.warnings,
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("batch_id", batchId)
      .eq("updated_at", row.updated_at)
      .eq("review_state", "pending")
      .is("saved_question_id", null);
  }

  const result = (applied.data ?? {}) as Record<string, unknown>;
  revalidatePath(importPath(batchId));
  return {
    ok: true,
    add: Number(result.add) || 0,
    updateWorking: Number(result.updateWorking) || 0,
    keepEdits: Number(result.keepEdits) || 0,
    skipSavedProtected: Number(result.skipSavedProtected) || 0,
    unchanged: Number(result.unchanged) || 0,
  };
}

export type ImportRemovalItem = {
  itemId: string;
  sourceNumber: number | null;
  sequence: number;
  preview: string;
  questionId: string | null;
  disposition: "delete_draft" | "remove_item";
  reason: string | null;
};

export type ImportRemovalPreview = {
  filename: string;
  itemCount: number;
  items: ImportRemovalItem[];
};

export type PublishIssue = { code: string; number?: number; expected?: number; actual?: number }
  & Partial<import("@/lib/content/exam-paper-rules").ImportPublicationBlocker>;

function objectiveSiblings(items: ImportBatchItemRecord[], itemId: string) {
  const objective = items
    .filter((row) => row.itemKind !== "theory")
    .sort((left, right) => (left.sourceNumber ?? left.sequence) - (right.sourceNumber ?? right.sequence));
  const index = objective.findIndex((row) => row.id === itemId);
  return { objective, previous: index > 0 ? objective[index - 1] : null };
}

async function loadObjectiveRepairContext(itemId: string) {
  const session = await editor();
  if (!session) return { error: "permission" as const };
  const { data: row } = await session.supabase
    .from("import_batch_items")
    .select("batch_id")
    .eq("id", itemId)
    .maybeSingle();
  if (!row?.batch_id) return { error: "notFound" as const };
  const batch = await loadImportBatch(session.supabase, String(row.batch_id));
  if (!batch) return { error: "notFound" as const };
  const current = batch.items.find((item) => item.id === itemId);
  if (!current) return { error: "notFound" as const };
  const { previous } = objectiveSiblings(batch.items, itemId);
  return { session, batch, current, previous };
}

export async function previewImportExtractionRepairAction(
  itemId: string,
  action: ImportExtractionRepairAction,
  displayNumber?: number | null,
): Promise<{ error: "permission" | "notFound" | "invalid" } | { ok: true; preview: ImportExtractionRepairPreview }> {
  const ctx = await loadObjectiveRepairContext(itemId);
  if ("error" in ctx) return { error: ctx.error as "permission" | "notFound" };
  const preview = previewImportExtractionRepair({
    action,
    item: ctx.current,
    previous: ctx.previous,
    displayNumber,
    answerKey: ctx.batch.answerKey,
    paperYear: ctx.batch.paperYear,
  });
  if (!preview.ok) return { error: "invalid" };
  return { ok: true, preview: preview.preview };
}

export async function applyImportExtractionRepairAction(input: {
  itemId: string;
  expectedUpdatedAt: string;
  action: ImportExtractionRepairAction;
  reason: string;
  displayNumber?: number | null;
}): Promise<
  | { error: "permission" | "notFound" | "invalid" | "conflict" | ImportSaveError }
  | { ok: true; updatedAt: string; previousUpdatedAt?: string }
> {
  const ctx = await loadObjectiveRepairContext(input.itemId);
  if ("error" in ctx) return { error: ctx.error as "permission" | "notFound" };
  if (ctx.current.updatedAt !== input.expectedUpdatedAt) return { error: "conflict" };
  const reason = input.reason.trim();
  if (!reason || reason.length > 500) return { error: "invalid" };
  if (ctx.current.reviewState === "saved" || ctx.current.savedQuestionId) return { error: "invalid" };

  const draft = previewImportExtractionRepair({
    action: input.action,
    item: ctx.current,
    previous: ctx.previous,
    displayNumber: input.displayNumber,
    answerKey: ctx.batch.answerKey,
    paperYear: ctx.batch.paperYear,
  });
  if (!draft.ok) return { error: "invalid" };

  const patchItem = async (
    item: (typeof ctx)["current"],
    working: ImportWorking,
    reviewState: string,
    reviewEvent: string,
    expectedUpdatedAt: string,
  ) => {
    const { data, error } = await ctx.session.supabase.rpc("admin_update_import_batch_item", {
      p_item_id: item.id,
      p_expected_updated_at: expectedUpdatedAt,
      p_working: working,
      p_review_state: reviewState,
      p_duplicate_decision: item.duplicateDecision,
      p_linked_question_id: item.linkedQuestionId,
      p_answer_confirmed: false,
      p_review_event: reviewEvent,
      p_event_ref: reason,
    });
    if (error) return { error: importSaveError(error) };
    return { updatedAt: String(data) };
  };

  if (input.action === "edit_question_number") {
    let working = applyDisplayNumberToWorking(ctx.current.working, input.displayNumber ?? null);
    if (ctx.batch.answerKey) {
      const hit = revalidateItemAnswerMatch(ctx.batch.answerKey, ctx.current, ctx.batch.paperYear);
      if (hit?.status === "matched" && answerMatchWouldChangeWorking(working, hit)) {
        working = {
          ...working,
          correctOptionLabel: hit.answerLabel,
          explanation: hit.explanation ?? working.explanation,
        };
      }
    }
    const result = await patchItem(ctx.current, working, ctx.current.reviewState, "correction", ctx.current.updatedAt);
    if ("error" in result) return { error: result.error as ImportSaveError };
    revalidatePath(importPath(ctx.batch.id));
    return { ok: true, updatedAt: result.updatedAt };
  }

  if (input.action === "exclude") {
    const result = await patchItem(ctx.current, ctx.current.working, "excluded", "excluded", ctx.current.updatedAt);
    if ("error" in result) return { error: result.error as ImportSaveError };
    revalidatePath(importPath(ctx.batch.id));
    return { ok: true, updatedAt: result.updatedAt };
  }

  const previous = ctx.previous;
  if (!previous || previous.reviewState === "saved" || previous.reviewState === "excluded") {
    return { error: "invalid" };
  }

  const mergedWorking =
    input.action === "merge_previous"
      ? mergeImportWorkingIntoPrevious(previous.working, ctx.current.working)
      : convertImportTextToInstructionPreamble(previous.working, ctx.current.working.questionText);

  const previousResult = await patchItem(previous, mergedWorking, previous.reviewState, "correction", previous.updatedAt);
  if ("error" in previousResult) return { error: previousResult.error as ImportSaveError };

  const excludeResult = await patchItem(
    ctx.current,
    ctx.current.working,
    "excluded",
    "excluded",
    ctx.current.updatedAt,
  );
  if ("error" in excludeResult) return { error: excludeResult.error as ImportSaveError };

  revalidatePath(importPath(ctx.batch.id));
  return { ok: true, updatedAt: excludeResult.updatedAt, previousUpdatedAt: previousResult.updatedAt };
}

export async function setTheoryImportExclusionAction(itemId: string, expectedUpdatedAt: string, reason: string | null) {
  const session = await editor();
  if (!session) return { error: "permission" } as const;
  const { data, error } = await session.supabase.rpc("admin_set_theory_import_exclusion", {
    p_item_id: itemId,
    p_expected_updated_at: expectedUpdatedAt,
    p_reason: reason,
  });
  if (error) return { error: importSaveError(error) };
  revalidatePath(importRoot, "layout");
  return { updatedAt: String(data) };
}

export async function publishImportPaperAction(batchId: string): Promise<{ ok: true; paperId: string } | { error: "permission" | "blocked" | "saveFailed"; issues?: PublishIssue[] }> {
  const session = await (async () => {
    if (isImportHarnessActive()) return editor();
    const gate = await requireAdminPermission("content.publish");
    if (!gate.ok) return null;
    const supabase = await createSupabaseServerClient();
    return { supabase, adminId: gate.auth.profile.id };
  })();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_publish_import_paper", { p_batch_id: batchId });
  if (error) {
    const message = error.message ?? "";
    if (message.includes("ADMIN_PUBLISH_PERMISSION_DENIED") || error.code === "42501") return { error: "permission" };
    const ready = message.includes("PAPER_NOT_READY:") ? message.slice(message.indexOf("PAPER_NOT_READY:") + "PAPER_NOT_READY:".length) : "";
    if (ready) {
      try {
        const parsed = JSON.parse(ready) as { issues?: string[]; missingDetails?: string[]; importBlockers?: PublishIssue[] };
        if (parsed.importBlockers?.length) {
          return { error: "blocked", issues: parsed.importBlockers.map((item) => ({ ...item, code: "needs_review" })) };
        }
        const codes = [
          ...(Array.isArray(parsed.missingDetails) ? parsed.missingDetails : []),
          ...(Array.isArray(parsed.issues) ? parsed.issues : []),
        ];
        if (codes.length) return { error: "blocked", issues: codes.map((code) => ({ code })) };
      } catch {
        // The readiness payload is advisory. A blocked result is enough when it cannot be parsed.
      }
    }
    return { error: "blocked", issues: [{ code: "not_ready" }] };
  }
  const payload = (data ?? {}) as { ok?: boolean; paperId?: string; issues?: PublishIssue[] };
  if (!payload.ok) return { error: "blocked", issues: Array.isArray(payload.issues) ? payload.issues : [] };
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true, paperId: String(payload.paperId ?? "") };
}

export async function deleteAbandonedImportAction(batchId: string, deleteDrafts: boolean): Promise<{ ok: true } | { error: "permission" | "storage" | "cleanup" }> {
  const session = await contentDeleter();
  if (!session) return { error: "permission" };
  const { data: batch } = await session.supabase.from("import_batches").select("storage_path, status").eq("id", batchId).eq("created_by", session.adminId).maybeSingle();
  if (!batch || batch.status !== "abandoned") return { error: "cleanup" };
  const storagePath = (batch.storage_path as string | null) ?? null;
  if (storagePath) {
    const removed = await removeImportSource(storagePath);
    if (!removed.ok) return { error: "storage" };
  }
  const { error } = await session.supabase.rpc("admin_delete_abandoned_import", {
    p_batch_id: batchId,
    p_delete_drafts: deleteDrafts,
  });
  if (error) return { error: "cleanup" };
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true };
}

export async function cleanupImportShellsAction(batchIds: string[], confirmed: boolean) {
  const session = await contentDeleter();
  if (!session) return { error: "permission" as const };
  if (!Array.isArray(batchIds) || !batchIds.length || batchIds.length > 100 ||
      batchIds.some((id) => typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))) {
    return { error: "invalid" as const };
  }
  const { data, error } = await session.supabase.rpc("admin_cleanup_import_shells", {
    p_batch_ids: batchIds, p_confirm: confirmed === true,
  });
  if (error || !Array.isArray(data)) return { error: "saveFailed" as const };
  if (confirmed) revalidatePath(importRoot, "layout");
  return {
    outcomes: data as Array<{ id: string; outcome: "eligible" | "deleted" | "protected"; reason?: string }>,
  };
}

export async function hideImportsFromHistoryAction(batchIds: string[]) {
  const session = await catalogueEditor();
  if (!session) return { error: "permission" as const };
  if (!Array.isArray(batchIds) || !batchIds.length || batchIds.length > 100 ||
      batchIds.some((id) => typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))) {
    return { error: "invalid" as const };
  }
  const { data, error } = await session.supabase.rpc("admin_hide_imports_from_history", {
    p_batch_ids: batchIds,
  });
  if (error) return { error: "saveFailed" as const };
  revalidatePath(importRoot, "layout");
  const payload = data && typeof data === "object" ? (data as { outcomes?: Array<{ id: string; outcome: string }> }) : null;
  return {
    ok: true as const,
    outcomes: Array.isArray(payload?.outcomes)
      ? payload.outcomes.map((row) => ({
          id: String(row.id),
          outcome: row.outcome === "hidden" || row.outcome === "skipped" ? row.outcome : "failed",
        }))
      : batchIds.map((id) => ({ id, outcome: "hidden" as const })),
  };
}

async function discardUnsavedImport(batchId: string) {
  const session = await contentDeleter();
  if (!session) return false;
  const supabase = session.supabase;
  const { count } = await supabase
    .from("import_batch_items")
    .select("id", { count: "exact", head: true })
    .eq("batch_id", batchId)
    .not("saved_question_id", "is", null);
  if ((count ?? 0) > 0) return false;
  const { data: batch } = await supabase.from("import_batches").select("status, storage_path, source_sha256").eq("id", batchId).maybeSingle();
  if (!batch || batch.status === "abandoned") return false;
  const storagePath = (batch.storage_path as string | null) ?? (batch.source_sha256 ? `${batchId}/${batch.source_sha256}.docx` : null);
  if (storagePath) await removeImportSource(storagePath);
  // Do not clear storage_path here: import_batches_before_update treats an existing path as immutable.
  const { error: abandonError } = await supabase
    .from("import_batches")
    .update({ status: "abandoned" })
    .eq("id", batchId)
    .neq("status", "abandoned");
  if (abandonError) return false;
  const { error } = await supabase.rpc("admin_delete_abandoned_import", { p_batch_id: batchId, p_delete_drafts: false });
  return !error;
}

async function retireEmptyFailedImport(supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>, batchId: string, adminId: string) {
  const { data: batch } = await supabase.from("import_batches").select("status").eq("id", batchId).eq("created_by", adminId).maybeSingle();
  if (batch?.status !== "failed") return;
  await discardUnsavedImport(batchId);
}

export async function removeFailedImportAction(batchId: string): Promise<{ ok: true } | { error: "permission" | "storage" | "cleanup" }> {
  const session = await contentDeleter();
  if (!session) return { error: "permission" };
  const { data: batch } = await session.supabase.from("import_batches").select("status, storage_path").eq("id", batchId).eq("created_by", session.adminId).maybeSingle();
  if (!batch || batch.status !== "failed") return { error: "cleanup" };
  const { count } = await session.supabase
    .from("import_batch_items")
    .select("id", { count: "exact", head: true })
    .eq("batch_id", batchId)
    .not("saved_question_id", "is", null);
  if ((count ?? 0) > 0) return { error: "cleanup" };
  const storagePath = (batch.storage_path as string | null) ?? null;
  if (storagePath) {
    const removed = await removeImportSource(storagePath);
    if (!removed.ok) return { error: "storage" };
  }
  // Do not clear storage_path: import_batches_before_update treats an existing path as immutable.
  const { error: abandonError } = await session.supabase.from("import_batches").update({ status: "abandoned" }).eq("id", batchId).eq("status", "failed");
  if (abandonError) return { error: "cleanup" };
  const { error } = await session.supabase.rpc("admin_delete_abandoned_import", { p_batch_id: batchId, p_delete_drafts: false });
  if (error) return { error: "cleanup" };
  revalidatePath(importRoot, "layout");
  return { ok: true };
}

export async function previewImportRemovalAction(batchId: string): Promise<{ error: "permission" | "notFound" | "saveFailed" } | { ok: true; preview: ImportRemovalPreview }> {
  const session = await editor();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_preview_import_removal", { p_batch_id: batchId });
  if (error || !data || typeof data !== "object") return { error: "notFound" };
  const payload = data as { filename?: string; itemCount?: number; items?: ImportRemovalItem[] };
  return {
    ok: true,
    preview: {
      filename: String(payload.filename ?? ""),
      itemCount: Number(payload.itemCount ?? 0),
      items: Array.isArray(payload.items) ? payload.items : [],
    },
  };
}

export async function removeImportItemAction(itemId: string, deleteDraft: boolean) {
  const session = await contentDeleter();
  if (!session) return { error: "permission" as const };
  const { data: row } = await session.supabase.from("import_batch_items").select("item_kind").eq("id", itemId).maybeSingle();
  const { error } = row?.item_kind === "theory"
    ? await session.supabase.rpc("admin_remove_theory_import_item", {
      p_item_id: itemId,
      p_delete_draft: deleteDraft,
    })
    : await session.supabase.rpc("admin_remove_import_item", {
      p_item_id: itemId,
      p_delete_draft: deleteDraft,
    });
  if (error) return { error: "saveFailed" as const };
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  return { ok: true as const };
}

export async function removeImportBatchAction(batchId: string, deleteDrafts: boolean) {
  const session = await contentDeleter();
  if (!session) return { error: "permission" as const };
  const { data, error } = await session.supabase.rpc("admin_remove_import_batch", {
    p_batch_id: batchId,
    p_delete_drafts: deleteDrafts,
  });
  if (error || !data) return { error: "saveFailed" as const };
  const path = (data as { storagePath?: string | null }).storagePath ?? null;
  if (path) {
    try {
      await removeImportSource(path);
    } catch {
      // The import is already abandoned, so a later upload of the same file starts a new review.
    }
  }
  revalidatePath(importHome(), "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  redirect(importHome());
}

export type {
  DraftResetCounts,
  DraftResetExpected,
  DraftResetImportSummary,
  DraftResetLive,
  DraftResetMode,
  DraftResetPaperSummary,
  DraftResetPreview,
  DraftResetQuestionRow,
} from "@/lib/import/draft-reset-preview";

export type DraftResetConfirmResult = {
  ok: true;
  alreadyDeleted: boolean;
  mode: DraftResetMode;
  counts: DraftResetCounts;
  deletedPaperId: string | null;
  deletedBatchIds: string[];
  deletedQuestionIds: string[];
  storageCleanupPending: boolean;
};

export type DraftResetConfirmError =
  | "permission"
  | "invalid"
  | "not_found"
  | "stale_preview"
  | "withdraw_first"
  | "not_draft_paper"
  | "referenced"
  | "saveFailed";

export type DraftResetConfirmFailure = {
  error: DraftResetConfirmError;
  detail?: string;
};

function draftResetRpcIds(input: { mode: DraftResetMode; batchId?: string; paperId?: string }) {
  if (input.mode === "import") {
    if (!input.batchId || !/^[0-9a-f-]{36}$/i.test(input.batchId)) return null;
    return { p_mode: input.mode, p_batch_id: input.batchId, p_paper_id: null };
  }
  if (!input.paperId || !/^[0-9a-f-]{36}$/i.test(input.paperId)) return null;
  return { p_mode: input.mode, p_batch_id: null, p_paper_id: input.paperId };
}

function revalidateDraftResetPaths() {
  revalidatePath(importRoot, "layout");
  revalidatePath(adminRoutes.examPapers, "layout");
  revalidatePath(adminRoutes.questions, "layout");
}

export async function previewDraftResetAction(input: {
  mode: DraftResetMode;
  batchId?: string;
  paperId?: string;
}): Promise<{ error: "permission" | "invalid" | "saveFailed" } | { ok: true; preview: DraftResetPreview }> {
  const session = await contentDeleter();
  if (!session) return { error: "permission" };
  const rpcArgs = draftResetRpcIds(input);
  if (!rpcArgs) return { error: "invalid" };
  const { data, error } = await session.supabase.rpc("admin_preview_draft_reset", rpcArgs);
  if (error || !data || typeof data !== "object") return { error: "saveFailed" };
  try {
    return { ok: true, preview: parseDraftResetPreview(data as Record<string, unknown>) };
  } catch (parseError) {
    if (parseError instanceof DraftResetPreviewParseError) return { error: "saveFailed" };
    throw parseError;
  }
}

export async function confirmDraftResetAction(input: {
  mode: DraftResetMode;
  batchId?: string;
  paperId?: string;
  expected: DraftResetExpected;
}): Promise<DraftResetConfirmFailure | DraftResetConfirmResult> {
  const session = await contentDeleter();
  if (!session) return { error: "permission" };
  const rpcArgs = draftResetRpcIds(input);
  if (!rpcArgs) return { error: "invalid" };
  let expected: DraftResetExpected;
  try {
    expected = parseDraftResetExpected(input.expected);
  } catch {
    return { error: "invalid" };
  }
  const { data, error } = await session.supabase.rpc("admin_confirm_draft_reset", {
    ...rpcArgs,
    p_expected: expected,
  });
  if (error) {
    if (error.code === "42501") return { error: "permission" };
    return {
      error: "saveFailed",
      detail: [error.code, error.message].filter(Boolean).join(": ").slice(0, 240) || undefined,
    };
  }
  if (!data || typeof data !== "object") return { error: "saveFailed" };
  const payload = data as Record<string, unknown>;
  if (payload.ok !== true) {
    const code = String(payload.error ?? "saveFailed");
    if (
      code === "not_found" ||
      code === "stale_preview" ||
      code === "withdraw_first" ||
      code === "not_draft_paper" ||
      code === "referenced"
    ) {
      return { error: code };
    }
    const detail =
      typeof payload.detail === "string"
        ? payload.detail
        : typeof payload.message === "string"
          ? payload.message
          : code !== "saveFailed"
            ? code
            : undefined;
    return { error: "saveFailed", detail: detail?.slice(0, 240) };
  }

  const storagePaths = Array.isArray(payload.storagePaths)
    ? [...new Set(payload.storagePaths.map((path) => String(path)).filter(Boolean))]
    : [];
  const clearedPaths: string[] = [];
  let storageCleanupPending = false;
  for (const objectPath of storagePaths) {
    const removed = await removeImportSource(objectPath);
    if (!removed.ok) {
      storageCleanupPending = true;
      await session.supabase.rpc("admin_fail_import_storage_cleanup", {
        p_path: objectPath,
        p_error: "storage_remove_failed",
      });
    } else {
      clearedPaths.push(objectPath);
    }
  }
  if (clearedPaths.length) {
    await session.supabase.rpc("admin_clear_import_storage_cleanup", { p_paths: clearedPaths });
  }

  revalidateDraftResetPaths();

  const deletedBatchIds = Array.isArray(payload.deletedBatchIds)
    ? payload.deletedBatchIds.map((id) => String(id)).filter(Boolean)
    : [];
  const deletedQuestionIds = Array.isArray(payload.deletedQuestionIds)
    ? payload.deletedQuestionIds.map((id) => String(id)).filter(Boolean)
    : [];

  return {
    ok: true,
    alreadyDeleted: payload.alreadyDeleted === true,
    mode: payload.mode === "paper" ? "paper" : input.mode,
    counts: parseDraftResetCounts(payload.counts ?? expected.counts),
    deletedPaperId: payload.deletedPaperId ? String(payload.deletedPaperId) : null,
    deletedBatchIds,
    deletedQuestionIds,
    storageCleanupPending,
  };
}

export async function retryImportStorageCleanupAction(): Promise<
  | { error: "permission" }
  | { ok: true; pending: number; cleared: number; failed: number; deferred: number }
> {
  const session = await contentDeleter();
  if (!session) return { error: "permission" };
  const { data, error } = await session.supabase.rpc("admin_claim_import_storage_cleanup", { p_limit: 100 });
  if (error || !Array.isArray(data)) return { ok: true, pending: 0, cleared: 0, failed: 0, deferred: 0 };
  const rows = data as Array<{ object_path?: string; deferred?: boolean; reason?: string }>;
  let cleared = 0;
  let failed = 0;
  let deferred = 0;
  const clearedPaths: string[] = [];
  for (const row of rows) {
    const objectPath = row.object_path ? String(row.object_path) : "";
    if (!objectPath) continue;
    if (row.deferred) {
      deferred += 1;
      continue;
    }
    const removed = await removeImportSource(objectPath);
    if (!removed.ok) {
      failed += 1;
      await session.supabase.rpc("admin_fail_import_storage_cleanup", {
        p_path: objectPath,
        p_error: "storage_remove_failed",
      });
    } else {
      cleared += 1;
      clearedPaths.push(objectPath);
    }
  }
  if (clearedPaths.length) {
    await session.supabase.rpc("admin_clear_import_storage_cleanup", { p_paths: clearedPaths });
  }
  const pending = Math.max(0, rows.length - cleared - deferred);
  return { ok: true, pending, cleared, failed, deferred };
}
