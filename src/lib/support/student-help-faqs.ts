import { studentRoutes } from "../constants/routes.ts";
import type { TicketCategory } from "./ticket-status.ts";

export const STUDENT_HELP_FAQ_GROUPS = [
  "account",
  "subjects",
  "access",
  "technical",
] as const;

export type StudentHelpFaqGroup = (typeof STUDENT_HELP_FAQ_GROUPS)[number];

export type StudentHelpFaqItem = {
  id: string;
  group: StudentHelpFaqGroup;
  /** Maps to messages under student.help.faq.<copyKey> */
  copyKey:
    | "updateProfile"
    | "profilePhoto"
    | "languageTheme"
    | "passwordReset"
    | "ghanaSyllabus"
    | "browseSubjects"
    | "objectivePractice"
    | "mocksTheory"
    | "accessSignIn"
    | "billingPlans"
    | "pageNotLoading"
    | "photoUploadIssue";
  aliases: string[];
  /** Optional in-app links shown under the answer. */
  links?: Array<{
    href: string;
    labelKey: "dashboard" | "subjects" | "settings" | "practice" | "tickets" | "newTicket";
  }>;
};

/**
 * Student Help centre FAQs — only describe features that ship today.
 * Do not invent payment terms, staff contacts, or response-time promises.
 */
export const STUDENT_HELP_FAQS: readonly StudentHelpFaqItem[] = [
  {
    id: "update-profile",
    group: "account",
    copyKey: "updateProfile",
    aliases: ["name", "phone", "country", "profile", "settings", "account"],
    links: [{ href: studentRoutes.settings, labelKey: "settings" }],
  },
  {
    id: "profile-photo",
    group: "account",
    copyKey: "profilePhoto",
    aliases: ["avatar", "photo", "picture", "image"],
    links: [{ href: studentRoutes.settings, labelKey: "settings" }],
  },
  {
    id: "language-theme",
    group: "account",
    copyKey: "languageTheme",
    aliases: ["language", "theme", "dark", "french", "italian", "english"],
    links: [{ href: studentRoutes.settings, labelKey: "settings" }],
  },
  {
    id: "password-reset",
    group: "account",
    copyKey: "passwordReset",
    aliases: ["password", "reset", "security", "sign in"],
    links: [{ href: studentRoutes.settings, labelKey: "settings" }],
  },
  {
    id: "ghana-syllabus",
    group: "subjects",
    copyKey: "ghanaSyllabus",
    aliases: ["ghana", "syllabus", "waec", "wassce", "shared", "catalogue"],
    links: [{ href: studentRoutes.subjects, labelKey: "subjects" }],
  },
  {
    id: "browse-subjects",
    group: "subjects",
    copyKey: "browseSubjects",
    aliases: ["subjects", "topics", "catalogue", "core", "elective"],
    links: [{ href: studentRoutes.subjects, labelKey: "subjects" }],
  },
  {
    id: "objective-practice",
    group: "subjects",
    copyKey: "objectivePractice",
    aliases: ["practice", "objective", "mcq", "questions", "untimed"],
    links: [{ href: studentRoutes.subjects, labelKey: "subjects" }],
  },
  {
    id: "mocks-theory",
    group: "subjects",
    copyKey: "mocksTheory",
    aliases: ["mock", "theory", "essay", "timed", "exam"],
  },
  {
    id: "access-sign-in",
    group: "access",
    copyKey: "accessSignIn",
    aliases: ["login", "sign in", "access", "locked", "subscription", "expired"],
    links: [
      { href: studentRoutes.dashboard, labelKey: "dashboard" },
      { href: `${studentRoutes.help}/new`, labelKey: "newTicket" },
    ],
  },
  {
    id: "billing-plans",
    group: "access",
    copyKey: "billingPlans",
    aliases: ["billing", "payment", "plan", "price", "subscribe"],
    links: [{ href: `${studentRoutes.help}/new`, labelKey: "newTicket" }],
  },
  {
    id: "page-not-loading",
    group: "technical",
    copyKey: "pageNotLoading",
    aliases: ["bug", "error", "blank", "loading", "crash", "technical"],
    links: [{ href: `${studentRoutes.help}/new`, labelKey: "newTicket" }],
  },
  {
    id: "photo-upload-issue",
    group: "technical",
    copyKey: "photoUploadIssue",
    aliases: ["upload", "photo", "failed", "avatar", "image"],
    links: [
      { href: studentRoutes.settings, labelKey: "settings" },
      { href: `${studentRoutes.help}/new`, labelKey: "newTicket" },
    ],
  },
] as const;

export function filterStudentHelpFaqs(query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return STUDENT_HELP_FAQS;
  }

  return STUDENT_HELP_FAQS.filter((item) => {
    if (item.id.includes(needle) || item.copyKey.toLowerCase().includes(needle)) {
      return true;
    }
    return item.aliases.some((alias) => alias.includes(needle) || needle.includes(alias));
  });
}

/** Map ticket category to help FAQ group for cross-links. */
export function faqGroupForTicketCategory(category: TicketCategory): StudentHelpFaqGroup {
  switch (category) {
    case "account":
      return "account";
    case "billing":
      return "access";
    case "content":
    case "exam":
      return "subjects";
    case "technical":
      return "technical";
    default:
      return "account";
  }
}
