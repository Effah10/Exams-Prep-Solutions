"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { proposeSelectionRules, type SectionInstructionInput } from "@/lib/import/exam-instructions";
import {
  applyImportInstructionRecoveryAction,
  confirmImportPaperSetupAction,
  previewImportInstructionRecoveryAction,
  type RecoveredImportInstructions,
} from "@/lib/import/import-setup-actions";

export function ImportSetupPanel({
  batchId,
  paperId,
  paperStatus,
  instructions,
  durationMinutes,
  questionCount,
  sections,
  existingInstructions,
  existingStructure,
}: {
  batchId: string;
  paperId: string | null;
  paperStatus: string | null;
  instructions: string;
  durationMinutes: number | null;
  questionCount: number;
  sections: SectionInstructionInput[];
  existingInstructions: string | null;
  existingStructure: boolean;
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
  const [pending, startTransition] = useTransition();
  if (!activeInstructions && !proposal.sections.length) return null;
  const published = paperStatus === "published";
  const wouldOverwrite = Boolean(existingInstructions || existingStructure);
  const missingSectionText = activeSections.some((section) => section.prompts.length === 0);

  return (
    <section data-testid="import-setup-panel">
      <h2>{t("setupTitle")}</h2>
      {activeInstructions ? <p data-testid="import-detected-instructions">{activeInstructions}</p> : <p>{t("setupNoInstructions")}</p>}
      <p>{t("setupDetectedCount", { count: questionCount })}</p>
      {activeDuration ? <p>{t("setupDetectedDuration", { minutes: activeDuration })}</p> : <p>{t("setupDurationMissing")}</p>}
      <ul>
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
      {wouldOverwrite ? (
        <label>
          <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} /> {t("setupReplace")}
        </label>
      ) : null}
      {paperId && !published ? (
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
              setNotice("error" in result ? t("setupConfirmFailed") : t("setupConfirmed"));
              router.refresh();
            });
          }}
        >
          {t("setupConfirm")}
        </button>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
