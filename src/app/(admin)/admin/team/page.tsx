import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminTeamView } from "@/components/admin/admin-team-view";
import { requireAdminPermission } from "@/lib/admin/access";
import { invitationDeliveryMode } from "@/lib/admin/invitation-delivery";
import { creatableLevels } from "@/lib/admin/permissions";
import { loadTeamDirectory } from "@/lib/admin/team-queries";
import styles from "@/components/admin/admin-team.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.nav");
  return { title: t("team") };
}

export default async function AdminTeamPage() {
  const gate = await requireAdminPermission("team");
  if (!gate.ok) {
    return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  }

  const result = await loadTeamDirectory();
  if (!result.ok) {
    const t = await getTranslations("admin.team");
    return (
      <p className={`${styles.status} ${styles.statusError}`} role="alert">
        {t("loadError")}
      </p>
    );
  }

  const { access, auth } = gate;

  return (
    <AdminTeamView
      viewer={{
        userId: auth.profile.id,
        level: access.level,
        teamId: access.teamId,
        permissions: access.permissions,
        delegable: access.delegable,
      }}
      creatableLevels={creatableLevels(access)}
      members={result.data.members}
      invitations={result.data.invitations}
      teams={result.data.teams}
      invitationsAvailable={invitationDeliveryMode() !== "none"}
    />
  );
}
