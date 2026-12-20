import {
  OneGateError,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentMode,
  type PaymentSession,
  type PaymentStatus,
  type PaymentVerification,
} from "@onegate-dz/core";

export interface SatimAdapterOptions {
  /** SATIM/Bank merchant API username. */
  userName: string;
  /** SATIM/Bank merchant API password. */
  password: string;
  /** Assigned SATIM Terminal ID (`force_terminal_id`, e.g., `E010XXXXXX`). */
  terminalId: string;
  /** Defaults to `"sandbox"` (`https://test2.satim.dz/payment/rest`). */
  mode?: PaymentMode;
  /** Confirmation endpoint (`"confirmOrder.do"` by default, or `"getOrderStatusExtended.do"`). */
  verifyEndpoint?: "confirmOrder.do" | "getOrderStatusExtended.do";
  /** Optional custom base URL. */
  baseUrl?: string;
  /** Optional custom fetch implementation (useful for testing or custom runtimes). */
  fetchFn?: typeof fetch;
}

interface SatimRegisterResponse {
  orderId?: string;
  formUrl?: string;
  errorCode?: string | number;
  errorMessage?: string;
}

interface SatimStatusResponse {
  orderStatus?: number;
  orderNumber?: string;
  amount?: number;
  Amount?: number;
  errorCode?: string | number;
  errorMessage?: string;
  params?: {
    respCode?: string;
    udf1?: string;
  };
  respCode?: string;
}

const SATIM_BASE_URLS: Record<PaymentMode, string> = {
  sandbox: "https://test2.satim.dz/payment/rest",
  live: "https://cib.satim.dz/payment/rest",
};

const MIN_SATIM_DZD = 50; // 5000 centimes

function sanitizeAlphanumeric(value: string, maxLen: number): string {
  const cleaned = value.replace(/[^a-zA-Z0-9]/g, "");
  return cleaned.slice(0, maxLen) || `ORD${Date.now().toString(36).toUpperCase()}`.slice(0, maxLen);
}

function mapSatimOrderStatus(orderStatus: number | undefined): PaymentStatus {
  switch (orderStatus) {
    case 2:
      return "paid";
    case 3:
    case 6:
      return "failed";
    case 4:
      return "refunded";
    case 5:
      return "canceled";
    default:
      return "pending";
  }
}

/**
 * Creates a direct SATIM Algeria (CIB / Edahabia) adapter for `@onegate-dz/core`.
 */
export function satimAdapter(options: SatimAdapterOptions): OneGateAdapter {
  if (!options?.userName?.trim() || !options?.password?.trim() || !options?.terminalId?.trim()) {
    throw new OneGateError("SATIM requires userName, password, and terminalId.", {
      code: "AUTH_ERROR",
      provider: "satim",
      retryable: false,
    });
  }

  const mode: PaymentMode = options.mode ?? "sandbox";
  const baseUrl = (options.baseUrl ?? SATIM_BASE_URLS[mode]).replace(/\/+$/, "");
  const verifyEndpoint = options.verifyEndpoint ?? "confirmOrder.do";
  const fetchImpl = options.fetchFn ?? fetch;

  async function callSatim<T>(endpoint: string, params: URLSearchParams): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: params.toString(),
      });
    } catch (err) {
      throw new OneGateError("Unable to reach SATIM gateway.", {
        code: "PROVIDER_UNAVAILABLE",
        provider: "satim",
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

    if (!response.ok || !json) {
      throw new OneGateError(`SATIM HTTP error ${response.status}`, {
        code: "PROVIDER_UNAVAILABLE",
        provider: "satim",
        statusCode: response.status,
        retryable: true,
      });
    }

    return json as T;
  }

  return {
    provider: "satim",

    async createPayment(input: CreatePaymentInput): Promise<PaymentSession> {
      if (input.amount < MIN_SATIM_DZD) {
        throw new OneGateError(`SATIM minimum transaction amount is ${MIN_SATIM_DZD} DZD (5000 centimes).`, {
          code: "INVALID_INPUT",
          provider: "satim",
          retryable: false,
        });
      }

      const amountInCentimes = Math.round(input.amount * 100);
      const rawOrderRef = input.orderId || `ORD${Date.now()}`;
      const orderNumber = sanitizeAlphanumeric(rawOrderRef, 32);
      const udf1 = sanitizeAlphanumeric(rawOrderRef, 20);

      const jsonParams = JSON.stringify({
        force_terminal_id: options.terminalId,
        udf1,
      });

      const params = new URLSearchParams({
        userName: options.userName,
        password: options.password,
        orderNumber,
        amount: String(amountInCentimes),
        currency: "012",
        returnUrl: input.successUrl,
        failUrl: input.failureUrl || input.successUrl,
        language: input.locale || "fr",
        jsonParams,
      });

      if (input.description) {
        params.set("description", input.description);
      }

      const data = await callSatim<SatimRegisterResponse>("register.do", params);
      const errCode = Number(data.errorCode ?? 0);

      if (errCode !== 0) {
        const msg = data.errorMessage || `SATIM errorCode ${errCode}`;
        if (errCode === 5) {
          throw new OneGateError(msg, {
            code: "AUTH_ERROR",
            provider: "satim",
            retryable: false,
          });
        }
        throw new OneGateError(msg, {
          code: "INVALID_INPUT",
          provider: "satim",
          retryable: false,
        });
      }

      if (!data.orderId || !data.formUrl) {
        throw new OneGateError("SATIM register.do did not return orderId and formUrl.", {
          code: "UNKNOWN_ERROR",
          provider: "satim",
          retryable: true,
        });
      }

      return {
        id: data.orderId,
        provider: "satim",
        checkoutUrl: data.formUrl,
        status: "pending",
        amount: input.amount,
        currency: "DZD",
        raw: data,
      };
    },

    async verifyPayment(paymentId: string): Promise<PaymentVerification> {
      const params = new URLSearchParams({
        userName: options.userName,
        password: options.password,
        orderId: paymentId,
        language: "FR",
      });

      const data = await callSatim<SatimStatusResponse>(verifyEndpoint, params);
      const errCode = Number(data.errorCode ?? 0);
      const status = errCode === 0 ? mapSatimOrderStatus(data.orderStatus) : "failed";
      const centimes = Number(data.amount ?? data.Amount ?? 0);

      return {
        id: paymentId,
        provider: "satim",
        status,
        paid: errCode === 0 && data.orderStatus === 2,
        amount: centimes / 100,
        currency: "DZD",
        orderId: data.orderNumber || data.params?.udf1,
        raw: data,
      };
    },
  };
}
