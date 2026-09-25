import "server-only";

import { cache } from "react";

import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import {
  parseTicketCategoryFilter,
  parseTicketPriorityFilter,
  parseTicketStatusFilter,
  type TicketCategory,
  type TicketCategoryFilter,
  type TicketPriority,
  type TicketPriorityFilter,
  type TicketStatus,
  type TicketStatusFilter,
} from "@/lib/support/ticket-status";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const ADMIN_TICKET_PAGE_SIZE = 20;

export type AdminTicketSummary = {
  id: string;
  reference: string;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  updatedAt: string;
  createdAt: string;
  studentId: string;
  studentName: string;
};

export type AdminTicketMessage = {
  id: string;
  body: string;
  createdAt: string;
  author: "student" | "staff";
  kind: "description" | "reply" | "internal";
  isInternal: boolean;
};

export type AdminTicketStudent = {
  id: string;
  fullName: string;
  phone: string | null;
  countryCode: string;
  candidateType: string | null;
  schoolName: string | null;
  isActive: boolean;
};

export type AdminTicketDetail = AdminTicketSummary & {
  description: string;
  student: AdminTicketStudent;
  messages: AdminTicketMessage[];
};

export type AdminTicketListResult = {
  items: AdminTicketSummary[];
  total: number;
  page: number;
  pageSize: number;
  q: string;
  status: TicketStatusFilter;
  category: TicketCategoryFilter;
  priority: TicketPriorityFilter;
  error: string | null;
};

type ProfileEmbed = {
  full_name: string | null;
  phone?: string | null;
  country_code?: string | null;
  candidate_type?: string | null;
  school_name?: string | null;
  is_active?: boolean | null;
};

type TicketRow = {
  id: string;
  reference: string;
  subject: string;
  description?: string;
  category: string;
  priority: string;
  status: string;
  updated_at: string;
  created_at: string;
  student_id: string;
  profiles?: ProfileEmbed | ProfileEmbed[] | null;
};

function normalizeProfile(
  profiles: TicketRow["profiles"],
): ProfileEmbed | null {
  if (!profiles) return null;
  return Array.isArray(profiles) ? (profiles[0] ?? null) : profiles;
}

type ReplyRow = {
  id: string;
  message: string;
  created_at: string;
  is_admin_reply: boolean;
  is_internal: boolean | null;
};

export const listAdminTickets = cache(
  async (options: {
    q?: string | null;
    status?: string | null;
    category?: string | null;
    priority?: string | null;
    page?: number;
  } = {}): Promise<AdminTicketListResult> => {
    const auth = await requireAdmin();
    if (!isAdminAuth(auth)) {
      return emptyList(options, "permission");
    }

    const q = (options.q ?? "").trim().slice(0, 120);
    const status = parseTicketStatusFilter(options.status);
    const category = parseTicketCategoryFilter(options.category);
    const priority = parseTicketPriorityFilter(options.priority);
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const from = (page - 1) * ADMIN_TICKET_PAGE_SIZE;
    const to = from + ADMIN_TICKET_PAGE_SIZE - 1;

    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("support_tickets")
      .select(
        "id, reference, subject, category, priority, status, updated_at, created_at, student_id, profiles!student_id(full_name)",
        { count: "exact" },
      )
      .order("updated_at", { ascending: false })
      .range(from, to);

    if (status !== "all") {
      query = query.eq("status", status);
    }
    if (category !== "all") {
      query = query.eq("category", category);
    }
    if (priority !== "all") {
      query = query.eq("priority", priority);
    }
    if (q) {
      const escaped = q.replace(/[%_,]/g, "\\$&");
      query = query.or(`reference.ilike.%${escaped}%,subject.ilike.%${escaped}%`);
    }

    const { data, error, count } = await query;

    if (error) {
      return emptyList({ ...options, q, status, category, priority, page }, "ticketListUnavailable");
    }

    return {
      items: ((data ?? []) as unknown as TicketRow[]).map(mapSummary),
      total: count ?? 0,
      page,
      pageSize: ADMIN_TICKET_PAGE_SIZE,
      q,
      status,
      category,
      priority,
      error: null,
    };
  },
);

export const getAdminTicketDetail = cache(
  async (
    ticketId: string,
  ): Promise<
    | { status: "ok"; ticket: AdminTicketDetail }
    | { status: "not_found" }
    | { status: "error"; error: string }
    | { status: "denied" }
  > => {
    const auth = await requireAdmin();
    if (!isAdminAuth(auth)) {
      return { status: "denied" };
    }

    const supabase = await createSupabaseServerClient();
    const { data: ticket, error: ticketError } = await supabase
      .from("support_tickets")
      .select(
        "id, reference, subject, description, category, priority, status, updated_at, created_at, student_id, profiles!student_id(full_name, phone, country_code, candidate_type, school_name, is_active)",
      )
      .eq("id", ticketId)
      .maybeSingle();

    if (ticketError) {
      return { status: "error", error: "ticketUnavailable" };
    }

    if (!ticket) {
      return { status: "not_found" };
    }

    const { data: replies, error: repliesError } = await supabase
      .from("support_ticket_replies")
      .select("id, message, created_at, is_admin_reply, is_internal")
      .eq("ticket_id", ticketId)
      .order("created_at", { ascending: true })
      .limit(300);

    if (repliesError) {
      return { status: "error", error: "ticketUnavailable" };
    }

    const row = ticket as unknown as TicketRow;
    const profile = normalizeProfile(row.profiles);
    const messages: AdminTicketMessage[] = [
      {
        id: `description:${row.id}`,
        body: row.description ?? "",
        createdAt: row.created_at,
        author: "student",
        kind: "description",
        isInternal: false,
      },
      ...((replies ?? []) as ReplyRow[]).map((reply) => {
        const isInternal = Boolean(reply.is_internal);
        return {
          id: reply.id,
          body: reply.message,
          createdAt: reply.created_at,
          author: (reply.is_admin_reply ? "staff" : "student") as "student" | "staff",
          kind: (isInternal ? "internal" : "reply") as "reply" | "internal",
          isInternal,
        };
      }),
    ];

    return {
      status: "ok",
      ticket: {
        ...mapSummary(row),
        description: row.description ?? "",
        student: {
          id: row.student_id,
          fullName: profile?.full_name?.trim() || "Student",
          phone: profile?.phone ?? null,
          countryCode: profile?.country_code ?? "GH",
          candidateType: profile?.candidate_type ?? null,
          schoolName: profile?.school_name ?? null,
          isActive: profile?.is_active ?? true,
        },
        messages,
      },
    };
  },
);

function mapSummary(row: TicketRow): AdminTicketSummary {
  const profile = normalizeProfile(row.profiles);
  return {
    id: row.id,
    reference: row.reference,
    subject: row.subject,
    category: row.category as TicketCategory,
    priority: row.priority as TicketPriority,
    status: row.status as TicketStatus,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
    studentId: row.student_id,
    studentName: profile?.full_name?.trim() || "Student",
  };
}

function emptyList(
  options: {
    q?: string | null;
    status?: string | null;
    category?: string | null;
    priority?: string | null;
    page?: number;
  },
  error: string,
): AdminTicketListResult {
  return {
    items: [],
    total: 0,
    page: Math.max(1, Math.floor(options.page ?? 1)),
    pageSize: ADMIN_TICKET_PAGE_SIZE,
    q: (options.q ?? "").trim(),
    status: parseTicketStatusFilter(options.status),
    category: parseTicketCategoryFilter(options.category),
    priority: parseTicketPriorityFilter(options.priority),
    error,
  };
}
