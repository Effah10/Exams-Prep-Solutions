import { notFound } from "next/navigation";

import { StudentTutorScreen, type StudentTutorPreview } from "@/components/student/tutor/student-tutor";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

const STUDENT = "00000000-0000-4000-8000-000000000067";
const SUBJECTS = [
  { id: "11111111-1111-4111-8111-111111111111", name: "English Language", slug: "english-language" },
  { id: "22222222-2222-4222-8222-222222222222", name: "Mathematics", slug: "mathematics" },
  { id: "33333333-3333-4333-8333-333333333333", name: "Integrated Science", slug: "integrated-science" },
  { id: "44444444-4444-4444-8444-444444444444", name: "Social Studies", slug: "social-studies" },
] as const;

/**
 * Development-only layout fixture. It renders the real tutor screen and does not call a provider.
 * Production returns not found.
 */
export default async function StudentAiTutorDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string; state?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";
  const state = params.state ?? "answer";
  const blocked =
    state === "disabled" ||
    state === "pilot" ||
    state === "excluded" ||
    state === "inactive" ||
    state === "not_entitled" ||
    state === "expired" ||
    state === "scope" ||
    state === "country"
      ? state
      : null;
  const preview: StudentTutorPreview | undefined =
    state === "missing" || state === "limit" || state === "failure" || state === "uncertain" || state === "answer"
      ? { delayMs: state === "answer" ? 2500 : 400, outcome: state }
      : undefined;

  return (
    <StudentShell
      fullName="Kwame Effah Adu"
      userId={STUDENT}
      theme={theme}
      onboarding={emptyOnboardingRecord(STUDENT)}
      avatarUrl={null}
      tutorIncluded={blocked !== "disabled" && blocked !== "pilot" && blocked !== "excluded"}
    >
      <StudentTutorScreen
        access={
          blocked
            ? {
                ok: false,
                reason:
                  blocked === "scope"
                    ? "scope_unconfigured"
                    : blocked === "country"
                      ? "country_unavailable"
                      : blocked === "excluded"
                        ? "not_included"
                        : blocked === "not_entitled" || blocked === "expired"
                          ? "not_entitled"
                          : blocked === "inactive"
                            ? "inactive"
                            : "pilot_off",
              }
            : { ok: true, scope: { countryCode: "GH", curriculumCode: "wassce", levelCode: "shs", languageCode: "en" } }
        }
        subjects={blocked ? [] : [...SUBJECTS]}
        preview={blocked ? undefined : preview}
      />
    </StudentShell>
  );
}
