import { OneGateError } from "./errors";
import type {
  CreatePaymentInput,
  OneGateAdapter,
  PaymentProviderId,
  PaymentSession,
  PaymentVerification,
  WebhookEvent,
} from "./types";
import { validateCreatePaymentInput } from "./utils";

export interface OneGateOptions {
  /** Primary adapter (or use `adapters` to register multiple providers). */
  adapter?: OneGateAdapter;
  /** Ordered list of adapters; the first is primary. */
  adapters?: OneGateAdapter[];
  /**
   * Explicitly opt in to automatic failover across `adapters` on retryable errors.
   * Defaults to `false` for financial safety (no silent provider switching).
   */
  enableFallback?: boolean;
  /** Optional hook invoked whenever createPayment fails over (only when `enableFallback: true`). */
  onFallback?: (
    error: unknown,
    failedProvider: PaymentProviderId,
    nextProvider: PaymentProviderId
  ) => void;
}

export interface OneGateClient {
  readonly providers: PaymentProviderId[];
  createPayment(
    input: CreatePaymentInput,
    preferredProvider?: PaymentProviderId
  ): Promise<PaymentSession>;
  verifyPayment(
    paymentId: string,
    provider?: PaymentProviderId
  ): Promise<PaymentVerification>;
  verifyWebhook(
    rawBody: string | Uint8Array,
    signature: string,
    provider?: PaymentProviderId
  ): Promise<WebhookEvent>;
}

/**
 * Creates a unified OneGate DZ payment client with optional automatic failover.
 */
export function createOneGate(options: OneGateOptions): OneGateClient {
  const list = options.adapters?.length
    ? [...options.adapters]
    : options.adapter
      ? [options.adapter]
      : [];

  if (list.length === 0) {
    throw new OneGateError("At least one payment adapter must be provided to createOneGate().", {
      code: "INVALID_INPUT",
      retryable: false,
    });
  }

  const byProvider = new Map<PaymentProviderId, OneGateAdapter>();
  for (const adapter of list) {
    byProvider.set(adapter.provider, adapter);
  }

  function resolveAdapter(provider?: PaymentProviderId): OneGateAdapter {
    if (!provider) {
      return list[0]!;
    }
    const found = byProvider.get(provider);
    if (!found) {
      throw new OneGateError(`Adapter "${provider}" is not registered in this OneGate client.`, {
        code: "INVALID_INPUT",
        provider,
        retryable: false,
      });
    }
    return found;
  }

  return {
    providers: list.map((a) => a.provider),

    async createPayment(
      input: CreatePaymentInput,
      preferredProvider?: PaymentProviderId
    ): Promise<PaymentSession> {
      validateCreatePaymentInput(input);

      const enableFallback = options.enableFallback === true;
      const ordered = preferredProvider
        ? [resolveAdapter(preferredProvider)]
        : enableFallback
          ? list
          : [list[0]!];

      const errors: Array<{ provider: PaymentProviderId; error: unknown }> = [];

      for (let i = 0; i < ordered.length; i++) {
        const current = ordered[i]!;
        try {
          return await current.createPayment({
            ...input,
            currency: input.currency ?? "DZD",
          });
        } catch (err) {
          if (!enableFallback || (err instanceof OneGateError && !err.retryable)) {
            throw err;
          }
          errors.push({ provider: current.provider, error: err });
          const next = ordered[i + 1];
          if (next) {
            options.onFallback?.(err, current.provider, next.provider);
          }
        }
      }

      const last = errors[errors.length - 1];
      throw new OneGateError(
        `All payment providers failed (${errors.map((e) => e.provider).join(", ")}).`,
        {
          code: "ALL_PROVIDERS_FAILED",
          provider: last?.provider,
          cause: last?.error,
          retryable: true,
        }
      );
    },

    async verifyPayment(
      paymentId: string,
      provider?: PaymentProviderId
    ): Promise<PaymentVerification> {
      if (!paymentId || !paymentId.trim()) {
        throw new OneGateError("paymentId is required.", {
          code: "INVALID_INPUT",
          retryable: false,
        });
      }
      const adapter = resolveAdapter(provider);
      return adapter.verifyPayment(paymentId);
    },

    async verifyWebhook(
      rawBody: string | Uint8Array,
      signature: string,
      provider?: PaymentProviderId
    ): Promise<WebhookEvent> {
      const adapter = resolveAdapter(provider);
      if (!adapter.verifyWebhook) {
        throw new OneGateError(
          `Provider "${adapter.provider}" does not support webhook verification.`,
          {
            code: "WEBHOOK_NOT_SUPPORTED",
            provider: adapter.provider,
            retryable: false,
          }
        );
      }
      return adapter.verifyWebhook(rawBody, signature);
    },
  };
}
