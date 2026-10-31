import { NextResponse } from "next/server";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { getStudentUnreadResultCount } from "@/lib/student/results/unread-queries";

export const dynamic = "force-dynamic";

/**
 * Lightweight unread released-result count for the student Progress badge.
 * Private to the signed-in student; never returns draft marks.
 */
export async function GET() {
  const auth = await getOptionalAuth();
  if (!auth || auth.profile.role !== "student" || !auth.profile.isActive) {
    return NextResponse.json({ count: 0 }, { status: 401 });
  }

  const count = await getStudentUnreadResultCount();
  return NextResponse.json(
    { count },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    },
  );
}
