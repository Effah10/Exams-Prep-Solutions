"use client";

import { ConfirmedExamComponentField, ExamComponentNumberOptions } from "@/components/admin/content/exam-component-number-options";
import { prepareExamComponentImportAction } from "@/lib/content/exam-paper-actions";

import { ArrowLeft, ArrowRight, Check, FileUp, Plus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { OptionalMark, RequiredLegend, RequiredMark } from "@/components/admin/content/required-mark";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/guided-import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  abortImportPdfSignedUploadAction,
  beginImportPdfSignedUploadAction,
  finalizeImportPdfSignedUploadAction,
  listReadyWorkspaceImportItemsAction,
  saveReadyImportItemsAction,
  uploadImportDocxAction,
  type ImportDuplicateExisting,
  type ImportDuplicatePublished,
  type ImportUploadState,
} from "@/lib/import/import-batch-actions";
import {
  detectImportFileKind,
  importFileWithinLimit,
  type ImportDocumentRole,
} from "@/lib/import/import-queue";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/utils/cn";

type SubjectOption = { id: string; name: string };
export type GuidedImportTargetPaper = {
  id: string;
  subjectId: string;
  subjectName: string;
  year: number | null;
  paperType: string | null;
  examBody: string | null;
  examination: string | null;
  session: string | null;
  countryCode: string | null;
  confirmedComponent?: string;
  paperNumber: string | null;
  status: string;
  questionCount: number;
};
type DocMode = "combined" | "separate";
type SlotKind = "combined" | "questions" | "answers";
type SlotState = {
  file: File | null;
  status: "empty" | "ready" | "uploading" | "extracting" | "failed";
  errorCode: string | null;
  batchId: string | null;
};

type PaperDraft = {
  id: string;
  country: string;
  subjectId: string;
  exam: string;
  year: string;
  session: string;
  paperNumber: string;
  confirmedComponent: string;
  paperType: string;
  mode: DocMode;
  mixedAcknowledged: boolean;
  slots: Record<SlotKind, SlotState>;
};

const COUNTRIES = [
  { value: "GH", label: "Ghana" },
  { value: "NG", label: "Nigeria" },
  { value: "OTHER", label: "Other" },
];

const EXAMS = [
  { value: "WASSCE", label: "WASSCE" },
  { value: "SSSCE", label: "SSSCE" },
  { value: "BECE", label: "BECE" },
  { value: "OTHER", label: "Other" },
];

const SESSION_VALUES = ["may_june", "nov_dec", "custom"] as const;

function subscribeImportProgress(listener: () => void) {
  window.addEventListener("eps-import-progress", listener);
  return () => window.removeEventListener("eps-import-progress", listener);
}

function readImportProgress(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

const emptyImportProgress = () => null;

const DOCUMENT_CONTENT_TYPES = [
  { value: "objective", label: "Objective" },
  { value: "theory", label: "Theory" },
  { value: "mixed", label: "Mixed: Objective + Theory" },
] as const;

function emptySlot(): SlotState {
  return { file: null, status: "empty", errorCode: null, batchId: null };
}

function newPaperId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `paper-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function mapPaperSession(value: string | null | undefined) {
  return value === "may_june" || value === "nov_dec" || value === "custom" ? value : "";
}

function mapExamBody(value: string | null | undefined) {
  const raw = String(value ?? "").trim().toUpperCase();
  if (raw === "WASSCE" || raw === "SSSCE" || raw === "BECE") return raw;
  if (raw === "WAEC") return "WASSCE";
  return raw ? "OTHER" : "WASSCE";
}

function emptyPaper(target?: GuidedImportTargetPaper | null): PaperDraft {
  return {
    id: newPaperId(),
    country: target?.countryCode ?? "",
    subjectId: target?.subjectId || "",
    exam: mapExamBody(target?.examination || target?.examBody),
    year: target?.year != null ? String(target.year) : "",
    session: mapPaperSession(target?.session),
    paperNumber: target?.paperNumber || "",
    confirmedComponent: target?.confirmedComponent ?? "",
    paperType:
      target?.paperType === "theory" || target?.paperType === "objective" || target?.paperType === "mixed"
        ? target.paperType
        : "objective",
    mode: "separate",
    mixedAcknowledged: false,
    slots: {
      combined: emptySlot(),
      questions: emptySlot(),
      answers: emptySlot(),
    },
  };
}

function activeSlotFiles(paper: PaperDraft) {
  return Object.values(paper.slots)
    .map((slot) => slot.file)
    .filter((file): file is File => file != null);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatImportDate(value: string, locale: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function looksMixedCompilation(name: string) {
  return /\b(19|20)\d{2}\s*[-–—]\s*(19|20)\d{2}\b/.test(name) || /objectives?\s+and\s+theory/i.test(name);
}

async function sha256Hex(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function yearOptions() {
  const current = new Date().getFullYear();
  const years = [{ value: "", label: "Choose year" }];
  for (let year = current; year >= 1990; year -= 1) years.push({ value: String(year), label: String(year) });
  return years;
}

function suggestFromFilename(filename: string) {
  const yearMatch = filename.match(/\b((?:19|20)\d{2})\b/);
  const exam = /sssce/i.test(filename) ? "SSSCE" : /bece/i.test(filename) ? "BECE" : /wassce/i.test(filename) ? "WASSCE" : "";
  const paperType = /theory|essay/i.test(filename)
    ? "theory"
    : /object|obj\b|mcq/i.test(filename)
      ? "objective"
      : /complete|objectives?\s+and\s+theory|mixed/i.test(filename)
        ? "mixed"
        : "";
  const novDec = /\b(nov(ember)?|dec(ember)?)\b|nov[\s/_-]*dec/i.test(filename);
  const mayJune = /\b(may|june?)\b|may[\s/_-]*june?/i.test(filename);
  const session = novDec && !mayJune ? "nov_dec" : mayJune && !novDec ? "may_june" : "";
  return {
    year: yearMatch && !looksMixedCompilation(filename) ? yearMatch[1] : "",
    exam,
    paperType,
    session,
  };
}

export function GuidedImportWizard({
  subjects,
  examPaperId,
  targetPaper: initialTargetPaper = null,
}: {
  subjects: SubjectOption[];
  examPaperId?: string;
  targetPaper?: GuidedImportTargetPaper | null;
}) {
  const t = useTranslations("admin.import.guided");
  const tImport = useTranslations("admin.import");
  const tErrors = useTranslations("admin.import.errors");
  const papersT = useTranslations("admin.examPapers");
  const tEnglish = useTranslations("admin.englishBuilder");
  const locale = useLocale();
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [papers, setPapers] = useState<PaperDraft[]>(() => [emptyPaper(initialTargetPaper)]);
  const [initialPaperId] = useState(papers[0].id);
  const [activePaperId, setActivePaperId] = useState(papers[0].id);
  const [error, setError] = useState<string | null>(null);
  const [failureDetail, setFailureDetail] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<{ key: string; batchId: string } | null>(null);
  const [workspace, setWorkspace] = useState<{ key: string; batchIds: string[] } | null>(null);
  const [workspaceSave, setWorkspaceSave] = useState<{ completed: number; skipped: number } | null>(null);
  const [acknowledgeConflict, setAcknowledgeConflict] = useState(false);
  const [forceNewImport, setForceNewImport] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    existing: ImportDuplicateExisting;
    paperId: string;
    slot: SlotKind;
  } | null>(null);
  const [publishedDuplicatePrompt, setPublishedDuplicatePrompt] = useState<{
    published: ImportDuplicatePublished;
    paperId: string;
    slot: SlotKind;
  } | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});
  const uploadLock = useRef(false);

  const active = papers.find((paper) => paper.id === activePaperId) ?? papers[0];
  const years = useMemo(() => yearOptions(), []);
  const subjectOptions = useMemo(
    () => [{ value: "", label: t("chooseSubject") }, ...subjects.map((subject) => ({ value: subject.id, label: subject.name }))],
    [subjects, t],
  );
  const targetPaper = active.id === initialPaperId ? initialTargetPaper : null;
  const targetPaperId = active.id === initialPaperId ? targetPaper?.id || examPaperId || null : null;
  const recoveryKey = targetPaperId || active.id;
  const workspaceKey = `eps.import.workspace.${JSON.stringify([initialTargetPaper?.id || examPaperId || "", active.country, active.subjectId, active.exam, active.year, active.session])}`;
  const storedWorkspace = useSyncExternalStore(subscribeImportProgress, () => readImportProgress(workspaceKey), emptyImportProgress);
  const storedRecovery = useSyncExternalStore(subscribeImportProgress, () => readImportProgress(`eps.import.lastBatch.${recoveryKey}`), emptyImportProgress);
  const rememberedBatchIds = useMemo(() => {
    try {
      const stored: unknown = JSON.parse(storedWorkspace ?? "[]");
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)).slice(-12) : [];
    } catch { return []; }
  }, [storedWorkspace]);
  const workspaceBatchIds = workspace?.key === workspaceKey ? workspace.batchIds : rememberedBatchIds;
  const recoveryBatchId = recovery?.key === recoveryKey ? recovery.batchId
    : storedRecovery && /^[0-9a-f-]{36}$/i.test(storedRecovery) ? storedRecovery : null;

  const rememberBatch = (batchId: string) => {
    setRecovery({ key: recoveryKey, batchId });
    try {
      sessionStorage.setItem(`eps.import.lastBatch.${recoveryKey}`, batchId);
      const next = [...new Set([...workspaceBatchIds, batchId])].slice(-12);
      setWorkspace({ key: workspaceKey, batchIds: next });
      sessionStorage.setItem(workspaceKey, JSON.stringify(next));
      window.dispatchEvent(new Event("eps-import-progress"));
    } catch {
      /* private mode */
    }
  };

  const targetLabel = targetPaper
    ? [
        targetPaper.subjectName,
        targetPaper.year,
        targetPaper.paperType ? papersT(`types.${targetPaper.paperType as "objective"}`) : null,
        targetPaper.paperNumber ? `#${targetPaper.paperNumber}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const conflicts = useMemo(() => {
    if (!targetPaper) return [] as string[];
    const rows: string[] = [];
    if (active.subjectId && active.subjectId !== targetPaper.subjectId) rows.push("subject");
    if (active.year && targetPaper.year != null && active.year !== String(targetPaper.year)) rows.push("year");
    if (active.paperNumber && targetPaper.paperNumber && active.paperNumber !== targetPaper.paperNumber) rows.push("paperNumber");
    if (active.country && targetPaper.countryCode && active.country !== targetPaper.countryCode) rows.push("country");
    const targetSession = mapPaperSession(targetPaper.session);
    if (active.session && targetSession && active.session !== targetSession) rows.push("session");
    return rows;
  }, [active.country, active.paperNumber, active.session, active.subjectId, active.year, targetPaper]);

  const updateActive = (patch: Partial<PaperDraft>) => {
    setPapers((current) => current.map((paper) => (paper.id === active.id ? { ...paper, ...patch } : paper)));
  };

  const setSlot = (kind: SlotKind, slot: SlotState) => {
    setPapers((current) =>
      current.map((paper) =>
        paper.id === active.id ? { ...paper, slots: { ...paper.slots, [kind]: slot } } : paper,
      ),
    );
  };

  const assignFile = (kind: SlotKind, file: File | null) => {
    if (!file) {
      setError(null);
      setFailureDetail(null);
      setSlot(kind, emptySlot());
      return;
    }
    const detected = detectImportFileKind(file.name, file.type);
    if (detected === "unsupported") {
      setError(null);
      setFailureDetail(null);
      setSlot(kind, { file, status: "failed", errorCode: "unsupportedFormat", batchId: null });
      return;
    }
    if (!importFileWithinLimit(detected, file.size)) {
      setError(null);
      setFailureDetail(null);
      setSlot(kind, { file, status: "failed", errorCode: "file_too_large", batchId: null });
      return;
    }
    setError(null);
    setFailureDetail(null);
    const suggestion = suggestFromFilename(file.name);
    updateActive({
      ...(suggestion.year && !active.year ? { year: suggestion.year } : {}),
      ...(suggestion.exam && active.exam === "WASSCE" ? { exam: suggestion.exam } : {}),
      ...(suggestion.paperType && !active.paperType ? { paperType: suggestion.paperType } : {}),
      mixedAcknowledged: looksMixedCompilation(file.name) ? active.mixedAcknowledged : active.mixedAcknowledged,
    });
    setSlot(kind, { file, status: "ready", errorCode: null, batchId: null });
  };

  const detailsReady = Boolean(
    active.subjectId && active.exam && active.year && active.session && active.paperType,
  );
  const sessionSuggestion = !active.session
    ? activeSlotFiles(active)
        .map((file) => suggestFromFilename(file.name).session)
        .find(Boolean) ?? ""
    : "";
  const activeSlots: SlotKind[] = active.mode === "combined" ? ["combined"] : ["questions", "answers"];
  const docsReady =
    activeSlots.every((kind) => active.slots[kind].status === "ready" || active.slots[kind].status === "failed") &&
    activeSlots.some((kind) => active.slots[kind].file) &&
    (active.mode === "combined"
      ? active.slots.combined.status === "ready"
      : active.slots.questions.status === "ready");
  const mixedNames = activeSlots
    .map((kind) => active.slots[kind].file?.name ?? "")
    .filter((name) => looksMixedCompilation(name));
  const mixedBlocked = mixedNames.length > 0 && !active.mixedAcknowledged;

  const uploadOne = async (
    file: File,
    role: ImportDocumentRole,
    matchBatchId: string | null,
    onProgress: (status: SlotState["status"]) => void,
    destinationPaperId: string | null,
  ): Promise<ImportUploadState> => {
    const kind = detectImportFileKind(file.name, file.type);
    if (kind === "unsupported") return { error: "unsupportedFormat" };
    if (!importFileWithinLimit(kind, file.size)) return { error: "file_too_large" };
    const declaredContentKind =
      active.paperType === "mixed" || active.paperType === "theory" || active.paperType === "objective"
        ? active.paperType
        : "";

    if (kind === "pdf") {
      onProgress("uploading");
      const contentSha256 = await sha256Hex(file);
      const begun = await beginImportPdfSignedUploadAction({
        filename: file.name,
        byteSize: file.size,
        contentSha256,
        documentRole: role,
        examPaperId: role === "answers" ? null : destinationPaperId,
        matchBatchId: role === "answers" ? matchBatchId : null,
        declaredContentKind: role === "answers" ? null : declaredContentKind || null,
        paperSession: role === "answers" ? null : active.session || null,
        forceNew: forceNewImport,
      });
      if (begun.status !== "ok") {
        return {
          error: begun.error,
          ...(begun.duplicatePublished ? { duplicatePublished: begun.duplicatePublished } : {}),
        };
      }
      if (!forceNewImport && (begun.resume || begun.duplicateExisting)) {
        return {
          batchId: begun.batchId,
          resume: true,
          role,
          ...(begun.duplicateExisting ? { duplicateExisting: begun.duplicateExisting } : {}),
        };
      }
      const uploaded = await createSupabaseBrowserClient()
        .storage.from(begun.bucket)
        .uploadToSignedUrl(begun.storagePath, begun.token, file, {
          contentType: "application/pdf",
          upsert: false,
        });
      if (uploaded.error) {
        await abortImportPdfSignedUploadAction(begun.batchId);
        return { error: "storageFailed" };
      }
      onProgress("extracting");
      return finalizeImportPdfSignedUploadAction({
        batchId: begun.batchId,
        documentRole: role,
        matchBatchId: role === "answers" ? matchBatchId : null,
        declaredContentKind: role === "answers" ? null : declaredContentKind || null,
      });
    }

    onProgress("extracting");
    const formData = new FormData();
    formData.set("file", file);
    formData.set("documentRole", role);
    formData.set("queue", "1");
    if (declaredContentKind) formData.set("declaredContentKind", declaredContentKind);
    if (active.session && role !== "answers") formData.set("paperSession", active.session);
    if (destinationPaperId && role !== "answers") formData.set("examPaperId", destinationPaperId);
    if (forceNewImport) formData.set("forceNew", "1");
    if (role === "answers" && matchBatchId) formData.set("matchBatchId", matchBatchId);
    return uploadImportDocxAction({}, formData);
  };

  const clearPaperSlot = (paperId: string, kind: SlotKind) => {
    setPapers((current) =>
      current.map((paper) =>
        paper.id === paperId ? { ...paper, slots: { ...paper.slots, [kind]: emptySlot() } } : paper,
      ),
    );
  };

  const continueToReview = () => {
    if (uploadLock.current || pending || duplicatePrompt) return;
    // An authorised batch from this attempt must open Review — never upload again.
    if (recoveryBatchId) {
      const reviewUrl = `${adminRoutes.questions}/import/${recoveryBatchId}`;
      if (papers.length > 1) window.open(reviewUrl, "_blank", "noopener,noreferrer");
      else router.push(reviewUrl);
      return;
    }
    if (conflicts.length && !acknowledgeConflict) {
      setError("paperContextConflict");
      return;
    }
    uploadLock.current = true;
    startTransition(async () => {
      setError(null);
      setFailureDetail(null);
      let questionBatchId: string | null = null;
      const order: { kind: SlotKind; role: ImportDocumentRole }[] =
        active.mode === "combined"
          ? [{ kind: "combined", role: "combined" }]
          : [
              { kind: "questions", role: "questions" },
              { kind: "answers", role: "answers" },
            ];

      try {
        let destinationPaperId = targetPaperId;
        if (active.confirmedComponent && !targetPaper?.confirmedComponent) {
          if (targetPaper && (targetPaper.status !== "draft")) { setError("paperContextConflict"); return; }
          const details = new FormData();
          for (const [name, value] of Object.entries({
            id: destinationPaperId ?? "", subjectId: active.subjectId, year: active.year, session: active.session,
            countryCode: active.country, examBody: "WAEC", examination: active.exam,
            paperNumber: active.paperNumber, paperType: active.paperType,
            confirmedComponent: active.confirmedComponent.startsWith("custom:") ? "custom" : active.confirmedComponent,
            customComponent: active.confirmedComponent.slice(7),
          })) details.set(name, value);
          const destination = await prepareExamComponentImportAction(details);
          if (!destination.paperId) {
            setError(destination.error === "permission" ? "permission" : "paperContextConflict");
            return;
          }
          destinationPaperId = destination.paperId;
        }
        for (const entry of order) {
          const slot = active.slots[entry.kind];
          if (!slot.file || slot.status === "failed") {
            if (entry.role === "questions" || entry.role === "combined") {
              setError(slot.errorCode ?? "missingFile");
              return;
            }
            continue;
          }
          // A prior successful upload for this slot must not be repeated on Retry.
          if (slot.batchId) {
            if (entry.role === "questions" || entry.role === "combined") questionBatchId = slot.batchId;
            continue;
          }
          setSlot(entry.kind, { ...slot, status: "uploading", errorCode: null });
          let result: ImportUploadState;
          try {
            result = await uploadOne(slot.file, entry.role, questionBatchId, (status) => {
              setSlot(entry.kind, { ...slot, file: slot.file, status, errorCode: null, batchId: slot.batchId });
            }, destinationPaperId);
          } catch {
            setSlot(entry.kind, {
              file: slot.file,
              status: "failed",
              errorCode: "uploadFailed",
              batchId: null,
            });
            setError("uploadFailed");
            setFailureDetail(t("reviewOpenFailed"));
            return;
          }
          if (result.duplicatePublished) {
            setSlot(entry.kind, { file: slot.file, status: "ready", errorCode: null, batchId: null });
            setPublishedDuplicatePrompt({ published: result.duplicatePublished, paperId: active.id, slot: entry.kind });
            return;
          }
          if (result.error || !result.batchId) {
            setSlot(entry.kind, {
              file: slot.file,
              status: "failed",
              errorCode: result.error ?? "uploadFailed",
              batchId: null,
            });
            const stage = result.failureStage ?? "stage";
            const ref = result.referenceId ? ` Ref ${result.referenceId.slice(0, 8)}.` : "";
            setError(result.error ?? "uploadFailed");
            setFailureDetail(
              stage === "storage"
                ? `Failed during upload to private storage.${ref}`
                : `Failed while opening Review (${stage}).${ref} Fix the document structure or retry only this file — companion files stay ready.`,
            );
            return;
          }
          if (result.duplicateExisting) {
            setSlot(entry.kind, { file: slot.file, status: "ready", errorCode: null, batchId: null });
            setDuplicatePrompt({ existing: result.duplicateExisting, paperId: active.id, slot: entry.kind });
            return;
          }
          setSlot(entry.kind, { file: slot.file, status: "ready", errorCode: null, batchId: result.batchId });
          if (entry.role === "questions" || entry.role === "combined") {
            questionBatchId = result.batchId;
          }
        }

        if (!questionBatchId) {
          setError("uploadFailed");
          setFailureDetail(t("reviewOpenFailed"));
          return;
        }
        rememberBatch(questionBatchId);
        if (papers.length > 1) return;
        // Soft refresh before push raced Review load and wiped wizard recovery state.
        // A full navigation avoids a soft-navigation race with the review load.
        window.location.assign(new URL(`${adminRoutes.questions}/import/${questionBatchId}`, window.location.origin));
      } catch {
        if (questionBatchId) {
          rememberBatch(questionBatchId);
          setError(null);
          setFailureDetail(t("reviewOpenFailed"));
        } else {
          setError("uploadFailed");
          setFailureDetail(t("reviewOpenFailed"));
        }
      } finally {
        uploadLock.current = false;
      }
    });
  };

  const subjectName = subjects.find((subject) => subject.id === active.subjectId)?.name ?? "";
  const summary = [
    subjectName,
    active.exam,
    active.year,
    active.session ? papersT(`sessions.${active.session as "may_june"}`) : null,
    active.paperNumber || null,
    active.paperType,
  ]
    .filter(Boolean)
    .join(" · ");
  const interactionLocked = pending || duplicatePrompt != null || publishedDuplicatePrompt != null;

  return (
    <section className={styles.wizard} aria-labelledby="guided-import-title" data-testid="guided-import-wizard">
      {workspaceBatchIds.length ? (
        <div className={styles.summaryBar}>
          <Link href={`${adminRoutes.questions}/import`}>{t("viewActiveImports")}</Link>
          <button type="button" className={common.buttonQuiet} disabled={interactionLocked}
            onClick={() => startTransition(async () => {
              let completed = 0;
              let skipped = 0;
              const snapshots = await listReadyWorkspaceImportItemsAction(workspaceBatchIds);
              for (const { batchId, entries } of snapshots) {
                for (let offset = 0; offset < entries.length; offset += 8) {
                  const chunk = entries.slice(offset, offset + 8);
                  try {
                    const result = await saveReadyImportItemsAction(batchId, chunk);
                    const saved = "results" in result ? result.results.filter((item) => item.outcome === "saved").length : 0;
                    completed += saved;
                    skipped += chunk.length - saved;
                  } catch {
                    skipped += chunk.length;
                    // A lost response may have committed. Re-read this batch on the next explicit Save.
                  }
                }
              }
              setWorkspaceSave({ completed, skipped });
            })}
          >
            {tImport("saveWorkspaceReady")}
          </button>
          {workspaceSave ? <span role="status">{tImport("workspaceSaveResult", workspaceSave)}</span> : null}
        </div>
      ) : null}
      {papers.length > 1 ? (
        <nav aria-label={t("title")} className={styles.summaryBar}>
          {papers.map((paper, index) => (
            <button
              key={paper.id}
              type="button"
              className={common.buttonQuiet}
              aria-pressed={paper.id === active.id}
              disabled={interactionLocked}
              onClick={() => {
                setActivePaperId(paper.id);
                setStep(activeSlotFiles(paper).length ? 2 : 1);
                setError(null);
                setFailureDetail(null);
              }}
            >
              {papersT("associatePaperNumber", { number: paper.paperNumber || index + 1 })}
            </button>
          ))}
        </nav>
      ) : null}
      {targetPaper ? (
        <div className={styles.summaryBar} data-testid="importing-into-paper">
          <span>{t("importingInto", { paper: targetLabel || targetPaper.subjectName })}</span>
          <span className={styles.fileMeta} aria-hidden="true">
            ·
          </span>
          <span className={styles.fileMeta}>
            {t("targetPaperMeta", {
              status: papersT(`statuses.${targetPaper.status as "draft"}`),
              count: targetPaper.questionCount,
            })}
          </span>
        </div>
      ) : null}
      <div>
        <h2 id="guided-import-title" className={styles.slotTitle}>
          {t("title")}
        </h2>
        <ol className={styles.steps}>
          {[1, 2, 3, 4].map((value) => (
            <li
              key={value}
              className={styles.step}
              data-active={step === value || undefined}
              data-done={(step > value) || undefined}
            >
              <span className={styles.stepIndex}>{step > value ? <Check size={12} aria-hidden="true" /> : value}</span>
              {t(`steps.${value}` as "steps.1")}
            </li>
          ))}
        </ol>
      </div>

      {step === 2 && summary ? (
        <div className={styles.summaryBar}>
          <span>{summary}</span>
          <button type="button" className={common.buttonQuiet} onClick={() => setStep(1)}>
            {t("editDetails")}
          </button>
        </div>
      ) : null}

      {step === 1 ? <RequiredLegend /> : null}
      {step === 1 ? (
        <div className={cn(styles.grid, styles.gridThree)}>
          <div>
            <label id="gi-country-label" htmlFor="gi-country" className={common.label}>
              {t("country")}
            </label>
            <AdminSelect
              id="gi-country"
              labelId="gi-country-label"
              value={active.country}
              options={[{ value: "", label: "—" }, ...COUNTRIES.filter(item => item.value)]}
              onChange={(value) => updateActive({ country: value })}
            />
          </div>
          <div>
            <label id="gi-subject-label" htmlFor="gi-subject" className={common.label}>
              {t("subject")}
              <RequiredMark />
            </label>
            <AdminSelect
              id="gi-subject"
              labelId="gi-subject-label"
              value={active.subjectId}
              options={subjectOptions}
              search={{ label: t("searchSubjects"), noMatches: t("noSubjectMatches"), searchFrom: 6 }}
              onChange={(value) => updateActive({ subjectId: value, confirmedComponent: "" })}
            />
            {!targetPaper && /^english language$/i.test(subjectName.trim()) ? (
              <p className={common.hint} data-testid="english-builder-entry">
                {tEnglish("entryHint")}{" "}
                <Link href={`${adminRoutes.questionImport}/english`}>{tEnglish("entry")}</Link>
              </p>
            ) : null}
          </div>
          <div>
            <label id="gi-exam-label" htmlFor="gi-exam" className={common.label}>
              {t("exam")}
              <RequiredMark />
            </label>
            <AdminSelect
              id="gi-exam"
              labelId="gi-exam-label"
              value={active.exam}
              options={EXAMS}
              onChange={(value) => updateActive({ exam: value })}
            />
          </div>
          <div>
            <label id="gi-year-label" htmlFor="gi-year" className={common.label}>
              {t("year")}
              <RequiredMark />
            </label>
            <AdminSelect
              id="gi-year"
              labelId="gi-year-label"
              value={active.year}
              options={years}
              search={{ label: t("searchYears"), noMatches: t("noYearMatches"), searchFrom: 8 }}
              onChange={(value) => updateActive({ year: value })}
            />
          </div>
          <div data-testid="guided-session-field">
            <label id="gi-session-label" htmlFor="gi-session" className={common.label}>
              {t("session")}
              <RequiredMark />
            </label>
            <AdminSelect
              id="gi-session"
              labelId="gi-session-label"
              value={active.session}
              options={[
                { value: "", label: t("sessionPlaceholder") },
                ...SESSION_VALUES.map((value) => ({ value, label: papersT(`sessions.${value}`) })),
              ]}
              onChange={(value) => updateActive({ session: value })}
            />
            {active.session === "custom" ? (
              <p className={styles.fileMeta}>{t("sessionCustomHint")}</p>
            ) : !active.session ? (
              <p className={styles.fileMeta} data-testid="guided-session-required">
                {t("sessionRequiredHint")}
                {sessionSuggestion ? (
                  <>
                    {" "}
                    <button
                      type="button"
                      className={common.buttonQuiet}
                      onClick={() => updateActive({ session: sessionSuggestion })}
                    >
                      {t("sessionUseSuggestion", { session: papersT(`sessions.${sessionSuggestion as "may_june"}`) })}
                    </button>
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
          <div>
            <label id="gi-paper-number-label" htmlFor="gi-paper-number" className={common.label}>
              {t("paperNumber")}
              <OptionalMark />
            </label>
            <input
              id="gi-paper-number"
              list="guided-component-numbers"
              className={common.input}
              value={active.paperNumber}
              onChange={(event) => updateActive({ paperNumber: event.target.value })}
              maxLength={20}
              data-testid="guided-paper-number"
            />
            <ExamComponentNumberOptions id="guided-component-numbers" subject={subjectName} paperType={active.paperType} />
            {targetPaperId && targetPaper?.confirmedComponent ? (
              <p>{papersT("associateComponent")} · {targetPaper.confirmedComponent.startsWith("custom:") ? targetPaper.confirmedComponent.slice(7) : papersT(`componentLabels.${targetPaper.confirmedComponent === "p2_complete_combined" ? "p2_complete" : targetPaper.confirmedComponent}` as "componentLabels.theory")}</p>
            ) : (
              <ConfirmedExamComponentField subject={subjectName} paperType={active.paperType}
                value={active.confirmedComponent}
                onChange={(confirmedComponent) => updateActive({ confirmedComponent })} />
            )}
          </div>
          <div>
            <label id="gi-type-label" htmlFor="gi-type" className={common.label}>
              {t("documentContentType")}
              <RequiredMark />
            </label>
            <AdminSelect
              id="gi-type"
              labelId="gi-type-label"
              value={active.paperType}
              options={DOCUMENT_CONTENT_TYPES.map((row) => ({
                value: row.value,
                label: t(`types.${row.value}` as "types.objective"),
              }))}
              onChange={(value) => updateActive({ paperType: value, confirmedComponent: "" })}
            />
            <p className={styles.fileMeta}>
              {targetPaper
                ? t("documentContentTypeHintWithPaper", {
                    paperType: targetPaper.paperType
                      ? papersT(`types.${targetPaper.paperType as "objective"}`)
                      : t("types.objective"),
                  })
                : t("documentContentTypeHint")}
            </p>
          </div>
          {conflicts.length ? (
            <div className={styles.notice} data-testid="guided-paper-conflict">
              <p>{t("paperContextConflict", { fields: conflicts.map((field) => t(`conflictFields.${field}` as "conflictFields.subject")).join(", ") })}</p>
              <label>
                <input
                  type="checkbox"
                  checked={acknowledgeConflict}
                  onChange={(event) => setAcknowledgeConflict(event.target.checked)}
                />{" "}
                {t("acknowledgePaperConflict")}
              </label>
            </div>
          ) : null}
        </div>
      ) : null}

      {step === 2 ? (
        <div className={styles.grid}>
          <div className={styles.modeCards} role="radiogroup" aria-label={t("documentMode")}>
            <button
              type="button"
              className={styles.modeCard}
              role="radio"
              aria-checked={active.mode === "combined"}
              data-selected={active.mode === "combined" || undefined}
              onClick={() => updateActive({ mode: "combined" })}
            >
              <strong>{t("oneDocument")}</strong>
              <span>{t("oneDocumentHint")}</span>
            </button>
            <button
              type="button"
              className={styles.modeCard}
              role="radio"
              aria-checked={active.mode === "separate"}
              data-selected={active.mode === "separate" || undefined}
              onClick={() => updateActive({ mode: "separate" })}
            >
              <strong>{t("twoDocuments")}</strong>
              <span>{t("twoDocumentsHint")}</span>
            </button>
          </div>

          <div className={cn(styles.grid, active.mode === "separate" ? styles.gridTwo : undefined)}>
            {activeSlots.map((kind) => {
              const slot = active.slots[kind];
              const inputKey = `${active.id}-${kind}`;
              return (
                <div key={kind} className={cn(styles.slot, slot.status === "ready" && styles.slotReady)}>
                  <div className={styles.slotHead}>
                    <h3 className={styles.slotTitle}>{t(`slots.${kind}` as "slots.questions")}</h3>
                    {slot.status === "ready" ? (
                      <span className={styles.ready}>
                        <Check size={14} aria-hidden="true" /> {t("ready")}
                      </span>
                    ) : null}
                  </div>
                  {slot.file ? (
                    <>
                      <p className={styles.fileName}>{slot.file.name}</p>
                      <p className={styles.fileMeta}>
                        {formatBytes(slot.file.size)}
                        {slot.errorCode ? ` · ${tErrors(slot.errorCode as "permission")}` : null}
                        {slot.status === "uploading" || slot.status === "extracting"
                          ? ` · ${t(`status.${slot.status}` as "status.uploading")}`
                          : null}
                      </p>
                    </>
                  ) : (
                    <p className={styles.fileMeta}>{t("noFile")}</p>
                  )}
                  {slot.errorCode === "file_too_large" ? <p className={styles.notice}>{t("oversizedHint")}</p> : null}
                  <div className={styles.slotActions}>
                    <input
                      ref={(node) => {
                        fileInputs.current[inputKey] = node;
                      }}
                      type="file"
                      className={styles.srOnly}
                      accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      onChange={(event) => {
                        assignFile(kind, event.target.files?.[0] ?? null);
                        event.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      className={common.buttonSecondary}
                      disabled={interactionLocked}
                      onClick={() => fileInputs.current[inputKey]?.click()}
                    >
                      <FileUp size={14} aria-hidden="true" />
                      {slot.file ? t("replace") : t("chooseFile")}
                    </button>
                    {slot.file ? (
                      <button type="button" className={common.buttonQuiet} disabled={interactionLocked} onClick={() => assignFile(kind, null)}>
                        <X size={14} aria-hidden="true" />
                        {t("remove")}
                      </button>
                    ) : null}
                    {slot.status === "failed" && slot.file && slot.errorCode !== "file_too_large" ? (
                      <button
                        type="button"
                        className={common.buttonQuiet}
                        disabled={interactionLocked}
                        onClick={() => {
                          setError(null);
                          setFailureDetail(null);
                          setSlot(kind, { ...slot, status: "ready", errorCode: null, batchId: null });
                        }}
                      >
                        {t("retry")}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <p className={styles.fileMeta}>{t("limitsHint")}</p>

          {mixedNames.length ? (
            <div className={styles.notice}>
              <p>{t("mixedCompilation")}</p>
              <label>
                <input
                  type="checkbox"
                  checked={active.mixedAcknowledged}
                  onChange={(event) => updateActive({ mixedAcknowledged: event.target.checked })}
                />{" "}
                {t("mixedAcknowledge")}
              </label>
            </div>
          ) : null}

          <div className={styles.notice}>
            <label>
              <input
                type="checkbox"
                checked={forceNewImport}
                onChange={(event) => setForceNewImport(event.target.checked)}
                data-testid="guided-force-new-import"
              />{" "}
              {t("forceSeparateImport")}
            </label>
            <p className={styles.fileMeta}>{t("forceSeparateImportHint")}</p>
          </div>

          <button
            type="button"
            className={common.buttonQuiet}
            disabled={interactionLocked}
            onClick={() => {
              const next = {
                ...emptyPaper(),
                country: active.country,
                subjectId: active.subjectId,
                exam: active.exam,
                year: active.year,
                session: active.session,
              };
              setPapers((current) => [...current, next]);
              setActivePaperId(next.id);
              setStep(1);
            }}
          >
            <Plus size={14} aria-hidden="true" /> {t("addAnotherPaper")}
          </button>
        </div>
      ) : null}

      {recoveryBatchId ? (
        <div className={styles.notice} role="status" data-testid="guided-import-recovery">
          <p className={styles.fileName}>{t("reviewReadyTitle")}</p>
          <p className={styles.fileMeta}>{failureDetail || t("reviewReadyBody")}</p>
          <div className={styles.slotActions}>
            <button
              type="button"
              className={common.button}
              onClick={continueToReview}
              data-testid="guided-open-review"
            >
              {t("openReview")}
            </button>
            <Link href={`${adminRoutes.questions}/import`} className={common.buttonSecondary} data-testid="guided-view-imports">
              {t("viewActiveImports")}
            </Link>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className={styles.notice} role="alert">
          <p>{tErrors(error as "permission")}</p>
          {failureDetail ? <p className={styles.fileMeta}>{failureDetail}</p> : null}
          {!recoveryBatchId ? (
            <div className={styles.slotActions}>
              <Link href={`${adminRoutes.questions}/import`} className={common.buttonSecondary}>
                {t("viewActiveImports")}
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={styles.footer}>
        {step === 2 ? (
          <button type="button" className={common.buttonSecondary} disabled={interactionLocked} onClick={() => setStep(1)}>
            <ArrowLeft size={14} aria-hidden="true" /> {t("back")}
          </button>
        ) : (
          <span />
        )}
        <div className={styles.footerRight}>
          {step === 1 ? (
            <button type="button" className={common.button} disabled={!detailsReady} onClick={() => setStep(2)}>
              {t("continueDocuments")} <ArrowRight size={14} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className={common.button}
              disabled={interactionLocked || !docsReady || mixedBlocked}
              aria-busy={pending || undefined}
              onClick={continueToReview}
            >
              {pending ? t("uploading") : t("continueReview")} <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={publishedDuplicatePrompt != null}
        title={tImport("duplicatePublishedPaperTitle")}
        cancelLabel={tImport("duplicatePublishedPaperDismiss")}
        confirmLabel={tImport("duplicatePublishedPaperView")}
        onCancel={() => setPublishedDuplicatePrompt(null)}
        onConfirm={() => {
          const paperId = publishedDuplicatePrompt?.published.paperId;
          setPublishedDuplicatePrompt(null);
          if (paperId) router.push(`${adminRoutes.examPapers}/${paperId}`);
        }}
        alternative={{
          label: tImport("duplicatePublishedPaperDismiss"),
          testId: "import-published-duplicate-dismiss",
          onSelect: () => {
            if (publishedDuplicatePrompt) clearPaperSlot(publishedDuplicatePrompt.paperId, publishedDuplicatePrompt.slot);
            setPublishedDuplicatePrompt(null);
          },
        }}
        testId="import-published-duplicate-dialog"
        confirmTestId="import-published-duplicate-view"
      >
        {publishedDuplicatePrompt ? (
          <p className={styles.fileName}>
            {tImport("duplicatePublishedPaperBody", {
              filename: publishedDuplicatePrompt.published.sourceFilename,
              paper: publishedDuplicatePrompt.published.paperTitle,
            })}
          </p>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={duplicatePrompt != null}
        title={tImport("duplicateUploadTitle")}
        cancelLabel={tImport("duplicateUploadCancel")}
        confirmLabel={tImport("duplicateUploadOpen")}
        onCancel={() => setDuplicatePrompt(null)}
        onConfirm={() => {
          const batchId = duplicatePrompt?.existing.batchId;
          setDuplicatePrompt(null);
          if (batchId) router.push(`${adminRoutes.questions}/import/${batchId}`);
        }}
        alternative={{
          label: tImport("duplicateUploadChooseOther"),
          testId: "import-duplicate-choose-other",
          onSelect: () => {
            if (duplicatePrompt) clearPaperSlot(duplicatePrompt.paperId, duplicatePrompt.slot);
            setDuplicatePrompt(null);
          },
        }}
        testId="import-duplicate-dialog"
        confirmTestId="import-duplicate-open"
      >
        {duplicatePrompt ? (
          <>
            <p className={styles.fileName}>
              {tImport("duplicateUploadBody", {
                name: duplicatePrompt.existing.sourceFilename,
                date: formatImportDate(duplicatePrompt.existing.createdAt, locale),
              })}
            </p>
            <p className={styles.fileMeta}>
              {tImport("duplicateUploadProgress", duplicatePrompt.existing.progress)}
            </p>
          </>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
