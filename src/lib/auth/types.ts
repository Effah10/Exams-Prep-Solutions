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
};
