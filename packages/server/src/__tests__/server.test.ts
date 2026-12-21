import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chargilyAdapter } from "@onegate-dz/chargily";
import { mockAdapter, startMockServer, type MockServerInstance } from "@onegate-dz/cli";
import { startOneGateServer, type OneGateServerInstance } from "../index";

describe("@onegate-dz/server (self-hosted REST API)", () => {
  const API_KEY = "og_live_master_key_123456";
  const CHARGILY_SECRET = "test_sk_webhook_secret";
  let mockGateway: MockServerInstance;
  let server: OneGateServerInstance;

  beforeAll(async () => {
    mockGateway = await startMockServer({ port: 0, webhookSecret: "mock_sec" });
    server = await startOneGateServer({
      apiKey: API_KEY,
      port: 0,
      host: "127.0.0.1",
      enableFallback: false,
      adapters: [
        mockAdapter({ baseUrl: mockGateway.url, webhookSecret: "mock_sec" }),
        chargilyAdapter({ apiKey: CHARGILY_SECRET, mode: "sandbox" }),
      ],
    });
  });

  afterAll(async () => {
    await server.close();
    await mockGateway.close();
  });

  it("exposes /health without auth and protects /v1/* with master API key", async () => {
    const health = await fetch(`${server.url}/health`);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as Record<string, unknown>;
    expect(healthJson.ok).toBe(true);
    expect(healthJson.enableFallback).toBe(false);
    expect(healthJson.providers).toEqual(["mock", "chargily"]);

    const noAuth = await fetch(`${server.url}/v1/providers`);
    expect(noAuth.status).toBe(401);

    const wrongAuth = await fetch(`${server.url}/v1/providers`, {
      headers: { Authorization: "Bearer wrong_key" },
    });
    expect(wrongAuth.status).toBe(401);

    const okAuth = await fetch(`${server.url}/v1/providers`, {
      headers: { "X-Api-Key": API_KEY },
    });
    expect(okAuth.status).toBe(200);
  });

  it("creates and verifies a payment through the unified REST API", async () => {
    const badRes = await fetch(`${server.url}/v1/payments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ amount: -10, successUrl: "https://shop.dz/ok" }),
    });
    expect(badRes.status).toBe(400);

    const createRes = await fetch(`${server.url}/v1/payments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        provider: "mock",
        amount: 3200,
        orderId: "ORD-SRV-1",
        successUrl: "https://shop.dz/ok",
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      data: { id: string; checkoutUrl: string; provider: string };
    };
    expect(created.ok).toBe(true);
    expect(created.data.provider).toBe("mock");

    const verifyRes = await fetch(
      `${server.url}/v1/payments/${encodeURIComponent(created.data.id)}?provider=mock`,
      { headers: { Authorization: `Bearer ${API_KEY}` } }
    );
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as {
      data: { paid: boolean; status: string };
    };
    expect(verified.data.paid).toBe(false);
    expect(verified.data.status).toBe("pending");
  });

  it("verifies provider webhooks cryptographically on /v1/webhooks/:provider", async () => {
    const rawBody = JSON.stringify({
      type: "checkout.paid",
      data: { id: "chk_srv_9", amount: 5000, status: "paid" },
    });
    const sig = createHmac("sha256", CHARGILY_SECRET).update(rawBody).digest("hex");

    const badWebhook = await fetch(`${server.url}/v1/webhooks/chargily`, {
      method: "POST",
      headers: { "Content-Type": "application/json", signature: "tampered_sig" },
      body: rawBody,
    });
    expect(badWebhook.status).toBe(401);

    const okWebhook = await fetch(`${server.url}/v1/webhooks/chargily`, {
      method: "POST",
      headers: { "Content-Type": "application/json", signature: sig },
      body: rawBody,
    });
    expect(okWebhook.status).toBe(200);
    const json = (await okWebhook.json()) as {
      ok: boolean;
      event: { type: string; paymentId: string; amount: number };
    };
    expect(json.ok).toBe(true);
    expect(json.event.type).toBe("payment.paid");
    expect(json.event.paymentId).toBe("chk_srv_9");
    expect(json.event.amount).toBe(5000);
  });
});
