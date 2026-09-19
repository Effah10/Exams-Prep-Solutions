import "server-only";

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

import { cookiesToCommit } from "@/lib/auth/portal-policy";
import { getPublicEnv } from "@/lib/env";

type StagedAuthCookie = {
  name: string;
  value: string;
  options: CookieOptions;
};

/**
 * Sign-in writes session cookies through setAll. Staging them keeps a rejected
 * portal login from landing in the browser, and leaves an unrelated existing
 * session plus NEXT_LOCALE untouched.
 */
export async function createStagedAuthClient() {
  const store = await cookies();
  const staged: StagedAuthCookie[] = [];
  const env = getPublicEnv();

  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(cookiesToSet, _headers) {
        cookiesToSet.forEach((cookie) => {
          staged.push(cookie);
        });
      },
    },
  });

  return {
    supabase,
    commit() {
      cookiesToCommit(staged).forEach((cookie) => {
        const match = staged.find((item) => item.name === cookie.name);
        store.set(cookie.name, cookie.value, match?.options);
      });
    },
    discard() {
      return cookiesToCommit(staged).map((cookie) => cookie.name);
    },
  };
}
