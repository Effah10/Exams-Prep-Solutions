import { timingSafeEqual } from "node:crypto";
import { appBaseUrl } from "@/lib/billing/paystack-config";
import { formatPesewasLabel } from "@/lib/billing/money";
import { renderPaymentConfirmationEmail } from "@/lib/billing/payment-confirmation-email";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

function authorized(request: Request, secret: string) {
  const expected = Buffer.from("Bearer " + secret);
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  return secret.length >= 32 && expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function POST(request: Request) {
  if (!authorized(request, process.env.BILLING_EMAIL_CRON_SECRET ?? "")) {
    return new Response(null, { status: 401 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.BILLING_EMAIL_FROM;
  if (!apiKey || !from) return Response.json({ error: "delivery_not_configured" }, { status: 503 });

  const admin = createSupabaseAdminClient();
  const { data: jobs, error } = await admin.rpc("billing_claim_email_jobs");
  if (error) return Response.json({ error: "claim_failed" }, { status: 503 });

  await Promise.all((jobs ?? []).map(async (job: {
    id: string; payment_id: string; student_id: string; kind: string; expires_at: string | null; attempts: number;
  }) => {
    const complete = (fields: Record<string, unknown>) => admin.from("billing_email_jobs")
      .update(fields).eq("id", job.id).eq("attempts", job.attempts);
    try {
      const { data: payment, error: lookupError } = await admin.from("payments")
        .select("student_id, reference, status, environment, total_pesewas, access_starts_at, access_expires_at, payment_channel, subscription_id, quote_breakdown")
        .eq("id", job.payment_id).single();
      if (lookupError) throw lookupError;
      if (payment.status !== "success" || payment.student_id !== job.student_id ||
          !["test", "live"].includes(payment.environment)) {
        await complete({ attempts: 6, last_error: "payment_ineligible" });
        return;
      }

      const { data: { user }, error: userError } = await admin.auth.admin.getUserById(job.student_id);
      if (userError) throw userError;
      const email = user?.email?.trim().toLowerCase();
      const isTest = payment.environment === "test";
      const testRecipients = (process.env.BILLING_EMAIL_TEST_RECIPIENTS ?? "").split(",")
        .map((entry) => entry.trim().toLowerCase());
      if (!email || !user?.email_confirmed_at ||
          (isTest && (!testRecipients.includes(email) || !(await isApprovedBillingTester(job.student_id))))) {
        await complete({ attempts: 6, last_error: "recipient_ineligible" });
        return;
      }

      const origin = appBaseUrl();
      const date = (value: unknown) => typeof value === "string" ? new Date(value).toLocaleDateString("en-GH", { timeZone: "UTC" }) : "";
      const quote = payment.quote_breakdown as { plan?: string } | null;
      let message;
      if (job.kind === "expiry") {
        const { data: subscription, error: subscriptionError } = await admin.from("subscriptions")
          .select("student_id, status, expires_at").eq("id", payment.subscription_id).maybeSingle();
        if (subscriptionError) throw subscriptionError;
        if (!subscription || subscription.student_id !== job.student_id || subscription.status !== "active" ||
            Date.parse(subscription.expires_at) !== Date.parse(job.expires_at ?? "") ||
            Date.parse(subscription.expires_at) <= Date.now()) {
          await complete({ attempts: 6, last_error: "expiry_changed" });
          return;
        }
        message = {
          subject: "Your Exam Prep Solutions access expires soon",
          text: "Your paid access ends on " + date(subscription.expires_at) + ". View your plans: " + new URL("/student/plans", origin).href,
        };
      } else {
        message = renderPaymentConfirmationEmail({
          studentName: "student",
          plan: quote?.plan ?? "Exam Prep Solutions",
          reference: payment.reference,
          amount: formatPesewasLabel(payment.total_pesewas),
          method: payment.payment_channel === "mobile_money" ? "Mobile Money" : payment.payment_channel === "card" ? "Card" : "Paystack",
          starts: date(payment.access_starts_at),
          expires: date(payment.access_expires_at),
          appOrigin: origin,
          test: isTest,
        });
      }

      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
          "Idempotency-Key": "eps-billing-" + job.id,
        },
        body: JSON.stringify({ from, to: [email], ...message }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        await complete({ last_error: "resend_" + response.status, ...(retryable ? {} : { attempts: 6 }) });
        return;
      }
      const result = await response.json() as { id?: string };
      await complete({ sent_at: new Date().toISOString(), provider_id: result.id ?? null, last_error: null });
    } catch {
      await complete({ last_error: "delivery_failed" });
    }
  }));

  return Response.json({ processed: jobs?.length ?? 0 });
}
