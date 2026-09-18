import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { FaqPage } from "@/components/public/faq-page";
import { parseFaqCategory } from "@/lib/content/faq-content";
import { listPublishedFaqs } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  const tPage = await getTranslations("public.faq");
  return { title: t("faq"), description: tPage("metaDescription") };
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; category?: string }>;
}) {
  const params = await searchParams;
  const publishedFaqs = await loadPublishedFaqs();

  return (
    <FaqPage
      initialQuery={params.q ?? ""}
      initialCategory={parseFaqCategory(params.category)}
      publishedFaqs={publishedFaqs}
    />
  );
}

async function loadPublishedFaqs() {
  try {
    return await listPublishedFaqs();
  } catch {
    return [];
  }
}
