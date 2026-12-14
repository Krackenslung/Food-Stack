"""HTTP tests of the admin Categories / Ingredients / Customers / Reports API (scratch DB only).

Skipped unless TEST_DATABASE_URL points to a scratch database (see test_sql_repositories.py).
"""

import os
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Infrastructure.sql_business import SqlBusinessRepository
from backend.Infrastructure.sql_repositories import SqlUserRepository
from backend.Security.Auth import generate_token
from backend.Services.container import build_sql_services
from tests.conftest import require_scratch, spa_client

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

PLACED: list[int] = []
CONTACT = {"name": "Ana García", "phone": "+16195550148", "email": "ana@example.com"}


@pytest.fixture(autouse=True)
def scratch(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


@pytest.fixture
def api():
    config = load_config({})
    services = build_sql_services(config)
    services.checkout._clock = lambda: datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
    client = spa_client(create_app(config, services=services))
    yield client
    # Give the stock back: cancel every order the test placed (the state machine restores it).
    staff = make_user("admin")[1]
    for order_id in PLACED:
        client.patch(f"/api/orders/{order_id}/status", json={"status": "cancelled"}, headers=staff)
    PLACED.clear()


@pytest.fixture
def admin():
    return make_user("admin")[1]


def make_user(role="customer"):
    user = SqlUserRepository().create_google_user(
        email=f"u{uuid.uuid4().hex[:10]}@example.com",
        name="Test",
        lastname="Customer",
        google_sub=uuid.uuid4().hex,
        avatar_url=None,
    )
    return user.id, {"Authorization": f"Bearer {generate_token(user.id, role)}"}


def row_of(api, admin, user_id, query=""):
    """One customer's row, found by their own unique email. The scratch database accumulates
    hundreds of test customers per run, so a fixed page of the whole list is not a safe lookup."""
    with SqlBusinessRepository()._tx() as cur:
        email = cur.execute("SELECT email FROM Users WHERE id = ?", user_id).fetchone()[0]
    page = api.get(f"/api/admin/customers?q={email}&pageSize=50{query}", headers=admin).json["data"]
    return next((c for c in page["items"] if c["id"] == user_id), None)


def place_order(api, headers, product_id=1, quantity=1):
    response = api.post(
        "/api/checkout",
        json={
            "items": [{"productId": product_id, "quantity": quantity, "ingredients": []}],
            "fulfillmentType": "pickup",
            "contact": CONTACT,
            "paymentMethod": "counter",
        },
        headers=headers,
    )
    assert response.status_code == 201, response.json
    PLACED.append(response.json["data"]["orderId"])
    return PLACED[-1]


def ingredient_body(**overrides):
    body = {
        "names": {"en": f"Test {uuid.uuid4().hex[:6]}", "es": "Prueba"},
        "group": "dairy",
        "unit": "kg",
        "cost": "2.50",
        "stock": "10",
        "reorderThreshold": "4",
        "extraPrice": "0.75",
    }
    return {**body, **overrides}


def test_only_admins_reach_the_business_endpoints(api):
    _, customer = make_user("customer")
    _, staff = make_user("staff")
    for path in ("categories", "ingredients/overview", "customers", "reports"):
        assert api.get(f"/api/admin/{path}").status_code == 401
        assert api.get(f"/api/admin/{path}", headers=customer).status_code == 403
        assert api.get(f"/api/admin/{path}", headers=staff).status_code == 403


def test_categories_overview_visibility_and_the_public_menu(api, admin):
    data = api.get("/api/admin/categories?lang=en", headers=admin).json["data"]
    assert [c["slug"] for c in data["items"]][:4] == ["burgers", "burritos", "sides", "beverages"]
    burgers = data["items"][0]
    assert burgers["productCount"] >= 1 and burgers["productNames"] and burgers["image"]
    assert data["stats"]["categories"] == len(data["items"])

    hidden = api.patch(
        f"/api/admin/categories/{burgers['id']}", json={"isVisible": False}, headers=admin
    )
    try:
        assert hidden.json["data"] == {"isVisible": False}
        menu = api.get("/api/menu?lang=en").json["data"]
        assert "burgers" not in [s["category"]["slug"] for s in menu]
        stats = api.get("/api/admin/categories", headers=admin).json["data"]["stats"]
        assert stats["hidden"] >= 1
    finally:
        api.patch(f"/api/admin/categories/{burgers['id']}", json={"isVisible": True}, headers=admin)
    assert "burgers" in [s["category"]["slug"] for s in api.get("/api/menu?lang=en").json["data"]]
    bad = api.patch(
        f"/api/admin/categories/{burgers['id']}", json={"isVisible": "no"}, headers=admin
    )
    assert bad.status_code == 422


def test_category_create_update_reorder_and_validation(api, admin):
    name = f"Desserts {uuid.uuid4().hex[:6]}"
    created = api.post(
        "/api/admin/categories", json={"names": {"en": name, "es": "Postres"}}, headers=admin
    )
    assert created.status_code == 201, created.json
    category = created.json["data"]
    assert category["names"] == {"en": name, "es": "Postres"} and category["isVisible"] is True

    again = api.post(
        "/api/admin/categories", json={"names": {"en": name, "es": "Postres"}}, headers=admin
    )
    assert (again.status_code, again.json["errorCode"]) == (409, "CATEGORY_TAKEN")
    missing = api.post("/api/admin/categories", json={"names": {"en": "X"}}, headers=admin)
    assert (missing.status_code, missing.json["errorCode"]) == (422, "NAME_REQUIRED")

    renamed = api.put(
        f"/api/admin/categories/{category['id']}",
        json={"names": {"en": name, "es": "Dulces"}, "isVisible": False},
        headers=admin,
    ).json["data"]
    assert renamed["names"]["es"] == "Dulces" and renamed["isVisible"] is False
    assert (
        api.put(
            "/api/admin/categories/999999", json={"names": {"en": "a", "es": "b"}}, headers=admin
        ).status_code
        == 404
    )

    items = api.get("/api/admin/categories", headers=admin).json["data"]["items"]
    ids = [c["id"] for c in items]
    assert (
        api.post("/api/admin/categories/reorder", json={"ids": ids[:-1]}, headers=admin).json[
            "errorCode"
        ]
        == "REORDER_INVALID"
    )
    flipped = [ids[-1], *ids[:-1]]
    assert (
        api.post("/api/admin/categories/reorder", json={"ids": flipped}, headers=admin).status_code
        == 200
    )
    after = api.get("/api/admin/categories", headers=admin).json["data"]["items"]
    assert [c["id"] for c in after] == flipped
    api.post("/api/admin/categories/reorder", json={"ids": ids}, headers=admin)
    # There is no delete endpoint (categories are never removed): retire the test row directly.
    with SqlBusinessRepository()._tx() as cur:
        cur.execute("UPDATE Categories SET Status = 0 WHERE Id = ?", category["id"])


def test_ingredient_inventory_states_crud_and_soft_delete(api, admin):
    created = api.post("/api/admin/ingredients", json=ingredient_body(), headers=admin)
    assert created.status_code == 201, created.json
    ingredient = created.json["data"]
    assert ingredient["stock"] == "10" and ingredient["unit"] == "kg"

    page = api.get(
        "/api/admin/ingredients/overview?lang=en&pageSize=500&group=dairy", headers=admin
    ).json["data"]
    row = next(i for i in page["items"] if i["id"] == ingredient["id"])
    assert row["state"] == "in" and row["code"].startswith("ING-") and row["usedIn"] == 0
    assert page["groupCounts"]["all"] >= page["groupCounts"]["dairy"] >= 1

    low = api.put(
        f"/api/admin/ingredients/{ingredient['id']}",
        json=ingredient_body(names=ingredient["names"], stock="4"),
        headers=admin,
    )
    assert low.status_code == 200
    out = api.put(
        f"/api/admin/ingredients/{ingredient['id']}",
        json=ingredient_body(names=ingredient["names"], stock="0"),
        headers=admin,
    )
    assert out.json["data"]["stock"] == "0"
    states = {
        i["id"]: i["state"]
        for i in api.get("/api/admin/ingredients/overview?pageSize=500", headers=admin).json[
            "data"
        ]["items"]
    }
    assert states[ingredient["id"]] == "out"
    only_out = api.get(
        "/api/admin/ingredients/overview?state=out&pageSize=500", headers=admin
    ).json["data"]
    assert ingredient["id"] in [i["id"] for i in only_out["items"]]
    assert {i["state"] for i in only_out["items"]} == {"out"}
    bad_state = api.get("/api/admin/ingredients/overview?state=weird", headers=admin)
    assert bad_state.status_code == 422

    stats = api.get("/api/admin/ingredients/overview", headers=admin).json["data"]["stats"]
    assert stats["outOfStock"] >= 1 and Decimal(stats["inventoryValue"]) >= 0
    search = api.get(
        f"/api/admin/ingredients/overview?q={ingredient['names']['en']}", headers=admin
    ).json["data"]
    assert [i["id"] for i in search["items"]] == [ingredient["id"]]

    for bad in (
        ingredient_body(group="nope"),
        ingredient_body(unit="lbs"),
        ingredient_body(cost="-1"),
        ingredient_body(stock="abc"),
        ingredient_body(names={"en": "", "es": ""}),
    ):
        assert api.post("/api/admin/ingredients", json=bad, headers=admin).status_code == 422
    dup = api.post(
        "/api/admin/ingredients", json=ingredient_body(names=ingredient["names"]), headers=admin
    )
    assert (dup.status_code, dup.json["errorCode"]) == (409, "INGREDIENT_TAKEN")

    assert (
        api.delete(f"/api/admin/ingredients/{ingredient['id']}", headers=admin).status_code == 200
    )
    assert api.get(f"/api/admin/ingredients/{ingredient['id']}", headers=admin).status_code == 404
    assert (
        api.delete(f"/api/admin/ingredients/{ingredient['id']}", headers=admin).status_code == 404
    )


def test_the_product_editor_ingredient_list_still_works(api, admin):
    plain = api.get("/api/admin/ingredients?lang=en", headers=admin).json["data"]
    assert plain and set(plain[0]) == {"id", "name"}


def test_customer_segments_follow_the_configured_rules(api, admin):
    services = api.application.extensions["foodstack_services"]
    base = load_config({})

    _, newcomer = make_user()
    place_order(api, newcomer)
    two_id, two = make_user()
    place_order(api, two)
    place_order(api, two)
    big_id, big = make_user()
    place_order(api, big, product_id=1, quantity=2)
    idle_id, _ = make_user()  # never ordered: "new" while the account is young

    services.business._config = replace(base, vip_min_spend=Decimal("1000"))
    two_row, big_row, idle_row = (row_of(api, admin, uid) for uid in (two_id, big_id, idle_id))
    assert two_row["segment"] == "repeat" and two_row["orders"] == 2
    assert big_row["segment"] == "new" and idle_row["segment"] == "new"
    assert idle_row["orders"] == 0 and idle_row["avgOrder"] == "0.00"
    assert Decimal(two_row["totalSpent"]) == Decimal(two_row["avgOrder"]) * 2

    services.business._config = replace(base, vip_min_spend=Decimal("1"))
    for uid in (big_id, two_id):
        assert row_of(api, admin, uid, "&segment=vip")["segment"] == "vip"
    assert row_of(api, admin, idle_id, "&segment=vip") is None  # never ordered: not a VIP

    services.business._config = replace(base, customer_inactive_days=0)
    assert row_of(api, admin, big_id, "&segment=inactive")["segment"] == "inactive"

    services.business._config = base
    data = api.get("/api/admin/customers?pageSize=2&page=1", headers=admin).json["data"]
    assert len(data["items"]) == 2 and data["total"] == data["segmentCounts"]["all"]
    assert data["rules"] == {"vipMinSpend": "200", "newDays": 30, "inactiveDays": 60}
    stats = data["stats"]
    assert stats["total"] == data["total"] and 0 <= stats["repeatRate"] <= 100
    assert stats["newThisMonth"] >= 4 and Decimal(stats["avgOrderValue"]["value"]) > 0
    assert api.get("/api/admin/customers?segment=gold", headers=admin).status_code == 422
    found = api.get("/api/admin/customers?q=Customer", headers=admin).json["data"]
    assert found["total"] >= 4
    assert "password" not in str(found).lower()


def test_report_aggregates_orders_and_validates_the_range(api, admin):
    _, customer = make_user()
    order_id = place_order(api, customer, product_id=1, quantity=2)

    report = api.get("/api/admin/reports?range=30d&lang=en", headers=admin).json["data"]
    assert report["range"] == "30d" and len(report["series"]) == 30
    assert report["series"][-1]["date"] == report["to"]
    assert int(report["kpis"]["orders"]["value"]) >= 1
    assert Decimal(report["kpis"]["revenue"]["value"]) > 0
    assert Decimal(report["peak"]["revenue"]) == max(
        Decimal(s["revenue"]) for s in report["series"]
    )
    shares = [c["sharePct"] for c in report["byCategory"]]
    assert shares and abs(sum(shares) - 100) < 0.5
    top = report["topProducts"]
    assert top[0]["rank"] == 1 and top[0]["units"] >= 1 and len(top) <= 5
    assert [Decimal(p["revenue"]) for p in top] == sorted(
        (Decimal(p["revenue"]) for p in top), reverse=True
    )

    cancelled_before = int(report["kpis"]["cancelled"]["value"])
    cancel = api.patch(
        f"/api/orders/{order_id}/status", json={"status": "cancelled"}, headers=admin
    )
    assert cancel.status_code == 200, cancel.json
    again = api.get("/api/admin/reports?range=7d", headers=admin).json["data"]
    assert again["range"] == "7d" and len(again["series"]) == 7
    assert int(again["kpis"]["cancelled"]["value"]) >= 1
    assert (
        int(
            api.get("/api/admin/reports?range=30d", headers=admin).json["data"]["kpis"][
                "cancelled"
            ]["value"]
        )
        == cancelled_before + 1
    )
    assert (
        api.get("/api/admin/reports?range=1y", headers=admin).json["errorCode"] == "RANGE_INVALID"
    )


def test_promo_code_crud_soft_delete_and_uniqueness_on_sql(api, admin):
    code = f"T{uuid.uuid4().hex[:8]}".upper()
    body = {"code": code.lower(), "percentOff": "15", "minSubtotal": "10", "maxRedemptions": 3}
    created = api.post("/api/admin/promo-codes", json=body, headers=admin)
    assert created.status_code == 201, created.json
    promo = created.json["data"]
    assert (promo["code"], promo["percentOff"], promo["amountOff"]) == (code, "15.00", None)

    clash = api.post("/api/admin/promo-codes", json={**body, "code": code.title()}, headers=admin)
    assert (clash.status_code, clash.json["errorCode"]) == (409, "PROMO_CODE_TAKEN")

    listed = api.get(f"/api/admin/promo-codes?q={code[1:6]}", headers=admin).json["data"]
    assert [i["id"] for i in listed["items"]] == [promo["id"]]

    switched = api.put(
        f"/api/admin/promo-codes/{promo['id']}",
        json={"code": code, "amountOff": "4", "firstOrderOnly": True},
        headers=admin,
    ).json["data"]
    assert (switched["amountOff"], switched["percentOff"], switched["firstOrderOnly"]) == (
        "4.00",
        None,
        True,
    )

    assert api.delete(f"/api/admin/promo-codes/{promo['id']}", headers=admin).status_code == 200
    assert api.get(f"/api/admin/promo-codes/{promo['id']}", headers=admin).status_code == 404
    # Migration 014: only live rows hold a code, so the deleted code can be created again...
    again = api.post("/api/admin/promo-codes", json=body, headers=admin)
    assert again.status_code == 201 and again.json["data"]["id"] != promo["id"]
    # ...and while that new row is live, a third one is refused.
    third = api.post("/api/admin/promo-codes", json=body, headers=admin)
    assert (third.status_code, third.json["errorCode"]) == (409, "PROMO_CODE_TAKEN")
