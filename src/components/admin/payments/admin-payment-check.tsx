"use client";

import { useState } from "react";

import { adminCheckPaymentStatusAction } from "@/lib/admin/payment-actions";

export function AdminPaymentCheck({ reference, label }: { reference: string; label: string }) {
  const [status, setStatus] = useState<string | null>(null);
  return (
    <span>
      <button
        type="button"
        onClick={() => {
          void adminCheckPaymentStatusAction(reference).then((result) => setStatus(result.status));
        }}
      >
        {label}
      </button>
      {status ? <span> {status}</span> : null}
    </span>
  );
}
