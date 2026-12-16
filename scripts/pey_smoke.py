"""Supervised one-cent smoke harness. Uses a dedicated SQLite file, never FoodStack SQL."""

import argparse
import base64
import json
import os
import sqlite3
import time
from contextlib import contextmanager
from dataclasses import asdict
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

from dotenv import dotenv_values
from flask import Flask

from backend.Infrastructure.pey_client import PeyClient, https_url
from backend.Controllers.pey_controller import pey_bp
from backend.errors import AppError
from backend.Services.pey_payment_service import PeyPaymentService, normalize_event
from backend.Services.pey_ports import (
    AttemptState,
    ChargeKind,
    CodiOrder,
    PeyAttempt,
    PeyCharge,
    PeyError,
    ReceiptDisposition,
    Reconciliation,
)

ORDER = CodiOrder(1, Decimal("0.01"), "MXN", "pending_payment", "codi")


class SmokeRepository:
    """One immutable test order and a durable receipt journal per disposable file."""

    def __init__(self, path: Path):
        self.path = path
        with self._connect() as db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS smoke_order (id INTEGER PRIMARY KEY CHECK(id=1))"
            )
            db.execute("INSERT OR IGNORE INTO smoke_order VALUES (1)")
            db.execute(
                "CREATE TABLE IF NOT EXISTS attempt (order_id INTEGER PRIMARY KEY "
                "REFERENCES smoke_order(id), payload TEXT NOT NULL)"
            )
            db.execute("CREATE TABLE IF NOT EXISTS event (id TEXT PRIMARY KEY)")
            db.execute(
                "CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, payload TEXT NOT NULL, "
                "state TEXT NOT NULL DEFAULT 'queued', deliveries INTEGER NOT NULL DEFAULT 1, "
                "attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT)"
            )
            db.execute(
                "CREATE TABLE IF NOT EXISTS receipt (dedupe TEXT PRIMARY KEY, transaction_id TEXT, "
                "base TEXT, currency TEXT, disposition TEXT NOT NULL, additional INTEGER NOT NULL)"
            )

    @contextmanager
    def _connect(self):
        db = sqlite3.connect(self.path, timeout=1)
        try:
            with db:
                db.execute("PRAGMA foreign_keys=ON")
                yield db
        finally:
            db.close()

    @staticmethod
    def _load(db):
        row = db.execute("SELECT payload FROM attempt WHERE order_id=1").fetchone()
        if not row:
            return None
        record = json.loads(row[0])
        charge = record.pop("charge")
        record["expected"] = Decimal(record["expected"])
        record["kind"] = ChargeKind(record["kind"])
        record["state"] = AttemptState(record["state"])
        return PeyAttempt(**record, charge=PeyCharge(**charge) if charge else None)

    @staticmethod
    def _dump(attempt):
        return json.dumps(asdict(attempt), default=str)

    def read_order(self, order_id):
        return ORDER if order_id == ORDER.id else None

    def reserve(self, attempt):
        if (
            attempt.order_id != ORDER.id
            or attempt.expected != ORDER.total
            or attempt.currency != ORDER.currency
        ):
            return False
        with self._connect() as db:
            cursor = db.execute(
                "INSERT OR IGNORE INTO attempt (order_id,payload) VALUES (?,?)",
                (ORDER.id, self._dump(attempt)),
            )
            return cursor.rowcount == 1

    def finish_creation(self, attempt):
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            original = self._load(db)
            if (
                original is None
                or original.id != attempt.id
                or original.state != AttemptState.CREATING
            ):
                raise RuntimeError("Smoke attempt reservation changed.")
            db.execute("UPDATE attempt SET payload=? WHERE order_id=1", (self._dump(attempt),))

    def get_attempt(self, attempt_id):
        attempt = self.current()
        return attempt if attempt and attempt.id == attempt_id else None

    def current(self):
        with self._connect() as db:
            return self._load(db)

    def find_attempt(self, kind, charge_id):
        attempt = self.current()
        if attempt and attempt.kind == kind and attempt.charge and attempt.charge.id == charge_id:
            return attempt
        return None

    def seen_event(self, event_id):
        with self._connect() as db:
            return db.execute("SELECT 1 FROM event WHERE id=?", (event_id,)).fetchone() is not None

    def reconcile(self, event_id, attempt, receipts, classify):
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            if self._load(db) != attempt:
                raise RuntimeError("Smoke attempt changed.")
            if event_id is not None:
                inserted = db.execute("INSERT OR IGNORE INTO event VALUES (?)", (event_id,))
                if inserted.rowcount == 0:
                    return Reconciliation(duplicate_event=True)
            released = (
                db.execute("SELECT 1 FROM receipt WHERE disposition='confirmed'").fetchone()
                is not None
            )
            decisions = []
            duplicates = 0
            for receipt in receipts:
                if db.execute("SELECT 1 FROM receipt WHERE dedupe=?", (receipt.id,)).fetchone():
                    duplicates += 1
                    continue
                decision = classify(ORDER, receipt, released)
                key = receipt.id
                if decision.disposition == ReceiptDisposition.MISMATCH:
                    key = f"{attempt.id}:{key}"
                inserted = db.execute(
                    "INSERT OR IGNORE INTO receipt VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        key,
                        receipt.id,
                        str(receipt.base),
                        receipt.currency,
                        decision.disposition,
                        int(decision.additional),
                    ),
                )
                if inserted.rowcount == 0:
                    duplicates += 1
                    continue
                decisions.append(decision)
                released = released or decision.can_release
            return Reconciliation(False, duplicates, tuple(decisions))

    def handle_event(self, event_id: str, payload: dict) -> None:
        """Acknowledge only after committing the verified minimal event to SQLite."""
        event = normalize_event(event_id, payload)
        if event is None:
            return
        try:
            with self._connect() as db:
                db.execute(
                    "INSERT INTO inbox (id,payload) VALUES (?,?) "
                    "ON CONFLICT(id) DO UPDATE SET deliveries=deliveries+1",
                    (event_id, json.dumps(event, separators=(",", ":"))),
                )
        except sqlite3.Error:
            raise PeyError("PEY_INBOX_UNAVAILABLE", 503) from None

    def process_one(self, service: PeyPaymentService) -> Reconciliation | None:
        with self._connect() as db:
            row = db.execute(
                "SELECT id,payload FROM inbox WHERE state='queued' ORDER BY attempts,rowid LIMIT 1"
            ).fetchone()
        if row is None:
            return None
        event_id, payload = row
        try:
            result = service.handle_event(event_id, json.loads(payload))
        except PeyError as error:
            with self._connect() as db:
                db.execute(
                    "UPDATE inbox SET state=?,last_error=?,attempts=attempts+1 WHERE id=? AND state='queued'",
                    ("review" if error.status in (400, 422) else "queued", error.code, event_id),
                )
            raise

        with self._connect() as db:
            db.execute(
                "UPDATE inbox SET state='applied',last_error=NULL WHERE id=? AND state='queued'",
                (event_id,),
            )
        return result

    def status(self):
        with self._connect() as db:
            attempt = self._load(db)
            counts = dict(
                db.execute("SELECT disposition,COUNT(*) FROM receipt GROUP BY disposition")
            )
            events = db.execute("SELECT COUNT(*) FROM event").fetchone()[0]
            inbox = dict(db.execute("SELECT state,COUNT(*) FROM inbox GROUP BY state"))
            repeats = db.execute("SELECT COALESCE(SUM(deliveries-1),0) FROM inbox").fetchone()[0]
            additional = db.execute("SELECT COALESCE(SUM(additional),0) FROM receipt").fetchone()[0]
            errors = [
                row[0]
                for row in db.execute(
                    "SELECT DISTINCT last_error FROM inbox WHERE last_error IS NOT NULL"
                )
            ]
        return {
            "state": attempt.state if attempt else None,
            "attempt_reference": attempt.id if attempt else None,
            "qr_expired": bool(
                attempt and attempt.expires_at is not None and time.time() >= attempt.expires_at
            ),
            "receipts": counts,
            "additional_receipts": additional,
            "webhooks": events,
            "inbox": inbox,
            "duplicate_deliveries": repeats,
            "pending_errors": errors,
        }


def create_smoke_app(config, repository: SmokeRepository):
    app = Flask(__name__, static_folder=None)
    app.config["FOODSTACK"] = config
    app.extensions["foodstack_pey"] = repository
    app.register_blueprint(pey_bp, url_prefix="/api")

    @app.errorhandler(AppError)
    def pey_error(error):
        return {"errorCode": error.error_code}, error.http_status

    @app.get("/pey-smoke/return")
    def smoke_return():
        return "Regreso recibido. El estado del pago se verifica por separado.", 200

    return app


def _settings():
    path = Path(__file__).resolve().parents[1] / ".env"
    # Explicit file only, no interpolation or loading of FoodStack database configuration.
    local = dotenv_values(path, interpolate=False, encoding="utf-8-sig")
    names = {
        "PEY_ENABLED",
        "PEY_API_BASE_URL",
        "PEY_API_KEY",
        "PEY_WEBHOOK_SECRET",
        "PEY_BANK_ACCOUNT_ID",
        "PEY_SMOKE_REAL",
        "PEY_SMOKE_PUBLIC_ORIGIN",
    }
    return {name: local.get(name, os.environ.get(name)) or "" for name in names}


def _show_qr(charge: PeyCharge, path: Path) -> None:
    if charge.qr_image is not None:
        png = base64.b64decode(charge.qr_image, validate=True)
        if not png.startswith(bytes.fromhex("89504e470d0a1a0a")):
            raise ValueError("Invalid QR PNG.")
        result = path.with_suffix(".png")
        content = png
    elif charge.qr_string is not None:
        result = path.with_suffix(".qr.txt")
        content = charge.qr_string.encode("utf-8")
    else:
        raise ValueError("Missing QR payload.")
    try:
        with result.open("xb") as output:
            output.write(content)
    except FileExistsError:
        if result.read_bytes() != content:
            raise ValueError("QR output path already contains a different file.") from None
    print(result)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "action",
        choices=[
            "serve",
            "create-link",
            "create-qr",
            "status",
            "check-account",
            "present",
            "reconcile",
            "poll",
        ],
    )
    parser.add_argument("--db", type=Path)
    parser.add_argument("--confirm-real-pey", action="store_true")
    args = parser.parse_args()
    path = args.db.resolve() if args.db else None
    if args.action != "check-account" and (
        path is None
        or not path.name.startswith("pey-smoke")
        or path.suffix != ".sqlite3"
        or str(path).startswith("\\\\")
    ):
        parser.error("Use a disposable local file named pey-smoke*.sqlite3.")
    if args.action in {"status", "present", "reconcile", "poll"} and not path.is_file():
        parser.error("The smoke journal does not exist.")
    if args.action == "status":
        print(json.dumps(SmokeRepository(path).status()))
        return

    settings = _settings()
    if (
        not args.confirm_real_pey
        or settings["PEY_SMOKE_REAL"] != "1"
        or settings["PEY_ENABLED"] != "1"
    ):
        parser.error("This action requires explicit opt-in to the real Pey smoke test.")

    # The dedicated smoke process consumes only the selected Pey settings above.
    os.environ["PYTHON_DOTENV_DISABLED"] = "1"
    from backend.config import ConfigError, load_config

    try:
        config = load_config(settings)
        write = args.action in {"create-link", "create-qr"}
        gateway = PeyClient(
            config.pey_api_key,
            config.pey_api_base_url,
            bank_account_id=config.pey_bank_account_id,
            allow_writes=write,
        )
        if args.action == "check-account":
            if not config.pey_bank_account_id:
                parser.error("Set PEY_BANK_ACCOUNT_ID or verify the CoDi account in the portal.")
            state = gateway.get_codi_account_status(config.pey_bank_account_id)
            print(f"codiStatus={state}")
            if state != "ACTIVE":
                parser.exit(1)
            return

        repository = SmokeRepository(path)
        service = PeyPaymentService(gateway, repository)
        if args.action == "serve":
            create_smoke_app(config, repository).run(
                host="127.0.0.1", port=5099, debug=False, use_reloader=False
            )
            return

        if args.action == "reconcile":
            result = repository.process_one(service)
            print(
                json.dumps(
                    {
                        "event_processed": result is not None,
                        "duplicate_event": result.duplicate_event if result else False,
                        "duplicate_transactions": result.duplicate_transactions if result else 0,
                        **repository.status(),
                    }
                )
            )
            return

        if args.action in {"poll", "present"}:
            attempt = repository.current()
            if attempt is None or attempt.charge is None:
                raise PeyError("PEY_ATTEMPT_NOT_LINKED", 404)
            if args.action == "poll":
                result = service.reconcile(ORDER.id, attempt.id)
                print(
                    json.dumps(
                        {
                            "duplicate_transactions": result.duplicate_transactions,
                            **repository.status(),
                        }
                    )
                )
            elif attempt.kind == ChargeKind.LINK:
                print(service.shareable_link(ORDER.id, attempt.id))
            elif attempt.expires_at is not None and time.time() >= attempt.expires_at:
                raise PeyError("PEY_QR_EXPIRED", 410)
            else:
                _show_qr(attempt.charge, path)
            return

        if args.action == "create-link":
            origin = https_url(settings["PEY_SMOKE_PUBLIC_ORIGIN"])
            parsed = urlsplit(origin)
            if parsed.path not in ("", "/") or "?" in origin:
                raise ValueError("Smoke callback needs an HTTPS origin.")
            return_url = origin.rstrip("/") + "/pey-smoke/return"
            attempt = service.start(
                ORDER.id, ChargeKind.LINK, success_url=return_url, back_url=return_url
            )
            print(attempt.charge.url)
        else:
            attempt = service.start(ORDER.id, ChargeKind.QR)
            _show_qr(attempt.charge, path)
    except PeyError as error:
        parser.exit(1, f"{error.code}. Conserva el diario y no repitas el POST.\n")
    except (ConfigError, ValueError, OSError, sqlite3.Error):
        parser.exit(1, "Revisa la configuracion y el diario local. No repitas un POST incierto.\n")


if __name__ == "__main__":
    main()
