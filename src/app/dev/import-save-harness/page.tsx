import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { ImportListView } from "@/components/admin/import/import-views";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";

export const dynamic = "force-dynamic";

export default async function ImportSaveHarnessPage({ searchParams }: { searchParams: Promise<{ theme?: string }> }) {
  // Never expose the disposable import harness in production, even if EPS_ALLOW_DEV_FIXTURES is set.
  if (process.env.NODE_ENV === "production" || !allowDevFixtures() || !isImportHarnessActive()) notFound();
  const { harnessDisposablePaperId, listHarnessBatches } = await loadHarnessDb();
  const [batches, disposablePaperId, { theme }] = await Promise.all([listHarnessBatches(), harnessDisposablePaperId(), searchParams]);
  const persona = "super" as const;
  const access = adminFixtureAccess(persona);
  const t = await getTranslations("admin.levels");

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
      <ImportListView
        batches={batches}
        canEdit
        examPaperId={disposablePaperId ?? undefined}
        importHref="/dev/import-save-harness"
        backHref="/dev/import-save-harness"
      />
    </AdminShell>
  );
}
