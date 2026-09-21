export const STUDENT_THEME_COOKIE = "EPS_STUDENT_THEME";
export const STUDENT_THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export const STUDENT_THEMES = ["light", "dark"] as const;

export type StudentTheme = (typeof STUDENT_THEMES)[number];

export function isStudentTheme(value: string | null | undefined): value is StudentTheme {
  return value === "light" || value === "dark";
}

/**
 * Resolved portal theme. Missing cookies and legacy "system" values become light
 * so the first visit is never driven by the operating-system preference.
 */
export function parseStudentTheme(value: string | null | undefined): StudentTheme {
  return value === "dark" ? "dark" : "light";
}

export function studentThemeCookieOptions() {
  return {
    path: "/",
    maxAge: STUDENT_THEME_COOKIE_MAX_AGE,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
  };
}

/** Cycles light ↔ dark for the theme control. */
export function nextStudentTheme(current: StudentTheme): StudentTheme {
  return current === "light" ? "dark" : "light";
}
