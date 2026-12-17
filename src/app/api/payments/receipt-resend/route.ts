import { appBaseUrl } from "@/lib/billing/paystack-config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const origin = new URL(appBaseUrl()).origin;
  if (request.headers.get("origin") !== origin) {
    return new Response(null, { status: 403 });
  }
  const form = await request.formData();
  const reference = form.get("reference");
  if (typeof reference !== "string" || !/^[A-Za-z0-9-]{1,100}$/.test(reference)) {
    return new Response(null, { status: 400 });
  }

  const supabase = await createSupabaseServerClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) return new Response(null, { status: 401 });
  const { data, error } = await supabase.rpc("billing_queue_receipt_resend", { p_reference: reference });
  if (error) return new Response(null, { status: 503 });
  return Response.redirect(new URL("/student/payments/receipt/" + reference + "?resend=" + (data ? "queued" : "unavailable"), origin), 303);
}
