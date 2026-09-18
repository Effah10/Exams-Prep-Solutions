import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { SubjectsView } from "@/components/public/subjects-page";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { listPublicSubjects } from "@/lib/content/queries";
import { buildPublicCatalogue, parseSubjectGroup } from "@/lib/content/public-subject-display";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  const tPage = await getTranslations("public.subjects");
  return { title: t("subjects"), description: tPage("metaDescription") };
}

export default async function SubjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; group?: string }>;
}) {
  const params = await searchParams;
  const initialQuery = params.q ?? "";
  const initialGroup = parseSubjectGroup(params.group);
  const catalogue = buildPublicCatalogue([]);

  return (
    <Suspense
      fallback={
        <SubjectsView subjects={catalogue} initialQuery={initialQuery} initialGroup={initialGroup} />
      }
    >
      <SubjectsPageWithSession initialQuery={initialQuery} initialGroup={initialGroup} />
    </Suspense>
  );
}

async function SubjectsPageWithSession({
  initialQuery,
  initialGroup,
}: {
  initialQuery: string;
  initialGroup: ReturnType<typeof parseSubjectGroup>;
}) {
  const [auth, published] = await Promise.all([getOptionalAuth(), loadPublishedLearningSubjects()]);
  const signedInHref = auth?.profile.isActive ? getPostAuthPath(auth.profile.role) : undefined;

  return (
    <SubjectsView
      subjects={buildPublicCatalogue(published)}
      signedInHref={signedInHref}
      initialQuery={initialQuery}
      initialGroup={initialGroup}
    />
  );
}

async function loadPublishedLearningSubjects() {
  try {
    const rows = await listPublicSubjects();
    return rows.map((row) => ({ id: row.id, slug: row.slug }));
  } catch {
    return [];
  }
}
