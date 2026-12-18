import { NextResponse } from "next/server";

import { parsePaidPlanSlug } from "@/lib/billing/plans";
import { authRoutes } from "@/lib/constants/routes";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const plan = parsePaidPlanSlug(url.searchParams.get("plan"));
  const destination = url.searchParams.get("to") === "login" ? authRoutes.login : authRoutes.register;
  const redirectTo = new URL(plan ? `${destination}?plan=${plan}` : destination, url.origin);
  const response = NextResponse.redirect(redirectTo);
  if (plan) {
    response.cookies.set("eps_pending_plan", plan, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24,
    });
  }
  return response;
}
