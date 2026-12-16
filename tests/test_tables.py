"""F-06 table QR codes on fakes: service rules, checkout with a table, HTTP access rules and the
PNGs (a PNG that decodes, whose QR holds https://<base>/t/<code>)."""

import io
import struct
import zipfile
import zlib

import pytest
import segno

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import AppError, ConflictError, RecordNotFoundException, ValidationError
from backend.Security.Auth import generate_token
from backend.Services.container import build_services
from backend.Services.table_service import TableService, png_file_name
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.fakes_tables import MemoryTables
from tests.test_checkout_service import build, order_request

BASE = "https://menu.example.test"


def config(**env):
    return load_config({"TABLE_QR_BASE_URL": BASE, **env})


@pytest.fixture
def parts():
    repo = make_catalog(MemoryRepo())
    tables = MemoryTables()
    service = TableService(tables, config())
    checkout = build(repo)
    checkout._config = config()
    checkout.tables = service
    return repo, tables, service, checkout


def make(service, name="Table 7", area="Main dining", **extra):
    return service.create({"name": name, "area": area, "seats": 4, **extra})


# ---- admin rules --------------------------------------------------------------------------


def test_code_is_random_long_and_not_the_table_number(parts):
    _, _, service, _ = parts
    codes = {make(service, name=f"Table {n}")["code"] for n in range(1, 8)}
    assert len(codes) == 7 and all(len(c) >= 8 and not c.isdigit() for c in codes)


def test_renaming_or_changing_area_keeps_the_code(parts):
    _, _, service, _ = parts
    table = make(service)
    renamed = service.update(table["id"], {"name": "Terrace 1", "area": "Terrace"})
    assert renamed["code"] == table["code"] and renamed["name"] == "Terrace 1"
    assert service.resolve_code(table["code"])["name"] == "Terrace 1"


def test_new_code_kills_the_old_one(parts):
    _, _, service, _ = parts
    table = make(service)
    fresh = service.new_code(table["id"])
    assert fresh["code"] != table["code"]
    with pytest.raises(AppError) as caught:
        service.resolve_code(table["code"])
    assert caught.value.error_code == "TABLE_CODE_NOT_IN_USE"
    assert service.resolve_code(fresh["code"])["tableId"] == table["id"]


def test_names_are_unique_per_area_only(parts):
    _, _, service, _ = parts
    make(service)
    make(service, area="Terrace")
    with pytest.raises(ConflictError) as caught:
        make(service)
    assert caught.value.error_code == "TABLE_NAME_TAKEN"


@pytest.mark.parametrize(
    "body",
    [{"name": ""}, {"name": "x" * 61}, {"name": "T", "seats": 0}, {"name": "T", "seats": True}],
)
def test_bad_fields_are_refused(parts, body):
    with pytest.raises(ValidationError):
        parts[2].create(body)


def test_paused_and_deleted_codes_are_not_in_use_and_public_list_hides_codes(parts):
    _, _, service, _ = parts
    a, b = make(service, name="A"), make(service, name="B")
    service.update(a["id"], {"acceptsOrders": False})
    service.delete(b["id"])
    for table in (a, b):
        with pytest.raises(AppError):
            service.resolve_code(table["code"])
    make(service, name="C")
    assert all(set(t) == {"id", "name", "area"} for t in service.public_tables()["items"])
    assert [t["name"] for t in service.public_tables()["items"]] == ["C"]


def test_a_table_with_an_open_order_is_not_deleted(parts):
    repo, tables, service, checkout = parts
    table = make(service)
    checkout.place_order(order_request((1, 1), tableId=table["id"]), user_id=None)
    tables.orders[1] = {**tables.orders.get(1, {}), "id": 1, "tableId": table["id"],
                        "tableName": "Table 7", "status": "pending_payment"}  # fmt: skip
    with pytest.raises(ConflictError) as caught:
        service.delete(table["id"])
    assert caught.value.error_code == "TABLE_HAS_OPEN_ORDERS"


def test_file_names():
    assert png_file_name("Table 7") == "foodstack-table-7.png"
    assert png_file_name("Terrace 1") == "foodstack-table-terrace-1.png"
    assert png_file_name("Mesa Ñandú 3") == "foodstack-table-mesa-nandu-3.png"


# ---- checkout with a table ----------------------------------------------------------------


def test_a_table_order_is_dine_in_table_qr_and_waits_for_payment(parts):
    repo, _, service, checkout = parts
    table = make(service)
    result = checkout.place_order(order_request((1, 1), tableId=table["id"]), user_id=None)
    order, draft = repo.orders[result["orderId"]], repo.drafts[result["orderId"]]
    assert (order.channel, order.status) == ("table_qr", "pending_payment")
    assert draft["fulfillment_type"] == "dine_in" and draft["table_name"] == "Table 7"
    assert result["guestToken"] and result["orderId"] not in repo.consumed


def test_a_table_order_with_card_waits_too_and_delivery_is_refused(parts):
    repo, _, service, _ = parts
    checkout = build(repo, FakeGateway())
    checkout._config, checkout.tables = config(), service
    table = make(service)
    paid = checkout.place_order(
        order_request((1, 1), tableId=table["id"], paymentMethod="card"), user_id=None
    )
    assert repo.orders[paid["orderId"]].status == "pending_payment" and paid["clientSecret"]
    with pytest.raises(ValidationError):
        checkout.place_order(
            order_request((1, 1), tableId=table["id"], fulfillmentType="delivery"), user_id=None
        )


def test_unknown_or_paused_table_is_refused(parts):
    _, _, service, checkout = parts
    paused = make(service, acceptsOrders=False)
    for table_id, code in (
        (999, "TABLE_NOT_IN_USE"),
        (paused["id"], "TABLE_PAUSED"),
        ("1", "TABLE_ID_INVALID"),
    ):
        with pytest.raises(AppError) as caught:
            checkout.place_order(order_request((1, 1), tableId=table_id), user_id=None)
        assert caught.value.error_code == code


def test_unpaid_orders_per_table_and_per_phone_are_limited(parts):
    repo, tables, service, checkout = parts
    table = make(service)
    other = make(service, name="Table 8")
    for _n in range(3):
        result = checkout.place_order(order_request((1, 1), tableId=table["id"]), user_id=None)
        tables.orders[result["orderId"]] = {
            "id": result["orderId"], "tableId": table["id"], "tableName": "Table 7",
            "status": "pending_payment", "phone": "16195550148",
        }  # fmt: skip
    for target in (table, other):  # same table; same phone at another table
        with pytest.raises(AppError) as caught:
            checkout.place_order(order_request((1, 1), tableId=target["id"]), user_id=None)
        assert caught.value.error_code == "TABLE_ORDER_LIMIT" and caught.value.http_status == 429


def test_a_normal_order_without_a_table_is_unchanged(parts):
    repo, _, _, checkout = parts
    result = checkout.place_order(order_request((1, 1)), user_id=None)
    order, draft = repo.orders[result["orderId"]], repo.drafts[result["orderId"]]
    assert (order.channel, order.status, draft["fulfillment_type"]) == ("web", "received", "pickup")
    assert draft["table_id"] is None and draft["table_name"] is None


def test_tables_are_unavailable_without_the_service():
    repo = make_catalog(MemoryRepo())
    with pytest.raises(ConflictError) as caught:
        build(repo).place_order(order_request((1, 1), tableId=1), user_id=None)
    assert caught.value.error_code == "TABLES_NOT_AVAILABLE"


# ---- moving an order ----------------------------------------------------------------------


def seat_order(tables, service, token="secret-token-1", user_id=None, status="received"):
    a, b = make(service, name="Table 7"), make(service, name="Table 4")
    tables.orders[5] = {"id": 5, "status": status, "userId": user_id, "guestToken": token,
                        "tableId": a["id"], "tableName": "Table 7"}  # fmt: skip
    return a, b


def test_the_guest_who_ordered_moves_and_staff_is_alerted_once(parts):
    _, tables, service, _ = parts
    _, b = seat_order(tables, service)
    out = service.move_order(5, b["id"], guest_token="secret-token-1", user_id=None, role=None)
    assert out["tableName"] == "Table 4"
    assert [(m["from"], m["to"]) for m in service.pending_moves()["items"]] == [
        ("Table 7", "Table 4")
    ]
    service.ack_move(1, 9)
    assert service.pending_moves()["items"] == []
    with pytest.raises(RecordNotFoundException):
        service.ack_move(1, 9)


@pytest.mark.parametrize(
    "who",
    [
        {"guest_token": "another-guests-token", "user_id": None, "role": None},
        {"guest_token": None, "user_id": None, "role": None},
        {"guest_token": None, "user_id": 77, "role": "customer"},
        {"guest_token": "secret-token-1", "user_id": 3, "role": "driver"},
    ],
)
def test_nobody_else_can_move_the_order(parts, who):
    _, tables, service, _ = parts
    _, b = seat_order(tables, service, user_id=1)
    with pytest.raises(RecordNotFoundException):
        service.move_order(5, b["id"], **who)
    assert tables.orders[5]["tableName"] == "Table 7"


def test_staff_move_any_open_order_but_not_a_served_one(parts):
    _, tables, service, _ = parts
    _, b = seat_order(tables, service)
    service.move_order(5, b["id"], guest_token=None, user_id=2, role="staff")
    tables.orders[5]["status"] = "completed"
    with pytest.raises(ConflictError) as caught:
        service.move_order(5, b["id"], guest_token=None, user_id=2, role="admin")
    assert caught.value.error_code == "ORDER_NOT_MOVABLE"


def test_cannot_move_to_a_paused_table(parts):
    _, tables, service, _ = parts
    _, b = seat_order(tables, service)
    service.update(b["id"], {"acceptsOrders": False})
    with pytest.raises(AppError) as caught:
        service.move_order(5, b["id"], guest_token="secret-token-1", user_id=None, role=None)
    assert caught.value.error_code == "TABLE_NOT_IN_USE"


# ---- PNG ----------------------------------------------------------------------------------


def decode_png(data: bytes):
    """A tiny reader for the palette PNGs the server writes: (width, height, rows of indexes)."""
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos, idat, size, palette = 8, b"", None, None
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos : pos + 8])
        body = data[pos + 8 : pos + 8 + length]
        assert (
            zlib.crc32(kind + body)
            == struct.unpack(">I", data[pos + 8 + length : pos + 12 + length])[0]
        )
        if kind == b"IHDR":
            size = struct.unpack(">II", body[:8])
        elif kind == b"PLTE":
            palette = body
        elif kind == b"IDAT":
            idat += body
        pos += 12 + length
    w, h = size
    raw = zlib.decompress(idat)
    rows = [raw[y * (w + 1) + 1 : (y + 1) * (w + 1)] for y in range(h)]
    return w, h, rows, palette


def read_modules(rows, count):
    """Find the dark bounding box and sample it as a ``count`` x ``count`` module matrix."""
    dark = {(x, y) for y, row in enumerate(rows) for x, v in enumerate(row) if v == 2}
    xs, ys = [p[0] for p in dark], [p[1] for p in dark]
    return dark, min(xs), min(ys), max(xs), max(ys)


@pytest.mark.parametrize("style,size", [("card", (1200, 1800)), ("qr", (1000, 1120))])
def test_png_decodes_and_its_qr_holds_the_table_url(parts, style, size):
    _, _, service, _ = parts
    table = make(service)
    name, data = service.png(table["id"], style)
    assert name == "foodstack-table-7.png" and len(data) > 1000
    w, h, rows, _ = decode_png(data)
    assert (w, h) == size
    expected = segno.make(f"{BASE}/t/{table['code']}", error="m")
    matrix = [tuple(r) for r in expected.matrix]
    n = len(matrix)
    # Find the QR: the finder pattern's top-left dark pixel inside the white box region.
    top = 553 if style == "card" else 0
    box = 888 if style == "card" else 1000
    left = 156 if style == "card" else 0
    module = box // (n + 8)
    origin_x = left + (box - module * (n + 8)) // 2 + 4 * module
    origin_y = top + (box - module * (n + 8)) // 2 + 4 * module
    for r in range(n):
        for c in range(n):
            pixel = rows[origin_y + r * module + module // 2][origin_x + c * module + module // 2]
            assert (pixel == 2) == bool(matrix[r][c])
    # the 4-module quiet zone is white all around
    for r in range(-4, n + 4):
        for c in (-1, -4, n, n + 3):
            assert (
                rows[origin_y + r * module + module // 2][origin_x + c * module + module // 2] != 2
            )


def test_zip_holds_one_png_per_table_and_base_url_is_required(parts):
    _, _, service, _ = parts
    make(service, name="Table 1")
    make(service, name="Table 1", area="Terrace")
    with zipfile.ZipFile(io.BytesIO(service.zip_all())) as archive:
        assert len(archive.namelist()) == 2 and all(n.endswith(".png") for n in archive.namelist())
    bare = TableService(parts[1], load_config({}))
    with pytest.raises(ConflictError) as caught:
        bare.png(1, "card")
    assert caught.value.error_code == "TABLE_QR_BASE_URL_MISSING"
    with pytest.raises(ValidationError):
        service.png(1, "poster")


# ---- HTTP ---------------------------------------------------------------------------------


@pytest.fixture
def api(parts):
    repo, tables, service, checkout = parts
    services = build_services(config(), repo, repo)
    services.checkout, services.tables = checkout, service
    return create_app(config(), services=services).test_client(), tables, service


def bearer(role, user_id=1):
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


def test_admin_endpoints_by_role(api):
    client, _, _ = api
    assert client.get("/api/admin/tables").status_code == 401
    for role in ("customer", "cashier", "driver"):
        assert client.get("/api/admin/tables", headers=bearer(role)).status_code == 403
    assert client.get("/api/admin/tables", headers=bearer("staff")).status_code == 200
    # only admin edits
    assert (
        client.post("/api/admin/tables", json={"name": "T1"}, headers=bearer("staff")).status_code
        == 403
    )
    created = client.post("/api/admin/tables", json={"name": "T1"}, headers=bearer("admin"))
    assert created.status_code == 201
    table = created.json["data"]
    path = f"/api/admin/tables/{table['id']}"
    for method in (client.put, client.delete):
        assert method(path, headers=bearer("staff")).status_code == 403
    assert client.post(path + "/new-code", headers=bearer("staff")).status_code == 403
    assert client.get(path + "/qr.png", headers=bearer("staff")).status_code == 403
    assert client.get("/api/admin/tables/qr.zip", headers=bearer("staff")).status_code == 403
    png = client.get(path + "/qr.png?style=qr", headers=bearer("admin"))
    assert png.status_code == 200 and png.mimetype == "image/png"
    assert "foodstack-table-t1.png" in png.headers["Content-Disposition"]
    assert (
        client.get("/api/admin/tables/qr.zip", headers=bearer("admin")).mimetype
        == "application/zip"
    )


def test_guest_endpoints_need_no_session_and_never_leak_codes(api):
    client, _, service = api
    table = make(service)
    found = client.get(f"/api/t/{table['code']}")
    assert found.json["data"] == {"tableId": table["id"], "name": "Table 7", "area": "Main dining"}
    assert client.get("/api/t/nonexistent1").status_code == 404
    public = client.get("/api/tables/public")
    assert table["code"] not in public.get_data(as_text=True)


def test_guest_moves_only_their_own_order_over_http(api):
    client, tables, service = api
    _, b = seat_order(tables, service)
    url = "/api/orders/5/table"
    assert client.put(url, json={"tableId": b["id"]}).status_code == 404
    assert (
        client.put(url, json={"tableId": b["id"]}, headers={"X-Order-Token": "nope"}).status_code
        == 404
    )
    ok = client.put(url, json={"tableId": b["id"]}, headers={"X-Order-Token": "secret-token-1"})
    assert ok.status_code == 200 and ok.json["data"]["tableName"] == "Table 4"
    assert client.get("/api/staff/table-moves").status_code == 401
    moves = client.get("/api/staff/table-moves", headers=bearer("staff"))
    assert len(moves.json["data"]["items"]) == 1
    assert client.post("/api/staff/table-moves/1/ack", headers=bearer("staff")).status_code == 200
