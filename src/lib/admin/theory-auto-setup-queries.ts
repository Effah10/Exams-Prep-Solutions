import "server-only";

import { loadTheoryAutoGuideAction } from "@/lib/admin/theory-auto-guide-actions";
import type { TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import { THEORY_AUTO_SETUP_PAGE_SIZE, type TheoryAutoSetupFilters, type TheoryAutoSetupListItem } from "@/lib/admin/theory-auto-setup";
import { listQuestionBank, listQuestionBankPaperTabs, listQuestionChoices } from "@/lib/content/question-supabase";

export type TheoryAutoSetupPage = {
  total: number;
  page: number;
  pageCount: number;
  items: TheoryAutoSetupListItem[];
  subjects: { id: string; name: string }[];
  papers: { id: string; subjectId: string; title: string | null; year: number | null }[];
  openGuide: TheoryAutoGuideView | null;
  openGuideError: boolean;
};

export async function loadTheoryAutoSetupPage(filters: TheoryAutoSetupFilters): Promise<TheoryAutoSetupPage | null> {
  try {
    const [bank, choices, papers] = await Promise.all([
      listQuestionBank({
        q: "",
        subjectId: filters.subject,
        topicId: "",
        examPaperId: filters.paper,
        type: "theory",
        status: "",
        page: filters.page,
      }),
      listQuestionChoices(),
      filters.subject ? listQuestionBankPaperTabs(filters.subject) : Promise.resolve({ ok: true as const, data: [] }),
    ]);
    if (!bank.ok || !choices.ok) return null;

    const paperById = new Map(
      (papers.ok ? papers.data : []).map((paper) => [paper.id, paper] as const),
    );
    const selectedPaper = filters.paper ? paperById.get(filters.paper) ?? null : null;

    const guides = await Promise.all(bank.data.items.map(async (item) => {
      const loaded = await loadTheoryAutoGuideAction(item.id);
      return { item, loaded };
    }));

    const items: TheoryAutoSetupListItem[] = guides.map(({ item, loaded }) => ({
      questionId: item.id,
      preview: item.preview,
      subjectName: item.subjectName,
      paperTitle: selectedPaper?.title ?? null,
      paperYear: selectedPaper?.year ?? item.year,
      status: loaded.ok ? loaded.guide.status : "unavailable",
      publicationStatus: item.status,
    }));

    let openGuide: TheoryAutoGuideView | null = null;
    let openGuideError = false;
    if (filters.question) {
      const loaded = await loadTheoryAutoGuideAction(filters.question);
      if (loaded.ok) openGuide = loaded.guide;
      else openGuideError = true;
    }

    return {
      total: bank.data.total,
      page: bank.data.page,
      pageCount: Math.max(1, Math.ceil(bank.data.total / THEORY_AUTO_SETUP_PAGE_SIZE)),
      items,
      subjects: choices.data.subjects.map((subject) => ({ id: subject.id, name: subject.name })),
      papers: (papers.ok ? papers.data : [])
        .filter((paper) => paper.paperType === "theory" || paper.paperType == null)
        .map((paper) => ({
          id: paper.id,
          subjectId: filters.subject,
          title: paper.title,
          year: paper.year,
        })),
      openGuide,
      openGuideError,
    };
  } catch {
    return null;
  }
}
