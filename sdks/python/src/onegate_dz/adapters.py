from __future__ import annotations

import json
import urllib.parse
from typing import Any, Callable

from .core import (
    CreatePaymentInput,
    OneGateError,
    PaymentSession,
    PaymentVerification,
    WebhookEvent,
    _http_request,
    verify_hmac_sha256,
)

RequestFn = Callable[[str, str, dict[str, str], bytes | None], tuple[int, dict[str, Any]]]


def _default_req(provider: str) -> RequestFn:
    def _call(url: str, method: str, headers: dict[str, str], body: bytes | None) -> tuple[int, dict[str, Any]]:
        return _http_request(url, method=method, headers=headers, body=body, provider=provider)
    return _call


class ChargilyAdapter:
    provider = "chargily"

    def __init__(self, api_key: str, mode: str = "sandbox", request_fn: RequestFn | None = None) -> None:
        if not api_key.strip():
            raise OneGateError("Chargily api_key is required.", code="AUTH_ERROR", provider=self.provider)
        self.api_key = api_key
        self.base_url = "https://pay.chargily.net/test/api/v2" if mode == "sandbox" else "https://pay.chargily.net/api/v2"
        self.request_fn = request_fn or _default_req(self.provider)

    def create_payment(self, input_data: CreatePaymentInput) -> PaymentSession:
        payload: dict[str, Any] = {
            "amount": input_data.amount,
            "currency": "dzd",
            "success_url": input_data.success_url,
        }
        if input_data.failure_url:
            payload["failure_url"] = input_data.failure_url
        if input_data.webhook_url:
            payload["webhook_endpoint"] = input_data.webhook_url
        if input_data.order_id:
            payload["metadata"] = {**(input_data.metadata or {}), "orderId": input_data.order_id}
        status_code, data = self.request_fn(
            f"{self.base_url}/checkouts",
            "POST",
            {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
            json.dumps(payload).encode("utf-8"),
        )
        if status_code >= 400:
            raise OneGateError(
                str(data.get("message", f"Chargily error {status_code}")),
                code="AUTH_ERROR" if status_code in (401, 403) else "PROVIDER_UNAVAILABLE",
                provider=self.provider,
                status_code=status_code,
                retryable=status_code >= 500,
            )
        return PaymentSession(
            id=str(data["id"]),
            provider=self.provider,
            checkout_url=str(data.get("checkout_url") or data.get("url")),
            status=str(data.get("status", "pending")),
            amount=float(data.get("amount", input_data.amount)),
            raw=data,
        )

    def verify_payment(self, payment_id: str) -> PaymentVerification:
        status_code, data = self.request_fn(
            f"{self.base_url}/checkouts/{urllib.parse.quote(payment_id)}",
            "GET",
            {"Authorization": f"Bearer {self.api_key}"},
            None,
        )
        if status_code >= 400:
            raise OneGateError(f"Chargily verify error {status_code}", code="PAYMENT_NOT_FOUND", provider=self.provider)
        st = str(data.get("status", "pending")).lower()
        return PaymentVerification(
            id=str(data.get("id", payment_id)),
            provider=self.provider,
            status=st,
            paid=st == "paid",
            amount=float(data.get("amount", 0)),
            raw=data,
        )

    def verify_webhook(self, raw_body: str | bytes, signature: str) -> WebhookEvent:
        if not verify_hmac_sha256(raw_body, signature, self.api_key):
            raise OneGateError("Invalid Chargily webhook signature.", code="WEBHOOK_SIGNATURE_INVALID", provider=self.provider)
        payload = json.loads(raw_body.decode("utf-8") if isinstance(raw_body, bytes) else raw_body)
        checkout = payload.get("data") or {}
        return WebhookEvent(
            type="payment.paid" if payload.get("type") == "checkout.paid" else "unknown",
            provider=self.provider,
            payment_id=str(checkout.get("id", "")),
            amount=float(checkout["amount"]) if "amount" in checkout else None,
            raw=payload,
        )


class OcpayAdapter:
    provider = "ocpay"

    def __init__(self, api_key: str, fee_mode: str = "NO_FEE", base_url: str = "https://api.oneclickdz.com/v3/ocpay", request_fn: RequestFn | None = None) -> None:
        if not api_key.strip():
            raise OneGateError("OCPay api_key is required.", code="AUTH_ERROR", provider=self.provider)
        self.api_key = api_key
        self.fee_mode = fee_mode
        self.base_url = base_url.rstrip("/")
        self.request_fn = request_fn or _default_req(self.provider)

    def create_payment(self, input_data: CreatePaymentInput) -> PaymentSession:
        if not isinstance(input_data.amount, int) or input_data.amount < 100 or input_data.amount > 500_000:
            raise OneGateError("OCPay amount must be an integer between 100 and 500,000 DZD.", code="INVALID_INPUT", provider=self.provider)
        title = (input_data.description or input_data.order_id or f"Order {input_data.amount} DZD").strip()
        payload: dict[str, Any] = {
            "productInfo": {"title": title, "description": title, "amount": input_data.amount},
            "feeMode": self.fee_mode,
            "redirectUrl": input_data.success_url,
        }
        if input_data.order_id:
            payload["ref"] = input_data.order_id
        status_code, resp = self.request_fn(
            f"{self.base_url}/createLink",
            "POST",
            {"X-Access-Token": self.api_key, "Content-Type": "application/json"},
            json.dumps(payload).encode("utf-8"),
        )
        if status_code >= 400 or resp.get("success") is False:
            raise OneGateError(str(resp.get("message", f"OCPay error {status_code}")), code="PROVIDER_UNAVAILABLE", provider=self.provider, retryable=status_code >= 500)
        data = resp.get("data") or resp
        payment_link = data.get("paymentLink") if isinstance(data.get("paymentLink"), dict) else {}
        product_info = payment_link.get("productInfo") if isinstance(payment_link.get("productInfo"), dict) else {}
        payment_ref = data.get("paymentRef") or payment_link.get("ref") or data.get("ref") or data.get("id")
        payment_url = data.get("paymentUrl") or data.get("url")
        if not payment_ref or not payment_url:
            raise OneGateError(
                "OneClickDZ OCPay did not return paymentUrl and paymentRef.",
                code="UNKNOWN_ERROR",
                provider=self.provider,
                retryable=True,
            )
        amount = data.get("amount")
        if amount is None:
            amount = product_info.get("amount", input_data.amount)
        return PaymentSession(
            id=str(payment_ref),
            provider=self.provider,
            checkout_url=str(payment_url),
            status="pending",
            amount=float(amount),
            raw=data,
        )

    def verify_payment(self, payment_id: str) -> PaymentVerification:
        status_code, resp = self.request_fn(
            f"{self.base_url}/checkPayment/{urllib.parse.quote(payment_id)}",
            "GET",
            {"X-Access-Token": self.api_key},
            None,
        )
        if status_code >= 400 or resp.get("success") is False:
            raise OneGateError(f"OCPay check error {status_code}", code="PAYMENT_NOT_FOUND", provider=self.provider)
        data = resp.get("data") or resp
        tx = data.get("transactionDetails") if isinstance(data.get("transactionDetails"), dict) else {}
        raw_status = str(data.get("status", "PENDING")).upper()
        paid = raw_status in ("CONFIRMED", "PAID", "SUCCESS")
        amount = tx.get("amount") if tx.get("amount") is not None else data.get("amount", 0)
        return PaymentVerification(
            id=str(data.get("paymentRef", payment_id)),
            provider=self.provider,
            status="paid" if paid else "pending",
            paid=paid,
            amount=float(amount),
            order_id=data.get("ref"),
            raw=data,
        )


class SatimAdapter:
    provider = "satim"

    def __init__(self, user_name: str, password: str, terminal_id: str, mode: str = "sandbox", request_fn: RequestFn | None = None) -> None:
        self.user_name = user_name
        self.password = password
        self.terminal_id = terminal_id
        self.base_url = "https://test2.satim.dz/payment/rest" if mode == "sandbox" else "https://cib.satim.dz/payment/rest"
        self.request_fn = request_fn or _default_req(self.provider)

    def create_payment(self, input_data: CreatePaymentInput) -> PaymentSession:
        if input_data.amount < 50:
            raise OneGateError("SATIM minimum amount is 50 DZD.", code="INVALID_INPUT", provider=self.provider)
        centimes = round(input_data.amount * 100)
        order_ref = "".join(c for c in (input_data.order_id or "ORD1") if c.isalnum())[:20] or "ORD1"
        params = urllib.parse.urlencode({
            "userName": self.user_name,
            "password": self.password,
            "orderNumber": order_ref,
            "amount": str(centimes),
            "currency": "012",
            "returnUrl": input_data.success_url,
            "failUrl": input_data.failure_url or input_data.success_url,
            "language": input_data.locale,
            "jsonParams": json.dumps({"force_terminal_id": self.terminal_id, "udf1": order_ref}),
        }).encode("utf-8")
        _, data = self.request_fn(
            f"{self.base_url}/register.do",
            "POST",
            {"Content-Type": "application/x-www-form-urlencoded"},
            params,
        )
        if int(data.get("errorCode", 0)) != 0:
            raise OneGateError(str(data.get("errorMessage", "SATIM error")), code="INVALID_INPUT", provider=self.provider)
        return PaymentSession(
            id=str(data["orderId"]),
            provider=self.provider,
            checkout_url=str(data["formUrl"]),
            status="pending",
            amount=float(input_data.amount),
            raw=data,
        )

    def verify_payment(self, payment_id: str) -> PaymentVerification:
        params = urllib.parse.urlencode({
            "userName": self.user_name,
            "password": self.password,
            "orderId": payment_id,
            "language": "FR",
        }).encode("utf-8")
        _, data = self.request_fn(
            f"{self.base_url}/confirmOrder.do",
            "POST",
            {"Content-Type": "application/x-www-form-urlencoded"},
            params,
        )
        paid = int(data.get("errorCode", 0)) == 0 and int(data.get("orderStatus", 0)) == 2
        return PaymentVerification(
            id=payment_id,
            provider=self.provider,
            status="paid" if paid else "failed",
            paid=paid,
            amount=float(data.get("amount", 0)) / 100.0,
            raw=data,
        )
