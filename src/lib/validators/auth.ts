import { z } from "zod";

import { DEFAULT_COUNTRY_CODE, isCountryCode } from "@/lib/constants/countries";
import { CANDIDATE_TYPES } from "@/types";

function normalizePhone(value: string) {
  return value.replace(/[\s()-]/g, "");
}

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password must be 72 characters or fewer");

export const phoneSchema = z
  .string()
  .trim()
  .min(8, "Enter your phone number")
  .transform(normalizePhone)
  .refine((value) => /^\+?[0-9]{8,15}$/.test(value), "Enter a valid phone number");

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
  next: z.string().optional(),
});

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter your full name").max(80, "Name is too long"),
    email: z.string().trim().email("Enter a valid email address"),
    phone: phoneSchema,
    countryCode: z
      .string()
      .refine(isCountryCode, "Select a country")
      .default(DEFAULT_COUNTRY_CODE),
    candidateType: z.enum(CANDIDATE_TYPES, {
      message: "Select whether you are a school or private candidate",
    }),
    schoolName: z.string().trim().max(120, "School name is too long").optional(),
    password: passwordSchema,
    confirmPassword: z.string().min(1, "Confirm your password"),
  })
  .superRefine((value, ctx) => {
    if (value.password !== value.confirmPassword) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "Passwords do not match",
      });
    }

    if (value.candidateType === "school" && !value.schoolName) {
      ctx.addIssue({
        code: "custom",
        path: ["schoolName"],
        message: "Enter your school name",
      });
    }
  });

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

export const resetPasswordSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string().min(1, "Confirm your password"),
  })
  .refine((value) => value.password === value.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const profileSchema = z
  .object({
    fullName: z.string().trim().min(2, "Enter your full name").max(80, "Name is too long"),
    phone: phoneSchema,
    countryCode: z.string().refine(isCountryCode, "Select a country"),
    candidateType: z.enum(CANDIDATE_TYPES, {
      message: "Select whether you are a school or private candidate",
    }),
    schoolName: z.string().trim().max(120, "School name is too long").optional(),
  })
  .superRefine((value, ctx) => {
    if (value.candidateType === "school" && !value.schoolName) {
      ctx.addIssue({
        code: "custom",
        path: ["schoolName"],
        message: "Enter your school name",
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
  studentDenied?: boolean;
  fieldErrors?: Record<string, string[] | undefined>;
};

export function formFieldErrors(error: z.ZodError): Record<string, string[] | undefined> {
  return error.flatten().fieldErrors;
}
