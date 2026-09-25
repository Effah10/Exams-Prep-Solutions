import { NextResponse } from "next/server";

import { getOptionalAuth } from "@/lib/auth/require-user";
import { getStudentUnreadTicketCount } from "@/lib/support/ticket-queries";

export const dynamic = "force-dynamic";

/**
 * Lightweight unread ticket count for the student portal.
 * Does not return message bodies or internal notes.
 */
export async function GET() {
  const auth = await getOptionalAuth();
  if (!auth || auth.profile.role !== "student" || !auth.profile.isActive) {
    return NextResponse.json({ count: 0 }, { status: 401 });
  }

  const count = await getStudentUnreadTicketCount();
  return NextResponse.json(
    { count },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    },
  );
}
