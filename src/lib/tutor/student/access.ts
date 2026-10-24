/**
 * Student tutor pilot gate. Off unless the server flag or allowlist says otherwise.
 * Country, curriculum, level and language come only from explicit server configuration
 * that matches the student's saved country. Nothing here fills in Ghana or another scope.
 */

import { isCountryCode } from "../../constants/countries.ts";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LANGUAGE_OPTIONS, TUTOR_LEVEL_OPTIONS } from "../knowledge/scope-options.ts";
import type { TutorKnowledgeDocument } from "../knowledge/types.ts";

export type StudentTutorPilotMode = "off" | "allowlist" | "on";

export type StudentTutorScope = {
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
};

export type StudentTutorBlock =
  | "pilot_off"
  | "not_included"
  | "inactive"
  | "not_entitled"
  | "scope_unconfigured"
  | "country_unavailable";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseStudentTutorPilot(env: Record<string, string | undefined>): {
  mode: StudentTutorPilotMode;
  allowlist: ReadonlySet<string>;
} {
  const raw = (env.STUDENT_TUTOR_PILOT ?? "").trim().toLowerCase();
  const mode: StudentTutorPilotMode = raw === "on" || raw === "allowlist" ? raw : "off";
  const allowlist = new Set(
    (env.STUDENT_TUTOR_ALLOWLIST ?? "")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter((item) => UUID.test(item)),
  );
  return { mode, allowlist };
}

export function studentTutorPilotAllows(
  pilot: { mode: StudentTutorPilotMode; allowlist: ReadonlySet<string> },
  studentId: string,
) {
  if (pilot.mode === "on") return true;
  if (pilot.mode === "allowlist") return pilot.allowlist.has(studentId.trim().toLowerCase());
  return false;
}

function listed(value: string, options: readonly { value: string }[]) {
  return options.some((option) => option.value === value);
}

/** Explicit scope only. A missing setting or a different country is not replaced. */
export function resolveStudentTutorScope(
  env: Record<string, string | undefined>,
  studentCountryCode: string,
): { ok: true; scope: StudentTutorScope } | { ok: false; reason: "scope_unconfigured" | "country_unavailable" } {
  const countryCode = (env.STUDENT_TUTOR_COUNTRY ?? "").trim().toUpperCase();
  const curriculumCode = (env.STUDENT_TUTOR_CURRICULUM ?? "").trim().toLowerCase();
  const levelCode = (env.STUDENT_TUTOR_LEVEL ?? "").trim().toLowerCase();
  const languageCode = (env.STUDENT_TUTOR_LANGUAGE ?? "").trim().toLowerCase();
  if (
    !isCountryCode(countryCode) ||
    !listed(curriculumCode, TUTOR_CURRICULUM_OPTIONS) ||
    !listed(levelCode, TUTOR_LEVEL_OPTIONS) ||
    !listed(languageCode, TUTOR_LANGUAGE_OPTIONS)
  ) {
    return { ok: false, reason: "scope_unconfigured" };
  }
  if (studentCountryCode.trim().toUpperCase() !== countryCode) {
    return { ok: false, reason: "country_unavailable" };
  }
  return { ok: true, scope: { countryCode, curriculumCode, levelCode, languageCode } };
}

export function decideStudentTutorAccess(input: {
  env: Record<string, string | undefined>;
  studentId: string;
  isActive: boolean;
  entitled: boolean;
  countryCode: string;
}): { ok: true; mode: "allowlist" | "on"; scope: StudentTutorScope } | { ok: false; reason: StudentTutorBlock } {
  if (!input.isActive) return { ok: false, reason: "inactive" };
  const pilot = parseStudentTutorPilot(input.env);
  if (!studentTutorPilotAllows(pilot, input.studentId)) {
    if (!input.entitled) return { ok: false, reason: "not_entitled" };
    return { ok: false, reason: pilot.mode === "off" ? "pilot_off" : "not_included" };
  }
  if (!input.entitled) return { ok: false, reason: "not_entitled" };
  const scope = resolveStudentTutorScope(input.env, input.countryCode);
  if (!scope.ok) return { ok: false, reason: scope.reason };
  if (pilot.mode === "off") return { ok: false, reason: "pilot_off" };
  return { ok: true, mode: pilot.mode, scope: scope.scope };
}

const SYNTHETIC_TITLE = "synthetic plant teaching note";
const SYNTHETIC_MARKERS = ["SYNTHETIC TEST FIXTURE", "SYNTHETIC_TEACHING"];

/** The hosted plant note is a test fixture. A general launch must not teach from it. */
export function isSyntheticTutorFixture(document: Pick<TutorKnowledgeDocument, "documentTitle" | "bodyText" | "provenanceLabel">) {
  if (document.documentTitle.trim().toLowerCase() === SYNTHETIC_TITLE) return true;
  const haystack = `${document.bodyText}\n${document.provenanceLabel}`;
  return SYNTHETIC_MARKERS.some((marker) => haystack.includes(marker));
}

export function documentsForStudentPilot(
  documents: readonly TutorKnowledgeDocument[],
  mode: "allowlist" | "on",
) {
  if (mode === "allowlist") return documents;
  return documents.filter((document) => !isSyntheticTutorFixture(document));
}
