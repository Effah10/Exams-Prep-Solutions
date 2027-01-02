import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { parseTheoryAutoConfig } from "@/lib/ai/theory-assessment/auto-config";
import { runTheoryAutoWorker } from "@/lib/ai/theory-assessment/auto-server";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

function secretMatches(expected: string, provided: string) {
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * One bounded pass for a Hostinger scheduled request. There is no resident worker.
 * The route stays closed until THEORY_AUTO_MARK_SECRET is set, and it does not
 * dispatch unless THEORY_AUTO_MARKING=on as well.
 */
export async function POST(request: Request) {
  const config = parseTheoryAutoConfig(process.env);
  const provided = request.headers.get("x-theory-auto-secret") ?? "";
  if (!config.workerSecret || !secretMatches(config.workerSecret, provided)) {
    return new NextResponse(null, { status: 404 });
  }
  if (!config.rollout) return NextResponse.json({ claimed: 0, enabled: false });
  try {
    const result = await runTheoryAutoWorker("hostinger-cron");
    return NextResponse.json({ claimed: result.claimed, marked: result.marked, enabled: result.enabled });
  } catch {
    console.error("Theory marking worker could not complete a pass");
    return NextResponse.json({ error: "worker_unavailable" }, { status: 503 });
  }
}
