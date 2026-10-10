import type { SupabaseClient } from "@supabase/supabase-js";

import { mapStudentManagementError, type StudentManagementError } from "./student-management-errors.ts";
import { STUDENT_AVATAR_BUCKET, isOwnedAvatarPath } from "../student/avatar/constants.ts";

export type DeletionDiagnostic = {
  code: string | null;
  message: string;
  details: string | null;
  hint: string | null;
};

export type StudentDeletionResult =
  | { ok: true; changed: boolean; storageCleanup: "none" | "removed" | "failed"; storageMessage: string | null }
  | {
      ok: false;
      error: StudentManagementError;
      diagnostic: DeletionDiagnostic | null;
      recovery?: "released" | "pending";
      recoveryDiagnostic?: DeletionDiagnostic | null;
    };

type RpcFailure = {
  code?: string | null;
  message: string;
  details?: string | null;
  hint?: string | null;
};

type RpcCall = {
  data: unknown;
  error: RpcFailure | null;
};

type AuthFailure = {
  message: string;
  code?: string | null;
  status?: number;
};

// Auth Admin deleteUser and Storage remove are HTTP calls. Neither function
// runs inside the database transaction that wrote the audit rows.
export async function runStudentDeletion(input: {
  studentId: string;
  admin: SupabaseClient;
  operationId: string;
  prepare: () => Promise<RpcCall>;
  recover: (attempt: number, diagnostic: DeletionDiagnostic) => Promise<RpcCall>;
  markUncertain: (attempt: number, diagnostic: DeletionDiagnostic) => Promise<RpcCall>;
  finish: (attempt: number) => Promise<RpcCall>;
}): Promise<StudentDeletionResult> {
  const prepared = await input.prepare();
  if (prepared.error) return rpcFailure(prepared.error);

  const preparedPath = readAvatar(prepared.data);
  const state = readPreparedState(prepared.data);
  if (!state) return coordinatorFailure("Deletion preparation returned an invalid coordinator state.");
  if (state.phase === "completed") {
    return cleanup(input.admin, input.studentId, preparedPath, null, false);
  }
  if (state.phase === "finishing") {
    if (state.operationId !== input.operationId) return coordinatorFailure("Deletion completion ownership did not match this operation.");
    return commitDeletion(input, preparedPath, state.attempt);
  }
  if (!state.ownsAuth) {
    return { ok: false, error: "deletion_pending", diagnostic: null, recovery: "pending" };
  }
  if (state.operationId !== input.operationId) return coordinatorFailure("Auth deletion ownership did not match this operation.");

  const removed = await deleteAuthUser(input.admin, input.studentId);
  if (!removed.ok) {
    const recovery = removed.ambiguous
      ? await input.markUncertain(state.attempt, removed.diagnostic)
      : await input.recover(state.attempt, removed.diagnostic);
    return {
      ok: false,
      error: "failed",
      diagnostic: removed.diagnostic,
      recovery: removed.ambiguous || recovery.error ? "pending" : "released",
      recoveryDiagnostic: recovery.error ? rpcDiagnostic(recovery.error) : null,
    };
  }

  return commitDeletion(input, preparedPath, state.attempt);
}

async function commitDeletion(
  input: { studentId: string; admin: SupabaseClient; finish: (attempt: number) => Promise<RpcCall> },
  preparedPath: string | null,
  attempt: number,
): Promise<StudentDeletionResult> {
  const finished = await input.finish(attempt);
  if (finished.error) {
    if (isNotFound(finished.error) || isStillPresent(finished.error)) return rpcFailure(finished.error);
    return { ok: false, error: "audit_pending", diagnostic: rpcDiagnostic(finished.error) };
  }
  return cleanup(input.admin, input.studentId, preparedPath, readAvatar(finished.data), readRecorded(finished.data));
}

async function cleanup(
  admin: SupabaseClient,
  studentId: string,
  preparedPath: string | null,
  finishedPath: string | null,
  recorded: boolean,
): Promise<StudentDeletionResult> {
  const storage = await removeOwnedAvatars(admin, studentId, [preparedPath, finishedPath]);
  return {
    ok: true,
    changed: recorded,
    storageCleanup: storage.status,
    storageMessage: storage.message,
  };
}

async function deleteAuthUser(
  admin: SupabaseClient,
  studentId: string,
): Promise<{ ok: true } | { ok: false; ambiguous: boolean; diagnostic: DeletionDiagnostic }> {
  try {
    const { error } = await admin.auth.admin.deleteUser(studentId, false);
    if (!error) return { ok: true };
    if (isUserMissing(error)) return { ok: true };
    return { ok: false, ambiguous: isAmbiguousAuthFailure(error), diagnostic: authDiagnostic(error) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Auth request failed";
    return {
      ok: false,
      ambiguous: true,
      diagnostic: { code: null, message: message.slice(0, 800), details: null, hint: null },
    };
  }
}

async function removeOwnedAvatars(
  admin: SupabaseClient,
  studentId: string,
  paths: Array<string | null>,
): Promise<{ status: "none" | "removed" | "failed"; message: string | null }> {
  const unique = [...new Set(paths.filter((path): path is string => Boolean(path)))];
  if (unique.length === 0) return { status: "none", message: null };

  let removed = false;
  let failure: string | null = null;
  for (const path of unique) {
    if (!isOwnedAvatarPath(studentId, path)) {
      failure = failure ?? "The stored photo path is not in this student's folder, so it was not sent to Storage.";
      continue;
    }
    const result = await removeAvatar(admin, path);
    if (result.ok) removed = true;
    else failure = failure ?? result.message;
  }
  if (failure) return { status: "failed", message: failure.slice(0, 800) };
  return { status: removed ? "removed" : "none", message: null };
}

async function removeAvatar(admin: SupabaseClient, path: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const { error } = await admin.storage.from(STUDENT_AVATAR_BUCKET).remove([path]);
    if (!error) return { ok: true };
    return { ok: false, message: error.message };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Storage request failed" };
  }
}

function rpcFailure(error: RpcFailure): StudentDeletionResult {
  return { ok: false, error: mapStudentManagementError(error), diagnostic: rpcDiagnostic(error) };
}

function coordinatorFailure(message: string): StudentDeletionResult {
  return { ok: false, error: "failed", diagnostic: { code: null, message, details: null, hint: null } };
}

function rpcDiagnostic(error: RpcFailure): DeletionDiagnostic {
  return {
    code: error.code ?? null,
    message: error.message.slice(0, 800),
    details: error.details ?? null,
    hint: error.hint ?? null,
  };
}

function authDiagnostic(error: AuthFailure): DeletionDiagnostic {
  return {
    code: error.code ?? null,
    message: error.message.slice(0, 800),
    details: typeof error.status === "number" ? `HTTP ${error.status}` : null,
    hint: null,
  };
}

function isNotFound(error: RpcFailure) {
  return error.code === "P0002" || error.message.includes("ADMIN_STUDENT_NOT_FOUND");
}

function isStillPresent(error: RpcFailure) {
  return error.message.includes("STUDENT_DELETE_STILL_PRESENT");
}

function isUserMissing(error: AuthFailure) {
  return error.status === 404 || error.code === "user_not_found" || error.message.toLowerCase().includes("user not found");
}

function isAmbiguousAuthFailure(error: AuthFailure) {
  const status = typeof error.status === "number" ? error.status : null;
  if (status === null || status === 0 || [408, 425, 499, 502, 503, 504].includes(status)) return true;
  return /timeout|timed out|network|connection|fetch failed|socket|econn|aborted/i.test(error.message);
}

function readPreparedState(data: unknown): {
  phase: "pending" | "finishing" | "completed";
  ownsAuth: boolean;
  attempt: number;
  operationId: string;
} | null {
  const record = asRecord(data);
  const phase = record?.phase;
  const attempt = record?.attempt;
  const operationId = record?.operationId;
  if (phase !== "pending" && phase !== "finishing" && phase !== "completed") return null;
  if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1) return null;
  if (typeof operationId !== "string") return null;
  return { phase, ownsAuth: record?.ownsAuth === true, attempt, operationId };
}

function readAvatar(data: unknown): string | null {
  const record = asRecord(data);
  const value = record?.avatarPath;
  return typeof value === "string" ? value : null;
}

function readRecorded(data: unknown) {
  const record = asRecord(data);
  return record?.recorded !== false;
}

function asRecord(data: unknown): Record<string, unknown> | null {
  if (typeof data === "string") {
    try {
      return asRecord(JSON.parse(data));
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  return data as Record<string, unknown>;
}
