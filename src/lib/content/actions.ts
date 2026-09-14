"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import { toSlug } from "@/lib/content/slug";
import { writeAuditLog } from "@/lib/security/audit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  questionSchema,
  questionStatusSchema,
  subjectSchema,
  topicSchema,
  type ContentFormState,
} from "@/lib/validators/content";
import { formFieldErrors } from "@/lib/validators/auth";

async function adminActor() {
  const auth = await requireAdmin();
  if (!isAdminAuth(auth)) {
    return null;
  }
  return auth;
}

function readString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

function readCheckbox(formData: FormData, key: string) {
  return formData.get(key) === "on" || formData.get(key) === "true";
}

export async function saveSubjectAction(
  _previous: ContentFormState,
  formData: FormData,
): Promise<ContentFormState> {
  const auth = await adminActor();
  if (!auth) {
    return { error: "You do not have permission to do that." };
  }

  const parsed = subjectSchema.safeParse({
    id: readString(formData, "id") || undefined,
    name: readString(formData, "name"),
    description: readString(formData, "description") || undefined,
    displayOrder: readString(formData, "displayOrder") || "0",
    isCore: readCheckbox(formData, "isCore"),
    isActive: readCheckbox(formData, "isActive"),
  });

  if (!parsed.success) {
    return { error: "Please correct the highlighted fields.", fieldErrors: formFieldErrors(parsed.error) };
  }

  const supabase = await createSupabaseServerClient();
  const slug = toSlug(parsed.data.name);
  const values = {
    name: parsed.data.name,
    slug,
    description: parsed.data.description || null,
    display_order: parsed.data.displayOrder,
    is_core: parsed.data.isCore,
    is_active: parsed.data.isActive,
  };

  const result = parsed.data.id
    ? await supabase.from("subjects").update(values).eq("id", parsed.data.id).select("id").maybeSingle()
    : await supabase.from("subjects").insert(values).select("id").maybeSingle();

  if (result.error || !result.data) {
    return { error: result.error?.message.includes("duplicate") ? "A subject with this name already exists." : "The subject could not be saved." };
  }

  await writeAuditLog({
    adminId: auth.profile.id,
    action: parsed.data.id ? "update_subject" : "create_subject",
    entityType: "subjects",
    entityId: result.data.id,
    metadata: { name: parsed.data.name, is_active: parsed.data.isActive },
  });

  revalidatePath("/admin/subjects");
  revalidatePath("/admin/topics");
  redirect("/admin/subjects");
}

export async function setSubjectActiveAction(formData: FormData) {
  const auth = await adminActor();
  if (!auth) {
    return;
  }

  const id = readString(formData, "id");
  const isActive = readString(formData, "isActive") === "true";
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("subjects").update({ is_active: isActive }).eq("id", id);

  if (!error) {
    await writeAuditLog({
      adminId: auth.profile.id,
      action: isActive ? "activate_subject" : "deactivate_subject",
      entityType: "subjects",
      entityId: id,
    });
  }

  revalidatePath("/admin/subjects");
}

export async function saveTopicAction(
  _previous: ContentFormState,
  formData: FormData,
): Promise<ContentFormState> {
  const auth = await adminActor();
  if (!auth) {
    return { error: "You do not have permission to do that." };
  }

  const parsed = topicSchema.safeParse({
    id: readString(formData, "id") || undefined,
    subjectId: readString(formData, "subjectId"),
    name: readString(formData, "name"),
    description: readString(formData, "description") || undefined,
    syllabusReference: readString(formData, "syllabusReference") || undefined,
    displayOrder: readString(formData, "displayOrder") || "0",
    isActive: readCheckbox(formData, "isActive"),
  });

  if (!parsed.success) {
    return { error: "Please correct the highlighted fields.", fieldErrors: formFieldErrors(parsed.error) };
  }

  const supabase = await createSupabaseServerClient();
  const slug = toSlug(parsed.data.name);
  const values = {
    subject_id: parsed.data.subjectId,
    name: parsed.data.name,
    slug,
    description: parsed.data.description || null,
    syllabus_reference: parsed.data.syllabusReference || null,
    display_order: parsed.data.displayOrder,
    is_active: parsed.data.isActive,
  };

  const result = parsed.data.id
    ? await supabase.from("topics").update(values).eq("id", parsed.data.id).select("id").maybeSingle()
    : await supabase.from("topics").insert(values).select("id").maybeSingle();

  if (result.error || !result.data) {
    return { error: result.error?.message.includes("duplicate") ? "This topic already exists for the subject." : "The topic could not be saved." };
  }

  await writeAuditLog({
    adminId: auth.profile.id,
    action: parsed.data.id ? "update_topic" : "create_topic",
    entityType: "topics",
    entityId: result.data.id,
    metadata: { name: parsed.data.name, subject_id: parsed.data.subjectId },
  });

  revalidatePath("/admin/topics");
  revalidatePath("/admin/questions");
  redirect("/admin/topics");
}

export async function setTopicActiveAction(formData: FormData) {
  const auth = await adminActor();
  if (!auth) {
    return;
  }

  const id = readString(formData, "id");
  const isActive = readString(formData, "isActive") === "true";
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("topics").update({ is_active: isActive }).eq("id", id);

  if (!error) {
    await writeAuditLog({
      adminId: auth.profile.id,
      action: isActive ? "activate_topic" : "deactivate_topic",
      entityType: "topics",
      entityId: id,
    });
  }

  revalidatePath("/admin/topics");
}

function parseQuestionForm(formData: FormData) {
  const questionType = readString(formData, "questionType") === "theory" ? "theory" : "objective";
  const optionCount = Number(readString(formData, "optionCount") || "0");
  const pointCount = Number(readString(formData, "pointCount") || "0");
  const correctIndex = Number(readString(formData, "correctIndex") || "-1");

  const options =
    questionType === "objective"
      ? Array.from({ length: Math.max(0, optionCount) }, (_, index) => ({
          optionText: readString(formData, `optionText-${index}`),
          isCorrect: index === correctIndex,
          displayOrder: index + 1,
        }))
      : undefined;

  const markingPoints =
    questionType === "theory"
      ? Array.from({ length: Math.max(0, pointCount) }, (_, index) => ({
          pointText: readString(formData, `pointText-${index}`),
          marks: readString(formData, `marks-${index}`),
          displayOrder: index + 1,
        }))
      : undefined;

  return questionSchema.safeParse({
    id: readString(formData, "id") || undefined,
    subjectId: readString(formData, "subjectId"),
    topicId: readString(formData, "topicId"),
    questionType,
    questionText: readString(formData, "questionText"),
    year: readString(formData, "year") ? Number(readString(formData, "year")) : undefined,
    source: readString(formData, "source") || undefined,
    difficulty: readString(formData, "difficulty") || "medium",
    explanation: readString(formData, "explanation") || undefined,
    modelAnswer: readString(formData, "modelAnswer") || undefined,
    status: readString(formData, "status") || "draft",
    options,
    markingPoints,
  });
}

export async function saveQuestionAction(
  _previous: ContentFormState,
  formData: FormData,
): Promise<ContentFormState> {
  const auth = await adminActor();
  if (!auth) {
    return { error: "You do not have permission to do that." };
  }

  const parsed = parseQuestionForm(formData);
  if (!parsed.success) {
    return { error: "Please correct the highlighted fields.", fieldErrors: formFieldErrors(parsed.error) };
  }

  const supabase = await createSupabaseServerClient();
  const payload = {
    id: parsed.data.id ?? null,
    subject_id: parsed.data.subjectId,
    topic_id: parsed.data.topicId,
    question_type: parsed.data.questionType,
    question_text: parsed.data.questionText,
    year: typeof parsed.data.year === "number" ? parsed.data.year : null,
    source: parsed.data.source || null,
    difficulty: parsed.data.difficulty,
    explanation: parsed.data.explanation || null,
    model_answer: parsed.data.modelAnswer || null,
    status: parsed.data.status,
    options: parsed.data.options?.map((option) => ({
      option_text: option.optionText,
      is_correct: option.isCorrect,
      display_order: option.displayOrder,
    })),
    marking_points: parsed.data.markingPoints?.map((point) => ({
      point_text: point.pointText,
      marks: point.marks,
      display_order: point.displayOrder,
    })),
  };

  const { data, error } = await supabase.rpc("admin_save_question", { payload });

  if (error || !data) {
    return {
      error: error?.message?.includes("not authorized")
        ? "You do not have permission to do that."
        : error?.message || "The question could not be saved.",
    };
  }

  await writeAuditLog({
    adminId: auth.profile.id,
    action: parsed.data.id ? "update_question" : "create_question",
    entityType: "questions",
    entityId: String(data),
    metadata: {
      status: parsed.data.status,
      question_type: parsed.data.questionType,
    },
  });

  revalidatePath("/admin/questions");
  redirect(`/admin/questions/${data}`);
}

export async function setQuestionStatusAction(formData: FormData) {
  const auth = await adminActor();
  if (!auth) {
    return;
  }

  const parsed = questionStatusSchema.safeParse({
    id: readString(formData, "id"),
    status: readString(formData, "status"),
  });

  if (!parsed.success) {
    return;
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("questions")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.id);

  if (!error) {
    await writeAuditLog({
      adminId: auth.profile.id,
      action:
        parsed.data.status === "published"
          ? "publish_question"
          : parsed.data.status === "archived"
            ? "archive_question"
            : "draft_question",
      entityType: "questions",
      entityId: parsed.data.id,
      metadata: { status: parsed.data.status },
    });
  }

  revalidatePath("/admin/questions");
  revalidatePath(`/admin/questions/${parsed.data.id}`);
}
