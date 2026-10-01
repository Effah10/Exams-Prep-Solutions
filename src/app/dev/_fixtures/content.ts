import type { MemoryContent, MemoryQuestion, MemoryQuestionDetail, MemoryTopic } from "@/lib/content/manage-memory-store";

/**
 * In-memory subjects, topics and sample questions for the development fixture. Lives only in the
 * dev server process and is never written to a database. The questions are generic demonstrations,
 * not client content.
 */
const KEY = "__epsContentFixture";

const AT = "2026-09-20T10:00:00.000Z";

const SUBJECTS = {
  english: "11111111-1111-4111-8111-111111111111",
  maths: "22222222-2222-4222-8222-222222222222",
  science: "33333333-3333-4333-8333-333333333333",
  social: "44444444-4444-4444-8444-444444444444",
  biology: "f1000000-0000-4000-8000-0000000000b1",
};

function topic(n: number, subjectId: string, name: string, ref: string | null, order: number, active = true): MemoryTopic {
  return {
    id: `f2000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    subject_id: subjectId,
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    description: null,
    syllabus_reference: ref,
    is_active: active,
    display_order: order,
    updated_at: AT,
  };
}

type Sample = Pick<MemoryQuestionDetail, "question_type" | "question_text"> & Partial<MemoryQuestionDetail>;

const objective = (text: string, options: string[], correct: number, explanation: string, extra: Partial<MemoryQuestionDetail> = {}): Sample => ({
  question_type: "objective",
  question_text: text,
  options: options.map((option, index) => ({ label: String.fromCharCode(65 + index), text: option, isCorrect: index === correct })),
  explanation,
  ...extra,
});

const theory = (text: string, modelAnswer: string, points: [string, number][], extra: Partial<MemoryQuestionDetail> = {}): Sample => ({
  question_type: "theory",
  question_text: text,
  model_answer: modelAnswer,
  points: points.map(([pointText, marks]) => ({ text: pointText, marks })),
  ...extra,
});

const SAMPLES: Record<string, Sample[]> = {
  "Number and numeration": [
    objective("Simplify \\(\\frac{3}{4} + \\frac{1}{6}\\).", ["\\(\\frac{11}{12}\\)", "\\(\\frac{4}{10}\\)", "\\(\\frac{2}{5}\\)", "\\(\\frac{5}{12}\\)"], 0, "Use a common denominator of 12: \\(\\frac{9}{12} + \\frac{2}{12} = \\frac{11}{12}\\).", { difficulty: "easy", year: 2022 }),
    objective("Express 0.000345 in standard form.", ["\\(3.45 \\times 10^{-4}\\)", "\\(3.45 \\times 10^{4}\\)", "\\(34.5 \\times 10^{-5}\\)", "\\(0.345 \\times 10^{-3}\\)"], 0, "Move the decimal point four places to the right: \\(3.45 \\times 10^{-4}\\).", { year: 2021 }),
  ],
  "Algebraic processes": [
    objective("Solve for \\(x\\): \\(2x + 5 = 17\\).", ["6", "11", "7", "12"], 0, "Subtract 5 from both sides, then divide by 2: \\(x = \\frac{12}{2} = 6\\).", { difficulty: "easy" }),
    theory(
      "Factorise completely \\(x^2 - 5x + 6\\) and hence solve \\(x^2 - 5x + 6 = 0\\).",
      "\\(x^2 - 5x + 6 = (x - 2)(x - 3)\\)\n\nSo \\(x - 2 = 0\\) or \\(x - 3 = 0\\), giving \\(x = 2\\) or \\(x = 3\\).",
      [
        ["Correct factors \\((x - 2)(x - 3)\\)", 2],
        ["Sets each factor equal to zero", 1],
        ["States both roots", 1],
      ],
      { difficulty: "medium", year: 2023, source: "Sample paper" },
    ),
  ],
  Mensuration: [
    objective("A circle has radius 7 cm. Find its area. \\((\\pi = \\frac{22}{7})\\)", ["154 cm²", "44 cm²", "22 cm²", "308 cm²"], 0, "Area \\(= \\pi r^2 = \\frac{22}{7} \\times 7^2 = 154\\) cm²."),
  ],
  "Statistics and probability": [objective("Find the mean of 2, 4, 6 and 8.", ["5", "4", "6", "20"], 0, "\\(\\frac{2 + 4 + 6 + 8}{4} = 5\\).")],
  Comprehension: [
    objective("Choose the word nearest in meaning to the word in bold: The results were **astonishing**.", ["surprising", "ordinary", "expected", "boring"], 0, "*Astonishing* means very surprising."),
    theory(
      "Read the passage carefully and answer the questions.\n\n1. State the writer's main argument.\n2. Give **two** reasons the writer offers.",
      "The writer argues that regular reading improves examination results.\n\n- Reading widens vocabulary.\n- Reading builds concentration.",
      [
        ["Main argument stated clearly", 2],
        ["First reason", 1],
        ["Second reason", 1],
      ],
    ),
  ],
  "Summary writing": [theory("In not more than three sentences, summarise the advantages of the new library described in the passage.", "The library offers longer opening hours, a quiet study area and free internet access.", [["Three advantages identified", 3], ["Written in complete sentences", 1]])],
  "Lexis and structure": [objective("Choose the option that best completes the sentence: She has been living here ___ 2019.", ["since", "for", "from", "at"], 0, "Use *since* with a point in time.")],
  "Diversity of matter": [objective("Which of the following is a compound?", ["\\(H_2O\\)", "\\(O_2\\)", "\\(N_2\\)", "Fe"], 0, "Water contains two different elements chemically combined.", { difficulty: "easy" })],
};

function seed(): MemoryContent {
  let serial = 0;
  const topics = [
    topic(1, SUBJECTS.english, "Comprehension", "EL 1.1", 1),
    topic(2, SUBJECTS.english, "Summary writing", "EL 1.2", 2),
    topic(3, SUBJECTS.english, "Lexis and structure", "EL 2.1", 3),
    topic(4, SUBJECTS.maths, "Number and numeration", "CM 1", 1),
    topic(5, SUBJECTS.maths, "Algebraic processes", "CM 2", 2),
    topic(6, SUBJECTS.maths, "Mensuration", "CM 3", 3),
    topic(7, SUBJECTS.maths, "Statistics and probability", "CM 5", 4, false),
    topic(8, SUBJECTS.science, "Diversity of matter", "IS 1", 1),
    topic(9, SUBJECTS.science, "Cycles", "IS 2", 2),
  ];
  const [comp, summary, lexis, number, algebra, mensuration, stats, matter] = topics;

  const questions = (t: MemoryTopic, published: number, drafts: number, archived = 0): MemoryQuestion[] => {
    const statuses: MemoryQuestion["status"][] = [
      ...Array<MemoryQuestion["status"]>(published).fill("published"),
      ...Array<MemoryQuestion["status"]>(drafts).fill("draft"),
      ...Array<MemoryQuestion["status"]>(archived).fill("archived"),
    ];
    const samples = SAMPLES[t.name] ?? [];
    return statuses.map((status, index) => {
      serial += 1;
      const sample =
        samples[index] ??
        objective(`Demonstration question ${index + 1} for ${t.name}: choose the correct option.`, ["First option", "Second option", "Third option", "Fourth option"], index % 4, "Demonstration explanation.");
      return {
        id: `f3000000-0000-4000-8000-${String(serial).padStart(12, "0")}`,
        subject_id: t.subject_id,
        topic_id: t.id,
        status,
        difficulty: "medium",
        year: null,
        source: null,
        explanation: null,
        model_answer: null,
        options: [],
        points: [],
        version: status === "published" ? 2 : 1,
        updated_at: new Date(Date.parse(AT) - serial * 3_600_000).toISOString(),
        ...sample,
      };
    });
  };

  // Created after publication dates were recorded, filed under a subject only.
  const topicless: MemoryQuestion[] = [
    {
      id: "f3000000-0000-4000-8000-000000000901",
      subject_id: SUBJECTS.social,
      topic_id: null,
      status: "published",
      version: 3,
      updated_at: "2026-09-28T09:00:00.000Z",
      created_at: "2026-09-26T08:00:00.000Z",
      publication_history_known: true,
      first_published_at: "2026-09-26T08:30:00.000Z",
      last_published_at: "2026-09-28T09:00:00.000Z",
      difficulty: "hard",
      difficulty_reviewed_at: "2026-09-26T08:00:00.000Z",
      ...objective("Demonstration published question without a topic: choose the first option.", ["First option", "Second option", "Third option", "Fourth option"], 0, "Demonstration explanation."),
    },
    {
      id: "f3000000-0000-4000-8000-000000000902",
      subject_id: SUBJECTS.social,
      topic_id: null,
      status: "draft",
      version: 1,
      updated_at: "2026-09-27T09:00:00.000Z",
      created_at: "2026-09-27T09:00:00.000Z",
      publication_history_known: true,
      difficulty: null,
      ...objective("Demonstration question without a topic: choose the correct option.", ["First option", "Second option", "Third option", "Fourth option"], 1, ""),
    },
  ];

  return {
    subjects: [
      { id: SUBJECTS.english, name: "English Language", slug: "english-language", description: "Core WASSCE English Language.", is_core: true, is_active: true, display_order: 1, updated_at: AT },
      { id: SUBJECTS.maths, name: "Mathematics", slug: "mathematics", description: "Core WASSCE Mathematics.", is_core: true, is_active: true, display_order: 2, updated_at: AT },
      { id: SUBJECTS.science, name: "Integrated Science", slug: "integrated-science", description: "Core WASSCE Integrated Science.", is_core: true, is_active: true, display_order: 3, updated_at: AT },
      { id: SUBJECTS.social, name: "Social Studies", slug: "social-studies", description: "Core WASSCE Social Studies.", is_core: true, is_active: true, display_order: 4, updated_at: AT },
      { id: SUBJECTS.biology, name: "Biology", slug: "biology", description: null, is_core: false, is_active: false, display_order: 5, updated_at: AT },
    ],
    topics,
    questions: [
      ...questions(algebra, 5, 3),
      ...questions(number, 8, 2, 1),
      ...questions(comp, 6, 2),
      ...questions(summary, 3, 1),
      ...questions(lexis, 0, 0),
      ...questions(mensuration, 2, 0),
      ...questions(stats, 0, 4),
      ...questions(matter, 4, 2),
      ...topicless,
    ],
    audit: [],
  };
}

export function fixtureContent(reset = false): MemoryContent {
  const store = globalThis as typeof globalThis & { [KEY]?: MemoryContent };
  if (reset || !store[KEY]) store[KEY] = seed();
  return store[KEY];
}

export function emptyFixtureContent(): MemoryContent {
  return { subjects: [], topics: [], questions: [], audit: [] };
}
