"""Direct REST adapter for the documented Pey CoDi operations."""

import json
import re
from decimal import Decimal
from urllib.parse import quote, urlsplit

import requests

from backend.Services.pey_ports import (
    PeyCharge,
    PeyError,
    PeyLink,
    PeyReceipt,
    ReceiptPage,
    identifier,
    money,
)

PEY_ORIGIN = "https://api.pey.mx"
_MAX_RESPONSE = 2 * 1024 * 1024


def _text(value: object, maximum: int = 2048) -> str:
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= maximum
        or any(ord(char) < 32 or ord(char) == 127 for char in value)
    ):
        raise ValueError("Invalid provider value.")
    return value


def https_url(value: object, host: str | None = None) -> str:
    url = _text(value)
    parts = urlsplit(url)
    if (
        not url.startswith("https://")
        or not parts.hostname
        or (host and parts.hostname != host)
        or parts.username is not None
        or parts.password is not None
        or parts.port not in (None, 443)
        or any(char.isspace() or char in "\\#" for char in url)
    ):
        raise ValueError("Invalid HTTPS URL.")
    return url


def _receipt(raw: dict) -> PeyReceipt:
    breakdown = raw.get("amountBreakdown") or {}
    metadata = raw.get("metadata") or {}
    metadata = metadata.get("externalMetadata") or {}
    date = raw.get("datePaid")
    status = _text(raw["status"], 20)
    if status not in {"PENDING", "PAID"} or (
        status == "PAID" and (type(date) is not int or date <= 0)
    ):
        raise ValueError("Invalid transaction state or timestamp.")
    return PeyReceipt(
        id=identifier(raw["id"]),
        status=status,
        base=money(breakdown["base"]) if "base" in breakdown else None,
        total=money(raw["amount"]),
        currency=_text(raw["currency"], 3),
        method=_text(raw["paymentMethod"], 20),
        paid_at=date,
        payable_type=raw.get("payableType"),
        payable_id=raw.get("payableId"),
        reference=metadata.get("foodstackAttempt"),
    )


class PeyClient:
    def __init__(
        self,
        api_key: str,
        base_url: str = PEY_ORIGIN,
        *,
        bank_account_id: str | None = None,
        allow_writes: bool = False,
    ):
        if base_url.rstrip("/") != PEY_ORIGIN:
            raise ValueError("Pey API base URL must be the documented origin.")
        if not api_key or not re.fullmatch(r"[!-~]{1,4096}", api_key):
            raise ValueError("Invalid Pey API key configuration.")
        self._api_key = api_key
        self._bank_account_id = identifier(bank_account_id) if bank_account_id else None
        self._allow_writes = allow_writes

    def _request(self, method: str, path: str, status: int, *, data=None, params=None) -> dict:
        write = method == "POST"
        if write and not self._allow_writes:
            raise PeyError("PEY_WRITES_DISABLED", 503)
        try:
            with requests.Session() as session:
                session.trust_env = False
                with session.request(
                    method,
                    PEY_ORIGIN + path,
                    headers={
                        "Authorization": f"Bearer {self._api_key}",
                        "Accept": "application/json",
                        "Content-Type": "application/json",
                    },
                    data=data,
                    params=params,
                    timeout=(3, 12),
                    allow_redirects=False,
                    stream=True,
                ) as response:
                    if response.status_code != status:
                        status_code = response.status_code
                        code = {
                            429: "PEY_RATE_LIMITED",
                            503: "PEY_UNAVAILABLE",
                            404: "PEY_NOT_FOUND",
                        }.get(status_code, "PEY_REQUEST_FAILED")
                        raise PeyError(code, status_code, uncertain=write)
                    content = bytearray()
                    for chunk in response.iter_content(16384):
                        content.extend(chunk)
                        if len(content) > _MAX_RESPONSE:
                            raise PeyError("PEY_INVALID_RESPONSE", 502, uncertain=write)
                    result = json.loads(content, parse_float=Decimal)
        except requests.RequestException:
            raise PeyError("PEY_RESPONSE_LOST", 503, uncertain=write) from None
        except (ValueError, RecursionError):
            raise PeyError("PEY_INVALID_RESPONSE", 502, uncertain=write) from None
        if not isinstance(result, dict):
            raise PeyError("PEY_INVALID_RESPONSE", 502, uncertain=write)
        return result

    @staticmethod
    def _body(amount: Decimal, fields: dict) -> str:
        amount = money(amount)
        if amount <= 0:
            raise ValueError("CoDi charge amount must be positive.")
        # Pey expects a JSON number. Keep the Decimal lexeme without converting to float.
        return '{"amount":' + format(amount, ".2f") + "," + json.dumps(fields)[1:]

    def create_qr(
        self, amount: Decimal, reference: str, num_ref: str, *, expiration: int
    ) -> PeyCharge:
        if (
            not re.fullmatch(r"[0-9]{1,7}", num_ref)
            or type(expiration) is not int
            or expiration < 360
        ):
            raise ValueError("Invalid QR reference or expiration.")
        fields = {
            "concept": f"FoodStack {num_ref}",
            "numRef": num_ref,
            "expiration": expiration,
            "generateImage": True,
            "metadata": {"foodstackAttempt": _text(reference, 255)},
        }
        if self._bank_account_id:
            fields["bankAccountId"] = self._bank_account_id
        raw = self._request("POST", "/codi/qr", 201, data=self._body(amount, fields))
        try:
            image = raw.get("qrImage")
            return PeyCharge(
                identifier(raw["id"], ulid=False),
                qr_string=_text(raw["qrString"], 16384),
                qr_image=_text(image, _MAX_RESPONSE) if image is not None else None,
            )
        except (KeyError, TypeError, ValueError):
            raise PeyError("PEY_INVALID_RESPONSE", 502, uncertain=True) from None

    def create_phone_request(
        self, amount: Decimal, reference: str, num_ref: str, phone: str, *, expiration: int
    ) -> PeyCharge:
        """Push a CoDi payment request to the customer's phone (``POST /codi/pn``). The phone is
        sent to pey and never stored or logged here."""
        if (
            not re.fullmatch(r"[0-9]{1,7}", num_ref)
            or not re.fullmatch(r"[0-9]{10}", phone)
            or type(expiration) is not int
            or expiration < 360
        ):
            raise ValueError("Invalid phone request.")
        fields = {
            "phoneNumber": phone,
            "concept": f"FoodStack {num_ref}",
            "numRef": num_ref,
            "expiration": expiration,
            "metadata": {"foodstackAttempt": _text(reference, 255)},
        }
        if self._bank_account_id:
            fields["bankAccountId"] = self._bank_account_id
        raw = self._request("POST", "/codi/pn", 200, data=self._body(amount, fields))
        try:
            # The transaction is the resource to watch: the webhook and the reconciliation both
            # carry its id.
            return PeyCharge(identifier(raw["transactionId"]))
        except (KeyError, TypeError, ValueError):
            raise PeyError("PEY_INVALID_RESPONSE", 502, uncertain=True) from None

    def create_link(self, amount, reference, success_url, back_url) -> PeyCharge:
        fields = {
            "successUrl": https_url(success_url),
            "backUrl": https_url(back_url),
            "hasTip": False,
            "isMultiplePayments": False,
            "clientReferenceId": _text(reference, 255),
            "metadata": {"foodstackAttempt": reference},
        }
        raw = self._request("POST", "/payment-link/create", 200, data=self._body(amount, fields))
        try:
            return PeyCharge(identifier(raw["id"]), url=https_url(raw["url"], "app.pey.mx"))
        except (KeyError, TypeError, ValueError):
            raise PeyError("PEY_INVALID_RESPONSE", 502, uncertain=True) from None

    def get_codi_account_status(self, account_id: str) -> str:
        account_id = identifier(account_id)
        data = self._request("GET", "/bank-account/" + account_id, 200)
        status = data.get("codiStatus")
        if data.get("id") != account_id or status not in (
            "PENDING",
            "PROCESSING",
            "ACTIVE",
            "ERROR",
        ):
            raise PeyError("PEY_INVALID_RESPONSE", 502)
        return status

    def get_link(self, charge_id: str) -> PeyLink:
        raw = self._request("GET", "/payment-link/" + identifier(charge_id), 200)
        try:
            status = _text(raw["status"], 20)
            if status not in {"PENDING", "PROCESSING", "PAID", "PARTIAL"}:
                raise ValueError("Unknown link state.")
            return PeyLink(
                identifier(raw["id"]),
                raw.get("clientReferenceId"),
                money(raw["amount"]),
                status,
                money(raw["remainingAmount"]),
                tuple(_text(method, 30) for method in raw["paymentMethods"]),
                tuple(identifier(entry["transactionId"]) for entry in raw["transactions"]),
            )
        except (KeyError, TypeError, ValueError):
            raise PeyError("PEY_INVALID_RESPONSE", 502) from None

    def get_transaction(self, transaction_id: str) -> PeyReceipt:
        raw = self._request("GET", "/transaction/" + identifier(transaction_id), 200)
        try:
            return _receipt(raw)
        except (KeyError, TypeError, ValueError, AttributeError):
            raise PeyError("PEY_INVALID_RESPONSE", 502) from None

    def get_qr_transactions(self, charge_id: str, next_token: str | None = None) -> ReceiptPage:
        params = {"nextToken": _text(next_token, 8192)} if next_token is not None else None
        raw = self._request(
            "GET",
            "/transaction/codi/qr/" + quote(identifier(charge_id, ulid=False), safe=""),
            200,
            params=params,
        )
        try:
            token = raw.get("nextToken")
            return ReceiptPage(
                tuple(_receipt(row) for row in raw["items"]),
                _text(token, 8192) if token is not None else None,
            )
        except (KeyError, TypeError, ValueError, AttributeError):
            raise PeyError("PEY_INVALID_RESPONSE", 502) from None
