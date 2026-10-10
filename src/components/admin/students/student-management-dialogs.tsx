"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { StudentAvatar } from "@/components/admin/students/student-avatar";
import { PhoneField } from "@/components/forms/phone-field";
import { Dialog } from "@/components/ui/dialog";
import { displayCountryName } from "@/i18n/display";
import type { AdminStudentDeletionBlockers } from "@/lib/admin/student-access";
import {
  deleteStudentAction,
  setStudentActiveAction,
  updateStudentProfileAction,
  type StudentManagementError,
} from "@/lib/admin/student-management-actions";
import { COUNTRIES } from "@/lib/constants/countries";
import {
  DEFAULT_PHONE_COUNTRY,
  detectCallingCountry,
  isCallingCountry,
  type CallingCountry,
} from "@/lib/phone/parse";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/students/admin-students.module.css";

export type ManagedStudent = {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  countryCode: string;
  candidateType: string | null;
  schoolName: string | null;
  isActive: boolean;
  avatarUrl: string | null;
};

function initialPhoneCountry(phone: string | null, countryCode: string): CallingCountry {
  const fromPhone = phone ? detectCallingCountry(phone) : undefined;
  if (fromPhone) return fromPhone;
  return isCallingCountry(countryCode) ? countryCode : DEFAULT_PHONE_COUNTRY;
}

function useManageError() {
  const t = useTranslations("admin.students.manage.errors");
  return (error: StudentManagementError) => t(error);
}

function diagnosticText(
  diagnostic: { message: string; details: string | null; hint: string | null; code: string | null } | null,
) {
  if (!diagnostic) return null;
  const parts = [diagnostic.message, diagnostic.details, diagnostic.hint, diagnostic.code].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" — ") : null;
}

function Identity({ student }: { student: ManagedStudent }) {
  return (
    <div className={styles.identity}>
      <StudentAvatar name={student.fullName} url={student.avatarUrl} />
      <div className={team.personText}>
        <p className={team.personName}>{student.fullName}</p>
        <p className={team.personEmail}>{student.email ?? "—"}</p>
      </div>
    </div>
  );
}

export function EditProfileDialog({
  open,
  student,
  onClose,
  onDone,
}: {
  open: boolean;
  student: ManagedStudent;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("admin.students.manage");
  const tCandidate = useTranslations("student.candidate");
  const locale = useLocale();
  const errorText = useManageError();
  const [fullName, setFullName] = useState(student.fullName);
  const [phone, setPhone] = useState(student.phone ?? "");
  const [phoneCountry, setPhoneCountry] = useState<CallingCountry>(initialPhoneCountry(student.phone, student.countryCode));
  const [keepPhone, setKeepPhone] = useState(true);
  const [countryCode, setCountryCode] = useState(student.countryCode);
  const [candidateType, setCandidateType] = useState(student.candidateType === "private" ? "private" : "school");
  const [schoolName, setSchoolName] = useState(student.schoolName ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const result = await updateStudentProfileAction({
        studentId: student.id,
        fullName,
        keepPhone,
        phone,
        phoneCountry,
        countryCode,
        candidateType: candidateType === "private" ? "private" : "school",
        schoolName,
      });
      if (!result.ok) {
        setError(errorText(result.error));
        return;
      }
      onDone(result.changed ? t("profileSaved") : t("profileUnchanged"));
    });
  };

  const nameValid = fullName.trim().length >= 2 && fullName.trim().length <= 80;
  const schoolValid = candidateType !== "school" || schoolName.trim().length > 0;

  return (
    <Dialog open={open} onClose={() => !pending && onClose()} title={t("editTitle")} description={t("editDescription")}>
      <form
        className={styles.dialogBody}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div>
          <label className={content.label} htmlFor="student-edit-name">
            {t("fullName")}
          </label>
          <input id="student-edit-name" className={content.input} value={fullName} maxLength={80} required onChange={(event) => setFullName(event.target.value)} />
        </div>
        <div>
          <label className={content.label} htmlFor="student-edit-email">
            {t("email")}
          </label>
          <input id="student-edit-email" className={content.input} value={student.email ?? ""} readOnly aria-describedby="student-edit-email-hint" />
          <p id="student-edit-email-hint" className={content.hint}>
            {t("emailReadOnly")}
          </p>
        </div>
        <div>
          <label className={content.label} htmlFor="student-edit-phone">
            {t("phone")}
          </label>
          <PhoneField
            id="student-edit-phone"
            value={phone}
            country={phoneCountry}
            onChange={(value) => {
              setPhone(value);
              setKeepPhone(false);
            }}
            onCountryChange={(value) => {
              setPhoneCountry(value);
              setKeepPhone(false);
            }}
            describedBy="student-edit-phone-hint"
          />
          <p id="student-edit-phone-hint" className={content.hint}>
            {t("phoneHint")}
          </p>
        </div>
        <div className={team.fieldGrid}>
          <div>
            <label id="student-edit-country-label" className={content.label}>
              {t("country")}
            </label>
            <AdminSelect
              id="student-edit-country"
              labelId="student-edit-country-label"
              value={countryCode}
              onChange={setCountryCode}
              allValue={null}
              options={COUNTRIES.map((country) => ({ value: country.code, label: displayCountryName(country.code, locale) }))}
            />
          </div>
          <div>
            <label id="student-edit-candidate-label" className={content.label}>
              {t("candidateType")}
            </label>
            <AdminSelect
              id="student-edit-candidate"
              labelId="student-edit-candidate-label"
              value={candidateType}
              onChange={setCandidateType}
              allValue={null}
              options={[
                { value: "school", label: tCandidate("school") },
                { value: "private", label: tCandidate("private") },
              ]}
            />
          </div>
        </div>
        {candidateType === "school" ? (
          <div>
            <label className={content.label} htmlFor="student-edit-school">
              {t("schoolName")}
            </label>
            <input
              id="student-edit-school"
              className={content.input}
              value={schoolName}
              maxLength={200}
              required
              aria-invalid={!schoolValid}
              onChange={(event) => setSchoolName(event.target.value)}
            />
          </div>
        ) : null}
        <p className={team.note}>{t("editAudit")}</p>
        {error ? (
          <p className={cn(team.status, team.statusError)} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.dialogActions}>
          <button className={team.secondary} type="button" disabled={pending} onClick={onClose}>
            {t("cancel")}
          </button>
          <button className={team.primary} type="submit" disabled={pending || !nameValid || !schoolValid}>
            {pending ? t("saving") : t("saveProfile")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function AccountStatusDialog({
  open,
  student,
  onClose,
  onDone,
}: {
  open: boolean;
  student: ManagedStudent;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("admin.students.manage");
  const errorText = useManageError();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const next = !student.isActive;
  const key = next ? "reactivate" : "deactivate";

  const submit = () => {
    setError(null);
    start(async () => {
      const result = await setStudentActiveAction({ studentId: student.id, active: next, reason });
      if (!result.ok) {
        setError(errorText(result.error));
        return;
      }
      onDone(t(`${key}Done`));
    });
  };

  return (
    <Dialog open={open} onClose={() => !pending && onClose()} title={t(`${key}Title`)} description={t(`${key}Description`)}>
      <div className={styles.dialogBody}>
        <Identity student={student} />
        <div>
          <label className={content.label} htmlFor="student-status-reason">
            {t("reason")}
          </label>
          <textarea
            id="student-status-reason"
            className={content.textarea}
            style={{ minHeight: "5rem" }}
            value={reason}
            maxLength={500}
            placeholder={t("statusReasonPlaceholder")}
            onChange={(event) => setReason(event.target.value)}
          />
          <p className={content.hint}>{t("reasonHint")}</p>
        </div>
        {error ? (
          <p className={cn(team.status, team.statusError)} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.dialogActions}>
          <button className={team.secondary} type="button" disabled={pending} onClick={onClose}>
            {t("cancel")}
          </button>
          <button className={next ? team.primary : team.danger} type="button" disabled={pending || reason.trim().length < 5} onClick={submit}>
            {pending ? t("saving") : t(`${key}Confirm`)}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export function DeleteStudentDialog({
  open,
  student,
  blockers,
  onClose,
  onDeleted,
}: {
  open: boolean;
  student: ManagedStudent;
  blockers: AdminStudentDeletionBlockers | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("admin.students.manage");
  const errorText = useManageError();
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [pending, start] = useTransition();

  const history = blockers
    ? (Object.entries(blockers) as [keyof AdminStudentDeletionBlockers, number][]).filter(([, count]) => count > 0)
    : [];
  const blocked = student.isActive || history.length > 0 || !student.email;
  const matches = Boolean(student.email) && email.trim().toLowerCase() === student.email?.toLowerCase();

  const submit = () => {
    setError(null);
    setDetail(null);
    start(async () => {
      const result = await deleteStudentAction({ studentId: student.id, confirmEmail: email, reason });
      if (!result.ok) {
        setStorageWarning(false);
        setError(errorText(result.error));
        const showServiceText = result.error === "failed" || result.error === "blocked" || result.error === "audit_pending";
        const original = showServiceText ? diagnosticText(result.diagnostic) : null;
        const recovery = result.recovery === "pending" && result.error !== "deletion_pending"
          ? [errorText("deletion_pending"), diagnosticText(result.recoveryDiagnostic ?? null)].filter(Boolean).join(" ")
          : null;
        setDetail([original, recovery].filter(Boolean).join("\n\n") || null);
        return;
      }
      if (result.storageCleanup === "failed") {
        setStorageWarning(true);
        setDetail(result.storageMessage);
        return;
      }
      onDeleted();
    });
  };

  return (
    <Dialog open={open} onClose={() => !pending && onClose()} title={t("deleteTitle")} description={t("deleteDescription")}>
      <div className={styles.dialogBody}>
        <Identity student={student} />
        {student.isActive ? <p className={cn(team.status, team.statusError)}>{t("deleteNeedsInactive")}</p> : null}
        {history.length > 0 ? (
          <div className={cn(team.status, team.statusError)}>
            <p style={{ margin: 0 }}>{t("deleteHasHistory")}</p>
            <ul className={styles.blockers}>
              {history.map(([kind, count]) => (
                <li key={kind}>{t(`blockers.${kind}`, { count })}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {!blocked ? (
          <>
            <p className={team.note}>{t("deleteEffect")}</p>
            <div>
              <label className={content.label} htmlFor="student-delete-email">
                {t("deleteTypeEmail", { email: student.email ?? "" })}
              </label>
              <input
                id="student-delete-email"
                className={content.input}
                type="email"
                autoComplete="off"
                spellCheck={false}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div>
              <label className={content.label} htmlFor="student-delete-reason">
                {t("reason")}
              </label>
              <textarea
                id="student-delete-reason"
                className={content.textarea}
                style={{ minHeight: "4.5rem" }}
                value={reason}
                maxLength={500}
                onChange={(event) => setReason(event.target.value)}
              />
              <p className={content.hint}>{t("reasonHint")}</p>
            </div>
            <label className={styles.checkRow}>
              <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} />
              <span>{t("deleteUnderstand")}</span>
            </label>
          </>
        ) : (
          <p className={team.note}>{t("deleteArchiveAdvice")}</p>
        )}
        {storageWarning ? (
          <p className={cn(team.status, team.statusError)} role="status">
            {t("avatarCleanup")}
          </p>
        ) : null}
        {error ? (
          <p className={cn(team.status, team.statusError)} role="alert">
            {error}
          </p>
        ) : null}
        {detail ? (
          <p className={team.note} role="status">
            {detail}
          </p>
        ) : null}
        <div className={styles.dialogActions}>
          <button className={team.secondary} type="button" disabled={pending} onClick={onClose}>
            {blocked ? t("close") : t("cancel")}
          </button>
          {!blocked ? (
            <button className={team.danger} type="button" disabled={pending || !matches || !understood || reason.trim().length < 5} onClick={submit}>
              {pending ? t("deleting") : storageWarning ? t("retryAvatar") : t("deleteConfirm")}
            </button>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
