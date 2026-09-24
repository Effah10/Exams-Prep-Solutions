import "server-only";

import { createHash } from "node:crypto";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const WINDOW_SECONDS = 60 * 60;
const CREATE_LIMIT = 5;
const REPLY_LIMIT = 20;

export function hashSupportRateLimitKey(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function consumeSupportTicketRateLimit(keys: string[]) {
  const admin = createSupabaseAdminClient();

  for (const key of keys) {
    const limit = key.startsWith("reply:") ? REPLY_LIMIT : CREATE_LIMIT;
    const { data, error } = await admin.rpc("consume_support_ticket_rate_limit", {
      p_key_hash: hashSupportRateLimitKey(key),
      p_limit: limit,
      p_window_seconds: WINDOW_SECONDS,
    });

    if (error) {
      throw error;
    }

    if (data === false) {
      return false;
    }
  }

  return true;
}
