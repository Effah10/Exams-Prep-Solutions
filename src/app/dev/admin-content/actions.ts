"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { adminFixtureAccess, allowDevFixtures, parseAdminFixturePersona } from "@/app/dev/_fixtures/admin";
import { fixtureContent } from "@/app/dev/_fixtures/content";
import { hasAdminPermission } from "@/lib/admin/permissions";
import {
  createSubjectFlow,
  createTopicFlow,
  setSubjectStatusFlow,
  setTopicStatusFlow,
  updateSubjectFlow,
  updateTopicFlow,
  type FlowResult,
  type ManageStore,
  type StatusResult,
} from "@/lib/content/manage-flows";
import { memoryManageStore } from "@/lib/content/manage-memory-store";
import type { ManageFormState, ManageStatusState } from "@/lib/content/manage-rules";
import { questionStatusFlow, saveQuestionDraftFlow, saveQuestionFlow } from "@/lib/content/question-flows";
import { memoryQuestionStore } from "@/lib/content/question-memory-store";
import {
  draftToFormData,
  questionPath,
  readQuestionForm,
  sanitizeReturnQuery,
  type QuestionEntryResult,
  type QuestionFormState,
  type QuestionStatusState,
} from "@/lib/content/question-rules";

const BASE = "/dev/admin-content";

/** Development fixture only: same flows as the admin actions, backed by process memory. */
function fixtureStore(persona: string): { store: ManageStore; canEdit: boolean } {
  if (!allowDevFixtures()) notFound();
  const canEdit = hasAdminPermission(adminFixtureAccess(parseAdminFixturePersona(persona)), "content.edit");
  return { store: memoryManageStore(fixtureContent(), { canWrite: canEdit }), canEdit };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 700));

async function runForm(
  persona: string,
  previous: ManageFormState,
  formData: FormData,
  flow: (store: ManageStore, formData: FormData) => Promise<FlowResult>,
  destination: (r: Extract<FlowResult, { ok: true }>) => string,
): Promise<ManageFormState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const { store, canEdit } = fixtureStore(persona);
  await pause();
  if (!canEdit) return { error: "permission", attempt };
  const result = await flow(store, formData);
  if (!result.ok) return { ...result.state, attempt };
  redirect(destination(result));
}

async function runStatus(
  persona: string,
  previous: ManageStatusState,
  formData: FormData,
  flow: (store: ManageStore, formData: FormData) => Promise<StatusResult>,
): Promise<ManageStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const { store, canEdit } = fixtureStore(persona);
  await pause();
  if (!canEdit) return { error: "permission", attempt };
  const result = await flow(store, formData);
  if (!result.ok) return { error: result.error, attempt };
  revalidatePath(BASE, "layout");
  return { attempt };
}

export async function fixtureCreateSubject(persona: string, previous: ManageFormState, formData: FormData) {
  return runForm(persona, previous, formData, createSubjectFlow, (r) => `${BASE}/subjects/${r.id}?as=${persona}&notice=${r.notice}`);
}

export async function fixtureUpdateSubject(persona: string, previous: ManageFormState, formData: FormData) {
  return runForm(persona, previous, formData, updateSubjectFlow, (r) => `${BASE}/subjects/${r.id}?as=${persona}&notice=${r.notice}`);
}

export async function fixtureCreateTopic(persona: string, previous: ManageFormState, formData: FormData) {
  return runForm(
    persona,
    previous,
    formData,
    createTopicFlow,
    (r) => `${BASE}/topics?as=${persona}&subject=${r.subjectId}&notice=${r.notice}&topic=${r.id}`,
  );
}

export async function fixtureUpdateTopic(persona: string, previous: ManageFormState, formData: FormData) {
  return runForm(persona, previous, formData, updateTopicFlow, (r) => `${BASE}/topics/${r.id}?as=${persona}&notice=${r.notice}`);
}

export async function fixtureSubjectStatus(persona: string, previous: ManageStatusState, formData: FormData) {
  return runStatus(persona, previous, formData, setSubjectStatusFlow);
}

export async function fixtureTopicStatus(persona: string, previous: ManageStatusState, formData: FormData) {
  return runStatus(persona, previous, formData, setTopicStatusFlow);
}

function fixtureQuestionSession(persona: string) {
  if (!allowDevFixtures()) notFound();
  const access = adminFixtureAccess(parseAdminFixturePersona(persona));
  const permissions = { edit: hasAdminPermission(access, "content.edit"), publish: hasAdminPermission(access, "content.publish") };
  return { store: memoryQuestionStore(fixtureContent(), { permissions }), permissions };
}

function questionDestination(persona: string, id: string, notice: string, formData: FormData) {
  return questionPath(`${BASE}/questions`, id, {
    notice,
    from: sanitizeReturnQuery(String(formData.get("from") ?? "")),
    extra: { as: parseAdminFixturePersona(persona) },
  });
}

export async function fixtureSaveQuestion(persona: string, previous: QuestionFormState, formData: FormData): Promise<QuestionFormState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const { store, permissions } = fixtureQuestionSession(persona);
  await pause();
  if (!permissions.edit) return { error: "permission", attempt };
  const result = await saveQuestionFlow(store, formData, permissions);
  if (!result.ok) return { ...result.state, attempt };
  revalidatePath(BASE, "layout");
  redirect(questionDestination(persona, result.id, result.notice, formData));
}

/** Question text containing "[lose-response]" is written, then reported as failed once, like a lost response. */
const lostResponses = new Set<string>();

export async function fixtureSaveQuestionEntry(persona: string, input: { draft: unknown; intent: unknown }): Promise<QuestionEntryResult> {
  const { store, permissions } = fixtureQuestionSession(persona);
  await pause();
  if (!permissions.edit) return { status: "error", error: "permission" };
  const { draft, intent } = readQuestionForm(draftToFormData(input?.draft, input?.intent));
  const result = await saveQuestionDraftFlow(store, draft, intent, permissions, { retrySafe: true });
  if (!result.ok) return { status: "error", error: result.state.error ?? "saveFailed", fieldErrors: result.state.fieldErrors };
  revalidatePath(BASE, "layout");
  if (draft.questionText.includes("[lose-response]") && !lostResponses.has(draft.questionText)) {
    lostResponses.add(draft.questionText);
    return { status: "error", error: "saveFailed" };
  }
  return { status: "ok", id: result.id, saved: result.status, alreadySaved: Boolean(result.alreadySaved) };
}

export async function fixtureQuestionStatus(persona: string, previous: QuestionStatusState, formData: FormData): Promise<QuestionStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const { store, permissions } = fixtureQuestionSession(persona);
  await pause();
  if (!permissions.edit) return { error: "permission", attempt };
  const result = await questionStatusFlow(store, formData, permissions);
  if (!result.ok) return { error: result.error, attempt };
  revalidatePath(BASE, "layout");
  redirect(questionDestination(persona, result.id, result.notice, formData));
}
