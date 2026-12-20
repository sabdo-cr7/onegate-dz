const { createOneGate } = require("@onegate-dz/core");
const { mockAdapter } = require("@onegate-dz/cli");

const pay = createOneGate({
  adapter: mockAdapter({
    baseUrl: "http://127.0.0.1:4500",
    webhookSecret: "onegate_mock_secret",
  }),
});

async function main() {
  const session = await pay.createPayment({
    amount: 1500,
    orderId: "ORD-CJS-001",
    successUrl: "https://myapp.dz/success",
  });
  console.log("Mock Checkout URL:", session.checkoutUrl);
}

main().catch(console.error);
