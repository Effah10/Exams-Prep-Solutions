export type RevisionActivityKind = "weak_topic" | "general_subject";
export type RevisionActivityStatus = "ready" | "in_progress" | "completed" | "unavailable";

export type RevisionPlanActivity = {
  id: string;
  kind: RevisionActivityKind;
  status: RevisionActivityStatus;
  position?: number;
  subjectId: string;
  subjectSlug: string;
  subjectName: string;
  topicId: string | null;
  topicName: string | null;
  evidenceScored: number | null;
  evidenceCorrect: number | null;
  evidenceAccuracy: number | null;
  recommendedCount: number;
  availableCount: number | null;
  attemptId: string | null;
  completedAt: string | null;
};

export type RevisionPlan = {
  planId: string;
  createdAt: string;
  updatedAt: string;
  minimumEvidence: number;
  weakAccuracyBelow: number;
  entitled: boolean;
  activities: RevisionPlanActivity[];
  completed: RevisionPlanActivity[];
};

export type RevisionStartResult =
  | { status: "ok"; action: "started" | "resume"; attemptId: string; plan: RevisionPlan }
  | { status: "unavailable"; code: string; plan: RevisionPlan }
  | { status: "error"; code: string };
