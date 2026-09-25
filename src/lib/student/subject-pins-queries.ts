import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  isKnownCatalogueSlug,
  mapPinRpcError,
  normalizeCatalogueSlug,
  type PinActionResult,
} from "@/lib/student/subject-pins";

function logPinEvent(
  event: string,
  details: Record<string, string | number | boolean | null | undefined>,
) {
  console.info(
    JSON.stringify({
      source: "student-pins",
      event,
      ...details,
    }),
  );
}

function asSlugArray(data: unknown): string[] {
  return Array.isArray(data)
    ? data.filter((value): value is string => typeof value === "string")
    : [];
}

export async function loadPinnedSubjectSlugs(): Promise<
  { status: "ok"; slugs: string[] } | { status: "error"; code: string }
> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_list_pinned_subjects");
    if (error) {
      const code = mapPinRpcError(error);
      logPinEvent("list_failed", {
        code,
        postgresCode: error.code ?? null,
        message: (error.message ?? "").slice(0, 180),
      });
      return { status: "error", code };
    }
    return { status: "ok", slugs: asSlugArray(data) };
  } catch (err) {
    logPinEvent("list_exception", {
      message: err instanceof Error ? err.message.slice(0, 180) : "unknown",
    });
    return { status: "error", code: "save_failed" };
  }
}

export async function pinSubjectSlug(rawSlug: string): Promise<PinActionResult> {
  const slug = normalizeCatalogueSlug(rawSlug);
  if (!isKnownCatalogueSlug(slug)) {
    logPinEvent("pin_rejected_client", { slug, reason: "invalid_slug" });
    return { status: "error", code: "invalid_slug" };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_pin_subject", { p_slug: slug });
    if (error) {
      const code = mapPinRpcError(error);
      logPinEvent("pin_failed", {
        slug,
        code,
        postgresCode: error.code ?? null,
        message: (error.message ?? "").slice(0, 180),
      });
      return { status: "error", code };
    }
    const slugs = asSlugArray(data);
    logPinEvent("pin_ok", { slug, count: slugs.length });
    return { status: "ok", slugs };
  } catch (err) {
    logPinEvent("pin_exception", {
      slug,
      message: err instanceof Error ? err.message.slice(0, 180) : "unknown",
    });
    return { status: "error", code: "save_failed" };
  }
}

export async function unpinSubjectSlug(rawSlug: string): Promise<PinActionResult> {
  const slug = normalizeCatalogueSlug(rawSlug);
  if (!isKnownCatalogueSlug(slug)) {
    logPinEvent("unpin_rejected_client", { slug, reason: "invalid_slug" });
    return { status: "error", code: "invalid_slug" };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("student_unpin_subject", { p_slug: slug });
    if (error) {
      const code = mapPinRpcError(error);
      logPinEvent("unpin_failed", {
        slug,
        code,
        postgresCode: error.code ?? null,
        message: (error.message ?? "").slice(0, 180),
      });
      return { status: "error", code };
    }
    const slugs = asSlugArray(data);
    logPinEvent("unpin_ok", { slug, count: slugs.length });
    return { status: "ok", slugs };
  } catch (err) {
    logPinEvent("unpin_exception", {
      slug,
      message: err instanceof Error ? err.message.slice(0, 180) : "unknown",
    });
    return { status: "error", code: "save_failed" };
  }
}
