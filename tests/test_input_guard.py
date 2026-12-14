"""Input PostgreSQL cannot store is a 4xx, never a 500."""

import pytest

from tests.test_request_validation import api, checkout, code_of, customer, repo  # noqa: F401


def test_a_null_character_in_a_string_is_rejected(api, customer):  # noqa: F811
    body = checkout(notes="hello\x00world")
    assert code_of(api.post("/api/checkout", json=body, headers=customer)) == (
        400,
        "INVALID_CHARACTERS",
    )


def test_a_null_character_in_a_nested_value_or_key_is_rejected(api):  # noqa: F811
    items = [{"productId": 2, "quantity": 1, "ingredients": [], "notes": ["a", {"b": "\x00"}]}]
    assert code_of(api.post("/api/cart/quote", json={"items": items})) == (
        400,
        "INVALID_CHARACTERS",
    )
    assert code_of(api.post("/api/cart/quote", json={"items": [], "bad\x00key": 1})) == (
        400,
        "INVALID_CHARACTERS",
    )


def test_a_null_character_in_the_query_string_is_rejected(api):  # noqa: F811
    assert code_of(api.get("/api/menu?lang=e%00s")) == (400, "INVALID_CHARACTERS")


@pytest.mark.parametrize("value", [2**31, 10**12, -(2**40), 1e30])
def test_numbers_outside_the_32_bit_range_are_rejected(api, value):  # noqa: F811
    items = [{"productId": value, "quantity": 1, "ingredients": []}]
    assert code_of(api.post("/api/cart/quote", json={"items": items})) == (
        422,
        "NUMBER_OUT_OF_RANGE",
    )


def test_numbers_at_the_edge_and_booleans_pass_the_guard(api):  # noqa: F811
    items = [{"productId": 2**31 - 1, "quantity": 1, "ingredients": []}]
    assert code_of(api.post("/api/cart/quote", json={"items": items})) == (
        422,
        "PRODUCT_NOT_FOUND",
    )  # past the guard, into normal validation
    assert api.post("/api/auth/login", json={"remember": True}).status_code != 500


@pytest.mark.parametrize("path", ["/api/orders/99999999999", "/api/products/2147483648"])
def test_a_path_id_above_32_bits_is_a_plain_404(api, path):  # noqa: F811
    response = api.get(path)
    assert response.status_code == 404


def test_a_path_id_at_the_limit_still_reaches_the_route(api, customer):  # noqa: F811
    # The route matched (this fixture has no order service, so it answers 503, not 404).
    assert api.get("/api/orders/2147483647", headers=customer).status_code == 503


@pytest.mark.parametrize("quantity", [0, -1, 100, 10**6, True, 1.5, "2", None, [1]])
def test_quantity_must_be_a_whole_number_between_1_and_99(api, quantity):  # noqa: F811
    items = [{"productId": 2, "quantity": quantity, "ingredients": []}]
    response = api.post("/api/cart/quote", json={"items": items})
    assert code_of(response) == (422, "QUANTITY_INVALID")


def test_quantity_99_is_accepted(api):  # noqa: F811
    items = [{"productId": 2, "quantity": 99, "ingredients": []}]
    assert api.post("/api/cart/quote", json={"items": items}).status_code == 200


def test_the_webhooks_are_not_screened(api):  # noqa: F811
    # They reach their own signature check (503 here: not configured), never our 4xx.
    body = rb'{"x": "\u0000", "n": 99999999999}'
    response = api.post("/api/payments/webhook", data=body, content_type="application/json")
    assert response.get_json().get("errorCode") not in ("INVALID_CHARACTERS", "NUMBER_OUT_OF_RANGE")
