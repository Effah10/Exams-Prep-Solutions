/**
 * Synthetic ranking cases for the local embedding model.
 * These scores are model quality. They are not the synthetic-vector database tests.
 */

import { tutorCosine } from "./embedding.ts";
import { TUTOR_EMBEDDING_MIN_COSINE } from "./limits.ts";

export type LocalBenchmarkPassage = {
  id: string;
  language: "en" | "fr" | "it";
  text: string;
};

export type LocalBenchmarkCase = {
  id: string;
  language: "en" | "fr" | "it";
  kind: "direct" | "paraphrase" | "misleading" | "mathematics" | "unsupported";
  query: string;
  expectedPassageId: string | null;
};

export const LOCAL_BENCHMARK_PASSAGES: readonly LocalBenchmarkPassage[] = [
  {
    id: "en-photosynthesis",
    language: "en",
    text: "Chlorophyll in leaves absorbs sunlight and combines water with carbon dioxide to produce glucose.",
  },
  {
    id: "en-roots",
    language: "en",
    text: "Roots take up water and mineral salts from soil. They do not make sugar.",
  },
  {
    id: "en-rectangle",
    language: "en",
    text: "The area of a rectangle equals length multiplied by width. Length 8 and width 3 give area 24.",
  },
  {
    id: "fr-photosynthesis",
    language: "fr",
    text: "La chlorophylle des feuilles absorbe la lumière du soleil et combine l'eau au dioxyde de carbone pour produire du glucose.",
  },
  {
    id: "fr-roots",
    language: "fr",
    text: "Les racines prélèvent l'eau et les sels minéraux du sol. Elles ne fabriquent pas de sucre.",
  },
  {
    id: "fr-rectangle",
    language: "fr",
    text: "L'aire d'un rectangle est égale à la longueur multipliée par la largeur. Une longueur 8 et une largeur 3 donnent une aire 24.",
  },
  {
    id: "it-photosynthesis",
    language: "it",
    text: "La clorofilla delle foglie assorbe la luce del sole e combina l'acqua con il diossido di carbonio per produrre glucosio.",
  },
  {
    id: "it-roots",
    language: "it",
    text: "Le radici prelevano acqua e sali minerali dal suolo. Non fabbricano zucchero.",
  },
  {
    id: "it-rectangle",
    language: "it",
    text: "L'area di un rettangolo è uguale alla lunghezza moltiplicata per la larghezza. Lunghezza 8 e larghezza 3 danno area 24.",
  },
];

export const LOCAL_BENCHMARK_CASES: readonly LocalBenchmarkCase[] = [
  {
    id: "en-direct",
    language: "en",
    kind: "direct",
    query: "How does chlorophyll in leaves absorb sunlight to produce glucose?",
    expectedPassageId: "en-photosynthesis",
  },
  {
    id: "en-paraphrase",
    language: "en",
    kind: "paraphrase",
    query: "In what way do plants make food using light?",
    expectedPassageId: "en-photosynthesis",
  },
  {
    id: "en-misleading",
    language: "en",
    kind: "misleading",
    query: "How do roots take up water and mineral salts from soil?",
    expectedPassageId: "en-roots",
  },
  {
    id: "en-mathematics",
    language: "en",
    kind: "mathematics",
    query: "What is the product of the sides of an 8 by 3 oblong?",
    expectedPassageId: "en-rectangle",
  },
  {
    id: "en-unsupported",
    language: "en",
    kind: "unsupported",
    query: "Which national team won the 1998 football world cup?",
    expectedPassageId: null,
  },
  {
    id: "fr-direct",
    language: "fr",
    kind: "direct",
    query: "Comment la chlorophylle des feuilles absorbe-t-elle la lumière du soleil pour produire du glucose ?",
    expectedPassageId: "fr-photosynthesis",
  },
  {
    id: "fr-paraphrase",
    language: "fr",
    kind: "paraphrase",
    query: "De quelle manière les végétaux fabriquent-ils leur nourriture grâce à l'éclat ?",
    expectedPassageId: "fr-photosynthesis",
  },
  {
    id: "fr-misleading",
    language: "fr",
    kind: "misleading",
    query: "Comment les racines prélèvent-elles l'eau et les sels minéraux du sol ?",
    expectedPassageId: "fr-roots",
  },
  {
    id: "fr-mathematics",
    language: "fr",
    kind: "mathematics",
    query: "Quel est le produit des côtés d'un oblong de 8 sur 3 ?",
    expectedPassageId: "fr-rectangle",
  },
  {
    id: "fr-unsupported",
    language: "fr",
    kind: "unsupported",
    query: "Quelle équipe nationale a remporté la coupe du monde de football en 1998 ?",
    expectedPassageId: null,
  },
  {
    id: "it-direct",
    language: "it",
    kind: "direct",
    query: "Come la clorofilla delle foglie assorbe la luce del sole per produrre glucosio?",
    expectedPassageId: "it-photosynthesis",
  },
  {
    id: "it-paraphrase",
    language: "it",
    kind: "paraphrase",
    query: "In che modo i vegetali fabbricano il nutrimento grazie allo splendore?",
    expectedPassageId: "it-photosynthesis",
  },
  {
    id: "it-misleading",
    language: "it",
    kind: "misleading",
    query: "Come le radici prelevano acqua e sali minerali dal suolo?",
    expectedPassageId: "it-roots",
  },
  {
    id: "it-mathematics",
    language: "it",
    kind: "mathematics",
    query: "Qual è il prodotto dei lati di un oblongo di 8 per 3?",
    expectedPassageId: "it-rectangle",
  },
  {
    id: "it-unsupported",
    language: "it",
    kind: "unsupported",
    query: "Quale nazionale ha vinto il campionato mondiale di calcio nel 1998?",
    expectedPassageId: null,
  },
];

export type LocalBenchmarkRanking = {
  caseId: string;
  language: "en" | "fr" | "it";
  kind: LocalBenchmarkCase["kind"];
  expectedPassageId: string | null;
  topPassageId: string | null;
  topCosine: number | null;
  expectedCosine: number | null;
  pass: boolean;
};

function roundCosine(value: number) {
  return Math.round(value * 1000) / 1000;
}

export function rankLocalBenchmarkCase(input: {
  item: LocalBenchmarkCase;
  passages: readonly { id: string; vector: readonly number[] }[];
  queryVector: readonly number[];
  minCosine?: number;
}): LocalBenchmarkRanking {
  const minCosine = input.minCosine ?? TUTOR_EMBEDDING_MIN_COSINE;
  const scored = input.passages.map((passage) => ({
    id: passage.id,
    cosine: tutorCosine(input.queryVector, passage.vector),
  })).filter((row): row is { id: string; cosine: number } => row.cosine != null);
  scored.sort((left, right) => right.cosine - left.cosine);
  const top = scored[0] ?? null;
  const expected = input.item.expectedPassageId
    ? scored.find((row) => row.id === input.item.expectedPassageId) ?? null
    : null;
  const topCosine = top ? roundCosine(top.cosine) : null;
  const expectedCosine = expected ? roundCosine(expected.cosine) : null;
  const pass = input.item.expectedPassageId == null
    ? topCosine == null || topCosine < minCosine
    : top?.id === input.item.expectedPassageId && topCosine != null && topCosine >= minCosine;
  return {
    caseId: input.item.id,
    language: input.item.language,
    kind: input.item.kind,
    expectedPassageId: input.item.expectedPassageId,
    topPassageId: top?.id ?? null,
    topCosine,
    expectedCosine,
    pass,
  };
}

export function assessLocalBenchmarkLanguages(rankings: readonly LocalBenchmarkRanking[]) {
  const languages = ["en", "fr", "it"] as const;
  return languages.map((language) => {
    const rows = rankings.filter((row) => row.language === language);
    return {
      language,
      adequate: rows.length > 0 && rows.every((row) => row.pass),
      cases: rows,
    };
  });
}
