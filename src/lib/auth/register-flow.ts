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

export function firstRegisterFieldError(
  fieldErrors?: Record<string, string[] | undefined>,
  step?: RegisterStep,
) {
  const fields = step ? REGISTER_STEP_FIELDS[step] : REGISTER_STEPS.flatMap((value) => REGISTER_STEP_FIELDS[value]);
  return fields.find((field) => fieldErrors?.[field]?.[0]);
}
