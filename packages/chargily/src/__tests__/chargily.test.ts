import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { chargilyAdapter } from "../index";

describe("@onegate-dz/chargily", () => {
  it("creates and verifies a checkout against Chargily V2 sandbox endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "01hj5n7cqpaf0mt2d0xx85tgz8",
            entity: "checkout",
            amount: 2500,
            currency: "dzd",
            status: "pending",
            checkout_url: "https://pay.chargily.net/test/checkouts/01hj5n7cqpaf0mt2d0xx85tgz8/pay",
          }),
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "01hj5n7cqpaf0mt2d0xx85tgz8",
            amount: 2500,
            currency: "dzd",
            status: "paid",
            payment_method: "edahabia",
            metadata: { orderId: "ORD-99" },
          }),
          { status: 200 }
        )
      );

    const pay = createOneGate({
      adapter: chargilyAdapter({
        apiKey: "test_sk_123456",
        mode: "sandbox",
        fetchFn: fetchMock,
      }),
    });

    const session = await pay.createPayment({
      amount: 2500,
      orderId: "ORD-99",
      paymentMethod: "edahabia",
      successUrl: "https://shop.dz/success",
      webhookUrl: "https://shop.dz/webhook",
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://pay.chargily.net/test/api/v2/checkouts",
      expect.objectContaining({ method: "POST" })
    );
    expect(session.id).toBe("01hj5n7cqpaf0mt2d0xx85tgz8");
    expect(session.checkoutUrl).toContain("/checkouts/");

    const verification = await pay.verifyPayment(session.id);
    expect(verification.paid).toBe(true);
    expect(verification.paymentMethod).toBe("edahabia");
    expect(verification.orderId).toBe("ORD-99");
  });

  it("verifies valid Chargily webhook signatures and rejects tampered payloads", async () => {
    const secret = "test_sk_webhook_secret";
    const pay = createOneGate({
      adapter: chargilyAdapter({ apiKey: secret }),
    });

    const rawBody = JSON.stringify({
      id: "evt_1",
      type: "checkout.paid",
      data: {
        id: "chk_123",
        amount: 5000,
        status: "paid",
        metadata: { orderId: "ORD-500" },
      },
    });
    const signature = createHmac("sha256", secret).update(rawBody).digest("hex");

    const event = await pay.verifyWebhook(rawBody, signature);
    expect(event.type).toBe("payment.paid");
    expect(event.paymentId).toBe("chk_123");
    expect(event.amount).toBe(5000);
    expect(event.orderId).toBe("ORD-500");

    await expect(
      pay.verifyWebhook(rawBody, "bad_sig")
    ).rejects.toMatchObject({ code: "WEBHOOK_SIGNATURE_INVALID" });
  });
});
