import { classifyAuthFailure } from "@/lib/auth/classify-error";

export function getAuthErrorMessage(error: { message?: string; code?: string } | null | undefined) {
  return classifyAuthFailure(error);
}
