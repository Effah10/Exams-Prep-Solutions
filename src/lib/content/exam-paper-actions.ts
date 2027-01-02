"use server";

import { canonicalComponentOrder, expectedComponentsFromConfirmed, ORGANISATION_PROFILES, profileForSubject } from "@/lib/content/exam-organisation";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  applySectionImageToQuestionText,
  buildPaperStructureRecoveryPreview,
  type StructureRecoveryPreview,
} from "@/lib/content/exam-paper-structure-recovery";
import { extractPaperDocx, MAX_DOCX_BYTES } from "@/lib/import/docx";
import {
  examPaperPayload,
  parseExamPaperSession,
  readExamPaperForm,
  sanitizeExamPaperReturnQuery,
  validateExamPaper,
  withSessionRequirement,
  type ExamPaperDeleteState,
  type ExamPaperDraft,
  type ExamPaperFormState,
  type ExamPaperMembershipState,
  type ExamPaperPublishBlocker,
  type ExamPaperStatusState,
} from "@/lib/content/exam-paper-rules";
import {
  buildPublicationBlockers,
  formatPublishReasonCode,
  questionFixHref,
  questionProblemLabel,
  sanitizePublishRpcMessage,
} from "@/lib/content/exam-paper-publish-blockers";
import { parsePublication } from "@/lib/content/exam-paper-supabase";
import { findUnresolvedAnswerShapedGroups } from "@/lib/content/theory-guide-repair";
import { isUuid } from "@/lib/content/question-rules";
import { parsePaperSourceClassification } from "@/lib/content/paper-source";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";
import { downloadImportSource } from "@/lib/import/import-storage";
import { listPaperDocuments } from "@/lib/import/reconcile-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

function harness() {
  return isImportHarnessActive();
}

/** Where a paper lives. The isolated harness mounts the same views under /dev. */
function papersHome() {
  return harness() ? "/dev/import-save-harness/paper" : adminRoutes.examPapers;
}

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** The real client, or the isolated database the harness runs the same RPCs against. */
async function client(
  permission: "content.edit" | "content.publish" | "content.draftWrite" | "content.delete",
): Promise<Client | null> {
  if (harness()) {
    const { harnessEditor } = await loadHarnessDb();
    return harnessEditor().supabase as unknown as Client;
  }
  const gate = await requireAdminPermission(permission);
  if (!gate.ok) return null;
  return createSupabaseServerClient();
}

function refresh(id?: string) {
  if (harness()) {
    revalidatePath("/dev/import-save-harness", "layout");
    if (id) revalidatePath(`${papersHome()}/${id}`);
    return;
  }
  revalidatePath(adminRoutes.examPapers, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.dashboard);
  revalidatePath("/student/exams");
  if (id) revalidatePath(`${adminRoutes.examPapers}/${id}`);
}

function paperError(error: { code?: string; message?: string } | null): ExamPaperFormState["error"] {
  if (error?.code === "42501") return "permission";
  if (error?.message?.includes("PAPER_DUPLICATE") || error?.code === "23505") return "duplicate";
  if (error?.message?.includes("EXAM_GROUP_DUPLICATE_COMPONENT") || error?.message?.includes("EXAM_GROUP_IDENTITY_EXISTS")) return "duplicate";
  if (error?.message?.includes("EXAM_GROUP_")) return "groupingFailed";
  if (error?.message?.includes("PAPER_NOT_FOUND") || error?.code === "P0002") return "notFound";
  if (error?.message?.includes("PAPER_ARCHIVED") || error?.code === "55000") return "archived";
  if (error?.message?.includes("INCOMPATIBLE") || error?.code === "23514") return "incompatible";
  if (error?.message?.includes("THEORY_SELECTION_INVALID") || error?.message?.includes("THEORY_SELECTION_RULE_UNSUPPORTED")) return "invalid";
  return "saveFailed";
}

export async function saveExamPaperAction(previous: ExamPaperFormState, formData: FormData): Promise<ExamPaperFormState> {
  const draft = readExamPaperForm(formData);
  const result = await saveExamPaper(previous, formData, draft);
  return { ...result, values: {...draft, confirmedComponent: standaloneComponent(formData, String(formData.get("confirmedComponent") ?? ""))} };
}

async function componentOrganisation(supabase: Client, draft: ExamPaperDraft, key: string) {
  const { data: subject } = await supabase.from("subjects").select("name, slug").eq("id", draft.subjectId).maybeSingle();
  if (!subject) return null;
  const profile = profileForSubject(subject.name, subject.slug);
  if (profile === "custom") return null;
  const combined = key === "p2_complete_combined" && profile === "english_language";
  const component = ORGANISATION_PROFILES[profile].components.find(
    (entry) => entry.key === (combined ? "p2_complete" : key) && entry.paperType === draft.paperType,
  );
  if (!component) return null;
  const expected = expectedComponentsFromConfirmed(profile, [combined ? "p1_complete" : component.key]);
  return {
    p_profile_key: profile,
    p_expected_components: expected,
    p_component_key: component.key,
    p_component_label: component.label,
    p_component_order: canonicalComponentOrder(profile, component.key, expected),
  };
}

function standaloneComponent(form: FormData, key: string) {
  const name = String(form.get("customComponent") ?? "").normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (key !== "custom") return key;
  return name && name.length <= 52 && /^[\p{L}\p{N}][\p{L}\p{N} .&'()/-]*$/u.test(name) ? "custom:" + name : "";
}

export async function prepareExamComponentImportAction(formData: FormData) {
  const draft = readExamPaperForm(formData);
  if ((draft.id && !isUuid(draft.id)) || !validateExamPaper(draft).ok) return { error: "invalid" as const };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" as const };
  const key = String(formData.get("confirmedComponent") ?? "");
  const identity = standaloneComponent(formData, key);
  if (!identity) return { error: "invalid" as const };
  const organisation = key === "custom" ? null : await componentOrganisation(supabase, draft, key);
  if (key !== "custom" && !organisation) return { error: "invalid" as const };
  const payload = examPaperPayload(draft);
  if (draft.id) {
    // The wizard may identify a linked draft, but never replace its metadata.
    const {data: target,error} = await supabase.from("exam_papers").select("*").eq("id",draft.id).single();
    if (error || !target || target.status !== "draft" || target.subject_id !== draft.subjectId ||
        target.paper_type !== draft.paperType || target.session !== draft.session || target.year !== Number(draft.year) ||
        target.standalone_component && target.standalone_component !== identity) return { error: "invalid" as const };
    Object.assign(payload,target);
  }
  const { data, error } = organisation && draft.countryCode
    ? await supabase.rpc("admin_save_organised_exam_paper", { payload, ...organisation, p_reuse_draft: true })
    : await supabase.rpc("admin_save_component_draft", { payload, p_identity: identity, p_reuse: true });
  if (error || typeof data !== "string") return { error: paperError(error) ?? "saveFailed" };
  refresh(data);
  return { paperId: data };
}

async function saveExamPaper(previous: ExamPaperFormState, formData: FormData, draft: ExamPaperDraft): Promise<ExamPaperFormState> {
  const attempt = (previous.attempt ?? 0) + 1;
  if (draft.id && !isUuid(draft.id)) return { error: "notFound", attempt };
  const checked = validateExamPaper(draft);
  if (!checked.ok) return { error: "invalid", fieldErrors: checked.errors, attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const componentKey = String(formData.get("confirmedComponent") ?? "");
  const identity = standaloneComponent(formData, componentKey);
  if (componentKey && !identity) return { error: "invalid", attempt };
    const organisation = componentKey && componentKey !== "custom" ? await componentOrganisation(supabase, draft, componentKey) : null;
  if (componentKey && componentKey !== "custom" && !organisation) return { error: "invalid", attempt };
  const payload = examPaperPayload(draft);
  const membership = draft.id ? await supabase.from("exam_group_members").select("component_key,component_label").eq("paper_id", draft.id).maybeSingle() : null;
  if (membership?.error) return { error: "saveFailed", attempt };
  const linked = membership?.data;
  if (linked && (linked.component_key.startsWith("custom_") ? identity !== "custom:" + linked.component_label : linked.component_key !== organisation?.p_component_key)) {
    return { error: "groupingFailed", attempt };
  }
  if (draft.id && draft.session) {
    const { data: current } = await supabase.from("exam_papers").select("status, session").eq("id", draft.id).maybeSingle();
    if (current?.status === "published" && current.session !== draft.session) {
      if (linked || formData.get("confirmSessionChange") !== "1") {
        return { error: "invalid", fieldErrors: { session: "sessionConfirmRequired" }, attempt };
      }
      const changed = await supabase.rpc("admin_set_exam_paper_sessions", {
        p_paper_ids: [draft.id],
        p_session: draft.session,
        p_confirm_published: true,
      });
      if (changed.error) return { error: paperError(changed.error), attempt };
    }
  }
  const { data, error } = linked
    ? await supabase.rpc("admin_save_exam_paper", { payload })
    : organisation && draft.countryCode && draft.year && draft.session
    ? await supabase.rpc("admin_save_organised_exam_paper", { payload, ...organisation })
    : identity || draft.id
      ? await supabase.rpc("admin_save_component_draft", { payload, p_identity: identity || null })
      : await supabase.rpc("admin_save_exam_paper", { payload });
  if (error?.message?.includes("THEORY_SELECTION_INVALID") || error?.message?.includes("THEORY_SELECTION_RULE_UNSUPPORTED")) {
    return { error: "invalid", fieldErrors: { questionSelectionRule: "selectionRuleInvalid" }, attempt };
  }
  if (error?.message?.includes("PAPER_SESSION_REQUIRED")) {
    return { error: "invalid", fieldErrors: { session: "sessionRequired" }, attempt };
  }
  if (error || typeof data !== "string") return { error: paperError(error), attempt };
  const identityError = await savePaperIdentity(supabase, data, formData, draft);
  if (identityError) return { error: identityError, attempt };
  refresh(data);
  if (String(formData.get("intent") ?? "") === "import") {
    redirect(`${adminRoutes.questionImport}?paper=${encodeURIComponent(data)}`);
  }
  redirect(`${papersHome()}/${data}?${paperQuery(formData, draft.id ? "saved" : "created")}`);
}

/** Source, candidate category and version live beside the structure, so each has its own checked operation. */
async function savePaperIdentity(supabase: Client, paperId: string, formData: FormData, draft: ExamPaperDraft) {
  if (!draft.id || !formData.has("examVersion")) return null;
  const { data: current, error } = await supabase.from("exam_papers").select("structure, candidate_category, exam_version, source_classification").eq("id", paperId).maybeSingle();
  if (error || !current) return "saveFailed" as const;
  if ((current.candidate_category ?? "") !== draft.candidateCategory || (current.exam_version ?? "") !== draft.examVersion) {
    const saved = await supabase.rpc("admin_set_exam_paper_profile", {
      p_paper_id: paperId,
      p_structure: current.structure,
      p_candidate_category: draft.candidateCategory || null,
      p_exam_version: draft.examVersion || null,
    });
    if (saved.error) return paperError(saved.error) ?? ("saveFailed" as const);
  }
  if (draft.sourceClassification && draft.sourceClassification !== current.source_classification) {
    const source = await setExamPaperSourceAction({ paperIds: [paperId], classification: draft.sourceClassification });
    if (!source.ok) return source.error === "permission" ? ("permission" as const) : ("saveFailed" as const);
  }
  return null;
}

function paperQuery(formData: FormData, notice: string) {
  const from = sanitizeExamPaperReturnQuery(typeof formData.get("from") === "string" ? String(formData.get("from")) : undefined);
  const params = new URLSearchParams({ notice });
  if (formData.get("tab") === "details") params.set("tab", "details");
  if (formData.get("editing") === "1") params.set("edit", "1");
  if (from) params.set("from", from);
  return params;
}

async function diagnosePaperPublishBlockers(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  paperId: string,
  rpcMessage?: string,
): Promise<{ detail?: string; blockers: ExamPaperPublishBlocker[] }> {
  const { data: pubData } = await supabase.rpc("admin_exam_paper_publication_check", { p_paper_id: paperId });
  const { data: sessionRow } = await supabase.from("exam_papers").select("session").eq("id", paperId).maybeSingle();
  const publication = withSessionRequirement(parsePublication(pubData), sessionRow ? sessionRow.session : "unknown");
  const { data: memberRows } = await supabase
    .from("exam_paper_questions")
    .select("question_id, source_number, display_order, questions!inner(id, question_type, question_text, model_answer)")
    .eq("paper_id", paperId);

  const memberMetaById = new Map<string, { questionType?: string | null }>();
  const theoryProblemIds = new Set(
    publication.problems
      .filter((p) => p.reasons.includes("ambiguous_prompt_structure"))
      .map((p) => p.questionId),
  );
  const extraStructureBlockers: Parameters<typeof buildPublicationBlockers>[0]["extraStructureBlockers"] = [];

  for (const member of memberRows ?? []) {
    const q = member.questions as {
      id?: string;
      question_type?: string;
      question_text?: string;
      model_answer?: string;
    } | null;
    if (!q?.id) continue;
    memberMetaById.set(q.id, { questionType: q.question_type ?? null });
    if (q.question_type !== "theory" || theoryProblemIds.has(q.id)) continue;
    // Same structural rule as the review panel / SQL helper: answer-shaped children
    // under a capped list parent can reveal marking points.
    const { data: partRows } = await supabase
      .from("theory_question_parts")
      .select("stable_key, source_label, prompt")
      .eq("question_id", q.id);
    const parts = (partRows ?? []).map((p) => ({
      key: String(p.stable_key ?? p.source_label ?? "").replace(/\//g, "."),
      label: p.source_label ? String(p.source_label) : null,
      prompt: String(p.prompt ?? ""),
      marks: null as number | null,
    }));
    const groups = findUnresolvedAnswerShapedGroups({
      parts,
      modelAnswer: String(q.model_answer ?? ""),
      questionText: String(q.question_text ?? ""),
    });
    if (groups.length === 0) continue;
    const label = questionProblemLabel({
      sourceNumber: member.source_number == null ? null : Number(member.source_number),
      displayOrder: Number(member.display_order) || 0,
    });
    const first = groups[0];
    const parentLabel = first.parentKey
      .split(".")
      .map((s) => `(${s})`)
      .join("");
    extraStructureBlockers?.push({
      kind: "question",
      reasonCode: "ambiguous_prompt_structure",
      reason: `${label}${parentLabel}: ${first.entryKeys.length} entries to classify before publishing`,
      questionId: q.id,
      questionLabel: `${label}${parentLabel}`,
      questionType: "theory",
      href: questionFixHref(
        paperId,
        { questionId: q.id, reasons: ["ambiguous_prompt_structure"] },
        { questionType: "theory" },
        papersHome(),
      ),
    });
  }

  const built = buildPublicationBlockers({
    paperId,
    publication,
    memberMetaById,
    papersHome: papersHome(),
    extraStructureBlockers,
  });

  const blockers: ExamPaperPublishBlocker[] = built.blockers;

  if (!blockers.length) {
    const safe = sanitizePublishRpcMessage(rpcMessage);
    if (safe) {
      blockers.push({
        reason: safe,
        href: `${papersHome()}/${paperId}?tab=questions&memberFilter=attention#paper-questions`,
      });
    } else {
      blockers.push({
        reason: formatPublishReasonCode("ineligible_questions"),
        href: `${papersHome()}/${paperId}?tab=questions&memberFilter=attention#paper-questions`,
      });
    }
  }

  return {
    detail: built.summary ?? (blockers.map((b) => b.reason).slice(0, 3).join("; ") || undefined),
    blockers,
  };
}

export async function setExamPaperStatusAction(previous: ExamPaperStatusState, formData: FormData): Promise<ExamPaperStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const id = formData.get("id");
  const status = formData.get("status");
  const fromList = formData.get("fromList") === "true";
  if (!isUuid(id) || (status !== "draft" && status !== "published" && status !== "archived")) return { error: "invalid", attempt };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission", attempt };
  // Publishing goes through the shared service so Exam Papers and the Import Centre
  // apply one set of rules and promote the paper's eligible drafts in the same transaction.
  const { data, error } =
    status === "published"
      ? await supabase.rpc("admin_publish_exam_paper", {
          p_paper_id: id,
          p_confirm_questions: formData.get("confirmQuestions") === "true",
        })
      : await supabase.rpc("admin_set_exam_paper_status", {
          p_paper_id: id,
          p_status: status,
          p_confirm_questions: formData.get("confirmQuestions") === "true",
        });
  if (error) {
    if (error.code === "42501") return { error: "permission", attempt };
    if (error.message.includes("PAPER_NOT_READY") || error.code === "23514") {
      const diag = status === "published" ? await diagnosePaperPublishBlockers(supabase, id, error.message) : { blockers: [] };
      return { error: "notReady", detail: diag.detail, blockers: diag.blockers, attempt };
    }
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "statusFailed", detail: error.message, attempt };
  }
  if (status === "published") {
    const result = (data ?? {}) as { ok?: boolean; reason?: string };
    if (!result.ok) {
      refresh(id);
      if (result.reason === "already_published") {
        if (fromList) return { published: true, attempt };
        redirect(`${papersHome()}/${id}?${paperQuery(formData, "published")}`);
      }
      const diag = await diagnosePaperPublishBlockers(supabase, id, result.reason);
      return { error: "notPublishable", detail: diag.detail, blockers: diag.blockers, attempt };
    }
  }
  refresh(id);
  if (fromList) return { published: status === "published", attempt };
  const notice = status === "published" ? "published" : status === "archived" ? "archived" : String(formData.get("fromStatus")) === "published" ? "withdrawn" : "restored";
  redirect(`${papersHome()}/${id}?${paperQuery(formData, notice)}`);
}

export type BulkExamPaperPublishResult = {
  id: string;
  title: string;
  status: "draft" | "published" | "archived";
  outcome: "published" | "already_published" | "skipped_archived" | "blocked";
  detail?: string;
  blockers?: ExamPaperPublishBlocker[];
};

/** Bulk publish selected draft papers using the exact same permissions & readiness checks as single publication. */
export async function bulkPublishExamPapersAction(input: {
  paperIds: string[];
  titles?: Record<string, string>;
  fromStatuses?: Record<string, "draft" | "published" | "archived">;
}): Promise<{ ok: true; results: BulkExamPaperPublishResult[] } | { ok: false; error: "permission" | "invalid" }> {
  if (!Array.isArray(input.paperIds) || input.paperIds.length === 0) return { ok: false, error: "invalid" };
  const ids = [...new Set(input.paperIds.filter((id) => isUuid(id)))];
  if (!ids.length) return { ok: false, error: "invalid" };

  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };

  const { data: currentPapers } = await supabase
    .from("exam_papers")
    .select("id, status, title")
    .in("id", ids);
  const currentById = new Map<string, { status: "draft" | "published" | "archived"; title: string | null }>(
    (currentPapers ?? []).map((row) => [
      String(row.id),
      { status: row.status as "draft" | "published" | "archived", title: row.title ? String(row.title) : null },
    ]),
  );

  const results: BulkExamPaperPublishResult[] = [];
  if (!harness()) {
    const drafts = ids.filter((id) => currentById.get(id)?.status === "draft");
    if (ids.length > 100 || ids.some((id) => !currentById.has(id))) return { ok: false, error: "invalid" };
    const blocked = new Map<string, Awaited<ReturnType<typeof diagnosePaperPublishBlockers>>>();
    for (const id of drafts) {
      const { data, error } = await supabase.rpc("admin_exam_paper_publication_check", { p_paper_id: id });
      if (error?.code === "42501") return { ok: false, error: "permission" };
      if (error || !parsePublication(data).publishable) {
        blocked.set(id, await diagnosePaperPublishBlockers(supabase, id, "not_publishable"));
      }
    }
    const batch = drafts.length && blocked.size === 0
      ? await supabase.rpc("admin_publish_exam_papers_atomic", { p_paper_ids: drafts })
      : { data: { ok: true, results: {} }, error: null };
    if (batch.error?.code === "42501") return { ok: false, error: "permission" };
    const outcome = batch.data as {
      ok?: boolean;
      paperId?: string;
      reason?: string;
      results?: Record<string, "published" | "already_published">;
    } | null;
    const failedId = outcome?.paperId;
    const diagnostic = failedId
      ? await diagnosePaperPublishBlockers(supabase, failedId, outcome?.reason)
      : null;
    for (const id of ids) {
      const row = currentById.get(id)!;
      const title = row.title ?? input.titles?.[id] ?? id;
      if (row.status === "archived") {
        results.push({ id, title, status: "archived", outcome: "skipped_archived" });
      } else if (row.status === "published" || outcome?.results?.[id] === "already_published") {
        results.push({ id, title, status: "published", outcome: "already_published" });
      } else if (outcome?.ok && outcome.results?.[id] === "published") {
        results.push({ id, title, status: "published", outcome: "published" });
        refresh(id);
      } else {
        results.push({
          id, title, status: "draft", outcome: "blocked",
          detail: blocked.get(id)?.detail ?? (id === failedId ? diagnostic?.detail : undefined),
          blockers: blocked.get(id)?.blockers ?? (id === failedId ? diagnostic?.blockers : undefined),
        });
      }
    }
    refresh();
    return { ok: true, results };
  }
  for (const id of ids) {
    const dbRow = currentById.get(id);
    const title = input.titles?.[id] ?? dbRow?.title ?? id;
    const fromStatus = dbRow?.status ?? input.fromStatuses?.[id] ?? "draft";
    if (fromStatus === "archived") {
      results.push({ id, title, status: "archived", outcome: "skipped_archived" });
      continue;
    }
    if (fromStatus === "published") {
      results.push({ id, title, status: "published", outcome: "already_published" });
      continue;
    }
    const { data, error } = await supabase.rpc("admin_publish_exam_paper", {
      p_paper_id: id,
      p_confirm_questions: true,
    });
    if (error) {
      const diag = await diagnosePaperPublishBlockers(supabase, id, error.message);
      results.push({
        id,
        title,
        status: "draft",
        outcome: "blocked",
        detail: diag.detail ?? error.message,
        blockers: diag.blockers,
      });
      continue;
    }
    const rpcResult = (data ?? {}) as { ok?: boolean; reason?: string };
    if (!rpcResult.ok) {
      if (rpcResult.reason === "already_published") {
        results.push({ id, title, status: "published", outcome: "already_published" });
        continue;
      }
      const diag = await diagnosePaperPublishBlockers(supabase, id, rpcResult.reason);
      results.push({
        id,
        title,
        status: "draft",
        outcome: "blocked",
        detail: diag.detail,
        blockers: diag.blockers,
      });
      continue;
    }
    results.push({ id, title, status: "published", outcome: "published" });
    refresh(id);
  }
  refresh();
  return { ok: true, results };
}

export type BulkExamPaperStatusResult = {
  id: string;
  title: string;
  status: "draft" | "published" | "archived";
  outcome: "ok" | "skipped" | "failed";
  error?: "permission" | "notFound" | "notReady" | "statusFailed" | "invalid";
};

/** Bulk archive / restore using the same RPC, permissions and audit path as the single-paper action. */
export type SetExamPaperSessionsResult =
  | { ok: true; updated: number; unchanged: number }
  | { ok: false; error: "permission" | "invalid" | "confirm" | "duplicate" | "archived" | "notFound" | "saveFailed" };

/** Correct the examination session of existing papers without touching their questions. */
export async function setExamPaperSessionsAction(input: {
  paperIds: string[];
  session: string;
  confirmPublished: boolean;
}): Promise<SetExamPaperSessionsResult> {
  const ids = [...new Set((Array.isArray(input.paperIds) ? input.paperIds : []).filter((id) => isUuid(id)))];
  const session = parseExamPaperSession(input.session);
  if (!ids.length || ids.length > 100 || !session) return { ok: false, error: "invalid" };
  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };
  const { data, error } = await supabase.rpc("admin_set_exam_paper_sessions", {
    p_paper_ids: ids,
    p_session: session,
    p_confirm_published: input.confirmPublished === true,
  });
  if (error) {
    const message = error.message ?? "";
    if (error.code === "42501") return { ok: false, error: "permission" };
    if (message.includes("PAPER_SESSION_CONFIRM_REQUIRED")) return { ok: false, error: "confirm" };
    if (message.includes("PAPER_IDENTITY_DUPLICATE") || error.code === "23505") return { ok: false, error: "duplicate" };
    if (message.includes("PAPER_ARCHIVED")) return { ok: false, error: "archived" };
    if (error.code === "P0002") return { ok: false, error: "notFound" };
    if (error.code === "22023") return { ok: false, error: "invalid" };
    return { ok: false, error: "saveFailed" };
  }
  refresh();
  for (const id of ids) revalidatePath(`${papersHome()}/${id}`);
  revalidatePath("/student/exams");
  const row = (data ?? {}) as { updated?: number; unchanged?: number };
  return { ok: true, updated: Number(row.updated) || 0, unchanged: Number(row.unchanged) || 0 };
}

export type SetExamPaperSourceResult =
  | { ok: true; updated: number; unchanged: number }
  | { ok: false; error: "permission" | "invalid" | "archived" | "notFound" | "saveFailed" };

/** Record whether papers are official past papers, practice adaptations or independent practice sets. */
export async function setExamPaperSourceAction(input: {
  paperIds: string[];
  classification: string;
}): Promise<SetExamPaperSourceResult> {
  const ids = [...new Set((Array.isArray(input.paperIds) ? input.paperIds : []).filter((id) => isUuid(id)))];
  const classification = parsePaperSourceClassification(input.classification);
  if (!ids.length || ids.length > 100 || !classification) return { ok: false, error: "invalid" };
  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };
  const { data, error } = await supabase.rpc("admin_set_exam_paper_source_classification", {
    p_paper_ids: ids,
    p_classification: classification,
  });
  if (error) {
    if (error.code === "42501") return { ok: false, error: "permission" };
    if ((error.message ?? "").includes("PAPER_ARCHIVED")) return { ok: false, error: "archived" };
    if (error.code === "P0002") return { ok: false, error: "notFound" };
    if (error.code === "22023") return { ok: false, error: "invalid" };
    return { ok: false, error: "saveFailed" };
  }
  refresh();
  for (const id of ids) revalidatePath(`${papersHome()}/${id}`);
  revalidatePath("/student/exams");
  const row = (data ?? {}) as { updated?: number; unchanged?: number };
  return { ok: true, updated: Number(row.updated) || 0, unchanged: Number(row.unchanged) || 0 };
}

export async function bulkSetExamPaperStatusAction(input: {
  paperIds: string[];
  status: "archived" | "draft";
  titles?: Record<string, string>;
  fromStatuses?: Record<string, "draft" | "published" | "archived">;
}): Promise<{ ok: true; results: BulkExamPaperStatusResult[] } | { ok: false; error: "permission" | "invalid" }> {
  if (!Array.isArray(input.paperIds) || input.paperIds.length === 0) return { ok: false, error: "invalid" };
  if (input.status !== "archived" && input.status !== "draft") return { ok: false, error: "invalid" };
  const ids = [...new Set(input.paperIds.filter((id) => isUuid(id)))];
  if (!ids.length) return { ok: false, error: "invalid" };

  const supabase = await client("content.edit");
  if (!supabase) return { ok: false, error: "permission" };

  const results: BulkExamPaperStatusResult[] = [];
  for (const id of ids) {
    const title = input.titles?.[id] ?? id;
    const fromStatus = input.fromStatuses?.[id] ?? "draft";
    if (input.status === "archived" && fromStatus === "archived") {
      results.push({ id, title, status: fromStatus, outcome: "skipped" });
      continue;
    }
    if (input.status === "draft" && fromStatus !== "archived") {
      results.push({ id, title, status: fromStatus, outcome: "skipped" });
      continue;
    }
    const { error } = await supabase.rpc("admin_set_exam_paper_status", {
      p_paper_id: id,
      p_status: input.status,
      p_confirm_questions: false,
    });
    if (error) {
      const mapped =
        error.code === "42501"
          ? "permission"
          : error.code === "P0002"
            ? "notFound"
            : error.message.includes("PAPER_NOT_READY") || error.code === "23514"
              ? "notReady"
              : "statusFailed";
      results.push({ id, title, status: fromStatus, outcome: "failed", error: mapped });
      continue;
    }
    results.push({ id, title, status: input.status, outcome: "ok" });
    refresh(id);
  }
  refresh();
  return { ok: true, results };
}

export async function saveExamPaperQuestionAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionId = formData.get("questionId");
  const sourceNumber = typeof formData.get("sourceNumber") === "string" ? String(formData.get("sourceNumber")).trim() : "";
  const displayOrder = typeof formData.get("displayOrder") === "string" ? String(formData.get("displayOrder")).trim() : "";
  const inRange = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 500;
  if (!isUuid(paperId) || !isUuid(questionId) || (sourceNumber !== "" && !inRange(sourceNumber)) || (displayOrder !== "" && !inRange(displayOrder))) {
    return { error: "invalid", attempt };
  }
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const payload: Record<string, unknown> = {
    paper_id: paperId,
    question_id: questionId,
    source_number: sourceNumber === "" ? null : Number(sourceNumber),
    source_label: formData.get("sourceLabel"),
  };
  if (displayOrder) payload.display_order = Number(displayOrder);
  const { error } = await supabase.rpc("admin_save_exam_paper_question", { payload });
  if (error) {
    if (error.code === "42501") return { error: "permission", attempt };
    if (error.message.includes("SUBJECT_MISMATCH")) return { error: "subjectMismatch", attempt };
    if (error.message.includes("TYPE_MISMATCH") || error.message.includes("TYPE_UNSUPPORTED")) return { error: "typeMismatch", attempt };
    if (error.message.includes("PAPER_ARCHIVED") || error.code === "55000") return { error: "archived", attempt };
    if (error.code === "23505" || error.message.includes("CONFLICT")) return { error: "conflict", attempt };
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "saveFailed", attempt };
  }
  refresh(paperId);
  return { attempt };
}

export async function setExamPaperMarksAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const all = formData.get("all") === "1";
  const confirm = formData.get("confirmOverwrite") === "1";
  const marksText = String(formData.get("marks") ?? "").trim();
  const questionIds = formData.getAll("questionId").filter(isUuid);
  if (!isUuid(paperId) || !/^\d{1,4}(\.\d{1,2})?$/.test(marksText)) return { error: "marksInvalid", attempt };
  const marks = Number(marksText);
  if (!(marks > 0) || marks > 9999.99) return { error: "marksInvalid", attempt };
  if (!all && questionIds.length === 0) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { data, error } = await supabase.rpc("admin_set_exam_paper_question_marks", {
    p_paper_id: paperId,
    p_question_ids: questionIds,
    p_all: all,
    p_marks: marks,
    p_confirm_overwrite: confirm,
  });
  if (error) {
    if (error.message.includes("PAPER_MARKS_INVALID")) return { error: "marksInvalid", attempt };
    if (error.message.includes("QUESTION_NOT_ON_PAPER")) return { error: "notOnPaper", attempt };
    return { error: membershipError(error), attempt };
  }
  const row = (data ?? {}) as { needsOverwrite?: boolean; existingCount?: number };
  if (row.needsOverwrite) return { error: "overwrite", existingCount: Number(row.existingCount) || 0, attempt };
  refresh(paperId);
  return { attempt };
}

export async function removeExamPaperQuestionAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionId = formData.get("questionId");
  if (!isUuid(paperId) || !isUuid(questionId)) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_remove_exam_paper_question", { p_paper_id: paperId, p_question_id: questionId });
  if (error) return { error: membershipError(error), attempt };
  refresh(paperId);
  return { attempt };
}

function membershipError(error: { code?: string; message?: string }): ExamPaperMembershipState["error"] {
  if (error.code === "42501") return "permission";
  if (error.message?.includes("SUBJECT_MISMATCH")) return "subjectMismatch";
  if (error.message?.includes("TYPE_MISMATCH") || error.message?.includes("TYPE_UNSUPPORTED")) return "typeMismatch";
  if (error.message?.includes("PAPER_ARCHIVED") || error.code === "55000") return "archived";
  if (error.code === "23505" || error.message?.includes("CONFLICT")) return "conflict";
  if (error.code === "P0002") return "notFound";
  return "saveFailed";
}

export async function addExamPaperQuestionsAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionIds = formData.getAll("questionId").filter(isUuid);
  if (!isUuid(paperId) || questionIds.length === 0) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_add_exam_paper_questions", { p_paper_id: paperId, p_question_ids: questionIds });
  if (error) return { error: membershipError(error), attempt };
  refresh(paperId);
  return { attempt };
}

export async function moveExamPaperQuestionAction(
  previous: ExamPaperMembershipState,
  formData: FormData,
): Promise<ExamPaperMembershipState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const paperId = formData.get("paperId");
  const questionId = formData.get("questionId");
  const direction = formData.get("direction");
  if (!isUuid(paperId) || !isUuid(questionId) || (direction !== "up" && direction !== "down")) return { error: "invalid", attempt };
  const supabase = await client("content.draftWrite");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_move_exam_paper_question", {
    p_paper_id: paperId,
    p_question_id: questionId,
    p_direction: direction,
  });
  if (error) return { error: membershipError(error), attempt };
  refresh(paperId);
  return { attempt };
}

export async function deleteExamPaperAction(previous: ExamPaperDeleteState, formData: FormData): Promise<ExamPaperDeleteState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const id = formData.get("id");
  if (!isUuid(id)) return { error: "invalid", attempt };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission", attempt };
  const { error } = await supabase.rpc("admin_delete_exam_paper", { p_paper_id: id });
  if (error) {
    if (error.code === "42501") return { error: "permission", attempt };
    if (error.message.includes("PAPER_WITHDRAW_FIRST")) return { error: "withdrawFirst", attempt };
    if (error.message.includes("PAPER_REFERENCED") || error.code === "23503") return { error: "referenced", attempt };
    if (error.message.includes("PAPER_NOT_DELETABLE")) return { error: "archived", attempt };
    if (error.code === "P0002") return { error: "notFound", attempt };
    return { error: "deleteFailed", attempt };
  }
  refresh();
  const from = sanitizeExamPaperReturnQuery(typeof formData.get("from") === "string" ? String(formData.get("from")) : undefined);
  redirect(`${adminRoutes.examPapers}?${new URLSearchParams({ notice: "deleted", ...(from ? { from } : {}) })}`);
}

export type StructureRecoveryActionResult =
  | {
      error:
        | "permission"
        | "invalid"
        | "fileTooLarge"
        | "extractFailed"
        | "loadPaperFailed";
      detail?: string;
    }
  | { ok: true; preview: StructureRecoveryPreview };

export async function previewPaperStructureRecoveryAction(
  formData: FormData,
): Promise<StructureRecoveryActionResult> {
  const paperId = formData.get("paperId");
  const file = formData.get("file");
  const documentId = formData.get("documentId");
  if (!isUuid(paperId)) return { error: "invalid" };
  if (!documentId && (!(file instanceof File) || file.size === 0)) return { error: "invalid" };
  if (file instanceof File && file.size > MAX_DOCX_BYTES) return { error: "fileTooLarge" };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  let bytes: Uint8Array;
  if (documentId) {
    // Only a document that was imported for this paper, read through the administrator's own access.
    if (!(await listPaperDocuments(supabase, String(paperId))).some((document) => document.id === documentId)) return { error: "invalid" };
    const { data: batch } = await supabase.from("import_batches").select("storage_path").eq("id", String(documentId)).maybeSingle();
    try {
      bytes = await downloadImportSource(String(batch?.storage_path));
    } catch {
      return { error: "extractFailed" };
    }
  } else {
    bytes = new Uint8Array(await (file as File).arrayBuffer());
  }
  const { data: paperRow } = await supabase.from("exam_papers").select("paper_type").eq("id", paperId).maybeSingle();
  const extracted = extractPaperDocx(bytes, { declaredKind: paperRow?.paper_type === "theory" ? "theory" : undefined });
  if (extracted.status !== "ok") return { error: "extractFailed", detail: extracted.message };

  // Read-only preview: never writes to the database.
  const { data, error } = await supabase
    .from("exam_paper_questions")
    .select("question_id, display_order, source_number, questions(id, question_type, question_text, status)")
    .eq("paper_id", paperId)
    .order("display_order", { ascending: true });
  if (error || !data) {
    return { error: "loadPaperFailed", detail: error?.message };
  }

  const existing = data.flatMap((row) => {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") return [];
    const rec = q as { id?: unknown; question_type?: unknown; question_text?: unknown; status?: unknown };
    return [
      {
        questionId: String(rec.id ?? row.question_id),
        questionType: (rec.question_type === "theory" ? "theory" : "objective") as "objective" | "theory",
        sourceNumber: row.source_number == null ? null : Number(row.source_number),
        displayOrder: Number(row.display_order),
        questionText: String(rec.question_text ?? ""),
        status: typeof rec.status === "string" ? rec.status : "draft",
      },
    ];
  });

  const preview = buildPaperStructureRecoveryPreview(extracted.result, existing);
  return { ok: true, preview };
}

export type StructureRecoveryApplyResult =
  | {
      error: "permission" | "invalid" | "loadPaperFailed" | "saveFailed" | "partialSaveFailed";
      detail?: string;
      updated?: number;
      failed?: number;
    }
  | { ok: true; updated: number; unchanged: number };

export async function applyPaperStructureRecoveryAction(
  paperId: string,
  updates: { questionId: string; proposedText: string }[],
): Promise<StructureRecoveryApplyResult> {
  if (!isUuid(paperId) || !Array.isArray(updates) || updates.length === 0) return { error: "invalid" };
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  const { data: members, error: memberError } = await supabase
    .from("exam_paper_questions")
    .select("question_id, questions(id, status, question_text)")
    .eq("paper_id", paperId);
  if (memberError || !members) {
    return { error: "loadPaperFailed", detail: memberError?.message };
  }

  const allowedDrafts = new Map<string, string>();
  for (const row of members) {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") continue;
    const rec = q as { id?: unknown; status?: unknown; question_text?: unknown };
    if (rec.status !== "draft") continue;
    allowedDrafts.set(String(rec.id ?? row.question_id), String(rec.question_text ?? "").trim());
  }

  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  let firstError: string | undefined;

  for (const item of updates) {
    const proposed = item.proposedText?.trim() ?? "";
    if (!isUuid(item.questionId) || !proposed) continue;
    const existingText = allowedDrafts.get(item.questionId);
    if (existingText === undefined) continue;
    if (existingText === proposed) {
      unchanged += 1;
      continue;
    }
    const { error } = await supabase
      .from("questions")
      .update({ question_text: proposed })
      .eq("id", item.questionId)
      .eq("status", "draft");
    if (error) {
      failed += 1;
      if (!firstError) firstError = error.message;
    } else {
      updated += 1;
    }
  }

  if (failed > 0 && updated === 0) {
    return { error: "saveFailed", detail: firstError, updated: 0, failed };
  }
  refresh(paperId);
  if (failed > 0) {
    return { error: "partialSaveFailed", detail: firstError, updated, failed };
  }
  return { ok: true, updated, unchanged };
}

export async function attachSectionImageToPaperQuestionsAction(input: {
  paperId: string;
  questionIds: string[];
  imageMarkdown: string;
  placement?: "above" | "below";
}): Promise<
  | { error: "permission" | "invalid" | "loadPaperFailed" | "saveFailed"; detail?: string }
  | { ok: true; updated: number; unchanged: number }
> {
  if (
    !isUuid(input.paperId) ||
    !Array.isArray(input.questionIds) ||
    input.questionIds.length === 0 ||
    !/^!\[[^\]]*\]\(eps-asset:[^)\s]+\)$/.test(input.imageMarkdown.trim())
  ) {
    return { error: "invalid" };
  }
  const supabase = await client("content.edit");
  if (!supabase) return { error: "permission" };

  const { data: members, error: memberError } = await supabase
    .from("exam_paper_questions")
    .select("question_id, questions(id, status, question_text)")
    .eq("paper_id", input.paperId);
  if (memberError || !members) {
    return { error: "loadPaperFailed", detail: memberError?.message };
  }

  const allowedDrafts = new Map<string, string>();
  for (const row of members) {
    const q = Array.isArray(row.questions) ? row.questions[0] : row.questions;
    if (!q || typeof q !== "object") continue;
    const rec = q as { id?: unknown; status?: unknown; question_text?: unknown };
    if (rec.status !== "draft") continue;
    allowedDrafts.set(String(rec.id ?? row.question_id), String(rec.question_text ?? ""));
  }

  const placement = input.placement === "below" ? "below" : "above";
  let updated = 0;
  let unchanged = 0;
  for (const questionId of input.questionIds) {
    if (!isUuid(questionId)) continue;
    const current = allowedDrafts.get(questionId);
    if (current === undefined) continue;
    const next = applySectionImageToQuestionText(current, input.imageMarkdown, placement);
    if (next === current.trim()) {
      unchanged += 1;
      continue;
    }
    const { error } = await supabase
      .from("questions")
      .update({ question_text: next })
      .eq("id", questionId)
      .eq("status", "draft");
    if (error) return { error: "saveFailed", detail: error.message };
    updated += 1;
  }

  refresh(input.paperId);
  return { ok: true, updated, unchanged };
}
