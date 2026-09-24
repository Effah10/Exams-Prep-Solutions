"use client";

import { X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";

import styles from "@/components/student/student-settings.module.css";
import { STUDENT_AVATAR_OUTPUT_EDGE } from "@/lib/student/avatar/constants";

type Props = {
  open: boolean;
  file: File | null;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (blob: Blob) => void;
  onChooseAnother: () => void;
};

const VIEW = 320;
const PAN_STEP = 10;
/**
 * Slightly larger than cover so both axes always have room to pan
 * (landscape and portrait), without a zoom control.
 * Keep close to 1 so the face starts fitting the circle, not over-zoomed.
 */
const COVER_PAD = 1.08;
/** Bias portraits upward so heads sit in the circle. */
const PORTRAIT_FACE_BIAS = 0.4;

type ImageSource = HTMLImageElement | ImageBitmap;

function subscribeNoop() {
  return () => undefined;
}

export function AvatarCropDialog({
  open,
  file,
  pending,
  error,
  onCancel,
  onConfirm,
  onChooseAnother,
}: Props) {
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);

  if (!mounted || !open || !file) {
    return null;
  }

  const shell = document.querySelector("[data-student-shell='true']");
  const theme =
    shell instanceof HTMLElement && shell.getAttribute("data-theme") === "dark" ? "dark" : "light";

  return createPortal(
    <AvatarCropDialogInner
      key={`${file.name}-${file.size}-${file.lastModified}`}
      file={file}
      pending={pending}
      error={error}
      theme={theme}
      onCancel={onCancel}
      onConfirm={onConfirm}
      onChooseAnother={onChooseAnother}
    />,
    document.body,
  );
}

function AvatarCropDialogInner({
  file,
  pending,
  error,
  theme,
  onCancel,
  onConfirm,
  onChooseAnother,
}: {
  file: File;
  pending: boolean;
  error: string | null;
  theme: "light" | "dark";
  onCancel: () => void;
  onConfirm: (blob: Blob) => void;
  onChooseAnother: () => void;
}) {
  const t = useTranslations("student.settings");
  const tA11y = useTranslations("a11y");
  const titleId = useId();
  const ledeId = useId();
  const statusId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<ImageSource | null>(null);
  const scaleRef = useRef(1);
  const defaultOffsetRef = useRef({ x: 0, y: 0 });
  const objectUrlRef = useRef<string | null>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);

  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [preparing, setPreparing] = useState(true);

  const closeIfAllowed = useCallback(() => {
    if (pending) {
      return;
    }
    onCancel();
  }, [onCancel, pending]);

  const clampOffset = useCallback((next: { x: number; y: number }) => {
    const image = imageRef.current;
    if (!image) {
      return next;
    }
    const scale = scaleRef.current;
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    const maxX = Math.max(0, (drawW - VIEW) / 2);
    const maxY = Math.max(0, (drawH - VIEW) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  }, []);

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    const scale = scaleRef.current;
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    const clamped = clampOffset(offset);

    ctx.clearRect(0, 0, VIEW, VIEW);
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(0, 0, VIEW, VIEW);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (VIEW - drawW) / 2 + clamped.x, (VIEW - drawH) / 2 + clamped.y, drawW, drawH);
  }, [clampOffset, offset]);

  useEffect(() => {
    let cancelled = false;

    const assignImage = (image: ImageSource) => {
      if (cancelled) {
        return;
      }
      const coverScale = VIEW / Math.min(image.width, image.height);
      const scale = coverScale * COVER_PAD;
      scaleRef.current = scale;

      const drawW = image.width * scale;
      const drawH = image.height * scale;
      const maxX = Math.max(0, (drawW - VIEW) / 2);
      const maxY = Math.max(0, (drawH - VIEW) / 2);
      const startOffset =
        image.height >= image.width
          ? { x: 0, y: maxY * PORTRAIT_FACE_BIAS }
          : { x: 0, y: 0 };
      defaultOffsetRef.current = {
        x: Math.min(maxX, Math.max(-maxX, startOffset.x)),
        y: Math.min(maxY, Math.max(-maxY, startOffset.y)),
      };

      imageRef.current = image;
      setOffset(defaultOffsetRef.current);
      setReady(true);
      setPreparing(false);
    };

    const loadWithBitmap = async () => {
      if (typeof createImageBitmap === "function") {
        try {
          const bitmap = await createImageBitmap(file, {
            imageOrientation: "from-image",
          } as ImageBitmapOptions);
          assignImage(bitmap);
          return;
        } catch {
          /* fall through */
        }
      }

      const url = URL.createObjectURL(file);
      objectUrlRef.current = url;
      const image = new Image();
      image.onload = () => assignImage(image);
      image.onerror = () => {
        if (!cancelled) {
          setLoadError(true);
          setPreparing(false);
          setReady(false);
        }
      };
      image.src = url;
    };

    void loadWithBitmap();

    return () => {
      cancelled = true;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      const current = imageRef.current;
      if (current && "close" in current && typeof current.close === "function") {
        current.close();
      }
      imageRef.current = null;
    };
  }, [file]);

  useEffect(() => {
    if (ready) {
      paint();
    }
  }, [paint, ready]);

  useEffect(() => {
    previouslyFocused.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = getFocusable(dialogRef.current);
    (focusable[0] ?? dialogRef.current)?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeIfAllowed();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [closeIfAllowed]);

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab" || !dialogRef.current) {
      return;
    }
    const focusable = getFocusable(dialogRef.current);
    if (focusable.length === 0) {
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const onStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!ready || pending) {
      return;
    }
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") {
      dx = PAN_STEP;
    } else if (event.key === "ArrowRight") {
      dx = -PAN_STEP;
    } else if (event.key === "ArrowUp") {
      dy = PAN_STEP;
    } else if (event.key === "ArrowDown") {
      dy = -PAN_STEP;
    } else {
      return;
    }
    event.preventDefault();
    setOffset((current) => clampOffset({ x: current.x + dx, y: current.y + dy }));
  };

  const resetCrop = () => {
    if (pending) {
      return;
    }
    setOffset(defaultOffsetRef.current);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!ready || pending) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) {
      return;
    }
    const dx = event.clientX - dragRef.current.x;
    const dy = event.clientY - dragRef.current.y;
    setOffset(
      clampOffset({
        x: dragRef.current.ox + dx,
        y: dragRef.current.oy + dy,
      }),
    );
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const exportCrop = () => {
    const image = imageRef.current;
    if (!image || pending || !ready) {
      return;
    }
    const out = document.createElement("canvas");
    out.width = STUDENT_AVATAR_OUTPUT_EDGE;
    out.height = STUDENT_AVATAR_OUTPUT_EDGE;
    const ctx = out.getContext("2d");
    if (!ctx) {
      return;
    }
    const ratio = STUDENT_AVATAR_OUTPUT_EDGE / VIEW;
    const scale = scaleRef.current * ratio;
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    const clamped = clampOffset(offset);
    ctx.fillStyle = "#0b1220";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      image,
      (STUDENT_AVATAR_OUTPUT_EDGE - drawW) / 2 + clamped.x * ratio,
      (STUDENT_AVATAR_OUTPUT_EDGE - drawH) / 2 + clamped.y * ratio,
      drawW,
      drawH,
    );
    out.toBlob(
      (blob) => {
        if (blob) {
          onConfirm(blob);
        }
      },
      "image/jpeg",
      0.92,
    );
  };

  const statusMessage = pending
    ? t("savingPhoto")
    : preparing
      ? t("preparingPhoto")
      : loadError
        ? t("cropLoadFailed")
        : error;

  return (
    <div className={styles.dialogRoot} role="presentation" data-theme={theme}>
      <button
        type="button"
        className={styles.dialogBackdrop}
        aria-label={tA11y("closeDialog")}
        disabled={pending}
        onClick={closeIfAllowed}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={ledeId}
        aria-busy={pending || preparing || undefined}
        className={styles.dialogPanel}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
      >
        <div className={styles.dialogHeader}>
          <div className={styles.dialogHeaderText}>
            <h2 id={titleId} className={styles.dialogTitle}>
              {t("cropTitle")}
            </h2>
            <p id={ledeId} className={styles.dialogLede}>
              {t("cropLede")}
            </p>
          </div>
          <button
            type="button"
            className={styles.dialogClose}
            onClick={closeIfAllowed}
            disabled={pending}
            aria-label={tA11y("closeDialog")}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.dialogBody}>
          <div
            className={styles.cropStage}
            role="application"
            tabIndex={0}
            aria-label={t("cropPreview")}
            onKeyDown={onStageKeyDown}
          >
            <div className={styles.cropFrame}>
              <canvas
                ref={canvasRef}
                width={VIEW}
                height={VIEW}
                className={styles.cropCanvas}
                aria-hidden="true"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              />
              <div className={styles.cropCircleMask} aria-hidden="true" />
            </div>
            <p className={styles.cropHint}>{t("cropDragHint")}</p>
          </div>

          <div className={styles.cropUtilityRow}>
            <button
              type="button"
              className={styles.textButton}
              disabled={pending || !ready}
              onClick={resetCrop}
            >
              {t("cropReset")}
            </button>
            <button
              type="button"
              className={styles.textButton}
              disabled={pending}
              onClick={onChooseAnother}
            >
              {t("cropChooseAnother")}
            </button>
          </div>

          <div id={statusId} className={styles.cropStatus} role="status" aria-live="polite">
            {statusMessage ? (
              <p className={error || loadError ? styles.statusErr : styles.statusInfo}>{statusMessage}</p>
            ) : null}
          </div>
        </div>

        <div className={styles.dialogFooter}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={pending}
            onClick={closeIfAllowed}
          >
            {t("cancelPhoto")}
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={pending || !ready || loadError}
            onClick={exportCrop}
          >
            {pending ? t("savingPhoto") : t("savePhoto")}
          </button>
        </div>
      </div>
    </div>
  );
}

function getFocusable(root: HTMLElement | null) {
  if (!root) {
    return [] as HTMLElement[];
  }
  return [
    ...root.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((el) => el.getAttribute("aria-hidden") !== "true");
}
