"use client";

import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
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
  const t = useTranslations("auth.admin");
  const tA11y = useTranslations("a11y");
  const messages = useCodedMessages();

  const fieldErrors = clientErrors ?? state.fieldErrors;
  const errorMessage = messages.error(clientError ?? state.error);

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
      {errorMessage ? <Alert variant="error">{errorMessage}</Alert> : null}
      {state.studentDenied ? (
        <p className="text-sm text-muted">
          <Link href={authRoutes.login} className="font-medium text-sea-blue hover:underline">
            {t("studentLogin")}
          </Link>
        </p>
      ) : null}
      <Field id="admin-email" label={t("email")} error={messages.field(fieldErrors, "email")}>
        <Input
          id="admin-email"
          name="email"
          type="email"
          autoComplete="username"
          required
          invalid={Boolean(messages.field(fieldErrors, "email"))}
        />
      </Field>
      <Field id="admin-password" label={t("password")} error={messages.field(fieldErrors, "password")}>
        <div className="relative">
          <Input
            id="admin-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            invalid={Boolean(messages.field(fieldErrors, "password"))}
            className="pr-12"
          />
          <button
            type="button"
            className="absolute inset-y-0 right-0 inline-flex min-w-11 items-center justify-center rounded-r-lg text-muted hover:text-sea-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
            aria-label={showPassword ? tA11y("hidePassword") : tA11y("showPassword")}
            aria-pressed={showPassword}
            onClick={() => setShowPassword((value) => !value)}
          >
            {showPassword ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
          </button>
        </div>
      </Field>
      <Button type="submit" pending={pending} pendingLabel={messages.pleaseWait} className="w-full">
        {t("submit")}
      </Button>
    </form>
  );
}
