"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/english-exam-builder.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  applyStructureSelectionAction,
  linkSharedPassageAction,
  openEnglishExamAction,
  previewSharedPassagesAction,
  setPublicationScopeAction,
  type ComponentStatus,
  type SharedPassagePreview,
} from "@/lib/content/exam-structure-actions";
import type { EnglishComponent } from "@/lib/content/exam-structure";
import { uploadImportDocxAction, type ImportUploadState } from "@/lib/import/import-batch-actions";

export type EnglishBuilderPaper = {
  id: string;
  paperNumber: 1 | 2;
  title: string;
  status: string;
  session: string;
  source: string | null;
  candidateCategory: string | null;
  examVersion: string | null;
  publicationScope: "complete" | "component";
  publishedComponents: string[];
  selectionRule: string | null;
  components: ComponentStatus[];
  passageCount: number;
  memberCount: number;
};

const SOURCES = ["official_past_paper", "practice_adaptation", "independent_practice"] as const;

export function EnglishExamIdentityForm({ subjectId, defaultYear }: { subjectId: string; defaultYear: number }) {
  const t = useTranslations("admin.englishBuilder");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <form
      className={styles.card}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        setError(null);
        startTransition(async () => {
          const result = await openEnglishExamAction(formData);
          if (!result.ok) {
            setError(t(`errors.${result.error}` as "errors.saveFailed"));
            return;
          }
          router.push(`${adminRoutes.questionImport}/english?p1=${result.paper1Id}&p2=${result.paper2Id}`);
        });
      }}
    >
      <h2 className={styles.heading}>{t("identityTitle")}</h2>
      <p className={styles.hint}>{t("identityHint")}</p>
      <input type="hidden" name="subjectId" value={subjectId} />
      <div className={styles.grid}>
        <label>
          <span>{t("fields.country")}</span>
          <input className={common.input} name="countryCode" defaultValue="GH" maxLength={2} required pattern="[A-Za-z]{2}" />
        </label>
        <label>
          <span>{t("fields.examBody")}</span>
          <input className={common.input} name="examBody" defaultValue="WAEC" maxLength={40} required />
        </label>
        <label>
          <span>{t("fields.examination")}</span>
          <input className={common.input} name="examination" defaultValue="WASSCE" maxLength={80} required />
        </label>
        <label>
          <span>{t("fields.year")}</span>
          <input className={common.input} name="year" type="number" min={1950} max={2100} defaultValue={defaultYear} required />
        </label>
        <label>
          <span>{t("fields.session")}</span>
          <select className={common.input} name="session" required defaultValue="">
            <option value="" disabled>{t("choose")}</option>
            <option value="may_june">{t("sessions.may_june")}</option>
            <option value="nov_dec">{t("sessions.nov_dec")}</option>
            <option value="custom">{t("sessions.custom")}</option>
          </select>
        </label>
        <label>
          <span>{t("fields.candidateCategory")}</span>
          <select className={common.input} name="candidateCategory" defaultValue="">
            <option value="">{t("categories.none")}</option>
            <option value="school">{t("categories.school")}</option>
            <option value="private">{t("categories.private")}</option>
          </select>
        </label>
        <label>
          <span>{t("fields.examVersion")}</span>
          <input className={common.input} name="examVersion" maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9 ._/()\-]{0,39}" placeholder={t("versionPlaceholder")} />
        </label>
        <label>
          <span>{t("fields.source")}</span>
          <select className={common.input} name="source" required defaultValue="">
            <option value="" disabled>{t("choose")}</option>
            {SOURCES.map((source) => <option key={source} value={source}>{t(`sources.${source}`)}</option>)}
          </select>
        </label>
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.actions}>
        <button type="submit" className={common.button} disabled={pending}>{pending ? t("opening") : t("open")}</button>
      </div>
    </form>
  );
}

export function EnglishExamWorkspace({ papers }: { papers: EnglishBuilderPaper[] }) {
  const t = useTranslations("admin.englishBuilder");
  return (
    <div className={styles.stack}>
      {papers.map((paper) => (
        <section key={paper.id} className={styles.card} aria-labelledby={`paper-${paper.id}`} data-testid={`english-paper-${paper.paperNumber}`}>
          <header className={styles.paperHead}>
            <div>
              <h2 id={`paper-${paper.id}`} className={styles.heading}>{t(paper.paperNumber === 1 ? "paper1" : "paper2")}</h2>
              <p className={styles.hint}>{paper.title}</p>
            </div>
            <div className={styles.badges}>
              <span className={styles.badge}>{t(`statuses.${paper.status}` as "statuses.draft")}</span>
              {paper.source ? <span className={styles.badge} data-source={paper.source}>{t(`sources.${paper.source}` as "sources.official_past_paper")}</span> : null}
              {paper.candidateCategory ? <span className={styles.badge}>{t(`categories.${paper.candidateCategory}` as "categories.school")}</span> : null}
              {paper.examVersion ? <span className={styles.badge}>{t("versionBadge", { version: paper.examVersion })}</span> : null}
            </div>
          </header>
          <ComponentChecklist paper={paper} />
          <div className={styles.uploads}>
            {componentChoices(paper.paperNumber).map((component) => (
              <ComponentUpload key={component} paper={paper} component={component} />
            ))}
          </div>
          <PaperTools paper={paper} />
        </section>
      ))}
    </div>
  );
}

function componentChoices(paperNumber: 1 | 2): EnglishComponent[] {
  return paperNumber === 1
    ? ["p1_part_a", "p1_part_b", "p1_complete"]
    : ["p2_section_a", "p2_section_b", "p2_section_c", "p2_complete"];
}

function ComponentChecklist({ paper }: { paper: EnglishBuilderPaper }) {
  const t = useTranslations("admin.englishBuilder");
  return (
    <div className={styles.tableWrap}>
    <table className={styles.table}>
      <caption className={styles.caption}>{t("checklistTitle")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("checklist.component")}</th>
          <th scope="col">{t("checklist.range")}</th>
          <th scope="col">{t("checklist.present")}</th>
          <th scope="col">{t("checklist.published")}</th>
          <th scope="col">{t("checklist.state")}</th>
        </tr>
      </thead>
      <tbody>
        {paper.components.map((component) => {
          const complete = component.present === component.expected;
          const live = paper.publicationScope === "component" && paper.publishedComponents.includes(component.key);
          return (
            <tr key={component.key} data-testid={`component-${component.key}`}>
              <th scope="row">{component.label}</th>
              <td>{t("checklist.rangeValue", { from: component.from, to: component.to })}</td>
              <td>{t("checklist.count", { present: component.present, expected: component.expected })}</td>
              <td>{component.ready}</td>
              <td>
                {complete ? t("checklist.complete") : component.present ? t("checklist.missing", { list: summariseMissing(component.missing) }) : t("checklist.notUploaded")}
                {live ? <span className={styles.badge}> {t("checklist.componentScope")}</span> : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
}

function summariseMissing(values: number[]): string {
  if (values.length <= 6) return values.join(", ");
  return `${values.slice(0, 5).join(", ")} … ${values[values.length - 1]}`;
}

function ComponentUpload({ paper, component }: { paper: EnglishBuilderPaper; component: EnglishComponent }) {
  const t = useTranslations("admin.englishBuilder");
  const tErrors = useTranslations("admin.import.errors");
  const [state, action, pending] = useActionState<ImportUploadState, FormData>(uploadImportDocxAction, {});
  const [confirm, setConfirm] = useState(false);
  const mismatch = state.error === "componentMismatch";
  return (
    <form action={action} className={styles.upload} data-testid={`upload-${component}`}>
      <h3 className={styles.subheading}>{t(`components.${component}`)}</h3>
      <input type="hidden" name="examPaperId" value={paper.id} />
      <input type="hidden" name="examComponent" value={component} />
      <input type="hidden" name="paperSession" value={paper.session} />
      <input type="hidden" name="queue" value="1" />
      <label>
        <span>{t("documentRole")}</span>
        <select className={common.input} name="documentRole" defaultValue="combined">
          <option value="combined">{t("roles.combined")}</option>
          <option value="questions">{t("roles.questions")}</option>
        </select>
      </label>
      <label>
        <span>{t("file")}</span>
        <input type="file" name="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required />
      </label>
      {mismatch ? (
        <label className={styles.confirm}>
          <input type="checkbox" name="confirmComponent" value="1" checked={confirm} onChange={(event) => setConfirm(event.target.checked)} />
          <span>{t("confirmMismatch", { detected: state.componentCheck?.detected ? t(`components.${state.componentCheck.detected}` as "components.p1_part_a") : "—" })}</span>
        </label>
      ) : null}
      {state.error ? (
        <p className={styles.error} role="alert">
          {tErrors.has(state.error as "invalid") ? tErrors(state.error as "invalid") : t("uploadFailed")}
          {state.componentCheck?.outOfRange.length ? ` ${t("outOfRange", { list: summariseMissing(state.componentCheck.outOfRange) })}` : null}
        </p>
      ) : null}
      {state.batchId && !state.error ? (
        <p className={styles.success} role="status">
          {t("uploaded")} <Link href={`${adminRoutes.questionImport}/${state.batchId}`}>{t("openReview")}</Link>
        </p>
      ) : null}
      <button type="submit" className={common.buttonSecondary} disabled={pending || (mismatch && !confirm)}>{pending ? t("uploading") : t("upload")}</button>
    </form>
  );
}

function PaperTools({ paper }: { paper: EnglishBuilderPaper }) {
  const t = useTranslations("admin.englishBuilder");
  const router = useRouter();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [passages, setPassages] = useState<SharedPassagePreview[] | null>(null);
  const [pending, startTransition] = useTransition();
  const draft = paper.status === "draft";
  const fail = (error: string) => setMessage({ tone: "error", text: t(`errors.${error}` as "errors.saveFailed") });
  const run = (work: () => Promise<void>) => {
    setMessage(null);
    startTransition(async () => {
      await work();
      router.refresh();
    });
  };
  const completeComponents = paper.components.filter((component) => component.present === component.expected).map((component) => component.key);
  return (
    <div className={styles.tools}>
      <h3 className={styles.subheading}>{t("toolsTitle")}</h3>
      <div className={styles.actions}>
        {paper.paperNumber === 1 ? (
          <button
            type="button"
            className={common.buttonSecondary}
            disabled={pending}
            onClick={() => run(async () => {
              const result = await previewSharedPassagesAction(paper.id);
              if (!result.ok) return fail(result.error);
              setPassages(result.candidates);
            })}
          >
            {t("detectPassages")}
          </button>
        ) : (
          <button
            type="button"
            className={common.buttonSecondary}
            disabled={pending}
            onClick={() => run(async () => {
              const result = await applyStructureSelectionAction(paper.id);
              if (!result.ok) return fail(result.error);
              setMessage({ tone: "ok", text: t("selectionApplied", { rule: t(`rules.${result.rule}` as "rules.answer_all") }) });
            })}
          >
            {t("applySelection")}
          </button>
        )}
        {draft ? (
          <>
            <button
              type="button"
              className={common.buttonSecondary}
              disabled={pending || !completeComponents.length}
              onClick={() => run(async () => {
                const result = await setPublicationScopeAction({ paperId: paper.id, scope: "component", components: completeComponents });
                if (!result.ok) return fail(result.error);
                setMessage({ tone: "ok", text: t("scopeComponent") });
              })}
            >
              {t("publishComponents")}
            </button>
            <button
              type="button"
              className={common.buttonSecondary}
              disabled={pending || paper.publicationScope === "complete"}
              onClick={() => run(async () => {
                const result = await setPublicationScopeAction({ paperId: paper.id, scope: "complete" });
                if (!result.ok) return fail(result.error);
                setMessage({ tone: "ok", text: t("scopeComplete") });
              })}
            >
              {t("publishComplete")}
            </button>
          </>
        ) : null}
        <Link className={styles.link} href={`${adminRoutes.examPapers}/${paper.id}`}>{t("openPaper")}</Link>
      </div>
      <p className={styles.hint}>
        {t("passagesStored", { count: paper.passageCount })} · {paper.selectionRule ? t(`rules.${paper.selectionRule}` as "rules.answer_all") : t("rules.none")} · {t(paper.publicationScope === "component" ? "scopeComponentShort" : "scopeCompleteShort")}
      </p>
      {message ? <p className={message.tone === "ok" ? styles.success : styles.error} role={message.tone === "ok" ? "status" : "alert"}>{message.text}</p> : null}
      {passages ? (
        passages.length ? (
          <ul className={styles.passages}>
            {passages.map((passage) => (
              <li key={passage.key}>
                <p className={styles.subheading}>
                  {t("passageFound", { count: passage.questionCount, first: passage.sourceNumbers[0] ?? "?", last: passage.sourceNumbers[passage.sourceNumbers.length - 1] ?? "?" })}
                </p>
                <blockquote className={styles.passageBody}>{passage.body}</blockquote>
                <p className={styles.hint}>{t("passageAfter", { text: passage.sampleAfter })}</p>
                <button
                  type="button"
                  className={common.buttonSecondary}
                  disabled={pending}
                  onClick={() => run(async () => {
                    const result = await linkSharedPassageAction({ paperId: paper.id, key: passage.key });
                    if (!result.ok) return fail(result.error);
                    setPassages((current) => current?.filter((entry) => entry.key !== passage.key) ?? null);
                    setMessage({ tone: "ok", text: t("passageLinked", { count: result.linked }) });
                  })}
                >
                  {t("linkPassage")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.hint}>{t("noPassages")}</p>
        )
      ) : null}
    </div>
  );
}
