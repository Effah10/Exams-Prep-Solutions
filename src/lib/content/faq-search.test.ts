import assert from "node:assert/strict";
import { test } from "node:test";

import { FAQ_ITEMS } from "./faq-content.ts";
import { highlightMatches, searchFaqs, type FaqSearchRecord } from "./faq-search.ts";

const items: FaqSearchRecord[] = FAQ_ITEMS.map((item) => ({
  id: item.id,
  category: item.category,
  question: item.id.replaceAll("-", " "),
  answer: `${item.copyKey} ${item.aliases.join(" ")}`,
  keywords: item.aliases,
}));

function ids(query: string, category: Parameters<typeof searchFaqs>[2] = "all") {
  return searchFaqs(items, query, category).map((hit) => hit.item.id);
}

test("payment ranks plan and access answers, not arbitrary substrings", () => {
  const found = ids("payment");
  assert.ok(found.includes("how-much-does-it-cost"));
  assert.ok(found.includes("payment-methods"));
  assert.ok(found.includes("paid-but-cannot-access"));
  assert.equal(found.includes("what-is-exam-prep-solutions"), false);
});

test("fees alias finds pricing", () => {
  assert.equal(ids("fees")[0], "how-much-does-it-cost");
});

test("password finds the reset answer via login alias", () => {
  const found = ids("password");
  assert.equal(found[0], "forgot-password");
  assert.equal(found.includes("use-on-phone"), false);
});

test("French finds the interface language answer", () => {
  assert.ok(ids("French").includes("interface-language-and-exam-questions"));
});

test("AI finds tutor and examiner answers", () => {
  const found = ids("AI");
  assert.ok(found.includes("how-ai-tutor-helps"));
  assert.ok(found.includes("ai-mock-examiner"));
  assert.ok(found.includes("can-ai-make-mistakes"));
  assert.ok(found.includes("ai-use-limits"));
});

test("download finds the materials answer", () => {
  const found = ids("download");
  assert.equal(found[0], "download-questions-or-solutions");
  assert.equal(found.includes("use-on-phone"), false);
});

test("category and search combine with AND", () => {
  assert.ok(ids("AI", "ai").includes("how-ai-tutor-helps"));
  assert.equal(ids("AI", "plans").length, 0);
  assert.ok(ids("payment", "plans").includes("payment-methods"));
});

test("empty query keeps editorial order inside a category", () => {
  const found = ids("", "getting-started");
  assert.deepEqual(found, [
    "what-is-exam-prep-solutions",
    "who-is-the-platform-for",
    "how-do-i-get-started",
    "is-this-an-official-waec-website",
  ]);
});

test("short tokens do not match buried letters", () => {
  assert.equal(
    searchFaqs(
      [
        {
          id: "display",
          category: "account",
          question: "Why does the display look faded?",
          answer: "The display can look pale on some screens.",
          keywords: [],
        },
      ],
      "pay",
    ).length,
    0,
  );
});

test("accented queries match after normalisation", () => {
  const found = searchFaqs(
    [
      {
        id: "language",
        category: "subjects",
        question: "La langue de l’interface traduit-elle les questions ?",
        answer: "Français et italiano changent seulement les menus.",
        keywords: ["français"],
      },
    ],
    "francais",
  );

  assert.equal(found[0]?.item.id, "language");
});

test("exact title outranks a later whole-word answer match", () => {
  const ranked = searchFaqs(
    [
      {
        id: "later",
        category: "plans",
        question: "Something else",
        answer: "This mentions pricing only in the answer body.",
        keywords: [],
      },
      {
        id: "title",
        category: "plans",
        question: "How much does pricing cost?",
        answer: "See the plans page.",
        keywords: [],
      },
    ],
    "pricing",
  );

  assert.equal(ranked[0]?.item.id, "title");
});

test("highlight wraps matched words without raw HTML", () => {
  const parts = highlightMatches("Reset your password from the login screen.", "password");
  assert.deepEqual(
    parts.filter((part) => part.match).map((part) => part.text.toLowerCase()),
    ["password"],
  );
  assert.equal(
    parts.map((part) => part.text).join(""),
    "Reset your password from the login screen.",
  );
});
