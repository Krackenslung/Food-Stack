"""The 20-product catalog draft (docs/sql/postgres/drafts/catalog_20_products.sql), scratch only.

The draft is not a migration: it runs inside a transaction that is always rolled back.
"""

import os
from pathlib import Path

import psycopg
import pytest

from tests.conftest import require_scratch

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

DRAFT = (
    Path(__file__).resolve().parent.parent
    / "docs"
    / "sql"
    / "postgres"
    / "drafts"
    / "catalog_20_products.sql"
)
NEW = ["Crispy Chicken Burger", "Baja Fish Burger", "Carnitas Burrito", "Baja Shrimp Burrito"]


@pytest.fixture
def conn():
    connection = psycopg.connect(require_scratch(DATABASE))
    try:
        yield connection
    finally:
        connection.rollback()
        connection.close()


def live(conn):
    return {
        row[0]: row
        for row in conn.execute(
            "SELECT Name, Price, Image, Description FROM Products WHERE Status = 1"
        ).fetchall()
    }


def test_draft_renames_adds_and_is_idempotent(conn):
    before = live(conn)
    if "Overkill Double Burger" not in before:
        pytest.skip("the scratch catalog is not the 17-product seed")
    prices = {name: row[1] for name, row in before.items()}

    conn.execute(DRAFT.read_text(encoding="utf-8"))
    after = live(conn)
    assert "Overkill Double Burger" not in after and "Classic Milkshake" not in after
    assert "Double Burger" in after and "Milkshake" in after
    assert all(name in after for name in NEW)
    assert len(after) == len(before) + len(NEW)
    # Existing prices do not move (Q2 default); the renamed product keeps its price.
    assert after["Double Burger"][1] == prices["Overkill Double Burger"]
    assert after["Double Burger"][2] == "/menu/double-burger.webp"
    assert "Contains fish" in after["Baja Fish Burger"][3]
    assert "Contains shellfish" in after["Baja Shrimp Burrito"][3]
    assert "Iced Horchata" in after  # ask-first to hide, so it stays

    translated = conn.execute(
        "SELECT pt.Lang, pt.Name FROM Product_Translations pt "
        "JOIN Products p ON p.Id = pt.Product_Id "
        "WHERE p.Name IN ('Double Burger', 'Milkshake') ORDER BY pt.Lang, pt.Name"
    ).fetchall()
    assert ("es", "Hamburguesa Doble") in translated and ("en", "Double Burger") in translated
    assert ("es", "Malteada") in translated and ("en", "Milkshake") in translated

    ingredients = conn.execute(
        "SELECT COUNT(*) FROM Product_Ingredients pi JOIN Products p ON p.Id = pi.Product_Id "
        "WHERE p.Name = ANY(%s)",
        (NEW,),
    ).fetchone()[0]
    assert ingredients == 20

    conn.execute(DRAFT.read_text(encoding="utf-8"))  # second run: nothing changes
    assert len(live(conn)) == len(after)
