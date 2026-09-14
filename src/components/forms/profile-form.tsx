"use client";

import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
          setClientError("Please correct the highlighted fields.");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {state.success ? <Alert variant="success">{state.success}</Alert> : null}
      {clientError || state.error ? <Alert variant="error">{clientError ?? state.error}</Alert> : null}
      <Field id="fullName" label="Full name" error={firstFieldError(fieldErrors, "fullName")}>
        <Input
          id="fullName"
          name="fullName"
          type="text"
          defaultValue={profile.fullName}
          required
          invalid={Boolean(firstFieldError(fieldErrors, "fullName"))}
        />
      </Field>
      <Field id="phone" label="Phone number" error={firstFieldError(fieldErrors, "phone")}>
        <Input
          id="phone"
          name="phone"
          type="tel"
          defaultValue={profile.phone ?? ""}
          required
          invalid={Boolean(firstFieldError(fieldErrors, "phone"))}
        />
      </Field>
      <Field id="countryCode" label="Country" error={firstFieldError(fieldErrors, "countryCode")}>
        <Select id="countryCode" name="countryCode" defaultValue={profile.countryCode} required>
          {COUNTRIES.map((country) => (
            <option key={country.code} value={country.code}>
              {country.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="candidateType" label="Candidate type" error={firstFieldError(fieldErrors, "candidateType")}>
        <Select
          id="candidateType"
          name="candidateType"
          value={candidateType}
          onChange={(event) => setCandidateType(event.target.value as CandidateType)}
          required
        >
          <option value="school">School candidate</option>
          <option value="private">Private candidate</option>
        </Select>
      </Field>
      {candidateType === "school" ? (
        <Field id="schoolName" label="School name" error={firstFieldError(fieldErrors, "schoolName")}>
          <Input
            id="schoolName"
            name="schoolName"
            type="text"
            defaultValue={profile.schoolName ?? ""}
            invalid={Boolean(firstFieldError(fieldErrors, "schoolName"))}
          />
        </Field>
      ) : null}
      <Button type="submit" pending={pending}>
        Save profile
      </Button>
    </form>
  );
}
