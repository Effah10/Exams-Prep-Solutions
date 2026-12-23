"use client";

import { X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useFormStatus } from "react-dom";

import { OptionalMark, RequiredLegend, RequiredMark } from "@/components/admin/content/required-mark";
import { createPromotionAction } from "@/lib/admin/promotion-actions";
import ops from "./operations.module.css";
import styles from "./promotion-drawer.module.css";

export type PromotionDrawerCampaign = {
  id: string;
  name: string;
  code: string;
  discountType: "percent" | "fixed";
  percentOff: number | null;
  amountOffGhs: number | null;
  eligiblePlans: string[];
  startsAt: string;
  endsAt: string;
  usageLimit: number | null;
  perStudentLimit: number | null;
};

type FieldError =
  | "nameRequired"
  | "codeRequired"
  | "percentInvalid"
  | "amountInvalid"
  | "plansRequired"
  | "endsBeforeStart"
  | "limitInvalid";

const PLANS = ["weekly", "monthly", "yearly"] as const;

/** The drawer remounts when the URL changes; remember where focus should land afterwards. */
let pendingFocusSelector: string | null = null;

function validLimit(raw: string) {
  if (!raw.trim()) return true;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}

function validate(form: HTMLFormElement, creating: boolean): Partial<Record<string, FieldError>> {
  const data = new FormData(form);
  const read = (key: string) => String(data.get(key) ?? "").trim();
  const errors: Partial<Record<string, FieldError>> = {};
  if (!read("name")) errors.name = "nameRequired";
  if (creating && !read("code")) errors.code = "codeRequired";
  if (read("discountType") === "fixed") {
    const amount = Number(read("amountOffGhs"));
    if (!(amount >= 0.01 && amount <= 21474836.47)) errors.amountOffGhs = "amountInvalid";
  } else {
    const percent = Number(read("percentOff"));
    if (!(percent > 0 && percent <= 100)) errors.percentOff = "percentInvalid";
  }
  if (!PLANS.some((plan) => data.get(`plan_${plan}`) === "on")) errors.plans = "plansRequired";
  const starts = read("startsAt");
  const ends = read("endsAt");
  if (ends) {
    const endsAt = Date.parse(ends + "Z");
    const startsAt = starts ? Date.parse(starts + "Z") : Date.now();
    if (!Number.isFinite(endsAt) || endsAt <= startsAt) errors.endsAt = "endsBeforeStart";
  }
  if (!validLimit(read("usageLimit"))) errors.usageLimit = "limitInvalid";
  if (!validLimit(read("perStudentLimit"))) errors.perStudentLimit = "limitInvalid";
  return errors;
}

function SubmitButton({ editing }: { editing: boolean }) {
  const t = useTranslations("admin.promotions");
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`${ops.button} ${ops.primary}`} disabled={pending} aria-busy={pending || undefined} data-testid="promotion-submit">
      {pending ? t("drawer.saving") : editing ? t("drawer.saveChanges") : t("drawer.create")}
    </button>
  );
}

export function PromotionDrawer({
  campaign,
  initialOpen,
  serverNotice,
}: {
  campaign: PromotionDrawerCampaign | null;
  initialOpen: boolean;
  serverNotice: "invalid" | "failed" | null;
}) {
  const t = useTranslations("admin.promotions");
  const router = useRouter();
  const pathname = usePathname();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [mode, setMode] = useState<"create" | "edit" | null>(initialOpen ? (campaign ? "edit" : "create") : null);
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<string, FieldError>>>({});
  const [discountType, setDiscountType] = useState<"percent" | "fixed">(
    initialOpen && campaign ? campaign.discountType : "percent",
  );
  const editing = mode === "edit" && campaign !== null;
  const values = editing ? campaign : null;

  useEffect(() => {
    if (!pendingFocusSelector) return;
    document.querySelector<HTMLElement>(pendingFocusSelector)?.focus();
    pendingFocusSelector = null;
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mode && !dialog.open) {
      dialog.showModal();
      queueMicrotask(() => formRef.current?.querySelector<HTMLInputElement>("input[name='name']")?.focus());
    } else if (!mode && dialog.open) {
      dialog.close();
    }
  }, [mode]);

  const finishClose = () => {
    pendingFocusSelector = campaign
      ? `[data-testid="promotion-edit-link"][href$="${campaign.id}"]`
      : '[data-testid="promotion-create-open"]';
    setMode(null);
    setDirty(false);
    setConfirmDiscard(false);
    setErrors({});
    router.replace(pathname, { scroll: false });
  };

  const requestClose = () => {
    if (dirty) {
      setConfirmDiscard(true);
      return;
    }
    finishClose();
  };

  const openCreate = () => {
    router.replace(`${pathname}?create=1`, { scroll: false });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    const next = validate(event.currentTarget, !editing);
    setErrors(next);
    if (Object.keys(next).length) {
      event.preventDefault();
      const first = Object.keys(next)[0];
      const field = first === "plans"
        ? event.currentTarget.querySelector<HTMLElement>("input[name='plan_weekly']")
        : event.currentTarget.querySelector<HTMLElement>(`[name='${first}']`);
      field?.focus();
    }
  };

  const error = (key: string) =>
    errors[key] ? (
      <span className={styles.error} id={`promo-${key}-error`} role="alert">
        {t(`drawer.errors.${errors[key]!}`)}
      </span>
    ) : null;
  const described = (key: string, hint?: boolean) =>
    [errors[key] ? `promo-${key}-error` : null, hint ? `promo-${key}-hint` : null].filter(Boolean).join(" ") || undefined;

  return (
    <>
      <button type="button" className={`${ops.button} ${ops.primary}`} onClick={openCreate} data-testid="promotion-create-open">
        {t("drawer.createButton")}
      </button>
      <dialog
        ref={dialogRef}
        className={styles.drawer}
        aria-labelledby={titleId}
        data-testid="promotion-drawer"
        onCancel={(event) => {
          event.preventDefault();
          requestClose();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
      >
        {mode ? (
          <form
            key={`${mode}:${campaign?.id ?? "new"}`}
            ref={formRef}
            className={styles.form}
            action={createPromotionAction}
            onSubmit={onSubmit}
            onInput={() => setDirty(true)}
            noValidate
          >
            <header className={styles.head}>
              <h2 id={titleId}>{editing ? t("drawer.editTitle") : t("drawer.createTitle")}</h2>
              <button type="button" className={styles.close} onClick={requestClose} aria-label={t("drawer.close")}>
                <X aria-hidden="true" size={18} />
              </button>
            </header>
            <div className={styles.body}>
              {serverNotice ? (
                <p className={styles.serverError} role="alert">
                  {t(serverNotice)}
                </p>
              ) : null}
              {editing ? <input type="hidden" name="id" value={campaign.id} /> : null}
              <RequiredLegend className={styles.legendNote} />

              <fieldset className={styles.section}>
                <legend>{t("drawer.sections.details")}</legend>
                <label className={styles.field}>
                  <span>{t("name")}<RequiredMark /></span>
                  <input name="name" defaultValue={values?.name ?? ""} maxLength={120} aria-invalid={Boolean(errors.name) || undefined} aria-describedby={described("name")} />
                  {error("name")}
                </label>
                <label className={styles.field}>
                  <span>{t("code")}{editing ? null : <RequiredMark />}</span>
                  <input
                    name="code"
                    defaultValue={values?.code ?? ""}
                    readOnly={editing}
                    maxLength={40}
                    autoCapitalize="characters"
                    spellCheck={false}
                    aria-invalid={Boolean(errors.code) || undefined}
                    aria-describedby={described("code", true)}
                  />
                  <small id="promo-code-hint" className={styles.hint}>
                    {editing ? t("drawer.codeLocked") : t("drawer.codeHint")}
                  </small>
                  {error("code")}
                </label>
              </fieldset>

              <fieldset className={styles.section}>
                <legend>{t("drawer.sections.discount")}</legend>
                <div className={styles.segmented} role="radiogroup" aria-label={t("type")}>
                  {(["percent", "fixed"] as const).map((value) => (
                    <label key={value} className={styles.segment} data-active={discountType === value || undefined}>
                      <input
                        type="radio"
                        name="discountType"
                        value={value}
                        checked={discountType === value}
                        onChange={() => setDiscountType(value)}
                      />
                      {t(value)}
                    </label>
                  ))}
                </div>
                {discountType === "percent" ? (
                  <label className={styles.field}>
                    <span>{t("percentOff")}<RequiredMark /></span>
                    <input
                      name="percentOff"
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      max="100"
                      step="0.01"
                      defaultValue={values?.percentOff ?? ""}
                      aria-invalid={Boolean(errors.percentOff) || undefined}
                      aria-describedby={described("percentOff")}
                    />
                    {error("percentOff")}
                  </label>
                ) : (
                  <label className={styles.field}>
                    <span>{t("amountOff")}<RequiredMark /></span>
                    <input
                      name="amountOffGhs"
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      step="0.01"
                      defaultValue={values?.amountOffGhs ?? ""}
                      aria-invalid={Boolean(errors.amountOffGhs) || undefined}
                      aria-describedby={described("amountOffGhs")}
                    />
                    {error("amountOffGhs")}
                  </label>
                )}
              </fieldset>

              <fieldset className={styles.section} aria-describedby={described("plans")}>
                <legend>{t("drawer.sections.plans")}<RequiredMark /></legend>
                <div className={styles.checks}>
                  {PLANS.map((plan) => (
                    <label key={plan} className={styles.check}>
                      <input type="checkbox" name={`plan_${plan}`} defaultChecked={values ? values.eligiblePlans.includes(plan) : true} />
                      <span>{t(`drawer.plans.${plan}`)}</span>
                    </label>
                  ))}
                </div>
                {error("plans")}
              </fieldset>

              <fieldset className={styles.section}>
                <legend>{t("drawer.sections.validity")}</legend>
                <p className={styles.hint}>{t("drawer.utcHint")}</p>
                <div className={styles.pair}>
                  <label className={styles.field}>
                    <span>{t("starts")}<OptionalMark /></span>
                    <input name="startsAt" type="datetime-local" defaultValue={values?.startsAt ?? ""} aria-describedby="promo-startsAt-hint" />
                    <small id="promo-startsAt-hint" className={styles.hint}>{t("drawer.startsHint")}</small>
                  </label>
                  <label className={styles.field}>
                    <span>{t("ends")}<OptionalMark /></span>
                    <input
                      name="endsAt"
                      type="datetime-local"
                      defaultValue={values?.endsAt ?? ""}
                      aria-invalid={Boolean(errors.endsAt) || undefined}
                      aria-describedby={described("endsAt", true)}
                    />
                    <small id="promo-endsAt-hint" className={styles.hint}>{t("drawer.endsHint")}</small>
                    {error("endsAt")}
                  </label>
                </div>
              </fieldset>

              <fieldset className={styles.section}>
                <legend>{t("drawer.sections.usage")}</legend>
                <div className={styles.pair}>
                  <label className={styles.field}>
                    <span>{t("usageLimit")}<OptionalMark /></span>
                    <input
                      name="usageLimit"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      step="1"
                      defaultValue={values?.usageLimit ?? ""}
                      aria-invalid={Boolean(errors.usageLimit) || undefined}
                      aria-describedby={described("usageLimit", true)}
                    />
                    <small id="promo-usageLimit-hint" className={styles.hint}>{t("drawer.limitHint")}</small>
                    {error("usageLimit")}
                  </label>
                  <label className={styles.field}>
                    <span>{t("perStudent")}<OptionalMark /></span>
                    <input
                      name="perStudentLimit"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      step="1"
                      defaultValue={values?.perStudentLimit ?? ""}
                      aria-invalid={Boolean(errors.perStudentLimit) || undefined}
                      aria-describedby={described("perStudentLimit", true)}
                    />
                    <small id="promo-perStudentLimit-hint" className={styles.hint}>{t("drawer.limitHint")}</small>
                    {error("perStudentLimit")}
                  </label>
                </div>
              </fieldset>
            </div>
            <footer className={styles.footer}>
              {confirmDiscard ? (
                <div className={styles.discard} role="alertdialog" aria-labelledby={`${titleId}-discard`} data-testid="promotion-discard">
                  <p id={`${titleId}-discard`}>
                    <strong>{t("drawer.discardTitle")}</strong> {t("drawer.discardBody")}
                  </p>
                  <div className={ops.actions}>
                    <button type="button" className={ops.button} onClick={() => setConfirmDiscard(false)} autoFocus>
                      {t("drawer.keepEditing")}
                    </button>
                    <button type="button" className={`${ops.button} ${styles.danger}`} onClick={finishClose} data-testid="promotion-discard-confirm">
                      {t("drawer.discard")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className={styles.footerActions}>
                  <button type="button" className={ops.button} onClick={requestClose}>
                    {t("drawer.cancel")}
                  </button>
                  <SubmitButton editing={editing} />
                </div>
              )}
            </footer>
          </form>
        ) : null}
      </dialog>
    </>
  );
}
