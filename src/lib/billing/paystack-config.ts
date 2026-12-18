import "server-only";

import type { FeeConfig, FeePolicy } from "@/lib/billing/money";
import { isPaystackTestAccountAllowed, paystackTestTarget } from "@/lib/billing/paystack-isolation";

export type PaystackEnvironment = "test" | "live";

const BASE_CHANNELS = ["mobile_money", "card"] as const;
const EXTRA_CHANNELS = ["bank", "ussd", "qr", "eft", "bank_transfer"] as const;

function flag(name: string, fallback = false) {
  const value = process.env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  return value === "1" || value === "true" || value === "yes" || value === "on";
}

function numberOrNull(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

export function paystackEnvironment(): PaystackEnvironment {
  return process.env.PAYSTACK_MODE?.trim().toLowerCase() === "live" ? "live" : "test";
}

export function paystackSecretKey() {
  return process.env.PAYSTACK_SECRET_KEY?.trim() ?? "";
}

/** Paystack signs webhooks with HMAC SHA512 of the raw body using the secret key.
 * PAYSTACK_WEBHOOK_SECRET overrides that credential when the merchant configures one. */
export function paystackSigningCredential() {
  return process.env.PAYSTACK_WEBHOOK_SECRET?.trim() || paystackSecretKey();
}

export function paystackMockEnabled() {
  if (!flag("PAYSTACK_MOCK")) return false;
  if (process.env.NODE_ENV !== "production") return true;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "";
  return /127\.0\.0\.1|localhost/.test(appUrl);
}

export function feeConfig(): FeeConfig {
  const policy: FeePolicy = process.env.PAYSTACK_FEE_POLICY?.trim().toLowerCase() === "student" ? "student" : "absorb";
  return {
    policy,
    percent: numberOrNull("PAYSTACK_FEE_PERCENT"),
    fixedPesewas: Math.max(0, Math.trunc(numberOrNull("PAYSTACK_FEE_FIXED_PESEWAS") ?? 0)),
    capPesewas: numberOrNull("PAYSTACK_FEE_CAP_PESEWAS"),
    percentageOnly: flag("PAYSTACK_FEE_PERCENTAGE_ONLY"),
    rateConfirmed: flag("PAYSTACK_FEE_RATE_CONFIRMED"),
    providerAddsFee: flag("PAYSTACK_PROVIDER_ADDS_FEE"),
  };
}

export function configuredChannels(): string[] {
  const requested = (process.env.PAYSTACK_CHANNELS ?? "mobile_money,card")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const extras = (process.env.PAYSTACK_EXTRA_CHANNELS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => (EXTRA_CHANNELS as readonly string[]).includes(item));

  const channels = requested.filter(
    (item) => (BASE_CHANNELS as readonly string[]).includes(item) || extras.includes(item),
  );
  const unique = [...new Set(channels.length ? channels : [...BASE_CHANNELS])];
  return unique;
}

/**
 * New checkouts stay off unless PAYSTACK_CHECKOUT_ENABLED is true.
 * Live charges also require PAYSTACK_MODE=live and PAYSTACK_ALLOW_LIVE=true.
 * Pending payments are still verified when new checkouts are disabled.
 */
export function allowsTestPaymentFulfilment() {
  return testTarget() !== "blocked";
}

function testTarget() {
  return paystackTestTarget(process.env.NEXT_PUBLIC_APP_URL, process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.PAYSTACK_TEST_SUPABASE_URL, flag("PAYSTACK_HOSTED_TEST_ENABLED"));
}

export function checkoutDisabledReason(email?: string | null) {
  if (!flag("PAYSTACK_CHECKOUT_ENABLED")) return "checkout_switch_off";
  const mode = paystackEnvironment();
  const target = testTarget();
  if (paystackMockEnabled()) return mode === "test" && target === "local" ? null : "mock_outside_local_test";
  if (mode === "live" && !flag("PAYSTACK_ALLOW_LIVE")) return "live_switch_off";
  if (!paystackSecretKey().startsWith(mode === "live" ? "sk_live_" : "sk_test_")) return "missing_or_wrong_mode_key";
  if (mode === "test") {
    if (target === "blocked") return "test_target_blocked";
    if (!isPaystackTestAccountAllowed(target, email, process.env.PAYSTACK_TEST_CHECKOUT_EMAILS)) return "tester_outside_allowlist";
  }
  return null;
}

export function isNewCheckoutEnabled(email?: string | null) {
  return checkoutDisabledReason(email) === null;
}

export function appBaseUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
}
