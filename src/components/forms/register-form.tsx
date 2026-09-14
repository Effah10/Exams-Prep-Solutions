"use client";

import { useActionState, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, firstFieldError } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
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
          setClientError("Please correct the highlighted fields.");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {clientError || state.error ? <Alert variant="error">{clientError ?? state.error}</Alert> : null}
      <Field id="fullName" label="Full name" error={firstFieldError(fieldErrors, "fullName")}>
        <Input
          id="fullName"
          name="fullName"
          type="text"
          autoComplete="name"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "fullName"))}
        />
      </Field>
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
      <Field
        id="phone"
        label="Phone number"
        hint="Use a mobile number we can reach you on, including MTN."
        error={firstFieldError(fieldErrors, "phone")}
      >
        <Input
          id="phone"
          name="phone"
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          required
          invalid={Boolean(firstFieldError(fieldErrors, "phone"))}
        />
      </Field>
      <Field id="countryCode" label="Country" error={firstFieldError(fieldErrors, "countryCode")}>
        <Select id="countryCode" name="countryCode" defaultValue={DEFAULT_COUNTRY_CODE} required>
          {COUNTRIES.map((country) => (
            <option key={country.code} value={country.code}>
              {country.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id="candidateType"
        label="Candidate type"
        error={firstFieldError(fieldErrors, "candidateType")}
      >
        <Select
          id="candidateType"
          name="candidateType"
          value={candidateType}
          onChange={(event) => setCandidateType(event.target.value)}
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
            autoComplete="organization"
            invalid={Boolean(firstFieldError(fieldErrors, "schoolName"))}
          />
        </Field>
      ) : null}
      <Field
        id="password"
        label="Password"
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
        label="Confirm password"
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
        Start {appConfig.trialDays}-day trial
      </Button>
    </form>
  );
}
