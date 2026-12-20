import { describe, expect, it, vi } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { slickpayAdapter } from "../index";

describe("@onegate-dz/slickpay", () => {
  it("requires either defaultContact or customer info before calling API", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const pay = createOneGate({
      adapter: slickpayAdapter({
        publicKey: "sp_pub_123",
        fetchFn: fetchMock,
      }),
    });

    await expect(
      pay.createPayment({ amount: 3000, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates a sandbox invoice and verifies completed payment", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: 1,
            message: "Invoice created successfully.",
            id: 42,
            url: "https://devapi.slick-pay.com/api/v2/users/invoices/satim/payment/42XYZ",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: 1,
            data: {
              id: 42,
              amount: 10000,
              completed: 1,
              status: "completed",
            },
          }),
          { status: 200 }
        )
      );

    const pay = createOneGate({
      adapter: slickpayAdapter({
        publicKey: "sp_pub_123",
        mode: "sandbox",
        defaultContact: "37990d08-fc51-4c32-ad40-1552d13c00d1",
        webhookSecret: "wh_secret_abc",
        fetchFn: fetchMock,
      }),
    });

    const session = await pay.createPayment({
      amount: 10000,
      orderId: "ORD-42",
      description: "Pro Plan",
      successUrl: "https://shop.dz/ok",
      webhookUrl: "https://shop.dz/webhook",
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://devapi.slick-pay.com/api/v2/users/invoices",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer sp_pub_123" }),
      })
    );
    expect(session.id).toBe("42");
    expect(session.checkoutUrl).toContain("/satim/payment/42XYZ");

    const verification = await pay.verifyPayment("42");
    expect(verification.paid).toBe(true);
    expect(verification.status).toBe("paid");
    expect(verification.amount).toBe(10000);
  });

  it("verifies Slick-Pay webhook_signature in constant time", async () => {
    const pay = createOneGate({
      adapter: slickpayAdapter({
        publicKey: "sp_pub_123",
        webhookSecret: "wh_secret_abc",
      }),
    });

    const rawBody = JSON.stringify({ id: 42, amount: 10000, completed: 1 });
    const event = await pay.verifyWebhook(rawBody, "wh_secret_abc");

    expect(event.type).toBe("payment.paid");
    expect(event.paymentId).toBe("42");
    expect(event.amount).toBe(10000);

    await expect(
      pay.verifyWebhook(rawBody, "wrong_secret")
    ).rejects.toMatchObject({ code: "WEBHOOK_SIGNATURE_INVALID" });
  });
});
