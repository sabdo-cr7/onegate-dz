#!/usr/bin/env node
import { loadAdaptersFromEnv } from "./env";
import { startOneGateServer } from "./server";

async function main(): Promise<void> {
  const apiKey = process.env.ONEGATE_API_KEY || "";
  const adapters = loadAdaptersFromEnv(process.env);
  const enableFallback = (process.env.ONEGATE_ENABLE_FALLBACK || "").toLowerCase() === "true";
  const port = Number(process.env.PORT || process.env.ONEGATE_PORT || 4600);
  const host = process.env.ONEGATE_HOST || "0.0.0.0";

  if (adapters.length === 0) {
    console.error(
      "No payment gateway credentials found in environment variables. Copy .env.example and configure at least one provider."
    );
    process.exit(1);
  }

  const instance = await startOneGateServer({
    apiKey,
    adapters,
    enableFallback,
    port,
    host,
    forwardWebhookUrl: process.env.ONEGATE_FORWARD_WEBHOOK_URL || undefined,
  });

  console.log(`\n  OneGate DZ Self-Hosted API running at: ${instance.url}`);
  console.log(`  Configured providers: ${instance.providers.join(", ")}`);
  console.log(`  Opt-in failover: ${enableFallback ? "ENABLED" : "DISABLED (default)"}\n`);

  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
