import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PricingPage } from "@/components/public/pricing-page";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { feeConfig, isNewCheckoutEnabled } from "@/lib/billing/paystack-config";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  const tPage = await getTranslations("public.pricing");
  return { title: t("pricing"), description: tPage("metaDescription") };
}

export default async function Page() {
  const auth = await getOptionalAuth();
  const signedInHref = auth?.profile.isActive ? getPostAuthPath(auth.profile.role) : undefined;

  return (
    <PricingPage
      signedInHref={signedInHref}
      signedInStudent={auth?.profile.role === "student" && auth.profile.isActive}
      checkoutEnabled={isNewCheckoutEnabled()}
      feePolicy={feeConfig().policy}
    />
  );
}
