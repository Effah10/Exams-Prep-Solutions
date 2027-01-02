import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { parseAttemptLayout } from "@/lib/student/attempt-layout";
import { applyScoreBreakdown, parsePastPaperSession, parseTheoryAssessmentResult } from "./parse";
import { parseTheoryFeedback } from "./theory-feedback";
import { isMixedPastPaperSession, isTheoryPastPaper, parsePaperSourceClassification, skippedSectionB, type AnyPastPaperSession, type StudentExamPaper, type StudentPaper } from "./types";
export type SubjectPapersResult = {status:"ok"; entitled:boolean; papers:StudentPaper[]}|{status:"unavailable"|"error"};

function selectionSections(structure: unknown): StudentExamPaper["selectionSections"] {
  if (!structure || typeof structure !== "object") return [];
  const parts = (structure as { parts?: unknown }).parts;
  if (!Array.isArray(parts)) return [];
  return parts.flatMap((part) => {
    const sections = part && typeof part === "object" ? (part as { sections?: unknown }).sections : null;
    if (!Array.isArray(sections)) return [];
    return sections.flatMap((section) => {
      if (!section || typeof section !== "object") return [];
      const row = section as Record<string, unknown>;
      const rule = row.rule && typeof row.rule === "object" ? row.rule as Record<string, unknown> : {};
      const from = Number(row.from);
      const to = Number(row.to);
      if (!Number.isInteger(from) || !Number.isInteger(to)) return [];
      return [{
        label: String(row.label ?? row.key ?? ""),
        title: row.title ? String(row.title) : null,
        mode: rule.mode === "choose" ? "choose" as const : "all" as const,
        pick: rule.mode === "choose" ? Number(rule.pick) || null : null,
        from,
        to,
      }];
    });
  });
}

export async function loadSubjectPapers(subjectId: string): Promise<SubjectPapersResult> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_subject_papers", { p_subject_id: subjectId });
    if (error) return { status: error.code === "PGRST202" ? "unavailable" : "error" };
    const row = (data ?? {}) as Record<string, unknown>;
    return { status:"ok", entitled: row.entitled === true, papers: (Array.isArray(row.papers) ? row.papers : []).map((value) => {
      const p=value as Record<string,unknown>;
      const answerCount = p.answerCount == null ? null : Number(p.answerCount);
      const totalMarks = p.totalMarks == null ? null : Number(p.totalMarks);
      return {
        id: String(p.id),
        title: p.title ? String(p.title) : null,
        year: p.year == null ? null : Number(p.year),
        paperType: String(p.paperType),
        paperNumber: p.paperNumber ? String(p.paperNumber) : null,
        durationMinutes: p.durationMinutes == null ? null : Number(p.durationMinutes),
        instructions: p.instructions ? String(p.instructions) : null,
        questionCount: Number(p.questionCount) || 0,
        answerCount: Number.isFinite(answerCount) ? answerCount : null,
        totalMarks: Number.isFinite(totalMarks) ? totalMarks : null,
        startable: p.startable === true,
        reason: p.reason ? String(p.reason) : null,
      };
    }) };
  } catch { return { status:"error" }; }
}

export async function loadPastPaperSession(attemptId:string): Promise<{status:"ok";data:AnyPastPaperSession}|{status:"not_found"|"error"}> {
  try {
    const supabase=await createSupabaseServerClient();
    const {data,error}=await supabase.rpc("student_open_learning_attempt",{p_attempt_id:attemptId});
    if(error) {
      if (error.message.includes("NOT_FOUND")) return { status: "not_found" };
      console.error("student_open_learning_attempt failed", { code: error.code });
      return { status: "error" };
    }
    let parsed = parsePastPaperSession(data);
    if (!isTheoryPastPaper(parsed) && parsed.status !== "in_progress" &&
        isMixedPastPaperSession(parsed) && !skippedSectionB(parsed)) {
      const { data: assessment, error: assessmentError } = await supabase.rpc(
        "student_mixed_theory_result", { p_attempt_id: attemptId },
      );
      if (assessmentError) {
        console.error("student_mixed_theory_result failed", { code: assessmentError.code });
      } else {
        parsed = { ...parsed, theoryAssessment: parseTheoryAssessmentResult(assessment) };
      }
    }
    if (isTheoryPastPaper(parsed) && parsed.assessment?.status === "marked") {
      const { data: breakdown } = await supabase.rpc("student_attempt_score_breakdown", {
        p_attempt_id: attemptId,
      });
      if (breakdown) {
        parsed = {
          ...parsed,
          assessment: applyScoreBreakdown(parsed.assessment, breakdown),
        };
      }
    }
    const { data: layout, error: layoutError } = await supabase.rpc("student_attempt_layout", { p_attempt_id: attemptId });
    if (layoutError) {
      if (layoutError.code !== "PGRST202") console.error("student_attempt_layout failed", { code: layoutError.code });
    } else {
      parsed = { ...parsed, layout: parseAttemptLayout(layout) };
    }
    try {
      if (isTheoryPastPaper(parsed)) {
        const { signTheorySessionAssets } = await import("@/lib/content/sign-eps-assets");
        parsed = await signTheorySessionAssets(parsed);
      } else {
        const { signObjectiveSessionAssets } = await import("@/lib/content/sign-eps-assets");
        parsed = await signObjectiveSessionAssets(parsed);
      }
    } catch {
      /* keep session usable even if figure signing fails */
    }
    return {status:"ok",data:parsed};
  } catch { return {status:"error"}; }
}

export async function loadLatestPastPaper(subjectId:string): Promise<{status:"ok";attemptId:string;state:"in_progress";title:string|null;year:number|null}|{status:"empty"|"error"}> {
  try {
    const supabase=await createSupabaseServerClient();
    const {data,error}=await supabase.rpc("student_latest_past_paper",{p_subject_id:subjectId});
    if(error) return {status:"error"};
    if(!data) return {status:"empty"};
    const row=data as Record<string,unknown>;
    return {status:"ok",attemptId:String(row.attemptId),state:"in_progress",title:row.title?String(row.title):null,year:row.year==null?null:Number(row.year)};
  } catch { return {status:"error"}; }
}

export async function loadExamsCatalogue(): Promise<
  | {
      status: "ok";
      entitled: boolean;
      papers: StudentExamPaper[];
      fullExamPairs: Array<{ id: string; objectivePaperId: string; theoryPaperId: string }>;
      examGroups: Array<{
        id: string;
        profileKey: string;
        expectedComponents: string[];
        structureConfirmed: boolean;
        members: Array<{ paperId: string; componentKey: string; componentLabel: string; componentOrder: number }>;
      }>;
    }
  | { status: "unavailable" | "error" }
> {
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_exams_catalogue");
    if (error) {
      // Keep the student-facing error generic and avoid logging database detail.
      console.error("student_exams_catalogue failed", { code: error.code });
      return { status: error.code === "PGRST202" ? "unavailable" : "error" };
    }
    const row = (data ?? {}) as Record<string, unknown>;
    const { isSubjectLaunched } = await import("@/lib/student/subject-launch");
    const papers = (Array.isArray(row.papers) ? row.papers : [])
      .map((value) => {
        const p = value as Record<string, unknown>;
        return {
          id: String(p.id),
          title: p.title ? String(p.title) : null,
          year: p.year == null ? null : Number(p.year),
          paperType: String(p.paperType),
          paperNumber: p.paperNumber ? String(p.paperNumber) : null,
          examBody: p.examBody ? String(p.examBody) : null,
          examination: p.examination ? String(p.examination) : null,
          session: p.session ? String(p.session) : null,
          countryCode: p.countryCode ? String(p.countryCode) : null,
          sourceClassification: parsePaperSourceClassification(p.sourceClassification),
          candidateCategory: p.candidateCategory === "school" || p.candidateCategory === "private" ? p.candidateCategory : null,
          examVersion: p.examVersion ? String(p.examVersion) : null,
          componentOnly: p.componentOnly === true,
          staffPaired: p.staffPaired === true,
          durationMinutes: p.durationMinutes == null ? null : Number(p.durationMinutes),
          instructions: p.instructions ? String(p.instructions) : null,
          questionCount: Number(p.questionCount) || 0,
          answerCount: p.answerCount == null ? null : Number(p.answerCount),
          totalMarks: p.totalMarks == null ? null : Number(p.totalMarks),
          startable: p.startable === true,
          reason: p.reason ? String(p.reason) : null,
          subjectId: String(p.subjectId),
          subjectName: String(p.subjectName),
          subjectSlug: String(p.subjectSlug),
          resumeAttemptId: p.resumeAttemptId ? String(p.resumeAttemptId) : null,
          objectiveCount: p.objectiveCount == null ? null : Number(p.objectiveCount),
          theoryCount: p.theoryCount == null ? null : Number(p.theoryCount),
          sectionADurationMinutes: p.sectionADurationMinutes == null ? null : Number(p.sectionADurationMinutes),
          sectionBDurationMinutes: p.sectionBDurationMinutes == null ? null : Number(p.sectionBDurationMinutes),
          selectionSections: selectionSections(p.structure),
          // Recently published uses first_published_at. Legacy rows without that stamp fall back to created_at, never updated_at.
          publishedAt: p.publishedAt ? String(p.publishedAt) : null,
        } satisfies StudentExamPaper;
      })
      .filter((paper) => isSubjectLaunched(paper.subjectSlug));
    const fullExamPairs = (Array.isArray(row.fullExamPairs) ? row.fullExamPairs : [])
      .map((value) => {
        const pair = value as Record<string, unknown>;
        return {
          id: String(pair.id),
          objectivePaperId: String(pair.objectivePaperId),
          theoryPaperId: String(pair.theoryPaperId),
        };
      })
      .filter((pair) => pair.id && pair.objectivePaperId && pair.theoryPaperId);
    const examGroups = (Array.isArray(row.examGroups) ? row.examGroups : []).flatMap((value) => {
      const group = value as Record<string, unknown>;
      const members = Array.isArray(group.members) ? group.members.flatMap((memberValue) => {
        const member = memberValue as Record<string, unknown>;
        if (!member.paperId || !member.componentKey) return [];
        return [{
          paperId: String(member.paperId),
          componentKey: String(member.componentKey),
          componentLabel: String(member.componentLabel ?? member.componentKey),
          componentOrder: Number(member.componentOrder) || 0,
        }];
      }) : [];
      if (!group.id) return [];
      return [{
        id: String(group.id),
        profileKey: String(group.profileKey ?? "custom"),
        expectedComponents: Array.isArray(group.expectedComponents) ? group.expectedComponents.map(String) : [],
        structureConfirmed: group.structureConfirmed === true,
        members,
      }];
    });
    return { status: "ok", entitled: row.entitled === true, papers, fullExamPairs, examGroups };
  } catch {
    console.error("student_exams_catalogue unexpected failure");
    return { status: "error" };
  }
}

/** Released marks, explanations and model answers for the signed-in owner; null until the result is released. */
export async function loadTheoryFeedback(attemptId: string) {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_theory_feedback", { p_attempt_id: attemptId });
    if (error) {
      console.error("student_theory_feedback failed", { code: error.code });
      return null;
    }
    return parseTheoryFeedback(data);
  } catch {
    return null;
  }
}
