type Payload = {
  event?: string;
  data?: {
    id?: number | string;
    reference?: string;
    transaction_reference?: string;
    refund_reference?: string | null;
    status?: string;
    amount?: string | number;
    currency?: string;
    domain?: string;
  };
};

export function classifyPaystackEvent(payload: Payload) {
  const type = payload.event ?? "unknown";
  const data = payload.data;
  const isRefund = type.startsWith("refund.");
  const reference = (isRefund ? data?.transaction_reference : data?.reference) ?? "";
  const eventId = `${type}:${data?.refund_reference ?? data?.id ?? reference}:${reference}`;
  if (type === "refund.processed" && data?.status === "processed" && reference) {
    const amount = Number(data.amount);
    if (Number.isSafeInteger(amount) && amount > 0 && data.currency && (data.domain === "test" || data.domain === "live")) {
      return { type, reference, eventId, action: "refund", amount, currency: data.currency, environment: data.domain } as const;
    }
  }
  if (reference && (type === "charge.success" || type === "charge.failed" || type === "charge.reversed")) {
    return { type, reference, eventId, action: "verify" } as const;
  }
  return { type, reference, eventId, action: "ignore" } as const;
}
