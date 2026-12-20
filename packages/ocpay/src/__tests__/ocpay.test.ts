import { describe, expect, it, vi } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { ocpayAdapter } from "../index";

describe("@onegate-dz/ocpay", () => {
  it("enforces strict integer DZD bounds (500..500,000) before calling API", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const pay = createOneGate({
      adapter: ocpayAdapter({ apiKey: "oc_key_123", fetchFn: fetchMock }),
    });

    await expect(
      pay.createPayment({ amount: 499, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      pay.createPayment({ amount: 500001, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      pay.createPayment({ amount: 1500.5, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates a payment link and verifies CONFIRMED vs PENDING status", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              paymentUrl: "https://ocpay.oneclickdz.com/pay/REF-777",
              paymentRef: "REF-777",
              status: "PENDING",
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              paymentRef: "REF-777",
              ref: "ORD-777",
              status: "PENDING",
              amount: 2000,
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              paymentRef: "REF-777",
              ref: "ORD-777",
              status: "CONFIRMED",
              amount: 2000,
              paidAt: "2026-12-20T16:00:00Z",
            },
          }),
          { status: 200 }
        )
      );

    const pay = createOneGate({
      adapter: ocpayAdapter({ apiKey: "oc_key_123", fetchFn: fetchMock }),
    });

    const session = await pay.createPayment({
      amount: 2000,
      orderId: "ORD-777",
      description: "Wallet Topup",
      successUrl: "https://shop.dz/ok",
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://api.oneclickdz.com/v3/ocpay/createLink",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-Access-Token": "oc_key_123" }),
        body: JSON.stringify({
          productInfo: {
            title: "Wallet Topup",
            description: "Wallet Topup",
            amount: 2000,
          },
          feeMode: "NO_FEE",
          redirectUrl: "https://shop.dz/ok",
          ref: "ORD-777",
        }),
      })
    );
    expect(session.id).toBe("REF-777");
    expect(session.checkoutUrl).toBe("https://ocpay.oneclickdz.com/pay/REF-777");

    const pending = await pay.verifyPayment("REF-777");
    expect(pending.paid).toBe(false);
    expect(pending.status).toBe("pending");

    const confirmed = await pay.verifyPayment("REF-777");
    expect(confirmed.paid).toBe(true);
    expect(confirmed.status).toBe("paid");
    expect(confirmed.orderId).toBe("ORD-777");
  });

  it("maps 401 AUTH_ERROR and 403 DUPLICATED_REF as non-retryable errors", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            error: { code: "INVALID_ACCESS_TOKEN", message: "Invalid key" },
          }),
          { status: 401 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            error: { code: "DUPLICATED_REF", message: "Ref already used" },
          }),
          { status: 403 }
        )
      );

    const pay = createOneGate({
      adapter: ocpayAdapter({ apiKey: "bad_key", fetchFn: fetchMock }),
    });

    await expect(
      pay.createPayment({ amount: 1000, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "AUTH_ERROR", retryable: false });

    await expect(
      pay.createPayment({ amount: 1000, orderId: "DUP-1", successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT", retryable: false });
  });
});
