"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";

import styles from "@/components/admin/import/import.module.css";

/** Full-viewport figure preview above the admin shell; Escape or Close dismisses. */
export function AssetLightbox({
  src,
  closeLabel,
  onClose,
}: {
  src: string;
  closeLabel: string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className={styles.assetLightbox}
      role="dialog"
      aria-modal="true"
      aria-label={closeLabel}
      data-testid="import-asset-lightbox"
      onClick={onClose}
    >
      <div className={styles.assetLightboxFrame} onClick={(event) => event.stopPropagation()}>
        <button type="button" className={styles.assetLightboxClose} onClick={onClose} data-testid="import-asset-lightbox-close">
          {closeLabel}
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" />
      </div>
    </div>,
    document.body,
  );
}
