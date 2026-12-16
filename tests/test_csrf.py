"""CSRF double-submit: cookie-authenticated writes need X-CSRF-Token = the csrf_token cookie."""

import pytest

from backend.app_factory import create_app
from backend.config import load_config
from backend.Controllers import public_controller
from backend.Security import csrf
from backend.Services.account_service import AccountService
from backend.Services.container import build_services
from tests.fakes import FakeGateway, MemoryRepo
from tests.test_request_validation import (  # noqa: F401  (fixtures shared with that module)
    OPEN_NOW,
    MemoryAccounts,
    make_catalog,
    signup,
)


def make_client(**env):
    config = load_config(env)
    repo = make_catalog(MemoryRepo())
    services = build_services(config, repo, repo, gateway=FakeGateway())
    services.checkout._clock = lambda: OPEN_NOW
    services.account = AccountService(MemoryAccounts())
    return create_app(config, services=services).test_client()


@pytest.fixture
def client():
    return make_client()


def sign_up(client):
    response = client.post("/api/auth/signup", json=signup())
    assert response.status_code == 201
    return response


def cookie_of(client, name):
    cookie = client.get_cookie(name)
    return cookie.value if cookie else None


def patch_profile(client, **headers):
    return client.patch("/api/me", json={"preferredTheme": "dark"}, headers=headers)


def test_signing_up_starts_a_session_with_a_readable_csrf_cookie(client):
    response = sign_up(client)
    cookies = response.headers.getlist("Set-Cookie")
    auth = next(c for c in cookies if c.startswith("auth_token="))
    token = next(c for c in cookies if c.startswith("csrf_token="))
    assert "HttpOnly" in auth
    assert "HttpOnly" not in token  # the SPA has to read it
    assert "SameSite=Lax" in token
    assert cookie_of(client, "csrf_token") and len(cookie_of(client, "csrf_token")) >= 32


def test_a_cookie_authenticated_write_without_the_header_is_refused(client):
    sign_up(client)
    response = patch_profile(client)
    assert (response.status_code, response.get_json()["errorCode"]) == (403, "CSRF_FAILED")


def test_a_wrong_header_is_refused_and_the_right_one_is_accepted(client):
    sign_up(client)
    assert patch_profile(client, **{"X-CSRF-Token": "nope"}).status_code == 403
    good = {"X-CSRF-Token": cookie_of(client, "csrf_token")}
    assert patch_profile(client, **good).status_code == 200


def test_a_forged_cookie_pair_without_a_matching_header_still_fails(client):
    sign_up(client)
    client.set_cookie("csrf_token", "attacker-chosen")
    # A foreign page cannot set our cookie, but even if it could, it cannot know the header.
    assert patch_profile(client).status_code == 403


def test_reads_never_need_the_token(client):
    sign_up(client)
    assert client.get("/api/session").status_code == 200
    assert client.get("/api/me/orders").status_code != 403


def test_a_bearer_request_is_not_cookie_authenticated_so_it_needs_no_token(client, auth_header):
    response = client.patch(
        "/api/me", json={"preferredTheme": "dark"}, headers=auth_header(5, "customer")
    )
    assert response.status_code != 403 or response.get_json()["errorCode"] != "CSRF_FAILED"


def test_anonymous_writes_and_session_routes_are_exempt(client):
    quote = client.post("/api/cart/quote", json={"items": []})
    assert quote.get_json().get("errorCode") != "CSRF_FAILED"
    sign_up(client)  # cookie now present: logging in again or out must still work without a header
    assert client.post("/api/auth/logout").status_code == 200
    assert cookie_of(client, "auth_token") is None
    assert cookie_of(client, "csrf_token") is None  # cleared with the session


def test_webhooks_are_never_subject_to_csrf(client):
    sign_up(client)  # even with a session cookie on the browser
    for path in ("/api/payments/webhook", "/api/pey/webhook"):
        response = client.post(path, data=b"{}", content_type="application/json")
        assert (response.get_json() or {}).get("errorCode") != "CSRF_FAILED"


def test_a_session_from_before_the_deploy_gets_its_token_on_the_next_request(client):
    sign_up(client)
    client.delete_cookie("csrf_token")  # an old session: auth cookie, no csrf cookie
    assert cookie_of(client, "csrf_token") is None
    client.get("/api/session")
    assert cookie_of(client, "csrf_token")
    assert (
        patch_profile(client, **{"X-CSRF-Token": cookie_of(client, "csrf_token")}).status_code
        == 200
    )


def test_each_new_session_gets_a_fresh_token(client):
    sign_up(client)
    first = cookie_of(client, "csrf_token")
    other = client.post("/api/auth/signup", json=signup(email="luis@example.com"))
    assert other.status_code == 201  # a second session start (the fake has no password login)
    assert cookie_of(client, "csrf_token") not in (None, first)


def test_responses_without_a_session_set_no_cookie(client):
    response = client.get("/api/menu")
    assert "Set-Cookie" not in response.headers


def test_it_can_be_switched_off_by_config():
    off = make_client(CSRF_ENABLED="0")
    sign_up(off)
    assert patch_profile(off).status_code == 200
    assert cookie_of(off, "csrf_token") is None


def test_the_session_lifetime_matches_the_auth_cookie():
    assert csrf.SESSION_SECONDS == public_controller.SESSION_SECONDS


def test_the_csrf_cookie_can_be_scoped_to_a_parent_domain():
    # SPA on foodstack.example.com, API on api.foodstack.example.com: only a cookie with a Domain
    # attribute is readable by the SPA. The session cookie stays host-only.
    client = make_client(COOKIE_DOMAIN=".foodstack.example.com")
    cookies = sign_up(client).headers.getlist("Set-Cookie")
    token = next(c for c in cookies if c.startswith("csrf_token="))
    auth = next(c for c in cookies if c.startswith("auth_token="))
    assert "Domain=foodstack.example.com" in token
    assert "Domain" not in auth
