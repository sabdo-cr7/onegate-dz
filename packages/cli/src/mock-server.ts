import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { PaymentMethod, PaymentStatus } from "@onegate-dz/core";

export interface MockServerOptions {
  /** Port to listen on (use `0` in tests for an ephemeral port). Defaults to `4500`. */
  port?: number;
  /** Hostname to bind to. Defaults to `"127.0.0.1"`. */
  host?: string;
  /** Secret used to sign outgoing HMAC-SHA256 webhooks. Defaults to `"onegate_mock_secret"`. */
  webhookSecret?: string;
  /** Optional default webhook URL if a payment request does not specify one. */
  defaultWebhookUrl?: string;
}

export interface MockSessionRecord {
  id: string;
  amount: number;
  currency: "DZD";
  orderId?: string;
  description?: string;
  paymentMethod?: PaymentMethod;
  status: PaymentStatus;
  successUrl: string;
  failureUrl: string;
  webhookUrl?: string;
  locale: "ar" | "fr" | "en";
  createdAt: string;
  paidAt?: string;
}

export interface MockServerInstance {
  readonly url: string;
  readonly port: number;
  readonly webhookSecret: string;
  close(): Promise<void>;
  getSession(id: string): MockSessionRecord | undefined;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  });
  res.end(body);
}

function renderCheckoutHtml(session: MockSessionRecord): string {
  const title = escapeHtml(session.description || session.orderId || "OneGate DZ Sandbox");
  const amountText = `${session.amount.toLocaleString("en-US")} DZD`;
  const orderText = session.orderId ? escapeHtml(session.orderId) : escapeHtml(session.id);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OneGate DZ — Sandbox Checkout</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0b0f19; color: #f8fafc; padding: 16px; }
    .card { width: 100%; max-width: 440px; background: #141926; border: 1px solid #263046; border-radius: 16px; padding: 24px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
    .badge { display: inline-block; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: rgba(29, 78, 216, 0.2); color: #60a5fa; border: 1px solid #2563eb; margin-bottom: 12px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #94a3b8; font-size: 13px; margin: 0 0 20px; }
    .amount-box { background: #0f1420; border: 1px solid #1e293b; border-radius: 12px; padding: 16px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: center; }
    .amount { font-size: 24px; font-weight: 700; color: #34d399; }
    .label { font-size: 12px; color: #94a3b8; }
    .actions { display: grid; gap: 10px; }
    button { width: 100%; padding: 12px 16px; border-radius: 10px; border: 0; font-size: 14px; font-weight: 600; cursor: pointer; transition: opacity .15s; }
    button:hover { opacity: 0.9; }
    .btn-cib { background: #2563eb; color: #fff; }
    .btn-edahabia { background: #eab308; color: #111827; }
    .btn-fail { background: #7f1d1d; color: #fecaca; }
    .btn-cancel { background: #1e293b; color: #cbd5e1; }
    .meta { margin-top: 16px; font-size: 11px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">OneGate DZ • Local Mock Sandbox</span>
    <h1>${title}</h1>
    <p class="sub">Reference: ${orderText}</p>
    <div class="amount-box">
      <span class="label">Total Amount</span>
      <span class="amount">${amountText}</span>
    </div>
    <form method="POST" action="/pay/${encodeURIComponent(session.id)}/action" class="actions">
      <button type="submit" name="outcome" value="paid:cib" class="btn-cib">Simulate Pay (CIB Card)</button>
      <button type="submit" name="outcome" value="paid:edahabia" class="btn-edahabia">Simulate Pay (Edahabia Card)</button>
      <button type="submit" name="outcome" value="failed" class="btn-fail">Simulate Payment Failure</button>
      <button type="submit" name="outcome" value="canceled" class="btn-cancel">Cancel & Return</button>
    </form>
    <p class="meta">Session ID: ${escapeHtml(session.id)} • No real funds are charged</p>
  </div>
</body>
</html>`;
}

async function dispatchWebhook(
  webhookUrl: string,
  secret: string,
  session: MockSessionRecord
): Promise<void> {
  const eventType =
    session.status === "paid"
      ? "payment.paid"
      : session.status === "failed"
        ? "payment.failed"
        : session.status === "canceled"
          ? "payment.canceled"
          : "unknown";

  const payload = JSON.stringify({
    type: eventType,
    provider: "mock",
    paymentId: session.id,
    amount: session.amount,
    orderId: session.orderId,
    paymentMethod: session.paymentMethod,
    status: session.status,
    paidAt: session.paidAt,
  });

  const signature = createHmac("sha256", secret).update(payload).digest("hex");

  await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      signature,
      "x-onegate-signature": signature,
    },
    body: payload,
  }).catch(() => undefined);
}

/**
 * Starts a local OneGate DZ Mock Sandbox HTTP server for testing payments & webhooks.
 */
export async function startMockServer(
  options: MockServerOptions = {}
): Promise<MockServerInstance> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4500;
  const webhookSecret = options.webhookSecret ?? "onegate_mock_secret";
  const sessions = new Map<string, MockSessionRecord>();

  let baseUrl = "";

  const server: Server = createServer(async (req, res) => {
    const method = (req.method || "GET").toUpperCase();
    const reqUrl = new URL(req.url || "/", baseUrl || `http://${host}:${requestedPort}`);
    const pathname = reqUrl.pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/") {
      const rows = Array.from(sessions.values())
        .reverse()
        .slice(0, 15)
        .map(
          (s) => `<tr>
            <td style="padding:8px 6px;border-bottom:1px solid #1e293b;font-family:monospace;font-size:12px;">${escapeHtml(s.id)}</td>
            <td style="padding:8px 6px;border-bottom:1px solid #1e293b;">${s.amount.toLocaleString("en-US")} DZD</td>
            <td style="padding:8px 6px;border-bottom:1px solid #1e293b;">${escapeHtml(s.status)}</td>
            <td style="padding:8px 6px;border-bottom:1px solid #1e293b;"><a href="/pay/${encodeURIComponent(s.id)}" style="color:#60a5fa;">Checkout</a> · <a href="/api/payments/${encodeURIComponent(s.id)}" style="color:#94a3b8;">JSON</a></td>
          </tr>`
        )
        .join("");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>OneGate DZ — Mock Sandbox Dashboard</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; min-height: 100vh; background: #0b0f19; color: #f8fafc; padding: 32px 16px; }
    .wrap { max-width: 760px; margin: 0 auto; }
    .card { background: #141926; border: 1px solid #263046; border-radius: 16px; padding: 24px; margin-bottom: 16px; }
    .badge { display: inline-block; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; background: rgba(16,185,129,0.15); color: #34d399; border: 1px solid #059669; }
    h1 { margin: 12px 0 6px; font-size: 22px; }
    p { margin: 0; color: #94a3b8; font-size: 14px; }
    button { margin-top: 16px; padding: 10px 18px; border-radius: 10px; border: 0; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th { text-align: left; color: #94a3b8; font-weight: 500; padding: 8px 6px; border-bottom: 1px solid #263046; }
    code { background: #0f1420; padding: 2px 6px; border-radius: 6px; font-size: 12px; color: #e2e8f0; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <span class="badge">● Online • Local Sandbox</span>
      <h1>OneGate DZ Mock Server</h1>
      <p>Endpoints: <code>POST /api/payments</code> · <code>GET /api/payments/:id</code> · <code>GET /health</code></p>
      <form method="POST" action="/demo">
        <button type="submit">+ Create Demo Checkout (2,500 DZD)</button>
      </form>
    </div>
    <div class="card">
      <h2 style="margin:0 0 8px;font-size:16px;">Recent Sessions (${sessions.size})</h2>
      ${rows ? `<table><thead><tr><th>ID</th><th>Amount</th><th>Status</th><th>Links</th></tr></thead><tbody>${rows}</tbody></table>` : `<p>No sessions yet. Click the button above or POST to <code>/api/payments</code>.</p>`}
    </div>
  </div>
</body>
</html>`);
      return;
    }

    if (method === "POST" && pathname === "/demo") {
      const id = `mock_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      sessions.set(id, {
        id,
        amount: 2500,
        currency: "DZD",
        orderId: `DEMO-${sessions.size + 1}`,
        description: "OneGate DZ Demo Order",
        status: "pending",
        successUrl: `${baseUrl}/`,
        failureUrl: `${baseUrl}/`,
        webhookUrl: options.defaultWebhookUrl,
        locale: "fr",
        createdAt: new Date().toISOString(),
      });
      res.writeHead(302, { Location: `/pay/${encodeURIComponent(id)}` });
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "onegate-dz-mock",
        sessions: sessions.size,
      });
      return;
    }

    if (method === "POST" && pathname === "/api/payments") {
      const raw = await readBody(req);
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw || "{}") as Record<string, unknown>;
      } catch {
        sendJson(res, 400, { message: "Invalid JSON body" });
        return;
      }

      const amount = Number(body.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        sendJson(res, 400, { message: "amount must be a positive number" });
        return;
      }

      const successUrl =
        typeof body.successUrl === "string" ? body.successUrl : `${baseUrl}/health`;
      const failureUrl =
        typeof body.failureUrl === "string" ? body.failureUrl : successUrl;
      const id = `mock_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

      const record: MockSessionRecord = {
        id,
        amount,
        currency: "DZD",
        orderId: typeof body.orderId === "string" ? body.orderId : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
        paymentMethod:
          body.paymentMethod === "cib" || body.paymentMethod === "edahabia"
            ? body.paymentMethod
            : undefined,
        status: "pending",
        successUrl,
        failureUrl,
        webhookUrl:
          typeof body.webhookUrl === "string"
            ? body.webhookUrl
            : options.defaultWebhookUrl,
        locale:
          body.locale === "ar" || body.locale === "fr" || body.locale === "en"
            ? body.locale
            : "fr",
        createdAt: new Date().toISOString(),
      };

      sessions.set(id, record);
      sendJson(res, 201, {
        id: record.id,
        checkoutUrl: `${baseUrl}/pay/${record.id}`,
        status: record.status,
        amount: record.amount,
        currency: record.currency,
      });
      return;
    }

    const apiMatch = pathname.match(/^\/api\/payments\/([^/]+)$/);
    if (method === "GET" && apiMatch) {
      const id = decodeURIComponent(apiMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        sendJson(res, 404, { message: "Payment session not found" });
        return;
      }
      sendJson(res, 200, record);
      return;
    }

    const payPageMatch = pathname.match(/^\/pay\/([^/]+)$/);
    if (method === "GET" && payPageMatch) {
      const id = decodeURIComponent(payPageMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Mock payment session not found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderCheckoutHtml(record));
      return;
    }

    const actionMatch = pathname.match(/^\/pay\/([^/]+)\/action$/);
    if (method === "POST" && actionMatch) {
      const id = decodeURIComponent(actionMatch[1]!);
      const record = sessions.get(id);
      if (!record) {
        sendJson(res, 404, { message: "Payment session not found" });
        return;
      }

      const raw = await readBody(req);
      let outcome = "";
      if ((req.headers["content-type"] || "").includes("application/json")) {
        try {
          const parsed = JSON.parse(raw || "{}") as Record<string, unknown>;
          outcome = typeof parsed.outcome === "string" ? parsed.outcome : "";
        } catch {
          outcome = "";
        }
      } else {
        const params = new URLSearchParams(raw);
        outcome = params.get("outcome") || "";
      }

      if (outcome.startsWith("paid")) {
        record.status = "paid";
        record.paidAt = new Date().toISOString();
        const methodPart = outcome.split(":")[1];
        if (methodPart === "cib" || methodPart === "edahabia") {
          record.paymentMethod = methodPart;
        }
      } else if (outcome === "failed") {
        record.status = "failed";
      } else {
        record.status = "canceled";
      }

      if (record.webhookUrl) {
        await dispatchWebhook(record.webhookUrl, webhookSecret, record);
      }

      const redirectTarget =
        record.status === "paid" ? record.successUrl : record.failureUrl;

      if ((req.headers.accept || "").includes("application/json")) {
        sendJson(res, 200, { ...record, redirectUrl: redirectTarget });
      } else {
        res.writeHead(302, { Location: redirectTarget });
        res.end();
      }
      return;
    }

    sendJson(res, 404, { message: "Not found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  baseUrl = `http://${host}:${actualPort}`;

  return {
    url: baseUrl,
    port: actualPort,
    webhookSecret,
    getSession(id: string) {
      return sessions.get(id);
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
