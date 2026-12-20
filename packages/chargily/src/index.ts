import {
  OneGateError,
  verifyHmacSha256,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentMethod,
  type PaymentMode,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
  type WebhookEvent,
  type WebhookEventType,
} from "@onegate-dz/core";

export interface ChargilyAdapterOptions {
  /** Chargily Pay V2 Secret Key (starts with `test_sk_` or `live_sk_`). */
  apiKey: string;
  /** Defaults to `"sandbox"` (`https://pay.chargily.net/test/api/v2`). */
  mode?: PaymentMode;
  /** Optional custom fetch implementation (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

interface ChargilyCheckoutResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
  checkout_url?: string;
  url?: string;
  payment_method?: string | null;
  metadata?: Record<string, unknown> | null;
  updated_at?: number;
}

interface ChargilyWebhookPayload {
  id?: string;
  type?: string;
  data?: ChargilyCheckoutResponse;
}

const CHARGILY_BASE_URLS: Record<PaymentMode, string> = {
  sandbox: "https://pay.chargily.net/test/api/v2",
  live: "https://pay.chargily.net/api/v2",
};

function mapChargilyStatus(status: string | undefined): PaymentStatus {
  switch ((status || "").toLowerCase()) {
    case "paid":
      return "paid";
    case "failed":
      return "failed";
    case "canceled":
    case "cancelled":
      return "canceled";
    case "expired":
      return "expired";
    default:
      return "pending";
  }
}

function mapChargilyMethod(method: string | null | undefined): PaymentMethod | undefined {
  if (!method) return undefined;
  const lower = method.toLowerCase();
  if (lower === "cib" || lower === "edahabia") {
    return lower;
  }
  return undefined;
}

function mapWebhookType(type: string | undefined): WebhookEventType {
  switch (type) {
    case "checkout.paid":
      return "payment.paid";
    case "checkout.failed":
      return "payment.failed";
    case "checkout.canceled":
      return "payment.canceled";
    case "checkout.expired":
      return "payment.expired";
    default:
      return "unknown";
  }
}

/**
 * Creates a Chargily Pay V2 adapter for `@onegate-dz/core`.
 */
export function chargilyAdapter(options: ChargilyAdapterOptions): OneGateAdapter {
  if (!options?.apiKey || !options.apiKey.trim()) {
    throw new OneGateError("Chargily apiKey is required.", {
      code: "AUTH_ERROR",
      provider: "chargily",
      retryable: false,
    });
  }

  const mode: PaymentMode = options.mode ?? "sandbox";
  const baseUrl = CHARGILY_BASE_URLS[mode];
  const fetchImpl = options.fetchFn ?? fetch;

  async function request<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(init.headers || {}),
        },
      });
    } catch (err) {
      throw new OneGateError("Unable to reach Chargily Pay API.", {
        code: "PROVIDER_UNAVAILABLE",
        provider: "chargily",
        retryable: true,
        cause: err,
      });
    }

    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (!response.ok) {
      const msg =
        (json && typeof json === "object" && "message" in json && typeof json.message === "string"
          ? json.message
          : null) || `Chargily API error (HTTP ${response.status})`;

      if (response.status === 401 || response.status === 403) {
        throw new OneGateError(msg, {
          code: "AUTH_ERROR",
          provider: "chargily",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 404) {
        throw new OneGateError(msg, {
          code: "PAYMENT_NOT_FOUND",
          provider: "chargily",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 400 || response.status === 422) {
        throw new OneGateError(msg, {
          code: "INVALID_INPUT",
          provider: "chargily",
          statusCode: response.status,
          retryable: false,
        });
      }

      throw new OneGateError(msg, {
        code: "PROVIDER_UNAVAILABLE",
        provider: "chargily",
        statusCode: response.status,
        retryable: true,
      });
    }

    return json as T;
  }

  return {
    provider: "chargily",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      const metadata: Record<string, string | number | boolean> = {
        ...(input.metadata || {}),
      };
      if (input.orderId && metadata.orderId === undefined) {
        metadata.orderId = input.orderId;
      }

      const body: Record<string, unknown> = {
        amount: input.amount,
        currency: "dzd",
        success_url: input.successUrl,
      };

      if (input.failureUrl) body.failure_url = input.failureUrl;
      if (input.webhookUrl) body.webhook_endpoint = input.webhookUrl;
      if (input.description) body.description = input.description;
      if (input.locale) body.locale = input.locale;
      if (input.paymentMethod === "cib" || input.paymentMethod === "edahabia") {
        body.payment_method = input.paymentMethod;
      }
      if (Object.keys(metadata).length > 0) {
        body.metadata = metadata;
      }

      const data = await request<ChargilyCheckoutResponse>("/checkouts", {
        method: "POST",
        body: JSON.stringify(body),
      });

      const checkoutUrl = data.checkout_url || data.url;
      if (!checkoutUrl) {
        throw new OneGateError("Chargily did not return a checkout_url.", {
          code: "UNKNOWN_ERROR",
          provider: "chargily",
          retryable: true,
        });
      }

      return {
        id: data.id,
        provider: "chargily",
        checkoutUrl,
        status: mapChargilyStatus(data.status),
        amount: Number(data.amount ?? input.amount),
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const data = await request<ChargilyCheckoutResponse>(
        `/checkouts/${encodeURIComponent(paymentId)}`,
        { method: "GET" }
      );

      const status = mapChargilyStatus(data.status);
      const orderId =
        data.metadata && typeof data.metadata.orderId === "string"
          ? data.metadata.orderId
          : undefined;

      return {
        id: data.id,
        provider: "chargily",
        status,
        paid: status === "paid",
        amount: Number(data.amount ?? 0),
        currency: "DZD",
        orderId,
        paymentMethod: mapChargilyMethod(data.payment_method),
        raw: data,
      };
    },

    verifyWebhook(rawBody: string | Uint8Array, signature: string): WebhookEvent {
      const isValid = verifyHmacSha256(rawBody, signature, options.apiKey);
      if (!isValid) {
        throw new OneGateError("Invalid Chargily webhook signature.", {
          code: "WEBHOOK_SIGNATURE_INVALID",
          provider: "chargily",
          retryable: false,
        });
      }

      const text =
        typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
      let payload: ChargilyWebhookPayload;
      try {
        payload = JSON.parse(text) as ChargilyWebhookPayload;
      } catch (err) {
        throw new OneGateError("Invalid Chargily webhook JSON payload.", {
          code: "INVALID_INPUT",
          provider: "chargily",
          retryable: false,
          cause: err,
        });
      }

      const checkout = payload.data;
      const orderId =
        checkout?.metadata && typeof checkout.metadata.orderId === "string"
          ? checkout.metadata.orderId
          : undefined;

      return {
        type: mapWebhookType(payload.type),
        provider: "chargily",
        paymentId: checkout?.id || "",
        amount: checkout?.amount !== undefined ? Number(checkout.amount) : undefined,
        orderId,
        raw: payload,
      };
    },
  };
}
