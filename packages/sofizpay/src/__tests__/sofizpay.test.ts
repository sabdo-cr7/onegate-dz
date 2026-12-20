import { createSign, generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { sofizpayAdapter } from "../index";

describe("@onegate-dz/sofizpay", () => {
  it("requires customer full_name, phone, and email before calling API", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const pay = createOneGate({
      adapter: sofizpayAdapter({ account: "G123456", fetchFn: fetchMock }),
    });

    await expect(
      pay.createPayment({ amount: 1500, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates a transaction and strictly requires orderStatus === 2 for paid", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            transaction_id: "tx_100",
            order_number: "2517039448",
            checkout_url: "https://www.sofizpay.com/checkout/2517039448",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            order_number: "2517039448",
            orderStatus: 3,
            Amount: "2333.25",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            order_number: "2517039448",
            orderStatus: 2,
            Amount: "2333.25",
          }),
          { status: 200 }
        )
      );

    const pay = createOneGate({
      adapter: sofizpayAdapter({
        account: "G123456",
        fetchFn: fetchMock,
      }),
    });

    const session = await pay.createPayment({
      amount: 2333.25,
      orderId: "ORD-2333",
      description: "Very long description that exceeds twenty-eight bytes",
      customer: {
        name: "Ahmed Benali",
        phone: "+213555123456",
        email: "ahmed@example.com",
      },
      successUrl: "https://shop.dz/ok",
    });

    expect(session.id).toBe("2517039448");
    const calledUrl = String(fetchMock.mock.calls[0]?.[0]);
    const parsed = new URL(calledUrl);
    expect(parsed.searchParams.get("redirect")).toBe("no");
    expect(Buffer.byteLength(parsed.searchParams.get("memo") || "", "utf8")).toBeLessThanOrEqual(28);

    const failedCheck = await pay.verifyPayment("2517039448");
    expect(failedCheck.paid).toBe(false);
    expect(failedCheck.status).toBe("failed");

    const paidCheck = await pay.verifyPayment("2517039448");
    expect(paidCheck.paid).toBe(true);
    expect(paidCheck.status).toBe("paid");
    expect(paidCheck.amount).toBe(2333.25);
  });

  it("verifies RSA-SHA256 webhook signatures and converts centimes to DZD", async () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();

    const message = "cibsuccess1500005965287001";
    const signer = createSign("RSA-SHA256");
    signer.update(message, "utf8");
    signer.end();
    const signature = signer.sign(privateKey, "base64");

    const pay = createOneGate({
      adapter: sofizpayAdapter({
        account: "G123456",
        webhookPublicKey: publicPem,
      }),
    });

    const rawBody = JSON.stringify({
      event: "cib.payment.updated",
      payment_status: "success",
      order_id: "satim_order_1",
      order_number: "5965287001",
      order_status: 2,
      amount: 150000,
      message,
      signature,
    });

    const event = await pay.verifyWebhook(rawBody, signature);
    expect(event.type).toBe("payment.paid");
    expect(event.paymentId).toBe("5965287001");
    expect(event.amount).toBe(1500);
    expect(event.orderId).toBe("satim_order_1");

    await expect(
      pay.verifyWebhook(rawBody, "invalid_rsa_sig")
    ).rejects.toMatchObject({ code: "WEBHOOK_SIGNATURE_INVALID" });
  });
});
