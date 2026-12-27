"use client";

import { ArrowRight, Sparkles } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

import { askStudentTutorAction } from "@/lib/student/tutor-actions";
import { shouldHideStudentBottomNav } from "@/lib/student/navigation";
import {
  clampTutorFabPosition,
  defaultTutorFabPosition,
  readTutorFabPosition,
  shouldShowAskTutorFab,
  tutorConversationHref,
  tutorFabOperationId,
  writeTutorConversationHandoff,
  writeTutorFabPosition,
  type TutorFabPosition,
} from "@/lib/student/tutor-fab";
import styles from "./ask-tutor-fab.module.css";

/** Same sentinel as the AI Tutor screen — not a database subject id. */
const AUTO_SUBJECT = "auto";
const FAB_SIZE = { width: 56, height: 56 };
const PANEL_WIDTH = 328;
const PANEL_ESTIMATE_HEIGHT = 280;
const DRAG_THRESHOLD = 8;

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

function panelPlacement(position: TutorFabPosition, viewport: { width: number; height: number }) {
  const spaceAbove = position.top;
  const spaceBelow = viewport.height - (position.top + FAB_SIZE.height);
  const spaceLeft = position.left;
  const spaceRight = viewport.width - (position.left + FAB_SIZE.width);
  // Prefer opening upward when there is room; otherwise open downward near the top edge.
  const flipDown = spaceAbove < PANEL_ESTIMATE_HEIGHT && spaceBelow >= spaceAbove;
  // Default panel extends left from the FAB. Near the left edge, open to the right instead.
  const flipRight = spaceLeft < PANEL_WIDTH && spaceRight >= spaceLeft;
  return { flipDown, flipRight };
}

export function AskTutorFab({ tutorIncluded }: { tutorIncluded: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("student.tutor");
  const visible = shouldShowAskTutorFab(pathname, tutorIncluded);
  const panelId = useId();
  const [mounted, setMounted] = useState(false);
  const [position, setPosition] = useState<TutorFabPosition | null>(null);
  const [open, setOpen] = useState(false);
  const [flipDown, setFlipDown] = useState(false);
  const [flipRight, setFlipRight] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [question, setQuestion] = useState("");
  const [error, setError] = useState<(typeof ERRORS)[number] | null>(null);
  const [pending, startTransition] = useTransition();
  const [dragState, setDragState] = useState<{
    pointerId: number;
    startX: number;
    startY: number;
    origin: TutorFabPosition;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const syncPosition = useCallback(() => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const bottomNavVisible = !shouldHideStudentBottomNav(pathname);
    const saved = readTutorFabPosition();
    const proposed = saved ?? defaultTutorFabPosition(FAB_SIZE, viewport, bottomNavVisible);
    const examsToolbar = pathname.includes("/student/exams") && proposed.top < 220 && proposed.left > viewport.width - 120;
    const next = clampTutorFabPosition(
      examsToolbar ? defaultTutorFabPosition(FAB_SIZE, viewport, bottomNavVisible) : proposed,
      FAB_SIZE,
      viewport,
    );
    setPosition(next);
    if (open) {
      const placement = panelPlacement(next, viewport);
      setFlipDown(placement.flipDown);
      setFlipRight(placement.flipRight);
    }
  }, [pathname, open]);

  useEffect(() => {
    if (!visible) {
      setOpen(false);
      return;
    }
    syncPosition();
    window.addEventListener("resize", syncPosition);
    return () => window.removeEventListener("resize", syncPosition);
  }, [visible, syncPosition]);

  useEffect(() => {
    if (!open || !position) return;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const placement = panelPlacement(position, viewport);
    setFlipDown(placement.flipDown);
    setFlipRight(placement.flipRight);
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!mounted || !visible || !position) return null;
  const currentPosition = position;
  // Prefer the student shell so portal CSS inherits --student-* tokens and theme.
  // Fall back to document.body only if the shell is missing (tests / edge mounts).
  const portalHost =
    typeof document !== "undefined"
      ? (document.querySelector("[data-student-shell='true']") as HTMLElement | null) ?? document.body
      : null;
  if (!portalHost) return null;

  function moveTo(next: TutorFabPosition) {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const clamped = clampTutorFabPosition(next, FAB_SIZE, viewport);
    setPosition(clamped);
    writeTutorFabPosition(clamped);
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (pending) return;
    setDragState({
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: currentPosition,
      moved: false,
    });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    const nextDrag = { ...dragState, moved: true };
    setDragState(nextDrag);
    setDragging(true);
    if (open) setOpen(false);
    moveTo({ left: nextDrag.origin.left + dx, top: nextDrag.origin.top + dy });
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!dragState || dragState.pointerId !== event.pointerId) return;
    const finished = dragState;
    setDragState(null);
    setDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (finished.moved) {
      // Prevent the trailing click from toggling the panel after a drag.
      suppressClickRef.current = true;
      return;
    }
    setOpen((value) => !value);
    suppressClickRef.current = true;
  }

  function onClick() {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (pending || dragging) return;
    setOpen((value) => !value);
  }

  function onButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen((value) => !value);
      return;
    }
    const step = event.shiftKey ? 32 : 16;
    let next: TutorFabPosition | null = null;
    if (event.key === "ArrowLeft") next = { left: currentPosition.left - step, top: currentPosition.top };
    if (event.key === "ArrowRight") next = { left: currentPosition.left + step, top: currentPosition.top };
    if (event.key === "ArrowUp") next = { left: currentPosition.left, top: currentPosition.top - step };
    if (event.key === "ArrowDown") next = { left: currentPosition.left, top: currentPosition.top + step };
    if (!next) return;
    event.preventDefault();
    moveTo(next);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const trimmed = question.trim();
    if (!trimmed) {
      setError("empty_question");
      return;
    }
    const operationId = tutorFabOperationId(trimmed, AUTO_SUBJECT);
    setError(null);
    startTransition(async () => {
      const response = await askStudentTutorAction({
        subjectId: AUTO_SUBJECT,
        question: trimmed,
        operationId,
        conversationId: null,
        parentTurnId: null,
      });
      if (response.status === "error") {
        setError(knownError(response.code));
        return;
      }
      const conversationId = response.result.conversationId;
      if (!conversationId) {
        setError("unavailable");
        return;
      }
      writeTutorConversationHandoff({
        conversationId,
        operationId: response.operationId,
        subjectId: response.result.resolvedSubject?.id ?? AUTO_SUBJECT,
        question: trimmed,
        entries: [{ question: trimmed, result: response.result }],
        savedAt: new Date().toISOString(),
      });
      setOpen(false);
      setQuestion("");
      router.push(tutorConversationHref(conversationId));
    });
  }

  return createPortal(
    <div
      className={styles.root}
      style={{ left: currentPosition.left, top: currentPosition.top }}
      data-ask-tutor-fab="true"
    >
      {open ? (
        <form
          id={panelId}
          className={styles.panel}
          data-flip-y={flipDown ? "true" : "false"}
          data-flip-x={flipRight ? "true" : "false"}
          method="post"
          onSubmit={onSubmit}
          aria-busy={pending}
        >
          <h2 className={styles.title}>{t("fabTitle")}</h2>
          <p className={styles.hint}>{t("fabHint")}</p>
          {error ? (
            <p className={styles.alert} role="alert">
              {t(`errors.${error}`)}
            </p>
          ) : null}
          <label className="sr-only" htmlFor={`${panelId}-question`}>
            {t("question")}
          </label>
          <textarea
            id={`${panelId}-question`}
            className={styles.question}
            value={question}
            maxLength={500}
            placeholder={t("questionPlaceholder")}
            disabled={pending}
            autoFocus
            onChange={(event) => setQuestion(event.target.value)}
          />
          <div className={styles.actions}>
            <button className={styles.cancel} type="button" disabled={pending} onClick={() => setOpen(false)}>
              {t("fabCancel")}
            </button>
            <button className={styles.submit} type="submit" disabled={pending || question.trim().length === 0}>
              {pending ? t("asking") : t("fabAsk")}
              <ArrowRight aria-hidden="true" size={16} />
            </button>
          </div>
        </form>
      ) : null}
      <button
        type="button"
        className={styles.button}
        aria-label={t("fabAria")}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        data-dragging={dragging ? "true" : "false"}
        disabled={pending}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onClick}
        onKeyDown={onButtonKeyDown}
      >
        <Sparkles aria-hidden="true" size={22} />
      </button>
    </div>,
    portalHost,
  );
}
