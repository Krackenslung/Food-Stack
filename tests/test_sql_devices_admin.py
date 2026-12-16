"""F-04 / F-05 against PostgreSQL (migrations 016 + 019), scratch database only."""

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

DATABASE = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")


@pytest.fixture(autouse=True)
def scratch_database(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", require_scratch(DATABASE))


@pytest.fixture
def api():
    config = load_config({})
    services = build_sql_services(config)
    services.checkout._clock = lambda: datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
    return create_app(config, services=services).test_client()


def connect():
    return psycopg.connect(require_scratch(DATABASE), autocommit=True)


def admin():
    return {"Authorization": f"Bearer {generate_token(1, 'admin')}"}


def new_device(api, kind="menu_board"):
    name = f"T-{uuid.uuid4().hex[:6]}"
    response = api.post("/api/admin/devices", json={"type": kind, "name": name}, headers=admin())
    assert response.status_code == 201, response.json
    data = response.json["data"]
    device = data["device"]
    token = generate_token(device["userId"], kind, {"dev": device["id"], "ep": 1})
    return device, data, {"Authorization": f"Bearer {token}"}


def test_create_login_and_sign_out(api):
    device, data, tv = new_device(api)
    login = api.post("/api/auth/login", json={"email": data["email"], "password": data["password"]})
    assert login.status_code == 200 and login.json["data"]["user"]["role"] == "menu_board"
    with connect() as conn:
        stored = conn.execute(
            "SELECT password_hash FROM Users WHERE id = %s", (device["userId"],)
        ).fetchone()[0]
    assert stored != data["password"] and stored.startswith("$2")
    assert api.get("/api/board/config", headers=tv).status_code == 200
    assert (
        api.post(f"/api/admin/devices/{device['id']}/sign-out", headers=admin()).status_code == 200
    )
    assert api.get("/api/board/config", headers=tv).status_code == 401


def test_screens_draft_publish_and_not_in_use(api):
    device, _, tv = new_device(api)
    board = device["userId"]
    url = f"/api/admin/boards/{board}/screens"
    assert api.put(url, json={"screenCount": 8}, headers=admin()).status_code == 200
    assert api.post(f"/api/admin/boards/{board}/publish", headers=admin()).status_code == 200
    config = api.get("/api/board/config", headers=tv).json["data"]
    assert config["screens"][7]["contentKey"] == "order_status"
    view = api.put(url, json={"screenCount": 4}, headers=admin()).json["data"]
    assert [s["inUse"] for s in view["screens"]] == [True] * 4 + [False] * 4
    # the draft does not reach the TV until published
    assert api.get("/api/board/config", headers=tv).json["data"]["screenCount"] == 8
    api.post(f"/api/admin/boards/{board}/publish", headers=admin())
    config = api.get("/api/board/config", headers=tv).json["data"]
    assert config["screenCount"] == 4 and not config["screens"][4]["inUse"]
    assert (
        api.put(url, json={"screenCount": 1}, headers=admin()).json["data"]["screens"][0][
            "contentKey"
        ]
        == "full"
    )


def test_menu_orders_and_heartbeat(api):
    device, _, tv = new_device(api)
    menu = api.get("/api/board/menu", headers=tv).json["data"]["categories"]
    assert menu and {"id", "name", "price", "image", "category", "soldOut"} <= set(
        menu[0]["products"][0]
    )
    orders = api.get("/api/board/orders", headers=tv).json["data"]
    assert set(orders) == {"preparing", "ready"}
    a = api.post("/api/board/heartbeat", json={"screenNumber": 2, "clientId": "a"}, headers=tv)
    b = api.post("/api/board/heartbeat", json={"screenNumber": 2, "clientId": "b"}, headers=tv)
    assert a.json["data"]["duplicate"] is False and b.json["data"]["duplicate"] is True
    listed = api.get("/api/admin/devices", headers=admin()).json["data"]["items"]
    mine = next(d for d in listed if d["id"] == device["id"])
    assert mine["online"] is True and mine["screens"][0]["screenNumber"] == 2


def test_disable_and_remove_are_soft(api):
    device, _, tv = new_device(api, "kiosk")
    r = api.patch(f"/api/admin/devices/{device['id']}", json={"disabled": True}, headers=admin())
    assert r.json["data"]["device"]["disabled"] is True
    assert api.delete(f"/api/admin/devices/{device['id']}", headers=admin()).status_code == 200
    with connect() as conn:
        row = conn.execute(
            "SELECT d.Status, u.status FROM Devices d JOIN Users u ON u.id = d.User_Id "
            "WHERE d.Id = %s",
            (device["id"],),
        ).fetchone()
    assert row == (0, 0)


def test_a_menu_board_token_cannot_read_orders_or_write(api):
    _, _, tv = new_device(api)
    for url in (
        "/api/orders/1",
        "/api/orders/1/detail",
        "/api/kitchen/orders",
        "/api/admin/orders",
    ):
        assert api.get(url, headers=tv).status_code == 403, url
    assert (
        api.patch("/api/orders/1/status", json={"status": "ready"}, headers=tv).status_code == 403
    )
    assert (
        api.post("/api/admin/devices", json={"type": "kiosk", "name": "x"}, headers=tv).status_code
        == 403
    )
