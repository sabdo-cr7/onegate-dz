import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOneGate } from "@onegate-dz/core";
import { mockAdapter, startMockServer, type MockServerInstance } from "../index";

describe("@onegate-dz/cli (mock server + adapter E2E)", () => {
  let mockServer: MockServerInstance;
  let webhookUrl = "";
  let closeWebhookReceiver: () => Promise<void>;
  let receivedBody = "";
  let receivedSig = "";

  beforeAll(async () => {
    mockServer = await startMockServer({
      port: 0,
      webhookSecret: "cli_test_secret",
    });

    const receiver = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        receivedBody = Buffer.concat(chunks).toString("utf8");
        receivedSig = String(req.headers["signature"] || "");
        res.writeHead(200);
        res.end("ok");
      });
    });

    await new Promise<void>((resolve) => {
      receiver.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = receiver.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    webhookUrl = `http://127.0.0.1:${port}/webhook`;
    closeWebhookReceiver = () =>
      new Promise<void>((resolve) => receiver.close(() => resolve()));
  });

  afterAll(async () => {
    await mockServer.close();
    await closeWebhookReceiver();
  });

  it("simulates full checkout, HMAC webhook delivery, and payment verification", async () => {
    const pay = createOneGate({
      adapter: mockAdapter({
        baseUrl: mockServer.url,
        webhookSecret: "cli_test_secret",
      }),
    });

    const session = await pay.createPayment({
      amount: 3500,
      orderId: "ORD-E2E-1",
      description: "E2E Mock Order",
      successUrl: "https://shop.dz/success",
      failureUrl: "https://shop.dz/fail",
      webhookUrl,
    });

    expect(session.status).toBe("pending");
    expect(session.checkoutUrl).toContain(`/pay/${session.id}`);

    // Checkout HTML renders cleanly
    const htmlRes = await fetch(session.checkoutUrl);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("3,500 DZD");
    expect(html).toContain("Simulate Pay (Edahabia Card)");

    // Simulate user clicking Pay with Edahabia
    const actionRes = await fetch(`${mockServer.url}/pay/${session.id}/action`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ outcome: "paid:edahabia" }),
    });
    expect(actionRes.status).toBe(200);

    // Verify signed webhook received
    expect(receivedSig).toBeTruthy();
    const event = await pay.verifyWebhook(receivedBody, receivedSig);
    expect(event.type).toBe("payment.paid");
    expect(event.paymentId).toBe(session.id);
    expect(event.amount).toBe(3500);
    expect(event.orderId).toBe("ORD-E2E-1");

    // Verify payment status via API
    const verification = await pay.verifyPayment(session.id);
    expect(verification.paid).toBe(true);
    expect(verification.status).toBe("paid");
    expect(verification.paymentMethod).toBe("edahabia");
  });

  it("expires pending sessions after TTL and rejects late payment attempts", async () => {
    const shortServer = await startMockServer({
      port: 0,
      sessionTtlMs: 30,
    });
    try {
      const pay = createOneGate({
        adapter: mockAdapter({ baseUrl: shortServer.url }),
      });
      const session = await pay.createPayment({
        amount: 1200,
        orderId: "ORD-EXP-1",
        successUrl: "https://shop.dz/ok",
      });
      await new Promise((r) => setTimeout(r, 60));

      const ver = await pay.verifyPayment(session.id);
      expect(ver.paid).toBe(false);
      expect(ver.status).toBe("expired");

      const lateRes = await fetch(`${shortServer.url}/pay/${session.id}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ outcome: "paid:cib" }),
      });
      expect(lateRes.status).toBe(410);
    } finally {
      await shortServer.close();
    }
  });
});
