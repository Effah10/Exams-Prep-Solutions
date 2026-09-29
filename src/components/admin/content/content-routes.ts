import { adminRoutes } from "@/lib/constants/routes";

/** Where the subject and topic views link to; the development fixture swaps in its own paths. */
export type ContentRoutes = {
  subjects: string;
  subjectNew: string;
  subject: (id: string) => string;
  topics: (subjectId?: string) => string;
  topicNew: (subjectId?: string) => string;
  topic: (id: string) => string;
  /** GET forms submit here, carrying `persist` as hidden fields. */
  subjectsForm: string;
  topicsForm: string;
  persist: Record<string, string>;
};

/** Question bank links. `from` is a sanitised bank query string that the editor returns to. */
export type QuestionRoutes = {
  bank: (from?: string) => string;
  question: (id: string, from?: string) => string;
  questionNew: (params: { type: "objective" | "theory"; subject?: string; topic?: string; from?: string }) => string;
  questionBatch: (params: { subject?: string; topic?: string; from?: string }) => string;
  bankForm: string;
  persist: Record<string, string>;
};

/** Stands in for a question id in links built on the server and completed in the browser. */
export const QUESTION_ID_SLOT = "__question_id__";

function withSearch(path: string, values: Record<string, string | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) search.set(key, value);
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export function questionRoutesFor(base: string, persist: Record<string, string> = {}): QuestionRoutes {
  return {
    bank: (from) => {
      const search = new URLSearchParams(from ?? "");
      for (const [key, value] of Object.entries(persist)) search.set(key, value);
      const query = search.toString();
      return query ? `${base}?${query}` : base;
    },
    question: (id, from) => withSearch(`${base}/${id}`, { from, ...persist }),
    questionNew: ({ type, subject, topic, from }) => withSearch(`${base}/new`, { type, subject, topic, from, ...persist }),
    questionBatch: ({ subject, topic, from }) => withSearch(`${base}/batch`, { subject, topic, from, ...persist }),
    bankForm: base,
    persist,
  };
}

export const adminQuestionRoutes = questionRoutesFor(adminRoutes.questions);

export const adminContentRoutes: ContentRoutes = {
  subjects: adminRoutes.subjects,
  subjectNew: `${adminRoutes.subjects}/new`,
  subject: (id) => `${adminRoutes.subjects}/${id}`,
  topics: (subjectId) => (subjectId ? `${adminRoutes.topics}?subject=${subjectId}` : adminRoutes.topics),
  topicNew: (subjectId) => (subjectId ? `${adminRoutes.topics}/new?subject=${subjectId}` : `${adminRoutes.topics}/new`),
  topic: (id) => `${adminRoutes.topics}/${id}`,
  subjectsForm: adminRoutes.subjects,
  topicsForm: adminRoutes.topics,
  persist: {},
};
