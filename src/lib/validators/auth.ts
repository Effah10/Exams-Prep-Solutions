import { z } from "zod";

import { DEFAULT_COUNTRY_CODE, isCountryCode } from "@/lib/constants/countries";
import { CANDIDATE_TYPES } from "@/types";

function normalizePhone(value: string) {
  return value.replace(/[\s()-]/g, "");
}

export const passwordSchema = z
  .string()
  .min(8, "passwordMin")
  .max(72, "passwordMax");

export const phoneSchema = z
  .string()
  .trim()
  .min(8, "phoneRequired")
  .transform(normalizePhone)
  .refine((value) => /^\+?[0-9]{8,15}$/.test(value), "phoneInvalid");

export const loginSchema = z.object({
  email: z.string().trim().email("email"),
  password: z.string().min(1, "passwordRequired"),
  next: z.string().optional(),
});

const registerFields = {
  fullName: z.string().trim().min(2, "fullName").max(80, "nameTooLong"),
  email: z.string().trim().email("email"),
  phone: phoneSchema,
  countryCode: z
    .string()
    .refine(isCountryCode, "country")
    .default(DEFAULT_COUNTRY_CODE),
  candidateType: z.enum(CANDIDATE_TYPES, {
    message: "candidateType",
  }),
  schoolName: z.string().trim().max(120, "schoolTooLong").optional(),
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

export const registerDetailsSchema = z.object({
  fullName: registerFields.fullName,
  email: registerFields.email,
  phone: registerFields.phone,
});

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
  });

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
    fullName: z.string().trim().min(2, "fullName").max(80, "nameTooLong"),
    phone: phoneSchema,
    countryCode: z.string().refine(isCountryCode, "country"),
    candidateType: z.enum(CANDIDATE_TYPES, {
      message: "candidateType",
    }),
    schoolName: z.string().trim().max(120, "schoolTooLong").optional(),
  })
  .superRefine((value, ctx) => {
    if (value.candidateType === "school" && !value.schoolName) {
      ctx.addIssue({
        code: "custom",
        path: ["schoolName"],
        message: "schoolName",
      });
    }
  });

export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ProfileInput = z.infer<typeof profileSchema>;

export type AuthFormState = {
  error?: string;
  success?: string;
  homePath?: string;
  fieldErrors?: Record<string, string[] | undefined>;
};

export function formFieldErrors(error: z.ZodError): Record<string, string[] | undefined> {
  return error.flatten().fieldErrors;
}
