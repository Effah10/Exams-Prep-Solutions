import { CANDIDATE_TYPES, USER_ROLES, type CandidateType, type UserRole } from "../../types/index.ts";
import type { AuthProfile } from "./types.ts";

/** Identity / access columns only — never optional presentation fields such as avatar_path. */
export type AuthProfileRow = {
  id: string;
  role: string;
  full_name: string;
  phone: string | null;
  country_code: string;
  candidate_type: string | null;
  school_name: string | null;
  is_active: boolean;
};

/** Columns required for login, portal role checks and active-status gating. */
export const AUTH_PROFILE_COLUMNS =
  "id, role, full_name, phone, country_code, candidate_type, school_name, is_active";

function isUserRole(value: string): value is UserRole {
  return USER_ROLES.includes(value as UserRole);
}

export function mapAuthProfileRow(row: AuthProfileRow): AuthProfile | null {
  if (!isUserRole(row.role)) {
    return null;
  }

  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    phone: row.phone,
    countryCode: row.country_code,
    candidateType: CANDIDATE_TYPES.includes(row.candidate_type as CandidateType)
      ? (row.candidate_type as CandidateType)
      : null,
    schoolName: row.school_name,
    isActive: row.is_active,
    // Avatar is loaded separately for presentation; auth never depends on it.
    avatarPath: null,
  };
}
