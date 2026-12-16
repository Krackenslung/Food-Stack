"""Pey integration ports and provider-independent payment attempt primitives."""

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from enum import StrEnum
from typing import Protocol

_ULID = r"[0-7][0-9A-HJKMNP-TV-Z]{25}"


def identifier(value: object, *, ulid: bool = True) -> str:
    pattern = _ULID if ulid else r"[A-Za-z0-9][A-Za-z0-9._~-]{0,127}"
    if not isinstance(value, str) or not re.fullmatch(pattern, value, flags=re.IGNORECASE):
        raise ValueError("Invalid resource identifier.")
    return value


def money(value: object) -> Decimal:
    if type(value) not in (Decimal, int):
        raise ValueError("Amounts must be JSON numbers or Decimal.")
    amount = Decimal(value)
    try:
        if not amount.is_finite() or not 0 <= amount <= Decimal("99999999.99"):
            raise ValueError("Amount outside the FoodStack monetary range.")
        exact = amount.quantize(Decimal("0.01"))
        if exact != amount:
            raise ValueError("Amount has fractions of a cent.")
    except InvalidOperation:
        raise ValueError("Invalid amount.") from None
    return exact


class ChargeKind(StrEnum):
    QR = "qr"
    LINK = "link"
    PN = "pn"  # a request pushed to the customer's phone (POST /codi/pn)


class AttemptState(StrEnum):
    CREATING = "creating"
    ISSUED = "issued"
    UNCERTAIN = "uncertain"
    FAILED = "failed"


class ReceiptDisposition(StrEnum):
    CONFIRMED = "confirmed"
    PARTIAL = "partial"
    EXCESS = "excess"
    ADDITIONAL = "additional"
    LATE = "late"
    MISMATCH = "mismatch"
    WRONG_METHOD = "wrong_method"


@dataclass(frozen=True)
class CodiOrder:
    id: int
    total: Decimal
    currency: str
    status: str
    payment_method: str
    #: Who may charge it (F-08): the signed-in owner, the guest's secret token, or whoever created
    #: it at the counter.
    user_id: int | None = None
    guest_token: str | None = field(default=None, repr=False)
    created_by_user_id: int | None = None
    payment_status: str = "unpaid"


@dataclass(frozen=True)
class PeyCharge:
    id: str
    url: str | None = field(default=None, repr=False)
    qr_string: str | None = field(default=None, repr=False)
    qr_image: str | None = field(default=None, repr=False)


@dataclass(frozen=True)
class PeyAttempt:
    id: str
    order_id: int
    kind: ChargeKind
    expected: Decimal
    currency: str
    created_at: int
    num_ref: str
    expires_at: int | None = None
    state: AttemptState = AttemptState.CREATING
    charge: PeyCharge | None = None
    live: bool = True  # False once replaced by a newer attempt
    #: The order total at reservation time when it differs from ``expected`` (hackathon demo
    #: amount). Not stored: only ``reserve`` reads it.
    order_total: Decimal | None = None


@dataclass(frozen=True)
class PeyLink:
    id: str
    reference: str | None
    amount: Decimal
    state: str
    remaining: Decimal
    methods: tuple[str, ...]
    transaction_ids: tuple[str, ...]


@dataclass(frozen=True)
class PeyReceipt:
    id: str
    status: str
    base: Decimal | None
    total: Decimal
    currency: str
    method: str
    paid_at: int | None
    payable_type: str | None = None
    payable_id: str | None = None
    reference: str | None = None


@dataclass(frozen=True)
class ReceiptPage:
    items: tuple[PeyReceipt, ...]
    next_token: str | None


@dataclass(frozen=True)
class ReceiptDecision:
    transaction_id: str
    disposition: ReceiptDisposition
    can_release: bool = False
    additional: bool = False


@dataclass(frozen=True)
class Reconciliation:
    duplicate_event: bool = False
    duplicate_transactions: int = 0
    decisions: tuple[ReceiptDecision, ...] = ()


class PeyError(RuntimeError):
    """Sanitized boundary error. Never includes headers, bodies or provider metadata."""

    def __init__(self, code: str, status: int, *, uncertain: bool = False):
        super().__init__(code)
        self.code = code
        self.status = status
        self.uncertain = uncertain


class PeyGateway(Protocol):
    def create_qr(
        self, amount: Decimal, reference: str, num_ref: str, *, expiration: int
    ) -> PeyCharge: ...

    def create_link(
        self, amount: Decimal, reference: str, success_url: str, back_url: str
    ) -> PeyCharge: ...

    def create_phone_request(
        self, amount: Decimal, reference: str, num_ref: str, phone: str, *, expiration: int
    ) -> PeyCharge: ...

    def get_link(self, charge_id: str) -> PeyLink: ...

    def get_transaction(self, transaction_id: str) -> PeyReceipt: ...

    def get_qr_transactions(self, charge_id: str, next_token: str | None = None) -> ReceiptPage: ...


ReceiptClassifier = Callable[[CodiOrder | None, PeyReceipt, bool], ReceiptDecision]


class PeyRepository(Protocol):
    def read_order(self, order_id: int) -> CodiOrder | None: ...

    def reserve(self, attempt: PeyAttempt) -> bool:
        """Compare the order snapshot and reserve one attempt per order atomically."""
        ...

    def finish_creation(self, attempt: PeyAttempt) -> None:
        """Replace only the original CREATING reservation, under lock."""
        ...

    def get_attempt(self, attempt_id: str) -> PeyAttempt | None: ...

    def find_attempt(self, kind: ChargeKind, charge_id: str) -> PeyAttempt | None: ...

    def seen_event(self, event_id: str) -> bool: ...

    def live_attempt(self, order_id: int) -> PeyAttempt | None:
        """The order's current attempt (the one the screens show), or None."""
        ...

    def retire_attempt(self, attempt_id: str) -> None:
        """Stop showing an attempt so a new one can be created. The row stays: the provider
        charge may still be paid until it expires, and that late payment is still reconciled."""
        ...

    def request_refund(self, order_id: int, user_id: int, reason: str | None) -> int:
        """Open an admin task to return a CoDi payment by hand. Moves no money. Returns its id;
        asking twice for the same open order returns the same task."""
        ...

    def review_queue(self) -> list[dict]:
        """Receipts that need a person: everything that is not a plain confirmed payment, and the
        open refund tasks."""
        ...

    def reconcile(
        self,
        event_id: str | None,
        attempt: PeyAttempt,
        receipts: tuple[PeyReceipt, ...],
        classify: ReceiptClassifier,
    ) -> Reconciliation:
        """Atomically reserve the event, dedupe transactions and classify under the order lock.

        Pass whether a prior eligible receipt already reserved release, even within this batch.
        Persist receipts plus decisions, including additional and mismatched payments.
        """
        ...
