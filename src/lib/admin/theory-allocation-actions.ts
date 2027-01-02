"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireAdminPermission } from "@/lib/admin/access";
import { parseAllocationOverview, parseAllocationPaper, type AllocationPaper, type AllocationPaperSummary } from "@/lib/admin/theory-allocations";
import { ALLOCATION_SYSTEM, buildAllocationPrompt, parseAllocationReply, type AllocationQuestion } from "@/lib/ai/theory-assessment/allocation-suggest";
import { theoryProvider } from "@/lib/ai/theory-assessment/auto-server";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AllocationError = "forbidden" | "invalid" | "stale" | "ai_off" | "ai_failed" | "nothing" | "failed";

function mapError(message: string): AllocationError {
  if (message.includes("FORBIDDEN")) return "forbidden";
  if (message.includes("ALLOCATION_STALE")) return "stale";
  return message.includes("ALLOCATION_INVALID") ? "invalid" : "failed";
}

export async function loadAllocationOverview(): Promise<AllocationPaperSummary[] | null> {
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return null;
  const { data, error } = await (await createSupabaseServerClient()).rpc("admin_theory_allocation_overview");
  return error ? null : parseAllocationOverview(data);
}

export async function loadAllocationPaper(paperId: string): Promise<AllocationPaper | null> {
  if (!z.uuid().safeParse(paperId).success) return null;
  const gate = await requireAdminPermission("content.view");
  if (!gate.ok) return null;
  const { data, error } = await (await createSupabaseServerClient()).rpc("admin_theory_paper_allocations", { p_paper_id: paperId });
  return error ? null : parseAllocationPaper(data);
}

/** Asks the AI for practice marks and stores them for review. Nothing is used for marking until an administrator approves it. */
export async function suggestAllocationsAction(paperId: string): Promise<{ ok: true; suggested: number; rejected: number } | { ok: false; error: AllocationError }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const paper = await loadAllocationPaper(paperId);
  if (!paper) return { ok: false, error: "failed" };
  const open = paper.questions.filter((item) => item.state !== "recorded" && item.state !== "approved" && item.nodes.length > 0);
  if (!open.length) return { ok: false, error: "nothing" };
  const provider = theoryProvider();
  if (!provider) return { ok: false, error: "ai_off" };
  const wanted: AllocationQuestion[] = open.map((item) => ({
    questionId: item.questionId,
    number: item.number,
    text: item.text,
    nodes: item.nodes,
    // A recorded or format-based total stays; only an invented default is left for the AI to choose.
    fixedMaximum: item.recordedMaximum ?? (item.estimate && item.estimate.basis !== "practice_default" ? item.estimate.maximum : null),
  }));
  const batches: AllocationQuestion[][] = [];
  for (let index = 0; index < wanted.length; index += 6) batches.push(wanted.slice(index, index + 6));
  const replies = await Promise.all(batches.slice(0, 5).map(async (batch) => {
    const response = await provider.assess({
      system: ALLOCATION_SYSTEM,
      user: buildAllocationPrompt({ subject: paper.subject, examination: paper.examination, year: paper.year }, batch),
      maxOutputTokens: 4000,
      signal: AbortSignal.timeout(50_000),
    });
    return response.ok ? parseAllocationReply(response.content, batch).suggestions : [];
  }));
  const suggestions = replies.flat();
  if (!suggestions.length) return { ok: false, error: "ai_failed" };
  const revisions = new Map(open.map((item) => [item.questionId, item.revision]));
  const { data, error } = await (await createSupabaseServerClient()).rpc("admin_propose_theory_allocations", {
    p_items: suggestions.map((item) => ({ ...item, revision: revisions.get(item.questionId) })),
  });
  if (error) return { ok: false, error: mapError(error.message) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, suggested: Number(data) || 0, rejected: open.length - suggestions.length };
}

const approveInput = z.object({
  items: z.array(z.object({
    questionId: z.uuid(),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    maximum: z.number().positive().max(500),
    targets: z.array(z.object({ key: z.string().max(80), label: z.string().max(80).nullable(), maximum: z.number().positive().max(500) })).min(1).max(80),
  })).min(1).max(60),
  fromDocument: z.boolean(),
});

export async function approveAllocationsAction(input: z.input<typeof approveInput>): Promise<{ ok: true; approved: number } | { ok: false; error: AllocationError }> {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return { ok: false, error: "forbidden" };
  const parsed = approveInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { data, error } = await (await createSupabaseServerClient()).rpc("admin_approve_theory_allocations", {
    p_items: parsed.data.items,
    p_from_document: parsed.data.fromDocument,
  });
  if (error) return { ok: false, error: mapError(error.message) };
  revalidatePath(adminRoutes.theoryMarking);
  return { ok: true, approved: Number(data) || 0 };
}
