import type { GhanaWassceIconKind } from "@/lib/content/public-subject-display";
import {
  BookMarked,
  BookOpenText,
  Briefcase,
  Calculator,
  FlaskConical,
  Globe,
  Home,
  Landmark,
  Monitor,
  Music,
  Palette,
  Sprout,
  Wrench,
  type LucideIcon,
} from "../../components/ui/server-icons.ts";

export const STUDENT_SUBJECT_ICON_BY_KIND: Record<GhanaWassceIconKind, LucideIcon> = {
  language: BookOpenText,
  mathematics: Calculator,
  science: FlaskConical,
  humanities: Landmark,
  agriculture: Sprout,
  business: Briefcase,
  technical: Wrench,
  arts: Palette,
  home: Home,
  religion: BookMarked,
  ict: Monitor,
  geography: Globe,
  music: Music,
};

/** CSS module class names for approved core tint tokens (passed from caller). */
export type SubjectTintClasses = {
  english: string;
  maths: string;
  science: string;
  social: string;
  language: string;
  agriculture: string;
  business: string;
  technical: string;
  arts: string;
  home: string;
  religion: string;
  ict: string;
  geography: string;
  music: string;
  humanities: string;
};

export function subjectTintClass(
  slug: string,
  icon: GhanaWassceIconKind,
  classes: SubjectTintClasses,
  index = 0,
): string {
  if (slug === "english-language") {
    return classes.english;
  }
  if (slug === "mathematics" || slug === "mathematics-elective") {
    return classes.maths;
  }
  if (slug === "integrated-science") {
    return classes.science;
  }
  if (slug === "social-studies") {
    return classes.social;
  }

  const byKind: Record<GhanaWassceIconKind, string> = {
    language: classes.language,
    mathematics: classes.maths,
    science: classes.science,
    humanities: classes.humanities,
    agriculture: classes.agriculture,
    business: classes.business,
    technical: classes.technical,
    arts: classes.arts,
    home: classes.home,
    religion: classes.religion,
    ict: classes.ict,
    geography: classes.geography,
    music: classes.music,
  };

  return byKind[icon] ?? [classes.english, classes.maths, classes.science, classes.social][index % 4]!;
}
