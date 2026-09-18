import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/feedback/empty-state";
import { Card } from "@/components/ui/card";
import { requireStudent } from "@/lib/auth/require-student";
import { studentRoutes } from "@/lib/constants/routes";
import { Button } from "@/components/ui/button";
import { displayCountryName } from "@/i18n/display";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentDashboard") };
}

export default async function StudentDashboardPage() {
  const { profile, user } = await requireStudent();
  const t = await getTranslations("student.dashboard");
  const tCommon = await getTranslations("common");
  const tCandidate = await getTranslations("student.candidate");
  const locale = await getLocale();
  const roleLabel = profile.role === "admin" ? tCommon("roles.admin") : tCommon("roles.student");
  const candidateLabel = profile.candidateType
    ? tCandidate(profile.candidateType)
    : tCommon("notSet");

  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm font-medium text-sea-blue">{t("eyebrow")}</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">{t("hello", { name: profile.fullName })}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          {t("lede", { email: user.email ?? "" })}
        </p>
      </div>
      <Card>
        <h2 className="text-base font-semibold text-foreground">{t("account")}</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">{t("role")}</dt>
            <dd className="mt-1 font-medium">{roleLabel}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("country")}</dt>
            <dd className="mt-1 font-medium">{displayCountryName(profile.countryCode, locale)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("candidateType")}</dt>
            <dd className="mt-1 font-medium">{candidateLabel}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("phone")}</dt>
            <dd className="mt-1 font-medium">{profile.phone ?? tCommon("notSet")}</dd>
          </div>
        </dl>
        <div className="mt-5">
          <Button href={studentRoutes.settings} variant="secondary">
            {t("updateProfile")}
          </Button>
        </div>
      </Card>
      <EmptyState title={t("emptyTitle")} description={t("emptyBody")} />
    </div>
  );
}
