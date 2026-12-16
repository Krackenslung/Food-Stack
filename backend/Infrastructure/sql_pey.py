"""SQL adapter for pey CoDi payments (F-08) over the tables of the 012 draft.

Needs ``docs/sql/postgres/drafts/012_pey_codi.sql`` applied, which only Jesús does (it is not in
``migrations/``). Every method that changes more than one row runs in one transaction with the
order row locked, so two webhooks, a poll and a cashier never release the same order twice. The
unique index ``UX_Pey_Receipts_Release`` is the last line of that rule.
"""

from datetime import UTC, datetime
from decimal import Decimal

from psycopg.errors import UniqueViolation

from backend.Infrastructure.sql_common import to_decimal
from backend.Infrastructure.sql_repositories import SqlOrderRepository
from backend.Services.pey_ports import (
    AttemptState,
    ChargeKind,
    CodiOrder,
    PeyAttempt,
    PeyCharge,
    PeyReceipt,
    ReceiptClassifier,
    Reconciliation,
)

ATTEMPT_COLUMNS = (
    "Id, Order_Id, Kind, Expected_Amount, Currency, Num_Ref, State, Charge_Id, Qr_String, "
    "Link_Url, Expires_At, Created_At, Status"
)


def _epoch(value: datetime | None) -> int | None:
    return None if value is None else int(value.timestamp())


def _stamp(value: int | None) -> datetime | None:
    return None if value is None else datetime.fromtimestamp(value, UTC)


def _order(row) -> CodiOrder:
    return CodiOrder(
        row.Id,
        to_decimal(row.Total),
        str(row.Currency).upper(),
        row.Status,
        row.Payment_Method,
        user_id=row.User_Id,
        guest_token=row.Guest_Token,
        created_by_user_id=row.Created_By_User_Id,
        payment_status=row.Payment_Status,
    )


ORDER_SELECT = (
    "SELECT Id, Total, Currency, Status, Payment_Method, Payment_Status, User_Id, Guest_Token, "
    "Created_By_User_Id FROM Orders WHERE Id = ?"
)


def _attempt(row) -> PeyAttempt:
    charge = None
    if row.Charge_Id is not None:
        charge = PeyCharge(row.Charge_Id, url=row.Link_Url, qr_string=row.Qr_String)
    return PeyAttempt(
        row.Id.hex,
        row.Order_Id,
        ChargeKind(row.Kind),
        to_decimal(row.Expected_Amount),
        str(row.Currency).upper(),
        _epoch(row.Created_At) or 0,
        row.Num_Ref,
        _epoch(row.Expires_At),
        AttemptState(row.State),
        charge,
        live=row.Status == 1,
    )


class SqlPeyRepository(SqlOrderRepository):
    # ---- reads ----
    def read_order(self, order_id: int) -> CodiOrder | None:
        rows = self._query(ORDER_SELECT, order_id)
        return _order(rows[0]) if rows else None

    def get_attempt(self, attempt_id: str) -> PeyAttempt | None:
        rows = self._query(f"SELECT {ATTEMPT_COLUMNS} FROM Pey_Attempts WHERE Id = ?", attempt_id)
        return _attempt(rows[0]) if rows else None

    def find_attempt(self, kind: ChargeKind, charge_id: str) -> PeyAttempt | None:
        # Replaced attempts are still found: their charge can be paid until it expires.
        rows = self._query(
            f"SELECT {ATTEMPT_COLUMNS} FROM Pey_Attempts WHERE Kind = ? AND Charge_Id = ?",
            kind.value,
            charge_id,
        )
        return _attempt(rows[0]) if rows else None

    def live_attempt(self, order_id: int) -> PeyAttempt | None:
        rows = self._query(
            f"SELECT {ATTEMPT_COLUMNS} FROM Pey_Attempts WHERE Order_Id = ? AND Status = 1",
            order_id,
        )
        return _attempt(rows[0]) if rows else None

    def seen_event(self, event_id: str) -> bool:
        return bool(self._query("SELECT 1 FROM Pey_Webhook_Events WHERE Event_Id = ?", event_id))

    # ---- attempts ----
    def reserve(self, attempt: PeyAttempt) -> bool:
        try:
            with self._tx() as cur:
                row = cur.execute(ORDER_SELECT + " FOR UPDATE", attempt.order_id).fetchone()
                if row is None:
                    return False
                order = _order(row)
                if (
                    order.status != "pending_payment"
                    or order.payment_method != "codi"
                    or order.payment_status == "paid"
                    or order.total
                    != (
                        attempt.order_total if attempt.order_total is not None else attempt.expected
                    )
                    or order.currency != attempt.currency
                ):
                    return False
                cur.execute(
                    "INSERT INTO Pey_Attempts (Id, Order_Id, Kind, Expected_Amount, Currency, "
                    "Num_Ref, State, Expires_At, Created_At) VALUES (?,?,?,?,?,?,?,?,?)",
                    attempt.id,
                    attempt.order_id,
                    attempt.kind.value,
                    attempt.expected,
                    attempt.currency.lower(),
                    attempt.num_ref,
                    AttemptState.CREATING.value,
                    _stamp(attempt.expires_at),
                    _stamp(attempt.created_at),
                )
                return True
        except UniqueViolation:
            return False  # the order already has a live attempt

    def finish_creation(self, attempt: PeyAttempt) -> None:
        charge = attempt.charge
        with self._tx() as cur:
            done = cur.execute(
                "UPDATE Pey_Attempts SET State = ?, Charge_Id = ?, Qr_String = ?, Link_Url = ?, "
                "Version = Version + 1, Updated_At = now() WHERE Id = ? AND State = 'creating'",
                attempt.state.value,
                charge.id if charge else None,
                charge.qr_string if charge else None,
                charge.url if charge else None,
                attempt.id,
            )
            if done.rowcount != 1:
                raise RuntimeError("The attempt was not in the creating state.")

    def retire_attempt(self, attempt_id: str) -> None:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Pey_Attempts SET Status = 0, Updated_At = now() WHERE Id = ?", attempt_id
            )

    # ---- reconciliation ----
    def reconcile(
        self,
        event_id: str | None,
        attempt: PeyAttempt,
        receipts: tuple[PeyReceipt, ...],
        classify: ReceiptClassifier,
    ) -> Reconciliation:
        with self._tx() as cur:
            # The order row is the lock that serializes everything that can pay this order.
            if cur.execute(ORDER_SELECT + " FOR UPDATE", attempt.order_id).fetchone() is None:
                raise RuntimeError("Order not found.")
            if event_id is not None:
                fresh = cur.execute(
                    "INSERT INTO Pey_Webhook_Events (Event_Id, Attempt_Id) VALUES (?, ?) "
                    "ON CONFLICT (Event_Id) DO NOTHING RETURNING Event_Id",
                    event_id,
                    attempt.id,
                ).fetchone()
                if fresh is None:
                    return Reconciliation(duplicate_event=True)
            released = (
                cur.execute(
                    "SELECT 1 FROM Pey_Receipts WHERE Order_Id = ? AND Releases_Order = 1 LIMIT 1",
                    attempt.order_id,
                ).fetchone()
                is not None
            )
            decisions = []
            duplicates = 0
            for receipt in receipts:
                if cur.execute(
                    "SELECT 1 FROM Pey_Receipts WHERE Transaction_Id = ?", receipt.id
                ).fetchone():
                    duplicates += 1
                    continue
                order = _order(cur.execute(ORDER_SELECT, attempt.order_id).fetchone())
                decision = classify(order, receipt, released)
                cur.execute(
                    "INSERT INTO Pey_Receipts (Attempt_Id, Order_Id, Transaction_Id, Base_Amount, "
                    "Total_Amount, Currency, Provider_Status, Method, Paid_At, Payable_Type, "
                    "Payable_Id, Disposition, Releases_Order) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    attempt.id,
                    attempt.order_id,
                    receipt.id,
                    receipt.base,
                    receipt.total,
                    receipt.currency,
                    receipt.status,
                    receipt.method,
                    _stamp(receipt.paid_at),
                    receipt.payable_type,
                    receipt.payable_id,
                    decision.disposition.value,
                    1 if decision.can_release else 0,
                )
                if decision.can_release:
                    self._release(cur, attempt.order_id, receipt.id, receipt.base)
                    released = True
                decisions.append(decision)
            if event_id is not None:
                outcome = decisions[0].disposition.value if decisions else "duplicate"
                cur.execute(
                    "UPDATE Pey_Webhook_Events SET Outcome = ? WHERE Event_Id = ?",
                    outcome,
                    event_id,
                )
            return Reconciliation(False, duplicates, tuple(decisions))

    def _release(self, cur, order_id: int, transaction_id: str, amount: Decimal) -> None:
        """An exact, on-time CoDi payment: the order is paid and goes to the kitchen. Same effect
        as the Stripe webhook (``mark_paid``), with provider 'pey'."""
        current = cur.execute(
            "SELECT Status, Currency FROM Orders WHERE Id = ?", order_id
        ).fetchone()
        self._payment_row(
            cur, order_id, "charge", transaction_id, amount, current.Currency, provider="pey"
        )
        cur.execute(
            "UPDATE Orders SET Payment_Status = 'paid', Updated_At = now() WHERE Id = ?", order_id
        )
        if current.Status == "pending_payment":
            cur.execute("UPDATE Orders SET Status = 'received' WHERE Id = ?", order_id)
            self._history(cur, order_id, "pending_payment", "received", None, "pey")
            self._consume(cur, order_id)

    # ---- admin ----
    def request_refund(self, order_id: int, user_id: int, reason: str | None) -> int:
        with self._tx() as cur:
            row = cur.execute(
                "INSERT INTO Pey_Refund_Requests (Order_Id, Requested_By, Reason) "
                "VALUES (?,?,?) ON CONFLICT (Order_Id) WHERE State = 'open' AND Status = 1 "
                "DO NOTHING RETURNING Id",
                order_id,
                user_id,
                reason,
            ).fetchone()
            if row is None:
                row = cur.execute(
                    "SELECT Id FROM Pey_Refund_Requests "
                    "WHERE Order_Id = ? AND State = 'open' AND Status = 1",
                    order_id,
                ).fetchone()
            return row[0]

    def review_queue(self) -> list[dict]:
        items = []
        for row in self._query(
            "SELECT r.Id, r.Order_Id, o.Order_Number, r.Transaction_Id, r.Disposition, "
            "r.Base_Amount, r.Currency, r.Created_At FROM Pey_Receipts r "
            "JOIN Orders o ON o.Id = r.Order_Id WHERE r.Releases_Order = 0 "
            "ORDER BY r.Created_At DESC LIMIT 100"
        ):
            items.append(
                {
                    "type": "receipt",
                    "id": row.Id,
                    "orderId": row.Order_Id,
                    "orderNumber": row.Order_Number,
                    "disposition": row.Disposition,
                    "amount": str(to_decimal(row.Base_Amount)) if row.Base_Amount else None,
                    "currency": row.Currency,
                    "createdAt": row.Created_At.isoformat(),
                }
            )
        for row in self._query(
            "SELECT q.Id, q.Order_Id, o.Order_Number, q.Reason, q.Created_At "
            "FROM Pey_Refund_Requests q JOIN Orders o ON o.Id = q.Order_Id "
            "WHERE q.State = 'open' AND q.Status = 1 ORDER BY q.Created_At DESC LIMIT 100"
        ):
            items.append(
                {
                    "type": "refund",
                    "id": row.Id,
                    "orderId": row.Order_Id,
                    "orderNumber": row.Order_Number,
                    "reason": row.Reason,
                    "createdAt": row.Created_At.isoformat(),
                }
            )
        return items
