"""Apply docs/sql/postgres migrations to a PostgreSQL database (local or a Neon dev branch).

    python scripts/migrate.py --seed                     # apply pending migrations + catalog seed
    python scripts/migrate.py                            # apply pending migrations only
    python scripts/migrate.py --status                   # show applied / pending
    python scripts/migrate.py --url postgresql://...     # override DATABASE_URL (e.g. a scratch DB)

000_baseline.sql is the whole schema the SQL Server track reached at migration 011; later files
(012+) are numbered, idempotent and tracked in Schema_Migrations. Each file runs in one
transaction, so a failing migration leaves nothing half applied.

Safety: the runner refuses any non-local server unless --i-know-this-is-not-local is passed AND
the host is listed in MIGRATE_ALLOWED_HOSTS (comma separated). Production migrations are run
by hand (see CLAUDE.md); never list a production host there.
"""

import argparse
import os
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent.parent))

import psycopg  # noqa: E402
from dotenv import load_dotenv  # noqa: E402
from psycopg.conninfo import conninfo_to_dict, make_conninfo  # noqa: E402

SQL_DIR = Path(__file__).resolve().parent.parent / "docs" / "sql" / "postgres"
MIGRATIONS_DIR = SQL_DIR / "migrations"
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", ""}


def target_url(url: str | None, *, allow_remote: bool) -> str:
    load_dotenv()
    url = url or os.getenv("DATABASE_URL") or ""
    if not url:
        raise SystemExit("DATABASE_URL is not set (or pass --url).")
    host = (conninfo_to_dict(url).get("host") or "").lower()
    if host not in LOCAL_HOSTS:
        allowed = {h.strip().lower() for h in os.getenv("MIGRATE_ALLOWED_HOSTS", "").split(",")}
        if not allow_remote or host not in allowed:
            raise SystemExit(
                f"Refusing to run against '{host}': not a local server. Pass "
                "--i-know-this-is-not-local and list the host in MIGRATE_ALLOWED_HOSTS "
                "(scratch/dev databases only). Production migrations are run by hand."
            )
    # DDL is safest on a direct connection: Neon's pooler is the same host with "-pooler".
    return make_conninfo(url, host=host.replace("-pooler", "")) if host else url


def connect(url: str) -> psycopg.Connection:
    return psycopg.connect(url, autocommit=True, connect_timeout=30)


def ensure_tracking(conn: psycopg.Connection) -> None:
    conn.execute(
        "CREATE TABLE IF NOT EXISTS Schema_Migrations (Version VARCHAR(100) NOT NULL PRIMARY KEY, "
        "Applied_At TIMESTAMPTZ NOT NULL DEFAULT now())"
    )


def applied_versions(conn: psycopg.Connection) -> set[str]:
    return {row[0] for row in conn.execute("SELECT Version FROM Schema_Migrations").fetchall()}


def migration_files() -> list[Path]:
    return sorted(MIGRATIONS_DIR.glob("[0-9][0-9][0-9]_*.sql"))


def run_file(conn: psycopg.Connection, script: str, version: str | None = None) -> None:
    """Run one script (and record its version) inside a single transaction."""
    with conn.transaction():
        conn.execute(script)
        if version:
            conn.execute("INSERT INTO Schema_Migrations (Version) VALUES (%s)", (version,))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument(
        "--seed", action="store_true", help="run seed.sql (only fills an empty catalog)"
    )
    parser.add_argument("--status", action="store_true", help="list applied and pending migrations")
    parser.add_argument("--url", help="override the DATABASE_URL env var")
    parser.add_argument("--i-know-this-is-not-local", dest="remote", action="store_true")
    args = parser.parse_args(argv)

    conn = connect(target_url(args.url, allow_remote=args.remote))
    ensure_tracking(conn)
    done = applied_versions(conn)
    files = migration_files()

    if args.status:
        for path in files:
            print(f"{'applied' if path.stem in done else 'pending':8} {path.name}")
        return 0

    for path in files:
        if path.stem in done:
            continue
        print(f"applying {path.name} ...")
        run_file(conn, path.read_text(encoding="utf-8"), path.stem)
    print("migrations up to date")

    if args.seed:
        run_file(conn, (SQL_DIR / "seed.sql").read_text(encoding="utf-8"))
        print("seed applied (skipped when Products already has rows)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
