"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";

export function ReceiptControls({ reference }: { reference: string }) {
  const t = useTranslations("student.plans.receipt");
  const [copied, setCopied] = useState(false);
  return (
    <>
      <button type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(reference); setCopied(true); }
        catch { setCopied(false); }
      }}>{t(copied ? "copied" : "copyReference")}</button>
      <a href={`/student/payments/receipt/${encodeURIComponent(reference)}/pdf`}>{t("downloadPdf")}</a>
      <button type="button" onClick={() => window.print()}>{t("printReceipt")}</button>
    </>
  );
}
