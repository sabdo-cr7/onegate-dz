export type PaymentProviderId =
  | "chargily"
  | "slickpay"
  | "ocpay"
  | "satim"
  | "sofizpay"
  | "guiddini"
  | "paypart"
  | "mock"
  | (string & {});

export type PaymentMethod = "cib" | "edahabia" | "wallet" | "auto";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "canceled"
  | "expired"
  | "refunded";

export type PaymentMode = "sandbox" | "live";

export interface PaymentCustomer {
  name?: string;
  email?: string;
  phone?: string;
}

export interface CreatePaymentInput {
  /** Amount in Algerian Dinars (DZD). */
  amount: number;
  /** Defaults to "DZD". */
  currency?: "DZD";
  /** Your internal order or invoice reference. */
  orderId?: string;
  /** Short description shown on the checkout page. */
  description?: string;
  /** Preferred payment method ("cib", "edahabia", "wallet", or "auto"). */
  paymentMethod?: PaymentMethod;
  /** URL to redirect the customer to after a successful payment. */
  successUrl: string;
  /** URL to redirect the customer to after a failed or canceled payment. */
  failureUrl?: string;
  /** Server-to-server webhook endpoint URL. */
  webhookUrl?: string;
  /** Checkout page language. */
  locale?: "ar" | "fr" | "en";
  /** Optional customer information. */
  customer?: PaymentCustomer;
  /** Arbitrary key-value metadata attached to the payment. */
  metadata?: Record<string, string | number | boolean>;
}

export interface PaymentSession {
  id: string;
  provider: PaymentProviderId;
  checkoutUrl: string;
  status: PaymentStatus;
  amount: number;
  currency: "DZD";
  expiresAt?: string;
  raw?: unknown;
}

export interface PaymentVerification {
  id: string;
  provider: PaymentProviderId;
  status: PaymentStatus;
  paid: boolean;
  amount: number;
  currency: "DZD";
  orderId?: string;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  raw?: unknown;
}

export type WebhookEventType =
  | "payment.paid"
  | "payment.failed"
  | "payment.canceled"
  | "payment.expired"
  | "unknown";

export interface WebhookEvent {
  type: WebhookEventType;
  provider: PaymentProviderId;
  paymentId: string;
  amount?: number;
  orderId?: string;
  raw?: unknown;
}

export interface OneGateAdapter {
  readonly provider: PaymentProviderId;
  createPayment(input: CreatePaymentInput): Promise<PaymentSession>;
  verifyPayment(paymentId: string): Promise<PaymentVerification>;
  verifyWebhook?(
    rawBody: string | Uint8Array,
    signature: string
  ): Promise<WebhookEvent> | WebhookEvent;
}
