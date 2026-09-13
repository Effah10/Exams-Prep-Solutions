import type { Metadata } from "next";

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
    <div className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold text-foreground">Frequently asked questions</h1>
      <dl className="mt-6 space-y-5">
        {faqs.map((item) => (
          <div key={item.question} className="rounded-xl border border-border bg-white p-5">
            <dt className="text-base font-semibold text-foreground">{item.question}</dt>
            <dd className="mt-2 text-sm leading-6 text-muted">{item.answer}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
