"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes, publicRoutes } from "@/lib/constants/routes";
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
import type { ManageFormState, ManageStatusState } from "@/lib/content/manage-rules";
import { supabaseManageStore } from "@/lib/content/manage-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Friendly early check; row-level security on subjects and topics enforces content.edit again. */
async function editorStore(): Promise<ManageStore | null> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return null;
  return supabaseManageStore(await createSupabaseServerClient(), gate.auth.profile.id);
}

function revalidateContent() {
  revalidatePath(adminRoutes.subjects, "layout");
  revalidatePath(adminRoutes.topics, "layout");
  revalidatePath(adminRoutes.questions, "layout");
  revalidatePath(adminRoutes.dashboard);
  revalidatePath(publicRoutes.subjects);
}

async function runForm(
  previous: ManageFormState,
  formData: FormData,
  flow: (store: ManageStore, formData: FormData) => Promise<FlowResult>,
  destination: (result: Extract<FlowResult, { ok: true }>) => string,
): Promise<ManageFormState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const store = await editorStore();
  if (!store) return { error: "permission", attempt };

  const result = await flow(store, formData);
  if (!result.ok) return { ...result.state, attempt };

  revalidateContent();
  redirect(destination(result));
}

async function runStatus(
  previous: ManageStatusState,
  formData: FormData,
  flow: (store: ManageStore, formData: FormData) => Promise<StatusResult>,
): Promise<ManageStatusState> {
  const attempt = (previous.attempt ?? 0) + 1;
  const store = await editorStore();
  if (!store) return { error: "permission", attempt };

  const result = await flow(store, formData);
  if (!result.ok) return { error: result.error, attempt };

  revalidateContent();
  return { attempt };
}

export async function createSubjectAction(previous: ManageFormState, formData: FormData) {
  return runForm(previous, formData, createSubjectFlow, (r) => `${adminRoutes.subjects}/${r.id}?notice=${r.notice}`);
}

export async function updateSubjectAction(previous: ManageFormState, formData: FormData) {
  return runForm(previous, formData, updateSubjectFlow, (r) => `${adminRoutes.subjects}/${r.id}?notice=${r.notice}`);
}

export async function createTopicAction(previous: ManageFormState, formData: FormData) {
  return runForm(
    previous,
    formData,
    createTopicFlow,
    (r) => `${adminRoutes.topics}?subject=${r.subjectId}&notice=${r.notice}&topic=${r.id}`,
  );
}

export async function updateTopicAction(previous: ManageFormState, formData: FormData) {
  return runForm(previous, formData, updateTopicFlow, (r) => `${adminRoutes.topics}/${r.id}?notice=${r.notice}`);
}

export async function setSubjectStatusAction(previous: ManageStatusState, formData: FormData) {
  return runStatus(previous, formData, setSubjectStatusFlow);
}

export async function setTopicStatusAction(previous: ManageStatusState, formData: FormData) {
  return runStatus(previous, formData, setTopicStatusFlow);
}
