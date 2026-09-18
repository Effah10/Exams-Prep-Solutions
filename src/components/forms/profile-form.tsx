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
import { updateStudentProfileAction } from "@/lib/auth/actions";
import type { AuthProfile } from "@/lib/auth/types";
import { COUNTRIES } from "@/lib/constants/countries";
import type { CandidateType } from "@/types";
import { profileSchema, type AuthFormState } from "@/lib/validators/auth";

const initialState: AuthFormState = {};

type ProfileFormProps = {
  profile: AuthProfile;
};

export function ProfileForm({ profile }: ProfileFormProps) {
  const [state, formAction, pending] = useActionState(updateStudentProfileAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [candidateType, setCandidateType] = useState<CandidateType>(
    profile.candidateType ?? "school",
  );
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("student.settings");
  const messages = useCodedMessages();
  const locale = useLocale();

  return (
    <form
      className="space-y-4"
      action={formAction}
      noValidate
      onSubmit={(event) => {
        const formData = new FormData(event.currentTarget);
        const parsed = profileSchema.safeParse({
          fullName: formData.get("fullName"),
          phone: formData.get("phone"),
          countryCode: formData.get("countryCode"),
          candidateType: formData.get("candidateType"),
          schoolName: formData.get("schoolName") || undefined,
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
      {state.success ? <Alert variant="success">{messages.error(state.success)}</Alert> : null}
      {clientError || state.error ? (
        <Alert variant="error">{messages.error(clientError ?? state.error)}</Alert>
      ) : null}
      <Field id="fullName" label={t("fullName")} error={messages.field(fieldErrors, "fullName")}>
        <Input
          id="fullName"
          name="fullName"
          type="text"
          defaultValue={profile.fullName}
          required
          invalid={Boolean(messages.field(fieldErrors, "fullName"))}
        />
      </Field>
      <Field id="phone" label={t("phone")} error={messages.field(fieldErrors, "phone")}>
        <Input
          id="phone"
          name="phone"
          type="tel"
          defaultValue={profile.phone ?? ""}
          required
          invalid={Boolean(messages.field(fieldErrors, "phone"))}
        />
      </Field>
      <Field id="countryCode" label={t("country")} error={messages.field(fieldErrors, "countryCode")}>
        <Select id="countryCode" name="countryCode" defaultValue={profile.countryCode} required>
          {COUNTRIES.map((country) => (
            <option key={country.code} value={country.code}>
              {displayCountryName(country.code, locale)}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="candidateType" label={t("candidateType")} error={messages.field(fieldErrors, "candidateType")}>
        <Select
          id="candidateType"
          name="candidateType"
          value={candidateType}
          onChange={(event) => setCandidateType(event.target.value as CandidateType)}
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
            defaultValue={profile.schoolName ?? ""}
            invalid={Boolean(messages.field(fieldErrors, "schoolName"))}
          />
        </Field>
      ) : null}
      <Button type="submit" pending={pending} pendingLabel={messages.pleaseWait}>
        {t("save")}
      </Button>
    </form>
  );
}
