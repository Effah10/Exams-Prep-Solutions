"use client";

import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import Script from "next/script";
import { useTranslations } from "next-intl";

import { startCheckoutAction, type CheckoutActionState } from "@/lib/billing/checkout-actions";
import { formatPesewasLabel } from "@/lib/billing/money";
import styles from "@/components/student/student-checkout.module.css";

type QuoteView = {
  planSlug: string;
  planPricePesewas: number;
  discountPesewas: number;
  feePesewas: number;
  totalPesewas: number;
  fingerprint: string;
  promoCode: string | null;
  promoProblem: string | null;
};

function promoMessageKey(problem: string | null | undefined) {
  if (problem === "expired") return "promo.expired" as const;
  if (problem === "exhausted") return "promo.exhausted" as const;
  if (problem === "ineligible") return "promo.ineligible" as const;
  return "promo.invalid" as const;
}

export function CheckoutReviewForm({
  planSlug,
  initialQuote,
  checkoutEnabled,
  campaign,
  formId,
}: {
  planSlug: string;
  initialQuote: QuoteView;
  checkoutEnabled: boolean;
  campaign?: string;
  formId: string;
}) {
  const t = useTranslations("student.plans.checkout");
  const [quote, setQuote] = useState(initialQuote);
  const [promoCode, setPromoCode] = useState(initialQuote.promoCode ?? "");
  const [promoMessage, setPromoMessage] = useState<string | null>(
    initialQuote.promoProblem ? t(promoMessageKey(initialQuote.promoProblem)) : null,
  );
  const [approvedTotal, setApprovedTotal] = useState(initialQuote.totalPesewas);
  const [state, action, pending] = useActionState(startCheckoutAction, {} as CheckoutActionState);
  const opened = useRef<string | null>(null);
  const submitting = useRef(false);
  const applyingPromo = useRef(false);
  const [promoPending, setPromoPending] = useState(false);
  const awaitingPayment = Boolean(state.authorizationUrl) || state.error === "payment_pending";
  const checkoutBlocked = !checkoutEnabled || awaitingPayment || pending || promoPending || Boolean(quote.promoProblem);

  useEffect(() => {
    submitting.current = false;
  }, [state]);
  useEffect(() => {
    const { authorizationUrl, accessCode, reference } = state;
    if (!authorizationUrl || !reference || opened.current === reference) return;
    opened.current = reference;
    const fallback = () => window.location.assign(authorizationUrl);
    const callback = `/student/payments/callback?reference=${encodeURIComponent(reference)}`;
    const sdk = (window as Window & {
      PaystackPop?: new () => {
        resumeTransaction(code: string, options: {
          onLoad: () => void;
          onSuccess: () => void;
          onCancel: () => void;
          onError: () => void;
        }): void;
      };
    }).PaystackPop;
    if (!sdk || !accessCode) { fallback(); return; }
    const timer = window.setTimeout(fallback, 12000);
    const verify = () => { window.clearTimeout(timer); window.location.assign(callback); };
    const recover = () => { window.clearTimeout(timer); fallback(); };
    try {
      new sdk().resumeTransaction(accessCode, {
        onLoad: () => window.clearTimeout(timer),
        onSuccess: verify,
        onCancel: verify,
        onError: recover,
      });
    } catch {
      recover();
    }
  }, [state]);

  const shownTotal = state.requote && typeof state.totalPesewas === "number" ? state.totalPesewas : quote.totalPesewas;
  const needsApproval = state.requote === true && state.totalPesewas !== approvedTotal;

  const errorText = useMemo(() => {
    if (state.promoProblem) return t(promoMessageKey(state.promoProblem));
    if (state.error === "payment_pending") return t("pendingBlock");
    if (state.error === "quote_changed") return t("quoteChanged");
    if (state.error === "checkout_disabled") return t("paymentsUnavailable");
    if (state.error === "payment_email_invalid") return t("paymentEmailInvalid");
    if (state.error) return t("payError");
    return null;
  }, [state, t]);

  async function applyPromo() {
    if (applyingPromo.current || submitting.current || awaitingPayment) return;
    applyingPromo.current = true;
    setPromoPending(true);
    try {
      const response = await fetch("/api/payments/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planSlug, promoCode }),
      });
      const payload = (await response.json()) as { ok?: boolean; quote?: QuoteView };
      if (!response.ok || !payload.ok || !payload.quote) {
        setPromoMessage(t("payError"));
        return;
      }
      setQuote(payload.quote);
      setApprovedTotal(payload.quote.totalPesewas);
      setPromoMessage(payload.quote.promoProblem ? t(promoMessageKey(payload.quote.promoProblem)) : payload.quote.promoCode ? t("promoApplied") : null);
    } catch {
      setPromoMessage(t("payError"));
    } finally {
      applyingPromo.current = false;
      setPromoPending(false);
    }
  }

  return (
    <form
      id={formId}
      action={action}
      className={styles.summaryForm}
      aria-busy={pending || promoPending}
      onSubmit={(event) => {
        if (checkoutBlocked || submitting.current || applyingPromo.current) {
          event.preventDefault();
          return;
        }
        submitting.current = true;
      }}
    >
      {checkoutEnabled ? <Script src="https://js.paystack.co/v2/inline.js" strategy="afterInteractive" /> : null}
      <input type="hidden" name="plan" value={planSlug} />
      <input type="hidden" name="promoCode" value={promoCode} />
      <input type="hidden" name="approvedTotalPesewas" value={String(needsApproval ? shownTotal : approvedTotal)} />
      {campaign ? <input type="hidden" name="campaign" value={campaign} /> : null}

      <label className={styles.cardTitle} htmlFor="promo-code">
        {t("promoLabel")}
      </label>
      <div className={styles.promoControls}>
        <input
          id="promo-code"
          value={promoCode}
          onChange={(event) => setPromoCode(event.target.value)}
          disabled={pending || promoPending || awaitingPayment}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className={styles.changePlan} disabled={pending || promoPending || awaitingPayment} onClick={() => void applyPromo()}>
          {t("applyPromo")}
        </button>
      </div>
      {promoMessage ? <p role="status">{promoMessage}</p> : null}

      <dl className={styles.summaryList}>
        <div>
          <dt>{t("summaryPrice")}</dt>
          <dd>{formatPesewasLabel(quote.planPricePesewas)}</dd>
        </div>
        <div>
          <dt>{t("summaryDiscount")}</dt>
          <dd>{formatPesewasLabel(quote.discountPesewas)}</dd>
        </div>
        <div>
          <dt>{t("summaryFee")}</dt>
          <dd>{formatPesewasLabel(quote.feePesewas)}</dd>
        </div>
        <div className={styles.totalRow}>
          <dt>{t("total")}</dt>
          <dd>{formatPesewasLabel(shownTotal)}</dd>
        </div>
      </dl>
      <p>{t("noRenewal")}</p>
      {needsApproval ? <p role="status">{t("quoteChanged")}</p> : null}
      {errorText ? <p role="alert">{errorText}</p> : null}
      {state.reference && (state.error === "payment_pending" || state.authorizationUrl) ? (
        <p>
          <a href={`/student/payments/pending?reference=${encodeURIComponent(state.reference)}`}>{t("checkStatus")}</a>
        </p>
      ) : null}
      {checkoutEnabled ? (
        <button type="submit" className={styles.payButton} disabled={checkoutBlocked}>
          {pending ? t("starting") : needsApproval ? t("approveAmount", { amount: formatPesewasLabel(shownTotal) }) : t("payAmount", { amount: formatPesewasLabel(shownTotal) })}
        </button>
      ) : (
        <button type="button" className={styles.payButton} disabled aria-disabled="true">
          {t("payAmount", { amount: formatPesewasLabel(shownTotal) })}
        </button>
      )}
      {checkoutEnabled ? <p className={styles.secureCheckout}>{t("secureProvider")}</p> : null}
      {!checkoutEnabled ? <p className={styles.gateNotice}>{t("paymentsUnavailable")}</p> : null}
    </form>
  );
}
