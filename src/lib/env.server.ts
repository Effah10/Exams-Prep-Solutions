import "server-only";

import { z } from "zod";

import { getPublicEnv, type PublicEnv } from "@/lib/env";

const serverEnvSchema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z
    .string()
    .min(1, "SUPABASE_SERVICE_ROLE_KEY is required")
    .refine(
      (value) => !value.startsWith("NEXT_PUBLIC_"),
      "SUPABASE_SERVICE_ROLE_KEY must remain a server-only secret",
    ),
});

export type ServerEnv = PublicEnv & z.infer<typeof serverEnvSchema>;

let cachedServerEnv: ServerEnv | undefined;

export function getServerEnv(): ServerEnv {
  cachedServerEnv ??= {
    ...getPublicEnv(),
    ...serverEnvSchema.parse({
      SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    }),
  };

  return cachedServerEnv;
}
