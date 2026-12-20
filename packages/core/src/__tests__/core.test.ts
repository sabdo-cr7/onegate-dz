import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  OneGateError,
  createOneGate,
  fetchWithTimeout,
  verifyHmacSha256,
  type OneGateAdapter,
} from "../index";

function makeMockAdapter(
  provider: string,
  overrides: Partial<OneGateAdapter> = {}
): OneGateAdapter {
  return {
    provider,
    async createPayment(input) {
      return {
        id: `${provider}_pay_123`,
        provider,
        checkoutUrl: `https://${provider}.test/pay/123`,
        status: "pending",
        amount: input.amount,
        currency: "DZD",
      };
    },
    async verifyPayment(paymentId) {
      return {
        id: paymentId,
        provider,
        status: "paid",
        paid: true,
        amount: 2500,
        currency: "DZD",
      };
    },
    ...overrides,
  };
}

describe("@onegate-dz/core", () => {
  it("validates amount and URLs before calling any adapter", async () => {
    const adapter = makeMockAdapter("chargily");
    const spy = vi.spyOn(adapter, "createPayment");
    const client = createOneGate({ adapter });

    await expect(
      client.createPayment({ amount: 0, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      client.createPayment({ amount: 1500, successUrl: "not-a-url" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(spy).not.toHaveBeenCalled();
  });

  it("creates and verifies a payment with the primary adapter", async () => {
    const client = createOneGate({ adapter: makeMockAdapter("ocpay") });

    const session = await client.createPayment({
      amount: 2500,
      successUrl: "https://shop.dz/success",
      orderId: "ORD-1",
    });

    expect(session.provider).toBe("ocpay");
    expect(session.currency).toBe("DZD");
    expect(session.amount).toBe(2500);

    const verification = await client.verifyPayment(session.id);
    expect(verification.paid).toBe(true);
    expect(verification.status).toBe("paid");
  });

  it("does NOT switch providers automatically when enableFallback is false (default)", async () => {
    const primary = makeMockAdapter("chargily", {
      async createPayment() {
        throw new OneGateError("Gateway timeout", {
          code: "PROVIDER_UNAVAILABLE",
          provider: "chargily",
          retryable: true,
        });
      },
    });
    const backup = makeMockAdapter("slickpay");
    const backupSpy = vi.spyOn(backup, "createPayment");
    const onFallback = vi.fn();

    const client = createOneGate({
      adapters: [primary, backup],
      onFallback,
    });

    await expect(
      client.createPayment({ amount: 4000, successUrl: "https://shop.dz/success" })
    ).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      provider: "chargily",
    });

    expect(backupSpy).not.toHaveBeenCalled();
    expect(onFallback).not.toHaveBeenCalled();
  });

  it("falls back to secondary adapter ONLY when enableFallback is explicitly true", async () => {
    const primary = makeMockAdapter("chargily", {
      async createPayment() {
        throw new OneGateError("Gateway timeout", {
          code: "PROVIDER_UNAVAILABLE",
          provider: "chargily",
          retryable: true,
        });
      },
    });
    const backup = makeMockAdapter("slickpay");
    const onFallback = vi.fn();

    const client = createOneGate({
      adapters: [primary, backup],
      enableFallback: true,
      onFallback,
    });

    const session = await client.createPayment({
      amount: 4000,
      successUrl: "https://shop.dz/success",
    });

    expect(session.provider).toBe("slickpay");
    expect(onFallback).toHaveBeenCalledTimes(1);
    expect(onFallback).toHaveBeenCalledWith(
      expect.any(OneGateError),
      "chargily",
      "slickpay"
    );
  });

  it("does not fall back on non-retryable errors", async () => {
    const primary = makeMockAdapter("chargily", {
      async createPayment() {
        throw new OneGateError("Invalid API key", {
          code: "AUTH_ERROR",
          provider: "chargily",
          retryable: false,
        });
      },
    });
    const backup = makeMockAdapter("slickpay");
    const backupSpy = vi.spyOn(backup, "createPayment");

    const client = createOneGate({ adapters: [primary, backup] });

    await expect(
      client.createPayment({ amount: 1000, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "AUTH_ERROR" });

    expect(backupSpy).not.toHaveBeenCalled();
  });

  it("verifies HMAC-SHA256 webhook signatures in constant time", () => {
    const secret = "super_secret_key";
    const body = JSON.stringify({ event: "checkout.paid", amount: 2500 });
    const sig = createHmac("sha256", secret).update(body).digest("hex");

    expect(verifyHmacSha256(body, sig, secret)).toBe(true);
    expect(verifyHmacSha256(body, `sha256=${sig}`, secret)).toBe(true);
    expect(verifyHmacSha256(body, "invalid_signature", secret)).toBe(false);
    expect(verifyHmacSha256(body, sig, "")).toBe(false);
  });

  it("aborts hung gateway requests with retryable PROVIDER_UNAVAILABLE on timeout", async () => {
    const hangingFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });

    await expect(
      fetchWithTimeout(hangingFetch, "https://example.test", {}, "chargily", 25)
    ).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      provider: "chargily",
      retryable: true,
    });
  });
});
