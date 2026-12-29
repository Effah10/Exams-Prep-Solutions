"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import { proposeSelectionRules, type SectionInstructionInput } from "@/lib/import/exam-instructions";
import {
  importSetupLifecycle,
  importSetupMatchesStored,
  importSetupWouldReplace,
} from "@/lib/import/import-setup-status";
import {
  applyImportInstructionRecoveryAction,
  confirmImportPaperSetupAction,
  previewImportInstructionRecoveryAction,
  type RecoveredImportInstructions,
} from "@/lib/import/import-setup-actions";

export function ImportSetupPanel({
  checklist,
  batchId,
  paperId,
  paperStatus,
  instructions,
  durationMinutes,
  questionCount,
  sections,
  existingInstructions,
  existingStructure,
  existingDurationMinutes = null,
  existingExpectedQuestionCount = null,
}: {
  checklist?: React.ReactNode;
  batchId: string;
  paperId: string | null;
  paperStatus: string | null;
  instructions: string;
  durationMinutes: number | null;
  questionCount: number;
  sections: SectionInstructionInput[];
  existingInstructions: string | null;
  existingStructure: boolean;
  existingDurationMinutes?: number | null;
  existingExpectedQuestionCount?: number | null;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [recovered, setRecovered] = useState<RecoveredImportInstructions | null>(null);
  const activeInstructions = recovered?.instructions || instructions;
  const activeDuration = recovered?.durationMinutes ?? durationMinutes;
  const activeSections = recovered?.sections.length ? recovered.sections : sections;
  const proposal = useMemo(
    () => proposeSelectionRules(activeInstructions.split(/\n+/).filter(Boolean), activeSections),
    [activeInstructions, activeSections],
  );
  const [replace, setReplace] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!activeInstructions && !proposal.sections.length) return <>{checklist}</>;
  const published = paperStatus === "published";
  const compare = {
    instructions: activeInstructions,
    durationMinutes: activeDuration,
    expectedQuestionCount: questionCount,
    storedInstructions: justConfirmed ? activeInstructions : existingInstructions,
    storedDurationMinutes: justConfirmed ? activeDuration : existingDurationMinutes,
    storedExpectedQuestionCount: justConfirmed ? questionCount : existingExpectedQuestionCount,
    storedStructure: justConfirmed || existingStructure,
  };
  const matches = importSetupMatchesStored(compare);
  const wouldOverwrite = importSetupWouldReplace(compare);
  const lifecycle = importSetupLifecycle({ saving: pending, matches, wouldReplace: wouldOverwrite });
  const missingSectionText = activeSections.some((section) => section.prompts.length === 0);

  const confirmed = lifecycle === "confirmed";
  const Container = confirmed ? "details" : "section";
  return (
    <Container className={styles.setupPanel} data-testid="import-setup-panel" data-lifecycle={lifecycle}>
      {confirmed ? (
        <summary className={styles.confirmedSummary}>
          {!activeDuration && <span className={styles.setupWarning}>{t("setupDurationMissing")}</span>}
          {!proposal.confident && <span className={styles.setupWarning}>{t("setupProposalUncertain")}</span>}
          {missingSectionText && <span className={styles.setupWarning}>{t("setupProposalUncertain")}</span>}
          <strong>{t("setupConfirmedStatus")}</strong>
          <span>{t("setupTotals", { sections: activeSections.length, count: questionCount })}</span>
          {proposal.totalAnswers && <span>{t("setupProposalReady", { count: proposal.totalAnswers })}</span>}
        </summary>
      ) : <header className={styles.setupHead}>
        <h2>{t("setupTitle")}</h2>
        <p className={styles.setupStatus} data-testid="import-setup-status">
          {lifecycle === "saving" ? t("setupSaving")
              : lifecycle === "modified" ? t("setupModified")
                : t("setupPending")}
        </p>
      </header>}

      <section className={styles.setupBlock}>
        <h3>{t("setupInstructionsHeading")}</h3>
        {activeInstructions ? <p data-testid="import-detected-instructions">{activeInstructions}</p> : <p>{t("setupNoInstructions")}</p>}
      </section>

      <section className={styles.setupBlock}>
        <h3>{t("setupSummaryHeading")}</h3>
        <p>{t("setupDetectedCount", { count: questionCount })}</p>
        {activeDuration ? <p>{t("setupDetectedDuration", { minutes: activeDuration })}</p> : <p className={styles.setupWarning}>{t("setupDurationMissing")}</p>}
      </section>

      <section className={styles.setupBlock}>
        <h3>{t("setupRulesHeading")}</h3>
        <ul className={styles.setupRules}>
          {proposal.sections.map((section) => (
            <li key={section.label}>
              {section.mode === "choose"
                ? t("setupChoose", { section: section.label, pick: section.pick ?? 0 })
                : t("setupAll", { section: section.label })}
              {section.title ? ` · ${section.title}` : ""}
              {section.instruction ? <span> — {section.instruction}</span> : null}
            </li>
          ))}
        </ul>
        <p>{proposal.confident ? t("setupProposalReady", { count: proposal.totalAnswers ?? 0 }) : t("setupProposalUncertain")}</p>
      </section>

      {missingSectionText ? (
        <p>
          <button
            type="button"
            className={common.buttonSecondary}
            disabled={pending}
            data-testid="import-recover-instructions"
            onClick={() => {
              startTransition(async () => {
                const result = await previewImportInstructionRecoveryAction(batchId);
                if ("error" in result) {
                  setNotice(t("setupRecoverFailed"));
                  return;
                }
                setRecovered(result.preview);
                setJustConfirmed(false);
                setReplace(false);
                setNotice(t("setupRecoverPreview"));
              });
            }}
          >
            {t("setupRecover")}
          </button>
        </p>
      ) : null}
      {recovered ? (
        <p>
          <button
            type="button"
            className={common.buttonSecondary}
            disabled={pending}
            data-testid="import-recover-apply"
            onClick={() => {
              startTransition(async () => {
                const result = await applyImportInstructionRecoveryAction(batchId);
                setNotice("error" in result ? t("setupRecoverFailed") : t("setupRecoverApplied"));
                if (!("error" in result)) router.refresh();
              });
            }}
          >
            {t("setupRecoverApply")}
          </button>
        </p>
      ) : null}
      {published ? <p>{t("setupPublishedLocked")}</p> : null}
      {wouldOverwrite && lifecycle !== "confirmed" ? (
        <label className={styles.setupReplace}>
          <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} /> {t("setupReplace")}
        </label>
      ) : null}
      {paperId && !published && lifecycle !== "confirmed" ? (
        <button
          type="button"
          className={common.button}
          disabled={pending || !proposal.confident || (wouldOverwrite && !replace)}
          data-testid="import-setup-confirm"
          onClick={() => {
            startTransition(async () => {
              const result = await confirmImportPaperSetupAction({
                paperId,
                batchId,
                instructions: activeInstructions,
                durationMinutes: activeDuration,
                expectedQuestionCount: questionCount,
                sections: activeSections,
                replace,
              });
              if ("error" in result) {
                setNotice(t("setupConfirmFailed"));
                return;
              }
              setReplace(false);
              setJustConfirmed(true);
              setNotice(null);
              router.refresh();
            });
          }}
        >
          {pending ? t("setupSaving") : t("setupConfirm")}
        </button>
      ) : null}
      {checklist}
      {notice ? <p role="status">{notice}</p> : null}
    </Container>
  );
}
