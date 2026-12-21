import { createOneGate } from "@onegate-dz/core";
import { ocpayAdapter } from "@onegate-dz/ocpay";

const apiKey = process.env.ONECLICK_API_KEY;
if (!apiKey) {
  console.error("Missing ONECLICK_API_KEY env var. Run:");
  console.error('  $env:ONECLICK_API_KEY="YOUR_TEST_KEY"; node examples/smoke-test-ocpay.mjs');
  process.exit(1);
}

const pay = createOneGate({
  adapter: ocpayAdapter({
    apiKey,
    feeMode: process.env.OCPAY_FEE_MODE || "NO_FEE",
    timeoutMs: 15_000,
  }),
});

async function main() {
  console.log("1) Creating OCPay test payment link (500 DZD)...");
  const session = await pay.createPayment({
    amount: 500,
    orderId: `SMOKE-${Date.now()}`,
    description: "OneGate DZ Live Smoke Test",
    successUrl: "https://example.com/payment/success",
  });

  console.log("Created Session:", {
    id: session.id,
    status: session.status,
    checkoutUrl: session.checkoutUrl,
    amount: session.amount,
  });

  console.log("\n2) Verifying payment status server-side...");
  const check = await pay.verifyPayment(session.id);
  console.log("Verification Result:", {
    id: check.id,
    status: check.status,
    paid: check.paid,
    amount: check.amount,
  });
}

main().catch((err) => {
  console.error("SMOKE TEST ERROR:", err);
  if (err?.cause) console.error("CAUSE:", err.cause);
  process.exit(1);
});
