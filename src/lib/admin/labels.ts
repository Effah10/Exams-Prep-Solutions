import type { AdminAccess } from "./permissions.ts";

/** Team shown next to the level: TabTech staff have no client team. */
export function adminScopeLabel(access: Pick<AdminAccess, "level" | "teamName">, tabtechLabel: string) {
  if (access.level === "super_admin") return tabtechLabel;
  return access.teamName ?? tabtechLabel;
}
