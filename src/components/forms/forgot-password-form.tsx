"use client";

import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { forgotPasswordAction } from "@/lib/auth/actions";
import { forgotPasswordSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

export function ForgotPasswordForm() {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const fieldErrors = clientErrors ?? state.fieldErrors;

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
          setClientError("Enter the email address for your account.");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {state.success ? <Alert variant="success">{state.success}</Alert> : null}
      {clientError || state.error ? <Alert variant="error">{clientError ?? state.error}</Alert> : null}
      <Field id="email" label="Email" error={firstFieldError(fieldErrors, "email")}>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "email"))}
        />
      </Field>
      <Button type="submit" pending={pending} className="w-full">
        Send reset link
      </Button>
    </form>
  );
}
