"use client";

import { BookOpenCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { PublicClose } from "@/components/public/public-close";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

type HomeCloseProps = {
  signedInHref?: string;
};

export function HomeClose({ signedInHref }: HomeCloseProps) {
  const t = useTranslations("home.close");

  return (
    <PublicClose
      headingId="home-close-heading"
      heading={t("title")}
      description={t("lede")}
      icon={BookOpenCheck}
      primary={{
        href: signedInHref ?? authRoutes.register,
        label: signedInHref ? t("signedInCta") : t("cta"),
      }}
      secondary={{
        href: publicRoutes.subjects,
        label: t("exploreSubjects"),
      }}
    />
  );
}
