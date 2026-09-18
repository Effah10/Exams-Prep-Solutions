import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ContactPage } from "@/components/public/contact-page";
import { getOptionalAuth } from "@/lib/auth/require-user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  const tPage = await getTranslations("public.contact");
  return { title: t("contact"), description: tPage("metaDescription") };
}

export default async function Page() {
  const auth = await getOptionalAuth();

  return (
    <ContactPage
      initialName={auth?.profile.fullName ?? ""}
      initialEmail={auth?.user.email ?? ""}
    />
  );
}
