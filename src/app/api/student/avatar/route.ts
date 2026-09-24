import { NextResponse } from "next/server";

import { requireStudent } from "@/lib/auth/require-student";
import {
  loadStudentAvatarPath,
  resolveStudentAvatarUrl,
} from "@/lib/student/avatar/storage";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Auth-gated avatar redirect. Keeps signed-URL generation off the layout critical path
 * so student navigations are not blocked waiting for Storage.
 */
export async function GET() {
  const { profile } = await requireStudent();
  const supabase = await createSupabaseServerClient();
  const lookup = await loadStudentAvatarPath(supabase, profile.id);

  if (lookup.status !== "ready" || !lookup.path) {
    return new NextResponse(null, { status: 404 });
  }

  const signed = await resolveStudentAvatarUrl(supabase, profile.id, lookup.path);
  if (!signed) {
    return new NextResponse(null, { status: 404 });
  }

  const response = NextResponse.redirect(signed, 302);
  response.headers.set("Cache-Control", "private, max-age=60");
  return response;
}
