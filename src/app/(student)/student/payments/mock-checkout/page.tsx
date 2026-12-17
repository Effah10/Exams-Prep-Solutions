import { notFound } from "next/navigation";

import { MockCheckoutForm } from "@/components/student/mock-checkout-form";
import { requireStudent } from "@/lib/auth/require-student";
import { paystackMockEnabled } from "@/lib/billing/paystack-config";

export default async function MockCheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string }>;
}) {
  await requireStudent();
  if (!paystackMockEnabled()) notFound();
  const params = await searchParams;
  if (!params.reference) notFound();
  return <MockCheckoutForm reference={params.reference} />;
}
