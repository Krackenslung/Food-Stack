"""F-06 against PostgreSQL (migration 017), scratch database only: tables, codes, table orders,
moves and the staff alert. Skipped without TEST_DATABASE_URL."""

import os
import uuid
from datetime import UTC, datetime

import psycopg
import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Security.Auth import generate_token
from backend.Services.container import build_sql_services
from tests.conftest import require_scratch
from tests.test_tables import decode_png

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")
BASE = "https://menu.example.test"


def fresh_phone() -> str:
    """A phone nobody used: the per-phone limit counts every recent unpaid table order."""
    return f"66{uuid.uuid4().int % 10**8:08d}"


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


def connect():
    return psycopg.connect(require_scratch(DATABASE), autocommit=True)


@pytest.fixture
def api():
    config = load_config({"TABLE_QR_BASE_URL": BASE, "RATE_LIMIT_ENABLED": "0"})
    services = build_sql_services(config)
    services.checkout._clock = lambda: datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
    return create_app(config, services=services).test_client()


def user(role):
    with connect() as conn:
        user_id = conn.execute(
            "INSERT INTO Users (name, lastname, email, password_hash, role) "
            "VALUES ('T', %s, %s, 'x', %s) RETURNING id",
            (role, f"{role}{uuid.uuid4().hex[:8]}@example.com", role),
        ).fetchone()[0]
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


@pytest.fixture
def admin():
    return user("admin")


@pytest.fixture
def area():
    return f"Area {uuid.uuid4().hex[:6]}"


def new_table(api, admin, area, name="Table 7", **extra):
    response = api.post(
        "/api/admin/tables", json={"name": name, "area": area, **extra}, headers=admin
    )
    assert response.status_code == 201, response.json
    return response.json["data"]


def table_order(api, table_id, phone=None, method="counter"):
    phone = phone or fresh_phone()
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "paymentMethod": method,
        "tableId": table_id,
        "contact": {"name": "Ana", "phone": phone, "email": "ana@example.com"},
    }
    return api.post("/api/checkout", json=body)


def order_row(order_id):
    with connect() as conn:
        return conn.execute(
            "SELECT Status, Channel, Fulfillment_Type, Table_Id, Table_Name FROM Orders "
            "WHERE Id = %s",
            (order_id,),
        ).fetchone()


def test_renaming_keeps_the_code_and_new_code_kills_the_old_one(api, admin, area):
    table = new_table(api, admin, area)
    assert len(table["code"]) >= 8 and table["url"] == f"{BASE}/t/{table['code']}"
    renamed = api.put(
        f"/api/admin/tables/{table['id']}", json={"name": "Terrace 1"}, headers=admin
    ).json["data"]
    assert renamed["code"] == table["code"]
    assert api.get(f"/api/t/{table['code']}").json["data"]["name"] == "Terrace 1"
    fresh = api.post(f"/api/admin/tables/{table['id']}/new-code", headers=admin).json["data"]
    assert api.get(f"/api/t/{table['code']}").status_code == 404
    assert api.get(f"/api/t/{fresh['code']}").status_code == 200


def test_names_are_unique_per_area_among_live_tables(api, admin, area):
    table = new_table(api, admin, area)
    clash = api.post("/api/admin/tables", json={"name": "table 7", "area": area}, headers=admin)
    assert clash.status_code == 409 and clash.json["errorCode"] == "TABLE_NAME_TAKEN"
    new_table(api, admin, area + " B")  # another area is fine
    api.delete(f"/api/admin/tables/{table['id']}", headers=admin)
    new_table(api, admin, area)  # the name is free again once deleted


def test_a_guest_orders_at_a_table_without_signing_in_and_it_waits_for_payment(api, admin, area):
    table = new_table(api, admin, area, name="Table 13")
    response = table_order(api, table["id"])
    assert response.status_code == 201, response.json
    data = response.json["data"]
    assert data["guestToken"]
    assert order_row(data["orderId"]) == (
        "pending_payment",
        "table_qr",
        "dine_in",
        table["id"],
        "Table 13",
    )
    # the kitchen board never sees an unpaid table order
    kitchen = api.get("/api/kitchen/orders", headers=user("staff")).json["data"]["columns"]
    assert all(t["id"] != data["orderId"] for col in kitchen.values() for t in col)


def test_the_channel_is_never_taken_from_the_request(api, admin, area):
    table = new_table(api, admin, area)
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "paymentMethod": "counter",
        "tableId": table["id"],
        "channel": "pos",
        # A phone of its own: the per-phone limit counts every recent unpaid table order.
        "contact": {
            "name": "Ana",
            "phone": f"66{uuid.uuid4().int % 10**8:08d}",
            "email": "a@example.com",
        },
    }
    order_id = api.post("/api/checkout", json=body).json["data"]["orderId"]
    assert order_row(order_id)[1] == "table_qr"


def test_a_normal_order_has_no_table(api):
    body = {
        "items": [{"productId": 1, "quantity": 1, "ingredients": []}],
        "paymentMethod": "counter",
        "contact": {"name": "Ana", "phone": fresh_phone(), "email": "a@example.com"},
    }
    order_id = api.post("/api/checkout", json=body).json["data"]["orderId"]
    assert order_row(order_id) == ("received", "web", "pickup", None, None)


def test_a_paused_table_takes_no_orders_and_unpaid_orders_are_limited(api, admin, area):
    table = new_table(api, admin, area)
    phone = f"+1619{uuid.uuid4().int % 10**7:07d}"
    for _ in range(3):
        assert table_order(api, table["id"], phone).status_code == 201
    blocked = table_order(api, table["id"], phone)
    assert blocked.status_code == 429 and blocked.json["errorCode"] == "TABLE_ORDER_LIMIT"
    other = new_table(api, admin, area, name="Table 8")
    assert table_order(api, other["id"], phone).status_code == 429  # same phone, other table
    api.put(f"/api/admin/tables/{other['id']}", json={"acceptsOrders": False}, headers=admin)
    assert table_order(api, other["id"], "+16195550999").json["errorCode"] == "TABLE_PAUSED"
    assert api.get(f"/api/t/{other['code']}").status_code == 404


def test_moving_an_order_updates_it_alerts_staff_and_is_for_its_owner_only(api, admin, area):
    a = new_table(api, admin, area, name="Table 7")
    b = new_table(api, admin, area, name="Table 4")
    mine = table_order(api, a["id"], f"+1619{uuid.uuid4().int % 10**7:07d}").json["data"]
    other = table_order(api, a["id"], f"+1619{uuid.uuid4().int % 10**7:07d}").json["data"]
    url = f"/api/orders/{mine['orderId']}/table"
    assert api.put(url, json={"tableId": b["id"]}).status_code == 404
    stolen = api.put(url, json={"tableId": b["id"]}, headers={"X-Order-Token": other["guestToken"]})
    assert stolen.status_code == 404 and order_row(mine["orderId"])[4] == "Table 7"
    moved = api.put(url, json={"tableId": b["id"]}, headers={"X-Order-Token": mine["guestToken"]})
    assert moved.status_code == 200 and order_row(mine["orderId"])[3:] == (b["id"], "Table 4")
    detail = api.get(
        f"/api/orders/{mine['orderId']}", headers={"X-Order-Token": mine["guestToken"]}
    ).json["data"]
    assert detail["tableName"] == "Table 4"

    staff = user("staff")
    assert api.get("/api/staff/table-moves").status_code == 401
    moves = api.get("/api/staff/table-moves", headers=staff).json["data"]["items"]
    move = next(m for m in moves if m["orderId"] == mine["orderId"])
    assert (move["from"], move["to"]) == ("Table 7", "Table 4")
    assert api.post(f"/api/staff/table-moves/{move['id']}/ack", headers=staff).status_code == 200
    moves = api.get("/api/staff/table-moves", headers=staff).json["data"]["items"]
    assert all(m["orderId"] != mine["orderId"] for m in moves)
    # staff may move any open order
    again = api.put(
        f"/api/orders/{other['orderId']}/table", json={"tableId": b["id"]}, headers=staff
    )
    assert again.status_code == 200


def test_open_orders_block_delete_then_past_orders_keep_the_name(api, admin, area):
    table = new_table(api, admin, area, name="Table 21")
    order = table_order(api, table["id"], f"+1619{uuid.uuid4().int % 10**7:07d}").json["data"]
    refused = api.delete(f"/api/admin/tables/{table['id']}", headers=admin)
    assert refused.status_code == 409 and refused.json["errorCode"] == "TABLE_HAS_OPEN_ORDERS"
    with connect() as conn:  # the order is served
        conn.execute("UPDATE Orders SET Status = 'completed' WHERE Id = %s", (order["orderId"],))
    assert api.delete(f"/api/admin/tables/{table['id']}", headers=admin).status_code == 200
    assert api.get(f"/api/t/{table['code']}").status_code == 404
    assert order_row(order["orderId"])[4] == "Table 21"
    listed = api.get("/api/admin/tables", headers=admin).json["data"]["items"]
    assert table["id"] not in [t["id"] for t in listed]
    # a deleted table takes no new order and no moved order
    assert table_order(api, table["id"]).status_code == 404


def test_the_png_and_zip_download_for_admin_only(api, admin, area):
    table = new_table(api, admin, area, name="Table 7")
    path = f"/api/admin/tables/{table['id']}/qr.png"
    assert api.get(path).status_code == 401
    png = api.get(path, headers=admin)
    assert png.mimetype == "image/png"
    assert decode_png(png.data)[:2] == (1200, 1800)
    assert decode_png(api.get(path + "?style=qr", headers=admin).data)[:2] == (1000, 1120)
    assert api.get("/api/admin/tables/qr.zip", headers=admin).data[:2] == b"PK"
