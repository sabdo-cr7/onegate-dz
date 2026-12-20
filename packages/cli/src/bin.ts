#!/usr/bin/env node
import { startMockServer } from "./mock-server";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const command = process.argv[2] || "mock";

  if (command === "--help" || command === "-h") {
    console.log(`
OneGate DZ CLI

Usage:
  onegate-dz mock [--port 4500] [--host 127.0.0.1] [--secret onegate_mock_secret] [--webhook http://localhost:3000/webhook]
`);
    return;
  }

  if (command !== "mock") {
    console.error(`Unknown command: "${command}". Run "onegate-dz --help".`);
    process.exitCode = 1;
    return;
  }

  const port = Number(getArg("--port") || 4500);
  const host = getArg("--host") || "127.0.0.1";
  const webhookSecret = getArg("--secret") || "onegate_mock_secret";
  const defaultWebhookUrl = getArg("--webhook");

  const instance = await startMockServer({
    port,
    host,
    webhookSecret,
    defaultWebhookUrl,
  });

  console.log(`\n  OneGate DZ Local Sandbox running at: ${instance.url}`);
  console.log(`  Webhook HMAC Secret: ${instance.webhookSecret}`);
  console.log(`  Health check: ${instance.url}/health\n`);

  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
