"""CoDi charge and reconciliation logic. FoodStack order mutation is a SQL integration step."""

import re
import time
from collections.abc import Callable
from dataclasses import replace
from uuid import uuid4

from backend.Services.pey_ports import (
    AttemptState,
    ChargeKind,
    CodiOrder,
    PeyAttempt,
    PeyError,
    PeyGateway,
    PeyLink,
    PeyReceipt,
    PeyRepository,
    ReceiptDecision,
    ReceiptDisposition,
    Reconciliation,
    identifier,
    money,
)

QR_EXPIRATION = 600
_MAX_PAGES = 20
_MAX_LINK_TRANSACTIONS = 80


def normalize_event(event_id: str, payload: dict) -> dict | None:
    """Keep only fields needed for later reconciliation of a signed event."""
    if not isinstance(event_id, str) or not re.fullmatch(r"[!-~]{1,255}", event_id):
        raise PeyError("PEY_INVALID_EVENT", 400)
    event_type = payload.get("type")
    try:
        if event_type == "codi.qr.payment_received":
            reference = payload.get("numRef")
            if reference is not None and not (
                isinstance(reference, str) and re.fullmatch(r"[0-9]{1,7}", reference)
            ):
                raise ValueError("Invalid QR reference.")
            return {
                "type": event_type,
                "codiQrId": identifier(payload.get("codiQrId"), ulid=False),
                "transactionId": identifier(payload.get("transactionId")),
                "numRef": reference,
            }
        if event_type == "payment_link.status_updated":
            reference = payload.get("clientReferenceId")
            rows = payload["transactions"]
            if not isinstance(rows, list) or (
                reference is not None
                and not (isinstance(reference, str) and re.fullmatch(r"[!-~]{1,255}", reference))
            ):
                raise ValueError("Invalid link event.")
            return {
                "type": event_type,
                "paymentLinkId": identifier(payload.get("paymentLinkId")),
                "transactions": [
                    {"transactionId": identifier(row["transactionId"])} for row in rows
                ],
                "clientReferenceId": reference,
            }
    except (KeyError, TypeError, ValueError):
        raise PeyError("PEY_INVALID_EVENT", 400) from None
    return None


class PeyPaymentService:
    def __init__(
        self,
        gateway: PeyGateway,
        repository: PeyRepository,
        *,
        clock: Callable[[], float] = time.time,
    ):
        self._gateway = gateway
        self._repo = repository
        self._clock = clock

    def start(
        self,
        order_id: int,
        kind: ChargeKind,
        *,
        success_url: str | None = None,
        back_url: str | None = None,
    ) -> PeyAttempt:
        if type(order_id) is not int or order_id < 1 or not isinstance(kind, ChargeKind):
            raise PeyError("PEY_ORDER_INVALID", 422)
        order = self._repo.read_order(order_id)
        if (
            order is None
            or order.id != order_id
            or order.currency != "MXN"
            or order.status != "pending_payment"
            or order.payment_method != "codi"
        ):
            raise PeyError("PEY_ORDER_INVALID", 422)
        try:
            amount = money(order.total)
            if amount <= 0:
                raise ValueError("Zero charge.")
        except ValueError:
            raise PeyError("PEY_ORDER_INVALID", 422) from None
        token = uuid4()
        started = int(self._clock())
        attempt = PeyAttempt(
            token.hex,
            order_id,
            kind,
            amount,
            order.currency,
            started,
            str(token.int % 9_999_999 + 1),
            started + QR_EXPIRATION if kind == ChargeKind.QR else None,
        )
        if not self._repo.reserve(attempt):
            raise PeyError("PEY_ATTEMPT_EXISTS", 409)
        try:
            if kind == ChargeKind.QR:
                charge = self._gateway.create_qr(
                    amount, attempt.id, attempt.num_ref, expiration=QR_EXPIRATION
                )
            else:
                if not success_url or not back_url:
                    raise ValueError("Missing return URLs.")
                charge = self._gateway.create_link(amount, attempt.id, success_url, back_url)
        except PeyError as error:
            state = AttemptState.UNCERTAIN if error.uncertain else AttemptState.FAILED
            self._repo.finish_creation(replace(attempt, state=state))
            raise
        except ValueError:
            self._repo.finish_creation(replace(attempt, state=AttemptState.FAILED))
            raise PeyError("PEY_CHARGE_INVALID", 422) from None

        attempt = replace(attempt, state=AttemptState.ISSUED, charge=charge)
        self._repo.finish_creation(attempt)
        if kind == ChargeKind.LINK:
            self._check_link(attempt, self._gateway.get_link(charge.id), require_codi=True)
        return attempt

    @staticmethod
    def _check_link(attempt: PeyAttempt, link: PeyLink, *, require_codi: bool = False) -> None:
        if (
            attempt.charge is None
            or link.id != attempt.charge.id
            or link.reference != attempt.id
            or link.amount != attempt.expected
        ):
            raise PeyError("PEY_LINK_MISMATCH", 502)
        if require_codi:
            if set(link.methods) != {"CODI"}:
                raise PeyError("PEY_LINK_NOT_CODI_ONLY", 422)
            if (
                link.state != "PENDING"
                or link.remaining != attempt.expected
                or link.transaction_ids
            ):
                raise PeyError("PEY_LINK_NOT_PAYABLE", 409)

    def shareable_link(self, order_id: int, attempt_id: str) -> str:
        """Recover and verify a link saved before a failed CoDi availability check."""
        attempt = self._repo.get_attempt(attempt_id)
        if (
            not attempt
            or attempt.order_id != order_id
            or attempt.kind != ChargeKind.LINK
            or not attempt.charge
            or not attempt.charge.url
        ):
            raise PeyError("PEY_ATTEMPT_NOT_FOUND", 404)
        self._check_link(attempt, self._gateway.get_link(attempt.charge.id), require_codi=True)
        return attempt.charge.url

    def handle_event(self, event_id: str, payload: dict) -> Reconciliation:
        event = normalize_event(event_id, payload)
        if event is None:
            return Reconciliation()
        if self._repo.seen_event(event_id):
            return Reconciliation(duplicate_event=True)
        event_type = event["type"]
        if event_type == "codi.qr.payment_received":
            kind = ChargeKind.QR
            charge_id = event["codiQrId"]
            required = {event["transactionId"]}
        else:
            kind = ChargeKind.LINK
            charge_id = event["paymentLinkId"]
            required = {item["transactionId"] for item in event["transactions"]}

        attempt = self._repo.find_attempt(kind, charge_id)
        if attempt is None:
            # A provider notification can arrive before the create response is stored.
            raise PeyError("PEY_ATTEMPT_NOT_LINKED", 503)
        if kind == ChargeKind.QR and event.get("numRef") not in (None, attempt.num_ref):
            raise PeyError("PEY_EVENT_REFERENCE_MISMATCH", 422)
        if kind == ChargeKind.LINK and event.get("clientReferenceId") not in (None, attempt.id):
            raise PeyError("PEY_EVENT_REFERENCE_MISMATCH", 422)
        return self._reconcile(attempt, required, event_id)

    def reconcile(self, order_id: int, attempt_id: str) -> Reconciliation:
        attempt = self._repo.get_attempt(attempt_id)
        if attempt is None or attempt.order_id != order_id or attempt.charge is None:
            raise PeyError("PEY_ATTEMPT_NOT_FOUND", 404)
        return self._reconcile(attempt, set(), None)

    def _reconcile(
        self, attempt: PeyAttempt, required: set[str], event_id: str | None
    ) -> Reconciliation:
        assert attempt.charge is not None
        if attempt.kind == ChargeKind.QR:
            receipts = self._qr_receipts(attempt.charge.id)
        else:
            link = self._gateway.get_link(attempt.charge.id)
            self._check_link(attempt, link)
            ids = set(link.transaction_ids)
            if len(ids) > _MAX_LINK_TRANSACTIONS:
                raise PeyError("PEY_LINK_TRANSACTION_LIMIT", 503)
            if required - ids:
                raise PeyError("PEY_SETTLEMENT_NOT_VISIBLE", 503)
            receipts = tuple(self._gateway.get_transaction(item) for item in sorted(ids))
            if {receipt.id for receipt in receipts} != ids:
                raise PeyError("PEY_TRANSACTION_MISMATCH", 502)
            if any(
                receipt.status == "PAID"
                and receipt.method == "CODI"
                and receipt.base == attempt.expected
                for receipt in receipts
            ) and (link.state != "PAID" or link.remaining != 0):
                raise PeyError("PEY_SETTLEMENT_NOT_VISIBLE", 503)

        paid = tuple(
            sorted(
                (receipt for receipt in receipts if receipt.status == "PAID"),
                key=lambda item: (item.paid_at or 0, item.id),
            )
        )
        if required - {receipt.id for receipt in paid}:
            raise PeyError("PEY_SETTLEMENT_NOT_VISIBLE", 503)
        return self._repo.reconcile(
            event_id,
            attempt,
            paid,
            lambda order, receipt, released: self._classify(attempt, order, receipt, released),
        )

    def _qr_receipts(self, qr_id: str) -> tuple[PeyReceipt, ...]:
        token = None
        seen_tokens: set[str] = set()
        receipts: dict[str, PeyReceipt] = {}
        for _ in range(_MAX_PAGES):
            page = self._gateway.get_qr_transactions(qr_id, token)
            for receipt in page.items:
                current = receipts.get(receipt.id)
                if current is None or current.status == "PENDING":
                    receipts[receipt.id] = receipt
            token = page.next_token
            if token is None:
                return tuple(receipts.values())
            if token in seen_tokens:
                break
            seen_tokens.add(token)
        raise PeyError("PEY_RECONCILIATION_PAGE_LIMIT", 503)

    @staticmethod
    def _classify(
        attempt: PeyAttempt, order: CodiOrder | None, receipt: PeyReceipt, released: bool
    ) -> ReceiptDecision:
        assert attempt.charge is not None
        if attempt.kind == ChargeKind.LINK:
            linked = (
                receipt.payable_type == "PAYMENT_LINK" and receipt.payable_id == attempt.charge.id
            )
        else:
            # The authenticated QR listing scopes items to the requested QR. Per-item
            # payableId/payableType are not required by the documented schema.
            linked = receipt.payable_type in (None, "API_CODI_QR") and receipt.payable_id in (
                None,
                attempt.charge.id,
            )
        if (
            not linked
            or receipt.reference not in (None, attempt.id)
            or receipt.currency != attempt.currency
            or receipt.base is None
            or receipt.paid_at is None
            or receipt.paid_at < attempt.created_at
            or receipt.base <= 0
            or receipt.total < receipt.base
            or order is None
            or order.id != attempt.order_id
            or order.currency != attempt.currency
            or order.total != attempt.expected
            or order.payment_method != "codi"
        ):
            kind = ReceiptDisposition.MISMATCH
        elif receipt.method != "CODI":
            kind = ReceiptDisposition.WRONG_METHOD
        elif (
            order.status == "cancelled"
            or receipt.paid_at is None
            or (attempt.expires_at is not None and receipt.paid_at >= attempt.expires_at)
        ):
            kind = ReceiptDisposition.LATE
        elif receipt.base < attempt.expected:
            kind = ReceiptDisposition.PARTIAL
        elif receipt.base > attempt.expected:
            kind = ReceiptDisposition.EXCESS
        elif released:
            kind = ReceiptDisposition.ADDITIONAL
        elif order.status != "pending_payment":
            kind = ReceiptDisposition.MISMATCH
        else:
            kind = ReceiptDisposition.CONFIRMED
        additional = released and kind not in (
            ReceiptDisposition.MISMATCH,
            ReceiptDisposition.WRONG_METHOD,
        )
        return ReceiptDecision(receipt.id, kind, kind == ReceiptDisposition.CONFIRMED, additional)
