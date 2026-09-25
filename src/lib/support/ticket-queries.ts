import "server-only";

import { cache } from "react";

import { getOptionalAuth } from "@/lib/auth/require-user";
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
  hasUnread: boolean;
  preview: string | null;
  previewAt: string | null;
};

export type StudentTicketMessage = {
  id: string;
  body: string;
  createdAt: string;
  author: "you" | "support";
  kind: "description" | "reply";
  isUnread?: boolean;
};

export type StudentTicketDetail = StudentTicketSummary & {
  description: string;
  messages: StudentTicketMessage[];
  firstUnreadAt: string | null;
  firstUnreadReplyId: string | null;
  /** Public staff reply IDs currently in the painted conversation payload (for mark-read). */
  displayedPublicReplyIds: string[];
};

export type StudentTicketListFilter = TicketStatusFilter | "unread";

export type StudentTicketListResult = {
  items: StudentTicketSummary[];
  total: number;
  page: number;
  pageSize: number;
  status: StudentTicketListFilter;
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

type ActivityRow = {
  ticket_id: string;
  has_unread: boolean;
  preview: string | null;
  preview_at: string | null;
  first_unread_at: string | null;
  first_unread_reply_id: string | null;
};

export function parseStudentTicketListFilter(value: string | null | undefined): StudentTicketListFilter {
  if (value === "unread") {
    return "unread";
  }
  return parseTicketStatusFilter(value);
}

export const getStudentUnreadTicketCount = cache(async (): Promise<number> => {
  // Prefer optional auth so API/route handlers never hit requireStudent redirects.
  const auth = await getOptionalAuth();
  if (!auth || auth.profile.role !== "student" || !auth.profile.isActive) {
    return 0;
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("student_unread_support_ticket_count");
  if (error || typeof data !== "number") {
    return 0;
  }
  return Math.max(0, Math.floor(data));
});

export const listStudentTickets = cache(
  async (options: {
    status?: string | null;
    page?: number;
  } = {}): Promise<StudentTicketListResult> => {
    const { profile } = await requireStudent();
    const status = parseStudentTicketListFilter(options.status);
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const from = (page - 1) * TICKET_PAGE_SIZE;
    const to = from + TICKET_PAGE_SIZE - 1;

    const supabase = await createSupabaseServerClient();

    // Unread filter: fetch a bounded set then filter in SQL via activity RPC.
    if (status === "unread") {
      return listUnreadTickets(supabase, profile.id, page);
    }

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
      return emptyList(status, page, "ticketListUnavailable");
    }

    const rows = (data ?? []) as TicketRow[];
    const activity = await loadActivity(
      supabase,
      rows.map((row) => row.id),
    );

    return {
      items: rows.map((row) => mapSummary(row, activity.get(row.id))),
      total: count ?? 0,
      page,
      pageSize: TICKET_PAGE_SIZE,
      status,
      error: null,
    };
  },
);

export const getStudentTicketDetail = cache(
  async (
    ticketId: string,
  ): Promise<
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
    const activityMap = await loadActivity(supabase, [row.id]);
    const activity = activityMap.get(row.id);
    const firstUnreadAt = activity?.first_unread_at ?? null;
    const firstUnreadReplyId = activity?.first_unread_reply_id ?? null;

    const { data: readRows } = await supabase
      .from("support_ticket_reply_reads")
      .select("reply_id")
      .eq("ticket_id", ticketId)
      .eq("student_id", profile.id);
    const readIds = new Set(
      ((readRows ?? []) as { reply_id: string }[]).map((entry) => entry.reply_id),
    );

    const displayedPublicReplyIds = safeReplies
      .filter((reply) => Boolean(reply.is_admin_reply))
      .map((reply) => reply.id);

    const messages: StudentTicketMessage[] = [
      {
        id: `description:${row.id}`,
        body: row.description ?? "",
        createdAt: row.created_at,
        author: "you",
        kind: "description",
        isUnread: false,
      },
      ...safeReplies.map((reply) => {
        const isSupport = Boolean(reply.is_admin_reply);
        const isUnread = isSupport && !readIds.has(reply.id);
        return {
          id: reply.id,
          body: reply.message,
          createdAt: reply.created_at,
          author: (isSupport ? "support" : "you") as "you" | "support",
          kind: "reply" as const,
          isUnread,
        };
      }),
    ];

    return {
      status: "ok",
      ticket: {
        ...mapSummary(row, activity),
        description: row.description ?? "",
        messages,
        firstUnreadAt,
        firstUnreadReplyId,
        displayedPublicReplyIds,
      },
    };
  },
);

async function listUnreadTickets(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  studentId: string,
  page: number,
): Promise<StudentTicketListResult> {
  // Bound scan: newest tickets first, then keep those with unread public staff replies.
  const { data, error } = await supabase
    .from("support_tickets")
    .select("id, reference, subject, category, status, updated_at, created_at")
    .eq("student_id", studentId)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (error) {
    return emptyList("unread", page, "ticketListUnavailable");
  }

  const rows = (data ?? []) as TicketRow[];
  const activity = await loadActivity(
    supabase,
    rows.map((row) => row.id),
  );
  const unreadRows = rows.filter((row) => activity.get(row.id)?.has_unread);
  const total = unreadRows.length;
  const from = (page - 1) * TICKET_PAGE_SIZE;
  const pageRows = unreadRows.slice(from, from + TICKET_PAGE_SIZE);

  return {
    items: pageRows.map((row) => mapSummary(row, activity.get(row.id))),
    total,
    page,
    pageSize: TICKET_PAGE_SIZE,
    status: "unread",
    error: null,
  };
}

async function loadActivity(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  ticketIds: string[],
): Promise<Map<string, ActivityRow>> {
  const map = new Map<string, ActivityRow>();
  if (ticketIds.length === 0) {
    return map;
  }

  const { data, error } = await supabase.rpc("student_support_ticket_activity", {
    p_ticket_ids: ticketIds,
  });

  if (error || !data) {
    return map;
  }

  for (const row of data as ActivityRow[]) {
    map.set(row.ticket_id, row);
  }
  return map;
}

function mapSummary(row: TicketRow, activity?: ActivityRow): StudentTicketSummary {
  return {
    id: row.id,
    reference: row.reference,
    subject: row.subject,
    category: row.category as TicketCategory,
    status: row.status as TicketStatus,
    updatedAt: row.updated_at,
    createdAt: row.created_at,
    hasUnread: Boolean(activity?.has_unread),
    preview: activity?.preview ?? null,
    previewAt: activity?.preview_at ?? null,
  };
}

function emptyList(
  status: StudentTicketListFilter,
  page: number,
  error: string,
): StudentTicketListResult {
  return {
    items: [],
    total: 0,
    page,
    pageSize: TICKET_PAGE_SIZE,
    status,
    error,
  };
}
