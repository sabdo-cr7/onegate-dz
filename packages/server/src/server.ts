import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  OneGateError,
  createOneGate,
  type CreatePaymentInput,
  type OneGateAdapter,
  type PaymentProviderId,
} from "@onegate-dz/core";

export interface OneGateServerOptions {
  /** Master API key required on `/v1/*` payment endpoints (`Authorization: Bearer` or `X-Api-Key`). */
  apiKey: string;
  /** Registered payment gateway adapters configured with the merchant's own keys. */
  adapters: OneGateAdapter[];
  /** Explicit opt-in failover flag. Defaults to `false` for financial safety. */
  enableFallback?: boolean;
  /** Optional port to bind to (use `0` in tests). Defaults to `4600`. */
  port?: number;
  /** Optional hostname to bind to. Defaults to `"0.0.0.0"`. */
  host?: string;
  /** Optional downstream URL to receive verified, normalized webhook events. */
  forwardWebhookUrl?: string;
  /** Maximum JSON request body size in bytes. Defaults to `1048576` (1 MB). */
  maxBodyBytes?: number;
}

export interface OneGateServerInstance {
  readonly url: string;
  readonly port: number;
  readonly providers: PaymentProviderId[];
  close(): Promise<void>;
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function extractApiKey(req: IncomingMessage): string {
  const auth = String(req.headers.authorization || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  const xKey = req.headers["x-api-key"];
  return typeof xKey === "string" ? xKey.trim() : "";
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(
          new OneGateError("Request body exceeds maximum allowed size.", {
            code: "INVALID_INPUT",
            statusCode: 413,
            retryable: false,
          })
        );
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(payload));
}

function errorToStatusCode(err: OneGateError): number {
  if (err.statusCode && err.statusCode >= 400 && err.statusCode < 600) {
    return err.statusCode;
  }
  switch (err.code) {
    case "INVALID_INPUT":
      return 400;
    case "AUTH_ERROR":
    case "WEBHOOK_SIGNATURE_INVALID":
      return 401;
    case "PAYMENT_NOT_FOUND":
      return 404;
    case "WEBHOOK_NOT_SUPPORTED":
      return 501;
    case "PROVIDER_UNAVAILABLE":
    case "ALL_PROVIDERS_FAILED":
      return 502;
    default:
      return 500;
  }
}

/**
 * Starts the self-hosted OneGate DZ REST API server.
 * Merchants run this on their own infrastructure using their own gateway API keys.
 */
export async function startOneGateServer(
  options: OneGateServerOptions
): Promise<OneGateServerInstance> {
  if (!options.apiKey || options.apiKey.trim().length < 8) {
    throw new OneGateError(
      "ONEGATE_API_KEY (at least 8 characters) is required to secure the server.",
      {
        code: "AUTH_ERROR",
        retryable: false,
      }
    );
  }

  const host = options.host ?? "0.0.0.0";
  const requestedPort = options.port ?? 4600;
  const maxBodyBytes = options.maxBodyBytes ?? 1_048_576;
  const enableFallback = options.enableFallback === true;

  const client = createOneGate({
    adapters: options.adapters,
    enableFallback,
  });

  let baseUrl = "";

  const server: Server = createServer(async (req, res) => {
    try {
      const method = (req.method || "GET").toUpperCase();
      const url = new URL(req.url || "/", baseUrl || `http://127.0.0.1:${requestedPort}`);
      const pathname = url.pathname;

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          service: "onegate-dz-server",
          providers: client.providers,
          enableFallback,
        });
        return;
      }

      // Provider webhook endpoint (authenticated via each gateway's cryptographic signature)
      const webhookMatch = pathname.match(/^\/v1\/webhooks\/([^/]+)$/);
      if (method === "POST" && webhookMatch) {
        const provider = decodeURIComponent(webhookMatch[1]!) as PaymentProviderId;
        const rawBody = await readRawBody(req, maxBodyBytes);
        const sigHeader =
          (typeof req.headers["signature"] === "string" && req.headers["signature"]) ||
          (typeof req.headers["x-onegate-signature"] === "string" &&
            req.headers["x-onegate-signature"]) ||
          (typeof req.headers["x-sofiz-signature"] === "string" &&
            req.headers["x-sofiz-signature"]) ||
          (typeof req.headers["webhook_signature"] === "string" &&
            req.headers["webhook_signature"]) ||
          "";

        const event = await client.verifyWebhook(rawBody, sigHeader, provider);

        if (options.forwardWebhookUrl) {
          const normalizedPayload = JSON.stringify(event);
          const forwardSig = createHmac("sha256", options.apiKey)
            .update(normalizedPayload)
            .digest("hex");
          await fetch(options.forwardWebhookUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-OneGate-Signature": forwardSig,
            },
            body: normalizedPayload,
          }).catch(() => undefined);
        }

        sendJson(res, 200, { ok: true, event });
        return;
      }

      // All remaining /v1/* endpoints require master API key
      if (pathname.startsWith("/v1/")) {
        const providedKey = extractApiKey(req);
        if (!safeEqual(providedKey, options.apiKey)) {
          sendJson(res, 401, {
            ok: false,
            error: {
              code: "AUTH_ERROR",
              message: "Unauthorized: invalid or missing API key.",
            },
          });
          return;
        }
      }

      if (method === "GET" && pathname === "/v1/providers") {
        sendJson(res, 200, {
          ok: true,
          defaultProvider: client.providers[0],
          providers: client.providers,
          enableFallback,
        });
        return;
      }

      if (method === "POST" && pathname === "/v1/payments") {
        const rawBody = await readRawBody(req, maxBodyBytes);
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(rawBody || "{}") as Record<string, unknown>;
        } catch {
          sendJson(res, 400, {
            ok: false,
            error: { code: "INVALID_INPUT", message: "Invalid JSON request body." },
          });
          return;
        }

        const provider =
          typeof parsed.provider === "string" && parsed.provider.trim()
            ? (parsed.provider.trim() as PaymentProviderId)
            : undefined;

        const session = await client.createPayment(
          parsed as unknown as CreatePaymentInput,
          provider
        );
        sendJson(res, 201, { ok: true, data: session });
        return;
      }

      const paymentMatch = pathname.match(/^\/v1\/payments\/([^/]+)$/);
      if (method === "GET" && paymentMatch) {
        const paymentId = decodeURIComponent(paymentMatch[1]!);
        const providerParam = url.searchParams.get("provider")?.trim() || undefined;
        const verification = await client.verifyPayment(
          paymentId,
          providerParam as PaymentProviderId | undefined
        );
        sendJson(res, 200, { ok: true, data: verification });
        return;
      }

      sendJson(res, 404, {
        ok: false,
        error: { code: "NOT_FOUND", message: "Route not found." },
      });
    } catch (err) {
      if (err instanceof OneGateError) {
        sendJson(res, errorToStatusCode(err), {
          ok: false,
          error: {
            code: err.code,
            provider: err.provider,
            message: err.message,
            retryable: err.retryable,
          },
        });
        return;
      }

      sendJson(res, 500, {
        ok: false,
        error: {
          code: "UNKNOWN_ERROR",
          message: err instanceof Error ? err.message : "Internal server error.",
        },
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  baseUrl = `http://${displayHost}:${actualPort}`;

  return {
    url: baseUrl,
    port: actualPort,
    providers: client.providers,
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
