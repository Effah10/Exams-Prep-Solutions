import "server-only";

import { randomUUID } from "node:crypto";
import { cache } from "react";

import type { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServerClient as createClient } from "@/lib/supabase/server";
import { logAuthEvent } from "@/lib/auth/diagnostics";

import {
  STUDENT_AVATAR_BUCKET,
  STUDENT_AVATAR_SIGNED_TTL_SECONDS,
  isAvatarSchemaMissingError,
  isOwnedAvatarPath,
} from "./constants.ts";
import { avatarPathForUser, processStudentAvatarUpload } from "./process.ts";

type ServerClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export type StudentAvatarPathLookup =
  | { status: "ready"; path: string | null }
  | { status: "unavailable" }
  | { status: "error"; code: string };

/**
 * Presentation-only lookup. Never used for login, role or active-status decisions.
 * Missing avatar_path (pre-013) returns unavailable so callers fall back to initials.
 */
export async function loadStudentAvatarPath(
  client: ServerClient,
  userId: string,
): Promise<StudentAvatarPathLookup> {
  const { data, error } = await client
    .from("profiles")
    .select("avatar_path")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    if (isAvatarSchemaMissingError(error)) {
      return { status: "unavailable" };
    }
    logAuthEvent("avatar_path_query_failed", { code: error.code ?? "avatar_path_query_failed" });
    return { status: "error", code: error.code ?? "avatar_path_query_failed" };
  }

  const raw = data && typeof data === "object" ? (data as { avatar_path?: string | null }).avatar_path : null;
  const path = typeof raw === "string" && isOwnedAvatarPath(userId, raw) ? raw : null;
  return { status: "ready", path };
}

/**
 * Per-request dedupe for layout + settings page. Never cross-request / cross-user.
 */
export const loadCachedStudentAvatarPath = cache(async (userId: string): Promise<StudentAvatarPathLookup> => {
  const supabase = await createClient();
  return loadStudentAvatarPath(supabase, userId);
});


export async function resolveStudentAvatarUrl(
  client: ServerClient,
  userId: string,
  avatarPath: string | null | undefined,
): Promise<string | null> {
  if (!avatarPath || !isOwnedAvatarPath(userId, avatarPath)) {
    return null;
  }

  const { data, error } = await client.storage
    .from(STUDENT_AVATAR_BUCKET)
    .createSignedUrl(avatarPath, STUDENT_AVATAR_SIGNED_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

/** Load path + signed URL for shell/settings. Schema gaps and storage misses → initials. */
export async function resolveStudentAvatarPresentation(
  client: ServerClient,
  userId: string,
): Promise<{ ready: boolean; path: string | null; url: string | null }> {
  const lookup = await loadStudentAvatarPath(client, userId);
  if (lookup.status === "unavailable") {
    return { ready: false, path: null, url: null };
  }
  if (lookup.status === "error") {
    // Presentation only — do not fail the shell; keep initials.
    return { ready: true, path: null, url: null };
  }
  const url = await resolveStudentAvatarUrl(client, userId, lookup.path);
  return { ready: true, path: lookup.path, url };
}

export type AvatarMutationResult =
  | { status: "ok"; avatarPath: string | null; avatarUrl: string | null }
  | { status: "error"; code: string };

export async function uploadStudentAvatar(
  client: ServerClient,
  userId: string,
  file: File,
  currentPath: string | null,
): Promise<AvatarMutationResult> {
  const schema = await loadStudentAvatarPath(client, userId);
  if (schema.status === "unavailable") {
    return { status: "error", code: "avatar_unavailable" };
  }
  if (schema.status === "error") {
    return { status: "error", code: "avatar_save_failed" };
  }

  const processed = await processStudentAvatarUpload(file);
  if (!processed.ok) {
    return { status: "error", code: processed.code };
  }

  const nextPath = avatarPathForUser(userId, processed.pathSuffixId);
  if (!isOwnedAvatarPath(userId, nextPath)) {
    return { status: "error", code: "avatar_save_failed" };
  }

  const { error: uploadError } = await client.storage
    .from(STUDENT_AVATAR_BUCKET)
    .upload(nextPath, processed.buffer, {
      contentType: processed.contentType,
      upsert: false,
      cacheControl: "3600",
    });

  if (uploadError) {
    return { status: "error", code: "avatar_upload_failed" };
  }

  const { error: updateError } = await client
    .from("profiles")
    .update({ avatar_path: nextPath })
    .eq("id", userId);

  if (updateError) {
    await client.storage.from(STUDENT_AVATAR_BUCKET).remove([nextPath]);
    if (isAvatarSchemaMissingError(updateError)) {
      return { status: "error", code: "avatar_unavailable" };
    }
    return { status: "error", code: "avatar_save_failed" };
  }

  const ownedCurrent =
    currentPath && currentPath !== nextPath && isOwnedAvatarPath(userId, currentPath)
      ? currentPath
      : schema.path && schema.path !== nextPath
        ? schema.path
        : null;

  if (ownedCurrent) {
    await client.storage.from(STUDENT_AVATAR_BUCKET).remove([ownedCurrent]);
  }

  const avatarUrl = await resolveStudentAvatarUrl(client, userId, nextPath);
  return { status: "ok", avatarPath: nextPath, avatarUrl };
}

export async function removeStudentAvatar(
  client: ServerClient,
  userId: string,
  currentPath: string | null,
): Promise<AvatarMutationResult> {
  const schema = await loadStudentAvatarPath(client, userId);
  if (schema.status === "unavailable") {
    return { status: "error", code: "avatar_unavailable" };
  }
  if (schema.status === "error") {
    return { status: "error", code: "avatar_save_failed" };
  }

  const { error: updateError } = await client
    .from("profiles")
    .update({ avatar_path: null })
    .eq("id", userId);

  if (updateError) {
    if (isAvatarSchemaMissingError(updateError)) {
      return { status: "error", code: "avatar_unavailable" };
    }
    return { status: "error", code: "avatar_save_failed" };
  }

  const toRemove =
    currentPath && isOwnedAvatarPath(userId, currentPath)
      ? currentPath
      : schema.path && isOwnedAvatarPath(userId, schema.path)
        ? schema.path
        : null;

  if (toRemove) {
    await client.storage.from(STUDENT_AVATAR_BUCKET).remove([toRemove]);
  }

  return { status: "ok", avatarPath: null, avatarUrl: null };
}

export function newAvatarObjectId() {
  return randomUUID();
}
