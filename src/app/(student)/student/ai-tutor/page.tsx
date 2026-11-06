import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentTutorScreen, type StudentTutorSubject } from "@/components/student/tutor/student-tutor";
import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { filterTutorRoutableSubjects } from "@/lib/tutor/answer/subject-route";
import { decideStudentTutorAccess } from "@/lib/tutor/student/access";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("student.nav");
  return { title: t("aiSupport") };
}

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function StudentAiTutorPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string; q?: string }>;
}) {
  const { profile } = await requireStudent();
  const params = await searchParams;
  const client = await createSupabaseServerClient();
  const entitlement = await client.rpc("student_has_active_entitlement");
  const access = decideStudentTutorAccess({
    env: process.env,
    studentId: profile.id,
    isActive: profile.isActive,
    entitled: entitlement.error == null && entitlement.data === true,
    countryCode: profile.countryCode,
  });

  let subjects: StudentTutorSubject[] = [];
  if (access.ok) {
    const listed = await client.from("subjects").select("id, name, slug").eq("is_active", true).order("display_order");
    if (!listed.error && Array.isArray(listed.data)) {
      const rows = listed.data.flatMap((row) => {
        const item = row as { id?: unknown; name?: unknown; slug?: unknown };
        return typeof item.id === "string" && typeof item.name === "string" && typeof item.slug === "string"
          ? [{ id: item.id, name: item.name, slug: item.slug }]
          : [];
      });
      subjects = filterTutorRoutableSubjects(rows);
    }
  }

  const conversationId =
    typeof params.c === "string" && CONVERSATION_ID.test(params.c.trim()) ? params.c.trim() : null;
  // Legacy ?q= prefills only; floating Ask never puts question text in the URL.
  const initialQuestion = !conversationId && typeof params.q === "string" ? params.q.slice(0, 500) : "";

  return (
    <StudentTutorScreen
      access={access.ok ? { ok: true, scope: access.scope } : { ok: false, reason: access.reason }}
      subjects={subjects}
      initialQuestion={initialQuestion}
      initialConversationId={conversationId}
    />
  );
}
