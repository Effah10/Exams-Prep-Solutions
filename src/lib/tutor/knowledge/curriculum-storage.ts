import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { TUTOR_CURRICULUM_BUCKET } from "@/lib/tutor/knowledge/limits.ts";
import type { CurriculumStore } from "@/lib/tutor/knowledge/curriculum-commit.ts";

export function tutorCurriculumObjectStore(): CurriculumStore {
  const admin = createSupabaseAdminClient();
  const bucket = admin.storage.from(TUTOR_CURRICULUM_BUCKET);
  return {
    async get(path) {
      const { data, error } = await bucket.download(path);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async put(path, bytes) {
      const { error } = await bucket.upload(path, bytes, { contentType: "application/pdf", upsert: false });
      if (!error) return "stored";
      if (/already exists|duplicate|resource exists/i.test(error.message)) return "exists";
      return "failed";
    },
    async remove(path) {
      const { error } = await bucket.remove([path]);
      return !error;
    },
    async sign(path) {
      const { data, error } = await bucket.createSignedUploadUrl(path);
      if (error || !data?.token) return null;
      return { token: data.token };
    },
  };
}
