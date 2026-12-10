"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function MockCheckoutForm({ reference }: { reference: string }) {
  const router = useRouter();
  const [message, setMessage] = useState("");

  async function complete(outcome: "success" | "pending" | "abandoned" | "failed") {
    const response = await fetch("/api/payments/mock-complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reference, outcome }),
    });
    const payload = (await response.json()) as { ok?: boolean };
    if (!payload.ok) {
      setMessage("Mock payment could not be recorded.");
      return;
    }
    if (outcome === "success") {
      router.push(`/student/payments/callback?reference=${encodeURIComponent(reference)}`);
      return;
    }
    if (outcome === "pending") {
      router.push(`/student/payments/pending?reference=${encodeURIComponent(reference)}`);
      return;
    }
    router.push(`/student/payments/callback?reference=${encodeURIComponent(reference)}`);
  }

  return (
    <section>
      <h1>Paystack test checkout</h1>
      <p>This local mock stands in for Paystack hosted checkout. It is not an actual Paystack test transaction.</p>
      <p>Reference {reference}</p>
      <button type="button" onClick={() => void complete("success")}>Approve payment</button>
      <button type="button" onClick={() => void complete("pending")}>Leave Mobile Money pending</button>
      <button type="button" onClick={() => void complete("abandoned")}>Cancel checkout</button>
      <button type="button" onClick={() => void complete("failed")}>Fail payment</button>
      {message ? <p role="alert">{message}</p> : null}
    </section>
  );
}
