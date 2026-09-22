"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import styles from "@/components/student/student-settings.module.css";

type Props = {
  open: boolean;
  file: File | null;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (blob: Blob) => void;
};

const VIEW = 280;

export function AvatarCropDialog({ open, file, pending, error, onCancel, onConfirm }: Props) {
  if (!open || !file) {
    return null;
  }

  return (
    <AvatarCropDialogInner
      key={`${file.name}-${file.size}-${file.lastModified}`}
      file={file}
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

function AvatarCropDialogInner({
  file,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  file: File;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (blob: Blob) => void;
}) {
  const t = useTranslations("student.settings");
  const titleId = useId();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      imageRef.current = image;
      const minEdge = Math.min(image.width, image.height);
      const base = VIEW / minEdge;
      image.dataset.baseScale = String(base);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setReady(true);
    };
    image.onerror = () => {
      imageRef.current = null;
      setReady(false);
    };
    image.src = url;
    return () => {
      URL.revokeObjectURL(url);
      imageRef.current = null;
    };
  }, [file]);

  useEffect(() => {
    if (!ready) {
      return;
    }
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) {
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }
    const base = Number(image.dataset.baseScale || "1");
    const scale = base * zoom;
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    const maxX = Math.max(0, (drawW - VIEW) / 2);
    const maxY = Math.max(0, (drawH - VIEW) / 2);
    const ox = Math.min(maxX, Math.max(-maxX, offset.x));
    const oy = Math.min(maxY, Math.max(-maxY, offset.y));

    ctx.clearRect(0, 0, VIEW, VIEW);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, VIEW, VIEW);
    ctx.drawImage(image, (VIEW - drawW) / 2 + ox, (VIEW - drawH) / 2 + oy, drawW, drawH);
  }, [offset, ready, zoom]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) {
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, pending]);

  const clampOffset = (next: { x: number; y: number }, nextZoom = zoom) => {
    const image = imageRef.current;
    if (!image) {
      return next;
    }
    const base = Number(image.dataset.baseScale || "1");
    const scale = base * nextZoom;
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    const maxX = Math.max(0, (drawW - VIEW) / 2);
    const maxY = Math.max(0, (drawH - VIEW) / 2);
    return {
      x: Math.min(maxX, Math.max(-maxX, next.x)),
      y: Math.min(maxY, Math.max(-maxY, next.y)),
    };
  };

  const exportCrop = () => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    canvas.toBlob(
      (blob) => {
        if (blob) {
          onConfirm(blob);
        }
      },
      "image/jpeg",
      0.92,
    );
  };

  return (
    <div className={styles.dialogRoot} role="presentation">
      <button type="button" className={styles.dialogBackdrop} aria-label={t("cancel")} onClick={onCancel} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={styles.dialogPanel}
      >
        <h2 id={titleId} className={styles.dialogTitle}>
          {t("cropTitle")}
        </h2>
        <p className={styles.dialogLede}>{t("cropLede")}</p>
        <div className={styles.cropStage}>
          <canvas
            ref={canvasRef}
            width={VIEW}
            height={VIEW}
            className={styles.cropCanvas}
            aria-label={t("cropPreview")}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
            }}
            onPointerMove={(event) => {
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
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
          />
        </div>
        <div className={styles.cropControls}>
          <label className={styles.cropControl}>
            <span>{t("cropZoom")}</span>
            <input
              type="range"
              min={1}
              max={3}
              step={0.05}
              value={zoom}
              onChange={(event) => {
                const nextZoom = Number(event.target.value);
                setZoom(nextZoom);
                setOffset((current) => clampOffset(current, nextZoom));
              }}
            />
          </label>
          <label className={styles.cropControl}>
            <span>{t("cropPanX")}</span>
            <input
              type="range"
              min={-150}
              max={150}
              step={1}
              value={offset.x}
              onChange={(event) =>
                setOffset((current) => clampOffset({ ...current, x: Number(event.target.value) }))
              }
            />
          </label>
          <label className={styles.cropControl}>
            <span>{t("cropPanY")}</span>
            <input
              type="range"
              min={-150}
              max={150}
              step={1}
              value={offset.y}
              onChange={(event) =>
                setOffset((current) => clampOffset({ ...current, y: Number(event.target.value) }))
              }
            />
          </label>
        </div>
        {error ? <p className={styles.statusErr}>{error}</p> : null}
        <div className={styles.dialogActions}>
          <button type="button" className={styles.secondaryButton} disabled={pending} onClick={onCancel}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={pending || !ready}
            onClick={exportCrop}
          >
            {pending ? t("uploading") : t("savePhoto")}
          </button>
        </div>
      </div>
    </div>
  );
}
