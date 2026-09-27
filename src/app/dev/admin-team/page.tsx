import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_FIXTURE_NAMES,
  ADMIN_FIXTURE_TEAM_ID,
  adminFixtureAccess,
  allowDevFixtures,
  parseAdminFixturePersona,
} from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminTeamView } from "@/components/admin/admin-team-view";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { ADMIN_PERMISSIONS, creatableLevels } from "@/lib/admin/permissions";
import type { TeamInvitation, TeamMember, TeamOption } from "@/lib/admin/team-queries";

/**
 * Development-only Team & permissions fixture (no auth, no database, no invitations sent).
 * ?as=super|client  ?theme=dark  ?delivery=none (production state: invitations unavailable)
 */
export default async function AdminTeamDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ as?: string; theme?: string; delivery?: string }>;
}) {
  if (!allowDevFixtures()) notFound();

  const params = await searchParams;
  const persona = parseAdminFixturePersona(params.as) === "client" ? "client" : "super";
  const access = adminFixtureAccess(persona);
  const theme = params.theme === "dark" ? "dark" : "light";
  const t = await getTranslations("admin.levels");
  const viewerId = persona === "super" ? SUPER_ID : CLIENT_ID;

  const members =
    persona === "super"
      ? MEMBERS
      : MEMBERS.filter((member) => member.userId === CLIENT_ID || member.managerId === CLIENT_ID);
  const invitations = persona === "super" ? INVITATIONS : INVITATIONS.filter((invite) => invite.managerId === CLIENT_ID);
  const teams = persona === "super" ? TEAMS : TEAMS.filter((team) => team.id === ADMIN_FIXTURE_TEAM_ID);

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={theme}
      navGroups={adminNavGroups(access)}
    >
      <AdminTeamView
        fixture
        viewer={{
          userId: viewerId,
          level: access.level,
          teamId: access.teamId,
          permissions: access.permissions,
          delegable: access.delegable,
        }}
        creatableLevels={creatableLevels(access)}
        members={members}
        invitations={invitations}
        teams={teams}
        invitationsAvailable={params.delivery !== "none"}
      />
    </AdminShell>
  );
}

const SUPER_ID = "f0000000-0000-4000-8000-0000000000a1";
const SUPER_2_ID = "f0000000-0000-4000-8000-0000000000a2";
const CLIENT_ID = "f0000000-0000-4000-8000-0000000000b1";
const CLIENT_2_ID = "f0000000-0000-4000-8000-0000000000b2";
const OTHER_TEAM_ID = "f0000000-0000-4000-8000-00000000c002";
const STAMP = "2026-09-26T10:00:00.123456+00:00";

const TEAMS: TeamOption[] = [
  { id: ADMIN_FIXTURE_TEAM_ID, name: "Northside Academy", memberCount: 3 },
  { id: OTHER_TEAM_ID, name: "Riverside College", memberCount: 1 },
];

const CLIENT_GRANTS = adminFixtureAccess("client");

function member(partial: Partial<TeamMember> & Pick<TeamMember, "userId" | "fullName" | "email" | "level">): TeamMember {
  return {
    teamId: null,
    teamName: null,
    managerId: null,
    managerName: null,
    status: "active",
    permissions: [],
    delegable: [],
    effectivePermissions: [],
    updatedAt: STAMP,
    createdAt: STAMP,
    ...partial,
  };
}

const MEMBERS: TeamMember[] = [
  member({ userId: SUPER_ID, fullName: "Kofi Mensah", email: "kofi.mensah@tabtech.example", level: "super_admin", effectivePermissions: [...ADMIN_PERMISSIONS] }),
  member({ userId: SUPER_2_ID, fullName: "Esi Asante", email: "esi.asante@tabtech.example", level: "super_admin", effectivePermissions: [...ADMIN_PERMISSIONS] }),
  member({
    userId: "f0000000-0000-4000-8000-0000000000a3",
    fullName: "Nana Ofori",
    email: "nana.ofori@tabtech.example",
    level: "sub_admin",
    permissions: ["content.view", "content.edit", "content.publish"],
    effectivePermissions: ["content.view", "content.edit", "content.publish"],
  }),
  member({
    userId: CLIENT_ID,
    fullName: "Adjoa Owusu",
    email: "adjoa.owusu@northside.example",
    level: "client_admin",
    teamId: ADMIN_FIXTURE_TEAM_ID,
    teamName: "Northside Academy",
    permissions: CLIENT_GRANTS.permissions,
    delegable: CLIENT_GRANTS.delegable,
    effectivePermissions: CLIENT_GRANTS.permissions,
  }),
  member({
    userId: "f0000000-0000-4000-8000-0000000000b3",
    fullName: "Yaw Boateng",
    email: "yaw.boateng@northside.example",
    level: "sub_admin",
    teamId: ADMIN_FIXTURE_TEAM_ID,
    teamName: "Northside Academy",
    managerId: CLIENT_ID,
    managerName: "Adjoa Owusu",
    permissions: ["support.view", "support.reply", "support.notes", "support.close"],
    effectivePermissions: ["support.view", "support.reply", "support.notes", "support.close"],
  }),
  member({
    userId: "f0000000-0000-4000-8000-0000000000b4",
    fullName: "Akosua Darko",
    email: "akosua.darko@northside.example",
    level: "sub_admin",
    teamId: ADMIN_FIXTURE_TEAM_ID,
    teamName: "Northside Academy",
    managerId: CLIENT_ID,
    managerName: "Adjoa Owusu",
    status: "suspended",
    permissions: ["content.view", "content.edit"],
    effectivePermissions: [],
  }),
  member({
    userId: CLIENT_2_ID,
    fullName: "Kwabena Asare",
    email: "kwabena.asare@riverside.example",
    level: "client_admin",
    teamId: OTHER_TEAM_ID,
    teamName: "Riverside College",
    permissions: ["support.view", "support.reply", "team.manage"],
    delegable: ["support.view", "support.reply"],
    effectivePermissions: ["support.view", "support.reply", "team.manage"],
  }),
];

const INVITATIONS: TeamInvitation[] = [
  {
    id: "f0000000-0000-4000-8000-0000000000d1",
    email: "abena.mensah@northside.example",
    fullName: "Abena Mensah",
    level: "sub_admin",
    teamId: ADMIN_FIXTURE_TEAM_ID,
    teamName: "Northside Academy",
    managerId: CLIENT_ID,
    managerName: "Adjoa Owusu",
    permissions: ["support.view", "support.reply"],
    createdAt: "2026-09-26T09:00:00.000Z",
    expiresAt: "2026-09-29T09:00:00.000Z",
    invitedByName: "Adjoa Owusu",
  },
];
