"""Migration 014 against PostgreSQL (scratch database only): a deleted promo code can be reused.

Needs migration 014 applied to a database whose name contains "scratch". Without
TEST_DATABASE_URL the module is skipped.
"""

import os
import uuid

import pytest

from backend.errors import ConflictError
from backend.Infrastructure.sql_promos import SqlPromoRepository
from backend.Infrastructure.sql_repositories import SqlCatalogRepository
from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


def promo(code, percent):
    return {
        "code": code,
        "percent_off": percent,
        "amount_off": None,
        "min_subtotal": None,
        "first_order_only": False,
        "max_redemptions": None,
        "starts_at": None,
        "expires_at": None,
    }


def fresh_code():
    return f"R{uuid.uuid4().hex[:8]}".upper()


def test_a_deleted_code_can_be_created_again_and_lookups_find_the_live_row():
    repo, catalog = SqlPromoRepository(), SqlCatalogRepository()
    code = fresh_code()
    first = repo.save_promo(None, promo(code, 10))
    assert repo.promo_code_exists(code)
    assert repo.soft_delete_promo(first) is True
    assert not repo.promo_code_exists(code)  # a deleted row no longer holds the code

    second = repo.save_promo(None, promo(code.lower(), 25))  # citext: case does not matter
    assert second != first
    live = catalog.get_promo(code)
    assert (live.id, live.status, int(live.percent_off)) == (second, 1, 25)

    # Delete the new one too: the lookup now reports a deleted row (never a live one).
    repo.soft_delete_promo(second)
    assert catalog.get_promo(code).status == 0


def test_two_live_rows_cannot_share_a_code():
    repo = SqlPromoRepository()
    code = fresh_code()
    repo.save_promo(None, promo(code, 10))
    with pytest.raises(ConflictError):
        repo.save_promo(None, promo(code.lower(), 20))


def test_editing_a_code_onto_a_live_one_is_refused_but_onto_a_deleted_one_is_fine():
    repo = SqlPromoRepository()
    taken, gone, mine = fresh_code(), fresh_code(), fresh_code()
    repo.save_promo(None, promo(taken, 10))
    deleted = repo.save_promo(None, promo(gone, 10))
    repo.soft_delete_promo(deleted)
    target = repo.save_promo(None, promo(mine, 15))
    with pytest.raises(ConflictError):
        repo.save_promo(target, promo(taken, 15))
    assert repo.save_promo(target, promo(gone, 15)) == target
