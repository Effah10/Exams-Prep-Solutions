"use client";

import { ArrowDown, ArrowUp, CheckCircle2, FileUp, Hash, ListPlus, MoreHorizontal, PencilLine, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";

import { ActionMenu, AdminDialog } from "@/components/admin/content/exam-paper-ui";
import { theoryActionableReasons, type ExamPaperMember, type ExamPaperMembershipState, type ExamPaperQuestionProblem } from "@/lib/content/exam-paper-rules";
import type { ExamPaperQuestionCandidate } from "@/lib/content/exam-paper-supabase";
import { cn } from "@/utils/cn";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";

type Action = (state: ExamPaperMembershipState, formData: FormData) => Promise<ExamPaperMembershipState>;

function ErrorText({ state }: { state: ExamPaperMembershipState }) {
  const t = useTranslations("admin.examPapers");
  return state.error ? <p className={styles.error} role="alert">{t(`memberErrors.${state.error}`)}</p> : null;
}

function IdentityFields({ paperId, questionId }: { paperId: string; questionId: string }) {
  return (
    <>
      <input type="hidden" name="paperId" value={paperId} />
      <input type="hidden" name="questionId" value={questionId} />
    </>
  );
}

function QuestionRow({
  paperId,
  member,
  index,
  position,
  total,
  problem,
  theoryPaper,
  saveAction,
  moveAction,
  removeAction,
  readOnly,
  onNotice,
}: {
  paperId: string;
  member: ExamPaperMember;
  index: number;
  position: number;
  total: number;
  problem?: ExamPaperQuestionProblem;
  theoryPaper: boolean;
  saveAction: Action;
  moveAction: Action;
  removeAction: Action;
  readOnly: boolean;
  onNotice: (message: string) => void;
}) {
  const t = useTranslations("admin.examPapers");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [numberOpen, setNumberOpen] = useState(false);
  const [saveState, save, saving] = useActionState(async (previous: ExamPaperMembershipState, formData: FormData) => {
    const result = await saveAction(previous, formData);
    if (!result.error) {
      setSourceOpen(false);
      onNotice(t("sourceSavedNotice"));
    }
    return result;
  }, {});
  const [numberState, saveNumber, savingNumber] = useActionState(async (previous: ExamPaperMembershipState, formData: FormData) => {
    const result = await saveAction(previous, formData);
    if (!result.error) {
      setNumberOpen(false);
      onNotice(t("originalNumberSavedNotice"));
    }
    return result;
  }, {});
  const [moveState, move, moving] = useActionState(moveAction, {});
  const [removeState, remove, removing] = useActionState(async (previous: ExamPaperMembershipState, formData: FormData) => {
    const result = await removeAction(previous, formData);
    if (!result.error) onNotice(t("removedNotice"));
    return result;
  }, {});
  const removeFormId = useId();
  const sourceId = useId();
  const numberId = useId();
  const number = position;
  const original = member.sourceNumber ? t("originalNumber", { number: member.sourceNumber }) : t("noOriginalNumber");
  const theoryQuestion = theoryPaper && member.questionType === "theory";
  const questionCode = t("questionCode", { number: member.sourceNumber ?? number });
  const actionableReasons = theoryQuestion && problem ? theoryActionableReasons(problem.reasons) : problem?.reasons ?? [];
  const attention = actionableReasons.length > 0;
  const missingModel = theoryQuestion && (problem?.reasons.includes("missing_model_answer") ?? false);
  const missingRubric = theoryQuestion && (problem?.reasons.includes("missing_marking_points") ?? false);
  const marksUnknown = theoryQuestion && member.marks == null;
  const showSetup = theoryQuestion && (missingModel || missingRubric || marksUnknown);

  return (
    <li id={`question-${member.questionId}`} className={styles.member} data-attention={attention || undefined}>
      <span className={styles.memberOrder} aria-hidden="true">{number}</span>
      <div className={styles.memberBody}>
        <p className={styles.preview}><span className={styles.srOnly}>{t("questionNumber", { number })}: </span>{member.questionText}</p>
        <p className={styles.memberMeta}>
          {attention ? <span className={styles.attentionTag}>{t("needsAttention")}</span> : null}
          {!attention && member.questionStatus === "draft" ? <span className={styles.draftTag}>{t("statuses.draft")}</span> : null}
          <span>{t(`types.${member.questionType}`)}</span>
          {theoryQuestion ? <span>{questionCode}</span> : null}
          {theoryQuestion && member.marks != null ? <span>{t("marksMeta", { marks: member.marks })}</span> : null}
          {member.topicName ? <span>{member.topicName}</span> : null}
          {theoryQuestion ? null : <span>{original}</span>}
        </p>
        {attention ? (
          <ul className={styles.memberReasons}>
            {actionableReasons.map((reason) => (
              <li key={reason}>{t(`questionReasons.${reason}` as "questionReasons.needs_review")}</li>
            ))}
          </ul>
        ) : null}
        {showSetup ? (
          <ul className={styles.setupChips}>
            {missingModel ? <li>{t("noModelAnswer")}</li> : null}
            {missingRubric ? <li>{t("noMarkingGuide")}</li> : null}
            {marksUnknown ? <li>{t("noMarks")}</li> : null}
          </ul>
        ) : null}
        {numberOpen && !readOnly ? (
          <form action={saveNumber} className={styles.inlineForm} aria-busy={savingNumber || undefined}>
            <IdentityFields paperId={paperId} questionId={member.questionId} />
            <label htmlFor={numberId} className={common.label}>{t("fields.sourceNumber")}</label>
            <span className={styles.srOnly} id={`${numberId}-hint`}>{t("originalNumberHint")}</span>
            <input
              id={numberId}
              name="sourceNumber"
              className={common.input}
              type="number"
              min={1}
              max={500}
              step={1}
              defaultValue={member.sourceNumber ?? ""}
              aria-describedby={`${numberId}-hint`}
              autoFocus
            />
            <button type="submit" className={cn(styles.btn, styles.btnPrimary)} disabled={savingNumber} aria-busy={savingNumber || undefined}>
              {savingNumber ? t("saving") : t("saveNumber")}
            </button>
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => setNumberOpen(false)}>{t("cancel")}</button>
            {numberState.error ? (
              <p className={styles.error} role="alert">
                {numberState.error === "conflict" ? t("memberErrors.duplicateNumber") : t(`memberErrors.${numberState.error}`)}
              </p>
            ) : null}
          </form>
        ) : null}
        <ErrorText state={moveState} />
        <ErrorText state={removeState} />
      </div>
      {!readOnly ? (
        <div className={styles.memberActions}>
          <form action={move} className={styles.moveGroup} aria-busy={moving || undefined}>
            <IdentityFields paperId={paperId} questionId={member.questionId} />
            <button
              type="submit"
              name="direction"
              value="up"
              className={styles.iconButton}
              disabled={index === 0 || moving}
              aria-label={t("moveUp")}
              title={t("moveUp")}
            >
              <ArrowUp aria-hidden="true" size={16} />
            </button>
            <button
              type="submit"
              name="direction"
              value="down"
              className={styles.iconButton}
              disabled={index === total - 1 || moving}
              aria-label={t("moveDown")}
              title={t("moveDown")}
            >
              <ArrowDown aria-hidden="true" size={16} />
            </button>
          </form>
          <form id={removeFormId} action={remove} hidden>
            <IdentityFields paperId={paperId} questionId={member.questionId} />
          </form>
          <ActionMenu
            iconOnly
            label={t("questionActions", { number })}
            trigger={<MoreHorizontal aria-hidden="true" size={16} />}
            items={[
              { key: "number", label: t("editOriginalNumber"), icon: <Hash aria-hidden="true" size={16} />, onSelect: () => setNumberOpen(true) },
              { key: "source", label: t("editSourceLabel"), icon: <PencilLine aria-hidden="true" size={16} />, onSelect: () => setSourceOpen(true) },
              {
                key: "remove",
                label: t("removeFromPaper"),
                hint: t("removeHint"),
                icon: <X aria-hidden="true" size={16} />,
                tone: "danger",
                disabled: removing,
                submit: { form: removeFormId },
              },
            ]}
          />
        </div>
      ) : null}
      <AdminDialog open={sourceOpen} title={t("sourceLabelTitle", { number })} description={t("sourceLabelHint")} onClose={() => setSourceOpen(false)}>
        <form action={save} className={styles.dialogStack} aria-busy={saving || undefined}>
          <IdentityFields paperId={paperId} questionId={member.questionId} />
          <label htmlFor={sourceId}>
            <span className={common.label}>{t("fields.sourceLabel")}</span>
            <input id={sourceId} name="sourceLabel" className={common.input} defaultValue={member.sourceLabel ?? ""} maxLength={40} />
          </label>
          <ErrorText state={saveState} />
          <div className={styles.dialogFoot}>
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => setSourceOpen(false)}>{t("cancel")}</button>
            <button type="submit" className={cn(styles.btn, styles.btnPrimary)} disabled={saving} aria-busy={saving || undefined}>
              {saving ? t("saving") : t("save")}
            </button>
          </div>
        </form>
      </AdminDialog>
    </li>
  );
}

function searchTarget(pageHref: string) {
  const [path, query = ""] = pageHref.split("#")[0].split("?");
  const params = new URLSearchParams(query);
  for (const key of ["questionQ", "add", "tab", "edit"]) params.delete(key);
  return { path, params: [...params.entries()] };
}

export function ExamPaperMembers({
  paperId,
  members,
  candidates,
  problems,
  showProblemsOnly,
  allQuestionsHref,
  addAction,
  saveAction,
  moveAction,
  removeAction,
  readOnly,
  questionQuery,
  pageHref,
  importHref,
  startAdding,
  theoryPaper = false,
}: {
  paperId: string;
  members: ExamPaperMember[];
  candidates: ExamPaperQuestionCandidate[];
  problems: ExamPaperQuestionProblem[];
  showProblemsOnly: boolean;
  allQuestionsHref: string;
  addAction: Action;
  saveAction: Action;
  moveAction: Action;
  removeAction: Action;
  readOnly: boolean;
  questionQuery?: string;
  pageHref: string;
  importHref?: string;
  startAdding?: boolean;
  theoryPaper?: boolean;
}) {
  const t = useTranslations("admin.examPapers");
  const [pickerOpen, setPickerOpen] = useState(Boolean(startAdding) && !readOnly);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [addState, add, adding] = useActionState(async (previous: ExamPaperMembershipState, formData: FormData) => {
    const count = formData.getAll("questionId").length;
    const result = await addAction(previous, formData);
    if (!result.error) {
      setPickerOpen(false);
      setSelected(new Set());
      setNotice(t("addedNotice", { count }));
    }
    return result;
  }, {});
  const searchId = useId();
  const linked = new Set(members.map((member) => member.questionId));
  const available = candidates.filter((candidate) => !linked.has(candidate.id));
  const target = searchTarget(pageHref);
  const visibleProblems = theoryPaper
    ? problems.filter((problem) => theoryActionableReasons(problem.reasons).length > 0)
    : problems;
  const problemsById = new Map(problems.map((problem) => [problem.questionId, problem]));
  const filtering = showProblemsOnly && visibleProblems.length > 0;
  const visibleIds = new Set(visibleProblems.map((problem) => problem.questionId));
  const shown = filtering ? members.filter((member) => visibleIds.has(member.questionId)) : members;

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  const openPicker = () => {
    setNotice(null);
    setPickerOpen(true);
  };

  return (
    <section id="paper-questions" className={styles.panel} aria-labelledby="paper-questions-title">
      <div className={styles.panelHead}>
        <div>
          <h2 id="paper-questions-title">{t("questionsInPaper")}</h2>
          <p className={styles.meta}>{t("questionCount", { count: members.length })}</p>
        </div>
        {!readOnly ? (
          <div className={styles.headActions}>
            {importHref ? (
              <Link href={importHref} className={cn(styles.btn, styles.btnSecondary)}>
                <FileUp aria-hidden="true" size={16} /> {t("importQuestions")}
              </Link>
            ) : null}
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={openPicker}>
              <Plus aria-hidden="true" size={16} /> {t("addQuestions")}
            </button>
          </div>
        ) : null}
      </div>
      {notice ? (
        <p className={cn(common.banner, common.bannerSuccess, styles.inlineNotice)} role="status">
          <CheckCircle2 aria-hidden="true" size={16} /> {notice}
        </p>
      ) : null}
      {filtering ? (
        <p className={styles.filterNotice}>
          <span>{t("showingProblems", { count: shown.length })}</span>
          <Link href={allQuestionsHref}>{t("showAllQuestions")}</Link>
        </p>
      ) : null}
      {members.length ? (
        <ol className={styles.memberList}>
          {shown.map((member) => {
            const index = members.indexOf(member);
            return (
              <QuestionRow
                key={member.questionId}
                paperId={paperId}
                member={member}
                index={index}
                position={index + 1}
                total={members.length}
                problem={problemsById.get(member.questionId)}
                theoryPaper={theoryPaper}
                saveAction={saveAction}
                moveAction={moveAction}
                removeAction={removeAction}
                readOnly={readOnly}
                onNotice={setNotice}
              />
            );
          })}
        </ol>
      ) : (
        <div className={styles.emptyList}>
          <ListPlus aria-hidden="true" size={22} />
          <p>{t("noLinkedQuestions")}</p>
        </div>
      )}

      <AdminDialog open={pickerOpen} title={t("addFromBank")} description={t("addQuestionsLede")} onClose={() => setPickerOpen(false)} wide>
        <form method="get" action={target.path} className={styles.pickerSearch} role="search">
          {target.params.map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
          <input type="hidden" name="tab" value="questions" />
          <input type="hidden" name="add" value="1" />
          <label htmlFor={searchId} className={styles.srOnly}>{t("searchQuestions")}</label>
          <input id={searchId} name="questionQ" type="search" className={common.input} defaultValue={questionQuery ?? ""} placeholder={t("searchQuestionsPlaceholder")} />
          <button type="submit" className={cn(styles.btn, styles.btnSecondary)}>
            <Search aria-hidden="true" size={16} /> {t("search")}
          </button>
        </form>
        <form action={add} className={styles.dialogStack} aria-busy={adding || undefined}>
          <input type="hidden" name="paperId" value={paperId} />
          {available.length ? (
            <ul className={styles.choices}>
              {available.map((candidate) => (
                <li key={candidate.id}>
                  <label className={styles.choice} data-checked={selected.has(candidate.id) || undefined}>
                    <input
                      type="checkbox"
                      name="questionId"
                      value={candidate.id}
                      checked={selected.has(candidate.id)}
                      onChange={(event) => toggle(candidate.id, event.currentTarget.checked)}
                    />
                    <span>
                      <span className={styles.choiceText}>{candidate.preview}</span>
                      <span className={styles.choiceMeta}>
                        {t(`types.${candidate.questionType}`)}
                        {candidate.topicName ? ` · ${candidate.topicName}` : ""}
                        {candidate.year ? ` · ${candidate.year}` : ""}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.emptyList}>
              <Search aria-hidden="true" size={20} />
              <p>{questionQuery ? t("noCandidateMatches") : t("noAvailableQuestions")}</p>
            </div>
          )}
          <ErrorText state={addState} />
          <div className={styles.dialogFoot}>
            <span className={styles.selectedCount} aria-live="polite">{t("selectedCount", { count: selected.size })}</span>
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => setPickerOpen(false)}>{t("cancel")}</button>
            <button type="submit" className={cn(styles.btn, styles.btnPrimary)} disabled={selected.size === 0 || adding} aria-busy={adding || undefined}>
              {adding ? t("saving") : t("addSelected")}
            </button>
          </div>
        </form>
      </AdminDialog>
    </section>
  );
}
