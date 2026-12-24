import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import {
  EnglishExamIdentityForm,
  EnglishExamWorkspace,
  type EnglishBuilderPaper,
} from "@/components/admin/import/english-exam-builder";
import styles from "@/components/admin/import/english-exam-builder.module.css";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { componentChecklistAction } from "@/lib/content/exam-structure-actions";
import { parseExamStructure } from "@/lib/content/exam-structure";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const ENGLISH_PROFILES = new Set(["english_language_paper1", "english_language_paper2"]);

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.englishBuilder");
  return { title: t("title") };
}

type PaperRow = {
  id: string;
  subject_id: string;
  year: number | null;
  session: string;
  paper_number: string | null;
  status: string;
  source_classification: string | null;
  candidate_category: string | null;
  exam_version: string | null;
  structure: unknown;
  question_selection_rule: string | null;
  subjects: { name?: string } | null;
};

export default async function EnglishExamBuilderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const t = await getTranslations("admin.englishBuilder");
  const canPublish = hasAdminPermission(context.access, "content.publish");
  const query = await searchParams;
  const uuid = (key: string) => (typeof query[key] === "string" && UUID.test(query[key] as string) ? (query[key] as string) : null);
  const ids = [uuid("p1"), uuid("p2")].filter((id): id is string => id !== null);

  const supabase = await createSupabaseServerClient();
  const { data: subject } = await supabase.from("subjects").select("id").eq("slug", "english-language").maybeSingle();

  let papers: EnglishBuilderPaper[] = [];
  let invalid = false;
  if (ids.length) {
    const { data } = await supabase
      .from("exam_papers")
      .select("id, subject_id, year, session, paper_number, status, source_classification, candidate_category, exam_version, structure, question_selection_rule, subjects(name)")
      .in("id", ids);
    const rows = ((data ?? []) as unknown as PaperRow[]).filter((row) => {
      const structure = parseExamStructure(row.structure);
      return structure && ENGLISH_PROFILES.has(structure.profile) && (row.paper_number === "1" || row.paper_number === "2");
    });
    invalid = rows.length !== ids.length;
    papers = await Promise.all(
      rows
        .sort((a, b) => Number(a.paper_number) - Number(b.paper_number))
        .map(async (row) => {
          const structure = parseExamStructure(row.structure);
          const [checklist, passages, members] = await Promise.all([
            componentChecklistAction(row.id),
            supabase.from("exam_paper_passages").select("id", { count: "exact", head: true }).eq("paper_id", row.id),
            supabase.from("exam_paper_questions").select("question_id", { count: "exact", head: true }).eq("paper_id", row.id),
          ]);
          const publication = structure?.publication;
          return {
            id: row.id,
            paperNumber: row.paper_number === "1" ? 1 : 2,
            title: [row.subjects?.name, row.year, t(`sessions.${row.session}` as "sessions.may_june"), t(row.paper_number === "1" ? "paper1" : "paper2")]
              .filter(Boolean)
              .join(" · "),
            status: row.status,
            session: row.session,
            source: row.source_classification,
            candidateCategory: row.candidate_category,
            examVersion: row.exam_version,
            publicationScope: publication?.scope === "component" ? "component" : "complete",
            publishedComponents: publication?.scope === "component" ? publication.components : [],
            selectionRule: row.question_selection_rule,
            components: checklist.ok ? checklist.components : [],
            passageCount: passages.count ?? 0,
            memberCount: members.count ?? 0,
          } satisfies EnglishBuilderPaper;
        }),
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.pageHead}>
        <Link className={styles.link} href={adminRoutes.questionImport}>{t("back")}</Link>
        <h1>{t("title")}</h1>
        <p className={styles.hint}>{t("lead")}</p>
      </header>
      {invalid ? <p className={styles.error} role="alert">{t("errors.notFound")}</p> : null}
      {papers.length ? (
        <EnglishExamWorkspace papers={papers} />
      ) : !canPublish ? (
        <p className={styles.error} role="alert">{t("errors.permission")}</p>
      ) : subject?.id ? (
        <EnglishExamIdentityForm subjectId={subject.id} defaultYear={new Date().getUTCFullYear()} />
      ) : (
        <p className={styles.error} role="alert">{t("errors.subjectMissing")}</p>
      )}
    </div>
  );
}
