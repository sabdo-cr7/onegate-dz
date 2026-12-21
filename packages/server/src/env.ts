import type { OneGateAdapter, PaymentMode } from "@onegate-dz/core";
import { chargilyAdapter } from "@onegate-dz/chargily";
import { ocpayAdapter } from "@onegate-dz/ocpay";
import { slickpayAdapter } from "@onegate-dz/slickpay";
import { sofizpayAdapter } from "@onegate-dz/sofizpay";
import { satimAdapter } from "@onegate-dz/satim";
import { guiddiniAdapter } from "@onegate-dz/guiddini";
import { mockAdapter } from "@onegate-dz/cli";

function asMode(val: string | undefined): PaymentMode {
  return (val || "").toLowerCase() === "live" ? "live" : "sandbox";
}

/**
 * Loads only the payment adapters whose credentials are explicitly present
 * in environment variables (Bring Your Own Keys).
 */
export function loadAdaptersFromEnv(env: NodeJS.ProcessEnv = process.env): OneGateAdapter[] {
  const timeoutMs = Number(env.ONEGATE_TIMEOUT_MS || 15_000);
  const adapters: OneGateAdapter[] = [];

  if (env.CHARGILY_API_KEY?.trim()) {
    adapters.push(
      chargilyAdapter({
        apiKey: env.CHARGILY_API_KEY.trim(),
        mode: asMode(env.CHARGILY_MODE),
        timeoutMs,
      })
    );
  }

  if (env.OCPAY_API_KEY?.trim()) {
    adapters.push(
      ocpayAdapter({
        apiKey: env.OCPAY_API_KEY.trim(),
        feeMode: env.OCPAY_FEE_MODE?.trim() || "NO_FEE",
        timeoutMs,
      })
    );
  }

  if (env.SLICKPAY_PUBLIC_KEY?.trim()) {
    adapters.push(
      slickpayAdapter({
        publicKey: env.SLICKPAY_PUBLIC_KEY.trim(),
        mode: asMode(env.SLICKPAY_MODE),
        defaultContact: env.SLICKPAY_CONTACT_ID?.trim() || undefined,
        webhookSecret: env.SLICKPAY_WEBHOOK_SECRET?.trim() || undefined,
        timeoutMs,
      })
    );
  }

  if (env.SOFIZPAY_ACCOUNT?.trim()) {
    adapters.push(
      sofizpayAdapter({
        account: env.SOFIZPAY_ACCOUNT.trim(),
        webhookPublicKey: env.SOFIZPAY_WEBHOOK_PUBLIC_KEY?.trim() || undefined,
        webhookSecret: env.SOFIZPAY_WEBHOOK_SECRET?.trim() || undefined,
        timeoutMs,
      })
    );
  }

  if (
    env.SATIM_USERNAME?.trim() &&
    env.SATIM_PASSWORD?.trim() &&
    env.SATIM_TERMINAL_ID?.trim()
  ) {
    adapters.push(
      satimAdapter({
        userName: env.SATIM_USERNAME.trim(),
        password: env.SATIM_PASSWORD.trim(),
        terminalId: env.SATIM_TERMINAL_ID.trim(),
        mode: asMode(env.SATIM_MODE),
        timeoutMs,
      })
    );
  }

  if (env.GUIDDINI_APP_KEY?.trim() && env.GUIDDINI_APP_SECRET?.trim()) {
    adapters.push(
      guiddiniAdapter({
        appKey: env.GUIDDINI_APP_KEY.trim(),
        appSecret: env.GUIDDINI_APP_SECRET.trim(),
        timeoutMs,
      })
    );
  }

  if (env.MOCK_SERVER_URL?.trim()) {
    adapters.push(
      mockAdapter({
        baseUrl: env.MOCK_SERVER_URL.trim(),
        webhookSecret: env.MOCK_WEBHOOK_SECRET?.trim() || "onegate_mock_secret",
        timeoutMs,
      })
    );
  }

  return adapters;
}
