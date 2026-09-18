const SHORT_TOKEN_MAX = 3;
const PREFIX_MIN = 4;
const FUZZY_MIN = 5;
const STOPWORDS = new Set(["a", "an", "the", "of", "in", "and", "et", "de", "la", "le", "les", "di", "del", "della"]);

const ALIASES_BY_SLUG: Record<string, readonly string[]> = {
  mathematics: ["maths", "math", "core maths", "core math", "core mathematics", "mathematics core"],
  "mathematics-elective": [
    "maths",
    "math",
    "elective maths",
    "elective math",
    "elective mathematics",
    "further maths",
    "further math",
  ],
  "ict-elective": ["ict", "i.c.t", "tic", "computers", "computer science", "information technology"],
  "financial-accounting": ["accounting", "accounts", "financial accounts"],
  "principles-of-cost-accounting": ["accounting", "accounts", "cost accounting", "costing"],
  "christian-religious-studies": ["crs", "christian religious", "bible knowledge"],
  "islamic-religious-studies": ["irs", "islamic religious"],
  "west-africa-traditional-religion": ["watr", "traditional religion"],
  "social-studies": ["social"],
  "english-language": ["english", "eng"],
  "literature-in-english": ["literature", "lit"],
  "general-knowledge-in-art": ["gka"],
  government: ["govt"],
};

export type CatalogueSearchSubject = {
  slug: string;
  name: string;
  label: string;
};

export type CatalogueSearchHit<T extends CatalogueSearchSubject> = {
  subject: T;
  score: number;
};

export type CatalogueSearchResult<T extends CatalogueSearchSubject> = {
  hits: CatalogueSearchHit<T>[];
  suggestion: string | null;
};

export function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function searchCatalogue<T extends CatalogueSearchSubject>(
  subjects: readonly T[],
  query: string,
): CatalogueSearchResult<T> {
  const needle = normalizeSearchText(query);

  if (!needle) {
    return {
      hits: subjects.map((subject) => ({ subject, score: 0 })),
      suggestion: null,
    };
  }

  const queryTokens = meaningfulTokens(needle);
  const hits: CatalogueSearchHit<T>[] = [];

  for (const subject of subjects) {
    const score = scoreSubject(subject, needle, queryTokens);

    if (score > 0) {
      hits.push({ subject, score });
    }
  }

  hits.sort((left, right) => right.score - left.score || subjects.indexOf(left.subject) - subjects.indexOf(right.subject));

  return {
    hits,
    suggestion: hits.length === 0 ? suggestSubject(subjects, queryTokens) : null,
  };
}

function aliasesFor(slug: string) {
  return ALIASES_BY_SLUG[slug] ?? [];
}

function scoreSubject(subject: CatalogueSearchSubject, needle: string, queryTokens: string[]) {
  const aliases = aliasesFor(subject.slug).map(normalizeSearchText);
  const fields = [normalizeSearchText(subject.name), normalizeSearchText(subject.label), ...aliases].filter(Boolean);

  if (fields.some((field) => field === needle)) {
    return 1000;
  }

  const tokens = unique([
    ...fields.flatMap(tokenize),
    ...aliases.flatMap(tokenize),
  ]);

  if (queryTokens.every((token) => tokens.includes(token))) {
    return 800;
  }

  if (queryTokens.every((token) => token.length >= PREFIX_MIN && tokens.some((item) => item.startsWith(token)))) {
    return 600;
  }

  if (queryTokens.every((token) => tokenMatches(token, tokens))) {
    return queryTokens.some((token) => token.length <= SHORT_TOKEN_MAX) ? 500 : 400;
  }

  return 0;
}

function tokenMatches(token: string, haystack: string[]) {
  if (haystack.includes(token)) {
    return true;
  }

  if (token.length <= SHORT_TOKEN_MAX) {
    return false;
  }

  if (token.length >= PREFIX_MIN && haystack.some((item) => item.startsWith(token))) {
    return true;
  }

  if (token.length >= FUZZY_MIN) {
    return haystack.some((item) => item.length >= FUZZY_MIN && levenshtein(token, item) === 1);
  }

  return false;
}

function suggestSubject<T extends CatalogueSearchSubject>(subjects: readonly T[], queryTokens: string[]) {
  const fuzzyTokens = queryTokens.filter((token) => token.length >= FUZZY_MIN);

  if (fuzzyTokens.length === 0) {
    return null;
  }

  let best: { label: string; distance: number } | null = null;

  for (const subject of subjects) {
    const tokens = unique([
      ...tokenize(normalizeSearchText(subject.name)),
      ...tokenize(normalizeSearchText(subject.label)),
    ]).filter((token) => token.length >= FUZZY_MIN);

    for (const queryToken of fuzzyTokens) {
      for (const token of tokens) {
        const distance = levenshtein(queryToken, token);

        if (distance === 1 && (!best || distance < best.distance)) {
          best = { label: subject.label, distance };
        }
      }
    }
  }

  return best?.label ?? null;
}

function meaningfulTokens(value: string) {
  const tokens = tokenize(value);
  const kept = tokens.filter((token) => !STOPWORDS.has(token));
  return kept.length > 0 ? kept : tokens;
}

function tokenize(value: string) {
  return value.split(" ").filter(Boolean);
}

function unique(values: string[]) {
  return [...new Set(values)];
}

function levenshtein(left: string, right: string) {
  if (left === right) {
    return 0;
  }

  if (Math.abs(left.length - right.length) > 1) {
    return 2;
  }

  const rows = left.length + 1;
  const cols = right.length + 1;
  const matrix = Array.from({ length: rows }, () => Array<number>(cols).fill(0));

  for (let i = 0; i < rows; i += 1) {
    matrix[i][0] = i;
  }

  for (let j = 0; j < cols; j += 1) {
    matrix[0][j] = j;
  }

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );
    }
  }

  return matrix[left.length][right.length];
}
