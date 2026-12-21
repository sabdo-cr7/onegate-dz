import {
  OneGateError,
  fetchWithTimeout,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
} from "@onegate-dz/core";

export interface OcpayAdapterOptions {
  /** OneClickDZ API Key passed in the `X-Access-Token` header. */
  apiKey: string;
  /** Fee allocation mode (`"NO_FEE"` by default, or provider-supported fee mode). */
  feeMode?: string;
  /** Optional success message shown on OCPay checkout completion. */
  successMessage?: string;
  /** Optional custom base URL (defaults to `https://api.oneclickdz.com/v3/ocpay`). */
  baseUrl?: string;
  /** Optional request timeout in milliseconds (defaults to `15000`). */
  timeoutMs?: number;
  /** Optional custom fetch implementation (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

interface OcpayApiWrapper<T> {
  success?: boolean;
  data?: T;
  error?: {
    code?: string;
    message?: string;
  };
  message?: string;
}

interface OcpayPaymentLink {
  uid?: string;
  ref?: string;
  isSandbox?: boolean;
  productInfo?: {
    title?: string;
    description?: string;
    amount?: number;
  };
  feeMode?: string;
  successMessage?: string;
  redirectUrl?: string;
  time?: string;
}

interface OcpayCreateLinkData {
  paymentLink?: OcpayPaymentLink;
  paymentUrl?: string;
  url?: string;
  paymentRef?: string;
  ref?: string;
  id?: string;
  status?: string;
  amount?: number;
}

interface OcpayTransactionDetails {
  amount?: number;
  currency?: string;
  isSandbox?: boolean;
  paidAt?: string;
}

interface OcpayCheckPaymentData {
  status?: string;
  message?: string;
  amount?: number;
  currency?: string;
  paymentRef?: string;
  ref?: string;
  paidAt?: string;
  transactionDetails?: OcpayTransactionDetails;
}

const DEFAULT_OCPAY_BASE_URL = "https://api.oneclickdz.com/v3/ocpay";
const MIN_OCPAY_AMOUNT = 100;
const MAX_OCPAY_AMOUNT = 500_000;

function mapOcpayStatus(status: string | undefined): PaymentStatus {
  switch ((status || "").toUpperCase()) {
    case "CONFIRMED":
    case "PAID":
    case "SUCCESS":
      return "paid";
    case "FAILED":
    case "REJECTED":
    case "ERROR":
      return "failed";
    case "CANCELED":
    case "CANCELLED":
      return "canceled";
    case "EXPIRED":
      return "expired";
    default:
      return "pending";
  }
}

/**
 * Creates a OneClickDZ OCPay (Navio) v3 adapter for `@onegate-dz/core`.
 */
export function ocpayAdapter(options: OcpayAdapterOptions): OneGateAdapter {
  if (!options?.apiKey || !options.apiKey.trim()) {
    throw new OneGateError("OneClickDZ OCPay apiKey is required.", {
      code: "AUTH_ERROR",
      provider: "ocpay",
      retryable: false,
    });
  }

  const baseUrl = (options.baseUrl ?? DEFAULT_OCPAY_BASE_URL).replace(/\/+$/, "");
  const fetchImpl = options.fetchFn ?? fetch;

  async function request<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetchWithTimeout(
      fetchImpl,
      `${baseUrl}${path}`,
      {
        ...init,
        headers: {
          "X-Access-Token": options.apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
          ...(init.headers || {}),
        },
      },
      "ocpay",
      options.timeoutMs
    );

    const text = await response.text();
    let json: OcpayApiWrapper<T> | null = null;
    try {
      json = text ? (JSON.parse(text) as OcpayApiWrapper<T>) : null;
    } catch {
      json = null;
    }

    const apiErrCode = json?.error?.code;
    const apiErrMsg =
      json?.error?.message ||
      json?.message ||
      `OneClickDZ OCPay API error (HTTP ${response.status})`;

    if (!response.ok || json?.success === false) {
      if (response.status === 401) {
        throw new OneGateError(apiErrMsg, {
          code: "AUTH_ERROR",
          provider: "ocpay",
          statusCode: response.status,
          retryable: false,
        });
      }

      if (response.status === 403) {
        if (apiErrCode === "DUPLICATED_REF") {
          throw new OneGateError(apiErrMsg, {
            code: "INVALID_INPUT",
            provider: "ocpay",
            statusCode: response.status,
            retryable: false,
          });
        }
        throw new OneGateError(apiErrMsg, {
          code: "AUTH_ERROR",
          provider: "ocpay",
          statusCode: response.status,
          retryable: false,
        });
      }

      if (response.status === 404) {
        throw new OneGateError(apiErrMsg, {
          code: "PAYMENT_NOT_FOUND",
          provider: "ocpay",
          statusCode: response.status,
          retryable: false,
        });
      }

      if (response.status === 400 || response.status === 422 || apiErrCode === "ERR_VALIDATION") {
        throw new OneGateError(apiErrMsg, {
          code: "INVALID_INPUT",
          provider: "ocpay",
          statusCode: response.status,
          retryable: false,
        });
      }

      throw new OneGateError(apiErrMsg, {
        code: "PROVIDER_UNAVAILABLE",
        provider: "ocpay",
        statusCode: response.status,
        retryable: true,
      });
    }

    if (!json) {
      throw new OneGateError("Malformed response from OneClickDZ OCPay API.", {
        code: "UNKNOWN_ERROR",
        provider: "ocpay",
        statusCode: response.status,
        retryable: true,
      });
    }

    return (json.data !== undefined ? json.data : json) as T;
  }

  return {
    provider: "ocpay",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      // Strict OneClickDZ v3 validation: live API enforces integer >= 100 DZD (docs mention 500)
      if (
        !Number.isInteger(input.amount) ||
        input.amount < MIN_OCPAY_AMOUNT ||
        input.amount > MAX_OCPAY_AMOUNT
      ) {
        throw new OneGateError(
          `OneClickDZ OCPay amount must be an integer between ${MIN_OCPAY_AMOUNT} and ${MAX_OCPAY_AMOUNT} DZD.`,
          {
            code: "INVALID_INPUT",
            provider: "ocpay",
            retryable: false,
          }
        );
      }

      const title = (
        input.description ||
        input.orderId ||
        `Order ${input.amount} DZD`
      ).trim();

      if (!title) {
        throw new OneGateError("OneClickDZ OCPay requires a non-empty order title.", {
          code: "INVALID_INPUT",
          provider: "ocpay",
          retryable: false,
        });
      }

      const body: Record<string, unknown> = {
        productInfo: {
          title,
          description: input.description || title,
          amount: input.amount,
        },
        feeMode: options.feeMode ?? "NO_FEE",
        redirectUrl: input.successUrl,
      };
      if (options.successMessage) {
        body.successMessage = options.successMessage;
      }
      if (input.orderId) {
        body.ref = input.orderId;
      }

      const data = await request<OcpayCreateLinkData>("/createLink", {
        method: "POST",
        body: JSON.stringify(body),
      });

      const checkoutUrl = data.paymentUrl || data.url;
      const paymentRef =
        data.paymentRef || data.paymentLink?.ref || data.ref || data.id;
      const resolvedAmount =
        data.amount ?? data.paymentLink?.productInfo?.amount ?? input.amount;

      if (!checkoutUrl || !paymentRef) {
        throw new OneGateError(
          "OneClickDZ OCPay did not return paymentUrl and paymentRef.",
          {
            code: "UNKNOWN_ERROR",
            provider: "ocpay",
            retryable: true,
          }
        );
      }

      return {
        id: paymentRef,
        provider: "ocpay",
        checkoutUrl,
        status: mapOcpayStatus(data.status),
        amount: Number(resolvedAmount),
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const data = await request<OcpayCheckPaymentData>(
        `/checkPayment/${encodeURIComponent(paymentId)}`,
        { method: "GET" }
      );

      const status = mapOcpayStatus(data.status);
      const resolvedAmount = data.transactionDetails?.amount ?? data.amount ?? 0;

      return {
        id: data.paymentRef || paymentId,
        provider: "ocpay",
        status,
        paid: status === "paid",
        amount: Number(resolvedAmount),
        currency: "DZD",
        orderId: data.ref,
        paidAt: data.paidAt || data.transactionDetails?.paidAt,
        raw: data,
      };
    },
  };
}
