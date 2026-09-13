export const PAYMENT_PROVIDERS = ["paystack"] as const;

export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

export type PaymentInitialisationInput = {
  studentId: string;
  planId: string;
  email: string;
  amount: number;
  currency: string;
};

export type PaymentInitialisationResult = {
  reference: string;
  authorizationUrl: string;
};

export interface PaymentProvider {
  name: PaymentProviderName;
  initialise(input: PaymentInitialisationInput): Promise<PaymentInitialisationResult>;
}
