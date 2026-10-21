export const publicRoutes = {
  home: "/",
  howItWorks: "/how-it-works",
  subjects: "/subjects",
  pricing: "/pricing",
  faq: "/faq",
  contact: "/contact",
} as const;

export const authRoutes = {
  login: "/login",
  register: "/register",
  checkEmail: "/register/check-email",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  callback: "/auth/callback",
  continue: "/auth/continue",
} as const;

export const studentRoutes = {
  dashboard: "/student/dashboard",
  subjects: "/student/subjects",
  practice: "/student/practice",
  exams: "/student/exams",
  mock: "/student/mock",
  progress: "/student/progress",
  rankings: "/student/rankings",
  revisionPlan: "/student/revision-plan",
  plans: "/student/plans",
  plansReview: "/student/plans/review",
  settings: "/student/settings",
  help: "/student/help",
  helpTickets: "/student/help/tickets",
  helpNew: "/student/help/new",
} as const;

export const adminRoutes = {
  login: "/admin/login",
  dashboard: "/admin/dashboard",
  subjects: "/admin/subjects",
  topics: "/admin/topics",
  questions: "/admin/questions",
  questionImport: "/admin/questions/import",
  questionNew: "/admin/questions/new",
  examPapers: "/admin/exam-papers",
  students: "/admin/students",
  theoryMarking: "/admin/theory-marking",
  rankings: "/admin/rankings",
  support: "/admin/support",
  team: "/admin/team",
  audit: "/admin/audit",
  invite: "/admin/invite",
} as const;

export const implementedRoutes = [
  publicRoutes.home,
  publicRoutes.howItWorks,
  publicRoutes.subjects,
  publicRoutes.pricing,
  publicRoutes.faq,
  publicRoutes.contact,
  authRoutes.login,
  authRoutes.register,
  authRoutes.checkEmail,
  authRoutes.forgotPassword,
  authRoutes.resetPassword,
  authRoutes.callback,
  authRoutes.continue,
  studentRoutes.dashboard,
  studentRoutes.subjects,
  studentRoutes.practice,
  studentRoutes.exams,
  studentRoutes.mock,
  studentRoutes.progress,
  studentRoutes.rankings,
  studentRoutes.revisionPlan,
  studentRoutes.plans,
  studentRoutes.plansReview,
  studentRoutes.settings,
  studentRoutes.help,
  studentRoutes.helpTickets,
  studentRoutes.helpNew,
  adminRoutes.login,
  adminRoutes.dashboard,
  adminRoutes.subjects,
  adminRoutes.topics,
  adminRoutes.questions,
  adminRoutes.questionImport,
  adminRoutes.questionNew,
  adminRoutes.examPapers,
  adminRoutes.students,
  adminRoutes.theoryMarking,
  adminRoutes.rankings,
  adminRoutes.support,
  adminRoutes.team,
  adminRoutes.audit,
  adminRoutes.invite,
] as const;

export type ImplementedRoute = (typeof implementedRoutes)[number];

export function isImplementedRoute(href: string): href is ImplementedRoute {
  return implementedRoutes.includes(href as ImplementedRoute);
}
