"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  appRecoveryReloadConsumed,
  classifyAppRecoveryError,
  clearAppRecoveryReload,
  recoverOutdatedApplication,
} from "@/lib/app-recovery";
import { adminRoutes, authRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type AppErrorRecoveryProps = {
  error: Error & { digest?: string };
  reset: () => void;
  /** Prefer admin sign-in when the failure happened under /admin. */
  preferAdminSignIn?: boolean;
  className?: string;
};

export function AppErrorRecovery({
  error,
  reset,
  preferAdminSignIn = false,
  className,
}: AppErrorRecoveryProps) {
  const t = useTranslations("common");
  const kind = useMemo(() => classifyAppRecoveryError(error), [error]);
  const [loopBlocked, setLoopBlocked] = useState(false);
  // Hint once on first paint; do not re-query in an effect (avoids cascading renders).
  const [unsavedHint] = useState(() => {
    if (typeof document === "undefined") return false;
    return Boolean(document.querySelector("[data-unsaved='true'], [data-dirty='true']"));
  });

  useEffect(() => {
    // A successful paint after recovery clears the one-shot reload guard.
    if (kind === "generic") clearAppRecoveryReload();
  }, [kind]);

  const title = kind === "chunk"
    ? t("recovery.outdatedTitle")
    : kind === "session"
      ? t("recovery.sessionTitle")
      : t("errorTitle");
  const description = kind === "chunk"
    ? t("recovery.outdatedBody")
    : kind === "session"
      ? t("recovery.sessionBody")
      : t("errorDescription");
  const signInHref = preferAdminSignIn ? adminRoutes.login : authRoutes.login;

  function loadLatest() {
    if (appRecoveryReloadConsumed()) {
      setLoopBlocked(true);
      return;
    }
    const result = recoverOutdatedApplication(
      preferAdminSignIn ? `${adminRoutes.login}?notice=appUpdated` : undefined,
    );
    if (!result.ok) setLoopBlocked(true);
  }

  // Admin paths keep cream canvas + white panel + navy actions even if the root
  // boundary catches (layout-level failures). Segment admin/error.tsx is preferred.
  if (preferAdminSignIn) {
    return (
      <div
        className={cn("min-h-dvh px-4 py-16", className)}
        style={{ background: "#f3f4f2", color: "#12233f" }}
        role="alert"
      >
        <div
          className="mx-auto max-w-md rounded-[0.875rem] border px-5 py-6 text-center shadow-sm"
          style={{ background: "#ffffff", borderColor: "#dde5f1" }}
        >
          <h1 className="text-xl font-semibold" style={{ color: "#12233f" }}>
            {title}
          </h1>
          <p className="mt-2 text-sm leading-6" style={{ color: "#5b6b82" }}>
            {description}
          </p>
          {error.digest ? (
            <p className="mt-3 text-xs tabular-nums" style={{ color: "#5b6b82" }}>
              Ref {error.digest.slice(0, 12)}
            </p>
          ) : null}
          {unsavedHint ? (
            <p className="mt-3 text-sm leading-6" style={{ color: "#5b6b82" }} role="status">
              {t("recovery.unsavedHint")}
            </p>
          ) : null}
          {loopBlocked ? (
            <p className="mt-3 text-sm leading-6" style={{ color: "#5b6b82" }} role="status">
              {t("recovery.loopBlocked")}
            </p>
          ) : null}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {kind === "chunk" ? (
              <Button type="button" onClick={loadLatest} disabled={loopBlocked}>
                {t("recovery.loadLatest")}
              </Button>
            ) : null}
            {kind === "session" ? (
              <Button type="button" href={signInHref}>
                {t("recovery.signIn")}
              </Button>
            ) : null}
            {kind === "generic" && !loopBlocked ? (
              <Button type="button" onClick={reset}>
                {t("tryAgain")}
              </Button>
            ) : null}
            <Button type="button" variant="secondary" href={`${adminRoutes.questions}/import`}>
              {t("recovery.viewImports")}
            </Button>
            <Link
              className="text-sm font-semibold underline-offset-2 hover:underline"
              style={{ color: "#002b5b" }}
              href={adminRoutes.questions}
            >
              {t("backHome")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cn("mx-auto max-w-md px-4 py-16 text-center", className)}>
      <h1 className="text-xl font-semibold text-foreground">{title}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{description}</p>
      {unsavedHint ? (
        <p className="mt-3 text-sm leading-6 text-muted" role="status">
          {t("recovery.unsavedHint")}
        </p>
      ) : null}
      {loopBlocked ? (
        <p className="mt-3 text-sm leading-6 text-muted" role="status">
          {t("recovery.loopBlocked")}
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        {kind === "chunk" ? (
          <Button type="button" onClick={loadLatest} disabled={loopBlocked}>
            {t("recovery.loadLatest")}
          </Button>
        ) : null}
        {kind === "session" ? (
          <Button type="button" href={signInHref}>
            {t("recovery.signIn")}
          </Button>
        ) : null}
        {kind === "generic" ? (
          <Button type="button" onClick={reset}>
            {t("tryAgain")}
          </Button>
        ) : (
          <Button type="button" variant="secondary" onClick={reset}>
            {t("tryAgain")}
          </Button>
        )}
        {kind === "chunk" ? (
          <Link className="text-sm font-semibold text-foreground underline-offset-2 hover:underline" href={signInHref}>
            {t("recovery.signIn")}
          </Link>
        ) : null}
      </div>
    </div>
  );
}
