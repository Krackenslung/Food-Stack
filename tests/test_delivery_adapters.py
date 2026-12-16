"""Google Maps and Uber Direct adapters over a fake HTTP object: no network is ever used."""

import hashlib
import hmac
import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest

from backend.Infrastructure.google_maps import GoogleMapsClient
from backend.Infrastructure.uber_direct import UberDirectClient
from backend.Services.delivery_ports import (
    Coordinates,
    CourierRequest,
    GatewayError,
    SignatureError,
)


class FakeResponse:
    def __init__(self, status=200, payload=None, bad_json=False):
        self.status_code = status
        self._payload = payload
        self._bad_json = bad_json

    def json(self):
        if self._bad_json:
            raise ValueError("not json")
        return self._payload


class FakeHttp:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls: list[tuple] = []

    def request(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        response = self.responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response


A, B = Coordinates(32.53, -117.02), Coordinates(32.51, -117.03)


# ---- Google ------------------------------------------------------------------------------------


def test_geocode_reads_the_first_result_and_sends_the_key_as_a_param():
    http = FakeHttp(
        FakeResponse(
            payload={
                "status": "OK",
                "results": [{"geometry": {"location": {"lat": 32.5, "lng": -117.0}}}],
            }
        )
    )
    point = GoogleMapsClient("KEY", http=http).geocode("Av. Revolución 815")
    assert point == Coordinates(32.5, -117.0)
    method, url, kwargs = http.calls[0]
    assert (method, url) == ("GET", "https://maps.googleapis.com/maps/api/geocode/json")
    assert kwargs["params"] == {"address": "Av. Revolución 815", "key": "KEY"}
    assert kwargs["allow_redirects"] is False and kwargs["timeout"] > 0


def test_geocode_zero_results_is_none_and_other_statuses_fail():
    client = GoogleMapsClient(
        "KEY", http=FakeHttp(FakeResponse(payload={"status": "ZERO_RESULTS"}))
    )
    assert client.geocode("nowhere") is None
    for response in (
        FakeResponse(payload={"status": "REQUEST_DENIED"}),
        FakeResponse(500, {"status": "OK"}),
        FakeResponse(bad_json=True),
        FakeResponse(payload={"status": "OK", "results": [{}]}),
        ConnectionError("down"),
    ):
        with pytest.raises(GatewayError) as excinfo:
            GoogleMapsClient("KEY", http=FakeHttp(response)).geocode("x")
        assert "KEY" not in str(excinfo.value)


def test_route_parses_distance_duration_and_first_step():
    http = FakeHttp(
        FakeResponse(
            payload={
                "routes": [
                    {
                        "distanceMeters": 3200,
                        "duration": "845s",
                        "legs": [
                            {
                                "steps": [
                                    {
                                        "distanceMeters": 300,
                                        "navigationInstruction": {"instructions": "Turn left"},
                                    }
                                ]
                            }
                        ],
                    }
                ]
            }
        )
    )
    route = GoogleMapsClient("KEY", "DRIVE", http=http).route(A, B)
    assert (route.distance_m, route.duration_s) == (3200, 845)
    assert (route.first_step_m, route.first_step_text) == (300, "Turn left")
    method, url, kwargs = http.calls[0]
    assert (method, url) == ("POST", "https://routes.googleapis.com/directions/v2:computeRoutes")
    assert kwargs["headers"]["X-Goog-Api-Key"] == "KEY"
    assert "routes.duration" in kwargs["headers"]["X-Goog-FieldMask"]
    assert kwargs["json"]["travelMode"] == "DRIVE"
    assert kwargs["json"]["origin"]["location"]["latLng"] == {
        "latitude": 32.53,
        "longitude": -117.02,
    }


def test_route_with_no_routes_is_none_and_garbage_fails():
    assert GoogleMapsClient("K", http=FakeHttp(FakeResponse(payload={}))).route(A, B) is None
    for payload in ({"routes": [{"distanceMeters": 1}]}, {"routes": [{"duration": "x"}]}):
        with pytest.raises(GatewayError):
            GoogleMapsClient("K", http=FakeHttp(FakeResponse(payload=payload))).route(A, B)


def test_google_needs_a_key():
    with pytest.raises(ValueError):
        GoogleMapsClient("")


# ---- Uber Direct -------------------------------------------------------------------------------

SIGNING_KEY = "signing-key-for-tests"
REQUEST = CourierRequest(
    external_id="FS-0042",
    pickup_name="FoodStack",
    pickup_address="Blvd. Sánchez Taboada 10488",
    pickup_phone="+526641234567",
    dropoff_name="Ana",
    dropoff_address="Av. Revolución 815",
    dropoff_phone="+526645550101",
    items=[("Burger", 2)],
    notes="Ring twice",
)


def uber(http, clock=lambda: 0.0):
    return UberDirectClient("cust", "cid", "secret", SIGNING_KEY, http=http, clock=clock)


def sign(raw: bytes, key: str = SIGNING_KEY) -> str:
    return hmac.new(key.encode(), raw, hashlib.sha256).hexdigest()


def test_create_delivery_authenticates_quotes_and_creates():
    eta = (datetime.now(UTC) + timedelta(minutes=30)).isoformat()
    http = FakeHttp(
        FakeResponse(payload={"access_token": "tok", "expires_in": 3600}),
        FakeResponse(payload={"id": "dqt_1", "fee": 5000}),
        FakeResponse(
            payload={
                "id": "del_9",
                "status": "pending",
                "tracking_url": "https://track.uber.com/x",
                "courier": {"name": "Carlos R"},
                "dropoff_eta": eta,
            }
        ),
    )
    created = uber(http).create_delivery(REQUEST)
    assert (created.ref, created.state, created.courier_name) == ("del_9", "assigned", "Carlos R")
    assert created.tracking_url == "https://track.uber.com/x" and created.eta_minutes in (29, 30)
    auth, quote, delivery = http.calls
    assert auth[1] == "https://auth.uber.com/oauth/v2/token"
    assert auth[2]["data"]["grant_type"] == "client_credentials"
    assert quote[1] == "https://api.uber.com/v1/customers/cust/delivery_quotes"
    assert quote[2]["headers"]["Authorization"] == "Bearer tok"
    body = delivery[2]["json"]
    assert delivery[1] == "https://api.uber.com/v1/customers/cust/deliveries"
    assert body["quote_id"] == "dqt_1" and body["external_id"] == "FS-0042"
    assert body["manifest_items"] == [{"name": "Burger", "quantity": 2, "size": "small"}]
    assert body["dropoff_phone_number"] == "+526645550101"
    assert "idempotency_key" not in body  # none given: nothing is sent


def test_create_delivery_sends_the_idempotency_key():
    http = FakeHttp(
        FakeResponse(payload={"access_token": "tok", "expires_in": 3600}),
        FakeResponse(payload={"id": "dqt_1"}),
        FakeResponse(payload={"id": "del_9", "status": "pending"}),
    )
    request = replace(REQUEST, idempotency_key="foodstack-delivery-12")
    uber(http).create_delivery(request)
    body = http.calls[2][2]["json"]
    assert body["idempotency_key"] == "foodstack-delivery-12" and body["external_id"] == "FS-0042"


def test_the_token_is_reused_until_it_expires():
    now = [0.0]
    http = FakeHttp(
        FakeResponse(payload={"access_token": "t1", "expires_in": 120}),
        FakeResponse(payload={"id": "q1"}),
        FakeResponse(payload={"id": "d1", "status": "pending"}),
        FakeResponse(payload={"id": "q2"}),
        FakeResponse(payload={"id": "d2", "status": "pending"}),
        FakeResponse(payload={"access_token": "t2", "expires_in": 120}),
        FakeResponse(payload={"id": "q3"}),
        FakeResponse(payload={"id": "d3", "status": "pending"}),
    )
    client = uber(http, clock=lambda: now[0])
    client.create_delivery(REQUEST)
    client.create_delivery(REQUEST)
    assert sum(1 for c in http.calls if "oauth" in c[1]) == 1
    now[0] = 1000
    client.create_delivery(REQUEST)
    assert sum(1 for c in http.calls if "oauth" in c[1]) == 2


def test_uber_failures_never_leak_secrets():
    for responses in (
        [FakeResponse(401, {"error": "bad"})],
        [FakeResponse(payload={"access_token": "t", "expires_in": 60}), FakeResponse(400, {})],
        [FakeResponse(payload={"access_token": "t", "expires_in": 60}), FakeResponse(payload={})],
        [
            FakeResponse(payload={"access_token": "t", "expires_in": 60}),
            FakeResponse(payload={"id": "q"}),
            FakeResponse(payload={"status": "pending"}),
        ],
        [ConnectionError("down")],
    ):
        with pytest.raises(GatewayError) as excinfo:
            uber(FakeHttp(*responses)).create_delivery(REQUEST)
        assert "secret" not in str(excinfo.value) and "tok" not in str(excinfo.value)


def event_body(status="pickup_complete", delivery_id="del_9", **extra) -> bytes:
    return json.dumps(
        {"kind": "event.delivery_status", "delivery_id": delivery_id, "status": status, **extra}
    ).encode()


def test_webhook_signature_valid_maps_the_state():
    raw = event_body("pickup_complete", courier={"name": "Carlos R"}, tracking_url="https://t/x")
    for header in ("X-Postmates-Signature", "X-Uber-Signature"):
        event = uber(FakeHttp()).parse_webhook(raw, {header: sign(raw)})
        assert (event.ref, event.state, event.courier_name) == ("del_9", "picked_up", "Carlos R")
        assert event.tracking_url == "https://t/x"
    nested = json.dumps({"data": {"id": "del_1", "status": "delivered"}}).encode()
    event = uber(FakeHttp()).parse_webhook(nested, {"X-Postmates-Signature": sign(nested)})
    assert (event.ref, event.state) == ("del_1", "delivered")


def test_webhook_event_id_is_the_top_level_id_and_optional():
    raw = event_body("pickup_complete", id="evt_77")
    event = uber(FakeHttp()).parse_webhook(raw, {"X-Postmates-Signature": sign(raw)})
    assert event.event_id == "evt_77" and event.ref == "del_9"
    plain = event_body("pickup_complete")
    event = uber(FakeHttp()).parse_webhook(plain, {"X-Postmates-Signature": sign(plain)})
    assert event.event_id is None


@pytest.mark.parametrize(
    "status,state",
    [
        ("pending", "assigned"),
        ("pickup", "assigned"),
        ("dropoff", "picked_up"),
        ("delivered", "delivered"),
        ("canceled", "cancelled"),
        ("returned", "failed"),
    ],
)
def test_every_uber_status_maps(status, state):
    raw = event_body(status)
    assert uber(FakeHttp()).parse_webhook(raw, {"X-Postmates-Signature": sign(raw)}).state == state


def test_webhook_signature_invalid_missing_or_wrong_key():
    raw = event_body()
    client = uber(FakeHttp())
    for headers in (
        {},
        {"X-Postmates-Signature": ""},
        {"X-Postmates-Signature": "deadbeef"},
        {"X-Postmates-Signature": sign(raw, "another-key")},
        {"X-Postmates-Signature": sign(raw + b" ")},  # body altered after signing
    ):
        with pytest.raises(SignatureError):
            client.parse_webhook(raw, headers)


def test_a_replayed_webhook_verifies_again_and_unusable_bodies_return_none():
    raw = event_body()
    client = uber(FakeHttp())
    headers = {"X-Postmates-Signature": sign(raw)}
    assert client.parse_webhook(raw, headers) == client.parse_webhook(raw, headers)
    for body in (
        b"not json",
        b"[]",
        event_body("mystery"),
        json.dumps({"status": "pickup"}).encode(),
    ):
        assert client.parse_webhook(body, {"X-Postmates-Signature": sign(body)}) is None


def test_uber_needs_every_credential():
    with pytest.raises(ValueError):
        UberDirectClient("c", "i", "", "k")
