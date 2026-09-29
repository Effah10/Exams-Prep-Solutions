import { z } from "zod";

import { GHANA_WASSCE_CATALOGUE } from "./ghana-wassce-catalogue.ts";
import { toSlug } from "./slug.ts";

export const MANAGE_FIELD_ERRORS = [
  "nameRequired",
  "nameTooLong",
  "nameTaken",
  "descriptionTooLong",
  "orderInvalid",
  "catalogueRequired",
  "catalogueTaken",
  "subjectRequired",
  "referenceTooLong",
] as const;

export type ManageFieldError = (typeof MANAGE_FIELD_ERRORS)[number];

export const MANAGE_ERRORS = ["invalid", "permission", "notFound", "duplicate", "saveFailed", "statusFailed"] as const;

export type ManageError = (typeof MANAGE_ERRORS)[number];

export type ManageFormValues = Record<string, string>;

export type ManageFormState = {
  error?: ManageError;
  fieldErrors?: Partial<Record<string, ManageFieldError>>;
  values?: ManageFormValues;
  attempt?: number;
};

export type ManageStatusState = { error?: ManageError; attempt?: number };

export const MANAGE_NOTICES = ["subjectCreated", "subjectUpdated", "topicCreated", "topicUpdated"] as const;

export type ManageNotice = (typeof MANAGE_NOTICES)[number];

export function parseManageNotice(value: string | undefined): ManageNotice | null {
  return (MANAGE_NOTICES as readonly string[]).includes(value ?? "") ? (value as ManageNotice) : null;
}

export const SUBJECT_FIELDS = ["id", "catalogueSlug", "name", "description", "displayOrder", "isActive"] as const;
export const TOPIC_FIELDS = ["id", "subjectId", "name", "syllabusReference", "description", "displayOrder", "isActive"] as const;

const MAX_ORDER = 1000;

const description = z.string().trim().max(400, "descriptionTooLong");

/** Blank keeps the current position (edit) or appends to the end (create). */
const displayOrder = z
  .string()
  .trim()
  .refine((value) => value === "" || (/^\d+$/.test(value) && Number(value) <= MAX_ORDER), "orderInvalid")
  .transform((value) => (value === "" ? null : Number(value)));

const requiredName = (max: number) => z.string().trim().min(2, "nameRequired").max(max, "nameTooLong");

const isActive = z.string().transform((value) => value === "on" || value === "true");

export const subjectCreateSchema = z.object({
  catalogueSlug: z.string().trim().min(1, "catalogueRequired"),
  name: z
    .string()
    .trim()
    .max(80, "nameTooLong")
    .refine((value) => value === "" || value.length >= 2, "nameRequired"),
  description,
  displayOrder,
  isActive,
});

export const subjectUpdateSchema = z.object({
  id: z.string().uuid("notFound"),
  name: requiredName(80),
  description,
  displayOrder,
  isActive,
});

export const topicCreateSchema = z.object({
  subjectId: z.string().uuid("subjectRequired"),
  name: requiredName(120),
  syllabusReference: z.string().trim().max(80, "referenceTooLong"),
  description,
  displayOrder,
  isActive,
});

export const topicUpdateSchema = topicCreateSchema.omit({ subjectId: true }).extend({ id: z.string().uuid("notFound") });

export type SubjectCreateInput = z.infer<typeof subjectCreateSchema>;
export type SubjectUpdateInput = z.infer<typeof subjectUpdateSchema>;
export type TopicCreateInput = z.infer<typeof topicCreateSchema>;
export type TopicUpdateInput = z.infer<typeof topicUpdateSchema>;

export function readManageForm(formData: FormData, keys: readonly string[]): ManageFormValues {
  const values: ManageFormValues = {};
  for (const key of keys) {
    const value = formData.get(key);
    values[key] = typeof value === "string" ? value : "";
  }
  return values;
}

export function manageFieldErrors(error: z.ZodError): Partial<Record<string, ManageFieldError>> {
  const out: Partial<Record<string, ManageFieldError>> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    const code = (MANAGE_FIELD_ERRORS as readonly string[]).includes(issue.message) ? (issue.message as ManageFieldError) : null;
    if (key && code && !out[key]) out[key] = code;
  }
  return out;
}

export type CatalogueOption = { slug: string; name: string; isCore: boolean };

export function catalogueEntry(slug: string): CatalogueOption | null {
  const entry = GHANA_WASSCE_CATALOGUE.find((item) => item.slug === slug);
  return entry ? { slug: entry.slug, name: entry.canonicalName, isCore: entry.isCore } : null;
}

/** Approved catalogue subjects that do not have a question-bank subject yet, in catalogue order. */
export function availableCatalogueEntries(existingSlugs: Iterable<string>): CatalogueOption[] {
  const taken = new Set(existingSlugs);
  return GHANA_WASSCE_CATALOGUE.filter((entry) => !taken.has(entry.slug)).map((entry) => ({
    slug: entry.slug,
    name: entry.canonicalName,
    isCore: entry.isCore,
  }));
}

export function nextDisplayOrder(orders: number[]) {
  return Math.min(MAX_ORDER, orders.length === 0 ? 1 : Math.max(...orders) + 1);
}

function normaliseName(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
}

export function sameName(left: string, right: string) {
  return normaliseName(left) === normaliseName(right);
}

export function uniqueSlug(name: string, taken: Iterable<string>) {
  const used = new Set(taken);
  const base = toSlug(name);
  if (!used.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base.slice(0, 80 - String(suffix).length - 1)}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

export type SubjectInsertRow = {
  name: string;
  slug: string;
  description: string | null;
  display_order: number;
  is_core: boolean;
  is_active: boolean;
};

/** Slug and core flag come from the approved catalogue so student pages and pins resolve. */
export function subjectInsertRow(input: SubjectCreateInput, entry: CatalogueOption, fallbackOrder: number): SubjectInsertRow {
  return {
    name: input.name || entry.name,
    slug: entry.slug,
    description: input.description || null,
    display_order: input.displayOrder ?? fallbackOrder,
    is_core: entry.isCore,
    is_active: input.isActive,
  };
}

/** Never includes slug or is_core: both are fixed once a subject exists. */
export type SubjectUpdateRow = Pick<SubjectInsertRow, "name" | "description" | "display_order" | "is_active">;

export function subjectUpdateRow(input: SubjectUpdateInput, currentOrder: number): SubjectUpdateRow {
  return {
    name: input.name,
    description: input.description || null,
    display_order: input.displayOrder ?? currentOrder,
    is_active: input.isActive,
  };
}

export type TopicInsertRow = {
  subject_id: string;
  name: string;
  slug: string;
  description: string | null;
  syllabus_reference: string | null;
  display_order: number;
  is_active: boolean;
};

export function topicInsertRow(input: TopicCreateInput, takenSlugs: Iterable<string>, fallbackOrder: number): TopicInsertRow {
  return {
    subject_id: input.subjectId,
    name: input.name,
    slug: uniqueSlug(input.name, takenSlugs),
    description: input.description || null,
    syllabus_reference: input.syllabusReference || null,
    display_order: input.displayOrder ?? fallbackOrder,
    is_active: input.isActive,
  };
}

/** Never includes subject_id or slug: questions store both subject and topic, so a topic cannot move. */
export type TopicUpdateRow = Pick<TopicInsertRow, "name" | "description" | "syllabus_reference" | "display_order" | "is_active">;

export function topicUpdateRow(input: TopicUpdateInput, currentOrder: number): TopicUpdateRow {
  return {
    name: input.name,
    description: input.description || null,
    syllabus_reference: input.syllabusReference || null,
    display_order: input.displayOrder ?? currentOrder,
    is_active: input.isActive,
  };
}

export type AdminSubjectRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isCore: boolean;
  isActive: boolean;
  displayOrder: number;
  updatedAt: string | null;
  topicCount: number;
  activeTopicCount: number;
  questionCount: number;
  publishedCount: number;
  draftCount: number;
};

export type AdminTopicRow = {
  id: string;
  subjectId: string;
  subjectName: string;
  subjectActive: boolean;
  name: string;
  slug: string;
  description: string | null;
  syllabusReference: string | null;
  isActive: boolean;
  displayOrder: number;
  updatedAt: string | null;
  questionCount: number;
  publishedCount: number;
  draftCount: number;
};

export type SubjectStatusFilter = "all" | "active" | "inactive";

export type SubjectFilters = { q: string; status: SubjectStatusFilter };

export function parseSubjectFilters(params: { q?: string; status?: string }): SubjectFilters {
  const status = params.status === "active" || params.status === "inactive" ? params.status : "all";
  return { q: (params.q ?? "").trim().slice(0, 80), status };
}

export function filterSubjects<T extends Pick<AdminSubjectRow, "name" | "slug" | "description" | "isActive">>(
  rows: T[],
  filters: SubjectFilters,
): T[] {
  const needle = normaliseName(filters.q);
  return rows.filter((row) => {
    if (filters.status === "active" && !row.isActive) return false;
    if (filters.status === "inactive" && row.isActive) return false;
    if (!needle) return true;
    return [row.name, row.slug, row.description ?? ""].some((field) => normaliseName(field).includes(needle));
  });
}
