import { z } from "zod";

import {
  TICKET_CATEGORIES,
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketCategory,
  type TicketPriority,
  type TicketStatus,
} from "./ticket-status.ts";
import { TICKET_REPLY_MAX, TICKET_REPLY_MIN } from "./ticket-schema.ts";

const STATUS_SET = new Set<string>(TICKET_STATUSES);
const PRIORITY_SET = new Set<string>(TICKET_PRIORITIES);
const CATEGORY_SET = new Set<string>(TICKET_CATEGORIES);

export const adminUpdateTicketSchema = z.object({
  ticketId: z.string().uuid(),
  status: z
    .string()
    .refine((value): value is TicketStatus => STATUS_SET.has(value), {
      message: "ticketStatusInvalid",
    }),
  priority: z
    .string()
    .refine((value): value is TicketPriority => PRIORITY_SET.has(value), {
      message: "ticketPriorityInvalid",
    }),
  expectedUpdatedAt: z.string().min(1, "ticketExpectedUpdatedAt"),
});

export const adminReplyTicketSchema = z.object({
  ticketId: z.string().uuid(),
  message: z
    .string()
    .trim()
    .min(TICKET_REPLY_MIN, "ticketReplyShort")
    .max(TICKET_REPLY_MAX, "ticketReplyLong"),
  mode: z.enum(["public", "internal"]),
  submissionId: z.string().uuid(),
  expectedUpdatedAt: z.string().min(1, "ticketExpectedUpdatedAt"),
  reopenIfClosed: z.boolean().default(false),
});

export type AdminUpdateTicketInput = z.infer<typeof adminUpdateTicketSchema>;
export type AdminReplyTicketInput = z.infer<typeof adminReplyTicketSchema>;

export type AdminTicketUpdateFormState = {
  error?: string;
  fieldErrors?: Partial<Record<"status" | "priority", string>>;
  values?: {
    status: string;
    priority: string;
  };
  ok?: boolean;
};

export type AdminTicketReplyFormState = {
  error?: string;
  fieldErrors?: Partial<Record<"message" | "mode", string>>;
  values?: {
    message: string;
    mode: "public" | "internal";
    submissionId: string;
    reopenIfClosed: boolean;
  };
  ok?: boolean;
};

export function parseAdminUpdateTicketFormData(formData: FormData): {
  ok: true;
  data: AdminUpdateTicketInput;
  values: NonNullable<AdminTicketUpdateFormState["values"]>;
} | {
  ok: false;
  fieldErrors: NonNullable<AdminTicketUpdateFormState["fieldErrors"]>;
  values: NonNullable<AdminTicketUpdateFormState["values"]>;
} {
  const values = {
    status: String(formData.get("status") ?? ""),
    priority: String(formData.get("priority") ?? ""),
  };

  const parsed = adminUpdateTicketSchema.safeParse({
    ticketId: String(formData.get("ticketId") ?? ""),
    status: values.status,
    priority: values.priority,
    expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
  });

  if (!parsed.success) {
    const fieldErrors: NonNullable<AdminTicketUpdateFormState["fieldErrors"]> = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "status" || issue.path[0] === "priority") {
        fieldErrors[issue.path[0]] = issue.message;
      }
    }
    return { ok: false, fieldErrors, values };
  }

  return { ok: true, data: parsed.data, values };
}

export function parseAdminReplyTicketFormData(formData: FormData): {
  ok: true;
  data: AdminReplyTicketInput;
  values: NonNullable<AdminTicketReplyFormState["values"]>;
} | {
  ok: false;
  fieldErrors: NonNullable<AdminTicketReplyFormState["fieldErrors"]>;
  values: NonNullable<AdminTicketReplyFormState["values"]>;
} {
  const modeRaw = String(formData.get("mode") ?? "public");
  const mode: "public" | "internal" = modeRaw === "internal" ? "internal" : "public";
  const values: NonNullable<AdminTicketReplyFormState["values"]> = {
    message: String(formData.get("message") ?? ""),
    mode,
    submissionId: String(formData.get("submissionId") ?? crypto.randomUUID()),
    reopenIfClosed: formData.get("reopenIfClosed") === "true",
  };

  const parsed = adminReplyTicketSchema.safeParse({
    ticketId: String(formData.get("ticketId") ?? ""),
    message: values.message,
    mode: values.mode,
    submissionId: values.submissionId,
    expectedUpdatedAt: String(formData.get("expectedUpdatedAt") ?? ""),
    reopenIfClosed: values.reopenIfClosed,
  });

  if (!parsed.success) {
    const fieldErrors: NonNullable<AdminTicketReplyFormState["fieldErrors"]> = {};
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "message" || issue.path[0] === "mode") {
        fieldErrors[issue.path[0]] = issue.message;
      }
    }
    return { ok: false, fieldErrors, values };
  }

  return { ok: true, data: parsed.data, values };
}

export function isKnownTicketCategory(value: string): value is TicketCategory {
  return CATEGORY_SET.has(value);
}
