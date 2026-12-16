"""F-04 / F-05: devices admin and menu-board endpoints, on fakes (service and HTTP)."""

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import ConflictError, RecordNotFoundException, ValidationError
from backend.Security.Auth import generate_token
from backend.Services.container import Services
from backend.Services.device_service import DeviceService
from backend.Services.screens_service import DEFAULTS, ScreensService
from tests.fakes_devices import MemoryDevices
from tests.fakes_screens import MemoryScreens


class Clock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


@pytest.fixture
def world():
    clock = Clock()
    devices = MemoryDevices()
    repo = MemoryScreens(devices)
    device_service = DeviceService(devices, clock)
    service = ScreensService(repo, device_service)
    services = Services(devices=device_service, screens=service)
    app = create_app(load_config({}), services=services).test_client()
    return app, service, repo, clock, device_service


def admin():
    return {"Authorization": f"Bearer {generate_token(1, 'admin')}"}


def bearer(role, user_id=3, device=None):
    return {"Authorization": f"Bearer {generate_token(user_id, role, device)}"}


def make_board(service, name="Wall"):
    created = service.create_device({"type": "menu_board", "name": name})
    return created["device"]["userId"], created


# ---- devices ---------------------------------------------------------------------------------


def test_creating_a_device_shows_the_password_once_and_stores_only_a_hash(world):
    _, service, repo, *_ = world
    created = service.create_device({"type": "kiosk", "name": "Kiosk 1", "location": "Front"})
    password = created["password"]
    assert len(password) >= 16 and created["email"].endswith("@foodstack.local")
    stored = repo.users[created["device"]["userId"]]["hash"]
    assert stored != password and stored.startswith("$2")
    assert password not in str(service.list_devices())  # never listed again


@pytest.mark.parametrize(
    "body",
    [
        {"type": "cfd", "name": "x"},
        {"type": "kiosk", "name": " "},
        {"type": "kiosk", "name": "x" * 81},
        {"type": "kiosk", "name": "x", "email": "nope"},
    ],
)
def test_bad_device_input_is_refused(world, body):
    with pytest.raises(ValidationError):
        world[1].create_device(body)


def test_a_taken_email_is_a_conflict(world):
    service = world[1]
    service.create_device({"type": "kiosk", "name": "A", "email": "a@x.com"})
    with pytest.raises(ConflictError) as caught:
        service.create_device({"type": "kiosk", "name": "B", "email": "a@x.com"})
    assert caught.value.error_code == "EMAIL_TAKEN"


def test_the_listing_is_generic_and_hides_unknown_columns(world):
    _, service, repo, *_ = world
    service.create_device({"type": "kiosk", "name": "K"})
    repo.add_cfd()
    items = service.list_devices()["items"]
    assert {i["type"] for i in items} == {"kiosk", "cfd"}
    assert "token_hash" not in str(items)


def test_unpairing_a_customer_display_soft_deletes_it(world):
    _, service, repo, *_ = world
    cfd = repo.add_cfd()
    assert service.remove_device(cfd) == {"removed": True}
    assert all(i["id"] != cfd for i in service.list_devices()["items"])
    assert cfd in repo.rows  # never a hard delete


def test_sign_out_ends_the_session_within_a_minute(world):
    app, service, repo, clock, devices = world
    created = service.create_device({"type": "kiosk", "name": "K"})
    user_id = created["device"]["userId"]
    token = {"dev": created["device"]["id"], "ep": 1}
    assert devices.is_active(user_id, token["dev"], 1)
    clock.now = 5
    service.sign_out(created["device"]["id"])
    # the service cache is dropped in the same process, so it is immediate here...
    assert not devices.is_active(user_id, token["dev"], 1)
    # ...and a process that did not forget would still see it after the 30 s cache
    clock.now = 5 + 31
    assert not devices.is_active(user_id, token["dev"], 1)


def test_disable_and_reset_password_end_sessions_too(world):
    _, service, repo, _, devices = world
    created = service.create_device({"type": "menu_board", "name": "B"})
    device_id, user_id = created["device"]["id"], created["device"]["userId"]
    assert devices.is_active(user_id, device_id, 1)
    service.update_device(device_id, {"disabled": True})
    assert not devices.is_active(user_id, device_id, 1)
    assert service.board_screens(user_id)  # still configurable while disabled
    service.update_device(device_id, {"disabled": False})
    assert devices.is_active(user_id, device_id, 1)
    old_hash = repo.users[user_id]["hash"]
    reset = service.reset_password(device_id)
    assert repo.users[user_id]["hash"] != old_hash and len(reset["password"]) >= 16
    assert not devices.is_active(user_id, device_id, 1)


def test_unknown_device_is_a_404(world):
    with pytest.raises(RecordNotFoundException):
        world[1].sign_out(999)


# ---- board setup -----------------------------------------------------------------------------


@pytest.mark.parametrize("count", range(1, 9))
def test_each_count_loads_the_default_content_table(world, count):
    _, service, *_ = world
    board, _ = make_board(service)
    view = service.save_screens(board, {"screenCount": count})
    used = [s["contentKey"] for s in view["screens"] if s["inUse"]]
    assert tuple(used) == DEFAULTS[count]
    assert all(not s["inUse"] and s["contentKey"] is None for s in view["screens"][count:])


def test_one_to_eight_and_back_shows_the_table_each_time(world):
    _, service, *_ = world
    board, _ = make_board(service)
    for count in (1, 8, 1):
        view = service.save_screens(board, {"screenCount": count})
        assert tuple(s["contentKey"] for s in view["screens"] if s["inUse"]) == DEFAULTS[count]


def test_reducing_from_eight_to_four_leaves_five_to_eight_not_in_use(world):
    _, service, *_ = world
    board, _ = make_board(service)
    service.save_screens(board, {"screenCount": 8})
    view = service.save_screens(board, {"screenCount": 4})
    assert [s["inUse"] for s in view["screens"]] == [True] * 4 + [False] * 4
    service.publish(board)
    config = service.config(board)
    assert [s["inUse"] for s in config["screens"]][4:] == [False] * 4


def test_feature_screens_carry_a_product_and_defaults_use_the_design_products(world):
    _, service, *_ = world
    board, _ = make_board(service)
    view = service.save_screens(board, {"screenCount": 8})
    assert [s["productId"] for s in view["screens"][4:7]] == [11, 12, 13]
    view = service.save_screens(
        board, {"screens": [{"screenNumber": 5, "contentKey": "feature_1", "productId": 1}]}
    )
    assert view["screens"][4]["productId"] == 1


@pytest.mark.parametrize(
    "body",
    [
        {"screenCount": 0},
        {"screenCount": 9},
        {"screenCount": "4"},
        {"orientation": "square"},
        {"screens": [{"screenNumber": 9, "contentKey": "full"}]},
        {"screens": [{"screenNumber": 1, "contentKey": "pizza"}]},
        {"screens": [{"screenNumber": 5, "contentKey": "feature_1", "productId": 999}]},
    ],
)
def test_bad_board_input_is_refused(world, body):
    _, service, *_ = world
    board, _ = make_board(service)
    with pytest.raises(ValidationError):
        service.save_screens(board, body)


def test_a_draft_reaches_the_tvs_only_after_publish(world):
    _, service, *_ = world
    board, _ = make_board(service)
    assert service.config(board)["published"] is False
    view = service.save_screens(board, {"screenCount": 2})
    assert view["hasUnpublishedChanges"] and not view["published"]
    assert service.config(board)["published"] is False
    service.publish(board)
    config = service.config(board)
    assert config["screenCount"] == 2 and config["screens"][0]["contentKey"] == "burgers_burritos"
    edited = service.save_screens(board, {"screens": [{"screenNumber": 1, "contentKey": "full"}]})
    assert edited["hasUnpublishedChanges"]
    assert service.config(board)["screens"][0]["contentKey"] == "burgers_burritos"  # still old
    assert not service.publish(board)["hasUnpublishedChanges"]
    assert service.config(board)["screens"][0]["contentKey"] == "full"


def test_publishing_an_untouched_board_publishes_the_defaults(world):
    _, service, *_ = world
    board, _ = make_board(service)
    service.publish(board)
    assert service.config(board)["screenCount"] == 4


def test_a_board_that_does_not_exist_is_a_404(world):
    with pytest.raises(RecordNotFoundException):
        world[1].board_screens(12345)


# ---- what the TV reads -----------------------------------------------------------------------


def test_orders_expose_numbers_only(world):
    _, service, *_ = world
    assert service.orders() == {"preparing": ["FS-1001"], "ready": ["FS-1000"]}


def test_a_second_tv_on_the_same_number_is_allowed_but_warned(world):
    _, service, *_ = world
    board, _ = make_board(service)
    assert service.heartbeat(board, {"screenNumber": 2, "clientId": "tv-a"}) == {"duplicate": False}
    assert service.heartbeat(board, {"screenNumber": 2, "clientId": "tv-a"}) == {"duplicate": False}
    assert service.heartbeat(board, {"screenNumber": 2, "clientId": "tv-b"}) == {"duplicate": True}
    assert service.board_screens(board)["screens"][1]["online"] is True


@pytest.mark.parametrize("number", [0, 9, "1", None, True])
def test_bad_heartbeat_numbers_are_refused(world, number):
    _, service, *_ = world
    board, _ = make_board(service)
    with pytest.raises(ValidationError):
        service.heartbeat(board, {"screenNumber": number})


# ---- HTTP ------------------------------------------------------------------------------------

ADMIN_ROUTES = [
    ("get", "/api/admin/devices", None),
    ("post", "/api/admin/devices", {"type": "kiosk", "name": "x"}),
    ("post", "/api/admin/devices/1/reset-password", None),
    ("post", "/api/admin/devices/1/sign-out", None),
    ("patch", "/api/admin/devices/1", {"name": "y"}),
    ("delete", "/api/admin/devices/1", None),
    ("get", "/api/admin/boards/1/screens", None),
    ("put", "/api/admin/boards/1/screens", {"screenCount": 2}),
    ("post", "/api/admin/boards/1/publish", None),
]
BOARD_READS = ["/api/board/config", "/api/board/orders"]


@pytest.mark.parametrize("role", ["cashier", "staff", "customer", "driver", "kiosk", "menu_board"])
def test_only_an_admin_reaches_the_devices_endpoints(world, role):
    app = world[0]
    for method, url, body in ADMIN_ROUTES:
        response = getattr(app, method)(
            url, headers=bearer(role), **({"json": body} if body else {})
        )
        assert response.status_code == 403, (role, method, url)


def test_a_menu_board_token_gets_403_on_writes_and_order_details(world):
    app, service, _, _, _ = world
    board, created = make_board(service)
    headers = bearer("menu_board", board, {"dev": created["device"]["id"], "ep": 1})
    for method, url, body in ADMIN_ROUTES:
        response = getattr(app, method)(url, headers=headers, **({"json": body} if body else {}))
        assert response.status_code == 403, (method, url)
    assert app.post("/api/checkout", json={}, headers=headers).status_code == 403


def test_the_tv_endpoints_need_a_menu_board_session(world):
    app = world[0]
    for url in BOARD_READS + ["/api/board/menu"]:
        assert app.get(url).status_code == 401
        assert app.get(url, headers=bearer("customer")).status_code == 403
        assert app.get(url, headers=bearer("kiosk")).status_code == 403
    assert app.post("/api/board/heartbeat", json={"screenNumber": 1}).status_code == 401
    assert (
        app.post(
            "/api/board/heartbeat", json={"screenNumber": 1}, headers=bearer("staff")
        ).status_code
        == 403
    )


def test_admin_flow_then_tv_flow_over_http(world):
    app, service, repo, *_ = world
    created = app.post(
        "/api/admin/devices", json={"type": "menu_board", "name": "Wall"}, headers=admin()
    )
    assert created.status_code == 201
    data = created.json["data"]
    board, device = data["device"]["userId"], data["device"]["id"]
    assert data["password"] and "password" not in str(
        app.get("/api/admin/devices", headers=admin()).json
    )

    put = app.put(f"/api/admin/boards/{board}/screens", json={"screenCount": 3}, headers=admin())
    assert put.status_code == 200 and put.json["data"]["screenCount"] == 3
    assert app.post(f"/api/admin/boards/{board}/publish", headers=admin()).status_code == 200

    tv = bearer("menu_board", board, {"dev": device, "ep": 1})
    config = app.get("/api/board/config", headers=tv).json["data"]
    assert [s["contentKey"] for s in config["screens"][:3]] == [
        "burgers",
        "burritos",
        "sides_drinks",
    ]
    repo.menu = [{"category": {"slug": "burgers"}, "products": []}]
    assert app.get("/api/board/menu", headers=tv).json["data"]["categories"] == repo.menu
    orders = app.get("/api/board/orders", headers=tv).json["data"]
    assert set(orders) == {"preparing", "ready"}
    beat = app.post("/api/board/heartbeat", json={"screenNumber": 1, "clientId": "a"}, headers=tv)
    assert beat.json["data"] == {"duplicate": False}

    # sign out: the very next request with the old token is refused
    assert app.post(f"/api/admin/devices/{device}/sign-out", headers=admin()).status_code == 200
    assert app.get("/api/board/config", headers=tv).status_code == 401


def test_a_disabled_board_stops_at_once(world):
    app, service, *_ = world
    board, created = make_board(service)
    tv = bearer("menu_board", board, {"dev": created["device"]["id"], "ep": 1})
    assert app.get("/api/board/config", headers=tv).status_code == 200
    app.patch(
        f"/api/admin/devices/{created['device']['id']}", json={"disabled": True}, headers=admin()
    )
    assert app.get("/api/board/config", headers=tv).status_code == 401


def test_unconfigured_api_answers_503():
    app = create_app(load_config({}), services=Services()).test_client()
    assert app.get("/api/admin/devices", headers=admin()).status_code == 503
