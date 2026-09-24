export const TICKET_CATEGORIES = [
  "account",
  "billing",
  "content",
  "exam",
  "technical",
  "other",
] as const;

export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export const TICKET_STATUSES = [
  "open",
  "in_progress",
  "waiting",
  "resolved",
  "closed",
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_FILTERS = ["all", ...TICKET_STATUSES] as const;

export type TicketStatusFilter = (typeof TICKET_STATUS_FILTERS)[number];

/** Statuses where a student may still send a follow-up reply. */
export const STUDENT_REPLYABLE_STATUSES: readonly TicketStatus[] = [
  "open",
  "in_progress",
  "waiting",
  "resolved",
];

export function canStudentReply(status: TicketStatus) {
  return status !== "closed";
}

/**
 * After a student reply, waiting/resolved reopen to open.
 * Other replyable statuses keep their current value (staff-owned).
 */
export function statusAfterStudentReply(status: TicketStatus): TicketStatus {
  if (status === "waiting" || status === "resolved") {
    return "open";
  }
  return status;
}

export function isTicketCategory(value: string): value is TicketCategory {
  return (TICKET_CATEGORIES as readonly string[]).includes(value);
}

export function isTicketStatus(value: string): value is TicketStatus {
  return (TICKET_STATUSES as readonly string[]).includes(value);
}

export function parseTicketStatusFilter(value: string | null | undefined): TicketStatusFilter {
  if (!value || value === "all") {
    return "all";
  }
  return isTicketStatus(value) ? value : "all";
}
