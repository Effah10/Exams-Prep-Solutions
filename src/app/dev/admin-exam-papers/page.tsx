import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures, parseAdminFixturePersona } from "@/app/dev/_fixtures/admin";
import {
  fixtureAddPaperQuestions,
  fixtureDeletePaper,
  fixtureMovePaperQuestion,
  fixturePaperStatus,
  fixtureRemovePaperQuestion,
  fixtureSavePaper,
  fixtureSavePaperQuestion,
  fixtureSetPaperMarks,
} from "@/app/dev/admin-exam-papers/actions";
import { AdminShell } from "@/components/admin/admin-shell";
import { ExamPaperDetailView, ExamPaperListView, ExamPaperNewView } from "@/components/admin/content/exam-paper-views";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { hasAdminPermission } from "@/lib/admin/permissions";
import {
  parseExamPaperFilters,
  parseExamPaperMemberFilter,
  type ExamPaperMember,
  type ExamPaperQuestionProblem,
  type ExamPaperRecord,
} from "@/lib/content/exam-paper-rules";
import type { PaperAnswerReviewRow } from "@/lib/content/paper-answers-review";
import type { ExamPaperQuestionCandidate } from "@/lib/content/exam-paper-supabase";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";

const SUBJECT = "21000000-0000-4000-8000-000000000010";
const PAPER = "21000000-0000-4000-8000-000000000020";

const subjects: AdminSubjectRow[] = [{
  id: SUBJECT,
  name: "Social Studies",
  slug: "social-studies",
  description: "Citizenship, society and national development.",
  isCore: true,
  isActive: true,
  displayOrder: 1,
  updatedAt: "2026-09-29T12:00:00Z",
  topicCount: 4,
  activeTopicCount: 4,
  questionCount: 52,
  publishedCount: 50,
  draftCount: 2,
}];

const STEMS: [string, string | null][] = [
  ["The process by which a person learns the values and norms of their society is called", "Socialisation"],
  ["Which of the following is the most effective way of resolving a land dispute between two families?", "Conflict resolution"],
  ["A major cause of rural–urban migration in Ghana is", "Population"],
  ["The loyalty a citizen owes to a state is known as", "Citizenship"],
  ["Which institution settles disputes between two parties through a neutral third party?", "Governance"],
  ["The main function of the Electoral Commission of Ghana is to", "Governance"],
  ["Self-esteem can best be developed in an adolescent through", "Self-identity"],
  ["Which of the following practices promotes national integration?", "Nation building"],
  ["The fundamental human rights of a citizen are guaranteed by the", "Constitution"],
  ["Deforestation contributes most directly to", "Environment"],
  ["An example of a positive cultural practice in Ghana is", "Culture"],
  ["The separation of powers is intended mainly to", "Constitution"],
  ["Which of the following is a responsibility of a good citizen?", "Citizenship"],
  ["Peer pressure among the youth can best be managed by", "Adolescence"],
  ["The informal sector of the economy is characterised by", "Economy"],
  ["A decision taken by consensus is one that", "Leadership"],
  ["Which body is responsible for the promotion of civic education in Ghana?", "Governance"],
  ["The primary purpose of taxation by government is to", "Economy"],
  ["Chieftaincy disputes can be reduced by", "Conflict resolution"],
  ["Which of the following is a feature of a democratic government?", "Governance"],
  ["The Economic Community of West African States was formed mainly to", "Regional integration"],
  ["Which of the following is a consequence of rapid population growth?", "Population"],
  ["Drug abuse among the youth can lead to", "Adolescence"],
  ["An important quality of a good leader is", "Leadership"],
  ["The Commission on Human Rights and Administrative Justice was established to", "Constitution"],
  ["Which of the following best describes the concept of self-reliance?", "Self-identity"],
  ["Bribery and corruption in public offices mainly result in", "Governance"],
  ["The main aim of the National Health Insurance Scheme is to", "Social services"],
  ["Which of the following is a benefit of family planning?", "Population"],
  ["The greatest threat to the environment in mining communities is", "Environment"],
  ["A marriage is legally recognised in Ghana when it is", "Family"],
  ["Which of the following is a function of the family?", "Family"],
  ["The rule of law implies that", "Constitution"],
  ["Which of the following promotes the dignity of labour?", "Economy"],
  ["The media contributes to national development mainly by", "Nation building"],
  ["One way to reduce road accidents in Ghana is to", "Social services"],
  ["Which of the following is an effect of teenage pregnancy?", "Adolescence"],
  ["A person who is assertive is one who", "Self-identity"],
  ["Which of the following is a major source of government revenue?", "Economy"],
  ["The African Union replaced the Organisation of African Unity in order to", "Regional integration"],
  ["Which of the following actions shows respect for the national flag?", "Citizenship"],
  ["Sustainable use of natural resources means", "Environment"],
  ["The concept of checks and balances ensures that", "Constitution"],
  ["Which of the following is a negative effect of tourism on a community?", "Culture"],
  ["The most effective way of protecting water bodies is by", "Environment"],
  ["An adolescent who seeks advice from a counsellor is showing", "Adolescence"],
  ["Which of the following is a method of resolving conflict without violence?", "Conflict resolution"],
  ["The rights of a child include the right to", "Constitution"],
  ["The main purpose of district assemblies is to", "Governance"],
  ["Which of the following promotes good interpersonal relationships?", null],
];

function fixtureMembers(count: number, drafts: number[] | "all" = []): ExamPaperMember[] {
  return STEMS.slice(0, count).map(([text, topic], index) => ({
    questionId: `21000000-0000-4000-8000-${String(1000 + index).padStart(12, "0")}`,
    questionType: "objective",
    questionText: text,
    questionStatus: drafts === "all" || drafts.includes(index + 1) ? "draft" : "published",
    topicName: topic,
    sourceNumber: index === 17 ? null : index + 1,
    sourceLabel: index === 17 ? null : `${index + 1}.`,
    displayOrder: index + 1,
    section: null,
    marks: 1,
  }));
}

function fixturePaper(variant: string | undefined): ExamPaperRecord {
  const base: ExamPaperRecord = {
    id: PAPER,
    subjectId: SUBJECT,
    subjectName: "Social Studies",
    title: "",
    examBody: "WAEC",
    examination: "WASSCE",
    year: 2022,
    paperNumber: "1",
    paperType: "objective",
    session: "may_june",
    countryCode: "GH",
    durationMinutes: null,
    sectionADurationMinutes: null,
    sectionBDurationMinutes: null,
    instructions: "Answer all 50 questions. Each question is followed by four options lettered A to D.",
    questionSelectionRule: null,
    questionSelectionConfig: null,
    expectedQuestionCount: 50,
    status: "draft",
    firstPublishedAt: null,
    lastPublishedAt: null,
    aiTheoryMarking: false,
    updatedAt: "2026-09-29T12:00:00Z",
    readiness: {
      ready: false,
      missingDetails: ["duration_minutes"],
      issues: ["ineligible_questions"],
      memberCount: 50,
      ineligibleCount: 2,
      expectedQuestionCount: 50,
      questionsConfirmed: false,
      referenced: false,
      attentionQuestionIds: [],
      deleteBlocker: null,
    },
    publication: {
      memberCount: 50,
      expectedQuestionCount: 50,
      questionsConfirmed: false,
      missingDetails: ["duration_minutes"],
      paperIssues: ["confirm_questions"],
      draftQuestionIds: [],
      problems: [],
      publishable: false,
    },
    members: [],
  };
  const publication = (members: ExamPaperMember[], problems: ExamPaperQuestionProblem[], patch: Partial<ExamPaperRecord["publication"]> = {}) => {
    const broken = new Set(problems.map((problem) => problem.questionId));
    const base: ExamPaperRecord["publication"] = {
      memberCount: members.length,
      expectedQuestionCount: 50,
      questionsConfirmed: false,
      missingDetails: [],
      paperIssues: ["confirm_questions"],
      draftQuestionIds: members.filter((member) => member.questionStatus === "draft" && !broken.has(member.questionId)).map((member) => member.questionId),
      problems,
      publishable: false,
      ...patch,
    };
    return { ...base, publishable: base.missingDetails.length === 0 && base.paperIssues.every((issue) => issue === "confirm_questions") && problems.length === 0 && members.length > 0 };
  };
  if (variant === "theory") {
    const members: ExamPaperMember[] = [1, 2, 3].map((number) => ({
      questionId: `21000000-0000-4000-8000-${String(3000 + number).padStart(12, "0")}`,
      questionType: "theory" as const,
      questionText: number === 1 ? "Discuss five ways by which an individual can promote the development of his or her capabilities." : "Explain the concept national identity.",
      questionStatus: "draft" as const,
      topicName: null,
      sourceNumber: number,
      sourceLabel: `${number}.`,
      displayOrder: number,
      section: null,
      hasModelAnswer: false,
      hasMarkingGuide: false,
      marks: number === 1 ? 10 : null,
    }));
    return {
      ...base,
      title: "Social Studies · 2022 · Theory",
      paperType: "theory" as const,
      paperNumber: "2",
      durationMinutes: 90,
      instructions: null,
      expectedQuestionCount: 10,
      members,
      readiness: { ...base.readiness, missingDetails: [], issues: [], memberCount: 3, ineligibleCount: 0, expectedQuestionCount: 10 },
      publication: publication(members, [], { expectedQuestionCount: 10, paperIssues: ["question_count_mismatch"], missingDetails: ["question_selection_rule"] }),
    };
  }
  if (variant === "mixed") {
    const objective = fixtureMembers(50, "all").map((member) => ({ ...member, questionStatus: "draft" as const }));
    const theory: ExamPaperMember[] = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({
      questionId: `21000000-0000-4000-8000-${String(4000 + number).padStart(12, "0")}`,
      questionType: "theory" as const,
      questionText:
        number === 1
          ? "The diagram below represent the tax revenues for a country from 2010 to 2015. Study it and answer the questions that follow."
          : number === 2
            ? "The percentage population distribution of a hypothetical country in 2020 is given in table 1 below."
            : number === 3
              ? "Define production possibility curve."
              : `Theory question ${number} for mixed Economics fixture.`,
      questionStatus: "draft" as const,
      topicName: null,
      sourceNumber: number,
      sourceLabel: `${number}.`,
      displayOrder: 250 + number,
      section: "theory",
      hasModelAnswer: number === 3,
      hasMarkingGuide: number === 3,
      marks: number === 3 ? 2 : null,
    }));
    const members = [...objective, ...theory];
    return {
      ...base,
      title: "Economics · 2025 · Mixed",
      subjectName: "Economics",
      paperType: "mixed" as const,
      year: 2025,
      durationMinutes: 150,
      expectedQuestionCount: 58,
      members,
      readiness: {
        ...base.readiness,
        missingDetails: [],
        issues: [],
        memberCount: 58,
        ineligibleCount: 0,
        expectedQuestionCount: 58,
      },
      publication: publication(members, [], {
        expectedQuestionCount: 58,
        paperIssues: ["confirm_questions"],
        draftQuestionIds: members.map((member) => member.questionId),
      }),
    };
  }
  if (variant === "empty") {
    return {
      ...base,
      durationMinutes: 60,
      expectedQuestionCount: null,
      readiness: { ...base.readiness, missingDetails: [], issues: ["no_questions"], memberCount: 0, ineligibleCount: 0, expectedQuestionCount: null },
      publication: publication([], [], { expectedQuestionCount: null, paperIssues: ["no_questions", "confirm_questions"] }),
    };
  }
  if (variant === "ready") {
    const members = fixtureMembers(50, "all");
    return {
      ...base,
      durationMinutes: 60,
      members,
      readiness: { ...base.readiness, missingDetails: [], issues: ["confirm_questions"], ineligibleCount: 0 },
      publication: publication(members, []),
    };
  }
  if (variant === "long") {
    const members = fixtureMembers(12);
    return {
      ...base,
      subjectName: "Christian Religious Studies and Moral Education for Senior High Schools",
      durationMinutes: 90,
      expectedQuestionCount: 50,
      members,
      readiness: { ...base.readiness, missingDetails: [], issues: ["question_count_mismatch"], memberCount: 12, ineligibleCount: 0 },
      publication: publication(members, [], { paperIssues: ["question_count_mismatch", "confirm_questions"] }),
    };
  }
  const members = fixtureMembers(50, "all");
  const problems: ExamPaperQuestionProblem[] = [8, 24, 31].map((position) => ({
    questionId: members[position - 1].questionId,
    displayOrder: position,
    sourceNumber: position,
    reasons: position === 8 ? ["missing_explanation"] : position === 24 ? ["correct_option", "answer_unconfirmed"] : ["needs_review"],
  }));
  return {
    ...base,
    members,
    publication: publication(members, problems, { missingDetails: ["duration_minutes"] }),
  };
}

const CANDIDATE_TEXT: [string, string][] = [
  ["Which value encourages peaceful coexistence in a diverse community?", "Social values"],
  ["The Directive Principles of State Policy are found in the", "Constitution"],
  ["Which of the following is a cause of chieftaincy disputes in Ghana?", "Conflict resolution"],
  ["The best way to manage stress as a student is to", "Adolescence"],
  ["A major objective of the Free Senior High School policy is to", "Social services"],
  ["Which of the following is an example of a public good?", "Economy"],
  ["The main role of opinion leaders in a community is to", "Leadership"],
  ["Soil erosion in farming communities can be controlled by", "Environment"],
];

const candidates: ExamPaperQuestionCandidate[] = CANDIDATE_TEXT.map(([preview, topicName], index) => ({
  id: `21000000-0000-4000-8000-${String(2000 + index).padStart(12, "0")}`,
  questionType: "objective",
  preview,
  status: "published",
  topicName,
  year: index % 3 === 0 ? 2023 : null,
}));

const MIXED_REVIEW_ROWS: PaperAnswerReviewRow[] = [
  {
    questionId: "21000000-0000-4000-8000-000000004003",
    sourceNumber: 3,
    displayOrder: 253,
    paperPosition: 53,
    promptSnippet: "Define production possibility curve.",
    questionText: "Define production possibility curve.",
    modelAnswer: "A curve that shows the maximum combinations of two goods that can be produced with available resources.",
    points: [
      { text: "Shows maximum combinations of two goods", marks: 1 },
      { text: "Assumes fixed resources and technology", marks: 1 },
    ],
    paperMarks: 2,
    printedMarks: null,
    marksSource: "extracted",
    answerSource: "imported",
    suggestionApproval: "unapproved",
    hasImportedSuggestion: true,
    importedSuggestion: "A curve that shows the maximum combinations of two goods that can be produced with available resources.",
    importedPoints: [
      { text: "Shows maximum combinations of two goods", marks: 1 },
      { text: "Assumes fixed resources and technology", marks: 1 },
    ],
    hasStaffModelAnswer: false,
    hasStaffPoints: false,
    staffApproved: false,
    studentMaximum: 2,
    creditCap: 2,
    marksValidation: null,
    diagramFlag: null,
    figures: [],
    tableText: null,
    updatedAt: "2026-11-26T08:00:00.000Z",
  },
];

export default async function AdminExamPapersFixture({
  searchParams,
}: {
  searchParams: Promise<{ as?: string; theme?: string; state?: string; view?: string; q?: string; subject?: string; status?: string; type?: string; tab?: string; edit?: string; add?: string; paper?: string; candidates?: string; questionQ?: string; memberFilter?: string; review?: string }>;
}) {
  if (!allowDevFixtures()) notFound();
  const query = await searchParams;
  const persona = parseAdminFixturePersona(query.as);
  const access = adminFixtureAccess(persona);
  const theme = query.theme === "dark" ? "dark" : "light";
  const t = await getTranslations("admin.levels");
  const canEdit = hasAdminPermission(access, "content.edit");
  const failed = query.state === "error";
  const empty = query.state === "empty";
  const fixtureParams = new URLSearchParams();
  if (query.as) fixtureParams.set("as", query.as);
  if (query.theme) fixtureParams.set("theme", query.theme);
  const listHref = `/dev/admin-exam-papers${fixtureParams.toString() ? `?${fixtureParams}` : ""}`;
  const detailParams = new URLSearchParams(fixtureParams);
  detailParams.set("view", "detail");
  if (query.paper) detailParams.set("paper", query.paper);
  if (query.candidates) detailParams.set("candidates", query.candidates);
  if (query.memberFilter) detailParams.set("memberFilter", query.memberFilter);
  const paper = fixturePaper(query.paper);
  const needle = query.questionQ?.trim().toLowerCase();
  const shownCandidates = query.candidates === "none" ? [] : candidates.filter((item) => !needle || item.preview.toLowerCase().includes(needle));
  const pageHref = `/dev/admin-exam-papers?${detailParams}`;
  const newParams = new URLSearchParams(fixtureParams);
  newParams.set("view", "new");
  const body = query.view === "new" ? (
    <ExamPaperNewView subjects={failed ? null : subjects} saveAction={fixtureSavePaper} listHref={listHref} />
  ) : query.view === "detail" ? (
    <ExamPaperDetailView
      paper={paper}
      subjects={subjects}
      candidates={shownCandidates}
      questionQuery={query.questionQ}
      canEdit={canEdit}
      canPublish={hasAdminPermission(access, "content.publish")}
      saveAction={fixtureSavePaper}
      statusAction={fixturePaperStatus}
      addQuestionsAction={fixtureAddPaperQuestions}
      saveMemberAction={fixtureSavePaperQuestion}
      moveMemberAction={fixtureMovePaperQuestion}
      removeMemberAction={fixtureRemovePaperQuestion}
      marksAction={fixtureSetPaperMarks}
      deleteAction={fixtureDeletePaper}
      listHref={listHref}
      pageHref={pageHref}
      tab={query.tab === "details" ? "details" : "questions"}
      editing={query.edit === "1"}
      adding={query.add === "1"}
      memberFilter={parseExamPaperMemberFilter(query.memberFilter)}
      reviewQuestionId={query.review ?? null}
      answerReviewRows={query.paper === "mixed" ? MIXED_REVIEW_ROWS : null}
    />
  ) : (
    <ExamPaperListView
      papers={failed ? null : empty ? [] : [paper]}
      subjects={failed ? null : subjects}
      filters={parseExamPaperFilters(query)}
      canEdit={canEdit}
      statusAction={fixturePaperStatus}
      paperHref={() => pageHref}
      newHref={`/dev/admin-exam-papers?${newParams}`}
    />
  );

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={theme}
      navGroups={adminNavGroups(access)}
    >
      {body}
    </AdminShell>
  );
}
