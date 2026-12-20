import {
  OneGateError,
  verifyHmacSha256,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentMethod,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
  type WebhookEvent,
  type WebhookEventType,
} from "@onegate-dz/core";

export interface MockAdapterOptions {
  /** Base URL of your running OneGate mock server (e.g., `http://127.0.0.1:4500`). */
  baseUrl?: string;
  /** Webhook secret configured on the mock server (defaults to `"onegate_mock_secret"`). */
  webhookSecret?: string;
  /** Optional custom fetch implementation. */
  fetchFn?: typeof fetch;
}

interface MockApiPaymentResponse {
  id: string;
  checkoutUrl?: string;
  status: PaymentStatus;
  amount: number;
  currency: "DZD";
  orderId?: string;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
}

/**
 * Adapter that connects `@onegate-dz/core` to a local `onegate-dz mock` server.
 */
export function mockAdapter(options: MockAdapterOptions = {}): OneGateAdapter {
  const baseUrl = (options.baseUrl ?? "http://127.0.0.1:4500").replace(/\/+$/, "");
  const webhookSecret = options.webhookSecret ?? "onegate_mock_secret";
  const fetchImpl = options.fetchFn ?? fetch;

  async function request<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(init.headers || {}),
        },
      });
    } catch (err) {
      throw new OneGateError("Unable to reach local OneGate mock server.", {
        code: "PROVIDER_UNAVAILABLE",
        provider: "mock",
        retryable: true,
        cause: err,
      });
    }

    const json = (await response.json().catch(() => null)) as
      | (T & { message?: string })
      | null;

    if (!response.ok || !json) {
      throw new OneGateError(
        json?.message || `Mock server error (HTTP ${response.status})`,
        {
          code: response.status === 404 ? "PAYMENT_NOT_FOUND" : "INVALID_INPUT",
          provider: "mock",
          statusCode: response.status,
          retryable: false,
        }
      );
    }

    return json;
  }

  return {
    provider: "mock",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      const data = await request<MockApiPaymentResponse>("/api/payments", {
        method: "POST",
        body: JSON.stringify(input),
      });

      if (!data.checkoutUrl) {
        throw new OneGateError("Mock server did not return checkoutUrl.", {
          code: "UNKNOWN_ERROR",
          provider: "mock",
          retryable: true,
        });
      }

      return {
        id: data.id,
        provider: "mock",
        checkoutUrl: data.checkoutUrl,
        status: data.status,
        amount: data.amount,
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const data = await request<MockApiPaymentResponse>(
        `/api/payments/${encodeURIComponent(paymentId)}`,
        { method: "GET" }
      );

      return {
        id: data.id,
        provider: "mock",
        status: data.status,
        paid: data.status === "paid",
        amount: data.amount,
        currency: "DZD",
        orderId: data.orderId,
        paymentMethod: data.paymentMethod,
        paidAt: data.paidAt,
        raw: data,
      };
    },

    verifyWebhook(rawBody: string | Uint8Array, signature: string): WebhookEvent {
      if (!verifyHmacSha256(rawBody, signature, webhookSecret)) {
        throw new OneGateError("Invalid mock webhook signature.", {
          code: "WEBHOOK_SIGNATURE_INVALID",
          provider: "mock",
          retryable: false,
        });
      }

      const text =
        typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
      const payload = JSON.parse(text) as {
        type?: WebhookEventType;
        paymentId?: string;
        amount?: number;
        orderId?: string;
      };

      return {
        type: payload.type ?? "unknown",
        provider: "mock",
        paymentId: payload.paymentId ?? "",
        amount: payload.amount,
        orderId: payload.orderId,
        raw: payload,
      };
    },
  };
}
