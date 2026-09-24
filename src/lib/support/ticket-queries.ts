import "server-only";

import { cache } from "react";

import { requireStudent } from "@/lib/auth/require-student";
import {
  parseTicketStatusFilter,
  type TicketCategory,
  type TicketStatus,
  type TicketStatusFilter,
} from "@/lib/support/ticket-status";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const TICKET_PAGE_SIZE = 10;

export type StudentTicketSummary = {
  id: string;
  reference: string;
  subject: string;
  category: TicketCategory;
  status: TicketStatus;
  updatedAt: string;
  createdAt: string;
};

export type StudentTicketMessage = {
  id: string;
  body: string;
  createdAt: string;
  author: "you" | "support";
  kind: "description" | "reply";
};

export type StudentTicketDetail = StudentTicketSummary & {
  description: string;
  messages: StudentTicketMessage[];
};

export type StudentTicketListResult = {
  items: StudentTicketSummary[];
  total: number;
  page: number;
  pageSize: number;
  status: TicketStatusFilter;
  error: string | null;
};

type TicketRow = {
  id: string;
  reference: string;
  subject: string;
  description?: string;
  category: string;
  status: string;
  updated_at: string;
  created_at: string;
  student_id?: string;
};

type ReplyRow = {
  id: string;
  message: string;
  created_at: string;
  is_admin_reply: boolean;
  is_internal?: boolean;
};

export const listStudentTickets = cache(
  async (options: {
    status?: string | null;
    page?: number;
  } = {}): Promise<StudentTicketListResult> => {
    const { profile } = await requireStudent();
    const status = parseTicketStatusFilter(options.status);
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const from = (page - 1) * TICKET_PAGE_SIZE;
    const to = from + TICKET_PAGE_SIZE - 1;

    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("support_tickets")
      .select("id, reference, subject, category, status, updated_at, created_at", {
        count: "exact",
      })
      .eq("student_id", profile.id)
      .order("updated_at", { ascending: false })
      .range(from, to);

    if (status !== "all") {
      query = query.eq("status", status);
    }

    const { data, error, count } = await query;

    if (error) {
      return {
        items: [],
        total: 0,
        page,
        pageSize: TICKET_PAGE_SIZE,
        status,
        error: "ticketListUnavailable",
      };
    }

    return {
      items: (data ?? []).map(mapSummary),
      total: count ?? 0,
      page,
      pageSize: TICKET_PAGE_SIZE,
      status,
      error: null,
    };
  },
);

export const getStudentTicketDetail = cache(
  async (ticketId: string): Promise<
    | { status: "ok"; ticket: StudentTicketDetail }
    | { status: "not_found" }
    | { status: "error"; error: string }
  > => {
    const { profile } = await requireStudent();
    const supabase = await createSupabaseServerClient();

    const { data: ticket, error: ticketError } = await supabase
      .from("support_tickets")
      .select(
        "id, reference, subject, description, category, status, updated_at, created_at, student_id",
      )
      .eq("id", ticketId)
      .maybeSingle();

    if (ticketError) {
      return { status: "error", error: "ticketUnavailable" };
    }

    if (!ticket || (ticket as TicketRow).student_id !== profile.id) {
      return { status: "not_found" };
    }

    const { data: replies, error: repliesError } = await supabase
      .from("support_ticket_replies")
      .select("id, message, created_at, is_admin_reply, is_internal")
      .eq("ticket_id", ticketId)
      .order("created_at", { ascending: true })
      .limit(200);

    if (repliesError) {
      return { status: "error", error: "ticketUnavailable" };
    }

    const row = ticket as TicketRow;
    const safeReplies = ((replies ?? []) as ReplyRow[]).filter((reply) => !reply.is_internal);

    const messages: StudentTicketMessage[] = [
      {
        id: `description:${row.id}`,
        body: row.description ?? "",
        createdAt: row.created_at,
        author: "you",
        kind: "description",
      },
      ...safeReplies.map((reply) => ({
        id: reply.id,
        body: reply.message,
        createdAt: reply.created_at,
        author: (reply.is_admin_reply ? "support" : "you") as "you" | "support",
        kind: "reply" as const,
      })),
    ];

    return {
      status: "ok",
      ticket: {
        ...mapSummary(row),
        description: row.description ?? "",
        messages,
      },
    };
  },
);

function mapSummary(row: TicketRow): StudentTicketSummary {
  return {
    id: row.id,
    reference: row.reference,
    subject: row.subject,
    category: row.category as TicketCategory,
    status: row.status as TicketStatus,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
  };
}
