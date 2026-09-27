"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { adminRoutes } from "@/lib/constants/routes";
import {
  parseAdminReplyTicketFormData,
  parseAdminUpdateTicketFormData,
  type AdminTicketReplyFormState,
  type AdminTicketUpdateFormState,
} from "@/lib/support/admin-ticket-schema";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function updateAdminTicketAction(
  _previous: AdminTicketUpdateFormState,
  formData: FormData,
): Promise<AdminTicketUpdateFormState> {
  const parsed = parseAdminUpdateTicketFormData(formData);
  const closing = parsed.ok && (parsed.data.status === "resolved" || parsed.data.status === "closed");
  const gate = await requireAdminPermission(closing ? "support.close" : "support.reply");
  if (!gate.ok) {
    return { error: "permission" };
  }

  if (!parsed.ok) {
    return { error: "formInvalid", fieldErrors: parsed.fieldErrors, values: parsed.values };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_update_support_ticket", {
    p_ticket_id: parsed.data.ticketId,
    p_status: parsed.data.status,
    p_priority: parsed.data.priority,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });

  if (error) {
    return mapRpcError(error, parsed.values);
  }

  const row = data as { id?: string; status?: string; priority?: string } | null;
  if (!row?.id) {
    return { error: "ticketUnavailable", values: parsed.values };
  }

  // Audit is recorded inside the RPC (same transaction) so direct callers cannot bypass it.

  revalidatePath(adminRoutes.support);
  revalidatePath(`${adminRoutes.support}/tickets/${row.id}`);
  return {
    ok: true,
    values: {
      status: String(row.status ?? parsed.values.status),
      priority: String(row.priority ?? parsed.values.priority),
    },
  };
}

export async function replyAdminTicketAction(
  _previous: AdminTicketReplyFormState,
  formData: FormData,
): Promise<AdminTicketReplyFormState> {
  const parsed = parseAdminReplyTicketFormData(formData);
  const gate = await requireAdminPermission(parsed.ok && parsed.data.mode === "internal" ? "support.notes" : "support.reply");
  if (!gate.ok) {
    return { error: "permission" };
  }

  if (!parsed.ok) {
    return { error: "formInvalid", fieldErrors: parsed.fieldErrors, values: parsed.values };
  }

  const isInternal = parsed.data.mode === "internal";
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_reply_to_support_ticket", {
    p_ticket_id: parsed.data.ticketId,
    p_message: parsed.data.message,
    p_is_internal: isInternal,
    p_client_submission_id: parsed.data.submissionId,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
    p_reopen_if_closed: parsed.data.reopenIfClosed,
  });

  if (error) {
    return mapReplyRpcError(error, parsed.values);
  }

  const row = data as { id?: string; ticket_id?: string; is_internal?: boolean } | null;
  if (!row?.id || !row.ticket_id) {
    return { error: "ticketUnavailable", values: parsed.values };
  }

  // Audit is recorded inside the RPC (same transaction) so direct callers cannot bypass it.

  revalidatePath(adminRoutes.support);
  revalidatePath(`${adminRoutes.support}/tickets/${row.ticket_id}`);
  return { ok: true };
}

function mapRpcError(
  error: { code?: string; message?: string },
  values: NonNullable<AdminTicketUpdateFormState["values"]>,
): AdminTicketUpdateFormState {
  const code = error.code ?? "";
  const message = error.message ?? "";
  if (code === "P0002" || message.includes("not_found")) {
    return { error: "ticketNotFound", values };
  }
  if (message.includes("concurrent_modification")) {
    return { error: "ticketConcurrent", values };
  }
  if (code === "42501" || message.includes("not_authorized")) {
    return { error: "permission", values };
  }
  return { error: "ticketUnavailable", values };
}

function mapReplyRpcError(
  error: { code?: string; message?: string },
  values: NonNullable<AdminTicketReplyFormState["values"]>,
): AdminTicketReplyFormState {
  const code = error.code ?? "";
  const message = error.message ?? "";
  if (code === "P0002" || message.includes("not_found")) {
    return { error: "ticketNotFound", values };
  }
  if (message.includes("ticket_closed")) {
    return { error: "ticketClosed", values };
  }
  if (message.includes("concurrent_modification")) {
    return { error: "ticketConcurrent", values };
  }
  if (message.includes("submission_reuse")) {
    return { error: "ticketUnavailable", values };
  }
  if (code === "42501" || message.includes("not_authorized")) {
    return { error: "permission", values };
  }
  return { error: "ticketUnavailable", values };
}
