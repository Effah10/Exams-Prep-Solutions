/**
 * Trusted external domain policy for Stage B2.
 * Examination authorities substantiate exam rules; curriculum hosts do not.
 */

/** Bumped when fetch/period evidence rules change so obsolete empty caches are not reused. */
export const TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION = "gh-waec-v2";

export type TutorExternalDomainRole = "exam_authority" | "curriculum";

export type TutorTrustedHost = {
  host: string;
  role: TutorExternalDomainRole;
  /** Allow any subdomain under this registrable host. */
  includeSubdomains: boolean;
};

/**
 * Confirmed Ghana examination hosts (WAEC Ghana).
 * Curriculum hosts are listed separately and must not support marking/exam-rule answers.
 */
export const TUTOR_GH_EXAM_AUTHORITY_HOSTS: readonly TutorTrustedHost[] = [
  { host: "waecgh.org", role: "exam_authority", includeSubdomains: true },
  { host: "ghana.waecdirect.org", role: "exam_authority", includeSubdomains: false },
];

/** NaCCA — curriculum/assessment standards only. Never used to substantiate WAEC marking rules. */
export const TUTOR_GH_CURRICULUM_HOSTS: readonly TutorTrustedHost[] = [
  { host: "nacca.gov.gh", role: "curriculum", includeSubdomains: true },
];

export const TUTOR_GH_TRUSTED_HOSTS: readonly TutorTrustedHost[] = [
  ...TUTOR_GH_EXAM_AUTHORITY_HOSTS,
  ...TUTOR_GH_CURRICULUM_HOSTS,
];

function normalizeHost(host: string) {
  return host.trim().toLocaleLowerCase("en").replace(/\.$/, "");
}

export function hostMatchesTrusted(host: string, allowed: readonly TutorTrustedHost[]): TutorTrustedHost | null {
  const normalized = normalizeHost(host);
  for (const entry of allowed) {
    const base = normalizeHost(entry.host);
    if (normalized === base) return entry;
    if (entry.includeSubdomains && normalized.endsWith(`.${base}`)) return entry;
  }
  return null;
}

/** Hosts that may substantiate examination rules / marking / prescribed-text policy answers. */
export function examAuthorityHostsForCountry(countryCode: string): readonly TutorTrustedHost[] {
  if (countryCode.trim().toUpperCase() === "GH") return TUTOR_GH_EXAM_AUTHORITY_HOSTS;
  return [];
}

export function isExamAuthorityUrl(url: string, countryCode: string): boolean {
  try {
    const host = new URL(url).hostname;
    return hostMatchesTrusted(host, examAuthorityHostsForCountry(countryCode))?.role === "exam_authority";
  } catch {
    return false;
  }
}

export function isCurriculumOnlyUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return hostMatchesTrusted(host, TUTOR_GH_CURRICULUM_HOSTS)?.role === "curriculum";
  } catch {
    return false;
  }
}
