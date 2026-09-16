import type { Metadata } from "next";

import { PageShell } from "@/components/public/page-shell";
import { Card } from "@/components/ui/card";
import styles from "@/components/public/page-shell.module.css";

const faqs = [
  {
    question: "What is this platform for?",
    answer:
      "It is a WASSCE exam preparation service with practice questions, timed CBT mocks, progress tracking and later AI learning support.",
  },
  {
    question: "Is there a free trial?",
    answer:
      "Yes. New students will receive a seven-day trial before a paid plan is required.",
  },
  {
    question: "Will it work on a low-cost Android phone?",
    answer:
      "The interface is mobile-first, uses a light layout and avoids large downloads. That remains a design rule through later stages.",
  },
  {
    question: "How are scores calculated?",
    answer:
      "Objective scores will be calculated on the server after submission. The browser will never be trusted to submit a final score.",
  },
  {
    question: "When can I pay with Mobile Money?",
    answer:
      "Paystack will be added after access plans and entitlements are in place, so MTN Mobile Money and card payments can activate a subscription.",
  },
];

export const metadata: Metadata = {
  title: "FAQ",
};

export default function FaqPage() {
  return (
    <PageShell title="Frequently asked questions">
      <dl className="space-y-4">
        {faqs.map((item) => (
          <Card key={item.question} as="div">
            <dt className={styles.sectionTitle}>{item.question}</dt>
            <dd className={styles.prose}>{item.answer}</dd>
          </Card>
        ))}
      </dl>
    </PageShell>
  );
}
