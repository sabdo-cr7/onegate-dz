import { describe, expect, it, vi } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { guiddiniAdapter } from "../index";

describe("@onegate-dz/guiddini", () => {
  it("initiates a payment with x-app-key and x-app-secret and verifies status", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              type: "transaction",
              id: "YIFXM5E7ZA8KWS8C4SC4",
              attributes: {
                amount: "2500",
                status: "processing",
                form_url: "https://test.satim.dz/payment/merchants/merchant1/payment_fr.html?mdOrder=Tox9kr",
              },
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              type: "transaction",
              id: "YIFXM5E7ZA8KWS8C4SC4",
              attributes: {
                amount: "2500",
                status: "paid",
                order_number: "1BU9MF7NVHA8",
              },
            },
          }),
          { status: 200 }
        )
      );

    const pay = createOneGate({
      adapter: guiddiniAdapter({
        appKey: "gdn_key_1",
        appSecret: "gdn_sec_1",
        fetchFn: fetchMock,
      }),
    });

    const session = await pay.createPayment({
      amount: 2500,
      locale: "fr",
      successUrl: "https://shop.dz/ok",
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://epay.guiddini.dz/api/payment/initiate",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-app-key": "gdn_key_1",
          "x-app-secret": "gdn_sec_1",
        }),
      })
    );
    expect(session.id).toBe("YIFXM5E7ZA8KWS8C4SC4");
    expect(session.status).toBe("pending");
    expect(session.checkoutUrl).toContain("satim.dz");

    const verification = await pay.verifyPayment(session.id);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://epay.guiddini.dz/api/payment/check?order_number=YIFXM5E7ZA8KWS8C4SC4",
      expect.objectContaining({ method: "GET" })
    );
    expect(verification.paid).toBe(true);
    expect(verification.status).toBe("paid");
    expect(verification.amount).toBe(2500);
  });
});
