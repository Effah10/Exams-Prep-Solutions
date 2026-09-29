"use client";

import { MailPlus, PauseCircle, PlayCircle, Search, SlidersHorizontal, UserPlus, X, XCircle } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { AdminPermissionEditor } from "@/components/admin/admin-permission-editor";
import { AdminSelect } from "@/components/admin/content/admin-select";
import type { AdminLevel, AdminPermission } from "@/lib/admin/permissions";
import {
  inviteAdminAction,
  revokeInvitationAction,
  setMemberStatusAction,
  updateMemberAccessAction,
  type InviteFormState,
  type TeamActionResult,
} from "@/lib/admin/team-actions";
import type { TeamInvitation, TeamMember, TeamOption } from "@/lib/admin/team-queries";
import {
  canChangeMemberStatus,
  canEditMemberAccess,
  canRevokeInvitation,
  grantCeiling,
  permissionSummary,
  sameGrants,
  type TeamViewer,
} from "@/lib/admin/team-rules";
import type { TeamErrorCode } from "@/lib/admin/team-validation";
import { studentInitials } from "@/lib/student/profile-display";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/admin-team.module.css";

type AdminTeamViewProps = {
  viewer: TeamViewer;
  creatableLevels: AdminLevel[];
  members: TeamMember[];
  invitations: TeamInvitation[];
  teams: TeamOption[];
  /** False while no invitation delivery channel is configured (production today). */
  invitationsAvailable: boolean;
  /** Dev fixtures render the full UI without calling server actions. */
  fixture?: boolean;
};

type Row = { kind: "member"; member: TeamMember } | { kind: "invite"; invitation: TeamInvitation };
type Notice = { tone: "ok" | "error"; text: string } | null;
type SheetState = { mode: "invite" } | { mode: "edit"; member: TeamMember } | null;

const FIXTURE_RESULT: TeamActionResult = { ok: true };

export function AdminTeamView({
  viewer,
  creatableLevels,
  members,
  invitations,
  teams,
  invitationsAvailable,
  fixture,
}: AdminTeamViewProps) {
  const t = useTranslations("admin.team");
  const tLevels = useTranslations("admin.levels");
  const format = useFormatter();
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<"all" | AdminLevel>("all");
  const [status, setStatus] = useState<"all" | "active" | "suspended" | "invited">("all");
  const [team, setTeam] = useState<string>("all");
  const [sheet, setSheet] = useState<SheetState>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, startTransition] = useTransition();
  const isSuper = viewer.level === "super_admin";

  const errorText = useCallback((code: TeamErrorCode) => t(`errors.${code}`), [t]);

  const rows = useMemo<Row[]>(() => {
    const needle = query.trim().toLowerCase();
    const all: Row[] = [
      ...members.map((member) => ({ kind: "member" as const, member })),
      ...invitations.map((invitation) => ({ kind: "invite" as const, invitation })),
    ];
    return all.filter((row) => {
      const item = row.kind === "member" ? row.member : row.invitation;
      const rowStatus = row.kind === "member" ? row.member.status : "invited";
      if (level !== "all" && item.level !== level) return false;
      if (status !== "all" && rowStatus !== status) return false;
      if (team !== "all" && (team === "tabtech" ? item.teamId !== null : item.teamId !== team)) return false;
      if (!needle) return true;
      return `${item.fullName} ${item.email ?? ""}`.toLowerCase().includes(needle);
    });
  }, [members, invitations, query, level, status, team]);

  const run = (action: () => Promise<TeamActionResult>, success: string) => {
    startTransition(async () => {
      const result = fixture ? FIXTURE_RESULT : await action();
      setNotice(result.ok ? { tone: "ok", text: fixture ? t("fixtureNotice") : success } : { tone: "error", text: errorText(result.error) });
    });
  };

  const changeStatus = (member: TeamMember) => {
    const next = member.status === "active" ? "suspended" : "active";
    const question = next === "suspended" ? t("confirmSuspend", { name: member.fullName }) : t("confirmRestore", { name: member.fullName });
    if (!window.confirm(question)) return;
    run(
      () => setMemberStatusAction({ userId: member.userId, status: next, expectedUpdatedAt: member.updatedAt }),
      next === "suspended" ? t("suspended", { name: member.fullName }) : t("restored", { name: member.fullName }),
    );
  };

  const revoke = (invitation: TeamInvitation) => {
    if (!window.confirm(t("confirmRevoke", { email: invitation.email }))) return;
    run(() => revokeInvitationAction({ invitationId: invitation.id }), t("revoked", { email: invitation.email }));
  };

  const scopeOf = (item: { level: AdminLevel; teamName: string | null; managerName: string | null }) => ({
    team: item.level === "super_admin" || !item.teamName ? tLevels("tabtech") : item.teamName,
    manager: item.level === "sub_admin" && item.managerName ? t("managedBy", { name: item.managerName }) : null,
  });

  const summaryText = (itemLevel: AdminLevel, permissions: AdminPermission[]) => {
    const summary = permissionSummary(itemLevel, permissions);
    if (summary.all) return t("summary.all");
    if (summary.groups.length === 0) return t("summary.none");
    return summary.groups.map((entry) => t("summary.group", { group: t(`groups.${entry.group}`), count: entry.count })).join(" · ");
  };

  const statusBadge = (value: "active" | "suspended" | "invited") => (
    <span
      className={cn(
        styles.badge,
        value === "active" && styles.badgeActive,
        value === "suspended" && styles.badgeSuspended,
        value === "invited" && styles.badgeInvited,
      )}
    >
      {t(`status.${value}`)}
    </span>
  );

  const rowActions = (row: Row, compact: boolean) => {
    const buttonClass = compact ? styles.secondary : styles.ghost;
    if (row.kind === "invite") {
      return canRevokeInvitation(viewer, row.invitation) ? (
        <button type="button" className={buttonClass} disabled={pending} onClick={() => revoke(row.invitation)}>
          <XCircle aria-hidden="true" size={16} />
          {t("actions.revoke")}
          <span className="sr-only">{row.invitation.email}</span>
        </button>
      ) : null;
    }
    const { member } = row;
    return (
      <>
        {canEditMemberAccess(viewer, member) ? (
          <button type="button" className={buttonClass} disabled={pending} onClick={() => setSheet({ mode: "edit", member })}>
            <SlidersHorizontal aria-hidden="true" size={16} />
            {t("actions.edit")}
            <span className="sr-only">{member.fullName}</span>
          </button>
        ) : null}
        {canChangeMemberStatus(viewer, member) ? (
          <button type="button" className={buttonClass} disabled={pending} onClick={() => changeStatus(member)}>
            {member.status === "active" ? <PauseCircle aria-hidden="true" size={16} /> : <PlayCircle aria-hidden="true" size={16} />}
            {member.status === "active" ? t("actions.suspend") : t("actions.restore")}
            <span className="sr-only">{member.fullName}</span>
          </button>
        ) : null}
      </>
    );
  };

  const identity = (row: Row) => {
    const item = row.kind === "member" ? row.member : row.invitation;
    const isYou = row.kind === "member" && row.member.userId === viewer.userId;
    return (
      <div className={styles.person}>
        <span className={styles.avatar} aria-hidden="true">
          {row.kind === "invite" ? <MailPlus size={16} /> : studentInitials(item.fullName)}
        </span>
        <div className={styles.personText}>
          <p className={styles.personName}>
            {item.fullName}
            {isYou ? <span className={styles.you}>{t("you")}</span> : null}
          </p>
          <p className={styles.personEmail}>{item.email ?? t("emailHidden")}</p>
        </div>
      </div>
    );
  };

  const secondaryLine = (row: Row) =>
    row.kind === "invite"
      ? t("invitedMeta", {
          date: format.dateTime(new Date(row.invitation.expiresAt), { dateStyle: "medium" }),
        })
      : null;

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.subtitle}>{isSuper ? t("subtitleSuper") : t("subtitleClient")}</p>
        </div>
        {creatableLevels.length > 0 ? (
          <button
            type="button"
            className={styles.primary}
            disabled={!invitationsAvailable}
            aria-describedby={invitationsAvailable ? undefined : "team-invite-unavailable"}
            onClick={() => setSheet({ mode: "invite" })}
          >
            <UserPlus aria-hidden="true" size={18} />
            {t("invite")}
          </button>
        ) : null}
      </header>

      {creatableLevels.length > 0 && !invitationsAvailable ? (
        <p id="team-invite-unavailable" className={styles.note}>
          {t("inviteUnavailable")}
        </p>
      ) : null}

      {notice ? (
        <p className={cn(styles.status, notice.tone === "ok" ? styles.statusOk : styles.statusError)} role={notice.tone === "ok" ? "status" : "alert"}>
          {notice.text}
        </p>
      ) : null}

      <section className={cn(styles.card, styles.filters)} aria-label={t("filters.label")}>
        <div>
          <label htmlFor="team-search" className={styles.filterLabel}>
            {t("filters.search")}
          </label>
          <div style={{ position: "relative" }}>
            <Search aria-hidden="true" size={16} style={{ position: "absolute", left: "0.75rem", top: "50%", transform: "translateY(-50%)", opacity: 0.6 }} />
            <input
              id="team-search"
              type="search"
              className={styles.input}
              style={{ paddingLeft: "2.25rem" }}
              placeholder={t("filters.searchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
          </div>
        </div>
        <div>
          <label id="team-level-label" htmlFor="team-level" className={styles.filterLabel}>
            {t("filters.level")}
          </label>
          <AdminSelect
            id="team-level"
            labelId="team-level-label"
            allValue="all"
            value={level}
            onChange={(value) => setLevel(value as typeof level)}
            options={[
              { value: "all", label: t("filters.allLevels") },
              ...(isSuper ? (["super_admin", "client_admin", "sub_admin"] as const) : (["client_admin", "sub_admin"] as const)).map((value) => ({
                value,
                label: tLevels(value),
              })),
            ]}
          />
        </div>
        <div>
          <label id="team-status-label" htmlFor="team-status" className={styles.filterLabel}>
            {t("filters.status")}
          </label>
          <AdminSelect
            id="team-status"
            labelId="team-status-label"
            allValue="all"
            value={status}
            onChange={(value) => setStatus(value as typeof status)}
            options={[
              { value: "all", label: t("filters.allStatuses") },
              { value: "active", label: t("status.active"), tone: "green" },
              { value: "suspended", label: t("status.suspended"), tone: "red" },
              { value: "invited", label: t("status.invited"), tone: "amber" },
            ]}
          />
        </div>
        {isSuper ? (
          <div>
            <label id="team-team-label" htmlFor="team-team" className={styles.filterLabel}>
              {t("filters.team")}
            </label>
            <AdminSelect
              id="team-team"
              labelId="team-team-label"
              allValue="all"
              value={team}
              onChange={setTeam}
              options={[
                { value: "all", label: t("filters.allTeams") },
                { value: "tabtech", label: tLevels("tabtech") },
                ...teams.map((option) => ({ value: option.id, label: option.name })),
              ]}
            />
          </div>
        ) : null}
      </section>

      <section className={styles.card} aria-label={t("listLabel")}>
        {rows.length === 0 ? (
          <p className={styles.empty}>{members.length + invitations.length === 0 ? t("empty") : t("noMatches")}</p>
        ) : (
          <>
            <div className={styles.desktopOnly}>
              <table className={styles.table}>
                <caption className="sr-only">{t("listLabel")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("columns.person")}</th>
                    <th scope="col">{t("columns.level")}</th>
                    <th scope="col">{t("columns.team")}</th>
                    <th scope="col">{t("columns.status")}</th>
                    <th scope="col">{t("columns.permissions")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("columns.actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const item = row.kind === "member" ? row.member : row.invitation;
                    const scope = scopeOf(item);
                    const perms = row.kind === "member" ? row.member.effectivePermissions : row.invitation.permissions;
                    return (
                      <tr key={row.kind === "member" ? row.member.userId : row.invitation.id}>
                        <td>{identity(row)}</td>
                        <td>
                          <span className={styles.badge}>{tLevels(item.level)}</span>
                        </td>
                        <td>
                          <p className={styles.scope}>{scope.team}</p>
                          {scope.manager ? <p className={styles.scopeMeta}>{scope.manager}</p> : null}
                        </td>
                        <td>
                          {statusBadge(row.kind === "member" ? row.member.status : "invited")}
                          {secondaryLine(row) ? <p className={styles.scopeMeta}>{secondaryLine(row)}</p> : null}
                        </td>
                        <td>
                          <p className={styles.summary}>{summaryText(item.level, perms)}</p>
                        </td>
                        <td>
                          <div className={styles.actions}>{rowActions(row, false)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul className={cn(styles.mobileList, styles.mobileOnly)}>
              {rows.map((row) => {
                const item = row.kind === "member" ? row.member : row.invitation;
                const scope = scopeOf(item);
                const perms = row.kind === "member" ? row.member.effectivePermissions : row.invitation.permissions;
                const actions = rowActions(row, true);
                return (
                  <li key={row.kind === "member" ? row.member.userId : row.invitation.id} className={styles.mobileItem}>
                    {identity(row)}
                    <div className={styles.mobileMeta}>
                      <span className={styles.badge}>{tLevels(item.level)}</span>
                      {statusBadge(row.kind === "member" ? row.member.status : "invited")}
                      <span className={styles.scopeMeta}>
                        {scope.team}
                        {scope.manager ? ` · ${scope.manager}` : ""}
                      </span>
                    </div>
                    <p className={styles.summary}>{summaryText(item.level, perms)}</p>
                    {secondaryLine(row) ? <p className={styles.scopeMeta}>{secondaryLine(row)}</p> : null}
                    {actions ? <div className={styles.mobileActions}>{actions}</div> : null}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {sheet?.mode === "invite" ? (
        <InviteSheet
          viewer={viewer}
          creatableLevels={creatableLevels}
          members={members}
          teams={teams}
          fixture={fixture}
          onClose={() => setSheet(null)}
          onSent={(email) => {
            setSheet(null);
            setNotice({ tone: "ok", text: fixture ? t("fixtureNotice") : t("inviteSent", { email }) });
          }}
        />
      ) : null}
      {sheet?.mode === "edit" ? (
        <EditSheet
          key={sheet.member.userId}
          viewer={viewer}
          member={sheet.member}
          members={members}
          fixture={fixture}
          onClose={() => setSheet(null)}
          onSaved={(name) => {
            setSheet(null);
            setNotice({ tone: "ok", text: fixture ? t("fixtureNotice") : t("saved", { name }) });
          }}
        />
      ) : null}
    </div>
  );
}

function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
}

function Sheet({
  title,
  lede,
  dirty,
  onClose,
  children,
  footer,
}: {
  title: string;
  lede?: string;
  dirty: boolean;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const t = useTranslations("admin.team");
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const requestClose = useCallback(() => {
    if (dirty && !window.confirm(t("discardConfirm"))) return;
    onClose();
  }, [dirty, onClose, t]);

  useUnsavedGuard(dirty);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
        ) ?? [],
      );
    focusables()[1]?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const items = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
        ),
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [requestClose]);

  return (
    <div className={styles.sheetRoot}>
      <button type="button" className={styles.sheetBackdrop} aria-label={t("close")} tabIndex={-1} onClick={requestClose} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className={styles.sheet}>
        <div className={styles.sheetHead}>
          <div>
            <h2 id={titleId} className={styles.sheetTitle}>
              {title}
            </h2>
            {lede ? <p className={styles.sheetLede}>{lede}</p> : null}
          </div>
          <button type="button" className={styles.closeButton} aria-label={t("close")} onClick={requestClose}>
            <X aria-hidden="true" size={18} />
          </button>
        </div>
        {children}
        <div className={styles.sheetFoot}>
          {dirty ? <span className={styles.dirty}>{t("unsaved")}</span> : null}
          <button type="button" className={styles.secondary} onClick={requestClose}>
            {t("cancel")}
          </button>
          {footer}
        </div>
      </div>
    </div>
  );
}

function EditSheet({
  viewer,
  member,
  members,
  fixture,
  onClose,
  onSaved,
}: {
  viewer: TeamViewer;
  member: TeamMember;
  members: TeamMember[];
  fixture?: boolean;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const t = useTranslations("admin.team");
  const tLevels = useTranslations("admin.levels");
  const [permissions, setPermissions] = useState<AdminPermission[]>(member.permissions);
  const [delegable, setDelegable] = useState<AdminPermission[]>(member.delegable);
  const [error, setError] = useState<TeamErrorCode | null>(null);
  const [pending, startTransition] = useTransition();
  const ceiling = grantCeiling(viewer, { level: member.level, managerId: member.managerId }, members);
  const showDelegable = viewer.level === "super_admin" && member.level === "client_admin";
  const dirty = !sameGrants(permissions, member.permissions) || !sameGrants(delegable, member.delegable);
  const trimmed = member.permissions.filter((key) => !member.effectivePermissions.includes(key));

  const save = () => {
    setError(null);
    startTransition(async () => {
      const result = fixture
        ? FIXTURE_RESULT
        : await updateMemberAccessAction({ userId: member.userId, permissions, delegable, expectedUpdatedAt: member.updatedAt });
      if (result.ok) onSaved(member.fullName);
      else setError(result.error);
    });
  };

  return (
    <Sheet
      title={t("editTitle", { name: member.fullName })}
      lede={`${tLevels(member.level)} · ${member.teamName ?? tLevels("tabtech")}`}
      dirty={dirty && !pending}
      onClose={onClose}
      footer={
        <button type="button" className={styles.primary} disabled={!dirty || pending} aria-busy={pending} onClick={save}>
          {pending ? t("saving") : t("save")}
        </button>
      }
    >
      <div className={styles.sheetBody}>
        {error ? (
          <p className={cn(styles.status, styles.statusError)} role="alert">
            {t(`errors.${error}`)}
          </p>
        ) : null}
        {ceiling ? <p className={styles.note}>{viewer.level === "client_admin" ? t("editor.ceilingOwn") : t("editor.ceilingManager")}</p> : null}
        {trimmed.length > 0 ? <p className={styles.note}>{t("editor.trimmed")}</p> : null}
        {member.status === "suspended" ? <p className={styles.note}>{t("editor.suspendedNote")}</p> : null}
        <AdminPermissionEditor
          idPrefix={`edit-${member.userId}`}
          level={member.level}
          permissions={permissions}
          delegable={delegable}
          ceiling={ceiling}
          showDelegable={showDelegable}
          disabled={pending}
          onChange={(next) => {
            setPermissions(next.permissions);
            setDelegable(next.delegable);
          }}
        />
      </div>
    </Sheet>
  );
}

const initialInviteState: InviteFormState = { status: "idle" };

function InviteSheet({
  viewer,
  creatableLevels,
  members,
  teams,
  fixture,
  onClose,
  onSent,
}: {
  viewer: TeamViewer;
  creatableLevels: AdminLevel[];
  members: TeamMember[];
  teams: TeamOption[];
  fixture?: boolean;
  onClose: () => void;
  onSent: (email: string) => void;
}) {
  const t = useTranslations("admin.team");
  const tLevels = useTranslations("admin.levels");
  const [state, formAction, pending] = useActionState(
    fixture ? async (_: InviteFormState, data: FormData): Promise<InviteFormState> => ({ status: "sent", email: String(data.get("email") ?? "") }) : inviteAdminAction,
    initialInviteState,
  );
  const isSuper = viewer.level === "super_admin";
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [level, setLevel] = useState<AdminLevel>(creatableLevels[0] ?? "sub_admin");
  const [teamChoice, setTeamChoice] = useState<string>(isSuper ? (teams[0]?.id ?? "new") : (viewer.teamId ?? ""));
  const [newTeamName, setNewTeamName] = useState("");
  const [managerId, setManagerId] = useState<string>("");
  const [permissions, setPermissions] = useState<AdminPermission[]>([]);
  const [delegable, setDelegable] = useState<AdminPermission[]>([]);

  const managerOptions = members.filter(
    (member) => member.level === "client_admin" && member.status === "active" && member.teamId === teamChoice,
  );
  const effectiveManager = isSuper ? (level === "sub_admin" && teamChoice && teamChoice !== "new" ? managerId : "") : viewer.userId;
  const ceiling = grantCeiling(viewer, { level, managerId: effectiveManager || null }, members);
  const dirty = Boolean(email || fullName || newTeamName || permissions.length > 0);
  const sentEmail = state.status === "sent" ? state.email : null;

  useEffect(() => {
    if (sentEmail) onSent(sentEmail);
  }, [sentEmail, onSent]);

  const resetGrants = () => {
    setPermissions([]);
    setDelegable([]);
  };

  const teamIdValue = isSuper ? (level === "client_admin" ? (teamChoice === "new" ? "" : teamChoice) : teamChoice) : (viewer.teamId ?? "");

  return (
    <Sheet title={t("inviteTitle")} lede={t("inviteLede")} dirty={dirty && !pending} onClose={onClose} footer={
      <button type="submit" form="admin-invite-form" className={styles.primary} disabled={pending} aria-busy={pending}>
        {pending ? t("sending") : t("sendInvite")}
      </button>
    }>
      <form id="admin-invite-form" className={styles.sheetBody} action={formAction} noValidate>
        {state.status === "error" ? (
          <p className={cn(styles.status, styles.statusError)} role="alert">
            {t(`errors.${state.error}`)}
          </p>
        ) : null}
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label htmlFor="invite-name" className={styles.fieldLabel}>
              {t("fields.name")}
            </label>
            <input id="invite-name" name="fullName" className={styles.input} autoComplete="off" required minLength={2} maxLength={120} value={fullName} onChange={(event) => setFullName(event.currentTarget.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor="invite-email" className={styles.fieldLabel}>
              {t("fields.email")}
            </label>
            <input id="invite-email" name="email" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} autoComplete="off" className={styles.input} required maxLength={254} value={email} onChange={(event) => setEmail(event.currentTarget.value)} />
          </div>
        </div>
        <p className={styles.fieldHint}>{t("fields.emailHint")}</p>

        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label id="invite-level-label" htmlFor="invite-level" className={styles.fieldLabel}>
              {t("fields.level")}
            </label>
            <AdminSelect
              id="invite-level"
              labelId="invite-level-label"
              name="level"
              allValue={null}
              value={level}
              onChange={(value) => {
                const nextLevel = value as AdminLevel;
                setLevel(nextLevel);
                if (isSuper && nextLevel === "sub_admin" && teamChoice === "new") setTeamChoice("");
                if (isSuper && nextLevel === "client_admin" && teamChoice === "") setTeamChoice(teams[0]?.id ?? "new");
                setManagerId("");
                resetGrants();
              }}
              options={creatableLevels.map((value) => ({ value, label: tLevels(value) }))}
            />
          </div>
          <div className={styles.field}>
            <label id="invite-team-label" htmlFor="invite-team" className={styles.fieldLabel}>
              {t("fields.team")}
            </label>
            {isSuper ? (
              <AdminSelect
                id="invite-team"
                labelId="invite-team-label"
                allValue={null}
                value={teamChoice}
                onChange={(value) => {
                  setTeamChoice(value);
                  setManagerId("");
                  resetGrants();
                }}
                options={[
                  ...(level === "sub_admin" ? [{ value: "", label: tLevels("tabtech") }] : []),
                  ...teams.map((option) => ({ value: option.id, label: option.name })),
                  ...(level === "client_admin" ? [{ value: "new", label: t("fields.newTeam"), tone: "blue" as const }] : []),
                ]}
              />
            ) : (
              <input id="invite-team" className={styles.input} value={teams.find((option) => option.id === viewer.teamId)?.name ?? ""} readOnly aria-readonly="true" />
            )}
          </div>
        </div>
        <input type="hidden" name="teamId" value={teamIdValue} />

        {isSuper && level === "client_admin" && teamChoice === "new" ? (
          <div className={styles.field}>
            <label htmlFor="invite-new-team" className={styles.fieldLabel}>
              {t("fields.newTeamName")}
            </label>
            <input id="invite-new-team" name="newTeamName" className={styles.input} maxLength={80} value={newTeamName} onChange={(event) => setNewTeamName(event.currentTarget.value)} />
          </div>
        ) : null}

        {isSuper && level === "sub_admin" && teamChoice ? (
          <div className={styles.field}>
            <label id="invite-manager-label" htmlFor="invite-manager" className={styles.fieldLabel}>
              {t("fields.manager")}
            </label>
            <AdminSelect
              id="invite-manager"
              labelId="invite-manager-label"
              name="managerId"
              value={managerId}
              onChange={(value) => {
                setManagerId(value);
                resetGrants();
              }}
              options={[
                { value: "", label: t("fields.chooseManager") },
                ...managerOptions.map((member) => ({ value: member.userId, label: member.fullName })),
              ]}
            />
            {managerOptions.length === 0 ? <p className={styles.fieldHint}>{t("fields.noManagers")}</p> : null}
          </div>
        ) : null}

        {!isSuper ? <p className={styles.note}>{t("editor.ceilingOwn")}</p> : null}
        {isSuper && level === "sub_admin" && effectiveManager ? <p className={styles.note}>{t("editor.ceilingManager")}</p> : null}

        {permissions.map((key) => (
          <input key={key} type="hidden" name="permissions" value={key} />
        ))}
        {delegable.map((key) => (
          <input key={key} type="hidden" name="delegable" value={key} />
        ))}

        <AdminPermissionEditor
          idPrefix="invite"
          level={level}
          permissions={permissions}
          delegable={delegable}
          ceiling={isSuper && level === "sub_admin" && teamChoice && !effectiveManager ? [] : ceiling}
          showDelegable={isSuper && level === "client_admin"}
          disabled={pending}
          onChange={(next) => {
            setPermissions(next.permissions);
            setDelegable(next.delegable);
          }}
        />
        <p className={styles.note}>{t("inviteSecurityNote")}</p>
      </form>
    </Sheet>
  );
}
