"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { forgotPasswordAction } from "@/lib/auth/actions";
import { forgotPasswordSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("auth.forgot");
  const messages = useCodedMessages();

  return (
    <form
      className="space-y-4"
      action={formAction}
      noValidate
      onSubmit={(event) => {
        const parsed = forgotPasswordSchema.safeParse({
          email: new FormData(event.currentTarget).get("email"),
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("forgotEmail");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {state.success ? <Alert variant="success">{messages.error(state.success)}</Alert> : null}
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
      <Button type="submit" pending={pending} pendingLabel={messages.pleaseWait} className="w-full">
        {t("submit")}
      </Button>
    </form>
  );
}
