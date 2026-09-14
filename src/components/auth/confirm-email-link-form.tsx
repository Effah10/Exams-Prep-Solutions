"use client";

import { useFormStatus } from "react-dom";

import { completeEmailLinkAction } from "@/lib/auth/complete-email-link";
import { Button } from "@/components/ui/button";

function ContinueButton({ label }: { label: string }) {
  const { pending } = useFormStatus();

  return (
    <Button type="submit" pending={pending} className="w-full">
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
