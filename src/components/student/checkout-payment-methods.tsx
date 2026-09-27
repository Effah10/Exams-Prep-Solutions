"use client";

import { CreditCard, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { CardBrandLogos, MobileMoneyBrandLogos } from "@/components/student/payment-brand-logos";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-checkout.module.css";

type Method = "card" | "momo";

const METHODS: { id: Method; icon: LucideIcon }[] = [
  { id: "card", icon: CreditCard },
  { id: "momo", icon: Smartphone },
];

/** Presentation-only method picker; selecting a method never starts a transaction. */
export function CheckoutPaymentMethods() {
  const t = useTranslations("student.plans.checkout");
  const [method, setMethod] = useState<Method>("card");
  const name = useId();
  const panelId = useId();

  return (
    <section className={cn(styles.card, styles.paymentCard)} aria-labelledby={`${panelId}-title`}>
      <h2 id={`${panelId}-title`} className={styles.cardTitle}>
        {t("paymentTitle")}
      </h2>
      <fieldset className={styles.methods}>
        <legend className="sr-only">{t("methodsLegend")}</legend>
        {METHODS.map(({ id, icon: Icon }) => (
          <label key={id} className={styles.method} data-selected={method === id ? "true" : "false"}>
            <input
              type="radio"
              name={name}
              value={id}
              checked={method === id}
              onChange={() => setMethod(id)}
              className={styles.methodInput}
              aria-controls={panelId}
            />
            <span className={styles.methodIcon} aria-hidden="true">
              <Icon size={20} />
            </span>
            <span className={styles.methodText}>
              <span className={styles.methodName}>{id === "card" ? t("methodCard") : t("methodMomo")}</span>
              <span className={styles.methodHint}>
                {id === "card" ? t("methodCardHint") : t("methodMomoHint")}
              </span>
              {id === "card" ? <CardBrandLogos /> : <MobileMoneyBrandLogos />}
            </span>
            <span className={styles.methodRadio} aria-hidden="true" />
          </label>
        ))}
      </fieldset>
      <div id={panelId} className={styles.methodPanel} aria-live="polite">
        <ShieldCheck size={18} aria-hidden="true" className={styles.methodPanelIcon} />
        <div>
          <p className={styles.methodPanelTitle}>
            {method === "card" ? t("cardPanelTitle") : t("momoPanelTitle")}
          </p>
          <p className={styles.methodPanelBody}>
            {method === "card" ? t("cardPanelBody") : t("momoPanelBody")}
          </p>
        </div>
      </div>
    </section>
  );
}
