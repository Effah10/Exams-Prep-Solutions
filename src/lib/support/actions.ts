"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";

import { getLocale } from "next-intl/server";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { parseLocale } from "@/i18n/config";
import { consumeContactRateLimit } from "@/lib/support/rate-limit";
import { topicNeedsPageReference, topicNeedsTransactionReference } from "@/lib/support/topics";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { parseContactFormData, type ContactFormState } from "@/lib/validators/support";

export async function submitContactEnquiryAction(
  _previous: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  const parsed = parseContactFormData(formData);

  if (parsed.honeypot) {
    await consumeLimitsSafely();
    return { error: "formInvalid" };
  }

  if (!parsed.ok) {
    return { error: "formInvalid", fieldErrors: parsed.fieldErrors };
  }

  const limit = await consumeLimitsSafely(parsed.data.email);

  if (limit === "unavailable") {
    return { error: "contactUnavailable" };
  }

  if (limit === "limited") {
    return { error: "rate_limit" };
  }

  const locale = parseLocale(parsed.data.locale || (await getLocale()));
  const auth = await getOptionalAuth();
  const submissionId = parsed.data.submissionId ?? crypto.randomUUID();
  const transactionReference = topicNeedsTransactionReference(parsed.data.topic)
    ? parsed.data.transactionReference ?? null
    : null;
  const pageOrQuestionRef = topicNeedsPageReference(parsed.data.topic)
    ? parsed.data.pageOrQuestionRef ?? null
    : null;

  try {
    const admin = createSupabaseAdminClient();
    const existing = await admin
      .from("contact_enquiries")
      .select("reference")
      .eq("client_submission_id", submissionId)
      .maybeSingle();

    if (existing.data?.reference) {
      return { reference: existing.data.reference };
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const reference = createEnquiryReference();
      const { data, error } = await admin
        .from("contact_enquiries")
        .insert({
          reference,
          client_submission_id: submissionId,
          full_name: parsed.data.fullName,
          email: parsed.data.email.toLowerCase(),
          topic: parsed.data.topic,
          message: parsed.data.message,
          transaction_reference: transactionReference,
          page_or_question_ref: pageOrQuestionRef,
          locale,
          user_id: auth?.profile.id ?? null,
        })
        .select("reference")
        .maybeSingle();

      if (!error && data?.reference) {
        return { reference: data.reference };
      }

      if (error?.code === "23505" && `${error.message} ${error.details ?? ""}`.includes("client_submission_id")) {
        const replay = await admin
          .from("contact_enquiries")
          .select("reference")
          .eq("client_submission_id", submissionId)
          .maybeSingle();

        if (replay.data?.reference) {
          return { reference: replay.data.reference };
        }
      }

      if (error?.code !== "23505") {
        return { error: "contactUnavailable" };
      }
    }

    return { error: "contactUnavailable" };
  } catch {
    return { error: "contactUnavailable" };
  }
}

async function consumeLimitsSafely(email?: string) {
  try {
    const ip = readClientIp(await headers());
    const keys = [`ip:${ip}`];

    if (email?.trim()) {
      keys.push(`email:${email.trim().toLowerCase()}`);
    }

    const allowed = await consumeContactRateLimit(keys);
    return allowed ? "ok" : "limited";
  } catch {
    return "unavailable";
  }
}

function readClientIp(requestHeaders: Headers) {
  const forwarded = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || requestHeaders.get("x-real-ip") || requestHeaders.get("cf-connecting-ip") || "unknown";
}

function createEnquiryReference() {
  return `EPS-${randomBytes(4).toString("hex").toUpperCase()}`;
}
