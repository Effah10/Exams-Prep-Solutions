import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentPlanReviewView } from "@/components/student/student-plan-review-view";
import { requireStudent } from "@/lib/auth/require-student";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentPlanReview") };
}

export default async function StudentPlanReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string | string[]; campaign?: string | string[] }>;
}) {
  const { user, profile } = await requireStudent();
  const params = await searchParams;
  const planSlug = typeof params.plan === "string" ? params.plan : null;
  const campaign = typeof params.campaign === "string" ? params.campaign : undefined;

  return (
    <StudentPlanReviewView
      planSlug={planSlug}
      studentId={profile.id}
      campaign={campaign}
      account={{ name: profile.fullName, email: user.email ?? null }}
    />
  );
}
