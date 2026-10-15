import { NextResponse, type NextRequest } from "next/server";

import { checkObjectiveAnswer, saveObjectiveAnswer } from "@/lib/student/objective-answer";
import { isSameOriginRequest, parseObjectiveAnswerRequest } from "@/lib/student/practice/objective-answer-request";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * Saves or checks one objective answer for Learn, Mock and Past Paper sessions.
 * A route handler rather than a Server Action so answers on different questions are not queued behind each other.
 * The session is verified with Supabase Auth here; role, entitlement, ownership, deadline and revision ordering are
 * enforced inside the RPCs.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request.headers)) return respond({ status: "error", code: "forbidden" }, 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return respond({ status: "error", code: "bad_request" }, 415);
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return respond({ status: "error", code: "bad_request" }, 400);
  }
  const input = parseObjectiveAnswerRequest(raw);
  if (!input) return respond({ status: "error", code: "bad_request" }, 400);

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return respond({ status: "error", code: "unauthenticated" }, 401);

  const result = input.operation === "check" ? await checkObjectiveAnswer(supabase, input) : await saveObjectiveAnswer(supabase, input);
  return respond(result);
}
