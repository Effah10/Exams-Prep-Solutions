"use client";

import { Ban, Copy, MoreHorizontal, Pause, PencilLine, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { updatePromotionStatusAction } from "@/lib/admin/promotion-actions";
import { ActionMenu, type ActionMenuItem } from "@/components/admin/content/exam-paper-ui";
import { Dialog } from "@/components/ui/dialog";
import styles from "./operations.module.css";
import drawerStyles from "./promotion-drawer.module.css";

const actions = { paused: "pause", expired: "expire", active: "activate" } as const;
const icons = { paused: <Pause aria-hidden="true" size={16} />, expired: <Ban aria-hidden="true" size={16} />, active: <Play aria-hidden="true" size={16} /> };
const order = ["active", "paused", "expired"] as const;

export function PromotionControls({ id, code, name, status, editHref }: { id: string; code: string; name: string; status: string; editHref: string }) {
  const t = useTranslations("admin.promotions");
  const common = useTranslations("admin.rankings");
  const [copy, setCopy] = useState<"copied" | "copyFailed" | null>(null);
  const [next, setNext] = useState<keyof typeof actions | null>(null);

  useEffect(() => {
    if (copy !== "copied") return;
    const timer = window.setTimeout(() => setCopy(null), 2500);
    return () => window.clearTimeout(timer);
  }, [copy]);

  const items: ActionMenuItem[] = [
    {
      key: "copy",
      label: t("copyCode"),
      icon: <Copy aria-hidden="true" size={16} />,
      onSelect: async () => {
        try {
          await navigator.clipboard.writeText(code);
          setCopy("copied");
        } catch {
          setCopy("copyFailed");
        }
      },
    },
    ...order
      .filter((value) => value !== status)
      .map((value) => ({
        key: value,
        label: t(actions[value]),
        icon: icons[value],
        tone: value === "expired" ? ("danger" as const) : undefined,
        onSelect: () => setNext(value),
      })),
  ];

  return (
    <>
      <div className={drawerStyles.rowActions}>
        <Link
          className={`${styles.button} ${drawerStyles.compactButton}`}
          href={editHref}
          scroll={false}
          aria-label={t("editNamed", { name })}
          data-testid="promotion-edit-link"
        >
          <PencilLine aria-hidden="true" size={16} />
          <span>{t("editShort")}</span>
        </Link>
        <ActionMenu
          label={t("moreActions", { code })}
          trigger={<MoreHorizontal aria-hidden="true" size={18} />}
          items={items}
          iconOnly
          floating
        />
      </div>
      {copy ? (
        <p role="status" className={copy === "copied" ? drawerStyles.copyNote : `${drawerStyles.copyNote} ${drawerStyles.copyNoteError}`} data-testid="promotion-copy-status">
          {t(copy)}
        </p>
      ) : null}
      <Dialog open={next !== null} title={t("confirmTitle")} description={t("confirmBody", { code })} onClose={() => setNext(null)}>
        {next ? <form action={updatePromotionStatusAction} className={styles.actions}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value={next} />
          <button type="submit" className={styles.button + " " + (next === "expired" ? drawerStyles.danger : styles.primary)}>{t(actions[next])}</button>
          <button type="button" className={styles.button} onClick={() => setNext(null)}>{common("cancel")}</button>
        </form> : null}
      </Dialog>
    </>
  );
}
