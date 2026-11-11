"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, FileText, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { ActionMenu, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { useUnsavedChanges } from "@/components/admin/content/use-unsaved-changes";
import { PublisherField } from "@/components/admin/tutor/publisher-field";
import { tutorSubjectSearchAliases } from "@/lib/tutor/knowledge/subject-search.ts";
import { TutorPdfCompare } from "@/components/admin/tutor/tutor-pdf-compare";
import { TutorConfirmedBlankPdfPage, TutorUnresolvedPdfPage } from "@/components/admin/tutor/tutor-unresolved-pdf-page";
import { TutorReplaceFile } from "@/components/admin/tutor/tutor-stage-form";
import { Button } from "@/components/ui/button";
import { COUNTRIES } from "@/lib/constants/countries";
import { displayCountryName } from "@/i18n/display";
import {
  confirmTutorPdfBlankPageAction,
  confirmTutorWorkspaceMetadataAction,
  extractTutorCurriculumRangeAction,
  listTutorCurriculumOriginalsAction,
  previewTutorDeskAction,
  readTutorDeskVersionAction,
  readTutorDocumentPageReviewAction,
  saveTutorSourceDeskAction,
  saveTutorWorkspaceAction,
} from "@/lib/admin/tutor-desk-actions";
import {
  tutorJumpTarget,
  tutorReviewTimeline,
} from "@/lib/tutor/knowledge/review-pages.ts";
import {
  approveTutorKnowledgeVersionAction,
  withdrawTutorCurriculumDocumentAction,
  withdrawTutorKnowledgeVersionAction,
} from "@/lib/admin/tutor-knowledge-actions";
import {
  canApproveDisplayed,
  canStartCorrection,
  deskFieldsDirty,
  nextDeskStep,
  onTutorStale,
  revisionForSave,
  tutorApprovalGaps,
  tutorRequiredMarks,
  tutorSavePlan,
  tutorSavedSearchScope,
  tutorSearchView,
  tutorSectionRemoval,
  tutorSourceAttribution,
  type TutorDeskFields,
  type TutorDeskSnapshot,
  type TutorDeskStatus,
  type TutorFieldIssue,
} from "@/lib/tutor/knowledge/desk-state.ts";
import { summarizeTutorApprovalConflicts } from "@/lib/tutor/knowledge/document-approve.ts";
import type { TutorApprovalConflict } from "@/lib/tutor/knowledge/types.ts";
import { parseIncompleteExtractionNote } from "@/lib/tutor/knowledge/bulk-import.ts";
import {
  curriculumExtractionBatches,
  curriculumExtractionComplete,
  curriculumExtractionGaps,
  tutorSectionOutsideAuthorizedPages,
  type TutorCurriculumContinuation,
} from "@/lib/tutor/knowledge/curriculum-range.ts";
import type { TutorDocumentSummary } from "@/lib/tutor/knowledge/document-approve.ts";
import { TUTOR_MAX_CURRICULUM_PAGES, TUTOR_MIN_REASON_CHARS } from "@/lib/tutor/knowledge/limits.ts";
import type { TutorDeskPreview } from "@/lib/tutor/knowledge/preview.ts";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LANGUAGE_OPTIONS, TUTOR_LEVEL_OPTIONS } from "@/lib/tutor/knowledge/scope-options.ts";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";

type LocalSection = { key: string; added: boolean; sectionLabel: string; pageStart: string; pageEnd: string; bodyText: string };
type SearchNote = "query" | "scope" | "searching" | "none" | "nomatch" | "hits" | "failed" | null;

export type TutorDeskApi = {
  save: (input: unknown, originalId: string | null) => Promise<{ status: "ok"; sourceId: string; versionId: string; versionNumber: number; contentSha256: string; linked: boolean } | { status: "error"; code: string; linked?: boolean; workspaceRevision?: string }>;
  saveWorkspace: (input: unknown) => Promise<{ status: "ok"; contentSha256: string } | { status: "error"; code: string }>;
  approve: (
    versionId: string,
    revision: string,
    options?: {
      sourceId?: string | null;
      curriculumFileId?: string | null;
      acknowledgedRevision?: string | null;
    },
  ) => Promise<
    | { status: "ok"; contentSha256: string; versionId?: string; versionNumber?: number }
    | {
        status: "error";
        code: string;
        outcome?: string;
        versionId?: string;
        contentSha256?: string;
        preparedScope?: { sectionCount: number | null; pageStart: number | null; pageEnd: number | null } | null;
        conflicts?: TutorApprovalConflict[];
      }
  >;
  withdraw: (versionId: string, reason: string) => Promise<{ status: "ok" } | { status: "error"; code: string }>;
  loadLatest: (versionId: string, original: TutorDeskSnapshot["original"]) => Promise<{ status: "ok"; model: TutorDeskSnapshot } | { status: "error"; code: string }>;
  preview: (input: unknown) => Promise<{ status: "ok"; preview: TutorDeskPreview; approvedCount: number } | { status: "error"; code: string }>;
};

const FIELD_IDS: Record<TutorFieldIssue, string> = {
  title: "tutor-title",
  pages: "tutor-start-0",
  section: "tutor-body-0",
  subject: "tutor-subject",
  kind: "tutor-kind",
  country: "tutor-country",
  curriculum: "tutor-curriculum",
  level: "tutor-level",
  language: "tutor-language",
  attribution: "tutor-provenance",
};

const realApi: TutorDeskApi = {
  save: saveTutorSourceDeskAction,
  saveWorkspace: saveTutorWorkspaceAction,
  approve: async (versionId, revision, options) => {
    const result = await approveTutorKnowledgeVersionAction(versionId, revision, options);
    return result.status === "ok"
      ? {
        status: "ok",
        contentSha256: result.contentSha256,
        versionId: result.versionId,
        versionNumber: result.versionNumber,
      }
      : {
        status: "error" as const,
        code: result.code,
        outcome: result.outcome,
        versionId: result.versionId,
        contentSha256: result.contentSha256,
        preparedScope: result.preparedScope,
        conflicts: result.conflicts,
      };
  },
  withdraw: async (versionId, reason) => {
    const result = await withdrawTutorKnowledgeVersionAction(versionId, reason);
    return result.status === "ok" ? { status: "ok" } : result;
  },
  loadLatest: readTutorDeskVersionAction,
  preview: async (input) => {
    const result = await previewTutorDeskAction(input);
    return result.status === "ok" ? { status: "ok", preview: result.preview, approvedCount: result.approvedCount } : result;
  },
};

function locals(sections: TutorDeskSnapshot["sections"], previous: LocalSection[] = []): LocalSection[] {
  return sections.map((section, index) => ({
    key: previous[index]?.key ?? `section-${index}`,
    added: previous[index]?.added ?? false,
    sectionLabel: section.sectionLabel,
    pageStart: section.pageStart === null ? "" : String(section.pageStart),
    pageEnd: section.pageEnd === null ? "" : String(section.pageEnd),
    bodyText: section.bodyText,
  }));
}

function pageNumber(value: string) {
  if (value.trim() === "") return null;
  if (!/^\d+$/.test(value.trim())) return "bad" as const;
  const parsed = Number(value);
  if (parsed < 1 || parsed > 9999) return "bad" as const;
  return parsed;
}

function sectionProblem(section: LocalSection, kind: "section" | "pages") {
  const start = pageNumber(section.pageStart);
  const end = pageNumber(section.pageEnd);
  if (kind === "pages") {
    return start === "bad" || end === "bad" || (start === null) !== (end === null) || (typeof start === "number" && typeof end === "number" && end < start);
  }
  const label = section.sectionLabel.trim();
  const body = section.bodyText.trim();
  return label.length < 1 || label.length > 120 || body.length < 1 || body.length > 8000;
}

function clip(value: string) {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > 140 ? `${flat.slice(0, 137)}…` : flat;
}

const BANNER_ERRORS = new Set(["forbidden", "approved_exists", "immutable", "not_found", "busy", "stale", "unavailable", "generic", "protected", "linked", "review", "outside", "incomplete"]);
const FIELD_ERRORS = new Set<TutorFieldIssue>(["title", "pages", "section", "subject", "kind", "country", "curriculum", "level", "language", "attribution"]);

export function TutorSourceEditor({
  initial,
  subjects,
  canEdit,
  canPublish,
  basePath,
  pageKind = "text",
  extractionNotes = [],
  pdfPagePath,
  continuation = null,
  documentSummary = null,
  initialEmptyPages = [],
  initialBlankPages = [],
  extractHref,
  api = realApi,
  confirmBlankPage = confirmTutorPdfBlankPageAction,
  readPageReview = readTutorDocumentPageReviewAction,
}: {
  initial: TutorDeskSnapshot;
  subjects: { id: string; name: string; isActive?: boolean }[];
  canEdit: boolean;
  canPublish: boolean;
  basePath: string;
  pageKind?: "text" | "pdf";
  extractionNotes?: readonly string[];
  pdfPagePath?: string;
  continuation?: TutorCurriculumContinuation | null;
  /** Same document badge / coverage counts as the sources list. */
  documentSummary?: TutorDocumentSummary | null;
  /** Unresolved empty:N pages from document scope (not only the open fragment). */
  initialEmptyPages?: readonly number[];
  /** Visually confirmed blank pages for this curriculum file. */
  initialBlankPages?: readonly number[];
  extractHref?: string;
  api?: TutorDeskApi;
  confirmBlankPage?: typeof confirmTutorPdfBlankPageAction;
  readPageReview?: typeof readTutorDocumentPageReviewAction;
}) {
  const t = useTranslations("admin.tutorSources");
  const locale = useLocale();
  const router = useRouter();
  const [model, setModel] = useState(initial);
  const [sections, setSections] = useState(() => locals(initial.sections));
  const [fields, setFields] = useState(() => fieldState(initial));
  const [baseline, setBaseline] = useState(() => snapshotFields(initial, locals(initial.sections)));
  const [reason, setReason] = useState("");
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState<TutorDeskPreview | null>(null);
  const [searchNote, setSearchNote] = useState<SearchNote>(null);
  const [searching, setSearching] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [removeKey, setRemoveKey] = useState<string | null>(null);
  const sectionSerial = useRef(0);
  const [message, setMessage] = useState<string | null>(null);
  const [messageTone, setMessageTone] = useState<"ok" | "error">("ok");
  const [issues, setIssues] = useState<TutorFieldIssue[]>([]);
  const noteIncomplete = parseIncompleteExtractionNote(extractionNotes);
  const documentExtractedComplete = Boolean(
    continuation && curriculumExtractionComplete(continuation.pageCount, continuation.ranges),
  );
  const documentGaps = continuation
    ? curriculumExtractionGaps(continuation.pageCount, continuation.ranges)
    : [];
  // Prefer document-level coverage over a single original's incomplete note.
  const incompleteScope = documentExtractedComplete
    ? null
    : (documentGaps[0] ?? noteIncomplete);
  const [acceptedPartialExtraction, setAcceptedPartialExtraction] = useState(false);
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [step, setStep] = useState<"document" | "review">(initial.status === "staged" && !initial.loadedRevision && pageKind !== "pdf" ? "document" : "review");
  const [openSection, setOpenSection] = useState<string | null>(null);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [preparedReview, setPreparedReview] = useState<{
    versionId: string;
    contentSha256: string;
    scope: { sectionCount: number | null; pageStart: number | null; pageEnd: number | null } | null;
    acknowledged: boolean;
  } | null>(null);
  const [approvalConflicts, setApprovalConflicts] = useState<TutorApprovalConflict[]>([]);
  const [editingApproved, setEditingApproved] = useState(false);
  const [pageJump, setPageJump] = useState("");
  const [extractingAll, setExtractingAll] = useState(false);
  const [confirmingBlankPage, setConfirmingBlankPage] = useState<number | null>(null);
  const [confirmedBlankPages, setConfirmedBlankPages] = useState<number[]>(() => [...initialBlankPages]);
  const [unresolvedEmptyPages, setUnresolvedEmptyPages] = useState<number[]>(() => {
    const fromNotes = extractionNotes
      .filter((note) => note.startsWith("empty:"))
      .map((note) => Number(note.slice("empty:".length)))
      .filter((page) => Number.isInteger(page) && page > 0);
    return [...new Set([...initialEmptyPages, ...fromNotes])].filter((page) => !initialBlankPages.includes(page)).sort((a, b) => a - b);
  });
  const [summary, setSummary] = useState<TutorDocumentSummary | null>(() => {
    if (!documentSummary) return null;
    const blank = Math.max(documentSummary.blankCount, initialBlankPages.length);
    return {
      ...documentSummary,
      blankCount: blank,
      awaitingCount: Math.max(0, documentSummary.extractedCount - documentSummary.approvedCount - blank),
    };
  });
  const [unreviewedFragments, setUnreviewedFragments] = useState<{
    originalId: string;
    rangeStart: number | null;
    rangeEnd: number | null;
    documentTitle: string | null;
    workspaceContentSha256: string | null;
  }[]>([]);
  const [confirmingMetadataId, setConfirmingMetadataId] = useState<string | null>(null);
  const [metadataConfirmedLocal, setMetadataConfirmedLocal] = useState(model.extractionReviewed);
  const approveGeneration = useRef(0);

  function coverageAwaiting(extracted: number, approved: number, blank: number) {
    return Math.max(0, extracted - approved - blank);
  }

  function mapUnreviewedFragments(originals: {
    originalId: string;
    rangeStart: number | null;
    rangeEnd: number | null;
    documentTitle: string | null;
    workspaceContentSha256: string | null;
    linked: boolean;
    workspaceSaved: boolean;
    extractionReviewed: boolean;
  }[]) {
    return originals
      .filter((row) => !row.linked && row.workspaceSaved && !row.extractionReviewed)
      .map((row) => ({
        originalId: row.originalId,
        rangeStart: row.rangeStart,
        rangeEnd: row.rangeEnd,
        documentTitle: row.documentTitle,
        workspaceContentSha256: row.workspaceContentSha256,
      }));
  }

  async function refreshUnreviewedFragments(fileId: string) {
    const originals = await listTutorCurriculumOriginalsAction(fileId);
    if (originals.status !== "ok") return;
    setUnreviewedFragments(mapUnreviewedFragments(originals.originals));
  }

  useEffect(() => {
    const fileId = continuation?.fileId;
    if (!fileId) return;
    let cancelled = false;
    void (async () => {
      const [review, originals] = await Promise.all([
        readPageReview(fileId),
        listTutorCurriculumOriginalsAction(fileId),
      ]);
      if (cancelled) return;
      if (review.status === "ok") {
        setUnresolvedEmptyPages(review.emptyPages);
        setConfirmedBlankPages(review.blankPages);
        setSummary((current) => current
          ? {
            ...current,
            blankCount: review.blankPages.length,
            awaitingCount: coverageAwaiting(current.extractedCount, current.approvedCount, review.blankPages.length),
          }
          : current);
      }
      if (originals.status === "ok") {
        setUnreviewedFragments(mapUnreviewedFragments(originals.originals));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [continuation?.fileId, readPageReview]);

  const reviewSectionRefs = useMemo(
    () => sections.map((section) => {
      const start = pageNumber(section.pageStart);
      const end = pageNumber(section.pageEnd);
      return {
        key: section.key,
        pageStart: typeof start === "number" ? start : null,
        pageEnd: typeof end === "number" ? end : null,
      };
    }),
    [sections],
  );
  const reviewTimeline = useMemo(
    () => tutorReviewTimeline(reviewSectionRefs, unresolvedEmptyPages, confirmedBlankPages),
    [reviewSectionRefs, unresolvedEmptyPages, confirmedBlankPages],
  );
  const curriculumPdfPagePath = continuation?.fileId
    ? `/api/admin/tutor-curriculum-pdf-page/${continuation.fileId}`
    : null;
  const canExtractAll = Boolean(
    continuation
    && continuation.pageCount <= TUTOR_MAX_CURRICULUM_PAGES
    && !documentExtractedComplete
    && curriculumExtractionBatches(continuation.pageCount, continuation.ranges).length > 0,
  );
  const locked = model.sourceId !== null;
  const readOnly = !canEdit
    || model.status === "withdrawn"
    || (model.status === "approved" && !editingApproved);
  const current = snapshotFields(model, sections, fields);
  const dirty = deskFieldsDirty(baseline, current);
  const openNeedsMetadataConfirm = Boolean(
    model.original
    && !model.sourceId
    && !metadataConfirmedLocal
    && !model.extractionReviewed,
  );
  const hasUnreviewedFragments = unreviewedFragments.length > 0;
  const metadataConfirmPending = openNeedsMetadataConfirm || hasUnreviewedFragments;
  const saveEnabled = dirty || openNeedsMetadataConfirm;
  const displayBlankCount = summary
    ? Math.max(summary.blankCount, confirmedBlankPages.length)
    : confirmedBlankPages.length;
  const displayAwaitingCount = summary
    ? coverageAwaiting(summary.extractedCount, summary.approvedCount, displayBlankCount)
    : 0;
  const approveReady = canApproveDisplayed({ status: model.status, dirty, loadedRevision: model.loadedRevision })
    && !metadataConfirmPending;
  const leaveGuard = useUnsavedChanges(dirty && canEdit, t("unsaved"), {
    title: t("unsavedStatus"),
    stay: t("stay"),
    discard: t("discard"),
  });

  function errorText(code: string) {
    if (FIELD_ERRORS.has(code as TutorFieldIssue)) return t(`fields.${code}` as "fields.title");
    return t(BANNER_ERRORS.has(code) ? (`errors.${code}` as "errors.generic") : "errors.generic");
  }

  async function extractAllRemaining() {
    if (!continuation || extractingAll || documentExtractedComplete) return;
    setExtractingAll(true);
    let ranges = [...continuation.ranges];
    const batches = curriculumExtractionBatches(continuation.pageCount, ranges);
    for (const range of batches) {
      const result = await extractTutorCurriculumRangeAction(
        continuation.fileId,
        range.start,
        range.end,
        model.sourceId,
      );
      if (result.status !== "ok") break;
      ranges = [...ranges, { start: range.start, end: range.end }];
    }
    setExtractingAll(false);
    router.refresh();
  }

  function showIssues(next: TutorFieldIssue[]) {
    setIssues(next);
    setMessage(null);
    const first = next[0];
    if (!first) return;
    let id = FIELD_IDS[first];
    if (first === "section" || first === "pages") {
      const index = sections.findIndex((section) => sectionProblem(section, first));
      setStep("review");
      if (index >= 0) setOpenSection(sections[index]?.key ?? null);
      if (index < 0) id = "tutor-add-section";
      else if (first === "pages") id = `tutor-start-${index}`;
      else id = sections[index]?.sectionLabel.trim() ? `tutor-body-${index}` : `tutor-label-${index}`;
    } else {
      setStep("document");
    }
    window.setTimeout(() => document.getElementById(id)?.focus(), 0);
  }

  function holdStale() {
    const decision = onTutorStale();
    if (decision.retryApproval) return;
    setStale(decision.offerLoadLatest);
    setMessageTone("error");
    setMessage(t("staleBody"));
  }

  async function save(status: TutorDeskStatus, pendingKey = "save") {
    if (pending) return false;
    const parsed = sections.map((section) => ({
      sectionLabel: section.sectionLabel,
      pageStart: pageNumber(section.pageStart),
      pageEnd: pageNumber(section.pageEnd),
      bodyText: section.bodyText,
    }));
    // Source drafts: document coverage. Workspace / unlinked originals: fragment-strict.
    const coverageMode = model.sourceId ? "document" : "fragment";
    if (parsed.some((section) => tutorSectionOutsideAuthorizedPages(continuation, section, coverageMode))) {
      setStep("review");
      setMessageTone("error");
      setMessage(t("pageOutside"));
      const index = parsed.findIndex((section) => tutorSectionOutsideAuthorizedPages(continuation, section, coverageMode));
      if (index >= 0) setOpenSection(sections[index]?.key ?? null);
      return false;
    }
    const plan = tutorSavePlan({ sourceId: model.sourceId, ...fields, sections: parsed });
    if (pageKind === "pdf" && model.original !== null && model.sourceId === null && step !== "review" && plan.route === "source") {
      setStep("review");
      return true;
    }
    const route = plan.route;
    if (route === "invalid") {
      showIssues(plan.issues);
      return false;
    }
    setIssues([]);
    setPending(pendingKey);
    if (route === "workspace") {
      const stored = await api.saveWorkspace({
        originalId: model.original?.id ?? null,
        ...fields,
        sections: parsed,
        expectedRevision: model.loadedRevision,
      });
      setPending(null);
      if (stored.status === "error") {
        if (nextDeskStep(stored.code) === "hold") holdStale();
        else {
          setMessageTone("error");
          setMessage(errorText(stored.code));
        }
        return false;
      }
      const next = {
        ...model,
        ...fields,
        status: "staged" as const,
        extractionReviewed: true,
        loadedRevision: stored.contentSha256,
        sections: parsed.map((section) => ({
          sectionLabel: section.sectionLabel,
          pageStart: section.pageStart as number | null,
          pageEnd: section.pageEnd as number | null,
          bodyText: section.bodyText,
        })),
      };
      setModel(next);
      setBaseline(snapshotFields(next, locals(next.sections)));
      setIssues(plan.issues);
      setMessageTone("ok");
      setMessage(t("savedBlocked", { details: plan.issues.map((issue) => t(`fields.${issue}` as "fields.title")).join(" ") }));
      return true;
    }
    const attribution = tutorSourceAttribution(fields.provenanceLabel, fields.sourceUri);
    const result = await api.save(
      {
        sourceId: model.sourceId,
        ...fields,
        provenanceLabel: attribution?.provenanceLabel ?? fields.provenanceLabel,
        provenanceNote: fields.provenanceNote || null,
        sourceUri: attribution?.sourceUri ?? null,
        sections: parsed,
        expectedRevision: model.sourceId ? revisionForSave(status, model.loadedRevision) : model.loadedRevision,
        acceptedPartialExtraction: incompleteScope ? acceptedPartialExtraction : false,
      },
      model.original?.id ?? null,
    );
    setPending(null);
    if (result.status === "error") {
      const keptRevision = typeof result.workspaceRevision === "string" && /^[a-f0-9]{64}$/.test(result.workspaceRevision) ? result.workspaceRevision : null;
      if (keptRevision) {
        const kept = {
          ...model,
          ...fields,
          status: "staged" as const,
          extractionReviewed: true,
          loadedRevision: keptRevision,
          sections: parsed.map((section) => ({
            sectionLabel: section.sectionLabel,
            pageStart: section.pageStart as number | null,
            pageEnd: section.pageEnd as number | null,
            bodyText: section.bodyText,
          })),
        };
        setModel(kept);
        setBaseline(snapshotFields(kept, locals(kept.sections)));
      }
      const mapped = result.code === "provenance" || result.code === "uri" ? "attribution" : result.code === "sections" ? "section" : result.code;
      if (nextDeskStep(result.code) === "hold") holdStale();
      else if (FIELD_ERRORS.has(mapped as TutorFieldIssue)) showIssues([mapped as TutorFieldIssue]);
      else {
        setMessageTone("error");
        setMessage(errorText(result.code));
      }
      return false;
    }
    const next = {
      ...model,
      ...fields,
      sourceId: result.sourceId,
      versionId: result.versionId,
      versionNumber: result.versionNumber,
      status: "draft" as const,
      loadedRevision: result.contentSha256,
      approvedNumber: status === "approved" ? model.versionNumber : model.approvedNumber,
      sections: parsed.map((section) => ({
        sectionLabel: section.sectionLabel,
        pageStart: section.pageStart as number | null,
        pageEnd: section.pageEnd as number | null,
        bodyText: section.bodyText,
      })),
    };
    setModel(next);
    setBaseline(snapshotFields(next, locals(next.sections)));
    setStale(false);
    setIssues([]);
    setMessageTone("ok");
    setMessage(result.linked || !model.original ? t("saved") : t("savedUnlinked"));
    if (api === realApi && model.original && !model.sourceId) router.replace(`${basePath}/${result.sourceId}`);
    return true;
  }

  async function saveAndContinue() {
    const saved = await save(model.status, "continue");
    if (saved) setStep("review");
  }

  async function approve() {
    if (pending || model.status === "approved" || !model.versionId || !approveReady || !model.loadedRevision || approvalGaps.length > 0) return;
    if (preparedReview && !preparedReview.acknowledged) {
      setMessageTone("ok");
      setMessage(t("preparedRevisionNeedAck"));
      return;
    }
    const revision = preparedReview?.contentSha256 ?? model.loadedRevision;
    const versionId = preparedReview?.versionId ?? model.versionId;
    const generation = ++approveGeneration.current;
    setPending("approve");
    const result = await api.approve(versionId, revision, {
      sourceId: model.sourceId,
      curriculumFileId: continuation?.fileId ?? null,
      acknowledgedRevision: preparedReview?.acknowledged ? preparedReview.contentSha256 : null,
    });
    if (generation !== approveGeneration.current) {
      setPending(null);
      return;
    }
    setPending(null);
    if (result.status === "error") {
      if (result.outcome === "revision_changed" && result.contentSha256 && result.versionId) {
        setApprovalConflicts([]);
        setPreparedReview({
          versionId: result.versionId,
          contentSha256: result.contentSha256,
          scope: result.preparedScope ?? null,
          acknowledged: false,
        });
        setModel({
          ...model,
          versionId: result.versionId,
          loadedRevision: result.contentSha256,
        });
        setMessageTone("ok");
        setMessage(t("preparedRevisionChanged"));
        return;
      }
      if (result.code === "review" || result.outcome === "needs_review" || result.outcome === "incomplete_prepare") {
        setPreparedReview(null);
        setApprovalConflicts(result.conflicts ?? []);
        setMessageTone("error");
        if ((result.conflicts?.length ?? 0) > 0) {
          setMessage(t("bulk.errors.needsReview"));
          return;
        }
        if (result.outcome === "incomplete_prepare") {
          setMessage(t("preparedIncompleteBlock"));
          return;
        }
        setStep("document");
        setMessage(t("metadataConfirmRequired"));
        if (continuation?.fileId) void refreshUnreviewedFragments(continuation.fileId);
        return;
      }
      if (nextDeskStep(result.code) === "hold") holdStale();
      else {
        setApprovalConflicts([]);
        setMessageTone("error");
        setMessage(errorText(result.code));
      }
      return;
    }
    setPreparedReview(null);
    setApprovalConflicts([]);
    setStale(false);
    // Return to the sources list with a visible success notice and fresh status.
    router.push(`${basePath}?approved=1`);
    router.refresh();
  }

  async function withdraw() {
    if (!model.versionId || pending === "withdraw") return;
    if (dirty) {
      setWithdrawError(t("withdrawUnsaved"));
      return;
    }
    if (reason.trim().length < TUTOR_MIN_REASON_CHARS) {
      setWithdrawError(t("errors.invalid"));
      return;
    }
    setPending("withdraw");
    setWithdrawError(null);
    const result = continuation?.fileId && (model.status === "approved" || Boolean(model.approvedNumber))
      ? await withdrawTutorCurriculumDocumentAction(continuation.fileId, reason)
      : await api.withdraw(model.versionId, reason);
    setPending(null);
    if (result.status === "error") {
      setWithdrawError(errorText(result.code));
      setMessageTone("error");
      setMessage(errorText(result.code));
      return;
    }
    setWithdrawOpen(false);
    setReason("");
    setModel({ ...model, status: "withdrawn" });
    setMessageTone("ok");
    setMessage(t("withdrawnBody"));
  }

  async function loadLatest() {
    if (!model.versionId) return;
    setPending("load");
    const result = await api.loadLatest(model.versionId, model.original);
    setPending(null);
    if (result.status === "error") {
      setMessageTone("error");
      setMessage(errorText(result.code));
      return;
    }
    setModel(result.model);
    setFields(fieldState(result.model));
    setSections(locals(result.model.sections));
    setBaseline(snapshotFields(result.model, locals(result.model.sections)));
    setStale(false);
    setMessageTone("ok");
    setMessage(t("loaded"));
  }

  async function runPreview() {
    if (searching) return;
    setSearchOpen(true);
    const scope = tutorSavedSearchScope(model);
    if (!query.trim()) {
      setPreview(null);
      setSearchNote("query");
      return;
    }
    if (!scope.ready) {
      setPreview(null);
      setSearchNote("scope");
      return;
    }
    setSearching(true);
    setSearchNote("searching");
    const result = await api.preview({
      countryCode: scope.countryCode,
      curriculumCode: scope.curriculumCode,
      subjectId: scope.subjectId,
      levelCode: scope.levelCode,
      languageCode: scope.languageCode,
      resourceKind: scope.resourceKind,
      versionNumber: null,
      purpose: scope.resourceKind === "syllabus_objective" ? "objectives" : "teaching",
      query,
    });
    setSearching(false);
    if (result.status === "error") {
      setPreview(null);
      setSearchNote("failed");
      return;
    }
    setPreview(result.preview);
    setSearchNote(tutorSearchView({ approvedCount: result.approvedCount, passages: result.preview.passages.length }));
  }

  function requestRemove(section: LocalSection) {
    if (readOnly) return;
    if (tutorSectionRemoval(section) === "immediate") {
      setSections(sections.filter((item) => item.key !== section.key));
      if (openSection === section.key) setOpenSection(null);
      return;
    }
    setRemoveKey(section.key);
  }

  function confirmRemove() {
    if (!removeKey || readOnly) return;
    setSections(sections.filter((item) => item.key !== removeKey));
    if (openSection === removeKey) setOpenSection(null);
    setRemoveKey(null);
  }

  function updateSection(index: number, patch: Partial<LocalSection>) {
    setSections(sections.map((section, item) => (item === index ? { ...section, ...patch } : section)));
  }

  const subjectOptions: AdminSelectOption[] = [
    { value: "", label: t("selectSubject") },
    ...subjects.map((subject) => ({
      value: subject.id,
      label: subject.name,
      tag: subject.isActive === false ? t("subjectInactive") : undefined,
      aliases: tutorSubjectSearchAliases(subject.name),
    })),
  ];
  const kindOptions: AdminSelectOption[] = [
    { value: "", label: t("selectKind") },
    { value: "syllabus_objective", label: t("kind.syllabus") },
    { value: "teaching_explanation", label: t("kind.teaching") },
    { value: "exercise", label: t("kind.exercise") },
    { value: "answer_key", label: t("kind.answer_key") },
    { value: "marking_scheme", label: t("kind.marking_scheme") },
  ];
  const withCurrent = (options: AdminSelectOption[], current: string) => current && !options.some((option) => option.value === current) ? [...options, { value: current, label: current }] : options;
  const countryOptions = withCurrent([{ value: "", label: t("countryUnset") }, ...COUNTRIES.map((country) => ({ value: country.code, label: displayCountryName(country.code, locale) }))], fields.countryCode);
  const curriculumOptions = withCurrent([{ value: "", label: t("selectCurriculum") }, ...TUTOR_CURRICULUM_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))], fields.curriculumCode);
  const levelOptions = withCurrent([{ value: "", label: t("selectLevel") }, ...TUTOR_LEVEL_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))], fields.levelCode);
  const languageOptions = [{ value: "", label: t("selectLanguage") }, ...TUTOR_LANGUAGE_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))];
  const draftSections = sections.map((section) => ({
    sectionLabel: section.sectionLabel,
    pageStart: pageNumber(section.pageStart),
    pageEnd: pageNumber(section.pageEnd),
    bodyText: section.bodyText,
  }));
  const approvalGaps = tutorApprovalGaps({ ...fields, sections: draftSections });
  const issueText = (issue: TutorFieldIssue) => issues.includes(issue) ? t(`fields.${issue}` as "fields.title") : undefined;
  const incompleteSave = model.sourceId === null && approvalGaps.length > 0;
  const marks = tutorRequiredMarks({ sourceUri: fields.sourceUri, provenanceLabel: fields.provenanceLabel });
  const showRequired = !readOnly;
  const continueReady = tutorSavePlan({ sourceId: model.sourceId, ...fields, sections: draftSections }).route !== "invalid";
  const phase = model.status === "approved" ? "approved" : step;
  const subjectName = subjects.find((subject) => subject.id === fields.subjectId)?.name ?? "";
  const kindName = fields.resourceKind === "syllabus_objective"
    ? t("kind.syllabus")
    : fields.resourceKind === "teaching_explanation"
      ? t("kind.teaching")
      : fields.resourceKind === "exercise"
        ? t("kind.exercise")
        : fields.resourceKind === "answer_key"
          ? t("kind.answer_key")
          : fields.resourceKind === "marking_scheme"
            ? t("kind.marking_scheme")
            : "";
  const countryName = fields.countryCode ? displayCountryName(fields.countryCode, locale) : "";
  const curriculumName = fields.curriculumCode ? curriculumOptions.find((option) => option.value === fields.curriculumCode)?.label ?? fields.curriculumCode : "";
  const levelName = fields.levelCode ? levelOptions.find((option) => option.value === fields.levelCode)?.label ?? fields.levelCode : "";
  const languageName = fields.languageCode ? languageOptions.find((option) => option.value === fields.languageCode)?.label ?? fields.languageCode : "";
  const recordStatus = model.status === "approved"
    ? { tone: "approved", text: t("status.approved") }
    : model.status === "withdrawn"
      ? { tone: "withdrawn", text: t("status.withdrawn") }
      : dirty
        ? { tone: "unsaved", text: t("unsavedStatus") }
        : model.loadedRevision
          ? { tone: "draft", text: t("savedDraftStatus") }
          : null;
  const details = (
    <SourceDetails
      fields={fields}
      readOnly={readOnly}
      locked={locked}
      marks={showRequired ? marks : null}
      issueText={issueText}
      subjectOptions={subjectOptions}
      kindOptions={kindOptions}
      countryOptions={countryOptions}
      curriculumOptions={curriculumOptions}
      levelOptions={levelOptions}
      languageOptions={languageOptions}
      onChange={(patch) => {
        const next = { ...fields, ...patch };
        setFields(next);
        if (patch.provenanceLabel !== undefined || patch.sourceUri !== undefined) {
          const gaps = tutorApprovalGaps({ ...next, sections: draftSections });
          if (!gaps.includes("attribution")) setIssues((current) => current.filter((issue) => issue !== "attribution"));
        }
      }}
    />
  );
  const showSave = canEdit && model.status !== "withdrawn" && (model.status !== "approved" || editingApproved);
  const saveReviewed = pageKind === "pdf" && model.original !== null && model.sourceId === null && step === "review" && !incompleteSave;
  const partialNoteOk = !incompleteScope
    || (
      acceptedPartialExtraction
      && /partial|incomplete|pages?\s+[0-9]/i.test(fields.provenanceNote.trim())
    );
  const showApprove = canPublish && approveReady && approvalGaps.length === 0 && model.status === "draft" && partialNoteOk;
  const showContinue = showSave && !showApprove && step === "document" && continueReady && !editingApproved;
  const showCorrection = canEdit && canStartCorrection(model.status) && !editingApproved;
  const saveLabel = editingApproved || (model.approvedNumber && model.status === "draft")
    ? t("saveCorrectionDraft")
    : saveReviewed
      ? t("saveReviewed")
      : t("saveChanges");
  const stickyTone = dirty ? "unsaved" : model.loadedRevision ? "draft" : null;
  const stickyAlert = message ?? (metadataConfirmPending ? t("metadataConfirmRequired") : null);
  const stickyAlertTone = message != null ? messageTone : (metadataConfirmPending ? "error" as const : "ok" as const);

  function jumpToPdfPage() {
    const page = Number(pageJump.trim());
    const target = tutorJumpTarget(page, reviewSectionRefs, unresolvedEmptyPages, confirmedBlankPages);
    if (target.kind === "missing") {
      setMessage(target.reason === "invalid" ? t("jumpToPageInvalid") : t("jumpToPageMissing", { page: pageJump.trim() || "—" }));
      setMessageTone("error");
      return;
    }
    setMessage(null);
    if (target.kind === "section") setOpenSection(target.key);
    window.setTimeout(() => document.getElementById(target.domId)?.scrollIntoView({ block: "start", behavior: "smooth" }), 0);
  }

  async function confirmBlankPageAfterPreview(page: number) {
    if (!continuation?.fileId) return false;
    setConfirmingBlankPage(page);
    setMessage(null);
    setMessageTone("ok");
    const result = await confirmBlankPage(continuation.fileId, page);
    setConfirmingBlankPage(null);
    if (result.status !== "ok") {
      setMessage(t("pdfEmptyConfirmFailed"));
      setMessageTone("error");
      return false;
    }
    setConfirmedBlankPages(result.blankPages);
    setUnresolvedEmptyPages(result.emptyPages);
    setPreparedReview(null);
    setSummary((current) => current
      ? {
        ...current,
        blankCount: result.blankPages.length,
        awaitingCount: coverageAwaiting(current.extractedCount, current.approvedCount, result.blankPages.length),
      }
      : current);
    setMessage(t("pdfEmptyConfirmDone", { page }));
    setMessageTone("ok");
    router.refresh();
    return true;
  }

  async function saveCorrectionOrDraft() {
    if (!saveEnabled) return;
    // Confirm suggested metadata as-is when nothing else changed.
    if (openNeedsMetadataConfirm && !dirty && model.original && !model.sourceId) {
      await confirmOpenMetadata();
      return;
    }
    if (editingApproved || model.status === "approved") {
      const saved = await save("approved");
      if (saved) {
        setEditingApproved(false);
        setMetadataConfirmedLocal(true);
      }
      return;
    }
    const saved = await save(model.status);
    if (saved) setMetadataConfirmedLocal(true);
  }

  async function confirmFragmentMetadata(originalId: string, expectedRevision: string | null) {
    setConfirmingMetadataId(originalId);
    setMessage(null);
    setMessageTone("ok");
    const result = await confirmTutorWorkspaceMetadataAction(originalId, expectedRevision);
    setConfirmingMetadataId(null);
    if (result.status !== "ok") {
      if (nextDeskStep(result.code) === "hold") {
        holdStale();
        if (continuation?.fileId) void refreshUnreviewedFragments(continuation.fileId);
        return;
      }
      setMessageTone("error");
      setMessage(errorText(result.code));
      return;
    }
    setUnreviewedFragments((current) => current.filter((row) => row.originalId !== originalId));
    setPreparedReview(null);
    setMessageTone("ok");
    setMessage(
      result.rangeStart && result.rangeEnd
        ? t("metadataConfirmFragmentDone", { start: result.rangeStart, end: result.rangeEnd })
        : t("metadataConfirmDone"),
    );
  }

  async function confirmOpenMetadata() {
    if (!model.original || model.sourceId) return;
    setConfirmingMetadataId(model.original.id);
    const result = await confirmTutorWorkspaceMetadataAction(model.original.id, model.loadedRevision);
    setConfirmingMetadataId(null);
    if (result.status !== "ok") {
      if (nextDeskStep(result.code) === "hold") {
        holdStale();
        router.refresh();
        return;
      }
      setMessageTone("error");
      setMessage(errorText(result.code));
      return;
    }
    setMetadataConfirmedLocal(true);
    const next = {
      ...model,
      extractionReviewed: true,
      loadedRevision: result.contentSha256 ?? model.loadedRevision,
    };
    setModel(next);
    setBaseline(snapshotFields(next, sections, fields));
    setPreparedReview(null);
    setMessageTone("ok");
    setMessage(t("metadataConfirmDone"));
  }

  return (
    <div className={styles.page}>
      {leaveGuard}
      <div className={styles.stickyBar} role="region" aria-label={t("title")}>
        <Link className={styles.back} href={basePath}>
          <ChevronLeft aria-hidden="true" size={18} />
          {t("backToSources")}
        </Link>
        {stickyTone ? (
          <span className={styles.badge} data-status={stickyTone === "unsaved" ? "unsaved" : "draft"}>
            {stickyTone === "unsaved" ? t("unsavedStatus") : t("savedDraftStatus")}
          </span>
        ) : null}
        <span className={styles.stickyActions}>
          {stickyAlert ? (
            <span
              className={cn(styles.stickyMessage, stickyAlertTone === "error" || stale ? styles.stickyMessageError : styles.stickyMessageOk)}
              role={stickyAlertTone === "error" ? "alert" : "status"}
            >
              {stickyAlert}
            </span>
          ) : null}
          {showSave ? (
            <Button
              variant="brand"
              pending={pending === "save"}
              disabled={pending !== null || !saveEnabled}
              pendingLabel={t("saving")}
              onClick={() => void saveCorrectionOrDraft()}
            >
              {saveLabel}
            </Button>
          ) : null}
          {showApprove ? (
            <Button
              variant="brandOutline"
              pending={pending === "approve"}
              disabled={pending !== null || (preparedReview != null && !preparedReview.acknowledged)}
              pendingLabel={t("approving")}
              onClick={() => void approve()}
            >
              {t("reviewAndApprove")}
            </Button>
          ) : null}
        </span>
      </div>
      <header className={styles.head}>
        <Link className={styles.back} href={basePath}>
          <ChevronLeft aria-hidden="true" size={18} />
          {model.status === "staged" ? t("add") : fields.documentTitle || t("title")}
        </Link>
        <div className={styles.steps} aria-label={t("stepsLabel")}>
          <button type="button" className={styles.step} aria-current={phase === "document" ? "step" : undefined} disabled={model.status === "approved"} onClick={() => setStep("document")}>
            <span className={styles.stepNum}>1</span>
            {t("steps.document")}
          </button>
          <button type="button" className={styles.step} aria-current={phase === "review" ? "step" : undefined} disabled={model.status === "approved"} onClick={() => setStep("review")}>
            <span className={styles.stepNum}>2</span>
            {pageKind === "pdf" ? t("steps.reviewExtracted") : t("steps.review")}
          </button>
          <span className={styles.step} aria-current={phase === "approved" ? "step" : undefined}>
            <span className={styles.stepNum}>3</span>
            {t("steps.approved")}
          </span>
        </div>
      </header>
      {recordStatus ? <p className={styles.badge} data-status={recordStatus.tone}>{recordStatus.text}</p> : null}

      {metadataConfirmPending ? (
        <div className={cn(styles.card, styles.page)} role="region" aria-label={t("metadataConfirmTitle")}>
          <p className={cn(team.status, team.statusError)} role="status">{t("metadataConfirmRequired")}</p>
          <p className={styles.note}>{t("metadataConfirmHelp")}</p>
          {openNeedsMetadataConfirm ? (
            <div className={styles.actions}>
              <Button
                type="button"
                variant="brand"
                pending={confirmingMetadataId === model.original?.id}
                pendingLabel={t("metadataConfirmPending")}
                disabled={confirmingMetadataId !== null || pending !== null}
                onClick={() => void confirmOpenMetadata()}
              >
                {t("metadataConfirmAction")}
              </Button>
            </div>
          ) : null}
          {unreviewedFragments.map((fragment) => (
            <div className={styles.page} key={fragment.originalId}>
              <p className={styles.note}>
                {fragment.rangeStart && fragment.rangeEnd
                  ? t("metadataConfirmFragment", {
                    start: fragment.rangeStart,
                    end: fragment.rangeEnd,
                    title: fragment.documentTitle || t("untitled"),
                  })
                  : t("metadataConfirmFragmentUnknown", {
                    title: fragment.documentTitle || t("untitled"),
                  })}
              </p>
              <div className={styles.actions}>
                <Button
                  type="button"
                  variant="secondary"
                  pending={confirmingMetadataId === fragment.originalId}
                  pendingLabel={t("metadataConfirmPending")}
                  disabled={confirmingMetadataId !== null || pending !== null}
                  onClick={() => void confirmFragmentMetadata(fragment.originalId, fragment.workspaceContentSha256)}
                >
                  {t("metadataConfirmAction")}
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {approvalConflicts.length > 0 ? (
        <div className={cn(styles.card, styles.page)} role="region" aria-label={t("reviewConflicts")}>
          {(() => {
            const summary = summarizeTutorApprovalConflicts(approvalConflicts);
            return (
              <>
                {summary.pages.length > 0 ? (
                  <p className={cn(team.status, team.statusError)} role="status">
                    {t("conflictPages", { pages: summary.pages.join(", ") })}
                  </p>
                ) : null}
                {summary.fields.length > 0 ? (
                  <p className={styles.note} role="status">
                    {t("conflictFields", { fields: summary.fields.join(", ") })}
                  </p>
                ) : null}
                <div className={styles.actions}>
                  <Button
                    type="button"
                    variant="brand"
                    onClick={() => {
                      setStep("review");
                      window.setTimeout(() => {
                        document.getElementById("tutor-page-jump")?.scrollIntoView({ block: "start", behavior: "smooth" });
                      }, 0);
                    }}
                  >
                    {t("reviewConflicts")}
                  </Button>
                </div>
              </>
            );
          })()}
        </div>
      ) : null}
      {stale && model.versionId ? <Button variant="brand" onClick={() => void loadLatest()} disabled={pending !== null}>{t("loadLatest")}</Button> : null}
      {stale && !model.versionId ? (
        <Button variant="brand" onClick={() => { setStale(false); router.refresh(); }} disabled={pending !== null}>
          {t("loadLatest")}
        </Button>
      ) : null}
      {model.approvedNumber && model.status === "draft" ? <p className={styles.note}>{t("correctionBanner", { number: model.approvedNumber })}</p> : null}

      {step === "document" && model.status !== "approved" ? (
        <section className={cn(styles.card, styles.page)}>
          {canEdit && !locked && model.original ? (
            <TutorReplaceFile originalId={model.original.id} filename={model.original.filename} byteSize={model.original.byteSize} />
          ) : (
            <div className={styles.file}>
              <span className={styles.icon} data-kind={fields.resourceKind || "staged"}><FileText aria-hidden="true" size={16} /></span>
              <div className={styles.fileMeta}>
                <strong>{model.original?.filename ?? t("fileMissing")}</strong>
                <span>{model.original ? t("fileReady", { count: model.original.byteSize }) : t("formats")}</span>
              </div>
            </div>
          )}
          {model.original && !model.extractionReviewed ? <p className={styles.note}>{t("replacementReview")}</p> : null}
          {details}
        </section>
      ) : null}

      {step === "review" || model.status === "approved" ? (
        <section className={cn(styles.card, styles.page)}>
          <div className={styles.summary}>
            <div>
              <strong>{fields.documentTitle || t("untitled")}</strong>
              <span>{[subjectName, kindName, fields.provenanceLabel, curriculumName, countryName, levelName, languageName].filter((item) => item.trim() !== "").join(" · ")}</span>
              {approvalGaps.length > 0 && model.status !== "approved" ? <p className={styles.fieldError} role="alert">{approvalGaps.map((gap) => t(`fields.${gap}` as "fields.title")).join(" ")}</p> : null}
            </div>
            {canEdit && !readOnly ? (
              <button type="button" className={styles.linkButton} onClick={() => setStep("document")}>{t("editDetails")}</button>
            ) : null}
          </div>
          {showRequired ? <p className={styles.legend}>{t("requiredLegend")}</p> : null}
          <h2 className={styles.title}>{t("sections")}</h2>
          {pageKind === "pdf" ? <p className={styles.note}>{t("pdfPageNote")}</p> : null}
          {extractionNotes.includes("layout") ? <p className={styles.note}>{t("pdfLayout")}</p> : null}
          {continuation?.rangeStart && continuation.rangeEnd ? (
            <p className={styles.note} role="status">
              {t("fragmentScope", { start: continuation.rangeStart, end: continuation.rangeEnd })}
              {" · "}
              {t("documentStatusLine", {
                status: summary
                  ? t(`status.${summary.displayStatus}` as "status.mixed")
                  : documentExtractedComplete && model.status === "approved" && !model.approvedNumber
                    ? t("status.approved")
                    : model.status === "draft" && model.approvedNumber
                      ? t("status.approved_with_changes")
                      : t(`status.${model.status}`),
              })}
            </p>
          ) : null}
          {summary && summary.extractedCount > 0 ? (
            <div className={styles.page}>
              <p className={styles.note} role="status">
                {summary.fullyApproved || displayAwaitingCount < 1
                  ? (displayBlankCount > 0
                    ? t("coverageSummaryCompleteWithBlank", {
                      extracted: summary.extractedCount,
                      total: continuation?.pageCount && continuation.pageCount >= summary.extractedCount
                        ? continuation.pageCount
                        : summary.extractedCount,
                      blank: displayBlankCount,
                    })
                    : t("coverageSummaryComplete", {
                      extracted: summary.extractedCount,
                      total: continuation?.pageCount && continuation.pageCount >= summary.extractedCount
                        ? continuation.pageCount
                        : summary.extractedCount,
                    }))
                  : (displayBlankCount > 0
                    ? t("coverageSummaryLineWithBlank", {
                      extracted: summary.extractedCount,
                      total: continuation?.pageCount && continuation.pageCount >= summary.extractedCount
                        ? continuation.pageCount
                        : summary.extractedCount,
                      approved: summary.approvedCount,
                      blank: displayBlankCount,
                      pending: displayAwaitingCount,
                    })
                    : t("coverageSummaryLine", {
                      extracted: summary.extractedCount,
                      total: continuation?.pageCount && continuation.pageCount >= summary.extractedCount
                        ? continuation.pageCount
                        : summary.extractedCount,
                      approved: summary.approvedCount,
                      pending: displayAwaitingCount,
                    }))}
              </p>
              {!summary.fullyApproved ? (
                <p className={styles.note}>{t("reviewRemaining")}</p>
              ) : null}
            </div>
          ) : documentExtractedComplete && continuation ? (
            <div className={styles.page}>
              <p className={styles.note} role="status">
                {t("allPagesExtracted", { count: continuation.pageCount })}
              </p>
              {model.status !== "approved" ? (
                <p className={styles.note}>{t("reviewRemaining")}</p>
              ) : null}
            </div>
          ) : null}
          {pageKind === "pdf" && (sections.length > 0 || unresolvedEmptyPages.length > 0 || confirmedBlankPages.length > 0) ? (
            <div className={styles.pageJump}>
              <label className={styles.note} htmlFor="tutor-page-jump">{t("jumpToPage")}</label>
              <div className={styles.actions}>
                <input
                  id="tutor-page-jump"
                  className={content.input}
                  inputMode="numeric"
                  value={pageJump}
                  onChange={(event) => setPageJump(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      jumpToPdfPage();
                    }
                  }}
                />
                <Button type="button" variant="secondary" onClick={jumpToPdfPage}>{t("jumpToPage")}</Button>
              </div>
            </div>
          ) : null}
          {incompleteScope && !documentExtractedComplete ? (
            <div className={styles.page}>
              <p className={cn(team.status, team.statusError)} role="status">
                {t("partialExtraction.flag", { start: incompleteScope.start, end: incompleteScope.end })}
              </p>
              {!readOnly ? (
                <label className={styles.note}>
                  <input
                    type="checkbox"
                    checked={acceptedPartialExtraction}
                    onChange={(event) => setAcceptedPartialExtraction(event.target.checked)}
                  />
                  {" "}
                  {t("partialExtraction.accept")}
                </label>
              ) : null}
              {!readOnly && acceptedPartialExtraction && !/partial|incomplete|pages?\s+[0-9]/i.test(fields.provenanceNote.trim()) ? (
                <p className={styles.fieldError} role="alert">{t("partialExtraction.noteRequired")}</p>
              ) : null}
            </div>
          ) : null}
          {canEdit && continuation && !documentExtractedComplete ? (
            <div className={styles.page}>
              <div className={styles.actions}>
                <Button variant="brand" href={extractHref ?? `${basePath}/curriculum/${continuation.fileId}${model.sourceId ? `?from=${model.sourceId}` : ""}`}>{t("extractMore")}</Button>
                {canExtractAll ? (
                  <Button
                    type="button"
                    variant="secondary"
                    pending={extractingAll}
                    pendingLabel={t("extracting")}
                    onClick={() => void extractAllRemaining()}
                  >
                    {t("bulkImport.extractRemaining")}
                  </Button>
                ) : null}
              </div>
              {extractingAll ? (
                <p className={styles.note}>
                  {t("bulkImport.extractMustStayOpen")}{" "}
                  <Link href={`${basePath}/import`}>{t("bulkImport.nav")}</Link>
                </p>
              ) : (
                <p className={styles.note}>{t("extractMoreHelp")}</p>
              )}
            </div>
          ) : null}
          {reviewTimeline.map((entry) => {
            if (entry.kind === "empty") {
              const previewPath = pdfPagePath ?? curriculumPdfPagePath;
              return (
                <TutorUnresolvedPdfPage
                  key={entry.key}
                  page={entry.page}
                  pagePath={previewPath ?? ""}
                  canConfirm={Boolean(canEdit && !readOnly && continuation?.fileId && previewPath)}
                  confirming={confirmingBlankPage === entry.page}
                  extractHref={extractHref ?? (continuation ? `${basePath}/curriculum/${continuation.fileId}${model.sourceId ? `?from=${model.sourceId}` : ""}` : null)}
                  onConfirmBlank={() => confirmBlankPageAfterPreview(entry.page)}
                />
              );
            }
            if (entry.kind === "blank") {
              return <TutorConfirmedBlankPdfPage key={entry.key} page={entry.page} />;
            }
            const index = sections.findIndex((section) => section.key === entry.key);
            const section = index >= 0 ? sections[index] : null;
            if (!section) return null;
            const open = openSection === section.key;
            const start = pageNumber(section.pageStart);
            const end = pageNumber(section.pageEnd);
            const sectionDomId = `tutor-section-${section.key}`;
            const pageLabel = start === "bad" || end === "bad" || start === null
              ? t("pageNotSupplied")
              : pageKind === "pdf" && start === end
                ? t("pdfPage", { page: start })
                : pageKind === "pdf"
                  ? t("pdfPageRange", { start, end: end ?? start })
                  : t("pageRange", { start, end: end ?? start });
            const labelInvalid = issues.includes("section") && (section.sectionLabel.trim().length < 1 || section.sectionLabel.trim().length > 120);
            const bodyInvalid = issues.includes("section") && (section.bodyText.trim().length < 1 || section.bodyText.trim().length > 8000);
            const pageInvalid = issues.includes("pages") && sectionProblem(section, "pages");
            const sectionName = section.sectionLabel.trim() || t("untitledSection");
            return (
              <article className={styles.section} key={section.key} id={sectionDomId}>
                <div className={styles.sectionHead}>
                  <div>
                    <strong>{sectionName}</strong>
                    <span className={styles.kind}>{pageLabel}</span>
                  </div>
                  {canEdit && !readOnly ? (
                    <div className={styles.sectionTools}>
                      <button type="button" className={styles.iconButton} aria-label={`${t("removeSection")}: ${sectionName}`} onClick={() => requestRemove(section)}>
                        <Trash2 aria-hidden="true" size={16} />
                      </button>
                      <button type="button" className={styles.linkButton} aria-expanded={open} onClick={() => setOpenSection(open ? null : section.key)}>
                        {open ? t("sectionClose") : t("sectionEdit")}
                      </button>
                    </div>
                  ) : null}
                </div>
                {!open && (labelInvalid || bodyInvalid || pageInvalid) ? <p className={styles.fieldError} role="alert">{pageInvalid && !labelInvalid && !bodyInvalid ? t("fields.pages") : t("fields.section")}</p> : null}
                {open ? (
                  <SectionBody
                    index={index}
                    section={section}
                    readOnly={readOnly}
                    showRequired={showRequired}
                    marks={marks}
                    labelInvalid={labelInvalid}
                    bodyInvalid={bodyInvalid}
                    pageInvalid={pageInvalid}
                    pageKind={pageKind}
                    originalId={model.original?.id ?? null}
                    continuation={continuation}
                    coverageMode={model.sourceId ? "document" : "fragment"}
                    pdfPagePath={pdfPagePath ?? curriculumPdfPagePath ?? undefined}
                    layout={extractionNotes.includes("layout")}
                    emptyPage={typeof start === "number" && extractionNotes.includes(`empty:${start}`)}
                    onPrevious={index > 0 ? () => setOpenSection(sections[index - 1].key) : undefined}
                    onNext={index < sections.length - 1 ? () => setOpenSection(sections[index + 1].key) : undefined}
                    onChange={(patch) => updateSection(index, patch)}
                  />
                ) : (
                  <p className={styles.previewText}>{clip(section.bodyText)}</p>
                )}
              </article>
            );
          })}
          {issues.includes("section") && sections.length === 0 ? <p className={styles.fieldError} role="alert">{t("fields.section")}</p> : null}
          {canEdit && !readOnly ? (
            <div className={styles.page}>
              <button id="tutor-add-section" type="button" className={styles.linkButton} onClick={() => {
                const key = `added-${sectionSerial.current}`;
                sectionSerial.current += 1;
                setSections([...sections, { key, added: true, sectionLabel: "", pageStart: "", pageEnd: "", bodyText: "" }]);
                setOpenSection(key);
              }}>
                {t("addSection")}
              </button>
              {pageKind === "pdf" ? <p className={styles.note}>{t("addSectionHelp")}</p> : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <details className={styles.more} open={searchOpen} onToggle={(event) => setSearchOpen(event.currentTarget.open)}>
        <summary>{t("previewTitle")}</summary>
        <div className={styles.searchPanel}>
          <p className={styles.note}>{t("previewHelp")}</p>
          {model.status === "draft" || model.status === "staged" ? <p className={styles.note}>{t("previewDraft")}</p> : null}
          {model.status === "withdrawn" ? <p className={styles.note}>{t("previewWithdrawn")}</p> : null}
          <TextField id="tutor-query" label={t("previewQuery")} value={query} onChange={setQuery} />
          <Button variant="secondary" pending={searching} pendingLabel={t("searching")} onClick={() => void runPreview()}>{t("previewRun")}</Button>
          {searchNote === "searching" ? <p className={styles.note} role="status">{t("searching")}</p> : null}
          {searchNote === "query" ? <p className={styles.fieldError} role="alert">{t("previewQueryMissing")}</p> : null}
          {searchNote === "scope" ? <p className={styles.note} role="status">{t("previewScope")}</p> : null}
          {searchNote === "none" ? <p className={styles.note} role="status">{t("previewNone")}</p> : null}
          {searchNote === "nomatch" ? <p className={styles.note} role="status">{t("previewEmpty")}</p> : null}
          {searchNote === "failed" ? (
            <div className={styles.searchPanel}>
              <p className={styles.fieldError} role="alert">{t("previewFailed")}</p>
              <Button variant="secondary" disabled={searching} onClick={() => void runPreview()}>{t("previewRetry")}</Button>
            </div>
          ) : null}
          {searchNote === "hits" && preview ? (
            <div className={styles.searchPanel}>
              <h2 className={styles.title}>{t("previewResults")}</h2>
              {preview.passages.map((passage) => (
                <article className={styles.previewHit} key={passage.sectionId}>
                  <strong>{passage.documentTitle}</strong>
                  <p className={styles.note}>
                    {passage.sectionLabel}
                    {" · "}
                    {passage.pageStart === null
                      ? t("pageNotSupplied")
                      : pageKind === "pdf" && passage.pageStart === (passage.pageEnd ?? passage.pageStart)
                        ? t("pdfPage", { page: passage.pageStart })
                        : pageKind === "pdf"
                          ? t("pdfPageRange", { start: passage.pageStart, end: passage.pageEnd ?? passage.pageStart })
                          : t("pageRange", { start: passage.pageStart, end: passage.pageEnd ?? passage.pageStart })}
                  </p>
                  <p>{passage.text}</p>
                </article>
              ))}
            </div>
          ) : null}
        </div>
      </details>

      <div className={styles.actions}>
        {showContinue ? <Button variant="brand" pending={pending === "continue"} disabled={pending !== null} pendingLabel={t("saving")} onClick={() => void saveAndContinue()}>{t("saveContinue")}</Button> : null}
        {showSave && !showApprove ? (
          <Button
            variant={showContinue ? "brandOutline" : "brand"}
            pending={pending === "save"}
            disabled={pending !== null || !saveEnabled}
            pendingLabel={t("saving")}
            onClick={() => void saveCorrectionOrDraft()}
          >
            {saveLabel}
          </Button>
        ) : null}
        {showApprove ? (
          <Button
            variant="brand"
            pending={pending === "approve"}
            disabled={pending !== null || (preparedReview != null && !preparedReview.acknowledged)}
            pendingLabel={t("approving")}
            onClick={() => void approve()}
          >
            {t("approve")}
          </Button>
        ) : null}
        {model.status === "approved" && !editingApproved ? <Button variant="brand" href={basePath}>{t("backToSources")}</Button> : <Button variant="brandOutline" href={basePath}>{t("cancel")}</Button>}
        {showCorrection ? (
          <Button
            variant="brandOutline"
            disabled={pending !== null}
            onClick={() => {
              setEditingApproved(true);
              setStep("review");
              setMessage(null);
            }}
          >
            {t("editDocument")}
          </Button>
        ) : null}
        {canPublish && model.versionId && (model.status === "draft" || model.status === "approved") ? (
          <ActionMenu
            label={t("moreActions")}
            trigger={t("moreActions")}
            items={[{
              key: "withdraw",
              label: continuation?.fileId ? t("withdrawDocument") : t("withdraw"),
              tone: "danger",
              disabled: pending !== null,
              onSelect: () => {
                setWithdrawError(dirty ? t("withdrawUnsaved") : null);
                setWithdrawOpen(true);
              },
            }]}
          />
        ) : null}
        {model.status === "approved" && !editingApproved ? <p className={styles.note}>{t("retrievalNote")}</p> : null}
        {showApprove ? <p className={styles.note}>{t("approveNote")}</p> : null}
      </div>
      <ConfirmDialog
        open={preparedReview !== null}
        title={t("preparedReviewTitle")}
        description={t("preparedReviewBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("confirmApproval")}
        pendingLabel={t("approving")}
        pending={pending === "approve"}
        confirmDisabled={!preparedReview?.acknowledged || pending !== null}
        onCancel={() => {
          if (pending === "approve") return;
          setPreparedReview(null);
        }}
        onConfirm={() => void approve()}
      >
        {preparedReview ? (
          <>
            <p className={styles.note} role="status">
              {t("preparedRevisionScope", {
                start: preparedReview.scope?.pageStart ?? "—",
                end: preparedReview.scope?.pageEnd ?? "—",
                count: preparedReview.scope?.sectionCount ?? 0,
              })}
            </p>
            <label className={styles.bulkReview}>
              <input
                type="checkbox"
                checked={preparedReview.acknowledged}
                disabled={pending !== null}
                onChange={(event) => setPreparedReview({ ...preparedReview, acknowledged: event.target.checked })}
              />
              <span>{t("preparedRevisionAck")}</span>
            </label>
          </>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={removeKey !== null}
        title={t("removeSectionTitle")}
        description={t("removeSectionBody")}
        cancelLabel={t("cancel")}
        confirmLabel={t("removeSection")}
        tone="danger"
        onCancel={() => setRemoveKey(null)}
        onConfirm={confirmRemove}
      />
      <ConfirmDialog
        open={withdrawOpen}
        title={continuation?.fileId ? t("withdrawDocumentTitle") : t("withdrawTitle")}
        description={continuation?.fileId
          ? t("withdrawDocumentBody", { name: fields.documentTitle || t("untitled") })
          : t("withdrawHelp")}
        cancelLabel={t("cancel")}
        confirmLabel={continuation?.fileId ? t("withdrawDocument") : t("withdraw")}
        pendingLabel={t("withdrawing")}
        tone="danger"
        pending={pending === "withdraw"}
        confirmDisabled={reason.trim().length < TUTOR_MIN_REASON_CHARS || dirty || pending === "withdraw"}
        error={withdrawError}
        onCancel={() => {
          if (pending === "withdraw") return;
          setWithdrawOpen(false);
          setWithdrawError(null);
        }}
        onConfirm={() => void withdraw()}
      >
        <TextField
          id="tutor-reason"
          label={t("reason")}
          required
          value={reason}
          disabled={pending === "withdraw"}
          onChange={(value) => {
            setReason(value);
            if (dirty) setWithdrawError(t("withdrawUnsaved"));
            else setWithdrawError(null);
          }}
        />
        {dirty ? <p className={styles.fieldError} role="alert">{t("withdrawUnsaved")}</p> : null}
      </ConfirmDialog>
    </div>
  );
}

function fieldState(model: TutorDeskSnapshot) {
  return {
    countryCode: model.countryCode,
    curriculumCode: model.curriculumCode,
    subjectId: model.subjectId,
    levelCode: model.levelCode,
    languageCode: model.languageCode,
    documentTitle: model.documentTitle,
    resourceKind: model.resourceKind,
    provenanceLabel: model.provenanceLabel,
    provenanceNote: model.provenanceNote,
    sourceUri: model.sourceUri,
  };
}

function snapshotFields(model: TutorDeskSnapshot, sections: LocalSection[], fields = fieldState(model)): TutorDeskFields {
  return {
    ...fields,
    sections: sections.map((section) => {
      const pageStart = pageNumber(section.pageStart);
      const pageEnd = pageNumber(section.pageEnd);
      return {
        sectionLabel: section.sectionLabel,
        pageStart: pageStart === "bad" ? null : pageStart,
        pageEnd: pageEnd === "bad" ? null : pageEnd,
        bodyText: section.bodyText,
      };
    }),
  };
}

function SourceDetails({
  fields,
  readOnly,
  locked,
  marks,
  issueText,
  subjectOptions,
  kindOptions,
  countryOptions,
  curriculumOptions,
  levelOptions,
  languageOptions,
  onChange,
}: {
  fields: ReturnType<typeof fieldState>;
  readOnly: boolean;
  locked: boolean;
  marks: ReturnType<typeof tutorRequiredMarks> | null;
  issueText: (issue: TutorFieldIssue) => string | undefined;
  subjectOptions: AdminSelectOption[];
  kindOptions: AdminSelectOption[];
  countryOptions: AdminSelectOption[];
  curriculumOptions: AdminSelectOption[];
  levelOptions: AdminSelectOption[];
  languageOptions: AdminSelectOption[];
  onChange: (patch: Partial<ReturnType<typeof fieldState>>) => void;
}) {
  const t = useTranslations("admin.tutorSources");
  const identityLocked = readOnly || locked;
  return (
    <>
      {marks ? <p className={styles.legend}>{t("requiredLegend")}</p> : null}
      <div className={styles.grid}>
        <TextField id="tutor-title" label={t("documentTitle")} required={Boolean(marks?.title)} value={fields.documentTitle} disabled={identityLocked} error={issueText("title")} onChange={(documentTitle) => onChange({ documentTitle })} />
        <SelectField id="tutor-subject" label={t("subject")} required={Boolean(marks?.subject)} value={fields.subjectId} options={subjectOptions} disabled={identityLocked || subjectOptions.length < 2} error={issueText("subject")} search={{ label: t("searchSubjects"), noMatches: t("noSubjectMatches"), searchFrom: 0 }} onChange={(subjectId) => onChange({ subjectId })} />
        <SelectField id="tutor-kind" label={t("materialType")} required={Boolean(marks?.kind)} value={fields.resourceKind} options={kindOptions} disabled={identityLocked} error={issueText("kind")} onChange={(resourceKind) => onChange({ resourceKind: resourceKind as TutorDeskFields["resourceKind"] })} />
        <PublisherField id="tutor-provenance" label={t("publisher")} required={Boolean(marks?.attribution)} value={fields.provenanceLabel} disabled={readOnly} error={issueText("attribution")} requiredMark={<RequiredMark />} onChange={(provenanceLabel) => onChange({ provenanceLabel })} />
        <SelectField id="tutor-curriculum" label={t("curriculum")} required={Boolean(marks?.curriculum)} value={fields.curriculumCode} options={curriculumOptions} disabled={identityLocked} error={issueText("curriculum")} onChange={(curriculumCode) => onChange({ curriculumCode })} />
        <SelectField id="tutor-country" label={t("country")} required={Boolean(marks?.country)} value={fields.countryCode} options={countryOptions} disabled={identityLocked} error={issueText("country")} onChange={(countryCode) => onChange({ countryCode })} />
        <SelectField id="tutor-level" label={t("level")} required={Boolean(marks?.level)} value={fields.levelCode} options={levelOptions} disabled={identityLocked} error={issueText("level")} onChange={(levelCode) => onChange({ levelCode })} />
        <SelectField id="tutor-language" label={t("language")} required={Boolean(marks?.language)} value={fields.languageCode} options={languageOptions} disabled={identityLocked} error={issueText("language")} onChange={(languageCode) => onChange({ languageCode })} />
      </div>
      <details>
        <summary className={styles.linkButton}>{t("optionalDetails")}</summary>
        <div className={styles.grid}>
          <TextField id="tutor-uri" label={t("uri")} value={fields.sourceUri} disabled={readOnly} onChange={(sourceUri) => onChange({ sourceUri })} />
          <TextField id="tutor-note" label={t("note")} value={fields.provenanceNote} disabled={readOnly} onChange={(provenanceNote) => onChange({ provenanceNote })} />
        </div>
      </details>
    </>
  );
}

function SectionBody({
  index,
  section,
  readOnly,
  showRequired,
  marks,
  labelInvalid,
  bodyInvalid,
  pageInvalid,
  pageKind,
  originalId,
  continuation = null,
  coverageMode = "fragment",
  pdfPagePath,
  layout,
  emptyPage,
  onPrevious,
  onNext,
  onChange,
}: {
  index: number;
  section: LocalSection;
  readOnly: boolean;
  showRequired: boolean;
  marks: { sectionLabel: boolean; sectionBody: boolean };
  labelInvalid: boolean;
  bodyInvalid: boolean;
  pageInvalid: boolean;
  pageKind: "text" | "pdf";
  originalId: string | null;
  continuation?: TutorCurriculumContinuation | null;
  coverageMode?: "fragment" | "document";
  pdfPagePath?: string;
  layout: boolean;
  emptyPage: boolean;
  onPrevious?: () => void;
  onNext?: () => void;
  onChange: (patch: Partial<LocalSection>) => void;
}) {
  const t = useTranslations("admin.tutorSources");
  const start = pageNumber(section.pageStart);
  const end = pageNumber(section.pageEnd);
  const fields = (
    <div className={styles.page}>
      <TextField id={`tutor-label-${index}`} label={t("sectionLabel")} required={showRequired && marks.sectionLabel} value={section.sectionLabel} disabled={readOnly} error={labelInvalid ? t("fields.section") : undefined} onChange={(sectionLabel) => onChange({ sectionLabel })} />
      <div className={styles.grid}>
        <TextField id={`tutor-start-${index}`} label={t("pageStart")} value={section.pageStart} disabled={readOnly} error={pageInvalid ? t("fields.pages") : undefined} onChange={(pageStart) => onChange({ pageStart })} />
        <TextField id={`tutor-end-${index}`} label={t("pageEnd")} value={section.pageEnd} disabled={readOnly} onChange={(pageEnd) => onChange({ pageEnd })} />
      </div>
      <label className={team.filterLabel} htmlFor={`tutor-body-${index}`}>
        {t("body")}
        {showRequired && marks.sectionBody ? <RequiredMark /> : null}
      </label>
      <textarea id={`tutor-body-${index}`} className={content.input} rows={5} value={section.bodyText} disabled={readOnly} aria-required={showRequired && marks.sectionBody ? true : undefined} aria-invalid={bodyInvalid || undefined} aria-describedby={bodyInvalid && !labelInvalid ? `tutor-body-${index}-error` : undefined} onChange={(event) => onChange({ bodyText: event.target.value })} />
      {bodyInvalid && !labelInvalid ? <p id={`tutor-body-${index}-error`} className={styles.fieldError} role="alert">{t("fields.section")}</p> : null}
    </div>
  );
  const outside = tutorSectionOutsideAuthorizedPages(continuation, { pageStart: start, pageEnd: end }, coverageMode);
  if (outside) {
    return (
      <div className={styles.page}>
        <p className={styles.fieldError} role="alert">{t("pageOutside")}</p>
        {fields}
      </div>
    );
  }
  if (pageKind !== "pdf" || !originalId || start === "bad" || start === null) return fields;
  return (
    <TutorPdfCompare
      pagePath={pdfPagePath ?? `/api/admin/tutor-pdf-page/${originalId}`}
      pageStart={start}
      pageEnd={end === "bad" || end === null ? start : end}
      layout={layout}
      empty={emptyPage}
      onPrevious={onPrevious}
      onNext={onNext}
    >
      {fields}
    </TutorPdfCompare>
  );
}

function RequiredMark() {
  const t = useTranslations("admin.tutorSources");
  return (
    <span>
      <span className={styles.star} aria-hidden="true"> *</span>
      <span className="sr-only"> ({t("requiredName")})</span>
    </span>
  );
}

function TextField({ id, label, value, required, disabled, error, onChange }: { id: string; label: string; value: string; required?: boolean; disabled?: boolean; error?: string; onChange: (value: string) => void }) {
  const errorId = `${id}-error`;
  return (
    <div>
      <label className={team.filterLabel} htmlFor={id}>
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      <input id={id} className={content.input} value={value} disabled={disabled || undefined} aria-required={required || undefined} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} onChange={(event) => onChange(event.target.value)} />
      {error ? <p id={errorId} className={styles.fieldError} role="alert">{error}</p> : null}
    </div>
  );
}

function SelectField({ id, label, value, options, required, disabled, error, search, onChange }: { id: string; label: string; value: string; options: AdminSelectOption[]; required?: boolean; disabled?: boolean; error?: string; search?: { label: string; noMatches: string; searchFrom?: number }; onChange: (value: string) => void }) {
  const labelId = useId();
  const errorId = `${id}-error`;
  return (
    <div>
      <label className={team.filterLabel} id={labelId} htmlFor={id}>
        {label}
        {required ? <RequiredMark /> : null}
      </label>
      <AdminSelect id={id} labelId={labelId} value={value} options={options} disabled={disabled} invalid={Boolean(error)} describedBy={error ? errorId : undefined} search={search} onChange={onChange} />
      {error ? <p id={errorId} className={styles.fieldError} role="alert">{error}</p> : null}
    </div>
  );
}
