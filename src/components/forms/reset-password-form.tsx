"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { resetPasswordAction } from "@/lib/auth/actions";
import { resetPasswordSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState(resetPasswordAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("auth.reset");
  const messages = useCodedMessages();

  if (state.success) {
    return (
      <div className="space-y-4">
        <Alert variant="success">{messages.error(state.success)}</Alert>
        <Button href={state.homePath ?? "/"} className="w-full">
          {t("continue")}
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      action={formAction}
      noValidate
      onSubmit={(event) => {
        const formData = new FormData(event.currentTarget);
        const parsed = resetPasswordSchema.safeParse({
          password: formData.get("password"),
          confirmPassword: formData.get("confirmPassword"),
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("formInvalid");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {clientError || state.error ? (
        <Alert variant="error">{messages.error(clientError ?? state.error)}</Alert>
      ) : null}
      <Field
        id="password"
        label={t("password")}
        hint={t("passwordHint")}
        error={messages.field(fieldErrors, "password")}
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          invalid={Boolean(messages.field(fieldErrors, "password"))}
        />
      </Field>
      <Field
        id="confirmPassword"
        label={t("confirmPassword")}
        error={messages.field(fieldErrors, "confirmPassword")}
      >
        <Input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          invalid={Boolean(messages.field(fieldErrors, "confirmPassword"))}
        />
      </Field>
      <Button type="submit" pending={pending} pendingLabel={messages.pleaseWait} className="w-full">
        {t("submit")}
      </Button>
    </form>
  );
}
