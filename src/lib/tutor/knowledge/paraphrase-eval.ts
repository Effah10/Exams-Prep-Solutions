/**
 * Synthetic comparison of lexical retrieval and the embedding ranker.
 * Supplied vectors test the ranker. They are not a model and they are not answer confidence.
 * With embeddings off, the lexical column is what the admin pilot uses.
 */

import { embeddingHitFromVectors, hashTutorSectionBody } from "./embedding.ts";
import { TUTOR_EMBEDDING_MIN_COSINE } from "./limits.ts";
import { retrieveTutorAnswerEvidence } from "./retrieve.ts";
import type { TutorKnowledgeDocument, TutorRetrievalRequest } from "./types.ts";

const scope = {
  countryCode: "GH",
  curriculumCode: "wassce",
  levelCode: "shs",
  languageCode: "en",
  versionNumber: 1,
  provenanceLabel: "Synthetic retrieval fixture",
  status: "approved" as const,
  resourceKind: "teaching_explanation" as const,
  sectionOrder: 0,
  pageStart: 2,
  pageEnd: 3,
};

function axis(index: number) {
  const vector = [0, 0, 0, 0, 0, 0, 0, 0];
  vector[index] = 1;
  return vector;
}

function doc(input: {
  sectionId: string;
  subjectId: string;
  bodyText: string;
  sectionLabel?: string;
  pageStart?: number;
  pageEnd?: number;
  countryCode?: string;
  status?: TutorKnowledgeDocument["status"];
  resourceKind?: TutorKnowledgeDocument["resourceKind"];
  documentTitle?: string;
}): TutorKnowledgeDocument {
  return {
    ...scope,
    versionId: `${input.sectionId}-version`,
    sourceId: `${input.sectionId}-source`,
    documentTitle: input.documentTitle ?? "Synthetic teaching note",
    sectionLabel: input.sectionLabel ?? "Section",
    ...input,
  };
}

function request(subjectId: string, query: string, countryCode = "GH"): TutorRetrievalRequest {
  return {
    countryCode,
    curriculumCode: "wassce",
    subjectId,
    levelCode: "shs",
    languageCode: "en",
    versionNumber: null,
    purpose: "teaching",
    query,
  };
}

const SCIENCE = "22222222-2222-4222-8222-222222222221";
const MATHS = "22222222-2222-4222-8222-222222222222";
const WATER = "22222222-2222-4222-8222-222222222223";

const plant = doc({
  sectionId: "plant",
  subjectId: SCIENCE,
  sectionLabel: "Leaves",
  bodyText: "Plants make food using light in their leaves.",
});
const roots = doc({
  sectionId: "roots",
  subjectId: MATHS,
  sectionLabel: "Formula",
  pageStart: 15,
  pageEnd: 16,
  bodyText: "The value b squared minus four a c decides the number of roots.",
  documentTitle: "Synthetic algebra note",
});
const evaporation = doc({
  sectionId: "evaporation",
  subjectId: WATER,
  sectionLabel: "Change of state",
  pageStart: 8,
  pageEnd: 9,
  bodyText: "Evaporation turns water into gas.",
  documentTitle: "Synthetic water note",
});
const powerPlant = doc({
  sectionId: "power-plant",
  subjectId: SCIENCE,
  sectionLabel: "River",
  pageStart: 40,
  pageEnd: 41,
  bodyText: "A power plant stands beside the river and generates electricity.",
  documentTitle: "Synthetic river note",
});
const photosynthesis = doc({
  sectionId: "photosynthesis",
  subjectId: SCIENCE,
  sectionLabel: "Leaves",
  pageStart: 4,
  pageEnd: 5,
  bodyText: "Leaves use light to make sugars.",
});
const quadratic = doc({
  sectionId: "quadratic",
  subjectId: MATHS,
  sectionLabel: "Identity",
  pageStart: 7,
  pageEnd: 8,
  bodyText: "The identity uses x^2 and pi in this synthetic note.",
});
const nigeria = doc({
  sectionId: "nigeria",
  subjectId: SCIENCE,
  countryCode: "NG",
  bodyText: "Plants make food using light in Nigeria only.",
  documentTitle: "Synthetic Nigeria note",
});
const draft = doc({
  sectionId: "draft",
  subjectId: SCIENCE,
  status: "draft",
  bodyText: "Plants make food using light. DRAFT_ONLY",
});
const withdrawn = doc({
  sectionId: "withdrawn",
  subjectId: SCIENCE,
  status: "withdrawn",
  bodyText: "Plants make food using light. WITHDRAWN_ONLY",
});
const syllabus = doc({
  sectionId: "syllabus",
  subjectId: SCIENCE,
  resourceKind: "syllabus_objective",
  sectionLabel: "Objective 1",
  pageStart: 4,
  pageEnd: 4,
  bodyText: "Learners should describe how plants make food. This objective is not an explanation.",
  documentTitle: "Synthetic syllabus",
});

type BenchCase = {
  id: string;
  documents: TutorKnowledgeDocument[];
  request: TutorRetrievalRequest;
  relevantId: string | null;
  irrelevantIds: string[];
  /** Axis of a supplied vector for the ranker test. Null means no embedding is supplied. */
  vectorAxis: number | null;
};

const cases: BenchCase[] = [
  {
    id: "direct",
    documents: [plant],
    request: request(SCIENCE, "How do plants make food using light?"),
    relevantId: "plant",
    irrelevantIds: [],
    vectorAxis: 0,
  },
  {
    id: "paraphrase-plants",
    documents: [plant],
    request: request(SCIENCE, "How do green organisms generate nutrients from sunshine?"),
    relevantId: "plant",
    irrelevantIds: [],
    vectorAxis: 0,
  },
  {
    id: "paraphrase-roots",
    documents: [roots],
    request: request(MATHS, "How many solutions does a quadratic equation have?"),
    relevantId: "roots",
    irrelevantIds: [],
    vectorAxis: 1,
  },
  {
    id: "paraphrase-evaporation",
    documents: [evaporation],
    request: request(WATER, "How does liquid become vapour when it is heated?"),
    relevantId: "evaporation",
    irrelevantIds: [],
    vectorAxis: 2,
  },
  {
    id: "similar-wording-different-meaning",
    documents: [powerPlant, photosynthesis],
    request: request(SCIENCE, "Where is the power plant beside the river?"),
    relevantId: "photosynthesis",
    irrelevantIds: ["power-plant"],
    vectorAxis: 4,
  },
  {
    id: "unsupported",
    documents: [plant, roots],
    request: request(SCIENCE, "Why do blocked drains flood a street?"),
    relevantId: null,
    irrelevantIds: ["plant", "roots"],
    vectorAxis: null,
  },
  {
    id: "wrong-scope",
    documents: [nigeria],
    request: request(SCIENCE, "How do plants make food using light?", "GH"),
    relevantId: null,
    irrelevantIds: ["nigeria"],
    vectorAxis: 0,
  },
  {
    id: "draft",
    documents: [draft],
    request: request(SCIENCE, "How do plants make food using light?"),
    relevantId: null,
    irrelevantIds: ["draft"],
    vectorAxis: 0,
  },
  {
    id: "withdrawn",
    documents: [withdrawn],
    request: request(SCIENCE, "How do plants make food using light?"),
    relevantId: null,
    irrelevantIds: ["withdrawn"],
    vectorAxis: 0,
  },
  {
    id: "syllabus-only",
    documents: [syllabus],
    request: request(SCIENCE, "How do plants make food?"),
    relevantId: null,
    irrelevantIds: ["syllabus"],
    vectorAxis: 0,
  },
  {
    id: "mathematical-notation",
    documents: [quadratic],
    request: request(MATHS, "x^2"),
    relevantId: "quadratic",
    irrelevantIds: [],
    vectorAxis: null,
  },
];

const AXES: Record<string, number> = {
  plant: 0,
  nigeria: 0,
  draft: 0,
  withdrawn: 0,
  syllabus: 0,
  roots: 1,
  evaporation: 2,
  "power-plant": 3,
  photosynthesis: 4,
  quadratic: 5,
};

export type ParaphraseEvalRow = {
  id: string;
  source: "synthetic_fixture";
  database: false;
  embeddingModelMeasured: false;
  lexicalRelevantRecalled: boolean;
  lexicalIrrelevantMatched: boolean;
  embeddingRelevantRecalled: boolean | null;
  embeddingIrrelevantMatched: boolean | null;
  /** Lexical distractors stay in the combined list. The embedding ranker does not remove them. */
  combinedKeepsLexicalDistractor: boolean;
  keptOriginalText: boolean;
  presentedAsConfidence: false;
};

function score(documents: readonly TutorKnowledgeDocument[], request: TutorRetrievalRequest, hits: ReturnType<typeof embeddingHitFromVectors>[] ) {
  const evidence = retrieveTutorAnswerEvidence(documents, request, hits.filter((hit) => hit != null), hashTutorSectionBody);
  return evidence;
}

export function compareParaphraseRetrieval(): ParaphraseEvalRow[] {
  return cases.map((item) => {
    const lexical = score(item.documents, item.request, []);
    const lexicalIds = lexical.teaching.map((passage) => passage.sectionId);
    const hits = item.vectorAxis == null
      ? []
      : item.documents.map((document) => embeddingHitFromVectors({
          sectionId: document.sectionId,
          versionId: document.versionId,
          body: document.bodyText,
          storedSha256: hashTutorSectionBody(document.bodyText),
          queryVector: axis(item.vectorAxis ?? 0),
          sectionVector: axis(AXES[document.sectionId] ?? 7),
          minCosine: TUTOR_EMBEDDING_MIN_COSINE,
        }));
    const embedded = score(item.documents, item.request, hits);
    const embeddedIds = embedded.teaching.filter((passage) => passage.similarity != null).map((passage) => passage.sectionId);
    const relevant = item.relevantId;
    const original = relevant == null || embedded.teaching.every((passage) => {
      const source = item.documents.find((document) => document.sectionId === passage.sectionId);
      return source != null && (passage.text === source.bodyText || source.bodyText.startsWith(passage.text));
    });
    return {
      id: item.id,
      source: "synthetic_fixture",
      database: false,
      embeddingModelMeasured: false,
      lexicalRelevantRecalled: relevant != null && lexicalIds.includes(relevant),
      lexicalIrrelevantMatched: item.irrelevantIds.some((id) => lexicalIds.includes(id)),
      embeddingRelevantRecalled: item.vectorAxis == null ? null : relevant != null && embeddedIds.includes(relevant),
      embeddingIrrelevantMatched: item.vectorAxis == null ? null : item.irrelevantIds.some((id) => embeddedIds.includes(id)),
      combinedKeepsLexicalDistractor: item.irrelevantIds.some((id) => lexicalIds.includes(id) && embedded.teaching.some((passage) => passage.sectionId === id)),
      keptOriginalText: original && embedded.teaching.every((passage) => passage.pageStart != null),
      presentedAsConfidence: false,
    };
  });
}
