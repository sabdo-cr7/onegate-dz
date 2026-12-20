# Security Policy

Because **OneGate DZ** handles financial transactions and payment gateway integrations, security is our highest priority.

## Financial Security Guarantees

1. **Server-Side Only**: Never expose gateway API keys (`Authorization`, `X-Access-Token`, `x-app-secret`, SATIM `password`) in client-side code (browser, React, Vue, or Flutter apps).
2. **Strict Verification**: Never fulfill an order based on frontend redirect URLs alone. Always verify payment status server-side via `verifyPayment()` or cryptographically verified webhooks (`verifyWebhook()`).
3. **Constant-Time Signature Verification**: Webhook signatures (`HMAC-SHA256` / `RSA-SHA256`) are validated using constant-time comparison (`crypto.timingSafeEqual` / `hash_equals` / `hmac.compare_digest`).
4. **Strict Amount & Status Rules**:
   - `OCPay`: enforces integer DZD amounts (`500..500,000`) and strictly checks `CONFIRMED`.
   - `SATIM`: enforces `50 DZD` minimum (`5000` centimes), currency `012`, `errorCode === 0 && orderStatus === 2`.
   - `SofizPay`: strictly requires `orderStatus === 2` and converts webhook centimes (`/ 100`) accurately.
5. **Strict Network Timeouts & Opt-In Failover**: All adapters enforce `timeoutMs` (default `15,000ms`) via `AbortController`. Provider failover is **disabled by default** (`enableFallback: false`) so OneGate DZ never silently switches payment gateways, settlement accounts, or fee structures unless the developer explicitly opts in.

## Reporting a Vulnerability

If you discover a security issue, **please do not open a public GitHub issue**.

Report it privately via:
- GitHub Security Advisories (`Security -> Advisories -> Report a vulnerability`), or
- Email: `sabdo.cr7@gmail.com`

We will acknowledge your report within 48 hours and coordinate a fix before public disclosure.
