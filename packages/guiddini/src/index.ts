import {
  OneGateError,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
} from "@onegate-dz/core";

export interface GuiddiniAdapterOptions {
  /** Guiddini `x-app-key` from epay.guiddini.dz dashboard. */
  appKey: string;
  /** Guiddini `x-app-secret` from epay.guiddini.dz dashboard. */
  appSecret: string;
  /** Optional custom base URL (defaults to `https://epay.guiddini.dz/api/payment`). */
  baseUrl?: string;
  /** Optional custom fetch implementation (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

interface GuiddiniTransactionResource {
  type?: string;
  id?: string;
  attributes?: {
    amount?: string | number;
    status?: string;
    form_url?: string;
    order_number?: string;
  };
}

interface GuiddiniApiResponse {
  data?: GuiddiniTransactionResource;
  message?: string;
  errors?: unknown;
}

const DEFAULT_GUIDDINI_BASE_URL = "https://epay.guiddini.dz/api/payment";

function mapGuiddiniStatus(status: string | undefined): PaymentStatus {
  switch ((status || "").toLowerCase()) {
    case "paid":
    case "completed":
    case "success":
    case "succeeded":
      return "paid";
    case "failed":
    case "error":
    case "declined":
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

/**
 * Creates a Guiddini Pay (`epay.guiddini.dz`) adapter for `@onegate-dz/core`.
 */
export function guiddiniAdapter(options: GuiddiniAdapterOptions): OneGateAdapter {
  if (!options?.appKey?.trim() || !options?.appSecret?.trim()) {
    throw new OneGateError("Guiddini requires both appKey and appSecret.", {
      code: "AUTH_ERROR",
      provider: "guiddini",
      retryable: false,
    });
  }

  const baseUrl = (options.baseUrl ?? DEFAULT_GUIDDINI_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchFn ?? fetch;

  async function request<T>(path: string, init: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "x-app-key": options.appKey,
          "x-app-secret": options.appSecret,
          ...(init.headers || {}),
        },
      });
    } catch (err) {
      throw new OneGateError("Unable to reach Guiddini Pay API.", {
        code: "PROVIDER_UNAVAILABLE",
        provider: "guiddini",
        retryable: true,
        cause: err,
      });
    }

    const text = await response.text();
    let json: GuiddiniApiResponse | null = null;
    try {
      json = text ? (JSON.parse(text) as GuiddiniApiResponse) : null;
    } catch {
      json = null;
    }

    if (!response.ok) {
      const msg =
        json?.message || `Guiddini API error (HTTP ${response.status})`;

      if (response.status === 401 || response.status === 403) {
        throw new OneGateError(msg, {
          code: "AUTH_ERROR",
          provider: "guiddini",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 404) {
        throw new OneGateError(msg, {
          code: "PAYMENT_NOT_FOUND",
          provider: "guiddini",
          statusCode: response.status,
          retryable: false,
        });
      }
      if (response.status === 400 || response.status === 422) {
        throw new OneGateError(msg, {
          code: "INVALID_INPUT",
          provider: "guiddini",
          statusCode: response.status,
          retryable: false,
        });
      }

      throw new OneGateError(msg, {
        code: "PROVIDER_UNAVAILABLE",
        provider: "guiddini",
        statusCode: response.status,
        retryable: true,
      });
    }

    if (!json || !json.data) {
      throw new OneGateError("Malformed JSON:API response from Guiddini Pay.", {
        code: "UNKNOWN_ERROR",
        provider: "guiddini",
        statusCode: response.status,
        retryable: true,
      });
    }

    return json as T;
  }

  return {
    provider: "guiddini",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      const data = await request<GuiddiniApiResponse>("/initiate", {
        method: "POST",
        body: JSON.stringify({
          amount: String(input.amount),
          language: input.locale || "fr",
        }),
      });

      const tx = data.data!;
      const attrs = tx.attributes;
      const checkoutUrl = attrs?.form_url;

      if (!tx.id || !checkoutUrl) {
        throw new OneGateError(
          "Guiddini /initiate did not return transaction id and form_url.",
          {
            code: "UNKNOWN_ERROR",
            provider: "guiddini",
            retryable: true,
          }
        );
      }

      return {
        id: tx.id,
        provider: "guiddini",
        checkoutUrl,
        status: mapGuiddiniStatus(attrs?.status),
        amount: Number(attrs?.amount ?? input.amount),
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const params = new URLSearchParams({ order_number: paymentId });
      const data = await request<GuiddiniApiResponse>(
        `/check?${params.toString()}`,
        { method: "GET" }
      );

      const tx = data.data!;
      const attrs = tx.attributes;
      const status = mapGuiddiniStatus(attrs?.status);

      return {
        id: tx.id || paymentId,
        provider: "guiddini",
        status,
        paid: status === "paid",
        amount: Number(attrs?.amount ?? 0),
        currency: "DZD",
        orderId: attrs?.order_number,
        raw: data,
      };
    },
  };
}
