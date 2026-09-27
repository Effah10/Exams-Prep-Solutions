"use client";

import { useTranslations } from "next-intl";

import {
  ADMIN_PERMISSION_GROUPS,
  ADMIN_PERMISSION_PRESETS,
  ADMIN_PERMISSION_REGISTRY,
  availablePresets,
  permissionsByGroup,
  permissionUnavailableReason,
  withDependencies,
  withoutDependents,
  type AdminLevel,
  type AdminPermission,
} from "@/lib/admin/permissions";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/admin-team.module.css";

type AdminPermissionEditorProps = {
  idPrefix: string;
  level: AdminLevel;
  permissions: AdminPermission[];
  delegable: AdminPermission[];
  /** null = unrestricted (TabTech super admin granting). */
  ceiling: AdminPermission[] | null;
  showDelegable: boolean;
  disabled?: boolean;
  onChange: (next: { permissions: AdminPermission[]; delegable: AdminPermission[] }) => void;
};

export function AdminPermissionEditor({
  idPrefix,
  level,
  permissions,
  delegable,
  ceiling,
  showDelegable,
  disabled,
  onChange,
}: AdminPermissionEditorProps) {
  const t = useTranslations("admin.team");
  const reasonFor = (permission: AdminPermission) =>
    permissionUnavailableReason({ permission, targetLevel: level, ceiling });
  const available = (permission: AdminPermission) => reasonFor(permission) === null;

  const emit = (nextPermissions: AdminPermission[], nextDelegable: AdminPermission[]) => {
    const granted = nextPermissions.filter(available);
    onChange({
      permissions: granted,
      delegable: showDelegable ? nextDelegable.filter((key) => granted.includes(key) && ADMIN_PERMISSION_REGISTRY[key].delegable) : [],
    });
  };

  const toggle = (permission: AdminPermission, checked: boolean) => {
    if (checked) {
      const next = withDependencies([...permissions, permission]);
      if (next.every(available)) emit(next, delegable);
      return;
    }
    emit(withoutDependents(permissions, permission), delegable);
  };

  const toggleDelegable = (permission: AdminPermission, checked: boolean) => {
    emit(permissions, checked ? [...delegable, permission] : delegable.filter((key) => key !== permission));
  };

  const presets = availablePresets(ceiling);

  return (
    <div className={styles.fieldGrid} style={{ gridTemplateColumns: "1fr" }}>
      <div className={styles.field}>
        <span className={styles.fieldLabel}>{t("editor.presets")}</span>
        <div className={styles.presets}>
          {presets.map((preset) => (
            <button
              key={preset}
              type="button"
              className={styles.preset}
              disabled={disabled}
              onClick={() => emit([...ADMIN_PERMISSION_PRESETS[preset]], [])}
            >
              {t(`presets.${preset}`)}
            </button>
          ))}
          <button type="button" className={styles.preset} disabled={disabled} onClick={() => emit([], [])}>
            {t("presets.none")}
          </button>
        </div>
        <p className={styles.fieldHint}>{t("editor.presetsHint")}</p>
      </div>

      <div className={styles.groups}>
        {ADMIN_PERMISSION_GROUPS.map((group) => {
          const keys = permissionsByGroup(group);
          return (
            <fieldset key={group} className={styles.group} disabled={disabled}>
              <legend className={styles.groupTitle}>{t(`groups.${group}`)}</legend>
              {keys.map((permission) => {
                const reason = reasonFor(permission);
                const checked = permissions.includes(permission);
                const id = `${idPrefix}-${permission.replace(".", "-")}`;
                const canDelegate = showDelegable && ADMIN_PERMISSION_REGISTRY[permission].delegable;
                return (
                  <div key={permission} className={styles.permRow}>
                    <label htmlFor={id} className={cn(styles.check, reason && styles.checkDisabled)}>
                      <input
                        id={id}
                        type="checkbox"
                        checked={checked}
                        disabled={disabled || reason !== null}
                        aria-describedby={`${id}-hint`}
                        onChange={(event) => toggle(permission, event.currentTarget.checked)}
                      />
                      <span>
                        <span className={styles.permLabel}>{t(`permissions.${permission}.label`)}</span>
                        <span id={`${id}-hint`} className={styles.permHint}>
                          {t(`permissions.${permission}.hint`)}
                          {reason ? <span className={styles.unavailable}>{t(`editor.unavailable.${reason}`)}</span> : null}
                        </span>
                      </span>
                    </label>
                    {canDelegate ? (
                      <label className={styles.delegate}>
                        <input
                          type="checkbox"
                          checked={delegable.includes(permission)}
                          disabled={disabled || !checked}
                          onChange={(event) => toggleDelegable(permission, event.currentTarget.checked)}
                          aria-label={t("editor.delegateAria", { permission: t(`permissions.${permission}.label`) })}
                        />
                        {t("editor.delegate")}
                      </label>
                    ) : null}
                  </div>
                );
              })}
            </fieldset>
          );
        })}
      </div>
    </div>
  );
}
