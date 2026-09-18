import "server-only";

import { createHash } from "node:crypto";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const WINDOW_SECONDS = 60 * 60;
const IP_LIMIT = 5;
const EMAIL_LIMIT = 3;

export function hashRateLimitKey(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function consumeContactRateLimit(keys: string[]) {
  const admin = createSupabaseAdminClient();

  for (const key of keys) {
    const { data, error } = await admin.rpc("consume_contact_enquiry_rate_limit", {
      p_key_hash: hashRateLimitKey(key),
      p_limit: key.startsWith("email:") ? EMAIL_LIMIT : IP_LIMIT,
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
