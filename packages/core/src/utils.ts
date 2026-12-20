import { createHmac, timingSafeEqual } from "node:crypto";
import { OneGateError } from "./errors";
import type { CreatePaymentInput } from "./types";

/**
 * Validates common payment creation fields before sending to any provider.
 */
export function validateCreatePaymentInput(input: CreatePaymentInput): void {
  if (!input || typeof input !== "object") {
    throw new OneGateError("Payment input must be an object.", {
      code: "INVALID_INPUT",
      retryable: false,
    });
  }

  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new OneGateError("Payment amount must be a positive finite number in DZD.", {
      code: "INVALID_INPUT",
      retryable: false,
    });
  }

  if (input.currency && input.currency !== "DZD") {
    throw new OneGateError(`Unsupported currency "${input.currency}". Only "DZD" is supported.`, {
      code: "INVALID_INPUT",
      retryable: false,
    });
  }

  assertValidHttpUrl(input.successUrl, "successUrl");

  if (input.failureUrl) {
    assertValidHttpUrl(input.failureUrl, "failureUrl");
  }
  if (input.webhookUrl) {
    assertValidHttpUrl(input.webhookUrl, "webhookUrl");
  }
}

function assertValidHttpUrl(value: string, fieldName: string): void {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Invalid protocol");
    }
  } catch {
    throw new OneGateError(`"${fieldName}" must be a valid http(s) URL.`, {
      code: "INVALID_INPUT",
      retryable: false,
    });
  }
}

/**
 * Constant-time HMAC-SHA256 verification for gateway webhook signatures.
 */
export function verifyHmacSha256(
  rawBody: string | Uint8Array,
  signatureHeader: string,
  secret: string
): boolean {
  if (!signatureHeader || !secret) {
    return false;
  }

  const normalizedSig = signatureHeader.trim().replace(/^sha256=/i, "");
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");

  const sigBuf = Buffer.from(normalizedSig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (sigBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(sigBuf, expectedBuf);
}

/**
 * Wraps `fetch` with a strict timeout using `AbortController` so hung gateways
 * fail fast and trigger automatic failover cleanly.
 */
export async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  provider: string,
  timeoutMs: number = 15_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchImpl(url, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    throw new OneGateError(
      isAbort
        ? `${provider} API request timed out after ${timeoutMs}ms.`
        : `Unable to reach ${provider} API.`,
      {
        code: "PROVIDER_UNAVAILABLE",
        provider,
        retryable: true,
        cause: err,
      }
    );
  } finally {
    clearTimeout(timer);
  }
}
