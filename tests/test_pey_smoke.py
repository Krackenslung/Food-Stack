import json
import secrets
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from standardwebhooks.webhooks import Webhook

from backend.Services.pey_payment_service import PeyPaymentService
from backend.Services.pey_ports import (
    ChargeKind,
    PeyCharge,
    PeyError,
    PeyGateway,
    PeyReceipt,
    ReceiptPage,
)
from scripts.pey_smoke import ORDER, SmokeRepository, _show_qr, create_smoke_app


def test_smoke_requires_opt_in_before_creating_a_journal(tmp_path, monkeypatch):
    monkeypatch.delenv("PEY_SMOKE_REAL", raising=False)
    monkeypatch.delenv("PEY_ENABLED", raising=False)
    db = tmp_path / "pey-smoke-gate.sqlite3"
    result = subprocess.run(
        [sys.executable, "-m", "scripts.pey_smoke", "create-qr", "--db", str(db)],
        capture_output=True,
        check=False,
    )
    assert result.returncode != 0
    assert b"explicit opt-in" in result.stderr
    assert not db.exists()


def test_smoke_is_one_cent_and_recovers_receipts_after_reopen(tmp_path):
    db = tmp_path / "pey-smoke-mocked.sqlite3"
    journal = SmokeRepository(db)
    gateway = Mock(spec=PeyGateway)
    gateway.create_qr.return_value = PeyCharge("AB12CD34EF", qr_string="synthetic")
    tx_id = "01KRFJKXPJ543PN80P9BJQKGFX"
    service = PeyPaymentService(gateway, journal, clock=lambda: 1000)
    attempt = service.start(ORDER.id, ChargeKind.QR)
    assert attempt.expected == Decimal("0.01")
    assert gateway.create_qr.call_args.args[0] == Decimal("0.01")
    receipt = PeyReceipt(tx_id, "PAID", ORDER.total, ORDER.total, "MXN", "CODI", 1050)
    gateway.get_qr_transactions.return_value = ReceiptPage((receipt,), None)
    event = {
        "type": "codi.qr.payment_received",
        "codiQrId": attempt.charge.id,
        "transactionId": tx_id,
    }
    assert service.handle_event("test-event", event).decisions[0].can_release
    reopened = SmokeRepository(db)
    assert reopened.status()["receipts"] == {"confirmed": 1}
    assert PeyPaymentService(gateway, reopened).handle_event("test-event", event).duplicate_event
    assert reopened.read_order(1) == ORDER


def test_smoke_receiver_acks_verified_payload_without_network_and_persists_duplicates(tmp_path):
    db = tmp_path / "pey-smoke-inbox.sqlite3"
    journal = SmokeRepository(db)
    secret = secrets.token_bytes(32)
    app = create_smoke_app(SimpleNamespace(pey_enabled=True, pey_webhook_secret=secret), journal)
    now = datetime.now(UTC)
    tx_id = "01KRFJKXPJ543PN80P9BJQKGFX"
    event = {
        "type": "codi.qr.payment_received",
        "codiQrId": "AB12CD34EF",
        "transactionId": tx_id,
        "metadata": {"detail": "do-not-store"},
    }
    raw = json.dumps(event).encode()
    headers = {
        "webhook-id": "event-1",
        "webhook-timestamp": str(int(now.timestamp())),
        "webhook-signature": Webhook(secret).sign("event-1", now, raw),
    }

    def post(body):
        return app.test_client().post("/api/pey/webhook", data=body, headers=headers).status_code

    assert post(raw + b" ") == 401
    assert journal.status()["inbox"] == {}
    with ThreadPoolExecutor(4) as pool:
        assert list(pool.map(post, [raw] * 4)) == [204] * 4
    assert app.test_client().get("/api/test").status_code == 404
    assert app.test_client().get("/").status_code == 404
    assert journal.status()["inbox"] == {"queued": 1}
    assert journal.status()["duplicate_deliveries"] == 3
    with sqlite3.connect(db) as connection:
        payload = connection.execute("SELECT payload FROM inbox").fetchone()[0]
    assert "do-not-store" not in payload

    gateway = Mock(spec=PeyGateway)
    gateway.create_qr.return_value = PeyCharge(event["codiQrId"], qr_string="synthetic")
    gateway.get_qr_transactions.return_value = ReceiptPage(
        (PeyReceipt(tx_id, "PAID", ORDER.total, ORDER.total, "MXN", "CODI", 1050),), None
    )
    service = PeyPaymentService(gateway, journal, clock=lambda: 1000)
    with pytest.raises(PeyError, match="PEY_ATTEMPT_NOT_LINKED"):
        journal.process_one(service)
    assert journal.status()["inbox"] == {"queued": 1}
    service.start(ORDER.id, ChargeKind.QR)
    # Simulate durable transaction commit before the inbox update.
    assert service.handle_event("event-1", event).decisions[0].can_release
    assert SmokeRepository(db).process_one(service).duplicate_event
    assert journal.status()["inbox"] == {"applied": 1}
    assert journal.status()["receipts"] == {"confirmed": 1}
    gateway.get_qr_transactions.assert_called_once()


def test_qr_presentation_reuses_local_file_and_supports_missing_png(tmp_path):
    path = tmp_path / "pey-smoke-display.sqlite3"
    charge = PeyCharge("AB12CD34EF", qr_string="synthetic-qr-payload")
    _show_qr(charge, path)
    _show_qr(charge, path)
    assert path.with_suffix(".qr.txt").read_text() == "synthetic-qr-payload"
