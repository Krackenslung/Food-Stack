"""F-01: shifts, the waiting list and cash collection (service and HTTP, on fakes), plus the
checkout safety net the cashier relies on (``expectedTotal``)."""

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import ConflictError, ValidationError
from backend.Security.Auth import generate_token
from backend.Services.container import build_services
from backend.Services.pos_service import PosService, cash
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.fakes_pos import MemoryPos
from tests.test_checkout_service import OPEN_NOW, build, order_request

# ---- cash amounts -------------------------------------------------------------------------


@pytest.mark.parametrize("value", ["0", "50", "50.00", 50, 50.5, "0.01", " 12.30 "])
def test_valid_cash_amounts(value):
    assert cash(value, "x") >= 0


@pytest.mark.parametrize(
    "value", [None, "", "abc", "-1", "1.005", "NaN", "Infinity", "1e9", True, [1], {"a": 1}]
)
def test_invalid_cash_amounts_are_refused(value):
    with pytest.raises(ValidationError) as caught:
        cash(value, "x")
    assert caught.value.error_code == "CASH_AMOUNT_INVALID"


# ---- service ------------------------------------------------------------------------------


@pytest.fixture
def pos():
    repo = MemoryPos()
    return PosService(repo), repo


def test_the_first_register_is_used_when_none_is_given(pos):
    service, _ = pos
    assert service.shift()["registerId"] == 1


def test_an_unknown_register_is_refused(pos):
    service, _ = pos
    with pytest.raises(ValidationError) as caught:
        service.shift(99)
    assert caught.value.error_code == "REGISTER_NOT_FOUND"


def test_a_shift_opens_once_and_closes_with_a_count(pos):
    service, repo = pos
    assert service.shift()["shift"] is None
    assert service.open_shift(3, {"openingCash": "200.00"})["shift"]["openingCash"] == "200.00"
    with pytest.raises(ConflictError) as caught:
        service.open_shift(3, {"openingCash": "50"})
    assert caught.value.error_code == "SHIFT_ALREADY_OPEN"
    assert service.close_shift(3, {"countedCash": "200.00"})["countedCash"] == "200.00"
    assert service.shift()["shift"] is None


def test_cash_cannot_be_taken_without_an_open_shift(pos):
    service, repo = pos
    with pytest.raises(ConflictError) as caught:
        service.collect_cash(3, 7, {"received": "50"})
    assert caught.value.error_code == "NO_OPEN_SHIFT"
    assert repo.cash_calls == 0


def test_cash_that_does_not_cover_the_total_is_refused_and_change_is_computed_here(pos):
    service, repo = pos
    service.open_shift(3, {"openingCash": "0"})
    with pytest.raises(ValidationError) as caught:
        service.collect_cash(3, 7, {"received": "20.00"})
    assert caught.value.error_code == "CASH_SHORT"
    done = service.collect_cash(3, 7, {"received": "50.00"})
    assert (done["total"], done["change"]) == ("28.80", "21.20")


def test_the_browser_cannot_send_the_change_or_the_total(pos):
    service, _ = pos
    service.open_shift(3, {"openingCash": "0"})
    done = service.collect_cash(3, 7, {"received": "50", "total": "1.00", "change": "49.00"})
    assert done["total"] == "28.80" and done["change"] == "21.20"


# ---- HTTP ---------------------------------------------------------------------------------


@pytest.fixture
def api():
    config = load_config({})
    catalog = make_catalog(MemoryRepo())
    services = build_services(config, catalog, catalog, gateway=FakeGateway())
    services.checkout._clock = lambda: OPEN_NOW
    services.pos = PosService(MemoryPos())
    return create_app(config, services=services).test_client()


def bearer(role, user_id=3):
    return {"Authorization": f"Bearer {generate_token(user_id, role)}"}


ROUTES = [
    ("get", "/api/staff/registers", None),
    ("get", "/api/staff/shift", None),
    ("post", "/api/staff/shift/open", {"openingCash": "10"}),
    ("post", "/api/staff/shift/close", {"countedCash": "10"}),
    ("get", "/api/staff/pos/waiting", None),
    ("post", "/api/staff/pos/orders/7/cash", {"received": "50"}),
]


@pytest.mark.parametrize("role", ["customer", "kiosk", "driver", "menu_board"])
def test_other_roles_get_403_on_every_cashier_endpoint(api, role):
    for method, url, body in ROUTES:
        response = getattr(api, method)(
            url, headers=bearer(role), **({"json": body} if body else {})
        )
        assert response.status_code == 403, (role, url)


def test_nobody_signed_out_reaches_the_cashier(api):
    for method, url, body in ROUTES:
        assert getattr(api, method)(url, **({"json": body} if body else {})).status_code == 401


@pytest.mark.parametrize("role", ["cashier", "staff", "admin"])
def test_a_cashier_runs_a_shift_and_takes_cash_over_http(api, role):
    headers = bearer(role)
    assert api.get("/api/staff/shift", headers=headers).json["data"]["shift"] is None
    assert (
        api.post(
            "/api/staff/pos/orders/7/cash", json={"received": "50"}, headers=headers
        ).status_code
        == 409
    )
    opened = api.post("/api/staff/shift/open", json={"openingCash": "100.00"}, headers=headers)
    assert opened.status_code == 201 and opened.json["data"]["shift"]["openingCash"] == "100.00"
    paid = api.post("/api/staff/pos/orders/7/cash", json={"received": "50.00"}, headers=headers)
    assert paid.status_code == 200 and paid.json["data"]["change"] == "21.20"
    assert api.get("/api/staff/pos/waiting", headers=headers).json["data"]["items"] == []


# ---- the checkout safety net --------------------------------------------------------------


def test_a_changed_total_is_refused_before_anything_is_created():
    repo = make_catalog(MemoryRepo())
    service = build(repo)
    quote = service.quote(order_request((1, 1)))
    with pytest.raises(ConflictError) as caught:
        service.place_order(order_request((1, 1), expectedTotal="1.00"), None)
    assert caught.value.error_code == "QUOTE_CHANGED" and not repo.orders
    result = service.place_order(order_request((1, 1), expectedTotal=quote["total"]), None)
    assert result["total"] == quote["total"]
