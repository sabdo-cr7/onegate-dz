# OneGate DZ (`@onegate-dz/core`)

> **One unified, type-safe, zero-dependency payment SDK & local sandbox for Algeria.**  
> Accept **CIB** and **Edahabia** payments across **Chargily, OCPay (OneClickDZ), Slick-Pay, SofizPay, SATIM, and Guiddini** through a single clean API — with automatic failover and a local mock server for testing in any language.

[![OneGate DZ CI](https://github.com/sabdo-cr7/onegate-dz/actions/workflows/ci.yml/badge.svg)](https://github.com/sabdo-cr7/onegate-dz/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933.svg)](https://nodejs.org/)

---

## Why OneGate DZ?

Integrating electronic payments in Algeria means dealing with completely different APIs, auth headers (`Bearer`, `X-Access-Token`, `x-app-key` + `x-app-secret`, form-urlencoded), amount units (Dinars vs Centimes), and webhook signatures (`HMAC-SHA256` vs `RSA-SHA256`).

**OneGate DZ** unifies them behind one clean, predictable interface:

- **One API, All Major Algerian Gateways**: Switch or combine providers without rewriting your checkout logic.
- **Explicit Opt-In Failover**: No silent provider switching by default (`enableFallback: false`). Set `enableFallback: true` only when you explicitly want backup routing on retryable errors.
- **Strict Financial Validation**: Enforces provider rules before network calls (e.g., `OCPay` 500–500,000 integer DZD, `SATIM` 50 DZD minimum in centimes, `SofizPay` `orderStatus === 2`, constant-time `HMAC-SHA256` / `RSA-SHA256` verification).
- **Fail-Fast Timeouts (`timeoutMs`)**: Every adapter enforces an `AbortController` timeout (default `15s`) so hung gateways trigger automatic failover cleanly.
- **Security Policy**: See [`SECURITY.md`](./SECURITY.md) for financial security guarantees and responsible disclosure.
- **Local Mock Sandbox (`@onegate-dz/cli`)**: Test full CIB/Edahabia checkouts and signed webhooks locally on `localhost` with zero merchant keys — works with Node.js, PHP, Python, Go, or any HTTP client.
- **Zero Runtime Dependencies**: Built purely on native `fetch`, `node:http`, and `node:crypto`.

---

## Quick Start

```ts
import { createOneGate } from "@onegate-dz/core";
import { chargilyAdapter } from "@onegate-dz/chargily";
import { ocpayAdapter } from "@onegate-dz/ocpay";

const pay = createOneGate({
  adapters: [
    chargilyAdapter({ apiKey: process.env.CHARGILY_KEY!, mode: "sandbox" }),
    ocpayAdapter({ apiKey: process.env.OCPAY_KEY! }),
  ],
  // Opt-in only: defaults to false so OneGate never silently switches providers
  enableFallback: false,
  onFallback(err, failed, next) {
    console.warn(`[OneGate] ${failed} failed, switching to ${next}`, err);
  },
});

const session = await pay.createPayment({
  amount: 2500, // DZD
  orderId: "ORD-2026-001",
  description: "Premium Subscription",
  successUrl: "https://myapp.dz/payment/success",
  failureUrl: "https://myapp.dz/payment/cancel",
  webhookUrl: "https://myapp.dz/api/webhooks/onegate",
});

// Redirect customer to session.checkoutUrl
```

---

## Local Mock Sandbox CLI (Any Language)

Run a local simulated CIB & Edahabia gateway on `http://127.0.0.1:4500`:

```bash
npx @onegate-dz/cli mock --port 4500 --secret my_dev_secret
```

Use it with `mockAdapter({ baseUrl: "http://127.0.0.1:4500", webhookSecret: "my_dev_secret" })` in Node.js, or call `POST http://127.0.0.1:4500/api/payments` from PHP, Python, Go, or `curl`.

---

## Supported Packages

| Provider | Cards Supported | Package | Status |
| :--- | :--- | :--- | :--- |
| **Core & Failover Engine** | — | `@onegate-dz/core` | Ready |
| **Chargily Pay V2** | CIB, Edahabia | `@onegate-dz/chargily` | Ready |
| **OCPay / Navio (OneClickDZ)** | CIB, Edahabia | `@onegate-dz/ocpay` | Ready |
| **Slick-Pay V2** | CIB, Edahabia, Wallet | `@onegate-dz/slickpay` | Ready |
| **SofizPay** | CIB, Edahabia | `@onegate-dz/sofizpay` | Ready |
| **SATIM (Direct CIB Web)** | CIB, Edahabia | `@onegate-dz/satim` | Ready |
| **Guiddini Pay** | CIB, Edahabia | `@onegate-dz/guiddini` | Ready |
| **Local Mock Sandbox CLI** | Simulated CIB & Edahabia | `@onegate-dz/cli` | Ready |
| **Self-Hosted REST API Server** | All configured gateways (BYOK) | `@onegate-dz/server` | Ready |

---

## Self-Hosted Unified REST API (`@onegate-dz/server`)

OneGate DZ **never holds funds or card data**. Merchants can self-host `@onegate-dz/server` with their own gateway API keys (`Bring Your Own Keys`) so **any language** (`Go`, `Rust`, `Java`, `C#`, `Flutter`, `PHP`, `Python`, `curl`) can call one secure REST API:

```bash
cp .env.example .env
docker build -t onegate-dz-server .
docker run --env-file .env -p 4600:4600 onegate-dz-server
```

Endpoints:
- `GET /health` — server status & configured providers
- `GET /v1/providers` — requires `Authorization: Bearer <ONEGATE_API_KEY>`
- `POST /v1/payments` — create a payment session (`provider` optional)
- `GET /v1/payments/:id?provider=...` — verify payment status server-side
- `POST /v1/webhooks/:provider` — verifies provider signature (`HMAC-SHA256` / `RSA-SHA256`) and optionally forwards the normalized event to `ONEGATE_FORWARD_WEBHOOK_URL`

---

## Multi-Language Support (`JS / TS / Python / PHP / Dart`)

- **TypeScript & JavaScript (ESM + CJS)**: Ready in [`packages/*`](./packages) with pure JS examples in [`examples/node-js`](./examples/node-js).
- **Python 3.10+ (Zero-dependency)**: [`sdks/python`](./sdks/python) (`Chargily`, `OCPay`, `SATIM`, `OneGateClient`).
- **PHP 8.1+ / Laravel**: [`sdks/php`](./sdks/php) (`onegate-dz/php` via Composer).
- **Dart 3 / Flutter Backend**: [`sdks/dart`](./sdks/dart) (`onegate_dz`). *(Never embed secret gateway keys inside client-side Flutter apps — always run gateway calls on your backend).*

---

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

## License

MIT © 2026 OneGate DZ Contributors
