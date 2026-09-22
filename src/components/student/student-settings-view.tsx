"use client";

import {
  KeyRound,
  Languages,
  LogOut,
  Moon,
  ShieldCheck,
  Sun,
  UserRound,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";

import { AvatarCropDialog } from "@/components/student/avatar-crop-dialog";
import { PhoneField } from "@/components/forms/phone-field";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { displayCountryName } from "@/i18n/display";
import { LOCALES, type AppLocale } from "@/i18n/config";
import { setLocaleAction } from "@/i18n/actions";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import {
  logoutAction,
  requestStudentPasswordResetAction,
  updateStudentProfileAction,
} from "@/lib/auth/actions";
import type { AuthProfile } from "@/lib/auth/types";
import { COUNTRIES } from "@/lib/constants/countries";
import { studentRoutes } from "@/lib/constants/routes";
import {
  removeStudentAvatarAction,
  uploadStudentAvatarAction,
} from "@/lib/student/avatar/actions";
import { studentInitials } from "@/lib/student/profile-display";
import {
  DEFAULT_PHONE_COUNTRY,
  detectCallingCountry,
  isCallingCountry,
  type CallingCountry,
} from "@/lib/phone/parse";
import { type StudentTheme } from "@/lib/student/theme";
import { setStudentThemeAction } from "@/lib/student/theme-actions";
import type { CandidateType } from "@/types";
import { profileSchema, type AuthFormState } from "@/lib/validators/auth";
import styles from "@/components/student/student-settings.module.css";

const TABS = ["personal", "appearance", "security"] as const;
type SettingsTab = (typeof TABS)[number];

type Props = {
  profile: AuthProfile;
  email: string;
  emailVerified: boolean;
  theme: StudentTheme;
  avatarUrl: string | null;
  /** Owned Storage path when schema is ready; otherwise null. */
  avatarPath?: string | null;
  /** False when migration 013 / Storage is not available yet. */
  avatarReady?: boolean;
};

type Draft = {
  fullName: string;
  phone: string;
  phoneCountry: CallingCountry;
  countryCode: string;
  candidateType: CandidateType;
  schoolName: string;
};

function initialPhoneCountry(phone: string | null, countryCode: string): CallingCountry {
  const fromPhone = phone ? detectCallingCountry(phone) : undefined;
  if (fromPhone) {
    return fromPhone;
  }
  if (isCallingCountry(countryCode)) {
    return countryCode;
  }
  return DEFAULT_PHONE_COUNTRY;
}

function draftFromProfile(profile: AuthProfile): Draft {
  return {
    fullName: profile.fullName,
    phone: profile.phone ?? "",
    phoneCountry: initialPhoneCountry(profile.phone, profile.countryCode),
    countryCode: profile.countryCode,
    candidateType: profile.candidateType ?? "school",
    schoolName: profile.schoolName ?? "",
  };
}

function parseTab(value: string | null): SettingsTab {
  if (value === "appearance" || value === "security" || value === "personal") {
    return value;
  }
  return "personal";
}

function draftStorageKey(userId: string) {
  return `eps:student-settings-draft:${userId}`;
}

function readStoredDraft(userId: string): Draft | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = sessionStorage.getItem(draftStorageKey(userId));
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Draft;
    if (
      typeof parsed?.fullName === "string" &&
      typeof parsed?.phone === "string" &&
      typeof parsed?.phoneCountry === "string" &&
      typeof parsed?.countryCode === "string" &&
      (parsed.candidateType === "school" || parsed.candidateType === "private") &&
      typeof parsed?.schoolName === "string"
    ) {
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function StudentSettingsView({
  profile,
  email,
  emailVerified,
  theme,
  avatarUrl,
  avatarPath = null,
  avatarReady = true,
}: Props) {
  const t = useTranslations("student.settings");
  const tCandidate = useTranslations("student.candidate");
  const tLang = useTranslations("language");
  const locale = useLocale() as AppLocale;
  const messages = useCodedMessages();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const tab = parseTab(searchParams.get("tab"));
  const [draft, setDraft] = useState<Draft>(() => draftFromProfile(profile));
  const [saved, setSaved] = useState<Draft>(() => draftFromProfile(profile));
  const [fieldErrors, setFieldErrors] = useState<AuthFormState["fieldErrors"]>();
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [savePending, startSaveTransition] = useTransition();
  const [themePending, startThemeTransition] = useTransition();
  const [localePending, startLocaleTransition] = useTransition();
  const [resetPending, startResetTransition] = useTransition();
  const [resetState, setResetState] = useState<AuthFormState>({});
  const [avatarPending, startAvatarTransition] = useTransition();
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarSuccess, setAvatarSuccess] = useState<string | null>(null);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [prefNotice, setPrefNotice] = useState<string | null>(null);
  const [, startHydrateTransition] = useTransition();

  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved]);
  const initials = studentInitials(draft.fullName || profile.fullName);

  // Restore unsaved personal-details draft after locale remounts (sessionStorage).
  useEffect(() => {
    const stored = readStoredDraft(profile.id);
    if (!stored) {
      return;
    }
    startHydrateTransition(() => {
      setDraft(stored);
    });
  }, [profile.id, startHydrateTransition]);

  useEffect(() => {
    try {
      if (dirty) {
        sessionStorage.setItem(draftStorageKey(profile.id), JSON.stringify(draft));
      } else {
        sessionStorage.removeItem(draftStorageKey(profile.id));
      }
    } catch {
      /* ignore */
    }
  }, [dirty, draft, profile.id]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) {
        return;
      }
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  const goTab = useCallback(
    (next: SettingsTab) => {
      if (next === tab) {
        return;
      }
      if (dirty && !window.confirm(t("unsavedConfirm"))) {
        return;
      }
      if (dirty) {
        setDraft(saved);
        setFieldErrors(undefined);
        setFormError(null);
      }
      const params = new URLSearchParams(searchParams.toString());
      if (next === "personal") {
        params.delete("tab");
      } else {
        params.set("tab", next);
      }
      const query = params.toString();
      router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [dirty, pathname, router, saved, searchParams, t, tab],
  );

  const onSaveProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = profileSchema.safeParse({
      fullName: draft.fullName,
      phone: draft.phone,
      phoneCountry: draft.phoneCountry,
      countryCode: draft.countryCode,
      candidateType: draft.candidateType,
      schoolName: draft.schoolName || undefined,
    });
    if (!parsed.success) {
      setFieldErrors(parsed.error.flatten().fieldErrors);
      setFormError("formInvalid");
      setFormSuccess(null);
      return;
    }

    const body = new FormData();
    body.set("fullName", parsed.data.fullName);
    body.set("phone", draft.phone);
    body.set("phoneCountry", draft.phoneCountry);
    body.set("countryCode", parsed.data.countryCode);
    body.set("candidateType", parsed.data.candidateType);
    if (parsed.data.candidateType === "school") {
      body.set("schoolName", parsed.data.schoolName ?? "");
    }

    startSaveTransition(async () => {
      const result = await updateStudentProfileAction({}, body);
      if (result.error) {
        setFormError(result.error);
        setFieldErrors(result.fieldErrors);
        setFormSuccess(null);
        return;
      }
      setSaved({
        ...draft,
        fullName: parsed.data.fullName,
        phone: parsed.data.phone,
        countryCode: parsed.data.countryCode,
        candidateType: parsed.data.candidateType,
        schoolName: parsed.data.candidateType === "school" ? parsed.data.schoolName ?? "" : "",
      });
      setFieldErrors(undefined);
      setFormError(null);
      setFormSuccess(result.success ?? "profileUpdated");
      router.refresh();
    });
  };

  const onPickFile = (file: File | null) => {
    if (!file) {
      return;
    }
    if (!avatarReady) {
      setAvatarError(messages.error("avatar_unavailable") ?? "avatar_unavailable");
      return;
    }
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
      setAvatarError(messages.error("avatar_unsupported") ?? "avatar_unsupported");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError(messages.error("avatar_too_large") ?? "avatar_too_large");
      return;
    }
    setAvatarError(null);
    setAvatarSuccess(null);
    setCropFile(file);
  };

  const uploadCropped = (blob: Blob) => {
    const file = new File([blob], "avatar.jpg", { type: "image/jpeg" });
    const body = new FormData();
    body.set("avatar", file);
    startAvatarTransition(async () => {
      const result = await uploadStudentAvatarAction(body);
      if (result.error) {
        setAvatarError(messages.error(result.error) ?? result.error);
        return;
      }
      setCropFile(null);
      setAvatarSuccess(messages.error(result.success ?? "avatarUpdated") ?? "avatarUpdated");
      router.refresh();
    });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>{t("title")}</h1>
        <p className={styles.lede}>{t("lede")}</p>
      </header>

      <section className={styles.overview} aria-label={t("overviewLabel")}>
        <div className={styles.overviewAvatarWrap}>
          <button
            type="button"
            className={styles.overviewAvatarButton}
            aria-label={t("changePhoto")}
            disabled={!avatarReady || avatarPending}
            onClick={() => {
              if (!avatarReady) {
                setAvatarError(messages.error("avatar_unavailable") ?? "avatar_unavailable");
                return;
              }
              fileInputRef.current?.click();
            }}
          >
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" />
            ) : (
              initials
            )}
          </button>
          <button
            type="button"
            className={styles.changePhoto}
            disabled={!avatarReady || avatarPending}
            onClick={() => {
              if (!avatarReady) {
                setAvatarError(messages.error("avatar_unavailable") ?? "avatar_unavailable");
                return;
              }
              fileInputRef.current?.click();
            }}
          >
            {t("changePhoto")}
          </button>
          {avatarReady && avatarPath ? (
            <button
              type="button"
              className={styles.changePhoto}
              disabled={avatarPending}
              onClick={() => {
                if (!window.confirm(t("removePhotoConfirm"))) {
                  return;
                }
                startAvatarTransition(async () => {
                  const result = await removeStudentAvatarAction();
                  if (result.error) {
                    setAvatarError(messages.error(result.error) ?? result.error);
                    return;
                  }
                  setAvatarSuccess(messages.error(result.success ?? "avatarRemoved") ?? "avatarRemoved");
                  router.refresh();
                });
              }}
            >
              {t("removePhoto")}
            </button>
          ) : null}
          {!avatarReady ? <p className={styles.hint}>{t("photoUnavailable")}</p> : null}
          <input
            ref={fileInputRef}
            className={styles.srOnly}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            disabled={!avatarReady || avatarPending}
            onChange={(event) => {
              onPickFile(event.target.files?.[0] ?? null);
              event.currentTarget.value = "";
            }}
          />
        </div>
        <div className={styles.overviewMeta}>
          <p className={styles.overviewName}>{draft.fullName || profile.fullName}</p>
          <p className={styles.overviewEmail}>{email}</p>
          <div className={styles.overviewChips}>
            {draft.candidateType ? (
              <span className={styles.chip}>{tCandidate(draft.candidateType)}</span>
            ) : null}
            <span className={styles.chip}>{displayCountryName(draft.countryCode, locale)}</span>
          </div>
          {avatarError ? <p className={styles.statusErr}>{avatarError}</p> : null}
          {avatarSuccess ? <p className={styles.statusOk}>{avatarSuccess}</p> : null}
        </div>
      </section>

      <div className={styles.tabs} role="tablist" aria-label={t("tabsLabel")}>
        {TABS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`settings-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`settings-panel-${id}`}
            data-active={tab === id ? "true" : "false"}
            className={styles.tab}
            onClick={() => goTab(id)}
          >
            {t(`tab.${id}`)}
          </button>
        ))}
      </div>

      {tab === "personal" ? (
        <section
          className={styles.panel}
          role="tabpanel"
          id="settings-panel-personal"
          aria-labelledby="settings-tab-personal"
        >
          <div className={styles.panelHead}>
            <span className={`${styles.panelIcon} ${styles.panelIconProfile}`} aria-hidden="true">
              <UserRound size={18} />
            </span>
            <div>
              <h2 className={styles.panelTitle}>{t("personalTitle")}</h2>
              <p className={styles.panelLede}>{t("personalLede")}</p>
            </div>
          </div>

          <form className={styles.form} onSubmit={onSaveProfile} noValidate>
            {formSuccess ? <Alert variant="success">{messages.error(formSuccess)}</Alert> : null}
            {formError ? <Alert variant="error">{messages.error(formError)}</Alert> : null}

            <div className={`${styles.fieldGrid} ${styles.fieldGridTwo}`}>
              <Field id="fullName" label={t("fullName")} error={messages.field(fieldErrors, "fullName")}>
                <Input
                  id="fullName"
                  name="fullName"
                  value={draft.fullName}
                  required
                  autoComplete="name"
                  invalid={Boolean(messages.field(fieldErrors, "fullName"))}
                  onChange={(event) => setDraft((current) => ({ ...current, fullName: event.target.value }))}
                />
              </Field>
              <Field
                id="countryCode"
                label={t("country")}
                error={messages.field(fieldErrors, "countryCode")}
              >
                <Select
                  id="countryCode"
                  name="countryCode"
                  value={draft.countryCode}
                  required
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, countryCode: event.target.value }))
                  }
                >
                  {COUNTRIES.map((country) => (
                    <option key={country.code} value={country.code}>
                      {displayCountryName(country.code, locale)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field id="phone" label={t("phone")} error={messages.field(fieldErrors, "phone")}>
              <PhoneField
                id="phone"
                value={draft.phone}
                country={draft.phoneCountry}
                required
                invalid={Boolean(messages.field(fieldErrors, "phone"))}
                onChange={(value) => setDraft((current) => ({ ...current, phone: value }))}
                onCountryChange={(country) =>
                  setDraft((current) => ({ ...current, phoneCountry: country }))
                }
              />
            </Field>

            <div className={`${styles.fieldGrid} ${styles.fieldGridTwo}`}>
              <Field
                id="candidateType"
                label={t("candidateType")}
                error={messages.field(fieldErrors, "candidateType")}
              >
                <Select
                  id="candidateType"
                  name="candidateType"
                  value={draft.candidateType}
                  required
                  onChange={(event) =>
                    setDraft((current) => ({
                      ...current,
                      candidateType: event.target.value as CandidateType,
                    }))
                  }
                >
                  <option value="school">{tCandidate("school")}</option>
                  <option value="private">{tCandidate("private")}</option>
                </Select>
              </Field>
              {draft.candidateType === "school" ? (
                <Field
                  id="schoolName"
                  label={t("schoolName")}
                  error={messages.field(fieldErrors, "schoolName")}
                >
                  <Input
                    id="schoolName"
                    name="schoolName"
                    value={draft.schoolName}
                    invalid={Boolean(messages.field(fieldErrors, "schoolName"))}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, schoolName: event.target.value }))
                    }
                  />
                </Field>
              ) : null}
            </div>

            <div className={styles.actions}>
              <button type="submit" className={styles.primaryButton} disabled={savePending || !dirty}>
                {savePending ? messages.pleaseWait : t("save")}
              </button>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={savePending || !dirty}
                onClick={() => {
                  setDraft(saved);
                  setFieldErrors(undefined);
                  setFormError(null);
                  setFormSuccess(null);
                }}
              >
                {t("cancel")}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {tab === "appearance" ? (
        <section
          className={styles.panel}
          role="tabpanel"
          id="settings-panel-appearance"
          aria-labelledby="settings-tab-appearance"
        >
          <div className={styles.panelHead}>
            <span className={`${styles.panelIcon} ${styles.panelIconPrefs}`} aria-hidden="true">
              <Languages size={18} />
            </span>
            <div>
              <h2 className={styles.panelTitle}>{t("appearanceTitle")}</h2>
              <p className={styles.panelLede}>{t("appearanceLede")}</p>
            </div>
          </div>

          {prefNotice ? <p className={styles.statusOk} role="status">{prefNotice}</p> : null}

          <h3 className={styles.panelTitle}>{t("theme")}</h3>
          <p className={styles.hint}>{t("themeDefaultHint")}</p>
          <div className={styles.themeGrid} role="radiogroup" aria-label={t("theme")}>
            {(["light", "dark"] as const).map((value) => {
              const selected = theme === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-selected={selected ? "true" : "false"}
                  className={styles.themeTile}
                  disabled={themePending}
                  onClick={() => {
                    if (selected) {
                      return;
                    }
                    startThemeTransition(async () => {
                      await setStudentThemeAction(value);
                      setPrefNotice(t("themeApplied", { theme: t(value === "light" ? "themeLight" : "themeDark") }));
                      router.refresh();
                    });
                  }}
                >
                  <span
                    className={`${styles.themePreview} ${
                      value === "light" ? styles.themePreviewLight : styles.themePreviewDark
                    }`}
                    aria-hidden="true"
                  >
                    <span className={styles.themePreviewBar} />
                  </span>
                  <span className={styles.themeTileLabel}>
                    {value === "light" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}{" "}
                    {t(value === "light" ? "themeLight" : "themeDark")}
                  </span>
                  <span className={styles.themeTileHint}>
                    {selected ? t("themeSelected") : t("themeSelect")}
                  </span>
                </button>
              );
            })}
          </div>

          <h3 className={styles.panelTitle} style={{ marginTop: "1rem" }}>
            {t("language")}
          </h3>
          <div className={styles.langGrid} role="radiogroup" aria-label={t("language")}>
            {LOCALES.map((code) => {
              const selected = locale === code;
              return (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-selected={selected ? "true" : "false"}
                  className={styles.langButton}
                  disabled={localePending}
                  onClick={() => {
                    if (selected) {
                      return;
                    }
                    startLocaleTransition(async () => {
                      await setLocaleAction(code);
                      setPrefNotice(t("languageApplied", { name: tLang(code) }));
                      router.refresh();
                    });
                  }}
                >
                  {tLang(code)}
                </button>
              );
            })}
          </div>
        </section>
      ) : null}

      {tab === "security" ? (
        <section
          className={styles.panel}
          role="tabpanel"
          id="settings-panel-security"
          aria-labelledby="settings-tab-security"
        >
          <div className={styles.panelHead}>
            <span className={`${styles.panelIcon} ${styles.panelIconSecurity}`} aria-hidden="true">
              <KeyRound size={18} />
            </span>
            <div>
              <h2 className={styles.panelTitle}>{t("securityTitle")}</h2>
              <p className={styles.panelLede}>{t("securityLede")}</p>
            </div>
          </div>

          <div className={styles.infoList}>
            <div className={styles.infoRow}>
              <p className={styles.infoLabel}>{t("email")}</p>
              <p className={styles.infoValue}>{email || t("emailMissing")}</p>
            </div>
            <div className={styles.infoRow}>
              <p className={styles.infoLabel}>{t("emailStatus")}</p>
              <p className={styles.infoValue}>
                <ShieldCheck size={14} aria-hidden="true" />{" "}
                {emailVerified ? t("emailVerified") : t("emailUnverified")}
              </p>
            </div>
          </div>

          {resetState.success ? (
            <Alert variant="success">{messages.error(resetState.success)}</Alert>
          ) : null}
          {resetState.error ? <Alert variant="error">{messages.error(resetState.error)}</Alert> : null}

          <p className={styles.hint}>{t("passwordHint")}</p>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={resetPending || !email}
              onClick={() => {
                startResetTransition(async () => {
                  const result = await requestStudentPasswordResetAction();
                  setResetState(result);
                });
              }}
            >
              {resetPending ? messages.pleaseWait : t("passwordReset")}
            </button>
            <form action={logoutAction}>
              <button type="submit" className={styles.dangerButton}>
                <LogOut size={16} aria-hidden="true" />
                {t("signOut")}
              </button>
            </form>
          </div>
          <p className={styles.hint}>{t("futureSecurityNote")}</p>
        </section>
      ) : null}

      <AvatarCropDialog
        open={Boolean(cropFile)}
        file={cropFile}
        pending={avatarPending}
        error={avatarError}
        onCancel={() => {
          if (!avatarPending) {
            setCropFile(null);
            setAvatarError(null);
          }
        }}
        onConfirm={uploadCropped}
      />
    </div>
  );
}

export function settingsHref(tab?: SettingsTab) {
  if (!tab || tab === "personal") {
    return studentRoutes.settings;
  }
  return `${studentRoutes.settings}?tab=${tab}`;
}
