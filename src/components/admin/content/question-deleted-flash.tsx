"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";

import c from "@/components/admin/content/admin-content.module.css";
import { cn } from "@/utils/cn";

const FLASH_KEY = "eps.questionDeletedFlash";

export function rememberQuestionDeletedFlash() {
  try {
    sessionStorage.setItem(FLASH_KEY, "1");
  } catch {
    /* private mode */
  }
}

export function QuestionDeletedFlash() {
  const t = useTranslations("admin.questionBank.notices");
  const [show, setShow] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(FLASH_KEY) !== "1") return;
      sessionStorage.removeItem(FLASH_KEY);
      queueMicrotask(() => setShow(true));
    } catch {
      /* ignore */
    }
  }, []);

  if (!show) return null;
  return (
    <p className={cn(c.banner, c.bannerSuccess)} role="status" data-testid="question-deleted-toast">
      {t("questionDeleted")}
    </p>
  );
}
