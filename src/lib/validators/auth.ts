import { z } from "zod";

import { passwordRequirementStatus } from "../auth/password-rules.ts";
import { DEFAULT_COUNTRY_CODE, isCountryCode } from "../constants/countries.ts";
import { parseRegisterPhone } from "../phone/parse.ts";
import { CANDIDATE_TYPES } from "../../types/index.ts";

function normalizeLegacyPhone(value: string) {
  return value.replace(/[\s()-]/g, "");
}

export const passwordSchema = z.string().superRefine((password, ctx) => {
  const status = passwordRequirementStatus(password, "");
  const issues: Array<[boolean, string]> = [
    [status.minLength, "passwordMin"],
    [status.uppercase, "passwordUpper"],
    [status.lowercase, "passwordLower"],
    [status.digit, "passwordDigit"],
    [status.symbol, "passwordSymbol"],
    [status.withinAuthBytes, "passwordMax"],
  ];
  for (const [met, message] of issues) {
    if (!met) {
      ctx.addIssue({ code: "custom", message });
    }
  }
});

/** Legacy-tolerant profile numbers. New registrations store E.164 instead. */
export const phoneSchema = z
  .string()
  .trim()
  .min(8, "phoneRequired")
  .transform(normalizeLegacyPhone)
  .refine((value) => /^\+?[0-9]{8,15}$/.test(value), "phoneInvalid");

const schoolNameSchema = z.string().trim().max(200, "schoolTooLong").optional();

export const loginSchema = z.object({
  email: z.string().trim().email("email"),
  password: z.string().min(1, "passwordRequired"),
  next: z.string().optional(),
});

const registerFields = {
  fullName: z.string().trim().min(2, "fullName").max(80, "nameTooLong"),
  email: z.string().trim().email("email"),
  phone: z.string(),
  phoneCountry: z.string(),
  countryCode: z
    .string()
    .refine(isCountryCode, "country")
    .default(DEFAULT_COUNTRY_CODE),
  candidateType: z.enum(CANDIDATE_TYPES, {
    message: "candidateType",
  }),
  schoolName: schoolNameSchema,
  password: passwordSchema,
  confirmPassword: z.string().min(1, "confirmPassword"),
};

function refineSchoolCandidate(
  value: { candidateType: string; schoolName?: string },
  ctx: z.RefinementCtx,
) {
  if (value.candidateType === "school" && !value.schoolName) {
    ctx.addIssue({
      code: "custom",
      path: ["schoolName"],
      message: "schoolName",
    });
  }
}

function refineRegisterPhone(
  value: { phone: string; phoneCountry?: string },
  ctx: z.RefinementCtx,
) {
  const parsed = parseRegisterPhone(value.phone, value.phoneCountry);
  if (!parsed.ok) {
    ctx.addIssue({
      code: "custom",
      path: ["phone"],
      message: parsed.code,
    });
  }
}

function toRegisterPhone(value: {
  fullName: string;
  email: string;
  phone: string;
  phoneCountry: string;
  countryCode: string;
  candidateType: (typeof CANDIDATE_TYPES)[number];
  schoolName?: string;
  password: string;
  confirmPassword: string;
}) {
  const parsed = parseRegisterPhone(value.phone, value.phoneCountry);
  return {
    fullName: value.fullName,
    email: value.email,
    phone: parsed.ok ? parsed.e164 : value.phone,
    countryCode: value.countryCode,
    candidateType: value.candidateType,
    schoolName: value.schoolName,
    password: value.password,
    confirmPassword: value.confirmPassword,
  };
}

export const registerDetailsSchema = z
  .object({
    fullName: registerFields.fullName,
    email: registerFields.email,
    phone: registerFields.phone,
    phoneCountry: registerFields.phoneCountry,
  })
  .superRefine(refineRegisterPhone);

export const registerPreparationSchema = z
  .object({
    countryCode: registerFields.countryCode,
    candidateType: registerFields.candidateType,
    schoolName: registerFields.schoolName,
  })
  .superRefine(refineSchoolCandidate);

export const registerSecuritySchema = z
  .object({
    password: registerFields.password,
    confirmPassword: registerFields.confirmPassword,
  })
  .superRefine((value, ctx) => {
    if (value.password !== value.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "passwordMismatch",
      });
    }
  });

export const registerSchema = z
  .object(registerFields)
  .superRefine((value, ctx) => {
    if (value.password !== value.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "passwordMismatch",
      });
    }

    refineSchoolCandidate(value, ctx);
    refineRegisterPhone(value, ctx);
  })
  .transform(toRegisterPhone);

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("email"),
});

export const resetPasswordSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string().min(1, "confirmPassword"),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "passwordMismatch",
    path: ["confirmPassword"],
  });

export const profileSchema = z
  .object({
    fullName: registerFields.fullName,
    phone: registerFields.phone,
    phoneCountry: registerFields.phoneCountry,
    countryCode: registerFields.countryCode,
    candidateType: registerFields.candidateType,
    schoolName: registerFields.schoolName,
  })
  .superRefine((value, ctx) => {
    refineSchoolCandidate(value, ctx);
    refineRegisterPhone(value, ctx);
  })
  .transform((value) => {
    const parsed = parseRegisterPhone(value.phone, value.phoneCountry);
    return {
      fullName: value.fullName,
      phone: parsed.ok ? parsed.e164 : value.phone,
      countryCode: value.countryCode,
      candidateType: value.candidateType,
      schoolName: value.candidateType === "school" ? value.schoolName : undefined,
    };
  });

/** Columns students may update. Privileged fields are never accepted from the client. */
export const STUDENT_PROFILE_UPDATE_COLUMNS = [
  "full_name",
  "phone",
  "country_code",
  "candidate_type",
  "school_name",
  "avatar_path",
] as const;

export const STUDENT_PROFILE_PRIVILEGED_FORM_KEYS = [
  "role",
  "is_active",
  "isActive",
  "id",
  "email",
  "subscription",
  "subscription_status",
  "status",
  "avatar_path",
  "avatarPath",
  "avatar_url",
  "avatarUrl",
] as const;

export function studentProfileHasPrivilegedTampering(formData: FormData): boolean {
  for (const key of STUDENT_PROFILE_PRIVILEGED_FORM_KEYS) {
    if (formData.has(key)) {
      return true;
    }
  }
  return false;
}

export function toStudentProfileUpdateRow(input: ProfileInput) {
  return {
    full_name: input.fullName,
    phone: input.phone,
    country_code: input.countryCode,
    candidate_type: input.candidateType,
    school_name: input.candidateType === "school" ? input.schoolName ?? null : null,
  };
}

export type ProfileInput = z.infer<typeof profileSchema>;

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export type AuthFormState = {
  error?: string;
  success?: string;
  homePath?: string;
  loginPath?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

export function formFieldErrors(error: z.ZodError): Record<string, string[] | undefined> {
  return error.flatten().fieldErrors;
}
