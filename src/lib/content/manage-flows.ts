import {
  SUBJECT_FIELDS,
  TOPIC_FIELDS,
  availableCatalogueEntries,
  catalogueEntry,
  manageFieldErrors,
  nextDisplayOrder,
  readManageForm,
  sameName,
  subjectCreateSchema,
  subjectInsertRow,
  subjectUpdateRow,
  subjectUpdateSchema,
  topicCreateSchema,
  topicInsertRow,
  topicUpdateRow,
  topicUpdateSchema,
  type ManageError,
  type ManageFieldError,
  type ManageFormState,
  type ManageFormValues,
  type ManageNotice,
  type SubjectInsertRow,
  type SubjectUpdateRow,
  type TopicInsertRow,
  type TopicUpdateRow,
} from "./manage-rules.ts";

export type SubjectRef = { id: string; name: string; slug: string; displayOrder: number };
export type TopicRef = { id: string; subjectId: string; name: string; slug: string; displayOrder: number };

export type StoreWrite = { ok: true; id: string } | { ok: false; reason: "duplicate" | "permission" | "notFound" | "failed" };

export type AuditEntry = {
  action: string;
  entityType: "subjects" | "topics";
  entityId: string;
  metadata: Record<string, unknown>;
};

/**
 * Persistence used by the subject and topic flows. Reads and writes run as the signed-in
 * admin, so database policies apply to every call; methods throw when a read fails.
 */
export interface ManageStore {
  subjectRefs(): Promise<SubjectRef[]>;
  topicRefs(subjectId: string): Promise<TopicRef[]>;
  topicRef(id: string): Promise<TopicRef | null>;
  insertSubject(row: SubjectInsertRow): Promise<StoreWrite>;
  updateSubject(id: string, row: SubjectUpdateRow): Promise<StoreWrite>;
  setSubjectActive(id: string, active: boolean): Promise<StoreWrite>;
  insertTopic(row: TopicInsertRow): Promise<StoreWrite>;
  updateTopic(id: string, row: TopicUpdateRow): Promise<StoreWrite>;
  setTopicActive(id: string, active: boolean): Promise<StoreWrite>;
  audit(entry: AuditEntry): Promise<void>;
}

export type FlowResult =
  | { ok: false; state: ManageFormState }
  | { ok: true; notice: ManageNotice; id: string; subjectId: string };

export type StatusResult = { ok: true } | { ok: false; error: ManageError };

function failed(values: ManageFormValues, error: ManageError, fieldErrors?: Partial<Record<string, ManageFieldError>>): FlowResult {
  return { ok: false, state: { error, fieldErrors, values } };
}

function writeError(reason: Exclude<StoreWrite, { ok: true }>["reason"]): ManageError {
  if (reason === "duplicate") return "duplicate";
  if (reason === "permission") return "permission";
  if (reason === "notFound") return "notFound";
  return "saveFailed";
}

async function safeAudit(store: ManageStore, entry: AuditEntry) {
  try {
    await store.audit(entry);
  } catch {
    console.error(`[content] audit log write failed for ${entry.action}`);
  }
}

function changedFields<T extends Record<string, unknown>>(before: Partial<T>, after: T) {
  return Object.keys(after).filter((key) => before[key] !== undefined && before[key] !== after[key]);
}

export async function createSubjectFlow(store: ManageStore, formData: FormData): Promise<FlowResult> {
  const values = readManageForm(formData, SUBJECT_FIELDS);
  const parsed = subjectCreateSchema.safeParse(values);
  if (!parsed.success) return failed(values, "invalid", manageFieldErrors(parsed.error));

  const entry = catalogueEntry(parsed.data.catalogueSlug);
  if (!entry) return failed(values, "invalid", { catalogueSlug: "catalogueRequired" });

  let existing: SubjectRef[];
  try {
    existing = await store.subjectRefs();
  } catch {
    return failed(values, "saveFailed");
  }

  if (!availableCatalogueEntries(existing.map((row) => row.slug)).some((option) => option.slug === entry.slug)) {
    return failed(values, "invalid", { catalogueSlug: "catalogueTaken" });
  }

  const row = subjectInsertRow(parsed.data, entry, nextDisplayOrder(existing.map((item) => item.displayOrder)));
  if (existing.some((item) => sameName(item.name, row.name))) {
    return failed(values, "invalid", { name: "nameTaken" });
  }

  const result = await store.insertSubject(row);
  if (!result.ok) return failed(values, writeError(result.reason));

  await safeAudit(store, {
    action: "create_subject",
    entityType: "subjects",
    entityId: result.id,
    metadata: { name: row.name, slug: row.slug, is_active: row.is_active },
  });

  return { ok: true, notice: "subjectCreated", id: result.id, subjectId: result.id };
}

export async function updateSubjectFlow(store: ManageStore, formData: FormData): Promise<FlowResult> {
  const values = readManageForm(formData, SUBJECT_FIELDS);
  const parsed = subjectUpdateSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors = manageFieldErrors(parsed.error);
    return failed(values, fieldErrors.id ? "notFound" : "invalid", fieldErrors);
  }

  let existing: SubjectRef[];
  try {
    existing = await store.subjectRefs();
  } catch {
    return failed(values, "saveFailed");
  }

  const current = existing.find((item) => item.id === parsed.data.id);
  if (!current) return failed(values, "notFound");

  const row = subjectUpdateRow(parsed.data, current.displayOrder);
  if (existing.some((item) => item.id !== current.id && sameName(item.name, row.name))) {
    return failed(values, "invalid", { name: "nameTaken" });
  }

  const result = await store.updateSubject(current.id, row);
  if (!result.ok) return failed(values, writeError(result.reason));

  await safeAudit(store, {
    action: "update_subject",
    entityType: "subjects",
    entityId: current.id,
    metadata: {
      name: row.name,
      is_active: row.is_active,
      changed: changedFields({ name: current.name, display_order: current.displayOrder }, { name: row.name, display_order: row.display_order }),
    },
  });

  return { ok: true, notice: "subjectUpdated", id: current.id, subjectId: current.id };
}

export async function createTopicFlow(store: ManageStore, formData: FormData): Promise<FlowResult> {
  const values = readManageForm(formData, TOPIC_FIELDS);
  const parsed = topicCreateSchema.safeParse(values);
  if (!parsed.success) return failed(values, "invalid", manageFieldErrors(parsed.error));

  let siblings: TopicRef[];
  try {
    const subjects = await store.subjectRefs();
    if (!subjects.some((item) => item.id === parsed.data.subjectId)) {
      return failed(values, "invalid", { subjectId: "subjectRequired" });
    }
    siblings = await store.topicRefs(parsed.data.subjectId);
  } catch {
    return failed(values, "saveFailed");
  }

  if (siblings.some((item) => sameName(item.name, parsed.data.name))) {
    return failed(values, "invalid", { name: "nameTaken" });
  }

  const row = topicInsertRow(
    parsed.data,
    siblings.map((item) => item.slug),
    nextDisplayOrder(siblings.map((item) => item.displayOrder)),
  );
  const result = await store.insertTopic(row);
  if (!result.ok) return failed(values, writeError(result.reason));

  await safeAudit(store, {
    action: "create_topic",
    entityType: "topics",
    entityId: result.id,
    metadata: { name: row.name, subject_id: row.subject_id, is_active: row.is_active },
  });

  return { ok: true, notice: "topicCreated", id: result.id, subjectId: row.subject_id };
}

export async function updateTopicFlow(store: ManageStore, formData: FormData): Promise<FlowResult> {
  const values = readManageForm(formData, TOPIC_FIELDS);
  const parsed = topicUpdateSchema.safeParse(values);
  if (!parsed.success) {
    const fieldErrors = manageFieldErrors(parsed.error);
    return failed(values, fieldErrors.id ? "notFound" : "invalid", fieldErrors);
  }

  let current: TopicRef | null;
  let siblings: TopicRef[];
  try {
    current = await store.topicRef(parsed.data.id);
    if (!current) return failed(values, "notFound");
    siblings = await store.topicRefs(current.subjectId);
  } catch {
    return failed(values, "saveFailed");
  }

  const topic = current;
  if (siblings.some((item) => item.id !== topic.id && sameName(item.name, parsed.data.name))) {
    return failed(values, "invalid", { name: "nameTaken" });
  }

  const row = topicUpdateRow(parsed.data, topic.displayOrder);
  const result = await store.updateTopic(topic.id, row);
  if (!result.ok) return failed(values, writeError(result.reason));

  await safeAudit(store, {
    action: "update_topic",
    entityType: "topics",
    entityId: topic.id,
    metadata: {
      name: row.name,
      subject_id: topic.subjectId,
      is_active: row.is_active,
      changed: changedFields({ name: topic.name, display_order: topic.displayOrder }, { name: row.name, display_order: row.display_order }),
    },
  });

  return { ok: true, notice: "topicUpdated", id: topic.id, subjectId: topic.subjectId };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readStatusForm(formData: FormData) {
  const id = formData.get("id");
  const active = formData.get("active");
  if (typeof id !== "string" || !UUID.test(id) || (active !== "true" && active !== "false")) return null;
  return { id, active: active === "true" };
}

export async function setSubjectStatusFlow(store: ManageStore, formData: FormData): Promise<StatusResult> {
  const input = readStatusForm(formData);
  if (!input) return { ok: false, error: "statusFailed" };

  const result = await store.setSubjectActive(input.id, input.active);
  if (!result.ok) return { ok: false, error: result.reason === "permission" ? "permission" : "statusFailed" };

  await safeAudit(store, {
    action: input.active ? "activate_subject" : "deactivate_subject",
    entityType: "subjects",
    entityId: input.id,
    metadata: { is_active: input.active },
  });
  return { ok: true };
}

export async function setTopicStatusFlow(store: ManageStore, formData: FormData): Promise<StatusResult> {
  const input = readStatusForm(formData);
  if (!input) return { ok: false, error: "statusFailed" };

  const result = await store.setTopicActive(input.id, input.active);
  if (!result.ok) return { ok: false, error: result.reason === "permission" ? "permission" : "statusFailed" };

  await safeAudit(store, {
    action: input.active ? "activate_topic" : "deactivate_topic",
    entityType: "topics",
    entityId: input.id,
    metadata: { is_active: input.active },
  });
  return { ok: true };
}
