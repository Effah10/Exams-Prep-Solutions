"use client";

import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { resetPasswordAction } from "@/lib/auth/actions";
import { resetPasswordSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

export function ResetPasswordForm() {
  const [state, formAction, pending] = useActionState(resetPasswordAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const fieldErrors = clientErrors ?? state.fieldErrors;

  if (state.success) {
    return (
      <div className="space-y-4">
        <Alert variant="success">{state.success}</Alert>
        <Button href={state.homePath ?? "/"} className="w-full">
          Continue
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
          setClientError("Please correct the highlighted fields.");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {clientError || state.error ? <Alert variant="error">{clientError ?? state.error}</Alert> : null}
      <Field
        id="password"
        label="New password"
        hint="At least 8 characters."
        error={firstFieldError(fieldErrors, "password")}
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "password"))}
        />
      </Field>
      <Field
        id="confirmPassword"
        label="Confirm new password"
        error={firstFieldError(fieldErrors, "confirmPassword")}
      >
        <Input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "confirmPassword"))}
        />
      </Field>
      <Button type="submit" pending={pending} className="w-full">
        Update password
      </Button>
    </form>
  );
}
