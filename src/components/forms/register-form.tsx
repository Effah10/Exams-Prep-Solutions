"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Lock, Mail, User } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { PasswordMatch, PasswordRequirements } from "@/components/forms/password-requirements";
import { PhoneField } from "@/components/forms/phone-field";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { displayCountryName } from "@/i18n/display";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { registerStudentAction } from "@/lib/auth/actions";
import {
  firstRegisterFieldError,
  registerStepForFieldErrors,
  type RegisterStep,
} from "@/lib/auth/register-flow";
import { COUNTRIES, DEFAULT_COUNTRY_CODE } from "@/lib/constants/countries";
import { DEFAULT_PHONE_COUNTRY, type CallingCountry } from "@/lib/phone/parse";
import { authRoutes } from "@/lib/constants/routes";
import {
  formFieldErrors,
  registerDetailsSchema,
  registerPreparationSchema,
  registerSchema,
  registerSecuritySchema,
  type AuthFormState,
} from "@/lib/validators/auth";
import { cn } from "@/utils/cn";
import loginStyles from "@/components/forms/login-form.module.css";
import styles from "@/components/forms/register-form.module.css";

const initialState: AuthFormState = {};

const STEP_KEYS = {
  1: "stepDetails",
  2: "stepPreparation",
  3: "stepSecurity",
} as const;

export function RegisterForm() {
  const [state, formAction, pending] = useActionState(registerStudentAction, initialState);
  const [step, setStep] = useState<RegisterStep>(1);
  const [motion, setMotion] = useState<"forward" | "back">("forward");
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState<CallingCountry>(DEFAULT_PHONE_COUNTRY);
  const [countryCode, setCountryCode] = useState<string>(DEFAULT_COUNTRY_CODE);
  const [candidateType, setCandidateType] = useState("school");
  const [schoolName, setSchoolName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stepFocus = useRef<"none" | "heading">("none");
  const [seenActionState, setSeenActionState] = useState(state);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("auth.register");
  const messages = useCodedMessages();
  const locale = useLocale();
  const schoolRequired = candidateType === "school";
  const stepTitle = t(STEP_KEYS[step]);
  const alertMessage = messages.error(clientError ?? (step === 3 || state.fieldErrors ? state.error : undefined));

  if (state !== seenActionState) {
    setSeenActionState(state);
    if (state.fieldErrors) {
      setClientErrors(state.fieldErrors);
      setStep(registerStepForFieldErrors(state.fieldErrors));
    } else if (state.error) {
      setStep(3);
    }
  }

  useEffect(() => {
    if (stepFocus.current === "heading") {
      stepFocus.current = "none";
      headingRef.current?.focus();
      return;
    }

    const errors = clientErrors ?? state.fieldErrors;
    const field = firstRegisterFieldError(errors, step);
    if (field && errors?.[field]?.[0]) {
      document.getElementById(field)?.focus();
    }
  }, [step, clientErrors, state.fieldErrors]);

  const payload = {
    fullName,
    email,
    phone,
    phoneCountry,
    countryCode,
    candidateType,
    schoolName: schoolName || undefined,
    password,
    confirmPassword,
  };

  const showFieldError = (name: string) => messages.field(fieldErrors, name);

  const focusFirstError = (errors: AuthFormState["fieldErrors"], nextStep: RegisterStep) => {
    const field = firstRegisterFieldError(errors, nextStep);
    window.requestAnimationFrame(() => {
      if (field) {
        document.getElementById(field)?.focus();
      }
    });
  };

  const validateStep = (current: RegisterStep) => {
    const parsed =
      current === 1
        ? registerDetailsSchema.safeParse(payload)
        : current === 2
          ? registerPreparationSchema.safeParse(payload)
          : registerSecuritySchema.safeParse(payload);

    if (!parsed.success) {
      const errors = formFieldErrors(parsed.error);
      setClientErrors(errors);
      setClientError(undefined);
      focusFirstError(errors, current);
      return false;
    }

    setClientErrors(undefined);
    setClientError(undefined);
    return true;
  };

  const goTo = (next: RegisterStep) => {
    if (next === step || pending) {
      return;
    }

    if (next > step) {
      for (let current = step; current < next; current += 1) {
        if (!validateStep(current as RegisterStep)) {
          return;
        }
      }
      setMotion("forward");
    } else {
      setClientErrors(undefined);
      setClientError(undefined);
      setMotion("back");
    }

    stepFocus.current = "heading";
    setStep(next);
  };

  return (
    <form
      className={cn(loginStyles.form, styles.form)}
      action={formAction}
      noValidate
      onSubmit={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }

        if (step < 3) {
          event.preventDefault();
          goTo((step + 1) as RegisterStep);
          return;
        }

        const parsed = registerSchema.safeParse(payload);
        if (!parsed.success) {
          event.preventDefault();
          const errors = formFieldErrors(parsed.error);
          const next = registerStepForFieldErrors(errors);
          setClientErrors(errors);
          setClientError("formInvalid");
          setStep(next);
          focusFirstError(errors, next);
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      <p className={styles.srOnly} aria-live="polite">
        {t("stepStatus", { current: step, total: 3, title: stepTitle })}
      </p>
      <div className={loginStyles.card}>
        <div className={styles.mobileSteps}>
          <p className={styles.mobileStatus}>{t("stepOf", { current: step, total: 3 })}</p>
        </div>
        <div className={cn(styles.steps, styles.desktopSteps)} role="list">
          {([1, 2, 3] as const).map((value) => {
            const complete = value < step;
            const current = value === step;
            return (
              <button
                key={value}
                type="button"
                role="listitem"
                className={cn(styles.step, current && styles.stepCurrent, complete && styles.stepComplete)}
                aria-current={current ? "step" : undefined}
                disabled={pending || value > step}
                onClick={() => goTo(value)}
              >
                <span className={styles.marker} aria-hidden="true">
                  {complete ? <Check size={14} strokeWidth={2.75} /> : value}
                </span>
                <span className={styles.label}>{t(STEP_KEYS[value])}</span>
              </button>
            );
          })}
        </div>
        <h2 ref={headingRef} tabIndex={-1} className={styles.stepTitle} id="register-step-title">
          {stepTitle}
        </h2>
        {alertMessage ? <Alert variant="error">{alertMessage}</Alert> : null}

        {step !== 1 ? (
          <>
            <input type="hidden" name="fullName" value={fullName} />
            <input type="hidden" name="email" value={email} />
            <input type="hidden" name="phone" value={phone} />
            <input type="hidden" name="phoneCountry" value={phoneCountry} />
          </>
        ) : null}
        {step !== 2 ? (
          <>
            <input type="hidden" name="countryCode" value={countryCode} />
            <input type="hidden" name="candidateType" value={candidateType} />
            <input type="hidden" name="schoolName" value={schoolName} />
          </>
        ) : null}

        {step === 1 ? (
          <div className={styles.fields} data-motion={motion}>
            <Field
              id="fullName"
              label={t("fullName")}
              required
              error={showFieldError("fullName")}
            >
              <div className={loginStyles.control}>
                <User aria-hidden="true" size={16} className={loginStyles.leadIcon} />
                <Input
                  id="fullName"
                  name="fullName"
                  type="text"
                  autoComplete="name"
                  autoCapitalize="words"
                  required
                  value={fullName}
                  disabled={pending}
                  invalid={Boolean(showFieldError("fullName"))}
                  className={cn(loginStyles.input, loginStyles.inputWithIcon)}
                  onChange={(event) => setFullName(event.currentTarget.value)}
                />
              </div>
            </Field>
            <Field id="email" label={t("email")} required error={showFieldError("email")}>
              <div className={loginStyles.control}>
                <Mail aria-hidden="true" size={16} className={loginStyles.leadIcon} />
                <Input
                  id="email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={email}
                  disabled={pending}
                  invalid={Boolean(showFieldError("email"))}
                  className={cn(loginStyles.input, loginStyles.inputWithIcon)}
                  onChange={(event) => setEmail(event.currentTarget.value)}
                />
              </div>
            </Field>
            <Field
              id="phone"
              label={t("phone")}
              hint={t("phoneHint")}
              required
              error={showFieldError("phone")}
            >
              <PhoneField
                id="phone"
                value={phone}
                country={phoneCountry}
                required
                disabled={pending}
                invalid={Boolean(showFieldError("phone"))}
                describedBy={showFieldError("phone") ? "phone-error" : "phone-hint"}
                onChange={(next) => {
                  setPhone(next);
                  if (clientErrors?.phone) {
                    setClientErrors({ ...clientErrors, phone: undefined });
                  }
                }}
                onCountryChange={setPhoneCountry}
                onResolved={(result) => {
                  if (result.ok) {
                    if (clientErrors?.phone) {
                      setClientErrors({ ...clientErrors, phone: undefined });
                    }
                    return;
                  }

                  setClientErrors({ ...clientErrors, phone: [result.code] });
                }}
              />
            </Field>
          </div>
        ) : null}

        {step === 2 ? (
          <div className={styles.fields} data-motion={motion}>
            <Field
              id="candidateType"
              label={t("candidateType")}
              required
              error={showFieldError("candidateType")}
            >
              <div className={styles.select}>
                <Select
                  id="candidateType"
                  name="candidateType"
                  value={candidateType}
                  required
                  disabled={pending}
                  invalid={Boolean(showFieldError("candidateType"))}
                  onChange={(event) => setCandidateType(event.target.value)}
                >
                  <option value="school">{t("schoolCandidate")}</option>
                  <option value="private">{t("privateCandidate")}</option>
                </Select>
              </div>
            </Field>
            <Field id="countryCode" label={t("country")} required error={showFieldError("countryCode")}>
              <div className={styles.select}>
                <Select
                  id="countryCode"
                  name="countryCode"
                  value={countryCode}
                  required
                  disabled={pending}
                  invalid={Boolean(showFieldError("countryCode"))}
                  onChange={(event) => setCountryCode(event.target.value)}
                >
                  {COUNTRIES.map((country) => (
                    <option key={country.code} value={country.code}>
                      {displayCountryName(country.code, locale)}
                    </option>
                  ))}
                </Select>
              </div>
            </Field>
            {schoolRequired ? (
              <Field
                id="schoolName"
                label={t("schoolName")}
                hint={t("schoolHint")}
                required
                error={showFieldError("schoolName")}
              >
                <Input
                  id="schoolName"
                  name="schoolName"
                  type="text"
                  autoComplete="organization"
                  autoCapitalize="words"
                  required
                  value={schoolName}
                  disabled={pending}
                  invalid={Boolean(showFieldError("schoolName"))}
                  className={loginStyles.input}
                  onChange={(event) => setSchoolName(event.currentTarget.value)}
                />
              </Field>
            ) : (
              <input type="hidden" name="schoolName" value="" />
            )}
          </div>
        ) : null}

        {step === 3 ? (
          <div className={styles.fields} data-motion={motion}>
            <Field
              id="password"
              label={t("password")}
              required
              error={showFieldError("password")}
            >
              <div className={loginStyles.control}>
                <Lock aria-hidden="true" size={16} className={loginStyles.leadIcon} />
                <Input
                  id="password"
                  name="password"
                  type={passwordVisible ? "text" : "password"}
                  autoComplete="new-password"
                  spellCheck={false}
                  required
                  value={password}
                  disabled={pending}
                  invalid={Boolean(showFieldError("password"))}
                  className={cn(loginStyles.input, loginStyles.inputWithIcon, loginStyles.passwordInput)}
                  onChange={(event) => setPassword(event.currentTarget.value)}
                />
                <button
                  type="button"
                  className={loginStyles.reveal}
                  disabled={pending}
                  aria-pressed={passwordVisible}
                  aria-controls="password"
                  onClick={() => setPasswordVisible((value) => !value)}
                >
                  {passwordVisible ? t("hidePassword") : t("showPassword")}
                </button>
              </div>
              <PasswordRequirements password={password} />
            </Field>
            <Field
              id="confirmPassword"
              label={t("confirmPassword")}
              required
              error={showFieldError("confirmPassword")}
            >
              <div className={loginStyles.control}>
                <Lock aria-hidden="true" size={16} className={loginStyles.leadIcon} />
                <Input
                  id="confirmPassword"
                  name="confirmPassword"
                  type={confirmVisible ? "text" : "password"}
                  autoComplete="new-password"
                  spellCheck={false}
                  required
                  value={confirmPassword}
                  disabled={pending}
                  invalid={Boolean(showFieldError("confirmPassword"))}
                  className={cn(loginStyles.input, loginStyles.inputWithIcon, loginStyles.passwordInput)}
                  onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                />
                <button
                  type="button"
                  className={loginStyles.reveal}
                  disabled={pending}
                  aria-pressed={confirmVisible}
                  aria-controls="confirmPassword"
                  onClick={() => setConfirmVisible((value) => !value)}
                >
                  {confirmVisible ? t("hidePassword") : t("showPassword")}
                </button>
              </div>
              <PasswordMatch password={password} confirmPassword={confirmPassword} />
            </Field>
          </div>
        ) : null}

        <div className={styles.actions}>
          {step > 1 ? (
            <button type="button" className={styles.back} disabled={pending} onClick={() => goTo((step - 1) as RegisterStep)}>
              <ArrowLeft aria-hidden="true" size={16} />
              {t("back")}
            </button>
          ) : null}
          <button
            type="submit"
            className={cn(loginStyles.submit, styles.submitGrow)}
            disabled={pending}
            aria-busy={pending}
          >
            {pending ? (
              <>
                <span className={loginStyles.spinner} aria-hidden="true" />
                {t("pending")}
              </>
            ) : (
              <>
                {step === 3 ? t("submit") : t("continue")}
                <ArrowRight aria-hidden="true" size={18} className={loginStyles.submitArrow} />
              </>
            )}
          </button>
        </div>
      </div>
      <p className={loginStyles.footer}>
        {t("already")}{" "}
        <Link href={authRoutes.login} className={loginStyles.inlineLink}>
          {t("login")}
        </Link>
      </p>
    </form>
  );
}
