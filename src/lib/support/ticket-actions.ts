"use server";

import { revalidatePath } from "next/cache";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { requireStudent } from "@/lib/auth/require-student";
import { adminRoutes, studentRoutes } from "@/lib/constants/routes";
import { getPublicEnv } from "@/lib/env";
import { buildTicketNotification, deliverSupportEmail } from "@/lib/support/support-mail";
import {
  parseCreateTicketFormData,
  parseReplyTicketFormData,
  type TicketFormState,
  type TicketReplyFormState,
} from "@/lib/support/ticket-schema";
import { canStudentReply, type TicketStatus } from "@/lib/support/ticket-status";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function createStudentTicketAction(
  _previous: TicketFormState,
  formData: FormData,
): Promise<TicketFormState> {
  const student = await requireStudent();
  const parsed = parseCreateTicketFormData(formData);

  if (!parsed.ok) {
    return { error: "formInvalid", fieldErrors: parsed.fieldErrors, values: parsed.values };
  }

  const submissionId = parsed.data.submissionId ?? parsed.values.submissionId;
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase.rpc("student_create_support_ticket", {
    p_category: parsed.data.category,
    p_subject: parsed.data.subject,
    p_description: parsed.data.message,
    p_client_submission_id: submissionId,
  });

  if (error) {
    const code = error.code ?? "";
    const message = error.message ?? "";
    if (code === "P0003" || message.includes("rate_limited")) {
      return { error: "rate_limit", values: parsed.values };
    }
    return { error: "ticketUnavailable", values: parsed.values };
  }

  const row = data as { id?: string; reference?: string } | null;
  if (!row?.id || !row.reference) {
    return { error: "ticketUnavailable", values: parsed.values };
  }

  revalidatePath(studentRoutes.help);
  revalidatePath(studentRoutes.helpTickets);
  revalidatePath(`${studentRoutes.helpTickets}/${row.id}`);

  const origin = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const delivery = await deliverSupportEmail(
    buildTicketNotification({
      reference: row.reference,
      ticketId: row.id,
      category: parsed.data.category,
      subjectLine: parsed.data.subject,
      message: parsed.data.message,
      studentName: student.profile.fullName,
      studentEmail: student.user.email ?? "",
      openedAt: new Date().toISOString(),
      adminUrl: `${origin}${adminRoutes.support}/tickets/${row.id}`,
    }),
    { apiKey: process.env.RESEND_API_KEY },
  );

  if (delivery !== "sent") {
    console.error(JSON.stringify({ event: "support_ticket_email_failed", reference: row.reference, delivery }));
  }

  return { reference: row.reference, ticketId: row.id };
}

export async function replyStudentTicketAction(
  _previous: TicketReplyFormState,
  formData: FormData,
): Promise<TicketReplyFormState> {
  const { profile } = await requireStudent();
  const parsed = parseReplyTicketFormData(formData);

  if (!parsed.ok) {
    return { error: "formInvalid", fieldErrors: parsed.fieldErrors, values: parsed.values };
  }

  const supabase = await createSupabaseServerClient();
  const ticket = await supabase
    .from("support_tickets")
    .select("id, status, student_id")
    .eq("id", parsed.data.ticketId)
    .maybeSingle();

  if (!ticket.data || ticket.data.student_id !== profile.id) {
    return { error: "ticketNotFound", values: parsed.values };
  }

  if (!canStudentReply(ticket.data.status as TicketStatus)) {
    return { error: "ticketClosed", values: parsed.values };
  }

  const { error } = await supabase.rpc("student_reply_to_support_ticket", {
    p_ticket_id: parsed.data.ticketId,
    p_message: parsed.data.message,
    p_client_submission_id: parsed.data.submissionId,
  });

  if (error) {
    const code = error.code ?? "";
    const message = error.message ?? "";
    if (code === "P0001" || message.includes("ticket_closed")) {
      return { error: "ticketClosed", values: parsed.values };
    }
    if (code === "P0002" || message.includes("not_found")) {
      return { error: "ticketNotFound", values: parsed.values };
    }
    if (code === "P0003" || message.includes("rate_limited")) {
      return { error: "rate_limit", values: parsed.values };
    }
    return { error: "ticketUnavailable", values: parsed.values };
  }

  revalidatePath(studentRoutes.help);
  revalidatePath(studentRoutes.helpTickets);
  revalidatePath(`${studentRoutes.helpTickets}/${parsed.data.ticketId}`);
  return { ok: true };
}

/**
 * Mark public staff replies displayed in the conversation as read.
 * Must only be called from a client effect after the conversation is painted —
 * never from RSC, prefetch, or list loaders.
 * Uses optional auth (no redirect) so fixture mounts fail closed without navigating away.
 */
export async function markStudentTicketReadAction(input: {
  ticketId: string;
  replyIds: string[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await getOptionalAuth();
  if (!auth || auth.profile.role !== "student" || !auth.profile.isActive) {
    return { ok: false, error: "permission" };
  }

  const ticketId = input.ticketId?.trim();
  const replyIds = Array.from(
    new Set((input.replyIds ?? []).map((id) => id.trim()).filter(Boolean)),
  ).slice(0, 200);
  if (!ticketId || replyIds.length === 0) {
    return { ok: false, error: "ticketUnavailable" };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("student_mark_support_ticket_read", {
    p_ticket_id: ticketId,
    p_reply_ids: replyIds,
  });

  if (error) {
    const message = error.message ?? "";
    if (message.includes("not_found") || error.code === "P0002") {
      return { ok: false, error: "ticketNotFound" };
    }
    if (message.includes("not_authorized") || error.code === "42501") {
      return { ok: false, error: "permission" };
    }
    return { ok: false, error: "ticketUnavailable" };
  }

  revalidatePath(studentRoutes.dashboard);
  revalidatePath(studentRoutes.help);
  revalidatePath(studentRoutes.helpTickets);
  revalidatePath(`${studentRoutes.helpTickets}/${ticketId}`);
  return { ok: true };
}
