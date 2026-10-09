import "server-only";

import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { STUDENT_PAGE_SIZE, type AdminStudentFilters } from "@/lib/admin/student-directory";
import { STUDENT_AVATAR_BUCKET, STUDENT_AVATAR_SIGNED_TTL_SECONDS, isOwnedAvatarPath } from "@/lib/student/avatar/constants";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type StudentAccess = {
  entitled:boolean; subscriptionId:string|null; planId:string|null; planName:string|null; planSlug:string|null;
  status:string|null; source:string|null; startsAt:string|null; expiresAt:string|null; cancelledAt:string|null;
  providerManaged:boolean; manual:boolean;
};
export type AdminStudentSummary={id:string;fullName:string;email:string|null;countryCode:string;candidateType?:string|null;avatarPath?:string|null;avatarUrl?:string|null;isActive:boolean;createdAt:string;access:StudentAccess};
export type AccessPlan={id:string;name:string;slug:string;billingInterval:string;currency:string;price:number};
export type SubscriptionHistory={id:string;planId:string;planName:string;planSlug:string;status:string;source:string;startsAt:string;expiresAt:string;cancelledAt:string|null;createdAt:string};
export type AdminStudentDetail={student:{id:string;fullName:string;email:string|null;countryCode:string;candidateType:string|null;schoolName:string|null;isActive:boolean;createdAt:string};access:StudentAccess;history:SubscriptionHistory[];plans:AccessPlan[];canManage:boolean};

export { parseStudentFilters, type AdminStudentFilters } from "@/lib/admin/student-directory";

export async function loadAdminStudents(search="") {
  const s=await createSupabaseServerClient();const {data,error}=await s.rpc("admin_students_directory",{p_search:search||null,p_limit:100});return error||!Array.isArray(data)?{ok:false as const}:{ok:true as const,data:data as AdminStudentSummary[]};
}

export type AdminStudentDirectory = {
  items: AdminStudentSummary[];
  total: number;
  limit: number;
  page: number;
  pageCount: number;
  countries: string[];
  candidateTypes: string[];
  filtersAvailable: boolean;
};

/**
 * Signs avatar objects in one batch with the service role. Callers must already have
 * passed the students.view gate; only paths inside the student's own folder are signed.
 */
async function signStudentAvatars(rows: { id: string; avatarPath?: string | null }[]): Promise<Map<string, string>> {
  const owned = rows.filter((row) => isOwnedAvatarPath(row.id, row.avatarPath));
  const urls = new Map<string, string>();
  if (owned.length === 0) return urls;
  try {
    const { data, error } = await createSupabaseAdminClient()
      .storage.from(STUDENT_AVATAR_BUCKET)
      .createSignedUrls(owned.map((row) => row.avatarPath as string), STUDENT_AVATAR_SIGNED_TTL_SECONDS);
    if (error || !data) return urls;
    data.forEach((entry, index) => {
      if (entry.signedUrl && !entry.error) urls.set(owned[index].id, entry.signedUrl);
    });
  } catch {
    // Avatars are decorative here; initials are shown instead.
  }
  return urls;
}

function isMissingFunction(error: { code?: string | null }) {
  return error.code === "PGRST202" || error.code === "42883";
}

type DirectoryPayload = { items: AdminStudentSummary[]; total?: number; countries?: unknown; candidateTypes?: unknown };

export async function loadAdminStudentDirectory(
  filters: AdminStudentFilters,
): Promise<{ ok: true; data: AdminStudentDirectory } | { ok: false }> {
  const s = await createSupabaseServerClient();
  const fetchPage = (page: number) =>
    s.rpc("admin_students_directory_filtered", {
      p_search: filters.q || null,
      p_access: filters.access,
      p_candidate: filters.candidate || null,
      p_country: filters.country || null,
      p_status: filters.status,
      p_limit: STUDENT_PAGE_SIZE,
      p_offset: (page - 1) * STUDENT_PAGE_SIZE,
    });
  const valid = (value: unknown): value is DirectoryPayload =>
    Boolean(value && typeof value === "object" && Array.isArray((value as { items?: unknown }).items));

  let page = filters.page;
  let { data, error } = await fetchPage(page);
  if (error && isMissingFunction(error)) {
    const legacy = await loadAdminStudents(filters.q);
    if (!legacy.ok) return { ok: false };
    return {
      ok: true,
      data: { items: legacy.data, total: legacy.data.length, limit: 100, page: 1, pageCount: 1, countries: [], candidateTypes: [], filtersAvailable: false },
    };
  }
  if (error || !valid(data)) return { ok: false };
  const firstTotal = typeof data.total === "number" ? data.total : 0;
  if (data.items.length === 0 && firstTotal > 0 && page > 1) {
    // A stale or hand-edited page number past the end shows the last real page.
    page = Math.ceil(firstTotal / STUDENT_PAGE_SIZE);
    ({ data, error } = await fetchPage(page));
    if (error || !valid(data)) return { ok: false };
  }
  const raw = data;
  const total = typeof raw.total === "number" ? raw.total : raw.items.length;
  const avatars = await signStudentAvatars(raw.items);
  return {
    ok: true,
    data: {
      items: raw.items.map((item) => ({ ...item, avatarUrl: avatars.get(item.id) ?? null })),
      total,
      limit: STUDENT_PAGE_SIZE,
      page,
      pageCount: Math.max(1, Math.ceil(total / STUDENT_PAGE_SIZE)),
      countries: Array.isArray(raw.countries) ? raw.countries.filter((c): c is string => typeof c === "string") : [],
      candidateTypes: Array.isArray(raw.candidateTypes) ? raw.candidateTypes.filter((c): c is string => typeof c === "string") : [],
      filtersAvailable: true,
    },
  };
}

export type AdminStudentDeletionBlockers = {
  attempts: number;
  subscriptions: number;
  payments: number;
  supportTickets: number;
  supportReplies: number;
  aiUsage: number;
  accessChanges: number;
};
export type AdminStudentRecord = {
  phone: string | null;
  avatarUrl: string | null;
  updatedAt: string | null;
  lastSignInAt: string | null;
  emailConfirmedAt: string | null;
  learning: { total: number; inProgress: number; completed: number; learn: number; pastPaper: number; mock: number };
  canEdit: boolean;
  canDelete: boolean;
  deletionBlockers: AdminStudentDeletionBlockers | null;
};

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const str = (value: unknown) => (typeof value === "string" && value ? value : null);

/** Null when the record summary is unavailable (for example before migration 039 is applied). */
export async function loadAdminStudentRecord(studentId: string): Promise<AdminStudentRecord | null> {
  try {
    const s = await createSupabaseServerClient();
    const { data, error } = await s.rpc("admin_student_record", { p_student_id: studentId });
    if (error || !data || typeof data !== "object") return null;
    const raw = data as Record<string, unknown>;
    const learning = (raw.learning ?? {}) as Record<string, unknown>;
    const blockers = raw.deletionBlockers && typeof raw.deletionBlockers === "object" ? (raw.deletionBlockers as Record<string, unknown>) : null;
    const avatars = await signStudentAvatars([{ id: studentId, avatarPath: str(raw.avatarPath) }]);
    return {
      phone: str(raw.phone),
      avatarUrl: avatars.get(studentId) ?? null,
      updatedAt: str(raw.updatedAt),
      lastSignInAt: str(raw.lastSignInAt),
      emailConfirmedAt: str(raw.emailConfirmedAt),
      learning: {
        total: num(learning.total),
        inProgress: num(learning.inProgress),
        completed: num(learning.completed),
        learn: num(learning.learn),
        pastPaper: num(learning.pastPaper),
        mock: num(learning.mock),
      },
      canEdit: raw.canEdit === true,
      canDelete: raw.canDelete === true,
      deletionBlockers: blockers
        ? {
            attempts: num(blockers.attempts),
            subscriptions: num(blockers.subscriptions),
            payments: num(blockers.payments),
            supportTickets: num(blockers.supportTickets),
            supportReplies: num(blockers.supportReplies),
            aiUsage: num(blockers.aiUsage),
            accessChanges: num(blockers.accessChanges),
          }
        : null,
    };
  } catch {
    return null;
  }
}

export async function loadAdminStudent(studentId:string){
  const s=await createSupabaseServerClient();const {data,error}=await s.rpc("admin_student_access",{p_student_id:studentId});
  return error||!data||typeof data!=="object"?{ok:false as const}:{ok:true as const,data:data as AdminStudentDetail};
}

export type AdminStudentProfileExtra = { phone: string | null | undefined };
export type AdminLearningAttempt = {
  id: string;
  subjectName: string;
  mode: "learn" | "past_paper" | "mock";
  status: string;
  at: string;
  percentage: number | null;
};
export type AdminStudentLearning =
  | { status: "ok"; total: number; inProgress: number; completed: number; recent: AdminLearningAttempt[] }
  | { status: "unavailable" };
export type AdminStudentTicket = { id: string; reference: string; subject: string; status: string; updatedAt: string };
export type AdminStudentSupport =
  | { status: "hidden" | "unavailable" }
  | { status: "ok"; openCount: number; tickets: AdminStudentTicket[] };

export async function loadAdminStudentProfile(studentId: string): Promise<AdminStudentProfileExtra> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("profiles").select("phone").eq("id", studentId).eq("role", "student").maybeSingle();
    if (error) return { phone: undefined };
    return { phone: data?.phone ? String(data.phone) : null };
  } catch {
    return { phone: undefined };
  }
}

function learningMode(value: unknown): AdminLearningAttempt["mode"] {
  if (value === "past_paper" || value === "mock") return value;
  return "learn";
}

export async function loadAdminStudentLearning(studentId: string): Promise<AdminStudentLearning> {
  try {
    const supabase = await createSupabaseServerClient();
    const [total, inProgress, completed, recent] = await Promise.all([
      supabase.from("exam_attempts").select("id", { count: "exact", head: true }).eq("student_id", studentId),
      supabase.from("exam_attempts").select("id", { count: "exact", head: true }).eq("student_id", studentId).eq("status", "in_progress"),
      supabase.from("exam_attempts").select("id", { count: "exact", head: true }).eq("student_id", studentId).in("status", ["submitted", "auto_submitted"]),
      supabase.from("exam_attempts").select("id, learning_mode, status, started_at, submitted_at, percentage, subjects(name)").eq("student_id", studentId).order("started_at", { ascending: false }).limit(5),
    ]);
    if (total.error || inProgress.error || completed.error || recent.error) return { status: "unavailable" };
    return {
      status: "ok",
      total: total.count ?? 0,
      inProgress: inProgress.count ?? 0,
      completed: completed.count ?? 0,
      recent: (recent.data ?? []).map((row) => {
        const subjectRelation = row.subjects;
        const subjectName = Array.isArray(subjectRelation)
          ? subjectRelation[0]?.name
          : subjectRelation && typeof subjectRelation === "object" && "name" in subjectRelation
            ? String((subjectRelation as { name?: string }).name ?? "")
            : "";
        return {
          id: row.id,
          subjectName: subjectName || "Subject",
          mode: learningMode(row.learning_mode),
          status: String(row.status),
          at: String(row.submitted_at ?? row.started_at),
          percentage: typeof row.percentage === "number" ? row.percentage : null,
        };
      }),
    };
  } catch {
    return { status: "unavailable" };
  }
}

export async function loadAdminStudentSupport(studentId: string): Promise<AdminStudentSupport> {
  const context = await getAdminContext();
  if (context.state !== "ok" || !hasAdminPermission(context.access, "support.view")) return { status: "hidden" };
  try {
    const supabase = await createSupabaseServerClient();
    const [openTickets, recent] = await Promise.all([
      supabase.from("support_tickets").select("id", { count: "exact", head: true }).eq("student_id", studentId).in("status", ["open", "in_progress", "waiting"]),
      supabase.from("support_tickets").select("id, reference, subject, status, updated_at").eq("student_id", studentId).order("updated_at", { ascending: false }).limit(5),
    ]);
    if (openTickets.error || recent.error) return { status: "unavailable" };
    return {
      status: "ok",
      openCount: openTickets.count ?? 0,
      tickets: (recent.data ?? []).map((row) => ({
        id: String(row.id),
        reference: String(row.reference),
        subject: String(row.subject),
        status: String(row.status),
        updatedAt: String(row.updated_at),
      })),
    };
  } catch {
    return { status: "unavailable" };
  }
}
