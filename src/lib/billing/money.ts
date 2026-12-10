/** Integer pesewa arithmetic. 100 pesewas = GHS 1. */

export function ghsToPesewas(amountGhs: number): number {
  if (!Number.isFinite(amountGhs) || amountGhs < 0) {
    throw new Error("Amount must be a non-negative number.");
  }
  return Math.round(amountGhs * 100);
}

export function pesewasToGhs(pesewas: number): number {
  return pesewas / 100;
}

export function formatPesewasLabel(pesewas: number): string {
  return `GHS ${(pesewas / 100).toFixed(2)}`;
}

export type FeePolicy = "absorb" | "student";

export type FeeConfig = {
  policy: FeePolicy;
  percent: number | null;
  fixedPesewas: number;
  capPesewas: number | null;
  percentageOnly: boolean;
  rateConfirmed: boolean;
  providerAddsFee: boolean;
};

export type QuoteMoney = {
  planPricePesewas: number;
  discountPesewas: number;
  discountedPesewas: number;
  feePesewas: number;
  totalPesewas: number;
  feePolicy: FeePolicy;
};

export function discountPesewas(input: {
  planPricePesewas: number;
  discountType: "percent" | "fixed";
  percentOff?: number | null;
  amountOffPesewas?: number | null;
}): number {
  const price = Math.max(0, Math.trunc(input.planPricePesewas));
  if (input.discountType === "percent") {
    const percent = Number(input.percentOff ?? 0);
    if (!Number.isFinite(percent) || percent <= 0) return 0;
    return Math.min(price, Math.floor((price * percent) / 100));
  }
  const fixed = Math.max(0, Math.trunc(input.amountOffPesewas ?? 0));
  return Math.min(price, fixed);
}

/**
 * Discount first, then fee.
 * When the student pays a confirmed percentage-only rate, gross up so the
 * merchant still receives the discounted plan amount after Paystack's fee.
 * Rounding is ceiling to the next pesewa.
 * If Paystack already adds the fee, the app does not add another fee.
 */
export function quoteMoney(planPricePesewas: number, discount: number, fee: FeeConfig): QuoteMoney {
  const price = Math.max(0, Math.trunc(planPricePesewas));
  const discountPesewasValue = Math.min(price, Math.max(0, Math.trunc(discount)));
  const discounted = price - discountPesewasValue;

  if (discounted === 0 || fee.providerAddsFee || fee.policy === "absorb") {
    return {
      planPricePesewas: price,
      discountPesewas: discountPesewasValue,
      discountedPesewas: discounted,
      feePesewas: 0,
      totalPesewas: discounted,
      feePolicy: fee.policy,
    };
  }

  if (!fee.rateConfirmed || fee.percent === null || !Number.isFinite(fee.percent) || fee.percent < 0 || fee.percent >= 100) {
    throw new Error("fee_rate_unconfirmed");
  }

  const rate = fee.percent / 100;
  let total: number;

  if (fee.percentageOnly && fee.fixedPesewas === 0) {
    total = Math.ceil(discounted / (1 - rate));
  } else {
    total = Math.ceil((discounted + Math.max(0, fee.fixedPesewas)) / (1 - rate));
    if (fee.capPesewas !== null && fee.capPesewas >= 0) {
      const uncappedFee = total - discounted;
      if (uncappedFee > fee.capPesewas) {
        total = discounted + fee.capPesewas;
      }
    }
  }

  if (fee.percentageOnly && fee.capPesewas !== null && fee.capPesewas >= 0) {
    const uncappedFee = total - discounted;
    if (uncappedFee > fee.capPesewas) {
      total = discounted + fee.capPesewas;
    }
  }

  return {
    planPricePesewas: price,
    discountPesewas: discountPesewasValue,
    discountedPesewas: discounted,
    feePesewas: Math.max(0, total - discounted),
    totalPesewas: total,
    feePolicy: fee.policy,
  };
}

export function quoteFingerprint(parts: {
  planSlug: string;
  planPricePesewas: number;
  discountPesewas: number;
  feePesewas: number;
  totalPesewas: number;
  promoCode: string | null;
  feePolicy: string;
}): string {
  return [
    parts.planSlug,
    parts.planPricePesewas,
    parts.discountPesewas,
    parts.feePesewas,
    parts.totalPesewas,
    (parts.promoCode ?? "").toLowerCase(),
    parts.feePolicy,
  ].join(":");
}
