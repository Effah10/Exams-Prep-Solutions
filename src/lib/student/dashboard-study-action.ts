import { studentRoutes } from "../constants/routes.ts";

export type DashboardStudyAction =
  | {
      kind: "resume";
      href: string;
      subjectName: string;
      labelKey: "continuePractice";
    }
  | {
      kind: "explore";
      href: string;
      labelKey: "studyCta";
    }
  | {
      kind: "choose";
      href: string;
      labelKey: "chooseSubjectsCta";
    };

export function resolveStudyAction(hasPins = false): DashboardStudyAction {
  if (hasPins) {
    return { kind: "explore", href: studentRoutes.subjects, labelKey: "studyCta" };
  }
  return { kind: "choose", href: studentRoutes.subjects, labelKey: "chooseSubjectsCta" };
}
