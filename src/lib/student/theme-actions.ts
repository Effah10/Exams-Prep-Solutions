"use server";

import { cookies } from "next/headers";

import {
  STUDENT_THEME_COOKIE,
  parseStudentTheme,
  studentThemeCookieOptions,
  type StudentTheme,
} from "@/lib/student/theme";

export async function setStudentThemeAction(theme: string): Promise<{ theme: StudentTheme }> {
  const value = parseStudentTheme(theme);
  const store = await cookies();
  store.set(STUDENT_THEME_COOKIE, value, studentThemeCookieOptions());
  return { theme: value };
}
