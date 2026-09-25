import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentHelpCentreView } from "@/components/student/help/student-help-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentHelp") };
}

export default function StudentHelpPage() {
  return <StudentHelpCentreView />;
}
