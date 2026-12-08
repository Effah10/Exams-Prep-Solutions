import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { RichContent, RichInline } from "@/components/content/rich-content";
import { Banner, PageHead } from "@/components/admin/content/content-parts";
import { adminRoutes } from "@/lib/constants/routes";
import type { ExamPaperRecord } from "@/lib/content/exam-paper-rules";
import { buildResolveAssetUrl, collectEpsAssetPaths } from "@/lib/content/eps-assets";
import { signEpsAssetPaths } from "@/lib/content/sign-eps-assets";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import styles from "@/components/student/practice/practice.module.css";

type Part = { id: string; parent_part_id: string | null; source_label: string; prompt: string; marks: number | null };

export async function ExamPaperStudentPreview({ paper, section, page }: {
  paper: ExamPaperRecord; section?: string; page?: string;
}) {
  const [admin, student] = await Promise.all([
    getTranslations("admin.examPapers"), getTranslations("student.pastPapers"),
  ]);
  const mixed = paper.paperType === "mixed";
  const isTheory = paper.paperType === "theory" || (mixed && section === "theory");
  const members = paper.members.filter((member) => (member.questionType === "theory") === isTheory);
  const size = isTheory ? 1 : 2;
  const pages = Math.max(1, Math.ceil(members.length / size));
  const current = Math.min(pages, Math.max(1, /^\d{1,4}$/.test(page ?? "") ? Number(page) : 1));
  const visible = members.slice((current - 1) * size, current * size);
  const href = `${adminRoutes.examPapers}/${paper.id}`;
  const pageHref = (theory: boolean, index: number) => `${href}?tab=preview&section=${theory ? "theory" : "objective"}&page=${index}`;
  const supabase = await createSupabaseServerClient();
  const ids = visible.map((member) => member.questionId);
  const empty = { data: [], error: null };
  const [questions, options, parts] = await Promise.all([
    ids.length ? supabase.from("questions").select("id,question_text").in("id", ids) : empty,
    !isTheory && ids.length ? supabase.from("question_options").select("question_id,option_label,option_text").in("question_id", ids).order("display_order") : empty,
    isTheory && ids.length ? supabase.from("theory_question_parts").select("id,question_id,parent_part_id,source_label,prompt,marks").in("question_id", ids).order("display_order") : empty,
  ]);
  if (questions.error || options.error || parts.error) return <Banner tone="error">{admin("loadError")}</Banner>;
  const assets = await signEpsAssetPaths(collectEpsAssetPaths(
    paper.instructions ?? "",
    ...(questions.data ?? []).map((question) => question.question_text),
    ...(parts.data ?? []).map((part) => part.prompt),
  ));
  const resolveAssetUrl = buildResolveAssetUrl(assets);
  const duration = mixed ? (isTheory ? paper.sectionBDurationMinutes : paper.sectionADurationMinutes) : paper.durationMinutes;

  return (
    <div className={styles.page}>
      <PageHead title={admin("studentPaperPreview")} back={{ href, label: admin("back") }} />
      <Banner tone="info">{admin("studentPaperPreviewNotice")}</Banner>
      {mixed ? (
        <nav className={styles.actions} aria-label={admin("sectionsLabel")}>
          <Link aria-current={!isTheory ? "page" : undefined} className={styles.secondary} href={pageHref(false, 1)}>{student("sectionA")}</Link>
          <Link aria-current={isTheory ? "page" : undefined} className={styles.secondary} href={pageHref(true, 1)}>{student("sectionB")}</Link>
        </nav>
      ) : null}
      <p>{student("sectionQuestionCount", { count: members.length })}{duration == null ? null : ` · ${admin("studentPaperPreviewMinutes", { minutes: duration })}`}</p>
      {mixed && duration == null ? <Banner tone="info">{admin("readiness.section_a_duration_minutes")}</Banner> : null}
      {paper.instructions ? <RichContent source={paper.instructions} resolveAssetUrl={resolveAssetUrl} /> : null}
      {visible.map((member, index) => {
        const question = questions.data?.find((entry) => entry.id === member.questionId);
        const questionParts = (parts.data ?? []).filter((part) => part.question_id === member.questionId);
        function renderParts(parent: string | null): React.ReactNode {
          const children = questionParts.filter((part) => part.parent_part_id === parent);
          return children.length ? <ol>{children.map((part: Part) => (
            <li key={part.id}>
              <p>{part.source_label}</p>
              <RichContent source={part.prompt} resolveAssetUrl={resolveAssetUrl} />
              {renderParts(part.id)}
            </li>
          ))}</ol> : null;
        }
        return (
          <section className={styles.panel} key={member.questionId} data-testid="paper-preview-question">
            <h2>{student("progress", { current: (current - 1) * size + index + 1, total: members.length })}</h2>
            {question ? <RichContent source={question.question_text} resolveAssetUrl={resolveAssetUrl} /> : <Banner tone="error">{admin("loadError")}</Banner>}
            {isTheory ? renderParts(null) : (
              <ol>{options.data?.filter((option) => option.question_id === member.questionId).map((option) => (
                <li key={option.option_label}>{option.option_label}. <RichInline source={option.option_text} /></li>
              ))}</ol>
            )}
          </section>
        );
      })}
      <div className={styles.actions}>
        {current > 1 ? <Link className={styles.secondary} href={pageHref(isTheory, current - 1)}>{student("previous")}</Link> : null}
        {current < pages ? <Link className={styles.primary} href={pageHref(isTheory, current + 1)}>{student("next")}</Link> : null}
      </div>
    </div>
  );
}
