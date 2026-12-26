import "server-only";

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import type { ExamPaperRecord } from "@/lib/content/exam-paper-rules";
import { parsePublication } from "@/lib/content/exam-paper-supabase";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";
import { plainPreview } from "@/lib/content/rich-text";
import { overlayCanonicalPaperMarks, theoryItemCanSave } from "@/lib/import/theory-stage";
import { applyTheoryReadiness, mapImportItemRow, type ImportBatchListItem, type ImportBatchRecord, type ImportSectionRecord } from "@/lib/import/import-batch-supabase";
import { missingMembershipsByDestination } from "@/lib/import/mixed-destination";
import {
  batchProgress,
  importDocumentKind,
  type ImportBatchStatus,
  type ImportReviewState,
  type ImportStatusInput,
  type ImportWorking,
} from "@/lib/import/batch-rules";

const HARNESS_EDITOR = "23000000-0000-4000-8000-000000000002";
type PgClient = {
  connect: () => Promise<void>;
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  end: () => Promise<void>;
};
type Pg = {
  Client: new (config: { connectionString: string }) => PgClient;
  types: { setTypeParser: (oid: number, parser: (value: string) => string) => void };
};

let pg: Pg | null = null;

function assertHarnessAllowed() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("The isolated import harness is not available in production.");
  }
  if (!process.env.EPS_IMPORT_HARNESS_URL) {
    throw new Error("EPS_IMPORT_HARNESS_URL is not set");
  }
}

/** pg lives in the isolated verify scripts, not in the production install. Load it only when a harness query runs. */
function postgres() {
  assertHarnessAllowed();
  if (pg) return pg;
  const packageJson = path.join(process.cwd(), "scripts", "local-016-ticket-reads-verify", "package.json");
  if (!fs.existsSync(packageJson)) {
    throw new Error("The isolated import harness is not available in this environment.");
  }
  const loaded = createRequire(packageJson)("pg") as Pg;
  loaded.types.setTypeParser(1114, (value) => value);
  loaded.types.setTypeParser(1184, (value) => value);
  pg = loaded;
  return loaded;
}

function harnessClient() {
  return new (postgres().Client)({ connectionString: connectionString() });
}

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

function connectionString() {
  assertHarnessAllowed();
  return process.env.EPS_IMPORT_HARNESS_URL as string;
}

async function withEditor<T>(run: (db: Queryable) => Promise<T>): Promise<T> {
  const db = harnessClient();
  await db.connect();
  try {
    await db.query("begin");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [HARNESS_EDITOR]);
    await db.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
    await db.query("set local role authenticated");
    const result = await run(db);
    await db.query("commit");
    return result;
  } catch (error) {
    await db.query("rollback");
    throw error;
  } finally {
    await db.end();
  }
}

function castFor(key: string, value: unknown) {
  if (key === "p_acknowledge_warnings") return "::text[]";
  if (value && typeof value === "object") return "::jsonb";
  if (key.includes("updated_at") || key.includes("expected")) return "::timestamptz";
  if (key.endsWith("_id")) return "::uuid";
  if (typeof value === "boolean") return "::boolean";
  return "";
}

function sqlValue(key: string, value: unknown) {
  if (key === "p_acknowledge_warnings") return value;
  if (value && typeof value === "object") return JSON.stringify(value);
  return value;
}

const SQL_NAME = /^[a-z_][a-z0-9_]*$/;

function selectedColumns(columns: string) {
  if (columns.trim() === "*") return "*";
  const parts = columns.split(",").map((part) => part.trim()).filter((part) => part && !part.includes("(") && !part.includes(" "));
  return (parts.length ? parts : ["*"]).map((part) => (part === "*" ? "*" : quoteName(part))).join(", ");
}

function quoteName(value: string) {
  if (!SQL_NAME.test(value)) throw new Error("invalid_sql_name");
  return value;
}

type HarnessFilter = { kind: "eq" | "neq" | "in"; column: string; value: unknown };

function harnessFrom(table: string) {
  const filters: HarnessFilter[] = [];
  let columns = "*";
  let orderBy: { column: string; ascending: boolean } | null = null;
  let write: { kind: "insert" | "update"; row: Record<string, unknown> } | null = null;

  const execute = async () => {
    const tableName = quoteName(table);
    const params: unknown[] = [];
    const where = filters.map((filter) => {
      const column = quoteName(filter.column);
      params.push(filter.kind === "in" ? filter.value : filter.value);
      const index = params.length;
      if (filter.kind === "in") {
        const values = Array.isArray(filter.value) ? filter.value : [];
        const uuid = values.length > 0 && values.every((value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value));
        return `${column} = any($${index}${uuid ? "::uuid[]" : ""})`;
      }
      if (filter.kind === "neq") return `${column} is distinct from $${index}`;
      return `${column} = $${index}`;
    });
    const clause = where.length ? ` where ${where.join(" and ")}` : "";
    let sql: string;
    if (write?.kind === "insert") {
      const keys = Object.keys(write.row).filter((key) => write?.row[key] !== undefined);
      keys.forEach((key) => quoteName(key));
      const values = keys.map((key) => {
        const value = write?.row[key];
        params.push(value && typeof value === "object" ? JSON.stringify(value) : value);
        const cast = value && typeof value === "object" ? "::jsonb" : "";
        return `$${params.length}${cast}`;
      });
      const returning = selectedColumns(columns);
      sql = `insert into public.${tableName} (${keys.map(quoteName).join(", ")}) values (${values.join(", ")}) returning ${returning}`;
    } else if (write?.kind === "update") {
      const keys = Object.keys(write.row).filter((key) => write?.row[key] !== undefined);
      const sets = keys.map((key) => {
        quoteName(key);
        const value = write?.row[key];
        params.push(value && typeof value === "object" ? JSON.stringify(value) : value);
        const cast = value && typeof value === "object" ? "::jsonb" : "";
        return `${quoteName(key)} = $${params.length}${cast}`;
      });
      sql = `update public.${tableName} set ${sets.join(", ")}${clause} returning *`;
    } else {
      const selected = selectedColumns(columns);
      const order = orderBy ? ` order by ${quoteName(orderBy.column)} ${orderBy.ascending ? "asc" : "desc"}` : "";
      sql = `select ${selected} from public.${tableName}${clause}${order}`;
    }
    const rows = await withEditor(async (db) => (await db.query(sql, params)).rows);
    return rows;
  };

  const builder = {
    select(next = "*") {
      columns = next;
      return builder;
    },
    insert(row: Record<string, unknown>) {
      write = { kind: "insert", row };
      return builder;
    },
    update(row: Record<string, unknown>) {
      write = { kind: "update", row };
      return builder;
    },
    eq(column: string, value: unknown) {
      filters.push({ kind: "eq", column, value });
      return builder;
    },
    not(column: string, operator: string, value: unknown) {
      if (operator === "eq") filters.push({ kind: "neq", column, value });
      return builder;
    },
    in(column: string, value: unknown[]) {
      filters.push({ kind: "in", column, value });
      return builder;
    },
    order(column: string, options?: { ascending?: boolean }) {
      orderBy = { column, ascending: options?.ascending !== false };
      return builder;
    },
    async maybeSingle() {
      try {
        const rows = await execute();
        return { data: rows[0] ?? null, error: null };
      } catch (error) {
        return { data: null, error: { message: error instanceof Error ? error.message : "query failed" } };
      }
    },
    async single() {
      try {
        const rows = await execute();
        if (!rows[0]) return { data: null, error: { message: "not found" } };
        return { data: rows[0], error: null };
      } catch (error) {
        return { data: null, error: { message: error instanceof Error ? error.message : "query failed" } };
      }
    },
    then(onFulfilled: (value: { data: Record<string, unknown>[]; error: null }) => unknown, onRejected?: (reason: unknown) => unknown) {
      return execute()
        .then((rows) => onFulfilled({ data: rows, error: null }))
        .catch(onRejected);
    },
  };
  return builder;
}

function trace(entry: Record<string, unknown>) {
  if (!process.env.EPS_IMPORT_HARNESS_TRACE) return;
  const file = path.join(process.cwd(), "scripts/local-026-save-verify/trace.log");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

export async function harnessWriteAuditLog(action: {
  adminId: string;
  action: string;
  entityType: string;
  entityId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
}) {
  const db = harnessClient();
  await db.connect();
  try {
    await db.query(
      `insert into public.admin_audit_logs (admin_id, action, entity_type, entity_id, metadata, ip_address)
       values ($1, $2, $3, $4, $5::jsonb, $6)`,
      [action.adminId, action.action, action.entityType, action.entityId ?? null, JSON.stringify(action.metadata ?? {}), action.ipAddress ?? null],
    );
  } finally {
    await db.end();
  }
}

export function harnessEditor() {
  return {
    adminId: HARNESS_EDITOR,
    supabase: {
      from(table: string) {
        return harnessFrom(table);
      },
      async rpc(fn: string, args: Record<string, unknown>) {
        const keys = Object.keys(args);
        const values = keys.map((key) => sqlValue(key, args[key]));
        const placeholders = keys.map((key, index) => `$${index + 1}${castFor(key, args[key])}`).join(", ");
        try {
          const data = await withEditor(async (db) => {
            const out = await db.query(`select public.${fn}(${placeholders}) as value`, values);
            return out.rows[0]?.value ?? null;
          });
          let stored: Record<string, unknown> | null = null;
          if (args.p_item_id) {
            const reader = harnessClient();
            await reader.connect();
            try {
              const row = await reader.query(
                `select working ->> 'explanation' as explanation, review_state, answer_confirmed, saved_question_id::text, updated_at::text as updated_at
                 from public.import_batch_items where id = $1`,
                [args.p_item_id],
              );
              stored = row.rows[0] ?? null;
            } finally {
              await reader.end();
            }
          }
          trace({
            fn,
            expectedUpdatedAt: args.p_expected_updated_at ?? null,
            submittedExplanation: (args.p_working as ImportWorking | undefined)?.explanation ?? null,
            answerConfirmed: args.p_answer_confirmed ?? null,
            acknowledge: args.p_acknowledge_warnings ?? null,
            returned: data,
            stored,
          });
          return { data, error: null };
        } catch (error) {
          const failure = error as { message?: string; code?: string };
          let stored: Record<string, unknown> | null = null;
          if (args.p_item_id) {
            const reader = harnessClient();
            await reader.connect();
            try {
              const row = await reader.query(
                `select updated_at::text as updated_at from public.import_batch_items where id = $1`,
                [args.p_item_id],
              );
              stored = row.rows[0] ?? null;
            } finally {
              await reader.end();
            }
          }
          trace({
            fn,
            failed: true,
            message: failure.message,
            code: failure.code,
            expectedUpdatedAt: args.p_expected_updated_at ?? null,
            stored,
            submittedExplanation: (args.p_working as ImportWorking | undefined)?.explanation ?? null,
          });
          return { data: null, error: { message: failure.message ?? "save failed", code: failure.code } };
        }
      },
    },
  };
}

/** The subject choices the paper form needs, read from the isolated database. */
export async function loadHarnessSubjects(): Promise<AdminSubjectRow[]> {
  const db = harnessClient();
  await db.connect();
  try {
    const rows = await db.query(
      `select id::text as id, name, slug, description, is_core, is_active, display_order, updated_at::text as updated_at
       from public.subjects order by display_order, name`,
    );
    return rows.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      slug: String(row.slug),
      description: (row.description as string | null) ?? null,
      isCore: row.is_core === true,
      isActive: row.is_active === true,
      displayOrder: Number(row.display_order) || 0,
      updatedAt: row.updated_at == null ? null : String(row.updated_at),
      topicCount: 0,
      activeTopicCount: 0,
      questionCount: 0,
      publishedCount: 0,
      draftCount: 0,
    }));
  } finally {
    await db.end();
  }
}

/** The paper page's data from the isolated database, read by paper id with the same joins as getExamPaper. */
export async function loadHarnessExamPaper(paperId: string): Promise<ExamPaperRecord | null> {
  const db = harnessClient();
  await db.connect();
  try {
    const paper = await db.query(
      `select p.*, s.name as subject_name from public.exam_papers p join public.subjects s on s.id = p.subject_id where p.id = $1::uuid`,
      [paperId],
    );
    const row = paper.rows[0];
    if (!row) return null;
    const members = await db.query(
      `select epq.question_id::text as question_id, epq.source_number, epq.source_label, epq.display_order, epq.section, epq.marks,
              q.question_type, q.question_text, q.status, q.topic_id, t.name as topic_name
       from public.exam_paper_questions epq
       join public.questions q on q.id = epq.question_id
       left join public.topics t on t.id = q.topic_id
       where epq.paper_id = $1::uuid
       order by epq.display_order`,
      [paperId],
    );
    const checks = await withEditor(async (editor) => ({
      readiness: (await editor.query(`select public.admin_exam_paper_readiness($1::uuid) as value`, [paperId])).rows[0]?.value,
      publication: (await editor.query(`select public.admin_exam_paper_publication_check($1::uuid) as value`, [paperId])).rows[0]?.value,
    }));
    const ready = (checks.readiness ?? {}) as Record<string, unknown>;
    return {
      id: String(row.id),
      subjectId: String(row.subject_id),
      subjectName: String(row.subject_name ?? ""),
      title: row.title == null ? null : String(row.title),
      examBody: (row.exam_body as string | null) ?? null,
      examination: (row.examination as string | null) ?? null,
      year: row.year == null ? null : Number(row.year),
      paperNumber: (row.paper_number as string | null) ?? null,
      paperType: (row.paper_type as ExamPaperRecord["paperType"]) ?? null,
      session: (row.session as ExamPaperRecord["session"]) ?? null,
      countryCode: (row.country_code as string | null) ?? null,
      expectedQuestionCount: row.expected_question_count == null ? null : Number(row.expected_question_count),
      status: row.status as ExamPaperRecord["status"],
      updatedAt: String(row.updated_at),
      durationMinutes: row.duration_minutes == null ? null : Number(row.duration_minutes),
      sectionADurationMinutes:
        (row as { section_a_duration_minutes?: number | null }).section_a_duration_minutes == null
          ? null
          : Number((row as { section_a_duration_minutes?: number | null }).section_a_duration_minutes),
      sectionBDurationMinutes:
        (row as { section_b_duration_minutes?: number | null }).section_b_duration_minutes == null
          ? null
          : Number((row as { section_b_duration_minutes?: number | null }).section_b_duration_minutes),
      instructions: (row.instructions as string | null) ?? null,
      questionSelectionRule: row.question_selection_rule == null ? null : String(row.question_selection_rule),
      questionSelectionConfig: row.question_selection_config && typeof row.question_selection_config === "object" ? row.question_selection_config as ExamPaperRecord["questionSelectionConfig"] : null,
      firstPublishedAt: row.first_published_at == null ? null : String(row.first_published_at),
      lastPublishedAt: row.last_published_at == null ? null : String(row.last_published_at),
      aiTheoryMarking: row.ai_theory_marking === true,
      readiness: {
        ready: ready.ready === true,
        missingDetails: Array.isArray(ready.missingDetails) ? ready.missingDetails.map(String) : [],
        issues: Array.isArray(ready.issues) ? ready.issues.map(String) : [],
        memberCount: Number(ready.memberCount) || 0,
        ineligibleCount: Number(ready.ineligibleCount) || 0,
        expectedQuestionCount: ready.expectedQuestionCount == null ? null : Number(ready.expectedQuestionCount),
        questionsConfirmed: ready.questionsConfirmed === true,
        referenced: ready.referenced === true,
        attentionQuestionIds: Array.isArray(ready.attentionQuestionIds) ? ready.attentionQuestionIds.map(String) : [],
        deleteBlocker: ready.deleteBlocker === "published" || ready.deleteBlocker === "archived" || ready.deleteBlocker === "referenced" ? ready.deleteBlocker : null,
      },
      publication: parsePublication(checks.publication),
      members: members.rows.map((member) => ({
        questionId: String(member.question_id),
        questionType: member.question_type as ExamPaperRecord["members"][number]["questionType"],
        questionText: plainPreview(String(member.question_text ?? "")),
        questionStatus: member.status as ExamPaperRecord["members"][number]["questionStatus"],
        topicName: member.topic_id ? String(member.topic_name ?? "") : null,
        sourceNumber: member.source_number == null ? null : Number(member.source_number),
        sourceLabel: (member.source_label as string | null) ?? null,
        displayOrder: Number(member.display_order),
        section: (member.section as string | null) ?? null,
        marks: member.marks == null ? null : Number(member.marks),
      })),
    };
  } finally {
    await db.end();
  }
}

export async function harnessDisposablePaperId() {
  const db = harnessClient();
  await db.connect();
  try {
    const rows = process.env.EPS_IMPORT_HARNESS_PAPER
      ? await db.query(`select id::text as id from public.exam_papers where id = $1::uuid`, [process.env.EPS_IMPORT_HARNESS_PAPER])
      : await db.query(`select id::text as id from public.exam_papers where title = 'Disposable objective' limit 1`);
    return rows.rows[0] ? String(rows.rows[0].id) : null;
  } finally {
    await db.end();
  }
}

function harnessStatusInput(item: Record<string, unknown>, sectionPaperId: string | null): ImportStatusInput {
  const itemKind = item.item_kind === "theory" || item.item_kind === "objective" ? item.item_kind : null;
  const warnings = Array.isArray(item.warnings) ? (item.warnings as ImportStatusInput["warnings"]) : [];
  const resolvedWarnings = Array.isArray(item.resolved_warnings) ? item.resolved_warnings.map(String) : [];
  return {
    reviewState: item.review_state as ImportReviewState,
    answerConfirmed: Boolean(item.answer_confirmed),
    warnings,
    resolvedWarnings,
    duplicateMatches: Array.isArray(item.duplicate_matches) ? item.duplicate_matches : [],
    duplicateDecision: (item.duplicate_decision as ImportStatusInput["duplicateDecision"]) ?? null,
    linkedQuestionId: item.linked_question_id ? String(item.linked_question_id) : null,
    working: { correctOptionLabel: (item.working as { correctOptionLabel?: string | null } | null)?.correctOptionLabel ?? null },
    itemKind,
    theoryCanSave: itemKind === "theory" && theoryItemCanSave({
      reviewState: String(item.review_state ?? ""),
      warnings,
      resolvedWarnings,
      sectionPaperId,
    }),
  };
}

export async function listHarnessBatches(): Promise<ImportBatchListItem[]> {
  const db = harnessClient();
  await db.connect();
  try {
    const rows = await db.query(
      `select b.id, b.status, b.source_filename, b.source_bytes, b.exam_paper_id, b.summary, b.rejection_code, b.created_at, b.updated_at,
              p.title as paper_title, p.year as paper_year, p.paper_type, s.name as subject_name
       from public.import_batches b
       left join public.exam_papers p on p.id = b.exam_paper_id
       left join public.subjects s on s.id = p.subject_id
       where b.created_by = $1
       order by b.created_at desc`,
      [HARNESS_EDITOR],
    );
    const items = await db.query(
      `select batch_id, review_state, answer_confirmed, warnings, resolved_warnings, duplicate_matches,
              duplicate_decision, linked_question_id, item_kind, section_id::text, working
       from public.import_batch_items i
       where i.batch_id in (select id from public.import_batches where created_by = $1)`,
      [HARNESS_EDITOR],
    );
    const sections = await db.query(
      `select id::text, exam_paper_id::text from public.import_batch_sections
       where batch_id in (select id from public.import_batches where created_by = $1)`,
      [HARNESS_EDITOR],
    );
    const sectionPapers = new Map(sections.rows.map((section) => [String(section.id), section.exam_paper_id ? String(section.exam_paper_id) : null]));
    const grouped = new Map<string, ImportStatusInput[]>();
    const kinds = new Map<string, string[]>();
    for (const item of items.rows) {
      const list = grouped.get(String(item.batch_id)) ?? [];
      const sectionId = item.section_id ? String(item.section_id) : "";
      list.push(harnessStatusInput(item, sectionId ? sectionPapers.get(sectionId) ?? null : null));
      grouped.set(String(item.batch_id), list);
      if (item.item_kind === "objective" || item.item_kind === "theory") {
        const kindList = kinds.get(String(item.batch_id)) ?? [];
        kindList.push(String(item.item_kind));
        kinds.set(String(item.batch_id), kindList);
      }
    }
    return rows.rows.map((row) => ({
      id: String(row.id),
      status: String(row.status) as ImportBatchStatus,
      sourceFilename: String(row.source_filename),
      sourceBytes: Number(row.source_bytes),
      examPaperId: row.exam_paper_id ? String(row.exam_paper_id) : null,
      paperTitle: row.paper_title ? String(row.paper_title) : null,
      paperSubject: row.subject_name ? String(row.subject_name) : null,
      paperYear: row.paper_year == null ? null : Number(row.paper_year),
      paperType: row.paper_type ? String(row.paper_type) : null,
      paperSession: null,
      paperStatus: null,
      documentKind: importDocumentKind(kinds.get(String(row.id)) ?? [], row.paper_type ? String(row.paper_type) : null),
      documentRole: null,
      questionsAttachedToPaper: false,
      hasPaperLink: Boolean(row.exam_paper_id),
      extractedAt: null,
      progress: batchProgress(grouped.get(String(row.id)) ?? []),
      summary: (row.summary ?? {}) as Record<string, unknown>,
      rejectionCode: row.rejection_code ? String(row.rejection_code) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  } finally {
    await db.end();
  }
}

export async function loadHarnessBatch(batchId?: string): Promise<ImportBatchRecord | null> {
  const db = harnessClient();
  await db.connect();
  try {
    const batch = await db.query(
      `select b.id, b.status, b.source_filename, b.source_bytes, b.source_sha256, b.exam_paper_id,
              b.summary, b.rejection_code, b.rejection_message, b.created_at, b.updated_at,
              p.title as paper_title, p.year as paper_year, p.paper_type, s.name as subject_name
       from public.import_batches b
       left join public.exam_papers p on p.id = b.exam_paper_id
       left join public.subjects s on s.id = p.subject_id
       where b.created_by = $1 and ($2::uuid is null and b.source_filename = 'WASSCE 2022.docx' or b.id = $2::uuid)
       order by b.created_at desc
       limit 1`,
      [HARNESS_EDITOR, batchId ?? null],
    );
    const row = batch.rows[0];
    if (!row) return null;
    const items = await db.query(
      `select * from public.import_batch_items where batch_id = $1 order by sequence`,
      [row.id],
    );
    const sectionRows = await db.query(
      `select id::text, batch_id::text, kind, ordinal, source_label, source_title, detected, exam_paper_id::text
       from public.import_batch_sections where batch_id = $1 order by ordinal`,
      [row.id],
    );
    const sections: ImportSectionRecord[] = sectionRows.rows.map((section) => ({
      id: String(section.id),
      batchId: String(section.batch_id),
      kind: section.kind === "theory" ? "theory" : "objective",
      ordinal: Number(section.ordinal),
      sourceLabel: section.source_label ? String(section.source_label) : null,
      sourceTitle: section.source_title ? String(section.source_title) : null,
      detected: {
        ...(section.detected && typeof section.detected === "object" ? section.detected as ImportSectionRecord["detected"] : {}),
        subject: section.detected && typeof section.detected === "object" && "subject" in section.detected ? String((section.detected as { subject?: string }).subject ?? "") || null : null,
        year: section.detected && typeof section.detected === "object" && "year" in section.detected ? String((section.detected as { year?: string }).year ?? "") || null : null,
        paperNumber: section.detected && typeof section.detected === "object" && "paperNumber" in section.detected ? String((section.detected as { paperNumber?: string }).paperNumber ?? "") || null : null,
        examBody: section.detected && typeof section.detected === "object" && "examBody" in section.detected ? String((section.detected as { examBody?: string }).examBody ?? "") || null : null,
        paperType: section.detected && typeof section.detected === "object" && "paperType" in section.detected ? String((section.detected as { paperType?: string }).paperType ?? "") || null : null,
        sharedPrompts: section.detected && typeof section.detected === "object" && Array.isArray((section.detected as { sharedPrompts?: unknown }).sharedPrompts)
          ? ((section.detected as { sharedPrompts: unknown[] }).sharedPrompts.map((prompt) => String(prompt)).filter(Boolean))
          : [],
        durationMinutes: null,
        marks: null,
        selectionRule: null,
        instructions: null,
        proposalConfident: false,
        sectionPrompts: [],
      },
      examPaperId: section.exam_paper_id ? String(section.exam_paper_id) : null,
      paperTitle: null,
      linkedPaper: null,
    }));
    let mapped = applyTheoryReadiness(items.rows.map((item) => mapImportItemRow(item)), sections);
    const paperIds = sections.map((section) => section.examPaperId).filter((id): id is string => Boolean(id));
    if (paperIds.length) {
      const titles = await db.query(`select id::text, coalesce(title, '') as title from public.exam_papers where id = any($1::uuid[])`, [paperIds]);
      const byId = new Map(titles.rows.map((paper) => [String(paper.id), String(paper.title || "")]));
      for (const section of sections) {
        if (section.examPaperId) section.paperTitle = byId.get(section.examPaperId) || null;
      }
    }
    let paperMembership: ImportBatchRecord["paperMembership"] = null;
    let sectionMemberships: ImportBatchRecord["sectionMemberships"];
    let destinationModePreference: ImportBatchRecord["destinationModePreference"] = null;
    const summaryObj = (row.summary ?? {}) as Record<string, unknown>;
    if (summaryObj.destinationMode === "mixed" || summaryObj.destinationMode === "split") {
      destinationModePreference = summaryObj.destinationMode;
    }
    const membershipPaperIds = [...new Set([...(row.exam_paper_id ? [String(row.exam_paper_id)] : []), ...paperIds])];
    if (membershipPaperIds.length) {
      const members = await db.query(
        `select paper_id::text as paper_id, question_id::text as question_id from public.exam_paper_questions where paper_id = any($1::uuid[])`,
        [membershipPaperIds],
      );
      const membersByPaper = new Map<string, Set<string>>();
      for (const member of members.rows) {
        const paperId = String(member.paper_id);
        const set = membersByPaper.get(paperId) ?? new Set<string>();
        set.add(String(member.question_id));
        membersByPaper.set(paperId, set);
      }
      if (sections.length) {
        const summary = missingMembershipsByDestination({
          sections: sections.map((section) => ({
            id: section.id,
            kind: section.kind,
            examPaperId: section.examPaperId,
            paperTitle: section.paperTitle,
            paperType: section.linkedPaper?.paperType ?? null,
            questionCount: section.linkedPaper?.questionCount ?? null,
          })),
          items: mapped.map((item) => ({
            sectionId: item.sectionId,
            reviewState: item.reviewState,
            savedQuestionId: item.savedQuestionId,
          })),
          membersByPaper,
        });
        paperMembership = {
          paperTotal: [...membersByPaper.values()].reduce((sum, set) => sum + set.size, 0),
          savedOnPaper: summary.overallOnPaper,
          savedTotal: summary.overallSaved,
        };
        sectionMemberships = sections.map((section, index) => {
          const rowMembership = summary.bySection[index];
          return {
            sectionId: section.id,
            kind: section.kind,
            paperId: rowMembership?.paperId ?? section.examPaperId,
            paperTitle: rowMembership?.paperTitle ?? section.paperTitle,
            paperType: rowMembership?.paperType ?? null,
            savedTotal: rowMembership?.savedTotal ?? 0,
            savedOnPaper: rowMembership?.savedOnPaper ?? 0,
            missing: rowMembership?.missing ?? 0,
            paperTotal: rowMembership?.paperTotal ?? 0,
          };
        });
      } else if (row.exam_paper_id) {
        const ids = membersByPaper.get(String(row.exam_paper_id)) ?? new Set<string>();
        const saved = mapped.filter((item) => item.reviewState === "saved" && item.savedQuestionId);
        paperMembership = {
          paperTotal: ids.size,
          savedOnPaper: saved.filter((item) => ids.has(item.savedQuestionId!)).length,
          savedTotal: saved.length,
        };
      }
    }
    const markPaperIds = [...new Set([...(row.exam_paper_id ? [String(row.exam_paper_id)] : []), ...paperIds])];
    if (markPaperIds.length) {
      const markRows = await db.query(
        `select paper_id::text, question_id::text, marks from public.exam_paper_questions where paper_id = any($1::uuid[])`,
        [markPaperIds],
      );
      const marks = new Map(markRows.rows.map((member) => [`${member.paper_id}:${member.question_id}`, member.marks == null ? null : Number(member.marks)]));
      mapped = overlayCanonicalPaperMarks(mapped, sections, marks);
    }
    return {
      paperMembership,
      sectionMemberships,
      destinationModePreference,
      id: String(row.id),
      status: String(row.status) as ImportBatchStatus,
      sourceFilename: String(row.source_filename),
      sourceBytes: Number(row.source_bytes),
      sourceSha256: String(row.source_sha256),
      examPaperId: row.exam_paper_id ? String(row.exam_paper_id) : null,
      paperTitle: row.paper_title ? String(row.paper_title) : null,
      paperSubject: row.subject_name ? String(row.subject_name) : null,
      paperYear: row.paper_year == null ? null : Number(row.paper_year),
      paperType: row.paper_type ? String(row.paper_type) : null,
      paperSession: null,
      paperStatus: null,
      documentKind: importDocumentKind(mapped.map((item) => item.itemKind), row.paper_type ? String(row.paper_type) : null),
      documentRole: null,
      questionsAttachedToPaper: false,
      hasPaperLink: Boolean(row.exam_paper_id),
      extractedAt: null,
      answerKey: null,
      answerMatchSummary: null,
      progress: batchProgress(mapped),
      summary: summaryObj,
      paperSuggestions: [],
      rejectionCode: row.rejection_code ? String(row.rejection_code) : null,
      rejectionMessage: row.rejection_message ? String(row.rejection_message) : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
      items: mapped,
      sections,
      reviewerNames: {},
    };
  } finally {
    await db.end();
  }
}

export async function loadHarnessDraftPapers() {
  const db = harnessClient();
  await db.connect();
  try {
    const rows = await db.query(
      `select id::text, coalesce(title, '') as title, paper_type, subject_id::text, year, paper_number, exam_body,
              (select name from public.subjects s where s.id = exam_papers.subject_id) as subject_name
       from public.exam_papers where status = 'draft' order by updated_at desc limit 100`,
    );
    return rows.rows.map((row) => ({
      id: String(row.id),
      title: String(row.title || "Exam paper"),
      paperType: row.paper_type ? String(row.paper_type) : null,
      subjectId: row.subject_id ? String(row.subject_id) : null,
      subjectName: row.subject_name ? String(row.subject_name) : null,
      year: row.year == null ? null : Number(row.year),
      paperNumber: row.paper_number ? String(row.paper_number) : null,
      examBody: row.exam_body ? String(row.exam_body) : null,
    }));
  } finally {
    await db.end();
  }
}
