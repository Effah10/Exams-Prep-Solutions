import "server-only";

import { cookies } from "next/headers";

import { parseStudentTheme, type StudentTheme } from "@/lib/student/theme";

export const ADMIN_THEME_COOKIE = "EPS_ADMIN_THEME";

export async function readAdminTheme(): Promise<StudentTheme> {
  const store = await cookies();
  return parseStudentTheme(store.get(ADMIN_THEME_COOKIE)?.value);
}
