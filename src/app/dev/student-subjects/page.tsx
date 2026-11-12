import { notFound } from "next/navigation";

import { StudentSubjectsExplorer } from "@/components/student/student-subjects-explorer";
import { StudentSubjectDetailView } from "@/components/student/student-subject-detail-view";
import { StudentShell } from "@/components/student/student-shell";
import { buildPublicCatalogue } from "@/lib/content/public-subject-display";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { SubjectPracticeState } from "@/components/student/student-subject-detail-view";

function fixturePractice(hasLearningSubject: boolean, variant: string | undefined): SubjectPracticeState {
  if (!hasLearningSubject) return { state: "unavailable" };
  if (variant === "empty") return { state: "empty", resumeHref: null };
  if (variant === "error") return { state: "error", resumeHref: null };
  return {
    state: "available",
    available: 12,
    access: variant === "required" ? "required" : "entitled",
    resumeHref: variant === "resume" ? "/dev/student-practice/session?attemptId=fixture" : null,
  };
}

/**
 * Development-only Subjects catalogue / detail fixture (no auth, no email).
 * ?slug=english-language opens a detail preview.
 * ?country=NG|SL|LR|GM preserves that profile country on the shared catalogue.
 * ?practice=required|resume|empty|error previews the practice panel states (default: available).
 */
export default async function StudentSubjectsDevPreview({
  searchParams,
}: {
  searchParams: Promise<{
    theme?: string;
    slug?: string;
    q?: string;
    group?: string;
    country?: string;
    pins?: string;
    notice?: string;
    practice?: string;
  }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";
  const countryCode =
    params.country === "NG" ||
    params.country === "SL" ||
    params.country === "LR" ||
    params.country === "GM" ||
    params.country === "GH"
      ? params.country
      : "GH";
  const countryNames: Record<string, string> = {
    GH: "Ghana",
    NG: "Nigeria",
    SL: "Sierra Leone",
    LR: "Liberia",
    GM: "The Gambia",
  };
  const subjects = buildPublicCatalogue([
    { id: "fixture-english", slug: "english-language" },
    { id: "fixture-maths", slug: "mathematics" },
  ]);

  const onboarding = {
    ...emptyOnboardingRecord("fixture-subjects"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };

  if (params.slug) {
    const subject = subjects.find((entry) => entry.slug === params.slug);
    if (!subject) {
      notFound();
    }

    return (
      <StudentShell
        fullName="Ama Mensah"
        userId="fixture-subjects"
        theme={theme}
        onboarding={onboarding}
      >
        <StudentSubjectDetailView
          result={{
            status: "ok",
            countryCode,
            catalogueSource: "ghana-wassce",
            subject,
            learningSubjectId: subject.hasLearningSubject ? subject.id : null,
            topics: subject.hasLearningSubject
              ? [
                  {
                    id: "topic-1",
                    subjectId: subject.id,
                    subjectName: subject.name,
                    name: "Comprehension",
                    slug: "comprehension",
                    description: null,
                    syllabusReference: null,
                    isActive: true,
                    displayOrder: 1,
                  },
                ]
              : [],
            subjectCounts: subject.hasLearningSubject
              ? { topicCount: 1, objectiveCount: 12, theoryCount: 3 }
              : { topicCount: 0, objectiveCount: 0, theoryCount: 0 },
            topicCounts: {
              status: "ok",
              items: subject.hasLearningSubject
                ? [{ topicId: "topic-1", objectiveCount: 12, theoryCount: 3 }]
                : [],
            },
            countsAvailable: true,
          }}
          returnQuery={{ q: params.q, group: params.group === "core" || params.group === "elective" ? params.group : "all" }}
          practice={fixturePractice(subject.hasLearningSubject, params.practice)}
          papers={
            subject.hasLearningSubject
              ? {
                  status: "ok",
                  entitled: true,
                  papers: [
                    {
                      id: "fixture-obj-2022",
                      title: "2022",
                      year: 2022,
                      paperType: "objective",
                      paperNumber: "1",
                      durationMinutes: 60,
                      instructions: null,
                      questionCount: 50,
                      answerCount: 50,
                      totalMarks: 50,
                      startable: true,
                      reason: null,
                    },
                    {
                      id: "fixture-theory-2022",
                      title: "2022",
                      year: 2022,
                      paperType: "theory",
                      paperNumber: "2",
                      durationMinutes: 90,
                      instructions: null,
                      questionCount: 10,
                      answerCount: 4,
                      totalMarks: 40,
                      startable: true,
                      reason: null,
                    },
                  ],
                }
              : { status: "unavailable" }
          }
          recentResults={
            subject.hasLearningSubject
              ? [
                  {
                    attemptId: "fixture-recent-theory",
                    title: "2022",
                    year: 2022,
                    paperType: "theory",
                    learningMode: "past_paper",
                    awarded: 8,
                    maximum: 40,
                    percentage: 20,
                    releasedAt: "2026-10-31T17:01:00.000Z",
                    unread: true,
                  },
                  {
                    attemptId: "fixture-recent-obj",
                    title: "2022",
                    year: 2022,
                    paperType: "objective",
                    learningMode: "past_paper",
                    awarded: 36,
                    maximum: 50,
                    percentage: 72,
                    releasedAt: "2026-10-28T12:00:00.000Z",
                    unread: false,
                  },
                ]
              : []
          }
        />
      </StudentShell>
    );
  }

  return (
    <StudentShell
      fullName="Ama Mensah"
      userId="fixture-subjects"
      theme={theme}
      onboarding={onboarding}
    >
      <StudentSubjectsExplorer
        countryCode={countryCode}
        countryName={countryNames[countryCode] ?? "Ghana"}
        catalogueSource="ghana-wassce"
        subjects={subjects}
        counts={{
          status: "ok",
          bySubjectId: {
            "fixture-english": { topicCount: 1, objectiveCount: 12, theoryCount: 3 },
            "fixture-maths": { topicCount: 0, objectiveCount: 0, theoryCount: 0 },
          },
        }}
        supportsCoreElectiveFilter
        initialQuery={params.q ?? ""}
        initialGroup={params.group === "core" || params.group === "elective" ? params.group : "all"}
        pinnedSlugs={params.pins === "1" ? ["english-language", "mathematics"] : []}
        fixturePinNotice={
          params.notice === "unavailable"
            ? "unavailable"
            : params.notice === "limit"
              ? "limit"
              : undefined
        }
      />
    </StudentShell>
  );
}
