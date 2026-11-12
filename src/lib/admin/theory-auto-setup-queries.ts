import "server-only";

import { loadTheoryAutoGuideAction } from "@/lib/admin/theory-auto-guide-actions";
import { canEnableFromBank, type TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import { THEORY_AUTO_SETUP_PAGE_SIZE, type TheoryAutoSetupFilters, type TheoryAutoSetupListItem } from "@/lib/admin/theory-auto-setup";
import { theoryQuestionListPreview } from "@/lib/admin/theory-auto-preview";
import { listQuestionBank, listQuestionBankPaperTabs, listQuestionChoices } from "@/lib/content/question-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TheoryAutoSetupPage = {
  total: number;
  page: number;
  pageCount: number;
  items: TheoryAutoSetupListItem[];
  subjects: { id: string; name: string }[];
  papers: { id: string; subjectId: string; title: string | null; year: number | null }[];
  openGuide: TheoryAutoGuideView | null;
  openGuideError: boolean;
  missingOrRenewCount: number;
};

async function loadTheoryPapers(subjectId: string) {
  if (subjectId) {
    const papers = await listQuestionBankPaperTabs(subjectId);
    if (!papers.ok) return [] as { id: string; subjectId: string; title: string | null; year: number | null }[];
    return papers.data
      .filter((paper) => paper.paperType === "theory" || paper.paperType == null)
      .map((paper) => ({
        id: paper.id,
        subjectId,
        title: paper.title,
        year: paper.year,
      }));
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("exam_papers")
    .select("id, subject_id, title, year, paper_type")
    .or("paper_type.eq.theory,paper_type.is.null")
    .order("year", { ascending: false, nullsFirst: false })
    .order("title")
    .limit(200);
  if (error || !data) return [];
  return data.map((row) => {
    const title = typeof row.title === "string" ? row.title.trim() : "";
    return {
      id: String(row.id),
      subjectId: String(row.subject_id),
      title: title || null,
      year: row.year == null ? null : Number(row.year),
    };
  });
}

export async function loadTheoryAutoSetupPage(filters: TheoryAutoSetupFilters): Promise<TheoryAutoSetupPage | null> {
  try {
    const [bank, choices, papers] = await Promise.all([
      listQuestionBank({
        q: "",
        subjectId: filters.subject,
        topicId: "",
        examPaperId: filters.paper,
        year: "",
        type: "theory",
        status: "",
        page: filters.page,
      }),
      listQuestionChoices(),
      loadTheoryPapers(filters.subject),
    ]);
    if (!bank.ok || !choices.ok) return null;

    const paperById = new Map(papers.map((paper) => [paper.id, paper] as const));
    const selectedPaper = filters.paper ? paperById.get(filters.paper) ?? null : null;
    const questionIds = bank.data.items.map((item) => item.id);

    const supabase = await createSupabaseServerClient();
    const [partsResult, orderResult] = await Promise.all([
      questionIds.length
        ? supabase
            .from("theory_question_parts")
            .select("question_id, source_label, prompt, parent_part_id, display_order")
            .in("question_id", questionIds)
            .order("display_order")
        : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
      filters.paper && questionIds.length
        ? supabase
            .from("exam_paper_questions")
            .select("question_id, display_order")
            .eq("paper_id", filters.paper)
            .in("question_id", questionIds)
        : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    ]);

    const partsByQuestion = new Map<string, Array<{ sourceLabel: string; prompt: string; parentPartId: string | null; displayOrder: number }>>();
    for (const row of partsResult.data ?? []) {
      const questionId = String(row.question_id ?? "").toLowerCase();
      if (!questionId) continue;
      const list = partsByQuestion.get(questionId) ?? [];
      list.push({
        sourceLabel: typeof row.source_label === "string" ? row.source_label : "",
        prompt: typeof row.prompt === "string" ? row.prompt : "",
        parentPartId: row.parent_part_id ? String(row.parent_part_id) : null,
        displayOrder: Number(row.display_order) || 0,
      });
      partsByQuestion.set(questionId, list);
    }

    const orderByQuestion = new Map<string, number>();
    for (const row of orderResult.data ?? []) {
      const questionId = String(row.question_id ?? "").toLowerCase();
      if (!questionId) continue;
      orderByQuestion.set(questionId, Number(row.display_order) || 0);
    }

    const guides = await Promise.all(bank.data.items.map(async (item) => {
      const loaded = await loadTheoryAutoGuideAction(item.id);
      return { item, loaded };
    }));

    const items: TheoryAutoSetupListItem[] = guides.map(({ item, loaded }) => {
      const guide = loaded.ok ? loaded.guide : null;
      const preview = theoryQuestionListPreview({
        questionText: guide?.questionText || item.preview,
        parts: partsByQuestion.get(item.id.toLowerCase()) ?? [],
      });
      const setupIssue = guide?.setupPreview?.setupIssues?.[0]
        ?? (guide?.reason ?? null);
      const enableable = loaded.ok && (guide?.status === "missing" || guide?.status === "renew") && canEnableFromBank(guide.setupPreview);
      return {
        questionId: item.id,
        preview,
        subjectName: item.subjectName,
        paperTitle: selectedPaper?.title ?? null,
        paperYear: selectedPaper?.year ?? item.year,
        status: loaded.ok ? loaded.guide.status : "unavailable",
        publicationStatus: item.status,
        setupIssue: enableable ? null : setupIssue,
        enableable,
        paperOrder: orderByQuestion.get(item.id.toLowerCase()) ?? null,
      };
    });

    if (filters.paper) {
      items.sort((a, b) => {
        const ao = a.paperOrder ?? Number.MAX_SAFE_INTEGER;
        const bo = b.paperOrder ?? Number.MAX_SAFE_INTEGER;
        return ao - bo || a.preview.localeCompare(b.preview);
      });
    }

    let openGuide: TheoryAutoGuideView | null = null;
    let openGuideError = false;
    if (filters.question) {
      const loaded = await loadTheoryAutoGuideAction(filters.question);
      if (loaded.ok) openGuide = loaded.guide;
      else openGuideError = true;
    }

    const missingOrRenewCount = items.filter((item) => item.status === "missing" || item.status === "renew").length;

    return {
      total: bank.data.total,
      page: bank.data.page,
      pageCount: Math.max(1, Math.ceil(bank.data.total / THEORY_AUTO_SETUP_PAGE_SIZE)),
      items,
      subjects: choices.data.subjects.map((subject) => ({ id: subject.id, name: subject.name })),
      papers: filters.subject
        ? papers.filter((paper) => paper.subjectId === filters.subject)
        : papers,
      openGuide,
      openGuideError,
      missingOrRenewCount,
    };
  } catch {
    return null;
  }
}
