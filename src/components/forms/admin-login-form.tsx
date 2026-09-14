"use client";

import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { loginAdminAction } from "@/lib/auth/actions";
import { authRoutes } from "@/lib/constants/routes";
import { loginSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

type AdminLoginFormProps = {
  nextPath?: string;
  notice?: string;
  noticeVariant?: "error" | "success" | "info";
};

export function AdminLoginForm({ nextPath, notice, noticeVariant = "info" }: AdminLoginFormProps) {
  const [state, formAction, pending] = useActionState(loginAdminAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [showPassword, setShowPassword] = useState(false);

  const fieldErrors = clientErrors ?? state.fieldErrors;
  const errorMessage = clientError ?? state.error;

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
      {errorMessage ? <Alert variant="error">{errorMessage}</Alert> : null}
      {state.studentDenied ? (
        <p className="text-sm text-muted">
          <Link href={authRoutes.login} className="font-medium text-sea-blue hover:underline">
            Go to student login
          </Link>
        </p>
      ) : null}
      <Field id="admin-email" label="Email" error={firstFieldError(fieldErrors, "email")}>
        <Input
          id="admin-email"
          name="email"
          type="email"
          autoComplete="username"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "email"))}
        />
      </Field>
      <Field id="admin-password" label="Password" error={firstFieldError(fieldErrors, "password")}>
        <div className="relative">
          <Input
            id="admin-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            invalid={Boolean(firstFieldError(fieldErrors, "password"))}
            className="pr-12"
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 inline-flex min-w-11 items-center justify-center rounded-r-lg text-muted hover:text-sea-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((value) => !value)}
          >
            {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
          </button>
        </div>
      </Field>
      <Button type="submit" pending={pending} className="w-full">
        Log in
      </Button>
    </form>
  );
}
