import "server-only";

import type { User } from "@supabase/supabase-js";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import { isCountryCode } from "@/lib/constants/countries";
import { CANDIDATE_TYPES, type CandidateType } from "@/types";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import {
  AUTH_PROFILE_COLUMNS,
  mapAuthProfileRow,
  type AuthProfileRow,
} from "./profile-fields";
import type { AuthProfile } from "@/lib/auth/types";

export type { AuthProfile };
export { AUTH_PROFILE_COLUMNS, mapAuthProfileRow } from "./profile-fields";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export type ProfileLookup =
  | { status: "found"; profile: AuthProfile }
  | { status: "missing" }
  | { status: "error"; code: string };

export async function lookupProfile(client: ServerClient, userId: string): Promise<ProfileLookup> {
  const { data, error } = await client
    .from("profiles")
    .select(AUTH_PROFILE_COLUMNS)
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    logAuthEvent("profile_query_failed", { code: error.code ?? "profile_query_failed" });
    return { status: "error", code: error.code ?? "profile_query_failed" };
  }

  if (!data) {
    return { status: "missing" };
  }

  const profile = mapAuthProfileRow(data as AuthProfileRow);

  if (!profile) {
    logAuthEvent("profile_role_unrecognized", { code: "unrecognized_role" });
    return { status: "error", code: "unrecognized_role" };
  }

  return { status: "found", profile };
}

function metadataString(user: User, key: string) {
  const value = user.user_metadata?.[key];
  return typeof value === "string" ? value.trim() : "";
}

async function syncSafeProfileFields(client: ServerClient, user: User, current: AuthProfile) {
  const updates: {
    full_name?: string;
    phone?: string;
    country_code?: string;
    candidate_type?: CandidateType;
    school_name?: string | null;
  } = {};

  const fullName = metadataString(user, "full_name");
  const phone = metadataString(user, "phone");
  const countryCode = metadataString(user, "country_code");
  const candidateType = metadataString(user, "candidate_type");
  const schoolName = metadataString(user, "school_name");

  if (!current.phone && phone) {
    updates.phone = phone;
  }

  if (current.countryCode === "GH" && isCountryCode(countryCode) && countryCode !== "GH") {
    updates.country_code = countryCode;
  }

  if (!current.candidateType && CANDIDATE_TYPES.includes(candidateType as CandidateType)) {
    updates.candidate_type = candidateType as CandidateType;
    updates.school_name = candidateType === "school" ? schoolName || null : null;
  }

  if (current.fullName === "Student" && fullName.length >= 2) {
    updates.full_name = fullName;
  }

  if (Object.keys(updates).length === 0) {
    return current;
  }

  const { error } = await client.from("profiles").update(updates).eq("id", user.id);

  if (error) {
    logAuthEvent("profile_sync_failed", { code: error.code ?? "profile_sync_failed" });
    return current;
  }

  const latest = await lookupProfile(client, user.id);
  return latest.status === "found" ? latest.profile : current;
}

async function createStudentProfile(client: ServerClient, user: User): Promise<ProfileLookup> {
  const admin = createSupabaseAdminClient();
  const fullName =
    metadataString(user, "full_name") || user.email?.split("@")[0] || "Student";
  const phone = metadataString(user, "phone") || null;
  const countryCode = isCountryCode(metadataString(user, "country_code"))
    ? metadataString(user, "country_code")
    : "GH";
  const candidateType = CANDIDATE_TYPES.includes(
    metadataString(user, "candidate_type") as CandidateType,
  )
    ? (metadataString(user, "candidate_type") as CandidateType)
    : null;

  const { error } = await admin.from("profiles").insert({
    id: user.id,
    role: "student",
    full_name: fullName,
    phone,
    country_code: countryCode,
    candidate_type: candidateType,
    school_name:
      candidateType === "school" ? metadataString(user, "school_name") || null : null,
    is_active: true,
  });

  if (error) {
    const existing = await lookupProfile(client, user.id);
    if (existing.status === "found") {
      return existing;
    }

    logAuthEvent("profile_insert_failed", { code: error.code ?? "profile_insert_failed" });
    return { status: "error", code: error.code ?? "profile_insert_failed" };
  }

  return lookupProfile(client, user.id);
}

export async function resolveAppProfile(
  client: ServerClient,
  user: User,
): Promise<ProfileLookup> {
  const existing = await lookupProfile(client, user.id);

  if (existing.status === "error") {
    return existing;
  }

  if (existing.status === "found") {
    return {
      status: "found",
      profile: await syncSafeProfileFields(client, user, existing.profile),
    };
  }

  return createStudentProfile(client, user);
}
