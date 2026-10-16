"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";

import { getLocale } from "next-intl/server";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { parseLocale } from "@/i18n/config";
import { getPublicEnv } from "@/lib/env";
import { consumeContactRateLimit } from "@/lib/support/rate-limit";
import {
  buildContactNotification,
  contactSourceUrl,
  deliverSupportEmail,
} from "@/lib/support/support-mail";
import { topicNeedsPageReference, topicNeedsTransactionReference } from "@/lib/support/topics";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { parseContactFormData, type ContactFormState, type ContactInput } from "@/lib/validators/support";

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
      return deliverStoredEnquiry(admin, existing.data.reference);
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
        return notifyContactEnquiry({
          reference: data.reference,
          fullName: parsed.data.fullName,
          email: parsed.data.email,
          topic: parsed.data.topic,
          message: parsed.data.message,
          transactionReference,
          pageOrQuestionRef,
          locale,
          submittedAt: new Date().toISOString(),
        });
      }

      if (error?.code === "23505" && `${error.message} ${error.details ?? ""}`.includes("client_submission_id")) {
        const replay = await admin
          .from("contact_enquiries")
          .select("reference")
          .eq("client_submission_id", submissionId)
          .maybeSingle();

        if (replay.data?.reference) {
          return deliverStoredEnquiry(admin, replay.data.reference);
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

type EnquiryRow = {
  reference: string;
  full_name: string;
  email: string;
  topic: string;
  message: string;
  transaction_reference: string | null;
  page_or_question_ref: string | null;
  locale: string | null;
  created_at: string;
};

async function deliverStoredEnquiry(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  reference: string,
) {
  const stored = await admin
    .from("contact_enquiries")
    .select("reference, full_name, email, topic, message, transaction_reference, page_or_question_ref, locale, created_at")
    .eq("reference", reference)
    .maybeSingle();

  const row = stored.data as EnquiryRow | null;
  if (!row?.reference) {
    return { error: "contactUnavailable" as const };
  }

  return notifyContactEnquiry({
    reference: row.reference,
    fullName: row.full_name,
    email: row.email,
    topic: row.topic,
    message: row.message,
    transactionReference: row.transaction_reference,
    pageOrQuestionRef: row.page_or_question_ref,
    locale: row.locale ?? "en",
    submittedAt: row.created_at,
  });
}

async function notifyContactEnquiry(input: {
  reference: string;
  fullName: string;
  email: string;
  topic: ContactInput["topic"] | string;
  message: string;
  transactionReference: string | null;
  pageOrQuestionRef: string | null;
  locale: string;
  submittedAt: string;
}): Promise<ContactFormState> {
  const delivery = await deliverSupportEmail(
    buildContactNotification({
      ...input,
      sourceUrl: contactSourceUrl(getPublicEnv().NEXT_PUBLIC_APP_URL),
    }),
    { apiKey: process.env.RESEND_API_KEY },
  );

  if (delivery !== "sent") {
    return { error: "contactUnavailable" };
  }

  return { reference: input.reference };
}
