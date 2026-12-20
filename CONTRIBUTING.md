# Contributing to OneGate DZ

Thank you for helping improve Algeria's unified open-source payment SDK!

## Repository Layout

- `packages/*`: TypeScript / JavaScript workspace packages (`@onegate-dz/core`, adapters, and `@onegate-dz/cli`)
- `sdks/python`: Zero-dependency Python 3.10+ SDK (`onegate-dz`)
- `sdks/php`: PHP 8.1+ Composer SDK (`onegate-dz/php`)
- `sdks/dart`: Dart 3 SDK (`onegate_dz`)
- `examples/*`: Pure JavaScript (ESM/CJS) and integration examples

## Rules for Payment Adapters

1. **Strict Documentation Compliance**: Never guess endpoint paths, field names, or status codes. Match the provider's official API docs verbatim.
2. **Never Trust Redirects**: Always verify payment status server-side (`verifyPayment`) or via verified cryptographic webhook signatures (`verifyWebhook`).
3. **Unit Tests Required**: Every adapter change must include unit tests covering validation, success, failure, and error mapping.

## Running Local Checks

```bash
npm install
npm run typecheck
npm run build
npm test
```
