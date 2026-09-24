import { z } from "zod";

import { TICKET_CATEGORIES, type TicketCategory } from "./ticket-status.ts";

const CATEGORY_SET = new Set<string>(TICKET_CATEGORIES);

export const TICKET_SUBJECT_MIN = 5;
export const TICKET_SUBJECT_MAX = 120;
export const TICKET_MESSAGE_MIN = 10;
export const TICKET_MESSAGE_MAX = 4000;
export const TICKET_REPLY_MIN = 1;
export const TICKET_REPLY_MAX = 4000;

export const createTicketSchema = z.object({
  category: z
    .string()
    .trim()
    .refine((value): value is TicketCategory => CATEGORY_SET.has(value), {
      message: "ticketCategoryInvalid",
    }),
  subject: z
    .string()
    .trim()
    .min(TICKET_SUBJECT_MIN, "ticketSubjectShort")
    .max(TICKET_SUBJECT_MAX, "ticketSubjectLong"),
  message: z
    .string()
    .trim()
    .min(TICKET_MESSAGE_MIN, "ticketMessageShort")
    .max(TICKET_MESSAGE_MAX, "ticketMessageLong"),
  submissionId: z.string().uuid().optional(),
});

export const replyTicketSchema = z.object({
  ticketId: z.string().uuid(),
  message: z
    .string()
    .trim()
    .min(TICKET_REPLY_MIN, "ticketReplyShort")
    .max(TICKET_REPLY_MAX, "ticketReplyLong"),
  submissionId: z.string().uuid(),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
export type ReplyTicketInput = z.infer<typeof replyTicketSchema>;

export type TicketFormState = {
  error?: string;
  fieldErrors?: Partial<Record<"category" | "subject" | "message", string>>;
  reference?: string;
  ticketId?: string;
  values?: {
    category: string;
    subject: string;
    message: string;
    submissionId: string;
  };
};

export type TicketReplyFormState = {
  error?: string;
  fieldErrors?: Partial<Record<"message", string>>;
  values?: {
    message: string;
    submissionId: string;
  };
  ok?: boolean;
};

function mapZodIssues(issues: z.ZodIssue[]) {
  const fieldErrors: NonNullable<TicketFormState["fieldErrors"]> = {};
  for (const issue of issues) {
    const key = issue.path[0];
    if (key === "category" || key === "subject" || key === "message") {
      fieldErrors[key] = issue.message;
    }
  }
  return fieldErrors;
}

export function parseCreateTicketFormData(formData: FormData): {
  ok: true;
  data: CreateTicketInput;
  values: NonNullable<TicketFormState["values"]>;
} | {
  ok: false;
  fieldErrors: NonNullable<TicketFormState["fieldErrors"]>;
  values: NonNullable<TicketFormState["values"]>;
} {
  const values = {
    category: String(formData.get("category") ?? ""),
    subject: String(formData.get("subject") ?? ""),
    message: String(formData.get("message") ?? ""),
    submissionId: String(formData.get("submissionId") ?? crypto.randomUUID()),
  };

  const parsed = createTicketSchema.safeParse({
    category: values.category,
    subject: values.subject,
    message: values.message,
    submissionId: values.submissionId,
  });

  if (!parsed.success) {
    return { ok: false, fieldErrors: mapZodIssues(parsed.error.issues), values };
  }

  return { ok: true, data: parsed.data, values };
}

export function parseReplyTicketFormData(formData: FormData): {
  ok: true;
  data: ReplyTicketInput;
  values: NonNullable<TicketReplyFormState["values"]>;
} | {
  ok: false;
  fieldErrors: NonNullable<TicketReplyFormState["fieldErrors"]>;
  values: NonNullable<TicketReplyFormState["values"]>;
} {
  const values = {
    message: String(formData.get("message") ?? ""),
    submissionId: String(formData.get("submissionId") ?? crypto.randomUUID()),
  };
  const parsed = replyTicketSchema.safeParse({
    ticketId: String(formData.get("ticketId") ?? ""),
    message: values.message,
    submissionId: values.submissionId,
  });

  if (!parsed.success) {
    const fieldErrors: NonNullable<TicketReplyFormState["fieldErrors"]> = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "message") {
        fieldErrors.message = issue.message;
      }
    }
    return { ok: false, fieldErrors, values };
  }

  return { ok: true, data: parsed.data, values };
}
