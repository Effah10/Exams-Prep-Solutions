import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { RichContent } from "@/components/content/rich-content";
import { TheoryPartTree, TheoryStem, type TheoryContentNode } from "@/components/content/theory-question-content";
import { Banner, PageHead } from "@/components/admin/content/content-parts";
import { adminRoutes } from "@/lib/constants/routes";
import type { ExamPaperRecord } from "@/lib/content/exam-paper-rules";
import { buildResolveAssetUrl, collectEpsAssetPaths } from "@/lib/content/eps-assets";
import { signEpsAssetPaths } from "@/lib/content/sign-eps-assets";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import styles from "@/components/student/practice/practice.module.css";
import adminStyles from "./exam-paper-preview.module.css";
import { PreviewObjectiveCard } from "./preview-objective-card";
import { ExamSectionHeading, PassageSplit } from "@/components/student/exam/exam-layout";
import { parseExamStructure, structurePosition } from "@/lib/content/exam-structure";
import { PreviewAnswerField } from "@/components/admin/content/preview-answer-field";
import { listConfirmedExamGroups } from "@/lib/content/exam-group-supabase";

type Part = { id: string; parent_part_id: string | null; source_label: string; prompt: string; marks: number | null };

function theoryPreviewNodes(parts: Part[]): TheoryContentNode[] {
  const depth = (part: Part): number => {
    const parent = parts.find((candidate) => candidate.id === part.parent_part_id);
    return parent ? depth(parent) + 1 : 1;
  };
  return parts.map((part, index) => ({
    key: part.id,
    parentKey: part.parent_part_id,
    label: part.source_label,
    prompt: part.prompt,
    marks: part.marks,
    depth: depth(part),
    displayOrder: index,
  }));
}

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
  const { data: structureRow } = await supabase.from("exam_papers").select("structure").eq("id", paper.id).maybeSingle();
  const structure = parseExamStructure(structureRow?.structure);
  const { data: passages } = await supabase.from("exam_paper_passages").select("id, title, body, kind").eq("paper_id", paper.id).limit(40);
  const { data: memberLinks } = await supabase.from("exam_paper_questions").select("question_id, passage_id").eq("paper_id", paper.id).limit(500);
  const groups = await listConfirmedExamGroups();
  const group = groups.find((item) => item.paperIds.includes(paper.id));
  const requiredAnswers = structure
    ? structure.parts.flatMap((part) => part.sections).reduce((sum, section) => {
        const count = section.to - section.from + 1;
        return sum + (section.rule.mode === "choose" ? section.rule.pick : count);
      }, 0)
    : null;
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
    ...(options.data ?? []).map((option) => option.option_text),
    ...(parts.data ?? []).map((part) => part.prompt),
  ));
  const resolveAssetUrl = buildResolveAssetUrl(assets);
  const duration = mixed ? (isTheory ? paper.sectionBDurationMinutes : paper.sectionADurationMinutes) : paper.durationMinutes;

  return (
    <div className={adminStyles.preview}>
    <div className={styles.page}>
      <PageHead title={paper.title || [paper.subjectName, paper.year].filter(Boolean).join(" ")} back={{ href, label: admin("back") }} />
      <div className={adminStyles.meta}>
        <strong data-testid="admin-preview-indicator">{admin("studentPaperPreview")}</strong>
        <p>{admin("studentPaperPreviewNotice")}</p>
        {paper.durationMinutes == null ? <p>{admin("previewDurationMissing")}</p> : null}
        {group ? (
          <nav aria-label={admin("previewComponents")}>
            <p>{admin("previewComponents")}</p>
            {group.members.map((member) => (
              <Link key={member.paperId} href={`${adminRoutes.examPapers}/${member.paperId}?tab=preview`}>
                {member.componentLabel}
              </Link>
            ))}
          </nav>
        ) : null}
        <p>{[paper.subjectName, paper.year, paper.paperType ? admin(`types.${paper.paperType}`) : null,
          student("sectionQuestionCount", { count: paper.members.length }),
          paper.durationMinutes == null ? null : admin("studentPaperPreviewMinutes", { minutes: paper.durationMinutes })
        ].filter(Boolean).join(" · ")}</p>
        <p>{admin("studentPaperPreviewNotice")}</p>
        {requiredAnswers ? <p>{student("previewAnswerCount", { count: requiredAnswers })}</p> : null}
        {current === 1 && structure ? (
          <ul>
            {structure.parts.flatMap((part) => part.sections).map((section) => (
              <li key={`${section.key}-${section.from}`}>
                {section.rule.mode === "choose"
                  ? student("previewSectionChoose", { section: [section.label, section.title].filter(Boolean).join(" · "), pick: section.rule.pick })
                  : student("previewSectionAll", { section: [section.label, section.title].filter(Boolean).join(" · ") })}
                {section.instructions ? ` — ${section.instructions}` : ""}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {mixed ? (
        <nav className={styles.actions} aria-label={admin("sectionsLabel")}>
          <Link aria-current={!isTheory ? "page" : undefined} className={styles.secondary} href={pageHref(false, 1)}>{student("sectionA")}</Link>
          <Link aria-current={isTheory ? "page" : undefined} className={styles.secondary} href={pageHref(true, 1)}>{student("sectionB")}</Link>
        </nav>
      ) : null}
      {mixed ? <p>{student("sectionQuestionCount", { count: members.length })}{duration == null ? null : ` · ${admin("studentPaperPreviewMinutes", { minutes: duration })}`}</p> : null}
      {mixed && duration == null ? <Banner tone="info">{admin("readiness.section_a_duration_minutes")}</Banner> : null}
      {current === 1 && paper.instructions ? (
        <section>
          <h2>{admin("previewInstructions")}</h2>
          <RichContent source={paper.instructions} resolveAssetUrl={resolveAssetUrl} />
        </section>
      ) : null}
      {current === 1 ? (passages ?? []).filter((passage) => !(memberLinks ?? []).some((link) => link.passage_id === passage.id)).map((passage) => (
        <PassageSplit
          key={passage.id}
          layout={{ position: null, passage: { id: String(passage.id), kind: "passage", title: passage.title ? String(passage.title) : null, body: String(passage.body) }, passageContinues: false }}
        >
          <p>{admin("previewPassage")}</p>
        </PassageSplit>
      )) : null}
      <div className={adminStyles.layout}>
      <div className={adminStyles.questions}>
      {visible.map((member, index) => {
        const question = questions.data?.find((entry) => entry.id === member.questionId);
        const heading = student("progress", { current: (current - 1) * size + index + 1, total: members.length });
        const passageId = (memberLinks ?? []).find((link) => link.question_id === member.questionId)?.passage_id;
        const passage = (passages ?? []).find((item) => item.id === passageId);
        const previousId = index > 0 ? (memberLinks ?? []).find((link) => link.question_id === visible[index - 1]?.questionId)?.passage_id : null;
        const layoutPassage = passage ? { id: String(passage.id), kind: "passage" as const, title: passage.title ? String(passage.title) : null, body: String(passage.body) } : null;
        if (!isTheory && question) return (
          <PassageSplit key={member.questionId} layout={{ position: null, passage: layoutPassage, passageContinues: Boolean(passage && previousId === passage.id) }}>
            <PreviewObjectiveCard id={`preview-${member.questionId}`} heading={heading}
              text={question.question_text} assets={assets}
              options={(options.data ?? []).filter((option) => option.question_id === member.questionId)
                .map((option) => ({ id: option.option_label, label: option.option_label, text: option.option_text }))} />
          </PassageSplit>
        );
        const nodes = theoryPreviewNodes((parts.data ?? []).filter((part) => part.question_id === member.questionId));
        const position = structurePosition(structure, member.sourceNumber ?? member.displayOrder);
        return (
          <PassageSplit key={member.questionId} layout={{ position: position ?? null, passage: layoutPassage, passageContinues: Boolean(passage && previousId === passage.id) }}>
          <section className={styles.panel} data-testid="paper-preview-question">
            {position?.firstInSection ? <ExamSectionHeading layout={{ position, passage: layoutPassage, passageContinues: false }} /> : null}
            <h2 className={styles.questionNumber}>{heading}</h2>
            {member.marks == null ? null : <p>{admin("previewMarks", { count: member.marks })}</p>}
            {position?.section.kind === "essay" || position?.section.kind === "summary" ? <p>{admin("previewEssayRequirement")}</p> : null}
            {question ? <TheoryStem stem={question.question_text} nodes={nodes} resolveAssetUrl={resolveAssetUrl} /> : <Banner tone="error">{admin("loadError")}</Banner>}
            {isTheory && !nodes.length ? <PreviewAnswerField essay={position?.section.kind === "essay"} /> : null}
            {isTheory ? (
              <TheoryPartTree
                nodes={nodes}
                classNames={{ tree: styles.theoryTree, part: styles.theoryPart, label: styles.theoryLabel, prompt: styles.theoryPrompt }}
                resolveAssetUrl={resolveAssetUrl}
                labelText={(node) => [`(${node.label})`, node.marks == null ? "" : admin("previewMarks", { count: node.marks })].filter(Boolean).join(" · ")}
              />
            ) : null}
            {isTheory && nodes.length ? nodes.filter((node) => !nodes.some((child) => child.parentKey === node.key)).map((node) => (
              <PreviewAnswerField key={node.key} essay={position?.section.kind === "essay"} />
            )) : null}
          </section>
          </PassageSplit>
        );
      })}
      <nav className={styles.actions} aria-label={admin("studentPaperPreview")}>
        {current > 1 ? <Link className={styles.secondary} href={pageHref(isTheory, current - 1)}>{student("previous")}</Link> : null}
        {current < pages ? <Link className={styles.primary} href={pageHref(isTheory, current + 1)}>{student("next")}</Link> : null}
      </nav>
      </div>
      <nav className={`${styles.panel} ${adminStyles.navigator}`} aria-label={admin("previewNavigator")}>
        <h2 className={styles.panelTitle}>{admin("previewNavigator")}</h2>
        <div className={adminStyles.numbers}>
          {members.map((member, index) => {
            const target = Math.floor(index / size) + 1;
            return <Link key={member.questionId} aria-current={index === (current - 1) * size ? "page" : undefined}
              className={current === target ? styles.primary : styles.secondary}
              href={pageHref(isTheory, target)}>{index + 1}</Link>;
          })}
        </div>
      </nav>
      </div>
    </div>
    </div>
  );
}
