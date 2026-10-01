import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { DevImportClient } from "@/app/dev/admin-import/dev-import-client";
import { AdminShell } from "@/components/admin/admin-shell";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";

export default async function DevAdminImportPage() {
  if (!allowDevFixtures()) notFound();

  const persona = "super" as const;
  const access = adminFixtureAccess(persona);
  const t = await getTranslations("admin.levels");

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme="light"
      navGroups={adminNavGroups(access)}
    >
      <DevImportClient />
    </AdminShell>
  );
}
