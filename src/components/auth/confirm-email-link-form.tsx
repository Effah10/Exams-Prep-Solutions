"use client";

import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import { completeEmailLinkAction } from "@/lib/auth/complete-email-link";
import { Button } from "@/components/ui/button";

function ContinueButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  const t = useTranslations("common");

  return (
    <Button type="submit" pending={pending} pendingLabel={t("pleaseWait")} className="w-full">
      {label}
    </Button>
  );
}

type ConfirmEmailLinkFormProps = {
  code?: string;
  tokenHash?: string;
  type?: string;
  next?: string;
  label: string;
};

export function ConfirmEmailLinkForm({
  code,
  tokenHash,
  type,
  next,
  label,
}: ConfirmEmailLinkFormProps) {
  return (
    <form action={completeEmailLinkAction} className="space-y-4">
      {code ? <input type="hidden" name="code" value={code} /> : null}
      {tokenHash ? <input type="hidden" name="token_hash" value={tokenHash} /> : null}
      {type ? <input type="hidden" name="type" value={type} /> : null}
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <ContinueButton label={label} />
    </form>
  );
}
