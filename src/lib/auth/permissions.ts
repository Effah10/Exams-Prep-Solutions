import { USER_ROLES, type UserRole } from "@/types";

export { USER_ROLES, type UserRole };

export function isUserRole(value: string): value is UserRole {
  return USER_ROLES.includes(value as UserRole);
}

export function isAdminRole(role: UserRole) {
  return role === "admin";
}

export function isStudentRole(role: UserRole) {
  return role === "student";
}
