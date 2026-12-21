import hashlib
import hmac
import json
import unittest

from onegate_dz import (
    ChargilyAdapter,
    CreatePaymentInput,
    OcpayAdapter,
    OneGateClient,
    OneGateError,
    SatimAdapter,
)


class TestOneGatePython(unittest.TestCase):
    def test_ocpay_strict_bounds_and_confirmed(self) -> None:
        def fake_req(url: str, method: str, headers: dict, body: bytes | None):
            if url.endswith("/createLink"):
                return 200, {"success": True, "data": {"paymentRef": "REF-1", "paymentUrl": "https://ocpay.test/1"}}
            return 200, {"success": True, "data": {"paymentRef": "REF-1", "status": "CONFIRMED", "amount": 2000}}

        client = OneGateClient([OcpayAdapter("oc_key", request_fn=fake_req)])
        with self.assertRaises(OneGateError):
            client.create_payment(CreatePaymentInput(amount=499, success_url="https://shop.dz/ok"))

        session = client.create_payment(CreatePaymentInput(amount=2000, success_url="https://shop.dz/ok"))
        self.assertEqual(session.id, "REF-1")
        ver = client.verify_payment("REF-1")
        self.assertTrue(ver.paid)

    def test_ocpay_nested_v3_response_shapes(self) -> None:
        def fake_req(url: str, method: str, headers: dict, body: bytes | None):
            if url.endswith("/createLink"):
                return 200, {
                    "success": True,
                    "data": {
                        "paymentLink": {
                            "ref": "OCPL-17B11C-7412",
                            "isSandbox": True,
                            "productInfo": {"title": "TopUp Wallet", "amount": 500},
                        },
                        "paymentUrl": "https://pay.ocdz.link/pay/OCPL-17B11C-7412",
                    },
                }
            return 200, {
                "success": True,
                "data": {
                    "status": "PENDING",
                    "message": "Payment not yet initiated",
                    "paymentRef": "OCPL-17B11C-7412",
                    "transactionDetails": {"amount": 500, "currency": "DZD", "isSandbox": False},
                },
            }

        client = OneGateClient([OcpayAdapter("oc_key", request_fn=fake_req)])
        session = client.create_payment(CreatePaymentInput(amount=500, success_url="https://shop.dz/ok"))
        self.assertEqual(session.id, "OCPL-17B11C-7412")
        self.assertEqual(session.amount, 500.0)
        ver = client.verify_payment("OCPL-17B11C-7412")
        self.assertFalse(ver.paid)
        self.assertEqual(ver.amount, 500.0)

    def test_chargily_webhook_hmac(self) -> None:
        secret = "test_sk_123"
        adapter = ChargilyAdapter(secret)
        raw = json.dumps({"type": "checkout.paid", "data": {"id": "chk_1", "amount": 2500}})
        sig = hmac.new(secret.encode(), raw.encode(), hashlib.sha256).hexdigest()
        evt = adapter.verify_webhook(raw, sig)
        self.assertEqual(evt.type, "payment.paid")
        self.assertEqual(evt.payment_id, "chk_1")

    def test_satim_centimes_conversion(self) -> None:
        def fake_req(url: str, method: str, headers: dict, body: bytes | None):
            if "register.do" in url:
                return 200, {"errorCode": "0", "orderId": "sat_1", "formUrl": "https://test2.satim.dz/pay"}
            return 200, {"errorCode": 0, "orderStatus": 2, "amount": 150000}

        client = OneGateClient([SatimAdapter("u", "p", "E010", request_fn=fake_req)])
        session = client.create_payment(CreatePaymentInput(amount=1500, success_url="https://shop.dz/ok"))
        self.assertEqual(session.id, "sat_1")
        ver = client.verify_payment("sat_1")
        self.assertTrue(ver.paid)
        self.assertEqual(ver.amount, 1500.0)


if __name__ == "__main__":
    unittest.main()
