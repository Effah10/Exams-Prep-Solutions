import { requireAdminPermission } from "@/lib/admin/access";
import { paymentReportEnvironment, paymentReportQuery } from "@/lib/admin/payment-report";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export async function GET(request: Request) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return new Response(null, { status: 403 });
  const params = new URL(request.url).searchParams;
  const filters = Object.fromEntries(["q", "status", "environment", "channel", "from", "to", "plan"]
    .map((key) => [key, params.get(key) ?? undefined]));
  const environment = paymentReportEnvironment(filters);
  const { data, error, count } = await paymentReportQuery(filters).limit(1000);
  if (error) return new Response(null, { status: 503 });
  if ((count ?? 0) > 1000) return new Response("Narrow the filters to at most 1,000 records.", { status: 422 });
  const audit = await createSupabaseAdminClient().from("admin_audit_logs").insert({
    admin_id: gate.auth.user.id, action: "payment_report_export", entity_type: "payments",
    metadata: { environment, count, filtered: Object.values(filters).some(Boolean) },
  });
  if (audit.error) return new Response(null, { status: 503 });

  const rows = [
    ["Reference", "Status", "Environment", "Currency", "Total pesewas", "Student ID", "Plan", "Channel", "Created at", "Paid at"],
    ...(data ?? []).map((row) => [
      row.reference, row.status, row.environment, row.currency, row.total_pesewas ?? Math.round(Number(row.amount) * 100),
      row.student_id, (row.subscription_plans as unknown as { name: string } | null)?.name, row.payment_channel, row.created_at, row.paid_at,
    ]),
  ];
  return new Response(rows.map((row) => row.map(csvCell).join(",")).join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="payments-' + environment + '.csv"',
      "Cache-Control": "private, no-store",
    },
  });
}
