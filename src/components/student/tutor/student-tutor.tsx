"use client";

import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Info,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type KeyboardEvent } from "react";

import { holdNavigationProgress, releaseNavigationProgress } from "@/components/feedback/navigation-hold";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { Select } from "@/components/ui/select";
import { studentRoutes } from "@/lib/constants/routes";
import {
  askStudentTutorAction,
  branchStudentTutorConversationAction,
  listStudentTutorConversationsAction,
  loadStudentTutorAllowanceAction,
  loadStudentTutorConversationAction,
  setStudentTutorActiveAnswerVersionAction,
  type StudentTutorActionResult,
} from "@/lib/student/tutor-actions";
import {
  clearTutorConversationHandoff,
  readTutorConversationHandoff,
  tutorConversationHref,
} from "@/lib/student/tutor-fab";
import type { TutorAnswerResult } from "@/lib/tutor/answer/types";
import { formatCitationPagesLabel } from "@/lib/tutor/external/citation-format";
import type { TutorExternalCitation } from "@/lib/tutor/external/types";
import type { StudentTutorBlock } from "@/lib/tutor/student/access";
import { TUTOR_FOLLOW_UP_SHORTCUTS } from "@/lib/tutor/student/follow-up-shortcuts";
import styles from "./student-tutor.module.css";
import { TutorTip } from "./tutor-tip";

type ConversationEntry = {
  question: string;
  result: TutorAnswerResult;
  /** User turn id for Edit question branching. */
  userTurnId?: string | null;
  seq?: number | null;
};

type ChatSummary = {
  id: string;
  title: string | null;
  createdAt: string;
  updatedAt: string;
};

type AllowanceStatus = {
  available: boolean;
  reason: "not_entitled" | "limit" | null;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  resetsAt: string | null;
};

export type StudentTutorSubject = { id: string; name: string; slug: string };

/** Sentinel for Stage C1 auto-detect. Not a database subject id. */
export const STUDENT_TUTOR_AUTO_SUBJECT = "auto";

export type StudentTutorScopeCodes = {
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
};

export type StudentTutorPreview = {
  delayMs?: number;
  outcome: "answer" | "missing" | "limit" | "failure" | "uncertain";
};

type Access =
  | { ok: true; scope: StudentTutorScopeCodes }
  | { ok: false; reason: StudentTutorBlock };

const ERRORS = [
  "pilot_off",
  "not_included",
  "inactive",
  "not_entitled",
  "scope_unconfigured",
  "country_unavailable",
  "forbidden",
  "not_configured",
  "invalid_scope",
  "empty_question",
  "question_too_long",
  "insufficient_evidence",
  "in_progress",
  "unknown_outcome",
  "busy",
  "conflict",
  "limit",
  "timeout",
  "rate_limited",
  "insufficient_balance",
  "authentication",
  "unavailable",
  "invalid_output",
  "provider_error",
] as const;

function knownError(code: string): (typeof ERRORS)[number] {
  return ERRORS.includes(code as (typeof ERRORS)[number]) ? (code as (typeof ERRORS)[number]) : "unavailable";
}

function formatResetTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  // Fixed locale avoids server/client timezone label mismatches in the composer note.
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

/** Today shows a time; older chats show a short calendar date such as "Nov 6". */
function formatChatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const sameDay = date.getTime() >= startOfToday.getTime();
  return new Intl.DateTimeFormat("en", sameDay
    ? { hour: "numeric", minute: "2-digit" }
    : { month: "short", day: "numeric" }).format(date);
}

/** Empty New chat must not appear as an Untitled row. */
function withTitles(conversations: ChatSummary[]): ChatSummary[] {
  return conversations.filter((chat) => Boolean(chat.title?.trim()));
}

const NARROW_LAPTOP_QUERY = "(max-width: 1100px) and (min-width: 900px)";

function subscribeNarrowLaptop(onStoreChange: () => void) {
  const query = window.matchMedia(NARROW_LAPTOP_QUERY);
  query.addEventListener("change", onStoreChange);
  return () => query.removeEventListener("change", onStoreChange);
}

function narrowLaptopNow() {
  return window.matchMedia(NARROW_LAPTOP_QUERY).matches;
}

function mergeConversationPage(
  previous: ConversationEntry[],
  page: ConversationEntry[],
  pageHasMore: boolean,
  pageOldestSeq: number | null,
  previousHasMore: boolean,
): { entries: ConversationEntry[]; hasMore: boolean; oldestSeq: number | null } {
  const pageIds = new Set(page.map((entry) => entry.result.turnId).filter((id): id is string => Boolean(id)));
  const older = previous.filter((entry) => {
    const id = entry.result.turnId;
    if (!id || pageIds.has(id)) return false;
    if (entry.seq == null || pageOldestSeq == null) return false;
    return entry.seq < pageOldestSeq;
  });
  const entries = [...older, ...page];
  const oldestSeq = entries.reduce<number | null>((min, entry) => {
    if (entry.seq == null) return min;
    return min == null ? entry.seq : Math.min(min, entry.seq);
  }, null);
  return {
    entries,
    hasMore: older.length > 0 ? previousHasMore : pageHasMore,
    oldestSeq: oldestSeq ?? pageOldestSeq,
  };
}

export function StudentTutorScreen({
  access,
  subjects,
  preview,
  initialQuestion = "",
  initialConversationId = null,
}: {
  access: Access;
  subjects: StudentTutorSubject[];
  preview?: StudentTutorPreview;
  /** Optional prefill (for example deep-link / automation). Never used by the floating Ask control. */
  initialQuestion?: string;
  /** Opens an owned conversation after a floating Ask handoff (`?c=`). */
  initialConversationId?: string | null;
}) {
  const t = useTranslations("student.tutor");
  const tNav = useTranslations("student.nav");
  const router = useRouter();
  const [subjectId, setSubjectId] = useState(STUDENT_TUTOR_AUTO_SUBJECT);
  const [question, setQuestion] = useState(initialQuestion);
  const [conversationId, setConversationId] = useState<string | null>(initialConversationId);
  const [entries, setEntries] = useState<ConversationEntry[]>([]);
  const [error, setError] = useState<(typeof ERRORS)[number] | null>(null);
  const [pending, startTransition] = useTransition();
  const [readyId, setReadyId] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(Boolean(preview) || !access.ok);
  const [chatsOpen, setChatsOpen] = useState(false);
  const [chatsCollapsed, setChatsCollapsed] = useState(false);
  const [laptopChatsOpen, setLaptopChatsOpen] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [oldestSeq, setOldestSeq] = useState<number | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [allowance, setAllowance] = useState<AllowanceStatus | null>(null);
  const [editingUserTurnId, setEditingUserTurnId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [chatLoadFailed, setChatLoadFailed] = useState(false);
  const [chatLoadRetry, setChatLoadRetry] = useState(0);
  const operation = useRef({ key: "", id: "" });
  const askGen = useRef(0);
  const viewId = useRef<string | null>(initialConversationId);
  const conversationIdRef = useRef<string | null>(initialConversationId);
  const entriesRef = useRef<ConversationEntry[]>([]);
  const hasMoreRef = useRef(false);
  const oldestSeqRef = useRef<number | null>(null);
  const savingEdit = useRef(false);
  const readyIdRef = useRef<string | null>(null);
  const editSession = useRef<{
    sourceConversationId: string;
    userTurnId: string;
    question: string;
    newConversationId: string;
    operationId: string;
    branched: boolean;
    tipTurnId: string | null;
  } | null>(null);
  const drawerTitleId = useId();
  const questionRef = useRef<HTMLTextAreaElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);

  const narrowLaptop = useSyncExternalStore(subscribeNarrowLaptop, narrowLaptopNow, () => false);
  const [trackedNarrow, setTrackedNarrow] = useState(false);
  if (narrowLaptop !== trackedNarrow) {
    setTrackedNarrow(narrowLaptop);
    if (!narrowLaptop) setLaptopChatsOpen(false);
  }

  const latest = entries.length > 0 ? entries[entries.length - 1]! : null;
  const continuing = entries.length > 0;
  const allowanceBlocked = allowance?.remaining === 0;
  const restoring = !preview && initialConversationId != null && readyId !== initialConversationId;
  const busy = pending || restoring;

  function markReady(id: string) {
    readyIdRef.current = id;
    setReadyId(id);
  }

  function commitConversation(id: string | null) {
    conversationIdRef.current = id;
    setConversationId(id);
  }

  function commitEntries(next: ConversationEntry[], more: boolean, oldest: number | null) {
    entriesRef.current = next;
    hasMoreRef.current = more;
    oldestSeqRef.current = oldest;
    setEntries(next);
    setHasMore(more);
    setOldestSeq(oldest);
  }

  function rememberSubject(entry: ConversationEntry | undefined) {
    if (entry?.result.resolvedSubject?.id) setSubjectId(entry.result.resolvedSubject.id);
  }

  async function refreshWorkspaceMeta() {
    if (!access.ok || preview) return;
    try {
      const [list, allowanceResult] = await Promise.all([
        listStudentTutorConversationsAction(),
        loadStudentTutorAllowanceAction(),
      ]);
      if (list.status === "ok") setChats(withTitles(list.conversations));
      if (allowanceResult.status === "ok") setAllowance(allowanceResult.allowance);
      setChatsLoaded(true);
    } catch {
      setChatsLoaded(true);
    }
  }

  useEffect(() => {
    if (!access.ok || preview) return;
    let cancelled = false;
    void (async () => {
      try {
        const [list, allowanceResult] = await Promise.all([
          listStudentTutorConversationsAction(),
          loadStudentTutorAllowanceAction(),
        ]);
        if (cancelled) return;
        if (list.status === "ok") setChats(withTitles(list.conversations));
        if (allowanceResult.status === "ok") setAllowance(allowanceResult.allowance);
      } catch {
        // History and allowance stay hidden when the read fails. Asks still report their own errors.
      } finally {
        if (!cancelled) setChatsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [access.ok, preview]);

  useEffect(() => {
    if (!chatsOpen && !laptopChatsOpen) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      setChatsOpen(false);
      setLaptopChatsOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [chatsOpen, laptopChatsOpen]);

  const chatToLoad = preview ? null : initialConversationId;
  const [shownChatToLoad, setShownChatToLoad] = useState(chatToLoad);
  if (shownChatToLoad !== chatToLoad) {
    setShownChatToLoad(chatToLoad);
    setChatLoadFailed(false);
  }

  useEffect(() => {
    if (preview || !initialConversationId) return;
    if (readyIdRef.current === initialConversationId && entriesRef.current.length > 0 && chatLoadRetry === 0) {
      return;
    }
    let cancelled = false;
    const targetId = initialConversationId;
    const holdKey = `tutor-chat:${targetId}`;
    const switching = conversationIdRef.current !== targetId;
    if (switching) askGen.current += 1;
    viewId.current = targetId;
    holdNavigationProgress(holdKey);

    function finishReady() {
      if (cancelled || viewId.current !== targetId) return;
      // Wait until the transcript commit can paint before releasing the top loader.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (cancelled || viewId.current !== targetId) return;
          markReady(targetId);
          releaseNavigationProgress(holdKey);
        });
      });
    }

    void (async () => {
      await Promise.resolve();
      if (cancelled || viewId.current !== targetId) return;
      if (switching) {
        commitConversation(targetId);
        commitEntries([], false, null);
        setQuestion("");
        setError(null);
        setEditingUserTurnId(null);
        setEditDraft("");
      }
      const handoff = readTutorConversationHandoff(targetId);
      if (handoff) {
        commitConversation(handoff.conversationId);
        commitEntries(
          handoff.entries.map((entry) => ({
            question: entry.question,
            result: entry.result,
            userTurnId: null,
            seq: null,
          })),
          false,
          null,
        );
        setSubjectId(handoff.subjectId || STUDENT_TUTOR_AUTO_SUBJECT);
        const needsSubject =
          handoff.entries.some(
            (entry) =>
              entry.result.insufficientReason === "subject_ambiguous" ||
              entry.result.insufficientReason === "subject_mixed" ||
              entry.result.insufficientReason === "subject_unsupported",
          ) && !handoff.entries.some((entry) => Boolean(entry.result.answer));
        setQuestion(needsSubject ? handoff.question : "");
        clearTutorConversationHandoff();
      }
      try {
        // Optional local QA delay: sessionStorage eps-tutor-chat-load-delay-ms (milliseconds).
        const delayRaw = window.sessionStorage.getItem("eps-tutor-chat-load-delay-ms");
        const delayMs = delayRaw ? Number(delayRaw) : 0;
        if (Number.isFinite(delayMs) && delayMs > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, delayMs));
          if (cancelled || viewId.current !== targetId) return;
        }
        const response = await loadStudentTutorConversationAction(targetId);
        if (cancelled || viewId.current !== targetId) return;
        if (response.status === "ok") {
          commitConversation(response.conversationId);
          if (response.entries.length > 0) {
            commitEntries(response.entries, response.hasMore, response.oldestSeq);
            rememberSubject(response.entries[response.entries.length - 1]);
            if (!handoff) setQuestion((current) => (current.trim().length === 0 ? "" : current));
          } else if (!handoff && entriesRef.current.length === 0) {
            commitEntries([], response.hasMore, response.oldestSeq);
          }
          setChatLoadFailed(false);
        } else if (!handoff) {
          setError(response.code === "not_found" ? "forbidden" : knownError(response.code));
          setChatLoadFailed(true);
        }
      } catch {
        if (!cancelled && viewId.current === targetId && !handoff) {
          setError("unavailable");
          setChatLoadFailed(true);
        }
      } finally {
        finishReady();
      }
    })();

    return () => {
      cancelled = true;
      releaseNavigationProgress(holdKey);
    };
  }, [initialConversationId, preview, chatLoadRetry]);

  useEffect(() => {
    const field = questionRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.overflowY = "hidden";
    const next = Math.max(40, Math.min(field.scrollHeight, 160));
    field.style.height = `${next}px`;
    field.style.overflowY = field.scrollHeight > 160 ? "auto" : "hidden";
  }, [question]);

  useEffect(() => {
    const node = transcriptRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [latest?.question, latest?.result.turnId, latest?.result.activeVersion, latest?.result.answer, pending, restoring]);

  const countries = {
    GH: t("countries.GH"),
    NG: t("countries.NG"),
    SL: t("countries.SL"),
    LR: t("countries.LR"),
    GM: t("countries.GM"),
  } as const;
  const curricula = { wassce: t("curricula.wassce"), bece: t("curricula.bece") } as const;
  const levels = { shs: t("levels.shs"), jhs: t("levels.jhs") } as const;
  const languages = { en: t("languages.en"), fr: t("languages.fr"), it: t("languages.it") } as const;
  const scopeLine = access.ok
    ? [
        countries[access.scope.countryCode as keyof typeof countries] ?? access.scope.countryCode,
        curricula[access.scope.curriculumCode as keyof typeof curricula] ?? access.scope.curriculumCode,
        levels[access.scope.levelCode as keyof typeof levels] ?? access.scope.levelCode,
        languages[access.scope.languageCode as keyof typeof languages] ?? access.scope.languageCode,
      ].join(" · ")
    : "";

  function operationId(
    nextSubject: string,
    nextQuestion: string,
    nextConversationId: string | null,
    nextParentTurnId: string | null,
    regenerateAssistantTurnId?: string | null,
    versionCount?: number | null,
  ) {
    const key = regenerateAssistantTurnId
      ? `regen\n${nextConversationId ?? ""}\n${regenerateAssistantTurnId}\n${versionCount ?? 0}`
      : `${nextConversationId ?? ""}\n${nextParentTurnId ?? ""}\n${nextSubject}\n${nextQuestion}`;
    if (operation.current.key !== key) operation.current = { key, id: crypto.randomUUID() };
    return operation.current.id;
  }

  function syncConversationUrl(id: string) {
    if (initialConversationId === id) return;
    router.replace(tutorConversationHref(id));
  }

  function allowanceView(): { text: string; tone: "ok" | "low" | "out" } | null {
    if (!allowance) return null;
    const { remaining, resetsAt } = allowance;
    if (remaining == null && !resetsAt) return null;
    const time = resetsAt ? formatResetTime(resetsAt) : "";
    if (remaining === 0) {
      return {
        tone: "out",
        text: resetsAt ? t("allowanceExhaustedComposer", { time }) : t("allowanceExhausted"),
      };
    }
    if (remaining != null && remaining <= 2) {
      return {
        tone: "low",
        text: resetsAt ? t("allowanceLow", { remaining, time }) : t("allowanceRemaining", { remaining }),
      };
    }
    if (remaining != null && resetsAt) {
      return { tone: "ok", text: `${t("allowanceRemaining", { remaining })} · ${t("allowanceResets", { time })}` };
    }
    if (remaining != null) return { tone: "ok", text: t("allowanceRemaining", { remaining }) };
    return { tone: "ok", text: t("allowanceResets", { time }) };
  }

  function submitAsk(
    nextSubject: string,
    nextQuestion: string,
    asFollowUp: boolean,
    regenerateAssistantTurnId?: string | null,
  ) {
    if (!access.ok || busy || allowanceBlocked) return;
    const trimmed = nextQuestion.trim();
    if (!regenerateAssistantTurnId && trimmed.length === 0) return;
    const nextParent = asFollowUp && !regenerateAssistantTurnId ? latest?.result.turnId ?? null : null;
    const versionCount = regenerateAssistantTurnId ? latestVersionCount(regenerateAssistantTurnId) : null;
    const currentOperation = operationId(
      nextSubject,
      regenerateAssistantTurnId ? "" : trimmed,
      conversationIdRef.current,
      nextParent,
      regenerateAssistantTurnId,
      versionCount,
    );
    const gen = ++askGen.current;
    setError(null);
    startTransition(async () => {
      const response = preview
        ? await previewResult(preview, regenerateAssistantTurnId ? latest?.question ?? trimmed : trimmed, {
            answer: t("previewAnswer"),
            title: t("previewSource"),
            excerpt: t("previewExcerpt"),
          })
        : await askStudentTutorAction({
            subjectId: nextSubject,
            question: regenerateAssistantTurnId ? "" : trimmed,
            operationId: currentOperation,
            conversationId: conversationIdRef.current,
            parentTurnId: nextParent,
            regenerateAssistantTurnId: regenerateAssistantTurnId ?? null,
          });
      if (askGen.current !== gen) return;
      if (response.status === "error") {
        setError(knownError(response.code));
        if (!preview) void refreshWorkspaceMeta();
        return;
      }
      const nextId = response.result.conversationId ?? conversationIdRef.current;
      if (regenerateAssistantTurnId) {
        const patched = entriesRef.current.map((entry) =>
          entry.result.turnId === regenerateAssistantTurnId ? { ...entry, result: response.result } : entry,
        );
        commitEntries(patched, hasMoreRef.current, oldestSeqRef.current);
      } else {
        const optimistic: ConversationEntry = {
          question: trimmed,
          result: response.result,
          userTurnId: null,
          seq: null,
        };
        commitEntries([...entriesRef.current, optimistic], hasMoreRef.current, oldestSeqRef.current);
      }
      if (
        nextSubject === STUDENT_TUTOR_AUTO_SUBJECT &&
        response.result.resolvedSubject?.id &&
        response.result.insufficientReason !== "subject_ambiguous" &&
        response.result.insufficientReason !== "subject_mixed" &&
        response.result.insufficientReason !== "subject_unsupported"
      ) {
        setSubjectId(response.result.resolvedSubject.id);
      } else if (response.result.resolvedSubject?.id) {
        setSubjectId(response.result.resolvedSubject.id);
      }
      if (!regenerateAssistantTurnId) {
        setQuestion("");
        setEditingUserTurnId(null);
      }
      if (nextId) {
        commitConversation(nextId);
        viewId.current = nextId;
        if (!preview) {
          try {
            const loaded = await loadStudentTutorConversationAction(nextId);
            if (askGen.current === gen && loaded.status === "ok" && loaded.entries.length > 0) {
              const sameThread = entriesRef.current.some((entry) =>
                loaded.entries.some((row) => row.result.turnId && row.result.turnId === entry.result.turnId),
              );
              const merged = sameThread
                ? mergeConversationPage(
                    entriesRef.current,
                    loaded.entries,
                    loaded.hasMore,
                    loaded.oldestSeq,
                    hasMoreRef.current,
                  )
                : { entries: loaded.entries, hasMore: loaded.hasMore, oldestSeq: loaded.oldestSeq };
              const hasNewTurn =
                !response.result.turnId ||
                merged.entries.some((entry) => entry.result.turnId === response.result.turnId);
              commitEntries(
                hasNewTurn
                  ? merged.entries
                  : [
                      ...merged.entries,
                      {
                        question: regenerateAssistantTurnId ? latest?.question ?? trimmed : trimmed,
                        result: response.result,
                        userTurnId: null,
                        seq: null,
                      },
                    ],
                merged.hasMore,
                merged.oldestSeq,
              );
              rememberSubject(merged.entries[merged.entries.length - 1]);
            }
          } catch {
            // The answer already shown stays available if the refresh read fails.
          }
          markReady(nextId);
          syncConversationUrl(nextId);
          void refreshWorkspaceMeta();
        }
      }
    });
  }

  function latestVersionCount(assistantTurnId: string) {
    const entry = entriesRef.current.find((row) => row.result.turnId === assistantTurnId);
    return entry?.result.versionCount ?? entry?.result.activeVersion ?? 1;
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitAsk(subjectId, question, continuing);
  }

  function onQuestionKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!access.ok || busy || allowanceBlocked || subjects.length === 0 || question.trim().length === 0) return;
    submitAsk(subjectId, question, continuing);
  }

  function onNewConversation() {
    askGen.current += 1;
    viewId.current = null;
    editSession.current = null;
    operation.current = { key: "", id: "" };
    commitConversation(null);
    commitEntries([], false, null);
    setQuestion("");
    setError(null);
    setSubjectId(STUDENT_TUTOR_AUTO_SUBJECT);
    setEditingUserTurnId(null);
    setEditDraft("");
    setChatsOpen(false);
    setLaptopChatsOpen(false);
    router.replace(studentRoutes.aiTutor);
  }

  function onChangeSubject() {
    setSubjectId(STUDENT_TUTOR_AUTO_SUBJECT);
    setError(null);
  }

  function onPickCandidate(id: string) {
    setSubjectId(id);
    const pendingQuestion = question.trim() || latest?.question || "";
    submitAsk(id, pendingQuestion, continuing);
  }

  function onOpenChat(id: string) {
    setChatsOpen(false);
    setLaptopChatsOpen(false);
    setChatLoadFailed(false);
    if (readyIdRef.current !== id) {
      // Keep the existing top loader until this conversation's transcript is readable.
      holdNavigationProgress(`tutor-chat:${id}`);
    }
    router.push(tutorConversationHref(id));
  }

  function onRetryLoadChat() {
    if (!initialConversationId) return;
    readyIdRef.current = null;
    setReadyId(null);
    setChatLoadFailed(false);
    setError(null);
    setChatLoadRetry((value) => value + 1);
  }

  async function onLoadEarlier() {
    const id = conversationIdRef.current;
    if (!id || oldestSeq == null || loadingEarlier || preview) return;
    setLoadingEarlier(true);
    setError(null);
    try {
      const response = await loadStudentTutorConversationAction(id, { beforeSeq: oldestSeq });
      if (conversationIdRef.current !== id) return;
      if (response.status === "error") {
        setError(response.code === "not_found" ? "forbidden" : knownError(response.code));
        return;
      }
      const seen = new Set(entriesRef.current.map((entry) => entry.result.turnId).filter((turnId): turnId is string => Boolean(turnId)));
      const older = response.entries.filter((entry) => !entry.result.turnId || !seen.has(entry.result.turnId));
      commitEntries([...older, ...entriesRef.current], response.hasMore, response.oldestSeq);
    } catch {
      setError("unavailable");
    } finally {
      setLoadingEarlier(false);
    }
  }

  function onStartEdit(entry: ConversationEntry) {
    if (!entry.userTurnId || busy) return;
    setEditingUserTurnId(entry.userTurnId);
    setEditDraft(entry.question);
    setError(null);
  }

  function onSaveEdit(event: FormEvent<HTMLFormElement>, entry: ConversationEntry) {
    event.preventDefault();
    if (!access.ok || busy || allowanceBlocked || savingEdit.current) return;
    const sourceId = conversationIdRef.current;
    const userTurnId = entry.userTurnId;
    const nextQuestion = editDraft.trim();
    if (!sourceId || !userTurnId) return;
    if (nextQuestion.length === 0) {
      setError("empty_question");
      return;
    }
    const current = editSession.current;
    const session =
      current &&
      current.sourceConversationId === sourceId &&
      current.userTurnId === userTurnId &&
      current.question === nextQuestion
        ? current
        : {
            sourceConversationId: sourceId,
            userTurnId,
            question: nextQuestion,
            newConversationId: crypto.randomUUID(),
            operationId: crypto.randomUUID(),
            branched: false,
            tipTurnId: null,
          };
    editSession.current = session;
    const nextSubject = entry.result.resolvedSubject?.id ?? subjectId;
    const gen = ++askGen.current;
    savingEdit.current = true;
    setError(null);
    startTransition(async () => {
      try {
      if (preview) {
        const response = await previewResult(preview, nextQuestion, {
          answer: t("previewAnswer"),
          title: t("previewSource"),
          excerpt: t("previewExcerpt"),
        });
        if (askGen.current !== gen) return;
        if (response.status === "error") {
          setError(knownError(response.code));
          return;
        }
        commitEntries(
          entriesRef.current.map((row) =>
            row.userTurnId === userTurnId ? { ...row, question: nextQuestion, result: response.result } : row,
          ),
          hasMoreRef.current,
          oldestSeq,
        );
        setEditingUserTurnId(null);
        return;
      }
      if (!session.branched) {
        const branched = await branchStudentTutorConversationAction({
          sourceConversationId: sourceId,
          beforeUserTurnId: userTurnId,
          newConversationId: session.newConversationId,
        });
        if (askGen.current !== gen) return;
        if (branched.status === "error") {
          setError(knownError(branched.code));
          return;
        }
        session.branched = true;
        session.tipTurnId = branched.tipTurnId;
      }
      const asked = await askStudentTutorAction({
        subjectId: nextSubject,
        question: nextQuestion,
        operationId: session.operationId,
        conversationId: session.newConversationId,
        // Tip of the copied prefix so append is not treated as a stale root ask.
        parentTurnId: session.tipTurnId,
      });
      if (askGen.current !== gen) return;
      operation.current = {
        key: `${session.newConversationId}\n\n${nextSubject}\n${nextQuestion}`,
        id: session.operationId,
      };
      commitConversation(session.newConversationId);
      viewId.current = session.newConversationId;
      setEditingUserTurnId(null);
      setSubjectId(nextSubject);
      if (asked.status === "error") {
        setQuestion(nextQuestion);
        setError(knownError(asked.code));
      } else {
        setQuestion("");
        editSession.current = null;
      }
      try {
        const loaded = await loadStudentTutorConversationAction(session.newConversationId);
        if (askGen.current === gen && loaded.status === "ok") {
          commitEntries(loaded.entries, loaded.hasMore, loaded.oldestSeq);
          if (asked.status === "ok" && asked.result.turnId && !loaded.entries.some((row) => row.result.turnId === asked.result.turnId)) {
            commitEntries(
              [
                ...loaded.entries,
                { question: nextQuestion, result: asked.result, userTurnId: null, seq: null },
              ],
              loaded.hasMore,
              loaded.oldestSeq,
            );
          }
          rememberSubject(loaded.entries[loaded.entries.length - 1]);
        } else if (asked.status === "ok") {
          commitEntries([{ question: nextQuestion, result: asked.result, userTurnId: null, seq: null }], false, null);
        } else {
          commitEntries([], false, null);
        }
      } catch {
        if (asked.status === "ok") {
          commitEntries([{ question: nextQuestion, result: asked.result, userTurnId: null, seq: null }], false, null);
        }
      }
      markReady(session.newConversationId);
      syncConversationUrl(session.newConversationId);
      void refreshWorkspaceMeta();
      } finally {
        savingEdit.current = false;
      }
    });
  }

  function onSelectVersion(entry: ConversationEntry, versionNumber: number) {
    const id = conversationIdRef.current;
    const assistantTurnId = entry.result.turnId;
    if (!id || !assistantTurnId || preview || busy) return;
    const gen = ++askGen.current;
    setError(null);
    startTransition(async () => {
      const response = await setStudentTutorActiveAnswerVersionAction({
        conversationId: id,
        assistantTurnId,
        versionNumber,
      });
      if (askGen.current !== gen) return;
      if (response.status === "error") {
        setError(response.code === "not_found" ? "unavailable" : knownError(response.code));
        return;
      }
      commitEntries(
        entriesRef.current.map((row) =>
          row.result.turnId === assistantTurnId
            ? {
                ...row,
                question: response.entry.question,
                result: response.entry.result,
                userTurnId: response.entry.userTurnId ?? row.userTurnId,
                seq: response.entry.seq ?? row.seq,
              }
            : row,
        ),
        hasMoreRef.current,
        oldestSeq,
      );
    });
  }

  const allowanceNote = allowanceView();
  const sidebarOpen = narrowLaptop ? laptopChatsOpen : !chatsCollapsed;
  const examples = [t("examplePrompt1"), t("examplePrompt2"), t("examplePrompt3")];
  const showWelcome = entries.length === 0 && !restoring;
  const allowanceClass =
    allowanceNote?.tone === "out"
      ? `${styles.allowance} ${styles.allowanceOut}`
      : allowanceNote?.tone === "low"
        ? `${styles.allowance} ${styles.allowanceLow}`
        : styles.allowance;
  const chatList = (
    <>
      {chatsLoaded && chats.length === 0 ? <p className={styles.chatsEmpty}>{t("emptyRecent")}</p> : null}
      {chats.length > 0 ? (
        <ul className={styles.chatsList}>
          {chats.map((chat) => (
            <ChatRow
              key={chat.id}
              chat={chat}
              active={chat.id === conversationId}
              onOpen={onOpenChat}
            />
          ))}
        </ul>
      ) : null}
    </>
  );

  function toggleDesktopChats() {
    if (narrowLaptop) setLaptopChatsOpen((value) => !value);
    else setChatsCollapsed((value) => !value);
  }

  function renderNewChat() {
    return (
      <button type="button" className={styles.newChat} disabled={busy} onClick={onNewConversation}>
        <Plus aria-hidden="true" size={16} strokeWidth={2.5} />
        {t("newChat")}
      </button>
    );
  }

  function renderCloseChatsControl(options?: { forDrawer?: boolean }) {
    return (
      <TutorTip label={t("closeChats")} side="right">
        <button
          type="button"
          className={styles.chatsToggle}
          aria-expanded={options?.forDrawer ? true : sidebarOpen}
          aria-controls={options?.forDrawer ? "student-tutor-chats-drawer" : "student-tutor-chat-list"}
          aria-label={t("closeChats")}
          onClick={() => {
            if (options?.forDrawer) setChatsOpen(false);
            else toggleDesktopChats();
          }}
        >
          <PanelLeftClose aria-hidden="true" size={18} strokeWidth={1.75} />
        </button>
      </TutorTip>
    );
  }

  return (
    <div className={access.ok ? `${styles.page} ${styles.fillShell}` : styles.page}>
      <StudentBreadcrumb items={[{ label: t("crumbRoot"), href: studentRoutes.dashboard }, { label: tNav("aiSupport") }]} />
      {access.ok ? (
        <div className={styles.workspace}>
          <aside
            id="student-tutor-chats"
            className={[
              styles.chats,
              sidebarOpen ? "" : styles.chatsCollapsed,
              narrowLaptop && laptopChatsOpen ? styles.chatsRevealed : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {renderNewChat()}
            <div className={styles.chatsHead}>
              <h2 className={styles.chatsTitle}>{t("recentChats")}</h2>
              {renderCloseChatsControl()}
            </div>
            <div id="student-tutor-chat-list" className={styles.chatsBody}>
              {chatList}
            </div>
          </aside>
          <div className={styles.conversation}>
            <div
              className={[
                styles.conversationBar,
                !sidebarOpen ? styles.conversationBarCollapsed : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <TutorTip label={t("openChats")} side="right">
                <button
                  type="button"
                  className={styles.openChats}
                  aria-expanded={chatsOpen || sidebarOpen}
                  aria-controls={chatsOpen ? "student-tutor-chats-drawer" : "student-tutor-chats"}
                  aria-label={t("openChats")}
                  onClick={() => {
                    if (typeof window !== "undefined" && window.matchMedia("(max-width: 899px)").matches) {
                      setChatsOpen(true);
                      return;
                    }
                    toggleDesktopChats();
                  }}
                >
                  <PanelLeft aria-hidden="true" size={18} strokeWidth={1.75} />
                </button>
              </TutorTip>
            </div>
            <p className="sr-only" aria-live="polite">
              {pending ? t("asking") : ""}
            </p>
            {error && !(chatLoadFailed && entries.length === 0) ? (
              <p className={styles.alert} role="alert">
                {t(`errors.${error}`)}
              </p>
            ) : null}
            <div ref={transcriptRef} className={styles.transcript} aria-busy={busy}>
              {restoring ? (
                <div className={styles.chatLoading} role="status" aria-live="polite" aria-label={t("loadingChat")}>
                  <div className={styles.chatLoadingLine} style={{ width: "38%" }} />
                  <div className={styles.chatLoadingBubble} />
                  <div className={styles.chatLoadingCard} />
                  <div className={styles.chatLoadingBubble} />
                  <div className={styles.chatLoadingCard} />
                </div>
              ) : chatLoadFailed && entries.length === 0 ? (
                <div className={styles.chatLoadError} role="alert">
                  <p className={styles.chatLoadErrorBody}>{error ? t(`errors.${error}`) : t("errors.unavailable")}</p>
                  <button type="button" className={styles.toolButton} onClick={onRetryLoadChat}>
                    {t("retryLoadChat")}
                  </button>
                </div>
              ) : showWelcome ? (
                <div className={styles.welcome}>
                  <h1 className={styles.welcomeTitle}>{t("welcomeTitle")}</h1>
                  <div className={styles.examples}>
                    {examples.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        className={styles.examplePrompt}
                        disabled={busy}
                        onClick={() => setQuestion(prompt)}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <h1 className="sr-only">{t("title")}</h1>
              )}
              {!restoring && hasMore ? (
                <button
                  type="button"
                  className={styles.loadEarlier}
                  disabled={loadingEarlier || busy}
                  onClick={() => void onLoadEarlier()}
                >
                  {t("loadEarlier")}
                </button>
              ) : null}
              {!restoring && entries.map((entry, index) => {
                const editing = Boolean(entry.userTurnId) && editingUserTurnId === entry.userTurnId;
                const versionCount = entry.result.versionCount ?? 0;
                return (
                  <section key={`${entry.result.turnId ?? entry.userTurnId ?? index}-${index}`} className={styles.threadEntry}>
                    {editing ? (
                      <form className={styles.editForm} onSubmit={(event) => onSaveEdit(event, entry)}>
                        <label className="sr-only" htmlFor={`student-tutor-edit-${index}`}>
                          {t("editQuestion")}
                        </label>
                        <textarea
                          id={`student-tutor-edit-${index}`}
                          className={styles.question}
                          value={editDraft}
                          maxLength={500}
                          disabled={busy}
                          onChange={(event) => setEditDraft(event.target.value)}
                        />
                        <div className={styles.editActions}>
                          <button
                            type="button"
                            className={styles.toolButton}
                            disabled={busy}
                            onClick={() => {
                              setEditingUserTurnId(null);
                              setEditDraft("");
                            }}
                          >
                            {t("cancelEdit")}
                          </button>
                          <button className={styles.ask} type="submit" disabled={busy || allowanceBlocked || editDraft.trim().length === 0}>
                            {pending ? t("asking") : t("saveEdit")}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <p className={styles.threadQuestion}>{entry.question}</p>
                    )}
                    <Answer
                      result={entry.result}
                      onChangeSubject={onChangeSubject}
                      onPickCandidate={onPickCandidate}
                      pending={busy}
                      askBlocked={Boolean(allowanceBlocked)}
                      titleId={`student-tutor-answer-title-${index}`}
                      onEdit={entry.userTurnId && !editing ? () => onStartEdit(entry) : undefined}
                      onRegenerate={
                        entry.result.answer && entry.result.turnId
                          ? () => submitAsk(entry.result.resolvedSubject?.id ?? subjectId, entry.question, false, entry.result.turnId)
                          : undefined
                      }
                      activeVersion={entry.result.activeVersion ?? 1}
                      versionCount={versionCount}
                      onSelectVersion={
                        versionCount > 1 && entry.result.turnId
                          ? (versionNumber) => onSelectVersion(entry, versionNumber)
                          : undefined
                      }
                    />
                  </section>
                );
              })}
            </div>

            <form className={styles.composer} method="post" onSubmit={onSubmit} aria-busy={busy}>
              {latest?.result.answer ? (
                <div className={styles.followUpShortcuts} role="group" aria-label={t("followUpShortcutsLabel")}>
                  {TUTOR_FOLLOW_UP_SHORTCUTS.map((shortcut) => (
                    <button
                      key={shortcut}
                      type="button"
                      className={styles.followUpShortcut}
                      disabled={busy || allowanceBlocked || subjects.length === 0}
                      onClick={() => submitAsk(subjectId, shortcut, true)}
                    >
                      {shortcut === "Explain more simply"
                        ? t("followUpSimply")
                        : shortcut === "Show another example"
                          ? t("followUpExample")
                          : t("followUpLastStep")}
                    </button>
                  ))}
                </div>
              ) : null}
              {allowanceNote || scopeLine ? (
                <div className={styles.composerMeta}>
                  {allowanceNote ? (
                    <p className={allowanceClass} role="status">
                      {allowanceNote.text}
                    </p>
                  ) : null}
                  {scopeLine ? <p className={styles.scope}>{scopeLine}</p> : null}
                </div>
              ) : null}
              <div className={styles.composerRow}>
                <label className="sr-only" htmlFor="student-tutor-subject">
                  {t("subject")}
                </label>
                <div className={styles.subject}>
                  <Select
                    id="student-tutor-subject"
                    value={subjectId}
                    disabled={busy || subjects.length === 0}
                    onChange={(event) => {
                      setSubjectId(event.target.value);
                      setError(null);
                    }}
                  >
                    <option value={STUDENT_TUTOR_AUTO_SUBJECT}>{t("autoDetect")}</option>
                    {subjects.length === 0 ? <option value="">{t("emptySubjects")}</option> : null}
                    {subjects.map((subject) => (
                      <option key={subject.id} value={subject.id}>
                        {subject.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <label className="sr-only" htmlFor="student-tutor-question">
                  {t("question")}
                </label>
                <textarea
                  ref={questionRef}
                  id="student-tutor-question"
                  className={`${styles.question} ${styles.composerQuestion}`}
                  rows={1}
                  value={question}
                  maxLength={500}
                  placeholder={continuing ? t("followUpPlaceholder") : t("askPlaceholder")}
                  disabled={busy || allowanceBlocked}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={onQuestionKeyDown}
                />
                <button
                  className={styles.send}
                  type="submit"
                  aria-label={t("sendAria")}
                  disabled={busy || allowanceBlocked || subjects.length === 0 || question.trim().length === 0}
                >
                  <Send aria-hidden="true" size={18} />
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : (
        <>
          <header className={styles.closedHeader}>
            <h1 className={styles.closedHeading}>
              <Sparkles className={styles.spark} aria-hidden="true" size={22} />
              {t("title")}
              <span className={styles.badge}>{t("badge")}</span>
            </h1>
          </header>
          <section className={styles.closed} role="status">
            <span className={styles.closedIcon} aria-hidden="true">
              <Sparkles size={20} />
            </span>
            <h2 className={styles.closedTitle}>
              {access.reason === "pilot_off" || access.reason === "not_included"
                ? t("soonTitle")
                : access.reason === "not_entitled"
                  ? t("planTitle")
                  : t("closedTitle")}
            </h2>
            <p className={styles.closedBody}>{t(`blocked.${access.reason}`)}</p>
            <div className={styles.closedActions}>
              {access.reason === "not_entitled" ? (
                <a className={styles.plans} href={studentRoutes.plans}>
                  {t("plansLink")}
                </a>
              ) : null}
              <a className={styles.back} href={studentRoutes.dashboard}>
                {t("backToDashboard")}
              </a>
            </div>
          </section>
        </>
      )}

      {access.ok && chatsOpen ? (
        <div className={styles.drawer} role="dialog" aria-modal="true" aria-labelledby={drawerTitleId}>
          <button type="button" className={styles.drawerBackdrop} aria-label={t("closeChats")} onClick={() => setChatsOpen(false)} />
          <div id="student-tutor-chats-drawer" className={styles.drawerPanel}>
            {renderNewChat()}
            <div className={styles.chatsHead}>
              <h2 id={drawerTitleId} className={styles.chatsTitle}>
                {t("recentChats")}
              </h2>
              {renderCloseChatsControl({ forDrawer: true })}
            </div>
            <div className={styles.chatsBody}>{chatList}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ChatRow({
  chat,
  active,
  onOpen,
}: {
  chat: ChatSummary;
  active: boolean;
  onOpen: (id: string) => void;
}) {
  const titleRef = useRef<HTMLSpanElement>(null);
  const title = chat.title?.trim() ?? "";
  if (!title) return null;

  const href = tutorConversationHref(chat.id);
  const dateLabel = formatChatDate(chat.updatedAt);
  const accessibleName = dateLabel ? `${title}, ${dateLabel}` : title;

  return (
    <li>
      <TutorTip label={title} side="right" wrap maxWidth={280} truncateRef={titleRef} block>
        <a
          className={active ? `${styles.chatLink} ${styles.chatLinkActive}` : styles.chatLink}
          href={href}
          aria-label={accessibleName}
          aria-current={active ? "page" : undefined}
          onClick={(event) => {
            event.preventDefault();
            onOpen(chat.id);
          }}
        >
          <span ref={titleRef} className={styles.chatTitle}>
            {title}
          </span>
          {dateLabel ? (
            <time className={styles.chatDate} dateTime={chat.updatedAt}>
              {dateLabel}
            </time>
          ) : null}
        </a>
      </TutorTip>
    </li>
  );
}

function AnswerOriginInfo({ message }: { message: string }) {
  const t = useTranslations("student.tutor");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div ref={wrapRef} className={styles.infoWrap}>
      <button
        type="button"
        className={styles.infoButton}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={t("infoAria")}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onButtonKeyDown}
      >
        <Info aria-hidden="true" size={15} strokeWidth={2.25} />
      </button>
      {open ? (
        <p id={panelId} role="region" aria-label={t("infoAria")} className={styles.infoPanel}>
          {message}
        </p>
      ) : null}
    </div>
  );
}

const INSUFFICIENT_REASONS = [
  "no_approved_match",
  "syllabus_only",
  "model_insufficient",
  "exam_policy_unavailable",
  "out_of_subject",
  "insufficient_passage_support",
  "exam_period_unclear",
  "external_search_unavailable",
  "external_budget_exhausted",
  "external_no_official_evidence",
  "external_wrong_period",
  "external_conflict",
  "subject_ambiguous",
  "subject_mixed",
  "subject_unsupported",
] as const;

function insufficientTitleKey(
  reason: string | null,
): "noMatchTitle" | "policyUnavailableTitle" | "periodUnclearTitle" | "officialCheckTitle" | "subjectClarifyTitle" {
  if (reason === "exam_period_unclear") return "periodUnclearTitle";
  if (reason === "subject_ambiguous" || reason === "subject_mixed" || reason === "subject_unsupported") {
    return "subjectClarifyTitle";
  }
  if (
    reason === "exam_policy_unavailable" ||
    reason === "external_search_unavailable" ||
    reason === "external_budget_exhausted" ||
    reason === "external_no_official_evidence" ||
    reason === "external_wrong_period" ||
    reason === "external_conflict"
  ) {
    return reason === "exam_policy_unavailable" || reason === "external_search_unavailable" || reason === "external_budget_exhausted"
      ? "officialCheckTitle"
      : "policyUnavailableTitle";
  }
  return "noMatchTitle";
}

function Answer({
  result,
  onChangeSubject,
  onPickCandidate,
  pending,
  askBlocked = false,
  titleId = "student-tutor-answer-title",
  onEdit,
  onRegenerate,
  activeVersion = 1,
  versionCount = 1,
  onSelectVersion,
}: {
  result: TutorAnswerResult;
  onChangeSubject: () => void;
  onPickCandidate: (subjectId: string) => void;
  pending: boolean;
  /** True when today's allowance is already used. Blocks asks, not reading or version switching. */
  askBlocked?: boolean;
  titleId?: string;
  onEdit?: () => void;
  onRegenerate?: () => void;
  activeVersion?: number;
  versionCount?: number;
  onSelectVersion?: (versionNumber: number) => void;
}) {
  const t = useTranslations("student.tutor");
  const reason = result.insufficientReason;
  const reasonText =
    reason && (INSUFFICIENT_REASONS as readonly string[]).includes(reason)
      ? t(`insufficient.${reason as (typeof INSUFFICIENT_REASONS)[number]}`)
      : null;
  const infoMessage =
    result.answerMode === "source_supported"
      ? t("infoSourceSupported")
      : result.answerMode === "verified_external"
        ? t("infoVerifiedExternal")
        : t("infoSupplementary");
  const candidates = result.subjectCandidates ?? [];
  const needsSubjectPick =
    reason === "subject_ambiguous" || reason === "subject_mixed" || reason === "subject_unsupported";
  const currentVersion = activeVersion > 0 ? activeVersion : 1;
  const totalVersions = versionCount > 0 ? versionCount : 1;
  const regenNoteId = `${titleId}-regenerate-cost`;
  const tools =
    onEdit || onRegenerate || (onSelectVersion && totalVersions > 1) ? (
      <div className={styles.answerTools}>
        {onSelectVersion && totalVersions > 1 ? (
          <div className={styles.versionSwitch}>
            <button
              type="button"
              className={styles.toolButton}
              aria-label={t("previousVersion")}
              disabled={pending || currentVersion <= 1}
              onClick={() => onSelectVersion(currentVersion - 1)}
            >
              <ChevronLeft aria-hidden="true" size={16} />
            </button>
            <span className={styles.versionLabel}>{t("versionLabel", { current: currentVersion, total: totalVersions })}</span>
            <button
              type="button"
              className={styles.toolButton}
              aria-label={t("nextVersion")}
              disabled={pending || currentVersion >= totalVersions}
              onClick={() => onSelectVersion(currentVersion + 1)}
            >
              <ChevronRight aria-hidden="true" size={16} />
            </button>
          </div>
        ) : null}
        {onEdit ? (
          <button type="button" className={styles.toolButton} disabled={pending} onClick={onEdit}>
            <Pencil aria-hidden="true" size={15} />
            {t("editQuestion")}
          </button>
        ) : null}
        {onRegenerate ? (
          <>
            <button
              type="button"
              className={styles.regenerateButton}
              disabled={pending || askBlocked}
              aria-describedby={regenNoteId}
              onClick={onRegenerate}
            >
              <RefreshCw aria-hidden="true" size={15} />
              {t("regenerate")}
            </button>
            <p id={regenNoteId} className={styles.regenerateNote}>
              {t("regenerateCost")}
            </p>
          </>
        ) : null}
      </div>
    ) : null;

  if (!result.answer) {
    return (
      <section className={styles.noticeCard} role="status">
        <h2 className={styles.closedTitle}>{t(insufficientTitleKey(reason))}</h2>
        <p className={styles.closedBody}>{reasonText ?? t("insufficient.no_approved_match")}</p>
        {needsSubjectPick && candidates.length > 0 ? (
          <div className={styles.subjectChoices} role="group" aria-label={t("subjectChoicesLabel")}>
            {candidates.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                className={styles.subjectChoice}
                disabled={pending || askBlocked}
                onClick={() => onPickCandidate(candidate.id)}
              >
                {candidate.name}
              </button>
            ))}
          </div>
        ) : null}
        {tools}
      </section>
    );
  }
  return (
    <section className={styles.answer} aria-busy="false" aria-labelledby={titleId}>
      <div className={styles.answerHead}>
        <Sparkles className={styles.spark} aria-hidden="true" size={18} />
        <h2 id={titleId} className={styles.answerTitle}>
          {t("answerTitle")}
        </h2>
        <span className={styles.generated}>{t("aiBadge")}</span>
        <AnswerOriginInfo key={result.answerMode} message={infoMessage} />
      </div>
      {result.resolvedSubject ? (
        <p className={styles.resolvedSubject}>
          <span>{t("resolvedSubject", { subject: result.resolvedSubject.name })}</span>
          <button type="button" className={styles.changeSubject} onClick={onChangeSubject} disabled={pending}>
            {t("changeSubject")}
          </button>
        </p>
      ) : null}
      {result.answer ? <p className={styles.body}>{result.answer}</p> : null}
      {result.supplementaryAnswer ? (
        <div className={styles.noticeCard}>
          <p className={styles.status}>{t("supplementarySection")}</p>
          <p className={styles.body}>{result.supplementaryAnswer}</p>
        </div>
      ) : null}
      {result.contentConflictSuspected ? <p className={styles.status}>{t("conflictReview")}</p> : null}
      {reasonText ? <p className={styles.status}>{reasonText}</p> : null}
      {result.citations.length > 0 ? (
        <div className={styles.sources}>
          <h3 className={styles.sourcesTitle}>
            <BookOpen aria-hidden="true" size={16} />
            {t("sources")}
          </h3>
          {result.citations.map((citation) => (
            <details key={citation.sectionId} className={styles.passage}>
              <summary>
                <span className={styles.sourceCopy}>
                  <span className={styles.sourceName}>{citation.documentTitle}</span>
                  <span className={styles.sourceMeta}>
                    {t(`kinds.${citation.resourceKind}`)}
                    {" · "}
                    {citation.pageStart && citation.pageEnd
                      ? citation.pageStart === citation.pageEnd
                        ? t("page", { page: citation.pageStart })
                        : t("pages", { start: citation.pageStart, end: citation.pageEnd })
                      : t("noPage")}
                  </span>
                </span>
                <span className={styles.view}>{t("viewPassage")}</span>
              </summary>
              <p className={styles.excerpt}>{citation.excerpt}</p>
            </details>
          ))}
        </div>
      ) : null}
      {result.externalCitations.length > 0 ? (
        <div className={styles.sources}>
          <h3 className={styles.sourcesTitle}>
            <BookOpen aria-hidden="true" size={16} />
            {t("officialSources")}
          </h3>
          {result.externalCitations.map((citation) => (
            <ExternalCitationCard key={citation.url} citation={citation} viewLabel={t("viewPassage")} />
          ))}
        </div>
      ) : null}
      {tools}
    </section>
  );
}

function ExternalCitationCard({ citation, viewLabel }: { citation: TutorExternalCitation; viewLabel: string }) {
  const pagesLabel = formatCitationPagesLabel(citation.pages);
  const preview = (citation.preview || citation.excerpt || "").trim();
  const passages =
    citation.passages && citation.passages.length > 0
      ? citation.passages
      : [{ page: citation.pages?.[0] ?? null, text: citation.excerpt }];
  const showSeparated = passages.length > 1 || (passages[0]?.page != null && Boolean(citation.scopeLabel));

  return (
    <details className={styles.passage}>
      <summary>
        <span className={styles.sourceCopy}>
          <a
            className={styles.sourceName}
            href={citation.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
          >
            {citation.title}
          </a>
          <span className={styles.sourceMeta}>
            {citation.host}
            {pagesLabel ? ` · ${pagesLabel}` : ""}
          </span>
          {citation.scopeLabel ? <span className={styles.sourceScope}>{citation.scopeLabel}</span> : null}
          {preview ? <span className={styles.sourcePreview}>{preview}</span> : null}
        </span>
        <span className={styles.view}>{viewLabel}</span>
      </summary>
      {showSeparated ? (
        <div className={styles.excerptStack}>
          {citation.scopeLabel ? <p className={styles.sourceScope}>{citation.scopeLabel}</p> : null}
          {passages.map((passage, index) => (
            <div key={`${citation.url}-${passage.page ?? "x"}-${index}`} className={styles.excerptBlock}>
              {passage.page != null ? <p className={styles.sourceMeta}>{formatCitationPagesLabel([passage.page])}</p> : null}
              <p className={styles.excerpt}>{passage.text}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.excerpt}>{preview || citation.excerpt}</p>
      )}
      <p className={styles.sourceMeta}>
        <a href={citation.url} target="_blank" rel="noopener noreferrer">
          {citation.url}
        </a>
      </p>
    </details>
  );
}

async function previewResult(
  preview: StudentTutorPreview,
  question: string,
  copy: { answer: string; title: string; excerpt: string },
): Promise<StudentTutorActionResult> {
  await new Promise((resolve) => setTimeout(resolve, preview.delayMs ?? 700));
  if (question.trim().length === 0) return { status: "error", code: "empty_question", operationId: null };
  if (preview.outcome === "missing") {
    return {
      status: "ok",
      operationId: "preview",
      result: {
        status: "insufficient_evidence",
        answerMode: "insufficient_evidence",
        answer: null,
        answerVerified: false,
        citations: [],
        externalCitations: [],
        syllabusContext: [],
        supplementaryAnswer: null,
        insufficientReason: "no_approved_match",
        contentConflictSuspected: false,
        providerCalled: false,
        limitations: [],
      },
    };
  }
  if (preview.outcome === "limit") return { status: "error", code: "limit", operationId: "preview" };
  if (preview.outcome === "failure") return { status: "error", code: "provider_error", operationId: "preview" };
  if (preview.outcome === "uncertain") return { status: "error", code: "unknown_outcome", operationId: "preview" };
  return {
    status: "ok",
    operationId: "preview",
    result: {
      status: "answered",
      answerMode: "source_supported",
      answer: copy.answer,
      answerVerified: false,
      citations: [
        {
          versionId: "preview-version",
          sectionId: "preview-section",
          documentTitle: copy.title,
          provenanceLabel: "Layout fixture",
          resourceKind: "teaching_explanation",
          sectionLabel: "Preview",
          pageStart: 2,
          pageEnd: 3,
          countryCode: "GH",
          curriculumCode: "wassce",
          subjectId: "22222222-2222-4222-8222-222222222222",
          levelCode: "shs",
          languageCode: "en",
          versionNumber: 1,
          excerpt: copy.excerpt,
        },
      ],
      externalCitations: [],
      syllabusContext: [],
      supplementaryAnswer: null,
      insufficientReason: null,
      contentConflictSuspected: false,
      providerCalled: false,
      limitations: [],
    },
  };
}
