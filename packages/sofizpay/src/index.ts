import { createVerify } from "node:crypto";
import {
  OneGateError,
  verifyHmacSha256,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentCustomer,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
  type WebhookEvent,
} from "@onegate-dz/core";

export interface SofizPayAdapterOptions {
  /** Your SofizPay merchant account address/ID. */
  account: string;
  /** Optional default customer details when `input.customer` is omitted. */
  defaultCustomer?: Required<PaymentCustomer>;
  /** SofizPay RSA public key (PEM) for `RSA-SHA256` webhook signature verification. */
  webhookPublicKey?: string;
  /** Optional HMAC-SHA256 webhook secret (for `X-Sofiz-Signature` header). */
  webhookSecret?: string;
  /** Whether to request signed return URLs (`keep_return_url=True`). Defaults to `true`. */
  keepReturnUrl?: boolean;
  /** Optional custom base URL (defaults to `https://www.sofizpay.com`). */
  baseUrl?: string;
  /** Optional custom fetch implementation (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

interface SofizPayCreateResponse {
  success?: boolean;
  transaction_id?: string;
  order_number?: string;
  checkout_url?: string;
  url?: string;
  message?: string;
  error?: string;
}

interface SofizPayCheckResponse {
  order_number?: string;
  orderStatus?: number | null;
  errorCode?: number;
  errorMessage?: string;
  Amount?: string | number;
  amount?: string | number;
}

interface SofizPayWebhookPayload {
  event?: string;
  payment_status?: string;
  transaction_id?: string;
  cib_transaction_id?: string;
  order_id?: string;
  order_number?: string;
  order_status?: number;
  amount?: number; // Note: SofizPay webhooks send amount in centimes!
  message?: string;
  signature?: string;
}

const DEFAULT_SOFIZPAY_BASE_URL = "https://www.sofizpay.com";

function truncateUtf8Bytes(input: string, maxBytes: number): string {
  const buf = Buffer.from(input, "utf8");
  if (buf.length <= maxBytes) return input;
  let end = maxBytes;
  // Avoid splitting multi-byte UTF-8 characters
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) {
    end--;
  }
  return buf.subarray(0, end).toString("utf8");
}

function mapSofizPayOrderStatus(orderStatus: number | null | undefined): PaymentStatus {
  if (orderStatus === 2) return "paid";
  if (orderStatus === 3 || orderStatus === 6) return "failed";
  return "pending";
}

function verifyRsaSignature(
  message: string,
  signature: string,
  publicKeyPem: string
): boolean {
  try {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(message, "utf8");
    verifier.end();
    // Support both standard base64 and base64url
    const normalized = signature.replace(/-/g, "+").replace(/_/g, "/");
    return verifier.verify(publicKeyPem, normalized, "base64");
  } catch {
    return false;
  }
}

/**
 * Creates a SofizPay CIB / Edahabia adapter for `@onegate-dz/core`.
 */
export function sofizpayAdapter(options: SofizPayAdapterOptions): OneGateAdapter {
  if (!options?.account || !options.account.trim()) {
    throw new OneGateError("SofizPay account is required.", {
      code: "AUTH_ERROR",
      provider: "sofizpay",
      retryable: false,
    });
  }

  const baseUrl = (options.baseUrl ?? DEFAULT_SOFIZPAY_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchFn ?? fetch;

  async function requestJson<T>(url: string): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
    } catch (err) {
      throw new OneGateError("Unable to reach SofizPay API.", {
        code: "PROVIDER_UNAVAILABLE",
        provider: "sofizpay",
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

    if (!response.ok || json?.success === false) {
      const msg =
        (json && typeof json.message === "string" ? json.message : null) ||
        (json && typeof json.error === "string" ? json.error : null) ||
        `SofizPay API error (HTTP ${response.status})`;

      if (response.status === 401 || response.status === 403) {
        throw new OneGateError(msg, {
          code: "AUTH_ERROR",
          provider: "sofizpay",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 404) {
        throw new OneGateError(msg, {
          code: "PAYMENT_NOT_FOUND",
          provider: "sofizpay",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 400 || response.status === 422) {
        throw new OneGateError(msg, {
          code: "INVALID_INPUT",
          provider: "sofizpay",
          statusCode: response.status,
          retryable: false,
        });
      }

      throw new OneGateError(msg, {
        code: "PROVIDER_UNAVAILABLE",
        provider: "sofizpay",
        statusCode: response.status,
        retryable: true,
      });
    }

    if (!json) {
      throw new OneGateError("Malformed JSON response from SofizPay API.", {
        code: "UNKNOWN_ERROR",
        provider: "sofizpay",
        statusCode: response.status,
        retryable: true,
      });
    }

    return json as T;
  }

  return {
    provider: "sofizpay",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      const fullName = (
        input.customer?.name ||
        options.defaultCustomer?.name ||
        ""
      ).trim();
      const phone = (
        input.customer?.phone ||
        options.defaultCustomer?.phone ||
        ""
      ).trim();
      const email = (
        input.customer?.email ||
        options.defaultCustomer?.email ||
        ""
      ).trim();

      if (!fullName || !phone || !email) {
        throw new OneGateError(
          "SofizPay requires customer full_name, phone, and email (pass `input.customer` or `defaultCustomer`).",
          {
            code: "INVALID_INPUT",
            provider: "sofizpay",
            retryable: false,
          }
        );
      }

      const params = new URLSearchParams({
        account: options.account,
        amount: String(input.amount),
        full_name: fullName,
        phone,
        email,
        return_url: input.successUrl,
        redirect: "no",
        keep_return_url: options.keepReturnUrl === false ? "False" : "True",
      });

      if (input.webhookUrl) params.set("webhook_url", input.webhookUrl);
      if (input.orderId) params.set("invoice_id", input.orderId);
      if (input.locale) params.set("language", input.locale);
      if (input.description || input.orderId) {
        params.set(
          "memo",
          truncateUtf8Bytes((input.description || input.orderId || "").trim(), 28)
        );
      }

      const data = await requestJson<SofizPayCreateResponse>(
        `${baseUrl}/make-cib-transaction/?${params.toString()}`
      );

      const checkoutUrl = data.checkout_url || data.url;
      const paymentId = data.order_number || data.transaction_id;

      if (!checkoutUrl || !paymentId) {
        throw new OneGateError(
          "SofizPay did not return checkout_url and transaction identifier.",
          {
            code: "UNKNOWN_ERROR",
            provider: "sofizpay",
            retryable: true,
          }
        );
      }

      return {
        id: paymentId,
        provider: "sofizpay",
        checkoutUrl,
        status: "pending",
        amount: input.amount,
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const params = new URLSearchParams({ order_number: paymentId });
      const data = await requestJson<SofizPayCheckResponse>(
        `${baseUrl}/cib-transaction-check/?${params.toString()}`
      );

      // Strict SofizPay rule: ONLY orderStatus === 2 is valid & paid
      const status = mapSofizPayOrderStatus(data.orderStatus);
      const rawAmount = data.Amount ?? data.amount ?? 0;

      return {
        id: data.order_number || paymentId,
        provider: "sofizpay",
        status,
        paid: data.orderStatus === 2,
        amount: Number(rawAmount),
        currency: "DZD",
        raw: data,
      };
    },

    verifyWebhook(rawBody: string | Uint8Array, signature: string): WebhookEvent {
      const text =
        typeof rawBody === "string" ? rawBody : Buffer.from(rawBody).toString("utf8");
      let payload: SofizPayWebhookPayload;
      try {
        payload = JSON.parse(text) as SofizPayWebhookPayload;
      } catch (err) {
        throw new OneGateError("Invalid SofizPay webhook JSON payload.", {
          code: "INVALID_INPUT",
          provider: "sofizpay",
          retryable: false,
          cause: err,
        });
      }

      const sigToCheck = signature || payload.signature || "";
      let verified = false;

      if (options.webhookPublicKey && payload.message && sigToCheck) {
        verified = verifyRsaSignature(
          payload.message,
          sigToCheck,
          options.webhookPublicKey
        );
      } else if (options.webhookSecret && sigToCheck) {
        verified = verifyHmacSha256(rawBody, sigToCheck, options.webhookSecret);
      } else {
        throw new OneGateError(
          "SofizPay webhookPublicKey or webhookSecret is required to verify webhooks.",
          {
            code: "AUTH_ERROR",
            provider: "sofizpay",
            retryable: false,
          }
        );
      }

      if (!verified) {
        throw new OneGateError("Invalid SofizPay webhook signature.", {
          code: "WEBHOOK_SIGNATURE_INVALID",
          provider: "sofizpay",
          retryable: false,
        });
      }

      const isPaid =
        Number(payload.order_status) === 2 && payload.payment_status === "success";

      return {
        type: isPaid
          ? "payment.paid"
          : payload.payment_status === "failed"
            ? "payment.failed"
            : "unknown",
        provider: "sofizpay",
        paymentId: payload.order_number || payload.transaction_id || "",
        // SofizPay webhooks report amount in centimes -> convert to DZD
        amount:
          payload.amount !== undefined ? Number(payload.amount) / 100 : undefined,
        orderId: payload.order_id,
        raw: payload,
      };
    },
  };
}
