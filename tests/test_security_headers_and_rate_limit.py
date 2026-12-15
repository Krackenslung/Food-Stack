"""Security headers on every response and the in-memory rate limiter."""

import pytest

from backend.app_factory import create_app
from backend.config import ConfigError, load_config
from backend.Security.rate_limit import SlidingWindowLimiter
from backend.Services.container import build_services
from tests.fakes import FakeGateway, MemoryRepo, make_catalog


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def headers_ok(response):
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
    assert response.headers["X-Frame-Options"] == "DENY"
    policy = response.headers["Content-Security-Policy-Report-Only"]
    for source in ("'self'", "https://js.stripe.com", "https://accounts.google.com"):
        assert source in policy
    assert "Content-Security-Policy" not in response.headers  # report-only, never enforcing


def test_api_responses_carry_the_security_headers(client):
    headers_ok(client.get("/api/test"))
    headers_ok(client.get("/api/nope"))  # error envelopes too


def test_the_spa_index_carries_the_security_headers(config, tmp_path):
    (tmp_path / "index.html").write_text("<!doctype html><title>x</title>")
    client = create_app(config, frontend_dir=tmp_path).test_client()
    for path in ("/", "/menu"):
        response = client.get(path)
        assert response.status_code == 200
        headers_ok(response)


# ---- limiter -----------------------------------------------------------------------------


def test_the_window_slides_and_clients_and_groups_are_separate():
    clock = Clock()
    limiter = SlidingWindowLimiter(clock=clock)
    assert [limiter.allow("auth", "1.1.1.1", 2) for _ in range(3)] == [True, True, False]
    assert limiter.allow("auth", "2.2.2.2", 2)
    assert limiter.allow("checkout", "1.1.1.1", 2)
    clock.now += 30
    assert not limiter.allow("auth", "1.1.1.1", 2)  # a rejected call does not extend the window
    clock.now += 31
    assert limiter.allow("auth", "1.1.1.1", 2)


def limited_client(auth=2, checkout=2, enabled=True):
    config = load_config(
        {
            "RATE_LIMIT_AUTH_PER_MINUTE": str(auth),
            "RATE_LIMIT_CHECKOUT_PER_MINUTE": str(checkout),
            "RATE_LIMIT_ENABLED": "1" if enabled else "0",
        }
    )
    clock = Clock()
    repo = make_catalog(MemoryRepo())
    services = build_services(config, repo, repo, gateway=FakeGateway())
    app = create_app(config, services=services, rate_limiter=SlidingWindowLimiter(clock=clock))
    return app.test_client(), clock


def test_auth_routes_answer_429_in_the_normal_envelope_then_recover():
    client, clock = limited_client(auth=2)
    for _ in range(2):
        assert client.post("/api/auth/google", json={}).status_code == 503  # served (not wired)
    blocked = client.post("/api/auth/login", json={})  # same "auth" group
    assert blocked.status_code == 429
    body = blocked.get_json()
    assert (body["status"], body["errorCode"]) == (1, "RATE_LIMITED") and body["errorMessage"]
    assert blocked.headers["X-Content-Type-Options"] == "nosniff"
    clock.now += 61
    assert client.post("/api/auth/google", json={}).status_code == 503


def test_checkout_is_limited_per_client_address():
    client, _ = limited_client(checkout=1)
    # Checkout is open to guests, so an empty body is a 4xx validation error, not a 401.
    assert client.post("/api/checkout", json={}).status_code in (400, 422)
    assert client.post("/api/checkout", json={}).status_code == 429
    other = client.post("/api/checkout", json={}, environ_overrides={"REMOTE_ADDR": "10.9.9.9"})
    assert other.status_code in (400, 422)


def test_forwarded_for_cannot_dodge_the_limit():
    client, _ = limited_client(checkout=1)
    client.post("/api/checkout", json={}, headers={"X-Forwarded-For": "1.1.1.1"})
    again = client.post("/api/checkout", json={}, headers={"X-Forwarded-For": "2.2.2.2"})
    assert again.status_code == 429


def test_webhooks_and_other_routes_are_never_limited():
    client, _ = limited_client(auth=1, checkout=1)
    for path in ("/api/payments/webhook", "/api/pey/webhook", "/api/cart/quote", "/api/test"):
        codes = {client.post(path, json={}).status_code for _ in range(5)}
        assert 429 not in codes, path


def test_the_limiter_can_be_turned_off():
    client, _ = limited_client(auth=1, checkout=1, enabled=False)
    codes = {client.post("/api/auth/login", json={}).status_code for _ in range(5)}
    assert 429 not in codes


def test_rate_limit_settings_are_validated():
    with pytest.raises(ConfigError):
        load_config({"RATE_LIMIT_AUTH_PER_MINUTE": "0"})
    with pytest.raises(ConfigError):
        load_config({"RATE_LIMIT_CHECKOUT_PER_MINUTE": "many"})
    config = load_config({})
    assert (config.rate_limit_enabled, config.rate_limit_auth_per_minute) == (True, 20)
    assert config.rate_limit_checkout_per_minute == 10
