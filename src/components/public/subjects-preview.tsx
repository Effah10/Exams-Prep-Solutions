import { ArrowRight, BookOpenText, Calculator, FlaskConical, Landmark } from "lucide-react";
import Link from "next/link";

import { RevealOnView } from "@/components/public/reveal-on-view";
import { SectionDecor } from "@/components/public/section-decor";
import styles from "@/components/public/home-page.module.css";
import { publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const tints = [styles.tintBlue, styles.tintGreen, styles.tintGold, styles.tintDeep];

const subjects = [
  {
    name: "English Language",
    description: "Comprehension, grammar and essay practice.",
    icon: BookOpenText,
  },
  {
    name: "Mathematics",
    description: "Core topics from algebra to geometry.",
    icon: Calculator,
  },
  {
    name: "Integrated Science",
    description: "Objective and theory questions, explained.",
    icon: FlaskConical,
  },
  {
    name: "Social Studies",
    description: "Key themes across the WASSCE syllabus.",
    icon: Landmark,
  },
];

export function SubjectsPreview() {
  return (
    <section aria-labelledby="home-subjects-heading" className={styles.subjects}>
      <SectionDecor variant="subjects" />
      <RevealOnView className="relative z-[1] mx-auto max-w-[1280px] px-5 py-16 sm:py-20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-xl">
            <span className={styles.sectionEyebrow}>WASSCE subjects</span>
            <h2 id="home-subjects-heading" className={styles.sectionHeading}>
              Explore WASSCE subjects
            </h2>
            <p className={styles.sectionLede}>
              Start with our available core subjects, with more subjects coming soon.
            </p>
          </div>
          <Link
            href={publicRoutes.subjects}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#219653] transition-colors duration-200 hover:text-[#01357B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#01357B]"
          >
            Browse subjects
            <ArrowRight aria-hidden="true" size={16} />
          </Link>
        </div>
        <ul className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {subjects.map((subject, index) => {
            const Icon = subject.icon;

            return (
              <li key={subject.name} className={styles.revealItem}>
                <Link href={publicRoutes.subjects} className={styles.subjectTile}>
                  <span className={cn(styles.subjectIconWrap, tints[index % tints.length])} aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div>
                    <p className={styles.subjectName}>{subject.name}</p>
                    <p className={styles.subjectDesc}>{subject.description}</p>
                  </div>
                  <span className={styles.subjectArrowRow} aria-hidden="true">
                    Practise now
                    <ArrowRight size={14} className={styles.subjectArrowIcon} />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </RevealOnView>
    </section>
  );
}
