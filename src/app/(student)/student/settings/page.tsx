import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ProfileForm } from "@/components/forms/profile-form";
import { Card } from "@/components/ui/card";
import { requireStudent } from "@/lib/auth/require-student";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("settings") };
}

export default async function StudentSettingsPage() {
  const { profile, user } = await requireStudent();
  const t = await getTranslations("student.settings");

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{t("title")}</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          {t("lede", { email: user.email ?? "" })}
        </p>
      </div>
      <Card>
        <ProfileForm profile={profile} />
      </Card>
    </div>
  );
}
