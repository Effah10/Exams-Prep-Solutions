import { z } from "zod";

import { CONTACT_TOPICS, topicNeedsPageReference, topicNeedsTransactionReference } from "./topics.ts";

const optionalRef = (max: number, code: string) =>
  z
    .string()
    .trim()
    .max(max, code)
    .optional()
    .transform((value) => (value ? value : undefined));

export const contactSchema = z
  .object({
    fullName: z.string().trim().min(2, "contactName").max(80, "nameTooLong"),
    email: z.string().trim().email("email").max(254, "email"),
    topic: z.enum(CONTACT_TOPICS, { message: "contactTopic" }),
    message: z.string().trim().min(10, "contactMessage").max(2000, "contactMessageMax"),
    transactionReference: optionalRef(80, "contactRefTooLong"),
    pageOrQuestionRef: optionalRef(200, "contactRefTooLong"),
    locale: z.string().trim().optional(),
    submissionId: z.string().uuid("formInvalid").optional(),
    companyWebsite: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (topicNeedsTransactionReference(value.topic) && value.transactionReference && value.transactionReference.length > 80) {
      ctx.addIssue({ code: "custom", path: ["transactionReference"], message: "contactRefTooLong" });
    }

    if (topicNeedsPageReference(value.topic) && value.pageOrQuestionRef && value.pageOrQuestionRef.length > 200) {
      ctx.addIssue({ code: "custom", path: ["pageOrQuestionRef"], message: "contactRefTooLong" });
    }
  });

export type ContactInput = z.infer<typeof contactSchema>;

export type ContactFormState = {
  error?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  reference?: string;
};

export function parseContactFormData(formData: FormData) {
  const companyWebsite = readFormString(formData, "companyWebsite");

  if (companyWebsite) {
    return { honeypot: true as const };
  }

  const parsed = contactSchema.safeParse({
    fullName: readFormString(formData, "fullName"),
    email: readFormString(formData, "email"),
    topic: readFormString(formData, "topic"),
    message: readFormString(formData, "message"),
    transactionReference: readFormString(formData, "transactionReference"),
    pageOrQuestionRef: readFormString(formData, "pageOrQuestionRef"),
    locale: readFormString(formData, "locale"),
    submissionId: readFormString(formData, "submissionId"),
    companyWebsite,
  });

  if (!parsed.success) {
    return {
      honeypot: false as const,
      ok: false as const,
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  return { honeypot: false as const, ok: true as const, data: parsed.data };
}

function readFormString(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}
