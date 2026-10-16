export const REGISTER_STEPS = [1, 2, 3] as const;

export type RegisterStep = (typeof REGISTER_STEPS)[number];

export const REGISTER_STEP_FIELDS: Record<RegisterStep, readonly string[]> = {
  1: ["fullName", "email", "phone"],
  2: ["countryCode", "candidateType", "schoolName"],
  3: ["password", "confirmPassword"],
};

export function registerStepForFieldErrors(
  fieldErrors?: Record<string, string[] | undefined>,
): RegisterStep {
  if (!fieldErrors) {
    return 3;
  }

  for (const step of REGISTER_STEPS) {
    if (REGISTER_STEP_FIELDS[step].some((field) => fieldErrors[field]?.[0])) {
      return step;
    }
  }

  return 3;
}

export type SignupIdentityUser = {
  id?: string | null;
  identities?: Array<unknown> | null;
};

/** A confirmed session with a real identity may create a profile. Everything else waits on email. */
export type SignupDisposition = "provision" | "await_email";

export function signupDisposition(input: {
  user: SignupIdentityUser | null | undefined;
  sessionUserId?: string | null;
}): SignupDisposition {
  const identities = input.user?.identities;
  const usable = Boolean(input.user?.id) && Array.isArray(identities) && identities.length > 0;

  if (!usable || !input.sessionUserId || input.sessionUserId !== input.user?.id) {
    return "await_email";
  }

  return "provision";
}

/** Outcomes that must not reveal whether an address already has an account. */
export function isSilentSignupOutcome(error?: { message?: string; code?: string } | null) {
  const blob = `${error?.code ?? ""} ${error?.message ?? ""}`.toLowerCase();

  return (
    blob.includes("user already registered") ||
    blob.includes("already been registered") ||
    blob.includes("already confirmed") ||
    blob.includes("email_exists") ||
    blob.includes("user_already_exists") ||
    blob.includes("user not found") ||
    blob.includes("user_not_found") ||
    blob.includes("signup not found")
  );
}

export function firstRegisterFieldError(
  fieldErrors?: Record<string, string[] | undefined>,
  step?: RegisterStep,
) {
  const fields = step ? REGISTER_STEP_FIELDS[step] : REGISTER_STEPS.flatMap((value) => REGISTER_STEP_FIELDS[value]);
  return fields.find((field) => fieldErrors?.[field]?.[0]);
}
