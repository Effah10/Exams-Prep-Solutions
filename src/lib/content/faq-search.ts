import { normalizeSearchText } from "./catalogue-search.ts";

import type { FaqCategoryId, FaqFilterId } from "./faq-content.ts";

const SHORT_TOKEN_MAX = 3;
const PREFIX_MIN = 4;

const QUERY_SYNONYMS: Record<string, readonly string[]> = {
  fees: ["fee", "cost", "price", "pricing", "payment", "plans"],
  fee: ["fees", "cost", "price", "pricing"],
  cost: ["fees", "price", "pricing", "ghs"],
  costs: ["fees", "price", "pricing"],
  price: ["fees", "cost", "pricing"],
  prices: ["fees", "cost", "pricing"],
  pricing: ["fees", "cost", "price", "plans", "payment"],
  payment: ["pay", "paid", "paystack", "momo", "checkout", "plans"],
  payments: ["pay", "paid", "paystack", "momo"],
  pay: ["payment", "paid", "checkout"],
  paid: ["payment", "pay", "access"],
  momo: ["payment", "paystack", "mobile"],
  password: ["login", "reset", "recovery"],
  passwords: ["login", "reset"],
  login: ["password", "signin"],
  signin: ["login", "password"],
  reset: ["password", "recovery"],
  ai: ["tutor", "examiner", "intelligence"],
  tutor: ["ai", "explanation", "guidance"],
  examiner: ["ai", "mock", "feedback"],
  download: ["pdf", "pack"],
  downloads: ["pdf", "pack"],
  pdf: ["download"],
  french: ["francais", "translate"],
  francais: ["french", "translate"],
  italian: ["italiano", "translate"],
  italiano: ["italian", "translate"],
  language: ["translate", "interface"],
  translate: ["language", "interface"],
};

export type FaqSearchRecord = {
  id: string;
  category: FaqCategoryId;
  question: string;
  answer: string;
  keywords: readonly string[];
};

export type FaqSearchHit<T extends FaqSearchRecord> = {
  item: T;
  score: number;
};

export type HighlightPart = {
  text: string;
  match: boolean;
};

export function searchFaqs<T extends FaqSearchRecord>(
  items: readonly T[],
  query: string,
  category: FaqFilterId = "all",
): FaqSearchHit<T>[] {
  const scoped = category === "all" ? items : items.filter((item) => item.category === category);
  const needle = normalizeSearchText(query);

  if (!needle) {
    return scoped.map((item) => ({ item, score: 0 }));
  }

  const queryTokens = meaningfulTokens(needle);
  const hits: FaqSearchHit<T>[] = [];

  for (const item of scoped) {
    const score = scoreFaq(item, needle, queryTokens);

    if (score > 0) {
      hits.push({ item, score });
    }
  }

  hits.sort((left, right) => right.score - left.score || scoped.indexOf(left.item) - scoped.indexOf(right.item));
  return hits;
}

export function highlightMatches(text: string, query: string): HighlightPart[] {
  const needle = normalizeSearchText(query);
  const tokens = unique(meaningfulTokens(needle)).filter((token) => token.length >= 2);

  if (!text || tokens.length === 0) {
    return [{ text, match: false }];
  }

  const ranges = findMatchRanges(text, tokens);

  if (ranges.length === 0) {
    return [{ text, match: false }];
  }

  const parts: HighlightPart[] = [];
  let cursor = 0;

  for (const range of ranges) {
    if (range.start > cursor) {
      parts.push({ text: text.slice(cursor, range.start), match: false });
    }

    parts.push({ text: text.slice(range.start, range.end), match: true });
    cursor = range.end;
  }

  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), match: false });
  }

  return parts;
}

function scoreFaq(item: FaqSearchRecord, needle: string, queryTokens: string[]) {
  const title = normalizeSearchText(item.question);
  const answer = normalizeSearchText(item.answer);
  const keywords = normalizeSearchText(item.keywords.join(" "));
  const titleWords = tokenize(title);
  const answerWords = tokenize(answer);
  const keywordWords = tokenize(keywords);

  if (!queryTokens.every((token) => tokenSatisfied(token, titleWords, keywordWords, answerWords))) {
    return 0;
  }

  let score = 0;

  if (title === needle) {
    score += 200;
  }

  if (hasPhrase(title, needle)) {
    score += 100;
  }

  if (hasPhrase(keywords, needle)) {
    score += 70;
  }

  if (hasPhrase(answer, needle)) {
    score += 45;
  }

  for (const token of queryTokens) {
    const options = [token, ...synonymsFor(token)];

    if (options.some((option) => wordMatch(option, titleWords) === "exact")) {
      score += 18;
    } else if (options.some((option) => wordMatch(option, titleWords) === "prefix")) {
      score += 12;
    }

    if (options.some((option) => wordMatch(option, keywordWords) === "exact")) {
      score += 10;
    } else if (options.some((option) => wordMatch(option, keywordWords) === "prefix")) {
      score += 6;
    }

    if (options.some((option) => wordMatch(option, answerWords) === "exact")) {
      score += 4;
    } else if (options.some((option) => wordMatch(option, answerWords) === "prefix")) {
      score += 2;
    }
  }

  return score;
}

function tokenSatisfied(token: string, titleWords: string[], keywordWords: string[], answerWords: string[]) {
  return [token, ...synonymsFor(token)].some(
    (option) =>
      wordMatch(option, titleWords) !== "none" ||
      wordMatch(option, keywordWords) !== "none" ||
      wordMatch(option, answerWords) !== "none",
  );
}

function wordMatch(token: string, words: string[]) {
  if (words.includes(token)) {
    return "exact";
  }

  if (token.length > SHORT_TOKEN_MAX && token.length >= PREFIX_MIN && words.some((word) => word.startsWith(token))) {
    return "prefix";
  }

  return "none";
}

function hasPhrase(haystack: string, needle: string) {
  if (!haystack || !needle) {
    return false;
  }

  return ` ${haystack} `.includes(` ${needle} `);
}

function synonymsFor(token: string) {
  return QUERY_SYNONYMS[token] ?? [];
}

function meaningfulTokens(value: string) {
  const tokens = tokenize(value);
  const kept = tokens.filter((token) => token !== "a" && token !== "an" && token !== "the");
  return kept.length > 0 ? kept : tokens;
}

function tokenize(value: string) {
  return value.split(" ").filter(Boolean);
}

function unique(values: string[]) {
  return [...new Set(values)];
}

function findMatchRanges(text: string, tokens: string[]) {
  const folded: string[] = [];
  const map: number[] = [];

  for (let index = 0; index < text.length; index += 1) {
    const foldedChar = foldChar(text[index] ?? "");

    for (const char of foldedChar) {
      folded.push(char);
      map.push(index);
    }
  }

  const haystack = folded.join("");
  const ranges: { start: number; end: number }[] = [];

  for (const token of tokens) {
    let from = 0;

    while (from < haystack.length) {
      const at = indexOfWord(haystack, token, from);

      if (at < 0) {
        break;
      }

      const start = map[at] ?? 0;
      const last = map[at + token.length - 1] ?? start;
      ranges.push({ start, end: last + 1 });
      from = at + token.length;
    }
  }

  return mergeRanges(ranges);
}

function indexOfWord(haystack: string, token: string, from: number) {
  let cursor = from;

  while (cursor < haystack.length) {
    const at = haystack.indexOf(token, cursor);

    if (at < 0) {
      return -1;
    }

    const before = at === 0 || haystack[at - 1] === " ";
    const afterIndex = at + token.length;
    const afterChar = haystack[afterIndex];
    const exactAfter = afterIndex >= haystack.length || afterChar === " ";
    const prefixAfter = token.length >= PREFIX_MIN && afterChar !== undefined && afterChar !== " ";

    if (before && (exactAfter || prefixAfter)) {
      return at;
    }

    cursor = at + 1;
  }

  return -1;
}

function foldChar(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ");
}

function mergeRanges(ranges: { start: number; end: number }[]) {
  if (ranges.length === 0) {
    return [];
  }

  const ordered = [...ranges].sort((left, right) => left.start - right.start || left.end - right.end);
  const merged = [ordered[0]];

  for (const range of ordered.slice(1)) {
    const last = merged[merged.length - 1];

    if (range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  return merged;
}
