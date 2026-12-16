"""Guest checkout: ordering without an account. The order's secret token is the only key to it."""

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.errors import ConflictError, ValidationError
from backend.Services.account_service import AccountService
from backend.Services.admin_service import AdminService
from backend.Services.container import build_services
from backend.Services.payment_service import PaymentService
from tests.fakes import FakeGateway, MemoryRepo, make_catalog
from tests.test_checkout_service import CONTACT, OPEN_NOW, build, order_request
from tests.test_request_validation import (  # noqa: F401  (fixtures shared with that module)
    MemoryAccounts,
    signup,
)

# ---- service ------------------------------------------------------------------------------


@pytest.fixture
def repo():
    return make_catalog(MemoryRepo())


def test_a_guest_order_needs_only_contact_details_and_payment(repo):
    result = build(repo).place_order(order_request((1, 1)), None)
    assert result["orderNumber"].startswith("FS-")
    assert len(result["guestToken"]) >= 32
    order = repo.orders[result["orderId"]]
    assert order.user_id is None and order.guest_token == result["guestToken"]


def test_a_signed_in_order_has_no_guest_token(repo):
    result = build(repo).place_order(order_request((1, 1)), 7)
    assert "guestToken" not in result
    assert repo.orders[result["orderId"]].guest_token is None


def test_every_guest_order_gets_its_own_token(repo):
    service = build(repo)
    first = service.place_order(order_request((1, 1)), None)["guestToken"]
    second = service.place_order(order_request((1, 1)), None)["guestToken"]
    assert first != second


def test_a_guest_still_has_to_leave_contact_details(repo):
    body = order_request((1, 1))
    body["contact"] = {"name": "", "phone": "", "email": "x"}
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(body, None)
    assert caught.value.error_code == "CONTACT_INVALID"


def test_a_guest_delivery_needs_an_address(repo):
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(order_request((1, 1), fulfillmentType="delivery"), None)
    assert caught.value.error_code == "DELIVERY_ADDRESS_REQUIRED"
    ok = build(repo).place_order(
        order_request((1, 1), fulfillmentType="delivery", deliveryAddress="Calle 5 #10"), None
    )
    assert repo.drafts[ok["orderId"]]["delivery_address"] == "Calle 5 #10"


def test_a_guest_card_order_starts_a_payment_and_still_returns_the_token(repo):
    result = build(repo, FakeGateway()).place_order(
        order_request((1, 1), paymentMethod="card"), None
    )
    assert result["clientSecret"] and result["guestToken"]
    assert repo.orders[result["orderId"]].status == "pending_payment"


def test_a_first_order_code_is_refused_to_a_guest_who_already_ordered_with_that_email(repo):
    repo.prior_emails.add(CONTACT["email"])
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(order_request((1, 1), promoCode="FOODSTACK20"), None)
    assert caught.value.error_code == "PROMO_FIRST_ORDER_ONLY"


def test_a_first_order_code_works_for_a_guest_with_a_new_email(repo):
    result = build(repo).place_order(order_request((1, 1), promoCode="FOODSTACK20"), None)
    assert repo.orders[result["orderId"]].promo_code_id is not None


def test_the_store_closing_still_blocks_a_guest(repo):
    from tests.test_checkout_service import CLOSED_NOW

    with pytest.raises(ConflictError) as caught:
        build(repo, now=CLOSED_NOW).place_order(order_request((1, 1)), None)
    assert caught.value.error_code == "STORE_CLOSED"


# ---- cancelling by token ------------------------------------------------------------------


def test_a_guest_can_cancel_with_the_token_and_nobody_else_can(repo):
    gateway = FakeGateway()
    payments = PaymentService(gateway, repo)
    result = build(repo).place_order(order_request((1, 1)), None)
    from backend.errors import AppError

    for wrong in ("nope", "", "x" * 40):
        with pytest.raises(AppError) as caught:
            payments.cancel_order(result["orderId"], "customer", None, None, guest_token=wrong)
        assert caught.value.http_status == 403
    # A missing token with no user id must NOT match an order that has no user either.
    with pytest.raises(AppError):
        payments.cancel_order(result["orderId"], "customer", None, None)
    done = payments.cancel_order(
        result["orderId"], "customer", None, None, guest_token=result["guestToken"]
    )
    assert done["status"] == "cancelled"


def test_a_signed_in_customer_cannot_cancel_a_guest_order(repo):
    from backend.errors import AppError

    payments = PaymentService(FakeGateway(), repo)
    result = build(repo).place_order(order_request((1, 1)), None)
    with pytest.raises(AppError):
        payments.cancel_order(result["orderId"], "customer", 7, None)


# ---- HTTP ---------------------------------------------------------------------------------


class FakeAdminRepo:
    """Just enough of the admin read model for GET /orders/:id, built from the in-memory orders."""

    def __init__(self, repo):
        self._repo = repo

    def order_detail(self, order_id, lang):
        order = self._repo.orders.get(order_id)
        if order is None:
            return None
        return {
            "id": order.id,
            "guestToken": order.guest_token,
            "userId": order.user_id,
            "orderNumber": f"FS-{order.id:04d}",
            "status": order.status,
            "fulfillmentType": "pickup",
            "createdAt": "2026-06-01T20:00:00+00:00",
            "contact": dict(self._repo.drafts[order_id]["contact"]),
            "eta": None,
        }

    def lines_for(self, order_ids, lang):
        return {order_id: [] for order_id in order_ids}

    def prep_max(self, product_id):
        return 10

    def count_status(self, status):
        return 0


def make_client(**env):
    config = load_config(env)
    repo = make_catalog(MemoryRepo())
    services = build_services(config, repo, repo, gateway=FakeGateway())
    services.checkout._clock = lambda: OPEN_NOW
    services.account = AccountService(MemoryAccounts())
    services.admin = AdminService(FakeAdminRepo(repo), repo, services.payments)
    return create_app(config, services=services).test_client()


def post_order(client, **extra):
    return client.post("/api/checkout", json=order_request((1, 1), **extra))


def test_checkout_answers_201_without_signing_in_and_returns_the_token():
    client = make_client()
    response = post_order(client)
    assert response.status_code == 201, response.json
    assert len(response.json["data"]["guestToken"]) >= 32


def test_a_guest_order_is_readable_with_its_token_only():
    client = make_client()
    data = post_order(client).json["data"]
    url = f"/api/orders/{data['orderId']}"
    assert client.get(url).status_code == 401  # nothing presented
    assert client.get(url + "?token=wrong").status_code == 404
    assert client.get(url, headers={"X-Order-Token": "wrong"}).status_code == 404
    by_query = client.get(url + f"?token={data['guestToken']}")
    by_header = client.get(url, headers={"X-Order-Token": data["guestToken"]})
    assert by_query.status_code == by_header.status_code == 200
    detail = by_header.json["data"]
    assert "guestToken" not in detail and "userId" not in detail
    assert detail["contact"]["email"] == CONTACT["email"]


def test_one_guests_token_opens_only_their_own_order():
    client = make_client()
    first = post_order(client).json["data"]
    second = post_order(client).json["data"]
    mine = client.get(
        f"/api/orders/{second['orderId']}", headers={"X-Order-Token": first["guestToken"]}
    )
    assert mine.status_code == 404


def test_a_guest_cancels_over_http_with_the_token():
    client = make_client()
    data = post_order(client).json["data"]
    url = f"/api/orders/{data['orderId']}/cancel"
    assert client.post(url, json={}).status_code == 401
    assert client.post(url, json={}, headers={"X-Order-Token": "wrong"}).status_code == 403
    ok = client.post(url, json={}, headers={"X-Order-Token": data["guestToken"]})
    assert ok.status_code == 200, ok.json
    assert ok.json["data"]["status"] == "cancelled"


def test_a_signed_in_customer_still_checks_out_as_before_and_gets_no_token():
    client = make_client()
    assert client.post("/api/auth/signup", json=signup()).status_code == 201
    response = client.post(
        "/api/checkout",
        json=order_request((1, 1)),
        headers={"X-CSRF-Token": client.get_cookie("csrf_token").value},
    )
    assert response.status_code == 201, response.json
    assert "guestToken" not in response.json["data"]


def test_a_signed_in_customer_cannot_read_a_guest_order_without_the_token():
    guest = make_client()
    data = post_order(guest).json["data"]
    other = make_client()
    assert other.post("/api/auth/signup", json=signup()).status_code == 201
    assert other.get(f"/api/orders/{data['orderId']}").status_code == 404


def test_the_order_token_header_is_allowed_by_cors():
    client = make_client(FRONTEND_ORIGIN="https://foodstack.example.com")
    response = client.options("/api/checkout", headers={"Origin": "https://foodstack.example.com"})
    assert "X-Order-Token" in response.headers["Access-Control-Allow-Headers"]


# ---- optional contact: a pickup needs a name only, a delivery a name and a phone ---------


def test_a_guest_pickup_needs_only_a_name(repo):
    body = order_request((1, 1))
    body["contact"] = {"name": "Ana"}
    result = build(repo).place_order(body, None)
    stored = repo.drafts[result["orderId"]]["contact"]
    assert stored == {"name": "Ana", "phone": None, "email": None}


def test_a_guest_delivery_needs_a_phone_but_not_an_email(repo):
    body = order_request((1, 1), fulfillmentType="delivery", deliveryAddress="Calle 5 #10")
    body["contact"] = {"name": "Ana"}
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(body, None)
    assert caught.value.error_code == "CONTACT_INVALID"
    body["contact"] = {"name": "Ana", "phone": "6641234567"}
    result = build(repo).place_order(body, None)
    assert repo.drafts[result["orderId"]]["contact"]["email"] is None


@pytest.mark.parametrize(
    ("contact", "code"),
    [
        ({"phone": "6641234567"}, "CONTACT_INVALID"),  # the name is still needed
        ({"name": "Ana", "email": "not-an-email"}, "CONTACT_INVALID"),  # given, so checked
        ({"name": "Ana", "phone": "12"}, "PHONE_INVALID"),
    ],
)
def test_what_is_given_is_still_checked(repo, contact, code):
    body = order_request((1, 1))
    body["contact"] = contact
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(body, None)
    assert caught.value.error_code == code


def test_a_first_order_code_needs_an_email_for_a_guest(repo):
    body = order_request((1, 1), promoCode="FOODSTACK20")
    body["contact"] = {"name": "Ana"}
    with pytest.raises(ValidationError) as caught:
        build(repo).place_order(body, None)
    assert caught.value.error_code == "PROMO_FIRST_ORDER_ONLY"
    body["contact"] = {"name": "Ana", "email": "ana-new@example.com"}
    assert build(repo).place_order(body, None)["orderId"]
