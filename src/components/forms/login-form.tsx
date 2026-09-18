"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { loginAction } from "@/lib/auth/actions";
import { authRoutes } from "@/lib/constants/routes";
import { loginSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

type LoginFormProps = {
  nextPath?: string;
  notice?: string;
  noticeVariant?: "error" | "success" | "info";
};

export function LoginForm({ nextPath, notice, noticeVariant = "info" }: LoginFormProps) {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const t = useTranslations("auth.login");
  const messages = useCodedMessages();
  const fieldErrors = clientErrors ?? state.fieldErrors;

  return (
    <form
      className="space-y-4"
      action={formAction}
      noValidate
      onSubmit={(event) => {
        const formData = new FormData(event.currentTarget);
        const parsed = loginSchema.safeParse({
          email: formData.get("email"),
          password: formData.get("password"),
          next: formData.get("next") || undefined,
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("loginInvalid");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {nextPath ? <input type="hidden" name="next" value={nextPath} /> : null}
      {notice ? <Alert variant={noticeVariant}>{notice}</Alert> : null}
      {clientError || state.error ? (
        <Alert variant="error">{messages.error(clientError ?? state.error)}</Alert>
      ) : null}
      <Field id="email" label={t("email")} error={messages.field(fieldErrors, "email")}>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          invalid={Boolean(messages.field(fieldErrors, "email"))}
        />
      </Field>
      <Field id="password" label={t("password")} error={messages.field(fieldErrors, "password")}>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          invalid={Boolean(messages.field(fieldErrors, "password"))}
        />
      </Field>
      <div className="flex justify-end">
        <Link href={authRoutes.forgotPassword} className="text-sm font-medium text-sea-blue hover:underline">
          {t("forgot")}
        </Link>
      </div>
      <Button type="submit" pending={pending} pendingLabel={messages.pleaseWait} className="w-full">
        {t("submit")}
      </Button>
    </form>
  );
}
