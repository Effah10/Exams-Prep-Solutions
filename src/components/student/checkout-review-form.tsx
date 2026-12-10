"use client";

import { useActionState, useMemo, useState } from "react";
import { useTranslations } from "next-intl";

import { CheckoutPaymentMethods } from "@/components/student/checkout-payment-methods";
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
}: {
  planSlug: string;
  initialQuote: QuoteView;
  checkoutEnabled: boolean;
  campaign?: string;
}) {
  const t = useTranslations("student.plans.checkout");
  const [quote, setQuote] = useState(initialQuote);
  const [promoCode, setPromoCode] = useState(initialQuote.promoCode ?? "");
  const [promoMessage, setPromoMessage] = useState<string | null>(
    initialQuote.promoProblem ? t(promoMessageKey(initialQuote.promoProblem)) : null,
  );
  const [approvedTotal, setApprovedTotal] = useState(initialQuote.totalPesewas);
  const [method, setMethod] = useState("mobile_money");
  const [state, action, pending] = useActionState(startCheckoutAction, {} as CheckoutActionState);

  const shownTotal = state.requote && typeof state.totalPesewas === "number" ? state.totalPesewas : quote.totalPesewas;
  const needsApproval = state.requote === true && state.totalPesewas !== approvedTotal;

  const errorText = useMemo(() => {
    if (state.promoProblem) return t(promoMessageKey(state.promoProblem));
    if (state.error === "payment_pending") return t("pendingBlock");
    if (state.error === "quote_changed") return t("quoteChanged");
    if (state.error === "checkout_disabled") return t("paymentsUnavailable");
    if (state.error) return t("payError");
    return null;
  }, [state, t]);

  async function applyPromo() {
    const response = await fetch("/api/payments/quote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: planSlug, promoCode }),
    });
    const payload = (await response.json()) as { ok?: boolean; quote?: QuoteView; reason?: string };
    if (!payload.ok || !payload.quote) {
      setPromoMessage(t("payError"));
      return;
    }
    setQuote(payload.quote);
    setApprovedTotal(payload.quote.totalPesewas);
    setPromoMessage(payload.quote.promoProblem ? t(promoMessageKey(payload.quote.promoProblem)) : payload.quote.promoCode ? t("promoApplied") : null);
  }

  return (
    <form action={action} className={styles.summaryCard}>
      <input type="hidden" name="plan" value={planSlug} />
      <input type="hidden" name="promoCode" value={promoCode} />
      <input type="hidden" name="approvedTotalPesewas" value={String(needsApproval ? shownTotal : approvedTotal)} />
      <input type="hidden" name="method" value={method} />
      {campaign ? <input type="hidden" name="campaign" value={campaign} /> : null}

      <CheckoutPaymentMethods onMethodChange={setMethod} />

      <label className={styles.cardTitle} htmlFor="promo-code">
        {t("promoLabel")}
      </label>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <input
          id="promo-code"
          value={promoCode}
          onChange={(event) => setPromoCode(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          style={{ flex: "1 1 10rem", minHeight: "2.75rem", padding: "0.5rem 0.75rem" }}
        />
        <button type="button" className={styles.changePlan} onClick={() => void applyPromo()}>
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
      {state.reference && state.error === "payment_pending" ? (
        <p>
          <a href={`/student/payments/pending?reference=${encodeURIComponent(state.reference)}`}>{t("checkStatus")}</a>
        </p>
      ) : null}
      {checkoutEnabled ? (
        <button type="submit" className={styles.payButton} disabled={pending || Boolean(quote.promoProblem)}>
          {pending ? t("starting") : needsApproval ? t("approveAmount", { amount: formatPesewasLabel(shownTotal) }) : t("payAmount", { amount: formatPesewasLabel(shownTotal) })}
        </button>
      ) : (
        <button type="button" className={styles.payButton} disabled aria-disabled="true">
          {t("payAmount", { amount: formatPesewasLabel(shownTotal) })}
        </button>
      )}
      {!checkoutEnabled ? <p className={styles.gateNotice}>{t("paymentsUnavailable")}</p> : null}
    </form>
  );
}
