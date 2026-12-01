"""Transactional semantics double for Pey. No database or external calls."""

from threading import Lock

from backend.Services.pey_ports import AttemptState, ReceiptDisposition, Reconciliation


class FakePeyRepository:
    def __init__(self, order):
        self.order = order
        self.attempts = {}
        self.events = set()
        self.receipts = {}
        self.confirmed_orders = set()
        self._lock = Lock()

    def read_order(self, order_id):
        with self._lock:
            return self.order if self.order.id == order_id else None

    def reserve(self, attempt):
        with self._lock:
            if (
                self.attempts
                or self.order.id != attempt.order_id
                or self.order.total != attempt.expected
                or self.order.currency != attempt.currency
                or self.order.payment_method != "codi"
                or self.order.status != "pending_payment"
            ):
                return False
            self.attempts[attempt.id] = attempt
            return True

    def finish_creation(self, attempt):
        with self._lock:
            assert self.attempts[attempt.id].state == AttemptState.CREATING
            self.attempts[attempt.id] = attempt

    def get_attempt(self, attempt_id):
        with self._lock:
            return self.attempts.get(attempt_id)

    def find_attempt(self, kind, charge_id):
        with self._lock:
            return next(
                (
                    a
                    for a in self.attempts.values()
                    if a.charge and a.kind == kind and a.charge.id == charge_id
                ),
                None,
            )

    def seen_event(self, event_id):
        with self._lock:
            return event_id in self.events

    def reconcile(self, event_id, attempt, receipts, classify):
        with self._lock:
            if event_id is not None and event_id in self.events:
                return Reconciliation(duplicate_event=True)
            assert self.attempts[attempt.id] == attempt
            decisions = []
            duplicates = 0
            for receipt in receipts:
                decision = classify(self.order, receipt, attempt.order_id in self.confirmed_orders)
                key = (
                    (attempt.id, receipt.id)
                    if (decision.disposition == ReceiptDisposition.MISMATCH)
                    else receipt.id
                )
                if receipt.id in self.receipts or key in self.receipts:
                    duplicates += 1
                    continue
                self.receipts[key] = (receipt, decision)
                if decision.can_release:
                    self.confirmed_orders.add(attempt.order_id)
                decisions.append(decision)
            if event_id is not None:
                self.events.add(event_id)
            return Reconciliation(False, duplicates, tuple(decisions))
