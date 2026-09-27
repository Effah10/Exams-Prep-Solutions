import "server-only";

import { cache } from "react";

import { requireAdminPermission } from "@/lib/admin/access";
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

type SupportStudentRow = {
  id: string;
  full_name: string | null;
  phone: string | null;
  country_code: string | null;
  candidate_type: string | null;
  school_name: string | null;
  is_active: boolean | null;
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
};

type SupabaseServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Support-scoped contact fields; never whole profile rows. */
async function loadSupportStudents(
  supabase: SupabaseServerClient,
  studentIds: string[],
): Promise<Map<string, SupportStudentRow> | null> {
  const ids = [...new Set(studentIds)];
  if (ids.length === 0) return new Map();
  const { data, error } = await supabase.rpc("admin_support_students", { p_student_ids: ids });
  if (error) return null;
  return new Map(((data ?? []) as SupportStudentRow[]).map((row) => [row.id, row]));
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
    const gate = await requireAdminPermission("support.view");
    if (!gate.ok) {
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
        "id, reference, subject, category, priority, status, updated_at, created_at, student_id",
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

    const rows = (data ?? []) as unknown as TicketRow[];
    const students = await loadSupportStudents(supabase, rows.map((row) => row.student_id));
    if (!students) {
      return emptyList({ ...options, q, status, category, priority, page }, "ticketListUnavailable");
    }

    return {
      items: rows.map((row) => mapSummary(row, students.get(row.student_id))),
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
    const gate = await requireAdminPermission("support.view");
    if (!gate.ok) {
      return { status: "denied" };
    }

    const supabase = await createSupabaseServerClient();
    const { data: ticket, error: ticketError } = await supabase
      .from("support_tickets")
      .select(
        "id, reference, subject, description, category, priority, status, updated_at, created_at, student_id",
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
    const students = await loadSupportStudents(supabase, [row.student_id]);
    if (!students) {
      return { status: "error", error: "ticketUnavailable" };
    }
    const profile = students.get(row.student_id);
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
        ...mapSummary(row, profile),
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

function mapSummary(row: TicketRow, profile: SupportStudentRow | undefined): AdminTicketSummary {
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
