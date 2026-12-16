"""PostgreSQL plumbing (psycopg 3): connections, a shared pool, rows and placeholders.

The repositories were written for pyodbc, so this module keeps their call style:

* ``cursor.execute(sql, p1, p2)`` takes positional parameters and ``?`` placeholders.
* Rows allow ``row.Order_Number``: PostgreSQL stores identifiers in lowercase, so attribute
  access is case-insensitive.
* ``bool`` parameters are sent as 0/1, because flag columns are SMALLINT (the former BIT columns).
"""

import os
import threading
from collections.abc import Callable, Sequence

import psycopg
from dotenv import load_dotenv
from psycopg_pool import ConnectionPool

load_dotenv()


class Row(tuple):
    """A result row: a tuple that also answers ``row.Column_Name`` in any letter case."""

    def __new__(cls, values: Sequence, index: dict[str, int]):
        row = super().__new__(cls, values)
        row.__dict__["_index"] = index
        return row

    def __getattr__(self, name: str):
        index = self.__dict__.get("_index", {})
        try:
            return self[index[name.lower()]]
        except KeyError:
            raise AttributeError(name) from None


def row_factory(cursor) -> Callable[[Sequence], Row]:
    description = cursor.description or []
    index: dict[str, int] = {}
    for position, column in enumerate(description):
        index.setdefault(column.name.lower(), position)
    return lambda values: Row(values, index)


def translate(sql: str) -> str:
    """Turn pyodbc ``?`` placeholders into psycopg ``%s`` (literal ``%`` is escaped)."""
    return sql.replace("%", "%%").replace("?", "%s")


def _adapt(value):
    return int(value) if isinstance(value, bool) else value


class Cursor(psycopg.Cursor):
    def execute(self, query, *params, **kwargs):
        if kwargs:  # psycopg's own calls (Connection.execute, pool health checks)
            return super().execute(query, *params, **kwargs)
        if len(params) == 1 and isinstance(params[0], (list, tuple)):
            params = tuple(params[0])
        if not params:
            return super().execute(query)
        return super().execute(translate(query), [_adapt(p) for p in params])


def database_url() -> str:
    url = os.getenv("DATABASE_URL")
    if not url:
        raise RuntimeError("Missing database configuration variable: DATABASE_URL.")
    return url


def connect(url: str | None = None) -> psycopg.Connection:
    """One standalone connection (scripts, tests). The API uses :func:`get_pool` instead."""
    try:
        return psycopg.connect(
            url or database_url(),
            cursor_factory=Cursor,
            row_factory=row_factory,
            prepare_threshold=None,
            connect_timeout=30,
        )
    except psycopg.OperationalError as ex:
        raise ConnectionError(f"Could not connect to PostgreSQL: {ex}") from ex


_pool: ConnectionPool | None = None
_pool_lock = threading.Lock()


def get_pool() -> ConnectionPool:
    """The process-wide pool, created on first use (so it exists after gunicorn forks)."""
    global _pool
    with _pool_lock:
        if _pool is None:
            _pool = ConnectionPool(
                conninfo=database_url(),
                min_size=1,
                max_size=int(os.getenv("DB_POOL_MAX", "10")),
                kwargs={
                    "cursor_factory": Cursor,
                    "row_factory": row_factory,
                    # Safe behind a transaction pooler such as Neon's -pooler endpoint.
                    "prepare_threshold": None,
                    "connect_timeout": 30,
                },
                check=ConnectionPool.check_connection,
                open=False,
                name="foodstack",
            )
            _pool.open()
        return _pool


def close_pool() -> None:
    global _pool
    with _pool_lock:
        if _pool is not None:
            _pool.close()
            _pool = None
