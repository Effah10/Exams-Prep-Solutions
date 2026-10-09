"use client";

import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CreditCard,
  Globe2,
  LifeBuoy,
  Mail,
  Pencil,
  Phone,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserCog,
  UserX,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { StudentAvatar } from "@/components/admin/students/student-avatar";
import {
  AccountStatusDialog,
  DeleteStudentDialog,
  EditProfileDialog,
  type ManagedStudent,
} from "@/components/admin/students/student-management-dialogs";
import { Dialog } from "@/components/ui/dialog";
import { displayCountryName } from "@/i18n/display";
import { manageStudentAccessAction, type StudentAccessActionResult } from "@/lib/admin/student-access-actions";
import type {
  AdminStudentDetail,
  AdminStudentLearning,
  AdminStudentProfileExtra,
  AdminStudentRecord,
  AdminStudentSupport,
} from "@/lib/admin/student-access";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/students/admin-students.module.css";

type Mode = "assign" | "extend" | "revoke";
type Manage = "edit" | "status" | "delete";
type TicketStatus = "open" | "in_progress" | "waiting" | "resolved" | "closed";

export function AdminStudentRecordView({
  detail,
  record,
  profile,
  learning,
  support,
}: {
  detail: AdminStudentDetail;
  record: AdminStudentRecord | null;
  profile: AdminStudentProfileExtra;
  learning: AdminStudentLearning;
  support: AdminStudentSupport;
}) {
  const t = useTranslations("admin.students");
  const tCandidate = useTranslations("student.candidate");
  const locale = useLocale();
  const f = useFormatter();
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [manage, setManage] = useState<Manage | null>(null);
  const [plan, setPlan] = useState(detail.access.planId ?? detail.plans[0]?.id ?? "");
  const [expiry, setExpiry] = useState(detail.access.expiresAt?.slice(0, 10) ?? "");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const open = (next: Mode) => {
    setMode(next);
    setPlan(detail.access.planId ?? detail.plans[0]?.id ?? "");
    setExpiry(detail.access.expiresAt?.slice(0, 10) ?? "");
    setReason("");
    setError(null);
  };

  const submit = () => {
    const action = mode;
    if (!action) return;
    start(async () => {
      const expires = action === "revoke" ? null : expiry ? `${expiry}T23:59:59.999Z` : null;
      const result: StudentAccessActionResult = await manageStudentAccessAction({
        studentId: detail.student.id,
        action,
        planId: action === "revoke" ? null : plan || null,
        expiresAt: expires,
        reason,
        requestId: crypto.randomUUID(),
      });
      if (!result.ok) {
        setError(t(`errors.${result.error}`));
        return;
      }
      setMode(null);
      setNotice(t(`success.${action}`));
      router.refresh();
    });
  };

  const finishManage = (message: string) => {
    setManage(null);
    setNotice(message);
    router.refresh();
  };

  const date = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : "—");
  const day = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium" }) : "—");
  const active = detail.access.entitled;
  const sourceKey = (value: string | null): "admin" | "payment" | "trial" | null =>
    value === "admin" || value === "payment" || value === "trial" ? value : null;
  const currentSource = sourceKey(detail.access.source);
  const candidate =
    detail.student.candidateType === "school" || detail.student.candidateType === "private" ? tCandidate(detail.student.candidateType) : null;
  const phone = record ? record.phone : profile.phone;
  const counts = record?.learning ?? (learning.status === "ok" ? { ...learning, learn: null, pastPaper: null, mock: null } : null);
  const canEdit = record?.canEdit === true;
  const canDelete = record?.canDelete === true;
  const accessAction: Mode | null = !detail.canManage ? null : detail.access.manual && active ? "extend" : !active ? "assign" : null;

  const student: ManagedStudent = {
    id: detail.student.id,
    fullName: detail.student.fullName,
    email: detail.student.email,
    phone: phone ?? null,
    countryCode: detail.student.countryCode,
    candidateType: detail.student.candidateType,
    schoolName: detail.student.schoolName,
    isActive: detail.student.isActive,
    avatarUrl: record?.avatarUrl ?? null,
  };

  const quickActions: ReactNode[] = [];
  if (canEdit) {
    quickActions.push(
      <QuickButton key="edit" icon={<Pencil size={16} />} label={t("manage.editProfile")} hint={t("manage.editProfileHint")} onClick={() => setManage("edit")} />,
    );
  }
  if (accessAction) {
    quickActions.push(
      <QuickButton
        key="access"
        icon={<CreditCard size={16} />}
        label={accessAction === "extend" ? t("extend") : t("manageAccess")}
        hint={accessAction === "extend" ? t("manage.extendHint") : t("manage.assignHint")}
        onClick={() => open(accessAction)}
      />,
    );
    if (accessAction === "extend") {
      quickActions.push(
        <QuickButton key="revoke" tone="warn" icon={<CreditCard size={16} />} label={t("revoke")} hint={t("manage.revokeHint")} onClick={() => open("revoke")} />,
      );
    }
  }
  if (support.status === "ok") {
    quickActions.push(
      <li key="support">
        <a className={styles.quickAction} href="#student-support">
          <span className={styles.quickIcon} aria-hidden="true">
            <LifeBuoy size={16} />
          </span>
          <span className={styles.quickText}>
            {t("manage.viewSupport")}
            <span className={styles.quickHint}>{t("supportOpen", { count: support.openCount })}</span>
          </span>
        </a>
      </li>,
    );
  }
  if (canEdit) {
    quickActions.push(
      <QuickButton
        key="status"
        tone={detail.student.isActive ? "warn" : undefined}
        icon={detail.student.isActive ? <UserX size={16} /> : <UserCheck size={16} />}
        label={detail.student.isActive ? t("manage.deactivate") : t("manage.reactivate")}
        hint={detail.student.isActive ? t("manage.deactivateHint") : t("manage.reactivateHint")}
        onClick={() => setManage("status")}
      />,
    );
  }
  if (canDelete) {
    quickActions.push(<li key="divider" className={styles.quickDivider} aria-hidden="true" />);
    quickActions.push(
      <QuickButton key="delete" tone="danger" icon={<Trash2 size={16} />} label={t("manage.delete")} hint={t("manage.deleteHint")} onClick={() => setManage("delete")} />,
    );
  }

  return (
    <div className={team.page}>
      <Link className={cn(team.ghost, styles.backLink)} href={adminRoutes.students}>
        <ArrowLeft aria-hidden="true" size={16} />
        {t("back")}
      </Link>

      <header className={cn(team.card, styles.hero)}>
        <StudentAvatar name={detail.student.fullName} url={record?.avatarUrl} large />
        <div className={styles.heroText}>
          <h1 className={styles.heroName}>{detail.student.fullName}</h1>
          <div className={styles.badgeRow}>
            {candidate ? <span className={cn(team.badge, styles.badgeNavy)}>{candidate}</span> : null}
            <span className={cn(team.badge, detail.student.isActive ? team.badgeActive : team.badgeSuspended)}>
              {detail.student.isActive ? t("accountBadgeActive") : t("accountBadgeInactive")}
            </span>
            <span className={cn(team.badge, active ? team.badgeActive : styles.badgeMuted)}>
              {active ? t("effectiveActive", { plan: detail.access.planName ?? t("unknownPlan") }) : t("effectiveInactive")}
            </span>
          </div>
          <ul className={styles.heroMeta}>
            <li>
              <Mail aria-hidden="true" size={15} />
              {detail.student.email ?? t("notProvided")}
            </li>
            <li>
              <Phone aria-hidden="true" size={15} />
              {phone === undefined ? t("phoneUnavailable") : phone ?? t("notProvided")}
            </li>
            <li>
              <Globe2 aria-hidden="true" size={15} />
              {displayCountryName(detail.student.countryCode, locale)}
            </li>
            <li>
              <CalendarDays aria-hidden="true" size={15} />
              {t("joinedOn", { date: day(detail.student.createdAt) })}
            </li>
          </ul>
        </div>
      </header>

      {notice ? (
        <p className={cn(team.status, team.statusOk)} role="status">
          {notice}
        </p>
      ) : null}
      {!detail.student.isActive ? <p className={cn(team.status, team.statusError)}>{t("manage.inactiveBanner")}</p> : null}

      <div className={styles.layout}>
        <div className={styles.column}>
          <Section icon={<UserCog size={17} />} title={t("studentInfo")}>
            <dl className={styles.facts}>
              <Fact label={t("fullName")}>{detail.student.fullName}</Fact>
              <Fact label={t("email")}>{detail.student.email ?? t("notProvided")}</Fact>
              <Fact label={t("phone")}>{phone === undefined ? t("phoneUnavailable") : phone ?? t("notProvided")}</Fact>
              <Fact label={t("country")}>{displayCountryName(detail.student.countryCode, locale)}</Fact>
              <Fact label={t("candidate")}>{candidate ?? t("notProvided")}</Fact>
              <Fact label={t("school")}>{detail.student.schoolName ?? t("notProvided")}</Fact>
            </dl>
          </Section>

          <Section icon={<BookOpen size={17} />} title={t("learning")}>
            {!counts ? (
              <p className={styles.muted}>{t("learningUnavailable")}</p>
            ) : (
              <>
                <div className={styles.stats}>
                  <Stat value={counts.total} label={t("attemptsLabel")} />
                  <Stat value={counts.completed} label={t("completedLabel")} />
                  <Stat value={counts.inProgress} label={t("inProgressLabel")} />
                </div>
                {counts.learn !== null ? (
                  <ul className={styles.modes} aria-label={t("modeColumn")}>
                    <li className={team.badge}>{t("modeCount", { mode: t("modeLearn"), count: counts.learn })}</li>
                    <li className={team.badge}>{t("modeCount", { mode: t("modePastPaper"), count: counts.pastPaper ?? 0 })}</li>
                    <li className={team.badge}>{t("modeCount", { mode: t("modeMock"), count: counts.mock ?? 0 })}</li>
                  </ul>
                ) : null}
                <h3 className={styles.subheading}>{t("recentActivity")}</h3>
                {learning.status !== "ok" ? (
                  <p className={styles.muted}>{t("learningUnavailable")}</p>
                ) : learning.recent.length === 0 ? (
                  <p className={styles.muted}>{t("noAttempts")}</p>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={team.table}>
                      <thead>
                        <tr>
                          <th>{t("subjectColumn")}</th>
                          <th>{t("modeColumn")}</th>
                          <th>{t("status")}</th>
                          <th>{t("whenColumn")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {learning.recent.map((item) => (
                          <tr key={item.id}>
                            <td>{item.subjectName}</td>
                            <td>{t(item.mode === "past_paper" ? "modePastPaper" : item.mode === "mock" ? "modeMock" : "modeLearn")}</td>
                            <td>
                              {isAttemptStatus(item.status) ? t(`attemptStatus.${item.status}`) : item.status}
                              {item.percentage !== null ? ` · ${item.percentage}%` : ""}
                            </td>
                            <td>{date(item.at)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </Section>

          <Section icon={<ShieldCheck size={17} />} title={t("accessTitle")}>
            <dl className={styles.facts}>
              <Fact label={t("effectiveStatus")}>
                <span className={cn(team.badge, active ? team.badgeActive : styles.badgeMuted)}>{active ? t("active") : t("inactive")}</span>
              </Fact>
              <Fact label={t("plan")}>{detail.access.planName ?? "—"}</Fact>
              <Fact label={t("source")}>{currentSource ? t(`sources.${currentSource}`) : "—"}</Fact>
              <Fact label={t("expiry")}>{date(detail.access.expiresAt)}</Fact>
            </dl>
            {detail.access.providerManaged && active ? <p className={cn(team.status, team.statusError, team.recordNote)}>{t("providerRestriction")}</p> : null}
            {!detail.canManage ? <p className={cn(styles.muted, team.recordNote)}>{t("viewOnly")}</p> : null}
            <h3 className={styles.subheading}>{t("history")}</h3>
            {detail.history.length ? (
              <div className={styles.tableWrap}>
                <table className={team.table}>
                  <thead>
                    <tr>
                      <th>{t("plan")}</th>
                      <th>{t("status")}</th>
                      <th>{t("source")}</th>
                      <th>{t("expiry")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.history.map((item) => {
                      const source = sourceKey(item.source);
                      return (
                        <tr key={item.id}>
                          <td>{item.planName}</td>
                          <td>{item.status}</td>
                          <td>{source ? t(`sources.${source}`) : item.source}</td>
                          <td>{date(item.expiresAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={styles.muted}>{t("noHistory")}</p>
            )}
          </Section>

          <Section id="student-support" icon={<LifeBuoy size={17} />} title={t("support")}>
            {support.status === "hidden" ? <p className={styles.muted}>{t("supportHidden")}</p> : null}
            {support.status === "unavailable" ? <p className={styles.muted}>{t("supportUnavailable")}</p> : null}
            {support.status === "ok" ? (
              <>
                <p className={styles.muted}>{t("supportOpen", { count: support.openCount })}</p>
                {support.tickets.length === 0 ? (
                  <p className={cn(styles.muted, team.recordNote)}>{t("supportEmpty")}</p>
                ) : (
                  <div className={styles.tableWrap}>
                    <table className={team.table}>
                      <thead>
                        <tr>
                          <th>{t("support")}</th>
                          <th>{t("status")}</th>
                          <th>{t("whenColumn")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {support.tickets.map((ticket) => (
                          <tr key={ticket.id}>
                            <td>
                              <Link className={styles.nameLink} href={`${adminRoutes.support}/tickets/${ticket.id}`}>
                                {ticket.reference}
                              </Link>
                              <br />
                              <span className={team.personEmail}>{ticket.subject}</span>
                            </td>
                            <td>{isTicketStatus(ticket.status) ? t(`ticketStatus.${ticket.status}`) : ticket.status}</td>
                            <td>{date(ticket.updatedAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className={team.recordNote}>
                  <Link className={team.secondary} href={adminRoutes.support}>
                    {t("openSupport")}
                  </Link>
                </p>
              </>
            ) : null}
          </Section>
        </div>

        <aside className={styles.aside}>
          <Section title={t("manage.quickActions")}>
            {quickActions.length ? <ul className={styles.quickList}>{quickActions}</ul> : <p className={styles.muted}>{t("manage.noActions")}</p>}
          </Section>
          <Section title={t("accountInfo")}>
            <dl className={styles.facts} style={{ gridTemplateColumns: "1fr" }}>
              <Fact label={t("accountStatus")}>
                <span className={cn(team.badge, detail.student.isActive ? team.badgeActive : team.badgeSuspended)}>
                  {detail.student.isActive ? t("accountActive") : t("accountInactive")}
                </span>
              </Fact>
              <Fact label={t("joined")}>{date(detail.student.createdAt)}</Fact>
              {record ? (
                <>
                  <Fact label={t("lastUpdated")}>{date(record.updatedAt)}</Fact>
                  <Fact label={t("lastSignIn")}>{record.lastSignInAt ? date(record.lastSignInAt) : t("neverSignedIn")}</Fact>
                  <Fact label={t("emailVerified")}>{record.emailConfirmedAt ? date(record.emailConfirmedAt) : t("emailNotVerified")}</Fact>
                </>
              ) : null}
              <Fact label={t("studentId")}>
                <code style={{ fontSize: "0.78rem" }}>{detail.student.id}</code>
              </Fact>
            </dl>
          </Section>
        </aside>
      </div>

      <Dialog open={mode !== null} onClose={() => !pending && setMode(null)} title={mode ? t(`dialog.${mode}.title`) : ""} description={mode ? t(`dialog.${mode}.description`) : ""}>
        <div className="grid gap-4">
          {mode !== "revoke" ? (
            <>
              <div>
                <label id="access-plan-label" className={team.filterLabel}>
                  {t("plan")}
                </label>
                <AdminSelect id="access-plan" labelId="access-plan-label" value={plan} onChange={setPlan} options={detail.plans.map((item) => ({ value: item.id, label: item.name }))} allValue={null} />
              </div>
              <label className={team.filterLabel}>
                {t("expiryDate")}
                <input className={team.input} type="date" value={expiry} min={new Date().toISOString().slice(0, 10)} onChange={(event) => setExpiry(event.target.value)} />
              </label>
            </>
          ) : null}
          <label className={team.filterLabel}>
            {t("reason")}
            <textarea className={team.input} style={{ minHeight: "5rem" }} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder={t("reasonPlaceholder")} />
          </label>
          <div className={team.status}>
            {t("confirmSummary", {
              action: mode ? t(`actions.${mode}`) : "",
              plan: detail.plans.find((item) => item.id === plan)?.name ?? detail.access.planName ?? "—",
              expiry: expiry || "—",
              student: detail.student.fullName,
            })}
          </div>
          {error ? (
            <p className={cn(team.status, team.statusError)} role="alert">
              {error}
            </p>
          ) : null}
          <div className={team.head}>
            <button
              className={mode === "revoke" ? team.danger : team.primary}
              disabled={pending || reason.trim().length < 5 || (mode !== "revoke" && (!plan || !expiry))}
              onClick={submit}
              type="button"
            >
              {pending ? t("saving") : mode ? t(`actions.${mode}`) : ""}
            </button>
            <button className={team.secondary} disabled={pending} onClick={() => setMode(null)} type="button">
              {t("cancel")}
            </button>
          </div>
        </div>
      </Dialog>

      {manage === "edit" ? <EditProfileDialog open student={student} onClose={() => setManage(null)} onDone={finishManage} /> : null}
      {manage === "status" ? <AccountStatusDialog open student={student} onClose={() => setManage(null)} onDone={finishManage} /> : null}
      {manage === "delete" ? (
        <DeleteStudentDialog
          open
          student={student}
          blockers={record?.deletionBlockers ?? null}
          onClose={() => setManage(null)}
          onDeleted={() => router.replace(`${adminRoutes.students}?deleted=1`)}
        />
      ) : null}
    </div>
  );
}

function Section({ id, icon, title, children }: { id?: string; icon?: ReactNode; title: string; children: ReactNode }) {
  return (
    <section id={id} className={cn(team.card, styles.section)} aria-label={title}>
      <div className={styles.sectionHead}>
        <h2 className={styles.sectionTitle}>
          {icon ? <span aria-hidden="true">{icon}</span> : null}
          {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className={styles.stat}>
      <span className={styles.statValue}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}

function QuickButton({
  icon,
  label,
  hint,
  tone,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  tone?: "warn" | "danger";
  onClick: () => void;
}) {
  return (
    <li>
      <button className={cn(styles.quickAction, tone === "warn" && styles.quickWarn, tone === "danger" && styles.quickDanger)} type="button" onClick={onClick}>
        <span className={styles.quickIcon} aria-hidden="true">
          {icon}
        </span>
        <span className={styles.quickText}>
          {label}
          <span className={styles.quickHint}>{hint}</span>
        </span>
      </button>
    </li>
  );
}

function isAttemptStatus(value: string): value is "in_progress" | "submitted" | "auto_submitted" {
  return value === "in_progress" || value === "submitted" || value === "auto_submitted";
}

function isTicketStatus(value: string): value is TicketStatus {
  return value === "open" || value === "in_progress" || value === "waiting" || value === "resolved" || value === "closed";
}
