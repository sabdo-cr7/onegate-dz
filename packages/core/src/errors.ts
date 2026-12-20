import type { PaymentProviderId } from "./types";

export type OneGateErrorCode =
  | "INVALID_INPUT"
  | "AUTH_ERROR"
  | "PROVIDER_UNAVAILABLE"
  | "PAYMENT_NOT_FOUND"
  | "WEBHOOK_SIGNATURE_INVALID"
  | "WEBHOOK_NOT_SUPPORTED"
  | "ALL_PROVIDERS_FAILED"
  | "UNKNOWN_ERROR";

export interface OneGateErrorOptions {
  code: OneGateErrorCode;
  provider?: PaymentProviderId;
  statusCode?: number;
  retryable?: boolean;
  cause?: unknown;
}

export class OneGateError extends Error {
  public readonly code: OneGateErrorCode;
  public readonly provider?: PaymentProviderId;
  public readonly statusCode?: number;
  public readonly retryable: boolean;

  constructor(message: string, options: OneGateErrorOptions) {
    super(message, { cause: options.cause });
    this.name = "OneGateError";
    this.code = options.code;
    this.provider = options.provider;
    this.statusCode = options.statusCode;
    this.retryable =
      options.retryable ??
      (options.code === "PROVIDER_UNAVAILABLE" || options.code === "UNKNOWN_ERROR");
  }
}
