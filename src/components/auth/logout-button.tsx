"use client";

import { useFormStatus } from "react-dom";
import { useTranslations } from "next-intl";

import { logoutAction } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";

function LogoutSubmit() {
  const { pending } = useFormStatus();
  const t = useTranslations("common");

  return (
    <Button type="submit" variant="ghost" pending={pending} pendingLabel={t("pleaseWait")} className="w-full sm:w-auto">
      {t("logout")}
    </Button>
  );
}

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <LogoutSubmit />
    </form>
  );
}
