export const FAQ_CATEGORY_IDS = [
  "getting-started",
  "subjects",
  "plans",
  "ai",
  "account",
] as const;

export type FaqCategoryId = (typeof FAQ_CATEGORY_IDS)[number];

export type FaqFilterId = "all" | FaqCategoryId;

export const FAQ_FILTER_IDS = ["all", ...FAQ_CATEGORY_IDS] as const;

export const FAQ_ITEMS = [
  {
    id: "what-is-exam-prep-solutions",
    copyKey: "whatIs",
    category: "getting-started",
    aliases: ["wassce", "platform", "about", "exam prep", "who we are", "service"],
  },
  {
    id: "who-is-the-platform-for",
    copyKey: "whoFor",
    category: "getting-started",
    aliases: ["school", "private", "resit", "candidate", "who", "eligibility", "age"],
  },
  {
    id: "how-do-i-get-started",
    copyKey: "getStarted",
    category: "getting-started",
    aliases: ["register", "sign up", "start", "account", "trial", "begin"],
  },
  {
    id: "is-this-an-official-waec-website",
    copyKey: "officialWaec",
    category: "getting-started",
    aliases: ["waec", "official", "results", "registration", "endorsement", "government"],
  },
  {
    id: "which-subjects-can-i-explore",
    copyKey: "whichSubjects",
    category: "subjects",
    aliases: ["core", "elective", "catalogue", "catalog", "syllabus", "english", "mathematics"],
  },
  {
    id: "practice-and-mock-exam",
    copyKey: "practiceVsMock",
    category: "subjects",
    aliases: ["practice", "mock", "cbt", "timed", "score", "objective", "exam"],
  },
  {
    id: "theory-questions-and-model-answers",
    copyKey: "theoryHelp",
    category: "subjects",
    aliases: ["theory", "model answer", "marking", "mark scheme", "compare", "essay"],
  },
  {
    id: "interface-language-and-exam-questions",
    copyKey: "languageTranslate",
    category: "subjects",
    aliases: ["french", "francais", "italiano", "italian", "translate", "language", "interface"],
  },
  {
    id: "download-questions-or-solutions",
    copyKey: "downloads",
    category: "subjects",
    aliases: ["download", "pdf", "offline", "pack", "print", "export"],
  },
  {
    id: "grade-guarantee",
    copyKey: "gradeGuarantee",
    category: "subjects",
    aliases: ["grade", "guarantee", "pass", "result", "a1", "promise"],
  },
  {
    id: "try-before-paid-plan",
    copyKey: "tryBeforePaid",
    category: "plans",
    aliases: ["trial", "free", "try", "card", "checkout", "explore"],
  },
  {
    id: "how-much-does-it-cost",
    copyKey: "howMuch",
    category: "plans",
    aliases: ["fees", "fee", "cost", "price", "pricing", "payment", "plans", "ghs", "cedi", "weekly", "monthly", "yearly"],
  },
  {
    id: "payment-methods",
    copyKey: "paymentMethods",
    category: "plans",
    aliases: ["payment", "pay", "paystack", "momo", "mobile money", "card", "visa", "mtn"],
  },
  {
    id: "plan-renewal",
    copyKey: "renewal",
    category: "plans",
    aliases: ["renew", "renewal", "subscription", "automatic", "billing", "expire", "ends"],
  },
  {
    id: "paid-but-cannot-access",
    copyKey: "paidNoAccess",
    category: "plans",
    aliases: ["paid", "access", "transaction", "reference", "receipt", "failed", "unlock"],
  },
  {
    id: "how-ai-tutor-helps",
    copyKey: "aiTutor",
    category: "ai",
    aliases: ["ai", "tutor", "explanation", "guidance", "chat", "voice"],
  },
  {
    id: "ai-mock-examiner",
    copyKey: "aiExaminer",
    category: "ai",
    aliases: ["ai", "examiner", "mock feedback", "marking", "waec marking"],
  },
  {
    id: "can-ai-make-mistakes",
    copyKey: "aiMistakes",
    category: "ai",
    aliases: ["ai", "wrong", "mistake", "accurate", "hallucination", "check"],
  },
  {
    id: "ai-use-limits",
    copyKey: "aiLimits",
    category: "ai",
    aliases: ["ai", "limit", "quota", "daily", "unlimited", "allowance"],
  },
  {
    id: "forgot-password",
    copyKey: "forgotPassword",
    category: "account",
    aliases: ["password", "reset", "login", "signin", "email", "spam", "recovery"],
  },
  {
    id: "use-on-phone",
    copyKey: "useOnPhone",
    category: "account",
    aliases: ["phone", "mobile", "android", "app", "offline", "browser", "responsive"],
  },
  {
    id: "page-or-question-does-not-load",
    copyKey: "pageNotLoad",
    category: "account",
    aliases: ["load", "error", "refresh", "stuck", "blank", "autosave", "exam"],
  },
  {
    id: "report-incorrect-question",
    copyKey: "reportQuestion",
    category: "account",
    aliases: ["report", "incorrect", "wrong question", "error", "mistake", "contact"],
  },
] as const;

export type EditorialFaqId = (typeof FAQ_ITEMS)[number]["id"];
export type FaqCopyKey = (typeof FAQ_ITEMS)[number]["copyKey"];

export function isFaqFilterId(value: string | null | undefined): value is FaqFilterId {
  return value === "all" || FAQ_CATEGORY_IDS.includes(value as FaqCategoryId);
}

export function parseFaqCategory(value: string | null | undefined): FaqFilterId {
  return isFaqFilterId(value) ? value : "all";
}

export function mapPublishedFaqCategory(value: string | null | undefined): FaqCategoryId {
  const needle = (value ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();

  if (!needle.trim()) {
    return "account";
  }

  if (/start|general|about|getting/.test(needle)) {
    return "getting-started";
  }

  if (/subject|practice|mock|question|syllabus/.test(needle)) {
    return "subjects";
  }

  if (/plan|pay|price|billing|trial|fee|cost/.test(needle)) {
    return "plans";
  }

  if (/\bai\b|tutor|examiner/.test(needle)) {
    return "ai";
  }

  return "account";
}

export type PublishedFaqRecord = {
  id: string;
  question: string;
  answer: string;
  category: string | null;
  displayOrder: number;
};

export function faqAnchorId(id: string) {
  return `faq-${id}`;
}

export function parseFaqHash(hash: string | null | undefined) {
  const raw = (hash ?? "").replace(/^#/, "").trim();

  if (!raw) {
    return null;
  }

  return raw.startsWith("faq-") ? raw.slice(4) : raw;
}
