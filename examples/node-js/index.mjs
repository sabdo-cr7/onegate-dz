import { createOneGate } from "@onegate-dz/core";
import { chargilyAdapter } from "@onegate-dz/chargily";
import { ocpayAdapter } from "@onegate-dz/ocpay";

const pay = createOneGate({
  adapters: [
    chargilyAdapter({
      apiKey: process.env.CHARGILY_KEY || "test_sk_demo",
      mode: "sandbox",
    }),
    ocpayAdapter({
      apiKey: process.env.OCPAY_KEY || "oc_key_demo",
    }),
  ],
  enableFallback: false, // Set to true only if you explicitly want backup routing
  onFallback(err, failed, next) {
    console.warn(`[OneGate] ${failed} failed -> switching to ${next}`, err);
  },
});

async function main() {
  const session = await pay.createPayment({
    amount: 2500,
    orderId: "ORD-JS-001",
    description: "JavaScript ESM Example",
    successUrl: "https://myapp.dz/success",
    failureUrl: "https://myapp.dz/cancel",
  });
  console.log("Checkout URL:", session.checkoutUrl);
}

main().catch(console.error);
