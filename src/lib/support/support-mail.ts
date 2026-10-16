import type { ContactTopic } from "./topics.ts";

export const DEFAULT_SUPPORT_EMAIL = "support@examsprepsolutions.com";
export const DEFAULT_SUPPORT_FROM = "Exam Prep Solutions <notifications@auth.examsprepsolutions.com>";

const TOPIC_LABELS: Record<ContactTopic, string> = {
  general: "General enquiry",
  account: "Account or login",
  subjects: "Subjects and learning materials",
  plans: "Plans or payments",
  technical: "Technical problem",
  correction: "Feedback or question correction",
};

const TICKET_CATEGORY_LABELS: Record<string, string> = {
  account: "Account",
  billing: "Billing",
  content: "Content",
  exam: "Exam",
  technical: "Technical",
  other: "Other",
};

export type SupportEmail = {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
};

export type MailDelivery = "sent" | "unconfigured" | "failed";

type ContactNotice = {
  reference: string;
  fullName: string;
  email: string;
  topic: string;
  message: string;
  transactionReference?: string | null;
  pageOrQuestionRef?: string | null;
  locale?: string | null;
  submittedAt: string;
  sourceUrl: string;
  supportEmail?: string;
  from?: string;
};

type TicketNotice = {
  reference: string;
  ticketId: string;
  category: string;
  subjectLine: string;
  message: string;
  studentName: string;
  studentEmail: string;
  openedAt: string;
  adminUrl: string;
  supportEmail?: string;
  from?: string;
};

export function supportRecipient(value = process.env.SUPPORT_EMAIL) {
  return safeMailbox(value) ?? DEFAULT_SUPPORT_EMAIL;
}

export function supportFromAddress(value = process.env.SUPPORT_FROM_EMAIL) {
  const trimmed = value?.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) {
    return DEFAULT_SUPPORT_FROM;
  }

  const named = trimmed.match(/^(.*)<([^<>]+)>$/);
  const email = named ? named[2] : trimmed;
  if (!safeMailbox(email) || !email.endsWith("@auth.examsprepsolutions.com")) {
    return DEFAULT_SUPPORT_FROM;
  }

  return named ? `${singleLine(named[1] ?? "", 80)} <${email.trim().toLowerCase()}>`.replace(/\s+</, " <") : email.trim().toLowerCase();
}

export function buildContactNotification(input: ContactNotice): SupportEmail {
  const topicLabel = topicLabelFor(input.topic);
  const rows = [
    ["Full name", singleLine(input.fullName, 80)],
    ["Email", safeMailbox(input.email) ?? ""],
    ["Topic", topicLabel],
    ["Reference", singleLine(input.reference, 40)],
    ["Submitted", singleLine(input.submittedAt, 40)],
    ["Source", singleLine(input.sourceUrl, 200)],
    ["Language", singleLine(input.locale || "en", 12)],
  ];

  if (input.transactionReference) {
    rows.push(["Transaction reference", singleLine(input.transactionReference, 80)]);
  }

  if (input.pageOrQuestionRef) {
    rows.push(["Page or question", singleLine(input.pageOrQuestionRef, 200)]);
  }

  const message = plainText(input.message, 2000);
  const text = [
    "New contact enquiry",
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    "Message:",
    message,
  ].join("\n");

  return {
    from: supportFromAddress(input.from),
    to: supportRecipient(input.supportEmail),
    replyTo: safeMailbox(input.email) ?? undefined,
    subject: `Exam Prep Solutions contact: ${topicLabel}`,
    text,
    html: layoutHtml("New contact enquiry", rows, message),
  };
}

export function buildTicketNotification(input: TicketNotice): SupportEmail {
  const category = TICKET_CATEGORY_LABELS[input.category] ?? "Support";
  const rows = [
    ["Reference", singleLine(input.reference, 40)],
    ["Category", category],
    ["Subject", singleLine(input.subjectLine, 120)],
    ["Student", singleLine(input.studentName, 80)],
    ["Email", safeMailbox(input.studentEmail) ?? ""],
    ["Opened", singleLine(input.openedAt, 40)],
    ["Ticket", singleLine(input.adminUrl, 240)],
  ];
  const message = plainText(input.message, 4000);
  const text = [
    "A student opened a support ticket. The ticket in the app remains the record.",
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    "Message:",
    message,
  ].join("\n");

  return {
    from: supportFromAddress(input.from),
    to: supportRecipient(input.supportEmail),
    replyTo: safeMailbox(input.studentEmail) ?? undefined,
    subject: `Exam Prep Solutions support ticket: ${singleLine(input.reference, 40)}`,
    text,
    html: layoutHtml("New support ticket", rows, message),
  };
}

export function contactSourceUrl(appUrl: string) {
  return `${appUrl.replace(/\/$/, "")}/contact`;
}

export async function deliverSupportEmail(
  message: SupportEmail,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<MailDelivery> {
  const apiKey = options.apiKey?.trim() ?? "";
  if (!apiKey || apiKey.startsWith("NEXT_PUBLIC_") || apiKey === "your-resend-key") {
    return "unconfigured";
  }

  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: message.from,
        to: [message.to],
        reply_to: message.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });

    return response.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

function topicLabelFor(topic: string) {
  if (topic in TOPIC_LABELS) {
    return TOPIC_LABELS[topic as ContactTopic];
  }

  return "General enquiry";
}

function layoutHtml(title: string, rows: string[][], message: string) {
  const details = rows
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join("");

  return [
    `<h2>${escapeHtml(title)}</h2>`,
    `<table>${details}</table>`,
    "<h3>Message</h3>",
    `<p>${escapeHtml(message).replaceAll("\n", "<br>")}</p>`,
    "<p>Exam Prep Solutions<br>https://examsprepsolutions.com</p>",
  ].join("");
}

function plainText(value: string, max: number) {
  return value.replace(/\u0000/g, "").replace(/\r\n/g, "\n").trim().slice(0, max);
}

function singleLine(value: string, max: number) {
  return value.replace(/[\u0000\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

function safeMailbox(value?: string | null) {
  const email = value?.trim().toLowerCase() ?? "";
  if (!email || email.length > 254 || /[\s,<>]/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return null;
  }

  return email;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
