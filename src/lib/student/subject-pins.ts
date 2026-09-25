import { GHANA_WASSCE_CATALOGUE, type GhanaWassceSlug } from "../content/ghana-wassce-catalogue.ts";

/** Maximum subjects a student may pin on the dashboard. */
export const STUDENT_PIN_LIMIT = 6;

const KNOWN_SLUGS = new Set<string>(GHANA_WASSCE_CATALOGUE.map((entry) => entry.slug));

export function isKnownCatalogueSlug(slug: string): slug is GhanaWassceSlug {
  return KNOWN_SLUGS.has(slug);
}

export function normalizeCatalogueSlug(raw: string): string {
  return raw.trim().toLowerCase();
}

export type PinErrorCode =
  | "invalid_slug"
  | "limit"
  | "forbidden"
  | "unavailable"
  | "save_failed";

export type PinActionResult =
  | { status: "ok"; slugs: string[] }
  | { status: "error"; code: PinErrorCode };

/** True when PostgREST / Postgres reports the pin RPCs or table are missing. */
export function isPinsSchemaMissing(error: { message?: string | null; code?: string | null }): boolean {
  const code = error.code ?? "";
  const message = error.message ?? "";
  const haystack = `${code} ${message}`;
  const mentionsPins =
    /student_pin_subject|student_unpin_subject|student_list_pinned_subjects|student_subject_pins/i.test(
      haystack,
    );
  const missing =
    /PGRST202|PGRST204|42883|42P01|Could not find the function|Could not find the table|does not exist|schema cache/i.test(
      haystack,
    );
  return mentionsPins && missing;
}

export function mapPinRpcError(error: {
  message?: string | null;
  code?: string | null;
}): PinErrorCode {
  const message = error.message ?? "";
  if (isPinsSchemaMissing(error)) {
    return "unavailable";
  }
  if (message.includes("PIN_LIMIT")) {
    return "limit";
  }
  if (message.includes("PIN_INVALID_SLUG")) {
    return "invalid_slug";
  }
  if (message.includes("PIN_FORBIDDEN")) {
    return "forbidden";
  }
  return "save_failed";
}
