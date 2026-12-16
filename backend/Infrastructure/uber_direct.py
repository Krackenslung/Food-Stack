"""Uber Direct adapter (fallback courier) with a verified webhook.

Network access goes through an injectable ``http`` object, so tests use a fake and nothing here
calls Uber on import or construction. Secrets are never logged or put in an error message.
The webhook signature is HMAC-SHA256 (hex) of the raw body with the signing key.
"""

import hashlib
import hmac
import json
import time
from collections.abc import Mapping
from datetime import UTC, datetime

import requests

from backend.Services.delivery_ports import (
    CourierDelivery,
    CourierEvent,
    CourierRequest,
    GatewayError,
    SignatureError,
)

AUTH_URL = "https://auth.uber.com/oauth/v2/token"
API_URL = "https://api.uber.com/v1/customers"
SIGNATURE_HEADERS = ("X-Postmates-Signature", "X-Uber-Signature")
TIMEOUT_SECONDS = 10
TOKEN_SKEW_SECONDS = 60

# Uber status -> our delivery state.
STATE_MAP = {
    "pending": "assigned",
    "pickup": "assigned",
    "pickup_complete": "picked_up",
    "dropoff": "picked_up",
    "delivered": "delivered",
    "canceled": "cancelled",
    "cancelled": "cancelled",
    "returned": "failed",
}


def _eta_minutes(value: object) -> int | None:
    """Minutes until an ISO ``dropoff_eta``; None when absent or malformed."""
    if not isinstance(value, str):
        return None
    try:
        eta = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if eta.tzinfo is None:
        eta = eta.replace(tzinfo=UTC)
    return max(0, round((eta - datetime.now(UTC)).total_seconds() / 60))


def _courier_name(payload: dict) -> str | None:
    courier = payload.get("courier")
    name = courier.get("name") if isinstance(courier, dict) else None
    return str(name)[:100] if name else None


def _tracking(payload: dict) -> str | None:
    url = payload.get("tracking_url")
    return url[:500] if isinstance(url, str) and url.startswith("https://") else None


class UberDirectClient:
    def __init__(
        self,
        customer_id: str,
        client_id: str,
        client_secret: str,
        signing_key: str,
        http=None,
        clock=time.monotonic,
    ):
        if not all((customer_id, client_id, client_secret, signing_key)):
            raise ValueError("Uber Direct needs customer id, client id, secret and signing key.")
        self._customer = customer_id
        self._client_id = client_id
        self._secret = client_secret
        self._signing_key = signing_key.encode()
        self._http = http or requests.Session()
        self._clock = clock
        self._token: str | None = None
        self._token_until = 0.0

    def _request(self, method: str, url: str, **kwargs) -> dict:
        try:
            response = self._http.request(
                method, url, timeout=TIMEOUT_SECONDS, allow_redirects=False, **kwargs
            )
            payload = response.json()
        except Exception:
            raise GatewayError("Uber Direct request failed.") from None
        if not 200 <= response.status_code < 300 or not isinstance(payload, dict):
            raise GatewayError(f"Uber Direct answered HTTP {response.status_code}.")
        return payload

    def _bearer(self) -> str:
        now = self._clock()
        if self._token and now < self._token_until:
            return self._token
        payload = self._request(
            "POST",
            AUTH_URL,
            data={
                "client_id": self._client_id,
                "client_secret": self._secret,
                "grant_type": "client_credentials",
                "scope": "eats.deliveries",
            },
        )
        token = payload.get("access_token")
        if not isinstance(token, str) or not token:
            raise GatewayError("Uber Direct sent no access token.")
        self._token = token
        self._token_until = now + max(0, int(payload.get("expires_in") or 0) - TOKEN_SKEW_SECONDS)
        return token

    def create_delivery(self, request: CourierRequest) -> CourierDelivery:
        headers = {"Authorization": f"Bearer {self._bearer()}"}
        base = f"{API_URL}/{self._customer}"
        quote = self._request(
            "POST",
            f"{base}/delivery_quotes",
            headers=headers,
            json={
                "pickup_address": request.pickup_address,
                "dropoff_address": request.dropoff_address,
            },
        )
        quote_id = quote.get("id")
        if not isinstance(quote_id, str) or not quote_id:
            raise GatewayError("Uber Direct sent no quote id.")
        body = {
            "quote_id": quote_id,
            "external_id": request.external_id,
            "pickup_name": request.pickup_name,
            "pickup_address": request.pickup_address,
            "pickup_phone_number": request.pickup_phone,
            "dropoff_name": request.dropoff_name,
            "dropoff_address": request.dropoff_address,
            "dropoff_phone_number": request.dropoff_phone,
            "dropoff_notes": request.notes[:280],
            "manifest_items": [
                {"name": name[:100], "quantity": qty, "size": "small"}
                for name, qty in request.items
            ],
        }
        if request.idempotency_key:
            body["idempotency_key"] = request.idempotency_key[:100]
        created = self._request("POST", f"{base}/deliveries", headers=headers, json=body)
        ref = created.get("id")
        if not isinstance(ref, str) or not ref:
            raise GatewayError("Uber Direct sent no delivery id.")
        return CourierDelivery(
            ref=ref[:100],
            state=STATE_MAP.get(str(created.get("status")), "assigned"),
            tracking_url=_tracking(created),
            courier_name=_courier_name(created),
            eta_minutes=_eta_minutes(created.get("dropoff_eta")),
        )

    def parse_webhook(self, raw: bytes, headers: Mapping[str, str]) -> CourierEvent | None:
        signature = next((headers.get(name) for name in SIGNATURE_HEADERS if headers.get(name)), "")
        expected = hmac.new(self._signing_key, raw, hashlib.sha256).hexdigest()
        if not signature or not hmac.compare_digest(expected, signature.strip().lower()):
            raise SignatureError("Invalid Uber Direct signature.")
        try:
            payload = json.loads(raw)
        except (ValueError, UnicodeError, RecursionError):
            return None
        if not isinstance(payload, dict):
            return None
        data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
        ref = payload.get("delivery_id") or data.get("id")
        state = STATE_MAP.get(str(payload.get("status") or data.get("status")))
        if not isinstance(ref, str) or not ref or state is None:
            return None
        merged = {**data, **payload}
        event_id = payload.get("id")
        return CourierEvent(
            event_id=event_id[:100] if isinstance(event_id, str) and event_id else None,
            ref=ref[:100],
            state=state,
            tracking_url=_tracking(merged),
            courier_name=_courier_name(merged),
            eta_minutes=_eta_minutes(merged.get("dropoff_eta")),
        )
