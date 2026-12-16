"""Plumbing shared by the SQL repositories: connection handling, transactions and formatters."""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from decimal import Decimal

import psycopg

from backend.Infrastructure import database
from backend.lang import LANGS, lang_of

Connect = Callable[[], psycopg.Connection]


def to_decimal(value) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"))


def money(value) -> str:
    return str(to_decimal(value))


def iso(value: datetime | None) -> str | None:
    """UTC ISO-8601 with a trailing Z. Timestamps are timestamptz; naive values are taken as UTC."""
    if value is None:
        return None
    value = value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)
    return value.isoformat().replace("+00:00", "Z")


class SqlBase:
    """``connect`` is injectable (tests, scripts). By default every call borrows from the pool."""

    def __init__(self, connect: Connect | None = None):
        self._connect = connect

    @contextmanager
    def _conn(self) -> Iterator[psycopg.Connection]:
        if self._connect is None:
            with database.get_pool().connection() as conn:
                yield conn
        else:
            conn = self._connect()
            try:
                yield conn
            finally:
                conn.close()

    @contextmanager
    def _tx(self) -> Iterator[psycopg.Cursor]:
        """One transaction: commit on success, roll back on any error."""
        with self._conn() as conn:
            try:
                yield conn.cursor()
                conn.commit()
            except Exception:
                conn.rollback()
                raise

    def _query(self, sql: str, *params) -> list:
        with self._conn() as conn:
            rows = conn.cursor().execute(sql, *params).fetchall()
            conn.rollback()  # read only: end the implicit transaction
            return rows


__all__ = [
    "LANGS",
    "Connect",
    "SqlBase",
    "iso",
    "lang_of",
    "money",
    "to_decimal",
]
