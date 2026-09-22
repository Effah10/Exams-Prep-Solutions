import type { CandidateType, UserRole } from "@/types";

export type AuthProfile = {
  id: string;
  role: UserRole;
  fullName: string;
  phone: string | null;
  countryCode: string;
  candidateType: CandidateType | null;
  schoolName: string | null;
  isActive: boolean;
  /**
   * Presentation-only when hydrated separately. Auth/profile lookups always leave this null
   * so login never depends on migration 013 / avatar_path.
   */
  avatarPath: string | null;
};
