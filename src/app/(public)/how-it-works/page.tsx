import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { HowItWorksPage } from "@/components/public/how-it-works";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("howItWorks") };
}

export default function Page() {
  return <HowItWorksPage />;
}
