from __future__ import annotations

import hashlib
import hmac
import json
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Protocol


class OneGateError(Exception):
    def __init__(
        self,
        message: str,
        *,
        code: str,
        provider: str | None = None,
        status_code: int | None = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable


@dataclass
class PaymentCustomer:
    name: str | None = None
    email: str | None = None
    phone: str | None = None


@dataclass
class CreatePaymentInput:
    amount: float
    success_url: str
    currency: str = "DZD"
    order_id: str | None = None
    description: str | None = None
    payment_method: str | None = None
    failure_url: str | None = None
    webhook_url: str | None = None
    locale: str = "fr"
    customer: PaymentCustomer | None = None
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class PaymentSession:
    id: str
    provider: str
    checkout_url: str
    status: str
    amount: float
    currency: str = "DZD"
    raw: Any = None


@dataclass
class PaymentVerification:
    id: str
    provider: str
    status: str
    paid: bool
    amount: float
    currency: str = "DZD"
    order_id: str | None = None
    payment_method: str | None = None
    raw: Any = None


@dataclass
class WebhookEvent:
    type: str
    provider: str
    payment_id: str
    amount: float | None = None
    order_id: str | None = None
    raw: Any = None


class OneGateAdapter(Protocol):
    provider: str

    def create_payment(self, input_data: CreatePaymentInput) -> PaymentSession: ...
    def verify_payment(self, payment_id: str) -> PaymentVerification: ...


def verify_hmac_sha256(raw_body: str | bytes, signature: str, secret: str) -> bool:
    if not signature or not secret:
        return False
    body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else raw_body
    normalized = signature.strip()
    if normalized.lower().startswith("sha256="):
        normalized = normalized[7:]
    expected = hmac.new(secret.encode("utf-8"), body_bytes, hashlib.sha256).hexdigest()
    return hmac.compare_digest(normalized, expected)


def _validate_input(input_data: CreatePaymentInput) -> None:
    if input_data.amount <= 0:
        raise OneGateError(
            "Payment amount must be a positive number in DZD.",
            code="INVALID_INPUT",
            retryable=False,
        )
    if input_data.currency != "DZD":
        raise OneGateError(
            f"Unsupported currency {input_data.currency}. Only DZD is supported.",
            code="INVALID_INPUT",
            retryable=False,
        )
    parsed = urllib.parse.urlparse(input_data.success_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise OneGateError(
            "success_url must be a valid http(s) URL.",
            code="INVALID_INPUT",
            retryable=False,
        )


def _http_request(
    url: str,
    *,
    method: str = "GET",
    headers: dict[str, str] | None = None,
    body: bytes | None = None,
    provider: str,
) -> tuple[int, dict[str, Any]]:
    req = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            data = json.loads(raw) if raw else {}
        except Exception:
            data = {"message": raw}
        return err.code, data
    except Exception as err:
        raise OneGateError(
            f"Unable to reach {provider} API: {err}",
            code="PROVIDER_UNAVAILABLE",
            provider=provider,
            retryable=True,
        ) from err


class OneGateClient:
    def __init__(
        self,
        adapters: list[OneGateAdapter],
        *,
        enable_fallback: bool = False,
        on_fallback: Callable[[Exception, str, str], None] | None = None,
    ) -> None:
        if not adapters:
            raise OneGateError(
                "At least one adapter is required.",
                code="INVALID_INPUT",
                retryable=False,
            )
        self.adapters = adapters
        self._by_provider = {a.provider: a for a in adapters}
        self.enable_fallback = enable_fallback
        self.on_fallback = on_fallback

    def create_payment(
        self, input_data: CreatePaymentInput, preferred_provider: str | None = None
    ) -> PaymentSession:
        _validate_input(input_data)
        ordered = (
            [self._by_provider[preferred_provider]]
            if preferred_provider
            else (self.adapters if self.enable_fallback else [self.adapters[0]])
        )
        errors: list[tuple[str, Exception]] = []
        for idx, adapter in enumerate(ordered):
            try:
                return adapter.create_payment(input_data)
            except OneGateError as err:
                if not self.enable_fallback or not err.retryable:
                    raise
                errors.append((adapter.provider, err))
                if idx + 1 < len(ordered) and self.on_fallback:
                    self.on_fallback(err, adapter.provider, ordered[idx + 1].provider)
        last_provider, _ = errors[-1]
        raise OneGateError(
            "All payment providers failed.",
            code="ALL_PROVIDERS_FAILED",
            provider=last_provider,
            retryable=True,
        )

    def verify_payment(
        self, payment_id: str, provider: str | None = None
    ) -> PaymentVerification:
        adapter = self._by_provider[provider] if provider else self.adapters[0]
        return adapter.verify_payment(payment_id)
