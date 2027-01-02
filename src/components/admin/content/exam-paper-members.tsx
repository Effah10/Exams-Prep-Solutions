"use client";

import { ArrowDown, ArrowUp, CheckCircle2, FileUp, Hash, ListPlus, MoreHorizontal, PencilLine, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";

import { ActionMenu, AdminDialog, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { adminRoutes } from "@/lib/constants/routes";
import {
  buildPaperWorkspaceReturn,
  filterExamPaperMembers,
  theoryActionableReasons,
  type ExamPaperMember,
  type ExamPaperMemberFilter,
  type ExamPaperMembershipState,
  type ExamPaperQuestionProblem,
  type ExamPaperType,
} from "@/lib/content/exam-paper-rules";
import type { ExamPaperQuestionCandidate } from "@/lib/content/exam-paper-supabase";
import { cn } from "@/utils/cn";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";

type Action = (state: ExamPaperMembershipState, formData: FormData) => Promise<ExamPaperMembershipState>;

function withQuery(href: string, updates: Record<string, string | null>) {
  const [path, query = ""] = href.split("#")[0].split("?");
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}

function questionEditHref(questionId: string, paperReturn: string, paperQueue: string) {
  const params = new URLSearchParams();
  if (paperReturn) params.set("paperReturn", paperReturn);
  if (paperQueue) params.set("paperQueue", paperQueue);
  const query = params.toString();
  return `${adminRoutes.questions}/${questionId}${query ? `?${query}` : ""}`;
}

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
  saveAction,
  moveAction,
  removeAction,
  readOnly,
  selectable,
  chosen,
  onToggle,
  onSetMarks,
  onNotice,
  editHref,
  reviewHref,
}: {
  paperId: string;
  member: ExamPaperMember;
  index: number;
  position: number;
  total: number;
  problem?: ExamPaperQuestionProblem;
  saveAction: Action;
  moveAction: Action;
  removeAction: Action;
  readOnly: boolean;
  selectable: boolean;
  chosen: boolean;
  onToggle: (questionId: string, checked: boolean) => void;
  onSetMarks: (questionId: string) => void;
  onNotice: (message: string) => void;
  editHref: string;
  reviewHref: string;
}) {
  const t = useTranslations("admin.examPapers");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [numberOpen, setNumberOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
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
    if (!result.error) {
      setRemoveOpen(false);
      onNotice(t("removedNotice"));
    }
    return result;
  }, {});
  const sourceId = useId();
  const numberId = useId();
  const number = position;
  const original = member.sourceNumber ? t("originalNumber", { number: member.sourceNumber }) : t("noOriginalNumber");
  const isTheory = member.questionType === "theory";
  const theoryQuestion = isTheory;
  const actionableReasons = isTheory && problem ? theoryActionableReasons(problem.reasons) : problem?.reasons ?? [];
  const missingModel = isTheory && member.hasModelAnswer === false;
  const missingRubric = isTheory && member.hasMarkingGuide === false;
  const softAttention = missingModel || missingRubric;
  const attention = softAttention || actionableReasons.length > 0;
  const showSetup = softAttention;
  const showReview = isTheory && attention;

  return (
    <li id={`question-${member.questionId}`} className={styles.member} data-attention={attention || undefined} data-selectable={selectable || undefined}>
      <span className={styles.memberOrder}>
        {selectable ? (
          <input
            type="checkbox"
            checked={chosen}
            onChange={(event) => onToggle(member.questionId, event.currentTarget.checked)}
            aria-label={t("selectQuestion", { number: member.sourceNumber ?? number })}
          />
        ) : null}
        <span aria-hidden="true">{number}</span>
      </span>
      <div className={styles.memberBody}>
        <p className={styles.preview}><span className={styles.srOnly}>{t("questionNumber", { number })}: </span>{member.questionText}</p>
        <p className={styles.memberMeta}>
          {attention ? <span className={styles.attentionTag}>{t("needsAttention")}</span> : null}
          {!attention && member.questionStatus === "draft" ? <span className={styles.draftTag}>{t("statuses.draft")}</span> : null}
          <span>{t(`types.${member.questionType}`)}</span>
          {isTheory ? (
            <span>{t("theoryPaperLabel", { theory: member.sourceNumber ?? "?", position: number })}</span>
          ) : (
            <span>{original}</span>
          )}
          {isTheory ? <span>{member.marks != null ? t("marksMeta", { marks: member.marks }) : t("noMarks")}</span> : null}
          {member.topicName ? <span>{member.topicName}</span> : null}
        </p>
        {actionableReasons.length ? (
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
          </ul>
        ) : null}
        {showReview ? (
          <div className={styles.memberReviewAction}>
            <Link href={reviewHref} className={cn(styles.btn, styles.btnSecondary)} data-testid={`review-answer-${member.questionId}`}>
              {t("reviewAnswerAndMarks")}
            </Link>
          </div>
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
      <div className={styles.memberActions}>
        {!readOnly ? (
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
        ) : null}
        <ActionMenu
          iconOnly
          label={t("questionActions", { number })}
          trigger={<MoreHorizontal aria-hidden="true" size={16} />}
          items={[
            {
              key: "edit",
              label: t("editQuestion"),
              icon: <PencilLine aria-hidden="true" size={16} />,
              onSelect: () => {
                window.location.assign(editHref);
              },
            },
            ...(!readOnly && theoryQuestion ? [{ key: "marks", label: t("setMarks"), onSelect: () => onSetMarks(member.questionId) }] : []),
            ...(!readOnly
              ? [
                  { key: "number", label: t("editOriginalNumber"), icon: <Hash aria-hidden="true" size={16} />, onSelect: () => setNumberOpen(true) },
                  { key: "source", label: t("editSourceLabel"), icon: <PencilLine aria-hidden="true" size={16} />, onSelect: () => setSourceOpen(true) },
                  {
                    key: "remove",
                    label: t("removeFromPaper"),
                    hint: t("removeHint"),
                    icon: <X aria-hidden="true" size={16} />,
                    tone: "danger" as const,
                    disabled: removing,
                    onSelect: () => setRemoveOpen(true),
                  },
                ]
              : []),
          ]}
        />
      </div>
      <ConfirmDialog
        open={removeOpen}
        title={t("removeTitle")}
        description={t("removeBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("removeConfirm")}
        pendingLabel={t("saving")}
        tone="danger"
        pending={removing}
        error={removeState.error ? t(`memberErrors.${removeState.error}`) : null}
        testId="exam-paper-remove-question-dialog"
        onCancel={() => {
          if (!removing) setRemoveOpen(false);
        }}
        onConfirm={() => {
          const data = new FormData();
          data.set("paperId", paperId);
          data.set("questionId", member.questionId);
          remove(data);
        }}
      />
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
  for (const key of ["questionQ", "add", "tab", "edit", "show"]) params.delete(key);
  return { path, params: [...params.entries()] };
}

export function ExamPaperMembers({
  paperId,
  members,
  candidates,
  problems,
  memberFilter,
  listReturnQuery,
  addAction,
  saveAction,
  moveAction,
  removeAction,
  marksAction,
  readOnly,
  questionQuery,
  pageHref,
  importHref,
  startAdding,
  importProblems = 0,
  paperType = "mixed",
}: {
  paperId: string;
  members: ExamPaperMember[];
  candidates: ExamPaperQuestionCandidate[];
  problems: ExamPaperQuestionProblem[];
  memberFilter: ExamPaperMemberFilter;
  listReturnQuery?: string;
  addAction: Action;
  saveAction: Action;
  moveAction: Action;
  removeAction: Action;
  marksAction: Action;
  readOnly: boolean;
  questionQuery?: string;
  pageHref: string;
  importHref?: string;
  startAdding?: boolean;
  importProblems?: number;
  paperType?: ExamPaperType | null;
}) {
  const t = useTranslations("admin.examPapers");
  const theoryPaper = paperType === "theory";
  const [pickerOpen, setPickerOpen] = useState(Boolean(startAdding) && !readOnly);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [marksTarget, setMarksTarget] = useState<string[] | null>(null);
  const [marksValue, setMarksValue] = useState("");
  const [applyAll, setApplyAll] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [markState, saveMarks, savingMarks] = useActionState(async (previous: ExamPaperMembershipState, formData: FormData) => {
    const result = await marksAction(previous, formData);
    if (result.error === "overwrite") setConfirmOverwrite(true);
    if (!result.error) {
      setMarksTarget(null);
      setChosen(new Set());
      setNotice(t("marksSaved"));
    }
    return result;
  }, {});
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
  const problemsById = new Map(problems.map((problem) => [problem.questionId, problem]));
  const shown = filterExamPaperMembers(members, memberFilter, problemsById);
  const paperReturn = buildPaperWorkspaceReturn(paperId, { tab: "questions", memberFilter, from: listReturnQuery });
  const paperQueue = shown.map((member) => member.questionId).join(",");
  // The same problems the publication check reports, including imports without a decision.
  const attention = filterExamPaperMembers(members, "attention", problemsById).length + importProblems;
  const filterChips: { key: ExamPaperMemberFilter; label: string }[] = [
    { key: "all", label: t("memberFilters.all") },
    ...(paperType !== "theory" ? [{ key: "objective" as const, label: t("memberFilters.objective") }] : []),
    ...(paperType !== "objective" ? [{ key: "theory" as const, label: t("memberFilters.theory") }] : []),
    { key: "attention", label: attention ? t("attentionCount", { count: attention }) : t("memberFilters.attention") },
  ];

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

  const toggleChosen = (id: string, checked: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });

  const openMarks = (ids: string[], all = false) => {
    setMarksValue("");
    setApplyAll(all);
    setConfirmOverwrite(false);
    setMarksTarget(ids);
  };

  const markTargets = applyAll || !marksTarget ? members : members.filter((member) => marksTarget.includes(member.questionId));
  const existingMarks = markTargets.filter((member) => member.marks != null).length;
  const marksValid = /^\d{1,4}(\.\d{1,2})?$/.test(marksValue.trim()) && Number(marksValue) > 0;
  const allChosen = shown.length > 0 && shown.every((member) => chosen.has(member.questionId));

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
      {members.length ? (
        <nav className={cn(styles.ruleChips, styles.memberFilters)} aria-label={t("memberFilters.label")} data-testid="paper-member-filters">
          {filterChips.map((chip) => (
            <Link
              key={chip.key}
              href={withQuery(pageHref, { tab: "questions", memberFilter: chip.key === "all" ? null : chip.key, show: null, edit: null, add: null, review: null })}
              className={styles.ruleChip}
              data-selected={memberFilter === chip.key ? "true" : undefined}
              aria-current={memberFilter === chip.key ? "true" : undefined}
            >
              {chip.label}
            </Link>
          ))}
        </nav>
      ) : null}
      {theoryPaper && !readOnly && shown.length ? (
        <div className={styles.bulkBar}>
          <label>
            <input
              type="checkbox"
              checked={allChosen}
              onChange={(event) => setChosen(event.currentTarget.checked ? new Set(shown.map((member) => member.questionId)) : new Set())}
            />
            {t("selectAllQuestions")}
          </label>
          {chosen.size > 0 ? (
            <>
              <span>{t("selectedQuestions", { count: chosen.size })}</span>
              <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => openMarks([...chosen])}>{t("setMarks")}</button>
              <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => setChosen(new Set())}>{t("clearSelection")}</button>
            </>
          ) : null}
        </div>
      ) : null}
      {members.length && !shown.length ? (
        <p className={styles.hint} role="status">{memberFilter === "attention" ? t(importProblems ? "onlyImportProblems" : "nothingNeedsAttention") : t("noneInFilter")}</p>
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
                saveAction={saveAction}
                moveAction={moveAction}
                removeAction={removeAction}
                readOnly={readOnly}
                selectable={theoryPaper && !readOnly}
                chosen={chosen.has(member.questionId)}
                onToggle={toggleChosen}
                onSetMarks={(questionId) => openMarks([questionId])}
                onNotice={setNotice}
                editHref={questionEditHref(member.questionId, paperReturn, paperQueue)}
                reviewHref={`${withQuery(pageHref, { tab: "questions", memberFilter: "attention", review: member.questionId })}#paper-answer-${member.questionId}`}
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
      <AdminDialog open={marksTarget != null} title={t("setMarksTitle")} description={t("setMarksHint")} onClose={() => setMarksTarget(null)}>
        <form action={saveMarks} className={styles.dialogStack} aria-busy={savingMarks || undefined}>
          <input type="hidden" name="paperId" value={paperId} />
          <input type="hidden" name="marks" value={marksValue} />
          <input type="hidden" name="all" value={applyAll ? "1" : ""} />
          <input type="hidden" name="confirmOverwrite" value={confirmOverwrite || markState.error === "overwrite" ? "1" : ""} />
          {applyAll ? null : marksTarget?.map((id) => <input key={id} type="hidden" name="questionId" value={id} />)}
          <label>
            <span className={common.label}>{t("marksValue")}</span>
            <input className={common.input} inputMode="decimal" value={marksValue} onChange={(event) => { setMarksValue(event.target.value); setConfirmOverwrite(false); }} autoFocus />
          </label>
          <fieldset className={styles.ruleChoices}>
            <label className={styles.ruleChip}>
              <input type="radio" name="marksScope" checked={!applyAll} onChange={() => { setApplyAll(false); setConfirmOverwrite(false); }} />
              {t("applySelected", { count: marksTarget?.length ?? 0 })}
            </label>
            <label className={styles.ruleChip}>
              <input type="radio" name="marksScope" checked={applyAll} onChange={() => { setApplyAll(true); setConfirmOverwrite(false); }} />
              {t("applyAll", { count: members.length })}
            </label>
          </fieldset>
          {confirmOverwrite || markState.error === "overwrite" ? (
            <p className={styles.error} role="alert" data-testid="marks-overwrite">{t("overwriteMarks", { count: markState.existingCount ?? existingMarks })}</p>
          ) : null}
          {markState.error && markState.error !== "overwrite" ? <ErrorText state={markState} /> : null}
          <div className={styles.dialogFoot}>
            <button type="button" className={cn(styles.btn, styles.btnSecondary)} onClick={() => setMarksTarget(null)}>{t("cancel")}</button>
            {existingMarks > 0 && !confirmOverwrite && markState.error !== "overwrite" ? (
              <button type="button" className={cn(styles.btn, styles.btnPrimary)} disabled={!marksValid} onClick={() => setConfirmOverwrite(true)}>{t("setMarks")}</button>
            ) : (
              <button type="submit" className={cn(styles.btn, styles.btnPrimary)} disabled={!marksValid || savingMarks} aria-busy={savingMarks || undefined}>
                {savingMarks ? t("saving") : confirmOverwrite || markState.error === "overwrite" ? t("replaceMarks") : t("setMarks")}
              </button>
            )}
          </div>
        </form>
      </AdminDialog>
    </section>
  );
}
