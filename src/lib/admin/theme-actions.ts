"use server";

import { cookies } from "next/headers";

import { ADMIN_THEME_COOKIE } from "@/lib/admin/theme";
import { parseStudentTheme, studentThemeCookieOptions, type StudentTheme } from "@/lib/student/theme";

export async function setAdminThemeAction(theme: string): Promise<{ theme: StudentTheme }> {
  const value = parseStudentTheme(theme);
  const store = await cookies();
  store.set(ADMIN_THEME_COOKIE, value, studentThemeCookieOptions());
  return { theme: value };
}
