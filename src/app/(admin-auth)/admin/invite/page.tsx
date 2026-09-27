import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminInviteAccept } from "@/components/admin/admin-invite-accept";
import { LoginExperience } from "@/components/auth/login-experience";
import { getOptionalAuth } from "@/lib/auth/require-user";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.invite");
  return { title: t("metaTitle"), referrer: "no-referrer", robots: { index: false, follow: false } };
}

export const dynamic = "force-dynamic";

export default async function AdminInvitePage() {
  const [t, auth] = await Promise.all([getTranslations("admin.invite"), getOptionalAuth()]);

  return (
    <LoginExperience variant="admin" title={t("title")} lede={t("lede")}>
      <AdminInviteAccept signedInAs={auth ? auth.profile.fullName : null} />
    </LoginExperience>
  );
}
