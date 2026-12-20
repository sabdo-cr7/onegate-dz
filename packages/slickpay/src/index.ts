import { timingSafeEqual } from "node:crypto";
import {
  OneGateError,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentMode,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
  type WebhookEvent,
} from "@onegate-dz/core";

export interface SlickPayAdapterOptions {
  /** Slick-Pay V2 Public Key passed as `Authorization: Bearer <publicKey>`. */
  publicKey: string;
  /** Defaults to `"sandbox"` (`https://devapi.slick-pay.com/api/v2`). */
  mode?: PaymentMode;
  /** Default Slick-Pay Contact UUID used when `input.customer` is not provided. */
  defaultContact?: string;
  /** Optional secret token sent in `webhook_signature` for per-invoice webhook verification. */
  webhookSecret?: string;
  /** Optional custom fetch implementation (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

interface SlickPayCreateInvoiceResponse {
  success?: number | boolean;
  message?: string;
  id?: number | string;
  url?: string;
  errors?: Record<string, string[]>;
}

interface SlickPayInvoiceDetails {
  id?: number | string;
  amount?: number | string;
  completed?: number | boolean;
  status?: string;
  webhook_meta_data?: Array<Record<string, unknown>>;
}

interface SlickPayGetInvoiceResponse {
  success?: number | boolean;
  message?: string;
  data?: SlickPayInvoiceDetails;
  id?: number | string;
  amount?: number | string;
  completed?: number | boolean;
  status?: string;
}

const SLICKPAY_BASE_URLS: Record<PaymentMode, string> = {
  sandbox: "https://devapi.slick-pay.com/api/v2",
  live: "https://prodapi.slick-pay.com/api/v2",
};

function mapSlickPayStatus(details: SlickPayInvoiceDetails): PaymentStatus {
  if (details.completed === 1 || details.completed === true) {
    return "paid";
  }
  switch ((details.status || "").toLowerCase()) {
    case "completed":
    case "paid":
      return "paid";
    case "failed":
    case "rejected":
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

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Creates a Slick-Pay V2 adapter for `@onegate-dz/core`.
 */
export function slickpayAdapter(options: SlickPayAdapterOptions): OneGateAdapter {
  if (!options?.publicKey || !options.publicKey.trim()) {
    throw new OneGateError("SlickPay publicKey is required.", {
      code: "AUTH_ERROR",
      provider: "slickpay",
      retryable: false,
    });
  }

  const mode: PaymentMode = options.mode ?? "sandbox";
  const baseUrl = SLICKPAY_BASE_URLS[mode];
  const fetchImpl = options.fetchFn ?? fetch;

  async function request<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${options.publicKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(init.headers || {}),
        },
      });
    } catch (err) {
      throw new OneGateError("Unable to reach Slick-Pay API.", {
        code: "PROVIDER_UNAVAILABLE",
        provider: "slickpay",
        retryable: true,
        cause: err,
      });
    }

    const text = await response.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      json = null;
    }

    if (!response.ok || json?.success === 0 || json?.success === false) {
      const msg =
        (json && typeof json.message === "string" ? json.message : null) ||
        `Slick-Pay API error (HTTP ${response.status})`;

      if (response.status === 401 || response.status === 403) {
        throw new OneGateError(msg, {
          code: "AUTH_ERROR",
          provider: "slickpay",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 404) {
        throw new OneGateError(msg, {
          code: "PAYMENT_NOT_FOUND",
          provider: "slickpay",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 400 || response.status === 422) {
        throw new OneGateError(msg, {
          code: "INVALID_INPUT",
          provider: "slickpay",
          statusCode: response.status,
          retryable: false,
        });
      }

      throw new OneGateError(msg, {
        code: "PROVIDER_UNAVAILABLE",
        provider: "slickpay",
        statusCode: response.status,
        retryable: true,
      });
    }

    return json as T;
  }

  return {
    provider: "slickpay",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      const hasCustomer = Boolean(
        input.customer?.name || input.customer?.email || input.customer?.phone
      );

      if (!options.defaultContact && !hasCustomer) {
        throw new OneGateError(
          "Slick-Pay requires either `defaultContact` UUID or `customer` details (name/email/phone).",
          {
            code: "INVALID_INPUT",
            provider: "slickpay",
            retryable: false,
          }
        );
      }

      const itemName = (
        input.description ||
        input.orderId ||
        `Order ${input.amount} DZD`
      ).trim();

      const body: Record<string, unknown> = {
        amount: input.amount,
        url: input.successUrl,
        items: [
          {
            name: itemName,
            price: input.amount,
            quantity: 1,
          },
        ],
      };

      if (options.defaultContact) {
        body.contact = options.defaultContact;
      } else if (input.customer) {
        const parts = (input.customer.name || "Customer").trim().split(/\s+/);
        body.firstname = parts[0] || "Customer";
        body.lastname = parts.slice(1).join(" ") || "Client";
        if (input.customer.email) body.email = input.customer.email;
        if (input.customer.phone) body.phone = input.customer.phone;
      }

      if (input.webhookUrl) {
        body.webhook_url = input.webhookUrl;
      }
      if (options.webhookSecret) {
        body.webhook_signature = options.webhookSecret;
      }
      if (input.orderId) {
        body.webhook_meta_data = [{ orderId: input.orderId }];
      }

      const data = await request<SlickPayCreateInvoiceResponse>("/users/invoices", {
        method: "POST",
        body: JSON.stringify(body),
      });

      if (!data.url || data.id === undefined || data.id === null) {
        throw new OneGateError("Slick-Pay did not return invoice id and url.", {
          code: "UNKNOWN_ERROR",
          provider: "slickpay",
          retryable: true,
        });
      }

      return {
        id: String(data.id),
        provider: "slickpay",
        checkoutUrl: data.url,
        status: "pending",
        amount: input.amount,
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const resp = await request<SlickPayGetInvoiceResponse>(
        `/users/invoices/${encodeURIComponent(paymentId)}`,
        { method: "GET" }
      );

      const details: SlickPayInvoiceDetails = resp.data ?? resp;
      const status = mapSlickPayStatus(details);
      const metaOrder = details.webhook_meta_data?.find(
        (m) => typeof m?.orderId === "string"
      );

      return {
        id: String(details.id ?? paymentId),
        provider: "slickpay",
        status,
        paid: status === "paid",
        amount: Number(details.amount ?? 0),
        currency: "DZD",
        orderId: typeof metaOrder?.orderId === "string" ? metaOrder.orderId : undefined,
        raw: resp,
      };
    },

    verifyWebhook(rawBody: string | Uint8Array, signature: string): WebhookEvent {
      if (!options.webhookSecret) {
        throw new OneGateError("Slick-Pay webhookSecret is required to verify webhooks.", {
          code: "AUTH_ERROR",
          provider: "slickpay",
          retryable: false,
        });
      }

      if (!signature || !safeEqualStrings(signature.trim(), options.webhookSecret)) {
        throw new OneGateError("Invalid Slick-Pay webhook signature.", {
          code: "WEBHOOK_SIGNATURE_INVALID",
          provider: "slickpay",
          retryable: false,
        });
      }

      const text =
        typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
      let payload: SlickPayInvoiceDetails;
      try {
        payload = JSON.parse(text) as SlickPayInvoiceDetails;
      } catch (err) {
        throw new OneGateError("Invalid Slick-Pay webhook JSON payload.", {
          code: "INVALID_INPUT",
          provider: "slickpay",
          retryable: false,
          cause: err,
        });
      }

      const status = mapSlickPayStatus(payload);
      const type =
        status === "paid"
          ? "payment.paid"
          : status === "failed"
            ? "payment.failed"
            : status === "canceled"
              ? "payment.canceled"
              : status === "expired"
                ? "payment.expired"
                : "unknown";

      return {
        type,
        provider: "slickpay",
        paymentId: String(payload.id ?? ""),
        amount: payload.amount !== undefined ? Number(payload.amount) : undefined,
        raw: payload,
      };
    },
  };
}
