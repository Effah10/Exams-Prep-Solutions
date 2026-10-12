"use server";
import { revalidatePath } from "next/cache";
import { requireStudent } from "@/lib/auth/require-student";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { mapRpcError } from "@/lib/student/practice/rpc-parse";
import { parsePastPaperSession } from "./parse";
import { pastPaperAttemptHref, pastPaperResultsHref } from "./links";

export async function startPastPaperAction(input:{paperId:string;clientRequestId:string}) {
  await requireStudent();
  try { const s=await createSupabaseServerClient(); const {data,error}=await s.rpc("student_start_past_paper",{p_paper_id:input.paperId,p_client_request_id:input.clientRequestId});
    if(error) return {status:"error" as const,code:mapRpcError(error.message)};
    const session=parsePastPaperSession(data); revalidatePath("/student/dashboard");
    return {status:"ok" as const,data:session,href:pastPaperAttemptHref(session.attemptId)};
  } catch { return {status:"error" as const,code:"start_failed"}; }
}

export async function savePastPaperAnswerAction(input:{attemptId:string;attemptQuestionId:string;selectedOptionId:string;selectionRevision:number}) {
  await requireStudent();
  try { const s=await createSupabaseServerClient(); const {data,error}=await s.rpc("student_learning_save_answer",{p_attempt_id:input.attemptId,p_attempt_question_id:input.attemptQuestionId,p_selected_option_id:input.selectedOptionId,p_selection_revision:input.selectionRevision});
    if(error) return {status:"error" as const,code:mapRpcError(error.message)};
    const row=data as Record<string,unknown>;
    if(row.closed===true) {
      const session=parsePastPaperSession(row.session);
      revalidatePath("/student/dashboard"); revalidatePath(pastPaperAttemptHref(input.attemptId));
      return {status:"closed" as const,reason:String(row.reason??"closed"),data:session,href:pastPaperResultsHref(input.attemptId)};
    }
    const raw=row.selection as Record<string,unknown>|null;
    return {status:"ok" as const,selection:raw?{optionId:String(raw.optionId),label:String(raw.label??""),text:String(raw.text??"")}:null,selectionRevision:Number(row.selectionRevision)||input.selectionRevision,ignoredStale:row.ignoredStale===true};
  } catch { return {status:"error" as const,code:"save_failed"}; }
}

export async function flagPastPaperQuestionAction(input:{attemptId:string;attemptQuestionId:string;flagged:boolean}) {
  await requireStudent();
  try { const s=await createSupabaseServerClient(); const {data,error}=await s.rpc("student_learning_flag",{p_attempt_id:input.attemptId,p_attempt_question_id:input.attemptQuestionId,p_flagged:input.flagged});
    if(error) return {status:"error" as const,code:mapRpcError(error.message)};
    const row=data as Record<string,unknown>;
    if(row.closed===true) {
      const session=parsePastPaperSession(row.session);
      revalidatePath("/student/dashboard"); revalidatePath(pastPaperAttemptHref(input.attemptId));
      return {status:"closed" as const,reason:String(row.reason??"closed"),data:session,href:pastPaperResultsHref(input.attemptId)};
    }
    return {status:"ok" as const,flagged:input.flagged};
  } catch { return {status:"error" as const,code:"flag_failed"}; }
}

export async function saveTheoryResponseAction(input:{attemptId:string;attemptQuestionId:string;nodeKey:string;text:string;revision:number}) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_learning_save_theory_response", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_node_key: input.nodeKey,
      p_text: input.text,
      p_revision: input.revision,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const row = data as Record<string, unknown>;
    if (row.closed === true) {
      const session = parsePastPaperSession(row.session);
      revalidatePath("/student/dashboard");
      revalidatePath(pastPaperAttemptHref(input.attemptId));
      return { status: "closed" as const, reason: String(row.reason ?? "closed"), data: session, href: pastPaperResultsHref(input.attemptId) };
    }
    return {
      status: "ok" as const,
      nodeKey: String(row.nodeKey ?? input.nodeKey),
      text: String(row.text ?? ""),
      revision: Number(row.revision) || input.revision,
      ignoredStale: row.ignoredStale === true,
    };
  } catch {
    return { status: "error" as const, code: "save_failed" };
  }
}

export async function setTheorySelectionAction(input: { attemptId: string; attemptQuestionId: string; selected: boolean }) {
  await requireStudent();
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("student_learning_set_theory_selection", {
      p_attempt_id: input.attemptId,
      p_attempt_question_id: input.attemptQuestionId,
      p_selected: input.selected,
    });
    if (error) return { status: "error" as const, code: mapRpcError(error.message) };
    const row = data as Record<string, unknown>;
    if (row.closed === true) {
      const session = parsePastPaperSession(row.session);
      revalidatePath("/student/dashboard");
      revalidatePath(pastPaperAttemptHref(input.attemptId));
      return { status: "closed" as const, reason: String(row.reason ?? "closed"), data: session, href: pastPaperResultsHref(input.attemptId) };
    }
    return { status: "ok" as const, selected: row.selected === true };
  } catch {
    return { status: "error" as const, code: "save_failed" };
  }
}

export async function submitPastPaperAction(attemptId:string) {
  await requireStudent();
  try { const s=await createSupabaseServerClient(); const {data,error}=await s.rpc("student_learning_submit",{p_attempt_id:attemptId});
    if(error) return {status:"error" as const,code:mapRpcError(error.message)};
    const session=parsePastPaperSession(data); revalidatePath("/student/dashboard"); revalidatePath(pastPaperAttemptHref(attemptId));
    return {status:"ok" as const,data:session,href:pastPaperResultsHref(attemptId)};
  } catch { return {status:"error" as const,code:"submit_failed"}; }
}
