# Transparency & Self-Audit Guide ("Don't Trust, Verify")

We know developers and merchants should **never blindly trust** third-party code that touches payment API keys.  
**OneGate DZ** is designed so any engineer can audit the entire codebase in **under 3 minutes**.

## Zero Hidden Behavior Guarantees

- **Zero runtime dependencies** across all `packages/*`.
- **Zero telemetry, analytics, or tracking**.
- **Zero funds held and zero cardholder data stored** — calls go straight from your server to the official gateway.
- **No silent failover** — `enableFallback` is strictly `false` by default.
- **No dangerous Node APIs** — no `eval()`, no `new Function()`, no `child_process`, no `fs` writes in adapter source code.

## Automated Outbound URL Allowlist (Enforced in CI)

Every push and pull request runs [`scripts/audit-urls.mjs`](./scripts/audit-urls.mjs), which **fails the build** if any source file under `packages/` references an unapproved domain or forbidden API.

| Package | Only Allowed Official Host(s) | File to Read |
| :--- | :--- | :--- |
| `@onegate-dz/core` | *(none — pure local validation & crypto)* | [`packages/core/src/`](./packages/core/src/) |
| `@onegate-dz/chargily` | `pay.chargily.net` | [`packages/chargily/src/index.ts`](./packages/chargily/src/index.ts) |
| `@onegate-dz/ocpay` | `api.oneclickdz.com` | [`packages/ocpay/src/index.ts`](./packages/ocpay/src/index.ts) |
| `@onegate-dz/slickpay` | `devapi.slick-pay.com`, `prodapi.slick-pay.com` | [`packages/slickpay/src/index.ts`](./packages/slickpay/src/index.ts) |
| `@onegate-dz/sofizpay` | `www.sofizpay.com` | [`packages/sofizpay/src/index.ts`](./packages/sofizpay/src/index.ts) |
| `@onegate-dz/satim` | `test2.satim.dz`, `cib.satim.dz` | [`packages/satim/src/index.ts`](./packages/satim/src/index.ts) |
| `@onegate-dz/guiddini` | `epay.guiddini.dz` | [`packages/guiddini/src/index.ts`](./packages/guiddini/src/index.ts) |
| `@onegate-dz/cli` | `127.0.0.1` *(local dev sandbox only)* | [`packages/cli/src/`](./packages/cli/src/) |
| `@onegate-dz/server` | *(only delegates to adapters you configure)* | [`packages/server/src/`](./packages/server/src/) |

## Run the Audit Locally

```bash
node scripts/audit-urls.mjs
```

## Prefer Zero External Packages? ("Read & Copy")

Each adapter is a single small TypeScript file (~180–260 lines) with zero external dependencies. If your security policy restricts installing community packages, simply **read the single file, verify it with your team, and copy it directly into your repository**.
