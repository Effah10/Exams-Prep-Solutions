import { ADMIN_PERMISSIONS, type AdminAccess } from "@/lib/admin/permissions";

/** Development-only personas for layout screenshots. Never seeded into a database. */
export type AdminFixturePersona = "super" | "client" | "support" | "viewer";

export function parseAdminFixturePersona(value: string | undefined): AdminFixturePersona {
  return value === "client" || value === "support" || value === "viewer" ? value : "super";
}

export const ADMIN_FIXTURE_TEAM_ID = "f0000000-0000-4000-8000-00000000c001";

export function adminFixtureAccess(persona: AdminFixturePersona): AdminAccess {
  if (persona === "client") {
    return {
      configured: true,
      level: "client_admin",
      status: "active",
      teamId: ADMIN_FIXTURE_TEAM_ID,
      teamName: "Northside Academy",
      managerName: null,
      permissions: ["support.view", "support.reply", "support.notes", "support.close", "content.view", "content.edit", "audit.view", "team.manage"],
      delegable: ["support.view", "support.reply", "support.notes", "support.close", "content.view", "content.edit"],
    };
  }
  if (persona === "viewer") {
    return {
      configured: true,
      level: "sub_admin",
      status: "active",
      teamId: ADMIN_FIXTURE_TEAM_ID,
      teamName: "Northside Academy",
      managerName: "Adjoa Owusu",
      permissions: ["content.view"],
      delegable: [],
    };
  }
  if (persona === "support") {
    return {
      configured: true,
      level: "sub_admin",
      status: "active",
      teamId: ADMIN_FIXTURE_TEAM_ID,
      teamName: "Northside Academy",
      managerName: "Adjoa Owusu",
      permissions: ["support.view", "support.reply", "support.notes", "support.close"],
      delegable: [],
    };
  }
  return {
    configured: true,
    level: "super_admin",
    status: "active",
    teamId: null,
    teamName: null,
    managerName: null,
    permissions: [...ADMIN_PERMISSIONS],
    delegable: ADMIN_PERMISSIONS.filter((key) => key !== "team.manage"),
  };
}

export const ADMIN_FIXTURE_NAMES: Record<AdminFixturePersona, string> = {
  super: "Kofi Mensah",
  client: "Adjoa Owusu",
  support: "Yaw Boateng",
  viewer: "Esi Asante",
};

export function allowDevFixtures() {
  return process.env.NODE_ENV !== "production" || process.env.EPS_ALLOW_DEV_FIXTURES === "1";
}
