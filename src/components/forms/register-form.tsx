"use client";

import { useActionState, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { displayCountryName } from "@/i18n/display";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { registerStudentAction } from "@/lib/auth/actions";
import { COUNTRIES, DEFAULT_COUNTRY_CODE } from "@/lib/constants/countries";
import { appConfig } from "@/lib/config";
import { registerSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

export function RegisterForm() {
  const [state, formAction, pending] = useActionState(registerStudentAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [candidateType, setCandidateType] = useState("school");
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("auth.register");
  const messages = useCodedMessages();
  const locale = useLocale();

  return (
    <form
      className="space-y-4"
      action={formAction}
      noValidate
      onSubmit={(event) => {
        const formData = new FormData(event.currentTarget);
        const parsed = registerSchema.safeParse({
          fullName: formData.get("fullName"),
          email: formData.get("email"),
          phone: formData.get("phone"),
          countryCode: formData.get("countryCode"),
          candidateType: formData.get("candidateType"),
          schoolName: formData.get("schoolName") || undefined,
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
      <Field id="fullName" label={t("fullName")} error={messages.field(fieldErrors, "fullName")}>
        <Input
          id="fullName"
          name="fullName"
          type="text"
          autoComplete="name"
          required
          invalid={Boolean(messages.field(fieldErrors, "fullName"))}
        />
      </Field>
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
      <Field
        id="phone"
        label={t("phone")}
        hint={t("phoneHint")}
        error={messages.field(fieldErrors, "phone")}
      >
        <Input
          id="phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          required
          invalid={Boolean(messages.field(fieldErrors, "phone"))}
        />
      </Field>
      <Field id="countryCode" label={t("country")} error={messages.field(fieldErrors, "countryCode")}>
        <Select id="countryCode" name="countryCode" defaultValue={DEFAULT_COUNTRY_CODE} required>
          {COUNTRIES.map((country) => (
            <option key={country.code} value={country.code}>
              {displayCountryName(country.code, locale)}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id="candidateType"
        label={t("candidateType")}
        error={messages.field(fieldErrors, "candidateType")}
      >
        <Select
          id="candidateType"
          name="candidateType"
          value={candidateType}
          onChange={(event) => setCandidateType(event.target.value)}
          required
        >
          <option value="school">{t("schoolCandidate")}</option>
          <option value="private">{t("privateCandidate")}</option>
        </Select>
      </Field>
      {candidateType === "school" ? (
        <Field id="schoolName" label={t("schoolName")} error={messages.field(fieldErrors, "schoolName")}>
          <Input
            id="schoolName"
            name="schoolName"
            type="text"
            autoComplete="organization"
            invalid={Boolean(messages.field(fieldErrors, "schoolName"))}
          />
        </Field>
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
        {t("submit", { trialDays: appConfig.trialDays })}
      </Button>
    </form>
  );
}
