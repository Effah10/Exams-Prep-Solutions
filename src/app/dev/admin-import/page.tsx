import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { DevImportClient } from "@/app/dev/admin-import/dev-import-client";
import { DEV_IMPORT_LIST, DEV_IMPORT_LIST_PREVIEW } from "@/app/dev/admin-import/list-fixture";
import { AdminShell } from "@/components/admin/admin-shell";
import { ImportListView } from "@/components/admin/import/import-views";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";

export default async function DevAdminImportPage({
  searchParams,
}: {
  searchParams: Promise<{ layout?: string; archived?: string }>;
}) {
  if (!allowDevFixtures()) notFound();
  const params = await searchParams;
  const layout = params.layout === "theory" || params.layout === "list" ? params.layout : "objective";
  const archivedOnly = params.archived === "1";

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
      {layout === "list" ? (
        <ImportListView
          batches={DEV_IMPORT_LIST.filter((batch) => (archivedOnly ? batch.status === "abandoned" : batch.status !== "abandoned"))}
          canEdit
          archivedOnly={archivedOnly}
          subjects={[
            { id: "sub-social-studies", name: "Social Studies" },
            { id: "sub-mathematics", name: "Mathematics" },
            { id: "sub-english", name: "English Language" },
          ]}
          importHref="/dev/admin-import?layout=list"
          backHref="/dev/admin-import?layout=list"
          removalPreviews={DEV_IMPORT_LIST_PREVIEW}
          allowRemovalCommit={false}
        />
      ) : (
        <DevImportClient layout={layout} />
      )}
    </AdminShell>
  );
}
