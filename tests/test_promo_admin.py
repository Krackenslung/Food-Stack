"""Promo-code admin CRUD on in-memory fakes: service rules and the HTTP contract."""

from datetime import UTC, datetime

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Services.container import Services
from backend.Services.promo_admin_service import PromoAdminService
from tests.fakes import MemoryPromoAdmin

NOW = datetime(2026, 6, 1, 12, 0, tzinfo=UTC)


@pytest.fixture
def repo():
    return MemoryPromoAdmin()


@pytest.fixture
def api(repo):
    services = Services(promos=PromoAdminService(repo, clock=lambda: NOW))
    return create_app(load_config({}), services=services).test_client()


@pytest.fixture
def admin(auth_header):
    return auth_header(1, "admin")


def promo(**overrides):
    return {"code": "summer10", "percentOff": 10, **overrides}


def create(api, admin, **overrides):
    return api.post("/api/admin/promo-codes", json=promo(**overrides), headers=admin)


def test_only_admins_reach_promo_codes(api, auth_header):
    for method, path in (
        ("get", "/api/admin/promo-codes"),
        ("post", "/api/admin/promo-codes"),
        ("get", "/api/admin/promo-codes/1"),
        ("put", "/api/admin/promo-codes/1"),
        ("delete", "/api/admin/promo-codes/1"),
    ):
        assert getattr(api, method)(path).status_code == 401
        for role in ("customer", "staff", "driver"):
            assert getattr(api, method)(path, headers=auth_header(2, role)).status_code == 403


def test_answers_503_when_the_services_are_not_wired(client, admin):
    response = client.get("/api/admin/promo-codes", headers=admin)
    assert (response.status_code, response.get_json()["errorCode"]) == (503, "NOT_CONFIGURED")


def test_create_normalizes_the_code_and_returns_the_row(api, admin):
    response = create(api, admin, minSubtotal="15", maxRedemptions=5, firstOrderOnly=True)
    assert response.status_code == 201
    assert response.get_json()["data"] == {
        "id": 1,
        "code": "SUMMER10",
        "percentOff": "10.00",
        "amountOff": None,
        "minSubtotal": "15.00",
        "firstOrderOnly": True,
        "maxRedemptions": 5,
        "timesRedeemed": 0,
        "startsAt": None,
        "expiresAt": None,
        "state": "active",
    }


def test_amount_off_codes_and_dates(api, admin):
    data = create(
        api,
        admin,
        percentOff=None,
        amountOff="5",
        startsAt="2026-07-01T00:00:00Z",
        expiresAt="2026-08-01T00:00:00Z",
    ).get_json()["data"]
    assert (data["amountOff"], data["percentOff"], data["state"]) == ("5.00", None, "scheduled")
    expired = create(api, admin, code="OLD", expiresAt="2026-05-01T00:00:00Z")
    assert expired.get_json()["data"]["state"] == "expired"


@pytest.mark.parametrize(
    ("overrides", "code"),
    [
        ({"code": "a"}, "PROMO_CODE_INVALID"),
        ({"code": "has space"}, "PROMO_CODE_INVALID"),
        ({"code": 5}, "PROMO_CODE_INVALID"),
        ({"percentOff": None}, "PROMO_DISCOUNT_REQUIRED"),
        ({"amountOff": "3"}, "PROMO_DISCOUNT_REQUIRED"),
        ({"percentOff": 0}, "PROMO_PERCENT_RANGE"),
        ({"percentOff": 101}, "PROMO_PERCENT_RANGE"),
        ({"percentOff": "abc"}, "PROMO_PERCENT_RANGE"),
        ({"percentOff": True}, "PROMO_PERCENT_RANGE"),
        ({"percentOff": "0.001"}, "PROMO_PERCENT_RANGE"),  # quantizes to 0.00: no discount
        ({"percentOff": None, "amountOff": "0.001"}, "PROMO_AMOUNT_INVALID"),
        ({"percentOff": None, "amountOff": 0}, "PROMO_AMOUNT_INVALID"),
        ({"percentOff": None, "amountOff": "-2"}, "PROMO_AMOUNT_INVALID"),
        ({"percentOff": None, "amountOff": "1e999"}, "PROMO_AMOUNT_INVALID"),
        ({"percentOff": None, "amountOff": "NaN"}, "PROMO_AMOUNT_INVALID"),
        ({"minSubtotal": -1}, "PROMO_MIN_SUBTOTAL_INVALID"),
        ({"maxRedemptions": 0}, "PROMO_MAX_REDEMPTIONS_INVALID"),
        ({"maxRedemptions": 1.5}, "PROMO_MAX_REDEMPTIONS_INVALID"),
        ({"startsAt": "not a date"}, "PROMO_DATES_INVALID"),
        (
            {"startsAt": "2026-08-01T00:00:00Z", "expiresAt": "2026-07-01T00:00:00Z"},
            "PROMO_DATES_INVALID",
        ),
        (
            {"startsAt": "2026-08-01T00:00:00Z", "expiresAt": "2026-08-01T00:00:00Z"},
            "PROMO_DATES_INVALID",
        ),
        ({"firstOrderOnly": "yes"}, "VALIDATION_ERROR"),
    ],
)
def test_validation_error_codes(api, admin, repo, overrides, code):
    response = create(api, admin, **overrides)
    assert response.status_code == 422
    assert response.get_json()["errorCode"] == code
    assert repo.rows == {}


def test_a_non_object_body_is_a_validation_error(api, admin):
    response = api.post("/api/admin/promo-codes", json=[1], headers=admin)
    assert response.get_json()["errorCode"] == "PROMO_CODE_INVALID"


def test_codes_are_unique_case_insensitively(api, admin):
    create(api, admin)
    response = create(api, admin, code="Summer10")
    assert (response.status_code, response.get_json()["errorCode"]) == (409, "PROMO_CODE_TAKEN")


def test_update_replaces_the_editable_fields_and_keeps_times_redeemed(api, admin, repo):
    create(api, admin)
    repo.rows[1].times_redeemed = 3
    response = api.put(
        "/api/admin/promo-codes/1",
        json=promo(code="summer10", percentOff=None, amountOff="2.5"),
        headers=admin,
    )
    data = response.get_json()["data"]
    assert (data["amountOff"], data["percentOff"], data["timesRedeemed"]) == ("2.50", None, 3)


def test_update_can_keep_its_own_code_but_not_take_another(api, admin):
    create(api, admin)
    create(api, admin, code="OTHER")
    keep = api.put("/api/admin/promo-codes/1", json=promo(percentOff=20), headers=admin)
    assert keep.status_code == 200
    clash = api.put("/api/admin/promo-codes/1", json=promo(code="other"), headers=admin)
    assert (clash.status_code, clash.get_json()["errorCode"]) == (409, "PROMO_CODE_TAKEN")


def test_unknown_ids_answer_404_promo_not_found(api, admin):
    for response in (
        api.get("/api/admin/promo-codes/9", headers=admin),
        api.put("/api/admin/promo-codes/9", json=promo(), headers=admin),
        api.delete("/api/admin/promo-codes/9", headers=admin),
    ):
        assert (response.status_code, response.get_json()["errorCode"]) == (
            404,
            "ADMIN_PROMO_NOT_FOUND",
        )


def test_delete_is_soft_and_hides_the_row(api, admin, repo):
    create(api, admin)
    assert api.delete("/api/admin/promo-codes/1", headers=admin).get_json()["data"] == {"id": 1}
    assert repo.rows[1].status == 0  # still stored
    assert api.get("/api/admin/promo-codes/1", headers=admin).status_code == 404
    assert api.get("/api/admin/promo-codes", headers=admin).get_json()["data"]["total"] == 0
    assert api.delete("/api/admin/promo-codes/1", headers=admin).status_code == 404
    # Migration 014: only live rows hold a code, so a deleted one can be created again...
    again = create(api, admin)
    assert again.status_code == 201 and again.get_json()["data"]["code"] == "SUMMER10"
    # ...but two live rows still cannot share it.
    assert create(api, admin).get_json()["errorCode"] == "PROMO_CODE_TAKEN"


def test_list_is_paged_newest_first_and_searchable(api, admin):
    for code in ("AAA", "BBB", "CCC"):
        create(api, admin, code=code)
    data = api.get("/api/admin/promo-codes?page=1&pageSize=2", headers=admin).get_json()["data"]
    assert [i["code"] for i in data["items"]] == ["CCC", "BBB"]
    assert (data["page"], data["pageSize"], data["total"]) == (1, 2, 3)
    found = api.get("/api/admin/promo-codes?q=bb", headers=admin).get_json()["data"]
    assert [i["code"] for i in found["items"]] == ["BBB"]


def test_exhausted_state(api, admin, repo):
    create(api, admin, maxRedemptions=2)
    repo.rows[1].times_redeemed = 2
    assert api.get("/api/admin/promo-codes/1", headers=admin).get_json()["data"]["state"] == (
        "exhausted"
    )
