import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { AdminShell } from "@/components/admin/admin-shell";
import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AccessDenied } from "@/components/feedback/access-denied";
import { getAdminContext } from "@/lib/admin/access";
import { adminNavGroups } from "@/lib/admin/navigation";
import { adminScopeLabel } from "@/lib/admin/labels";
import { readAdminTheme } from "@/lib/admin/theme";
import { studentRoutes } from "@/lib/constants/routes";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const context = await getAdminContext();

  if (context.state === "denied") {
    const t = await getTranslations("admin");

    return (
      <AccessDenied
        title={t("onlyTitle")}
        description={t("onlyBody")}
        homeHref={studentRoutes.dashboard}
        homeLabel={t("goStudent")}
      />
    );
  }

  const [t, theme] = await Promise.all([getTranslations("admin.levels"), readAdminTheme()]);
  const access = context.state === "ok" ? context.access : null;
  const levelLabel = access ? t(access.level) : t("unassigned");
  const scopeLabel = access ? adminScopeLabel(access, t("tabtech")) : null;

  return (
    <AdminShell
      fullName={context.auth.profile.fullName}
      levelLabel={levelLabel}
      scopeLabel={scopeLabel}
      theme={theme}
      navGroups={adminNavGroups(access)}
    >
      {context.state === "ok" ? children : <AdminAccessState state={context.state} />}
    </AdminShell>
  );
}
