"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  excludeRankingEntryAction,
  redactRankingNicknameAction,
  reinstateRankingEntryAction,
  restoreRankingNicknameAction,
  setRankingDemoAction,
} from "@/lib/admin/ranking-actions";
import type { RankingModerationItem, RankingModerationQueue } from "@/lib/admin/ranking-moderation";
import { adminRoutes } from "@/lib/constants/routes";
import operations from "@/components/admin/operations.module.css";
import styles from "./admin-rankings.module.css";

type ActionName = "exclude" | "reinstate" | "redact" | "restore";

export function AdminRankingsView({
  status,
  queue,
  query,
  page,
  demoEnabled = false,
}: {
  status: "ok" | "unavailable" | "error" | "forbidden";
  queue: RankingModerationQueue | null;
  query: string;
  page: number;
  demoEnabled?: boolean;
}) {
  const t = useTranslations("admin.rankings");
  const pagination = useTranslations("student.plans.receipt");
  const router = useRouter();
  const [search, setSearch] = useState(query);
  const [target, setTarget] = useState<{ item: RankingModerationItem; action: ActionName } | null>(null);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [demoSamples, setDemoSamples] = useState(demoEnabled);
  const [pending, start] = useTransition();

  if (status !== "ok" || !queue) {
    const key = status === "unavailable" ? "unavailable" : status === "forbidden" ? "forbidden" : "error";
    return <section className={styles.state} role={status === "error" ? "alert" : "status"}><h1>{t(`${key}Title`)}</h1><p>{t(`${key}Body`)}</p></section>;
  }

  const submit = () => {
    if (!target) return;
    const action = target.action === "exclude"
      ? excludeRankingEntryAction
      : target.action === "reinstate"
        ? reinstateRankingEntryAction
        : target.action === "redact"
          ? redactRankingNicknameAction
          : restoreRankingNicknameAction;
    setMessage(null);
    start(async () => {
      const result = await action(target.item.entryId, reason);
      if (result.status === "error") {
        setMessage(t(`errors.${result.code}` as "errors.generic"));
        return;
      }
      setTarget(null);
      setReason("");
      router.refresh();
    });
  };

  return (
    <div className={styles.page}>
      <header>
        <h1 className={operations.heading}>{t("title")}</h1>
        <p>{t("description")}</p>
      </header>
      <section className={styles.demoPanel} aria-labelledby="ranking-demo-settings">
        <div>
          <h2 id="ranking-demo-settings">{t("demoTitle")}</h2>
          <p>{t("demoBody")}</p>
        </div>
        <Button
          variant={demoSamples ? "danger" : "brand"}
          className="!min-h-10"
          disabled={pending}
          onClick={() => {
            const next = !demoSamples;
            setMessage(null);
            start(async () => {
              const result = await setRankingDemoAction(next);
              if (result.status === "error") {
                setMessage(t(`errors.${result.code}` as "errors.generic"));
                return;
              }
              setDemoSamples(result.enabled);
              router.refresh();
            });
          }}
        >
          {demoSamples ? t("demoDisable") : t("demoEnable")}
        </Button>
      </section>
      <form
        className={styles.search}
        onSubmit={(event) => {
          event.preventDefault();
          const params = new URLSearchParams();
          if (search.trim()) params.set("q", search.trim());
          router.replace(params.size ? `${adminRoutes.rankings}?${params}` : adminRoutes.rankings);
        }}
      >
        <label>
          <span>{t("search")}</span>
          <Input value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <Button type="submit" variant="brand">{t("searchAction")}</Button>
      </form>
      {queue.items.length === 0 ? <p className={styles.note}>{t("empty")}</p> : (
        <div className={operations.panel + " " + operations.tableWrap}>
        <table className={operations.table}><tbody>
          {queue.items.map((item) => (
            <tr key={item.entryId}>
              <td>
                <h2>{item.nicknameRedacted ? t("redacted") : item.nickname}</h2>
                <p>{item.paperTitle && item.paperTitle !== item.subjectName ? item.paperTitle + " · " : ""}{item.subjectName} · {item.year ? item.year + " · " : ""} {t("version", { version: item.cohortVersion })}</p>
                <p>{t("score", { value: item.score })} · {t(`visibility.${item.visibility}` as "visibility.excluded")} · {item.attemptStatus}</p>
                {item.nicknameFrozen !== item.nickname || item.nicknameRedacted ? <p>{t("frozen", { nickname: item.nicknameFrozen })}</p> : null}
              </td>
              <td><div className={styles.actions}>
                {item.excluded ? (
                  <Button variant="brandOutline" className="!min-h-10" onClick={() => { setTarget({ item, action: "reinstate" }); setReason(""); }}>{t("reinstate")}</Button>
                ) : (
                  <Button variant="danger" className="!min-h-10" onClick={() => { setTarget({ item, action: "exclude" }); setReason(""); }}>{t("exclude")}</Button>
                )}
                {item.nicknameRedacted ? (
                  <Button variant="brandOutline" className="!min-h-10" onClick={() => { setTarget({ item, action: "restore" }); setReason(""); }}>{t("restoreNickname")}</Button>
                ) : (
                  <Button variant="brandOutline" className="!min-h-10" onClick={() => { setTarget({ item, action: "redact" }); setReason(""); }}>{t("redact")}</Button>
                )}
              </div></td>
            </tr>
          ))}
        </tbody></table></div>
      )}
      <nav className={operations.actions} aria-label={t("title")}>
        {page > 1 ? <a className={operations.button} href={"?" + new URLSearchParams({ q: query, page: String(page - 1) })} aria-label={pagination("previousPage")}>←</a> : null}
        <span>{page} / {Math.max(1, Math.min(51, Math.ceil(queue.total / 20)))}</span>
        {page < 51 && page * 20 < queue.total ? <a className={operations.button} href={"?" + new URLSearchParams({ q: query, page: String(page + 1) })} aria-label={pagination("nextPage")}>→</a> : null}
      </nav>
      <p className={styles.note}>{t("scope", { count: queue.total })}</p>
      {message ? <p role="alert">{message}</p> : null}
      <Dialog
        open={target !== null}
        onClose={() => setTarget(null)}
        title={target ? t(`dialog.${target.action}`) : t("title")}
        description={t("reasonHelp")}
      >
        <label className={styles.reason}>
          <span>{t("reason")}</span>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={4} />
        </label>
        <div className={styles.actions}>
          <Button variant="brand" disabled={pending || reason.trim().length < 8} onClick={submit}>{t("confirm")}</Button>
          <Button variant="brandOutline" disabled={pending} onClick={() => setTarget(null)}>{t("cancel")}</Button>
        </div>
      </Dialog>
    </div>
  );
}
