import { describe, expect, it, vi } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { satimAdapter } from "../index";

describe("@onegate-dz/satim", () => {
  it("enforces minimum 50 DZD (5000 centimes) before calling SATIM", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const pay = createOneGate({
      adapter: satimAdapter({
        userName: "merchant_user",
        password: "secret",
        terminalId: "E010000123",
        fetchFn: fetchMock,
      }),
    });

    await expect(
      pay.createPayment({ amount: 49, successUrl: "https://shop.dz/ok" })
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("registers order in centimes with currency 012 and verifies orderStatus === 2", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            orderId: "satim-md-order-1",
            formUrl: "https://test2.satim.dz/payment/merchants/satim/payment_fr.html?mdOrder=satim-md-order-1",
            errorCode: "0",
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            errorCode: 0,
            orderStatus: 2,
            orderNumber: "ORD100",
            amount: 150000,
          }),
          { status: 200 }
        )
      );

    const pay = createOneGate({
      adapter: satimAdapter({
        userName: "merchant_user",
        password: "secret",
        terminalId: "E010000123",
        mode: "sandbox",
        fetchFn: fetchMock,
      }),
    });

    const session = await pay.createPayment({
      amount: 1500,
      orderId: "ORD-100",
      successUrl: "https://shop.dz/ok",
    });

    expect(session.id).toBe("satim-md-order-1");
    const callInit = fetchMock.mock.calls[0]?.[1];
    const bodyParams = new URLSearchParams(String(callInit?.body));
    expect(bodyParams.get("amount")).toBe("150000");
    expect(bodyParams.get("currency")).toBe("012");
    expect(JSON.parse(bodyParams.get("jsonParams") || "{}")).toEqual({
      force_terminal_id: "E010000123",
      udf1: "ORD100",
    });

    const verification = await pay.verifyPayment("satim-md-order-1");
    expect(verification.paid).toBe(true);
    expect(verification.status).toBe("paid");
    expect(verification.amount).toBe(1500);
    expect(verification.orderId).toBe("ORD100");
  });
});
