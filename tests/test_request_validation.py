"""Requests that used to end in a 500 (or a garbage write) now answer 400 with an errorCode.

Each test also checks that the same request, made valid, still succeeds."""

from datetime import UTC, datetime
from decimal import Decimal

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import ValidationError
from backend.Services.account_service import AccountService
from backend.Services.admin_service import AdminService
from backend.Services.container import build_services
from backend.Services.ports import OrderRecord
from tests.fakes import FakeGateway, MemoryRepo, make_catalog

OPEN_NOW = datetime(2026, 6, 1, 20, 0, tzinfo=UTC)
CONTACT = {"name": "Ana", "phone": "6641234567", "email": "ana@example.com"}


class MemoryAccounts:
    def __init__(self):
        self.profiles = {}

    def find_credentials(self, email):
        return None

    def find_by_email(self, email):
        return next((p for p in self.profiles.values() if p["email"] == email), None)

    def create_password_user(self, *, name, lastname, phone, email, password_hash):
        user_id = len(self.profiles) + 1
        self.profiles[user_id] = {
            "id": user_id,
            "name": name,
            "lastname": lastname,
            "email": email,
            "role": "customer",
            "status": 1,
            "phone_number": phone,
        }
        return user_id

    def get_profile(self, user_id):
        return self.profiles.get(user_id)

    def update_profile(self, user_id, changes):
        self.profiles[user_id].update(changes)

    def touch_login(self, user_id):
        pass


@pytest.fixture
def repo():
    return make_catalog(MemoryRepo())


@pytest.fixture
def api(repo):
    config = load_config({})
    services = build_services(config, repo, repo, gateway=FakeGateway())
    services.checkout._clock = lambda: OPEN_NOW
    services.account = AccountService(MemoryAccounts())
    return create_app(config, services=services).test_client()


@pytest.fixture
def customer(auth_header):
    return auth_header(5, "customer")


def checkout(**overrides):
    return {
        "items": [{"productId": 2, "quantity": 1, "ingredients": []}],
        "fulfillmentType": "pickup",
        "contact": CONTACT,
        "paymentMethod": "counter",
        **overrides,
    }


def code_of(response):
    return response.status_code, response.get_json()["errorCode"]


# ---- /cart/quote and /checkout -----------------------------------------------------------


@pytest.mark.parametrize(
    ("items", "expected"),
    [
        (["x"], (400, "ITEM_INVALID")),
        ([1], (400, "ITEM_INVALID")),
        ([{"productId": [1], "quantity": 1}], (422, "PRODUCT_NOT_FOUND")),
        ([{"productId": {"a": 1}, "quantity": 1}], (422, "PRODUCT_NOT_FOUND")),
        ([{"productId": 2, "quantity": 1, "ingredients": "abc"}], (400, "INGREDIENTS_INVALID")),
        ([{"productId": 2, "quantity": 1, "ingredients": ["abc"]}], (400, "INGREDIENTS_INVALID")),
        ([{"productId": 2, "quantity": 1, "ingredients": {"a": 1}}], (400, "INGREDIENTS_INVALID")),
        (
            [{"productId": 1, "quantity": 1, "ingredients": [{"productIngredientId": [1]}]}],
            (422, "INGREDIENT_NOT_FOUND"),
        ),
    ],
)
def test_malformed_cart_items_are_client_errors_not_500s(api, items, expected):
    assert code_of(api.post("/api/cart/quote", json={"items": items})) == expected


def test_a_valid_quote_still_works(api):
    response = api.post("/api/cart/quote", json={"items": checkout()["items"]})
    assert response.status_code == 200 and response.get_json()["data"]["total"] == "11.87"


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"contact": "Ana"}, (422, "CONTACT_INVALID")),
        ({"contact": ["Ana"]}, (422, "CONTACT_INVALID")),
        ({"contact": {**CONTACT, "name": "n" * 151}}, (422, "CONTACT_INVALID")),
        ({"contact": {**CONTACT, "phone": "1" * 31}}, (422, "CONTACT_INVALID")),
        ({"contact": {**CONTACT, "phone": "123"}}, (422, "PHONE_INVALID")),
        ({"contact": {**CONTACT, "phone": "call me"}}, (422, "PHONE_INVALID")),
        ({"contact": {**CONTACT, "email": "a" * 196 + "@b.mx"}}, (422, "CONTACT_INVALID")),
        (
            {"fulfillmentType": "delivery", "deliveryAddress": "x" * 301},
            (400, "DELIVERY_ADDRESS_TOO_LONG"),
        ),
        (
            {"fulfillmentType": "delivery", "deliveryAddress": "casa"},
            (422, "DELIVERY_ADDRESS_INVALID"),
        ),
        ({"items": [None]}, (400, "ITEM_INVALID")),
    ],
)
def test_checkout_rejects_bad_shapes(api, customer, overrides, expected):
    response = api.post("/api/checkout", json=checkout(**overrides), headers=customer)
    assert code_of(response) == expected


def test_a_valid_checkout_still_works_at_the_field_limits(api, customer):
    body = checkout(
        fulfillmentType="delivery",
        deliveryAddress="Calle 5 " + "x" * 292,
        contact={
            "name": "n" * 150,
            "phone": "+52 (664) 123 - 45 - 67".ljust(30, "."),
            "email": "a" * 190 + "@b.mx",
        },
    )
    assert api.post("/api/checkout", json=body, headers=customer).status_code == 201


# ---- cancel and refund -------------------------------------------------------------------


def seed_order(repo, status="received", paid=True):
    order = OrderRecord(
        id=len(repo.orders) + 1,
        user_id=5,
        total=Decimal("28.80"),
        currency="USD",
        status=status,
        payment_status="paid" if paid else "pay_at_counter",
        payment_method="card" if paid else "counter",
        stripe_payment_intent_id="pi_9" if paid else None,
    )
    repo.orders[order.id] = order
    repo.drafts[order.id] = {"items": []}
    return order


@pytest.mark.parametrize("reason", [["x"], {"a": 1}, 5, "x" * 301])
def test_cancel_reason_must_be_short_text(api, repo, customer, reason):
    order = seed_order(repo)
    response = api.post(f"/api/orders/{order.id}/cancel", json={"reason": reason}, headers=customer)
    assert code_of(response) == (400, "CANCEL_REASON_INVALID")
    assert repo.orders[order.id].status == "received"


def test_cancel_still_works_with_a_reason_or_none(api, repo, customer):
    first, second = seed_order(repo), seed_order(repo)
    ok = api.post(f"/api/orders/{first.id}/cancel", json={"reason": "x" * 300}, headers=customer)
    assert ok.status_code == 200
    assert api.post(f"/api/orders/{second.id}/cancel", headers=customer).status_code == 200


@pytest.mark.parametrize("amount", ["abc", "NaN", "Infinity", True, [1], {"a": 1}, "1" * 40])
def test_refund_amount_must_be_a_number(api, repo, auth_header, amount):
    order = seed_order(repo)
    response = api.post(
        f"/api/orders/{order.id}/refund", json={"amount": amount}, headers=auth_header(1, "admin")
    )
    assert code_of(response) == (400, "REFUND_AMOUNT_INVALID")


def test_refund_still_accepts_numbers_strings_and_the_default(api, repo, auth_header):
    admin = auth_header(1, "admin")
    first, second, third = seed_order(repo), seed_order(repo), seed_order(repo)
    assert api.post(f"/api/orders/{first.id}/refund", headers=admin).status_code == 200
    partial = api.post(f"/api/orders/{second.id}/refund", json={"amount": "5.5"}, headers=admin)
    assert partial.get_json()["data"]["amount"] == "5.50"
    assert (
        api.post(f"/api/orders/{third.id}/refund", json={"amount": 5}, headers=admin).status_code
        == 200
    )
    too_much = api.post(f"/api/orders/{second.id}/refund", json={"amount": 999}, headers=admin)
    assert code_of(too_much) == (422, "REFUND_AMOUNT_INVALID")  # existing rule, unchanged


# ---- signup, login, profile --------------------------------------------------------------


def signup(**overrides):
    return {
        "name": "Ana",
        "lastname": "García",
        "email": "ana@example.com",
        "password": "Sup3rSecret!",
        **overrides,
    }


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"password": "p" * 73}, (400, "PASSWORD_TOO_LONG")),
        ({"password": "ñ" * 37}, (400, "PASSWORD_TOO_LONG")),  # 74 bytes
        ({"name": "n" * 101}, (400, "SIGNUP_INVALID")),
        ({"lastname": "n" * 101}, (400, "SIGNUP_INVALID")),
        ({"phoneNumber": "1" * 31}, (400, "SIGNUP_INVALID")),
    ],
)
def test_signup_rejects_what_would_crash_hashing_or_overflow_columns(api, overrides, expected):
    assert code_of(api.post("/api/auth/signup", json=signup(**overrides))) == expected


def test_signup_still_works_at_the_limits(api):
    body = signup(password="p" * 72, name="n" * 100, lastname="l" * 100, phoneNumber="1" * 30)
    assert api.post("/api/auth/signup", json=body).status_code == 201


def test_a_very_long_login_password_is_just_wrong_credentials(api):
    response = api.post("/api/auth/login", json={"email": "ana@example.com", "password": "p" * 200})
    assert code_of(response) == (401, "INVALID_CREDENTIALS")


def test_profile_update_limits():
    service = AccountService(MemoryAccounts())
    service._users.create_password_user(
        name="A", lastname="B", phone=None, email="a@b.mx", password_hash="x"
    )
    for changes in ({"name": "n" * 101}, {"phone": "1" * 31}):
        with pytest.raises(ValidationError) as caught:
            service.update_me(1, changes)
        assert caught.value.http_status == 400
    assert service.update_me(1, {"name": "n" * 100, "phone": "1" * 30})["user"]["name"] == "n" * 100


# ---- admin products ----------------------------------------------------------------------


def product(**overrides):
    return {
        "categoryId": 1,
        "translations": {
            "en": {"name": "Burger", "description": "Tasty"},
            "es": {"name": "Hamburguesa", "description": "Rica"},
        },
        "price": "9.50",
        "cost": "3.00",
        "stock": 25,
        "lowStockThreshold": 5,
        "prepTimeMin": 5,
        "prepTimeMax": 10,
        "calories": None,
        "publishStatus": "active",
        "ingredients": [{"ingredientId": 1, "default": 1, "max": 2, "extraPrice": "0.50"}],
        **overrides,
    }


def validate(body):
    return AdminService._validate_product(body)


def test_a_valid_product_still_validates():
    assert validate(product())["price"] == Decimal("9.50")


@pytest.mark.parametrize(
    ("overrides", "code", "status"),
    [
        ({"translations": "abc"}, "PRODUCT_INVALID", 400),
        ({"translations": {"en": "x", "es": "y"}}, "PRODUCT_INVALID", 400),
        ({"ingredients": {"a": 1}}, "PRODUCT_INVALID", 400),
        ({"ingredients": ["x"]}, "PRODUCT_INVALID", 400),
        ({"ingredients": 5}, "PRODUCT_INVALID", 400),
        ({"price": "100000000"}, "PRICE_INVALID", 422),
        ({"cost": "100000000"}, "COST_INVALID", 422),
        ({"stock": 2**31}, "STOCK_INVALID", 422),
        ({"calories": 2**40}, "STOCK_INVALID", 422),
        (
            {"ingredients": [{"ingredientId": 1, "default": 1, "max": 2, "extraPrice": "1e8"}]},
            "INGREDIENT_RULE_INVALID",
            422,
        ),
        (
            {"ingredients": [{"ingredientId": 2**31, "default": 1, "max": 2, "extraPrice": "1"}]},
            "INGREDIENT_RULE_INVALID",
            422,
        ),
        (
            {
                "translations": {
                    "en": {"name": "n" * 151, "description": ""},
                    "es": {"name": "x", "description": ""},
                }
            },
            "PRODUCT_NAME_REQUIRED",
            422,
        ),
    ],
)
def test_product_payloads_that_would_crash_or_overflow_are_rejected(overrides, code, status):
    with pytest.raises(ValidationError) as caught:
        validate(product(**overrides))
    assert (caught.value.http_status, caught.value.error_code) == (status, code)


def test_product_limits_are_inclusive():
    body = product(price="99999999.99", cost="99999999.99", stock=2**31 - 1)
    assert validate(body)["stock"] == 2**31 - 1
