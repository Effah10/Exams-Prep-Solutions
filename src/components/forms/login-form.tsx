"use client";

import { useActionState, useState } from "react";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
          setClientError("Enter a valid email and password.");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {nextPath ? <input type="hidden" name="next" value={nextPath} /> : null}
      {notice ? <Alert variant={noticeVariant}>{notice}</Alert> : null}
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
      <Field id="password" label="Password" error={firstFieldError(fieldErrors, "password")}>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "password"))}
        />
      </Field>
      <div className="flex justify-end">
        <Link href={authRoutes.forgotPassword} className="text-sm font-medium text-sea-blue hover:underline">
          Forgot password?
        </Link>
      </div>
      <Button type="submit" pending={pending} className="w-full">
        Log in
      </Button>
    </form>
  );
}
