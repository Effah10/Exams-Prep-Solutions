import Link from "next/link";
import { BookOpenCheck as ReceiptText } from "@/components/ui/server-icons";
import { getLocale, getTranslations } from "next-intl/server";
import { formatPesewasLabel } from "@/lib/billing/money";
import type { StudentAccessSummaryResult } from "@/lib/student/access-summary";
import { AccessStatusCard } from "@/components/student/student-plans-view";
import styles from "@/components/student/student-plans.module.css";

export type StudentPaymentHistoryItem = {
  reference: string;
  status: string;
  totalPesewas: number | null;
  createdAt: string;
  method?: string | null;
  plan?: string;
  environment?: string;
};

type StudentBillingViewProps = {
  access: StudentAccessSummaryResult;
  history?: StudentPaymentHistoryItem[];
  historyPage?: number;
  historyPages?: number;
  historyFilter?: string;
  historyError?: boolean;
  totalPaid: number | null;
  counts: { status: "success" | "pending" | "failed"; count: number | null }[];
  testing: boolean;
};

const historyStatuses = ["success", "pending", "failed", "abandoned", "refunded", "reversed"] as const;

export async function StudentBillingView({ access, history = [], historyPage = 1, historyPages = 1, historyFilter, historyError, totalPaid, counts, testing }: StudentBillingViewProps) {
  const t = await getTranslations("student.plans");
  const billing = await getTranslations("student.billing");
  const locale = await getLocale();
  const receipt = await getTranslations("student.plans.receipt");
  const historyHref = (page: number, status?: string) => "/student/billing?" +
    new URLSearchParams({paymentPage: String(page), ...(status ? {paymentStatus: status} : {})}) +
    "#payment-history-heading";
  return (
    <div className={styles.page}>
      <header className={styles.billingHeader}>
        <div><h1 className={styles.title}>{billing("title")}</h1><p className={styles.statusBody}>{billing("description")}</p></div>
        <Link className={styles.planCtaGhost + " " + styles.planCta} href="/student/plans">{t("backToPlans")}</Link>
      </header>
      <div className={styles.billingOverview}>
        <AccessStatusCard access={access} />
        <section className={styles.history} aria-labelledby="billing-total">
          <h2 id="billing-total" className={styles.statusTitle}>{billing("totalPaid")}</h2>
          <p className={styles.billingTotal}>{totalPaid === null ? "—" : formatPesewasLabel(totalPaid)}</p>
          <span className={styles.historyStatus}>{testing ? "TEST" : "LIVE"}</span>
          <dl className={styles.billingCounts}>{counts.map(({status, count}) => <div key={status}><dt>{receipt(`status.${status}`)}</dt><dd>{count === null ? "—" : new Intl.NumberFormat(locale).format(count)}</dd></div>)}</dl>
        </section>
      </div>
      {access.status === "ok" && access.access.kind === "active" && Boolean(access.access.upcoming?.length) ? (
        <section className={styles.history} aria-labelledby="upcoming-access">
          <h2 id="upcoming-access" className={styles.statusTitle}>{billing("upcomingAccess")}</h2>
          <ul>
            {access.access.upcoming?.map(({ startsAt, expiresAt }) => (
              <li key={startsAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Africa/Accra" }).formatRange(new Date(startsAt), new Date(expiresAt))}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className={styles.history} aria-labelledby="payment-history-heading">
        <h2 id="payment-history-heading" className={styles.statusTitle}>{t("historyTitle")}</h2>
        <div className={styles.historyFilters}>
          <Link href={historyHref(1)} aria-current={!historyFilter ? "page" : undefined}>{receipt("allStatuses")}</Link>
          {historyStatuses.map((status) => (
            <Link key={status} href={historyHref(1, status)} aria-current={historyFilter === status ? "page" : undefined}>
              {receipt(`status.${status}`)}
            </Link>
          ))}
        </div>
        {historyError ? <div role="alert">{receipt("historyUnavailable")} <Link href={historyHref(historyPage, historyFilter)}>{billing("retry")}</Link></div> : history.length === 0 ? (
          <div className={styles.billingEmpty}><span aria-hidden="true" className={styles.statusIcon}><ReceiptText size={19} /></span><div><p>{historyFilter ? billing("noMatches") : t("historyEmpty")}</p>{!historyFilter && <Link className={styles.supportInline} href="/student/plans">{billing("choose")}</Link>}</div></div>
        ) : (
          <table className={styles.billingTable}>
            <thead><tr>
              <th scope="col">{billing("dateReference")}</th>
              <th scope="col">{billing("planMethod")}</th>
              <th scope="col">{billing("amount")}</th>
              <th scope="col">{billing("status")}</th>
              <th scope="col">{billing("actions")}</th>
            </tr></thead>
            <tbody>
            {history.map((item) => (
              <tr key={item.reference}>
                <td>
                  <time dateTime={item.createdAt}>{new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra" }).format(new Date(item.createdAt))}</time>
                  <p className={styles.historyReference}>{item.reference}</p>
                </td>
                <td>{item.plan ?? "—"} <p>{item.method ? receipt(item.method === "card" ? "card" : item.method === "mobile_money" ? "momo" : "provider") : "—"}</p></td>
                <td className={styles.billingAmount}>{item.totalPesewas === null ? "—" : formatPesewasLabel(item.totalPesewas)}</td>
                <td><span className={styles.historyStatus} data-status={item.status}>{receipt(`status.${historyStatuses.find((entry) => entry === item.status) ?? "pending"}`)}{item.environment === "test" ? " · TEST" : ""}</span></td>
                <td>{["success", "refunded", "reversed"].includes(item.status) ? (
                  <div>
                    <Link href={`/student/payments/receipt/${encodeURIComponent(item.reference)}`}>{t("viewReceipt")}</Link>
                    {" · "}
                    <a href={`/student/payments/receipt/${encodeURIComponent(item.reference)}/pdf`}>{receipt("downloadPdf")}</a>
                  </div>
                ) : item.status === "pending" ? (
                  <Link href={`/student/payments/pending?reference=${encodeURIComponent(item.reference)}`}>{t("checkStatus")}</Link>
                ) : null}</td>
              </tr>
            ))}
            </tbody>
          </table>
        )}
        {historyPages > 1 ? (
          <div className={styles.historyFilters}>
            {historyPage > 1 ? <Link href={historyHref(historyPage - 1, historyFilter)}>{receipt("previousPage")}</Link> : null}
            <span>{historyPage} / {historyPages}</span>
            {historyPage < historyPages ? <Link href={historyHref(historyPage + 1, historyFilter)}>{receipt("nextPage")}</Link> : null}
          </div>
        ) : null}
      </section>

      <Link className={styles.supportInline} href="/student/help">{t("supportCta")}</Link>
    </div>
  );
}
