import "server-only";

import type { ImportPublicationBlocker } from "@/lib/content/exam-paper-rules";
import { reconcileImports, type ReconcileContent, type ReconcileDifference, type ReconcileItem, type ReconcileQuestion, type ReconcileVerdict } from "@/lib/import/reconcile";
import type { createSupabaseServerClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export type ReconcileSide = Pick<ReconcileContent, "text" | "options" | "correct">;
export type ReconcileRow = {
  itemId: string;
  batchId: string;
  number: number;
  kind: "objective" | "theory";
  updatedAt: string;
  reason: ImportPublicationBlocker["reason"];
  imported: ReconcileSide;
  match: { questionId: string; number: number | null; updatedAt: string; published: boolean; content: ReconcileSide } | null;
  verdict: ReconcileVerdict;
  similarity: number;
  differences: ReconcileDifference[];
};
export type ReconcileBatch = {
  id: string;
  filename: string;
  status: string;
  createdAt: string;
  items: number;
  open: number;
  /** Open questions of the other type, which belong on their own paper. */
  wrongComponent: number;
};
export type ReconcileDecision = { itemId: string; number: number | null; decision: "matched" | "not_needed"; reason: string | null; wordingApplied: boolean };
export type Reconciliation = {
  rows: ReconcileRow[];
  batches: ReconcileBatch[];
  decisions: ReconcileDecision[];
  /** Draft papers of the other type with the same subject, year and session. */
  targets: { id: string; label: string }[];
  /** Every question on the paper that no import item already uses. */
  choices: { questionId: string; number: number | null; text: string }[];
};

type Part = { label?: string | null; prompt?: string | null; parts?: Part[] };

function partText(parts: Part[] | undefined): string {
  return (parts ?? []).map((part) => `${part.label ? `(${part.label}) ` : ""}${part.prompt ?? ""}\n${partText(part.parts)}`).join("").trimEnd();
}

function itemContent(working: Record<string, unknown>, kind: "objective" | "theory"): ReconcileSide {
  const options = Array.isArray(working.options) ? (working.options as { label?: unknown; text?: unknown }[]) : [];
  const own = String(working.questionText ?? working.prompt ?? "");
  return {
    text: kind === "theory" ? [own, partText(working.parts as Part[])].filter((value) => value.trim()).join("\n") : own,
    options: options.map((option) => ({ label: String(option.label ?? ""), text: String(option.text ?? "") })),
    correct: working.correctOptionLabel ? String(working.correctOptionLabel) : null,
  };
}

type DecidedItem = { batch_id: string; source_number: number | null; sequence: number };
const one = (value: unknown) => (Array.isArray(value) ? value[0] : value) as DecidedItem | null | undefined;

export type PaperDocument = { id: string; filename: string };

/** Word documents kept from this paper's imports, newest first. */
export async function listPaperDocuments(supabase: Client, paperId: string): Promise<PaperDocument[]> {
  const { data: sections } = await supabase.from("import_batch_sections").select("batch_id").eq("exam_paper_id", paperId);
  const ids = [...new Set((sections ?? []).map((row) => row.batch_id as string))];
  const { data } = await supabase
    .from("import_batches")
    .select("id, source_filename, source_kind")
    .or([`exam_paper_id.eq.${paperId}`, ...(ids.length ? [`id.in.(${ids.join(",")})`] : [])].join(","))
    .not("storage_path", "is", null)
    .order("created_at", { ascending: false });
  return (data ?? []).filter((row) => !row.source_kind || row.source_kind === "docx").map((row) => ({ id: row.id, filename: row.source_filename }));
}

/** Compares every import item that blocks this paper with the questions already on it. */
export async function loadReconciliation(supabase: Client, paperId: string, blockers: ImportPublicationBlocker[]): Promise<Reconciliation | null> {
  const [members, decided, paper] = await Promise.all([
    supabase
      .from("exam_paper_questions")
      .select("question_id, source_number, questions!inner(question_type, question_text, status, updated_at, question_options(option_label, option_text, is_correct, display_order), theory_question_parts(source_label, prompt, display_order))")
      .eq("paper_id", paperId)
      .order("display_order"),
    supabase.from("import_item_resolutions").select("item_id, question_id, decision, reason, previous, import_batch_items(batch_id, source_number, sequence)").eq("paper_id", paperId),
    supabase.from("exam_papers").select("subject_id, year, session, paper_type").eq("id", paperId).maybeSingle(),
  ]);
  if (members.error || decided.error || paper.error || !paper.data) return null;
  const itemIds = blockers.map((blocker) => blocker.itemId);
  const batchIds = [...new Set(blockers.map((blocker) => blocker.batchId))];
  const [items, batches, linked] = itemIds.length
    ? await Promise.all([
        supabase.from("import_batch_items").select("id, working, updated_at").in("id", itemIds),
        supabase.from("import_batches").select("id, source_filename, status, created_at, import_batch_items(count)").in("id", batchIds),
        supabase.from("import_batch_items").select("batch_id, saved_question_id, linked_question_id").in("batch_id", batchIds).eq("review_state", "saved"),
      ])
    : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  if (items.error || batches.error || linked.error) return null;

  type Question = {
    question_type: "objective" | "theory"; question_text: string | null; status: string; updated_at: string;
    question_options: { option_label: string; option_text: string | null; is_correct: boolean; display_order: number }[];
    theory_question_parts: { source_label: string | null; prompt: string | null; display_order: number }[];
  };
  const published = new Map<string, { updatedAt: string; published: boolean }>();
  const questions: ReconcileQuestion[] = (members.data ?? []).map((row) => {
    const question = (Array.isArray(row.questions) ? row.questions[0] : row.questions) as unknown as Question;
    published.set(row.question_id, { updatedAt: question.updated_at, published: question.status === "published" });
    const options = [...question.question_options].sort((a, b) => a.display_order - b.display_order);
    const parts = [...question.theory_question_parts].sort((a, b) => a.display_order - b.display_order);
    return {
      questionId: row.question_id,
      kind: question.question_type,
      number: row.source_number,
      text: question.question_type === "theory"
        ? [question.question_text ?? "", partText(parts.map((part) => ({ label: part.source_label, prompt: part.prompt })))].filter(Boolean).join("\n")
        : question.question_text ?? "",
      options: options.map((option) => ({ label: option.option_label, text: option.option_text ?? "" })),
      correct: options.find((option) => option.is_correct)?.option_label ?? null,
    };
  });
  const itemById = new Map((items.data ?? []).map((item) => [item.id as string, item]));
  const contents: (ReconcileItem & { batchId: string })[] = blockers.flatMap((blocker) => {
    const item = itemById.get(blocker.itemId);
    if (!item || blocker.reason === "wrong_component") return [];
    return [{ itemId: blocker.itemId, batchId: blocker.batchId, kind: blocker.kind, number: blocker.number, ...itemContent(item.working as Record<string, unknown>, blocker.kind) }];
  });
  const used = [
    ...(linked.data ?? []).flatMap((row) => [row.saved_question_id, row.linked_question_id].map((questionId) => ({ batchId: row.batch_id, questionId }))),
    ...(decided.data ?? []).map((row) => ({ batchId: one(row.import_batch_items)?.batch_id ?? "", questionId: row.question_id })),
  ].filter((row): row is { batchId: string; questionId: string } => Boolean(row.questionId));
  const matches = new Map(reconcileImports(contents, questions, used).map((match) => [match.itemId, match]));
  const questionById = new Map(questions.map((question) => [question.questionId, question]));
  const side = (question: ReconcileContent): ReconcileSide => ({ text: question.text, options: question.options, correct: question.correct });

  const rows: ReconcileRow[] = blockers.flatMap((blocker) => {
    const item = itemById.get(blocker.itemId);
    if (!item) return [];
    const match = matches.get(blocker.itemId);
    const question = match?.questionId ? questionById.get(match.questionId) : undefined;
    return [{
      itemId: blocker.itemId,
      batchId: blocker.batchId,
      number: blocker.number,
      kind: blocker.kind,
      updatedAt: String(item.updated_at),
      reason: blocker.reason,
      imported: itemContent(item.working as Record<string, unknown>, blocker.kind),
      match: question ? { questionId: question.questionId, number: question.number, ...published.get(question.questionId)!, content: side(question) } : null,
      verdict: match?.verdict ?? "missing",
      similarity: match?.similarity ?? 0,
      differences: match?.differences ?? [],
    }];
  });

  let targets: Reconciliation["targets"] = [];
  const other = paper.data.paper_type === "objective" ? "theory" : paper.data.paper_type === "theory" ? "objective" : null;
  if (other && rows.some((row) => row.reason === "wrong_component") && paper.data.year && paper.data.session) {
    const { data } = await supabase.from("exam_papers").select("id, title, exam_version, exam_paper_questions(count)")
      .eq("subject_id", paper.data.subject_id).eq("year", paper.data.year).eq("session", paper.data.session).eq("paper_type", other).eq("status", "draft");
    targets = (data ?? []).map((row) => ({ id: row.id, label: [row.title, row.exam_version].filter(Boolean).join(" · ") || String(paper.data!.year) }));
  }
  return {
    rows,
    batches: (batches.data ?? []).map((batch) => ({
      id: batch.id,
      filename: batch.source_filename,
      status: batch.status,
      createdAt: batch.created_at,
      items: Number((batch.import_batch_items as unknown as { count: number }[])[0]?.count ?? 0),
      open: rows.filter((row) => row.batchId === batch.id).length,
      wrongComponent: rows.filter((row) => row.batchId === batch.id && row.reason === "wrong_component").length,
    })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    decisions: (decided.data ?? []).map((row) => {
      const item = one(row.import_batch_items);
      return { itemId: row.item_id, number: item?.source_number ?? item?.sequence ?? null, decision: row.decision, reason: row.reason, wordingApplied: Boolean(row.previous) };
    }).sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
    targets,
    choices: questions.map((question) => ({ questionId: question.questionId, number: question.number, text: question.text.slice(0, 90) })),
  };
}
