"""Google Geocoding and Routes adapter for delivery dispatch.

Network access goes through an injectable ``http`` object (``request(method, url, **kw)``
returning an object with ``status_code`` and ``json()``), so tests use a fake and nothing here
calls Google on import or construction. The API key is never logged or put in an error message.
"""

import re

import requests

from backend.Services.delivery_ports import Coordinates, GatewayError, RouteInfo

GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json"
ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
ROUTES_FIELDS = (
    "routes.duration,routes.distanceMeters,"
    "routes.legs.steps.distanceMeters,routes.legs.steps.navigationInstruction"
)
TIMEOUT_SECONDS = 8
_DURATION = re.compile(r"^(\d+)(?:\.\d+)?s$")


class GoogleMapsClient:
    def __init__(self, api_key: str, travel_mode: str = "TWO_WHEELER", http=None):
        if not api_key:
            raise ValueError("GOOGLE_MAPS_API_KEY is required.")
        self._key = api_key
        self._mode = travel_mode
        self._http = http or requests.Session()

    def _call(self, method: str, url: str, **kwargs) -> dict:
        try:
            response = self._http.request(
                method, url, timeout=TIMEOUT_SECONDS, allow_redirects=False, **kwargs
            )
            payload = response.json()
        except Exception:  # network, TLS, timeout or a body that is not JSON
            raise GatewayError("Google Maps request failed.") from None
        if response.status_code != 200 or not isinstance(payload, dict):
            raise GatewayError(f"Google Maps answered HTTP {response.status_code}.")
        return payload

    def geocode(self, address: str) -> Coordinates | None:
        payload = self._call("GET", GEOCODE_URL, params={"address": address, "key": self._key})
        status = payload.get("status")
        if status == "ZERO_RESULTS":
            return None
        if status != "OK":
            raise GatewayError(f"Google Geocoding status {status}.")
        try:
            location = payload["results"][0]["geometry"]["location"]
            return Coordinates(float(location["lat"]), float(location["lng"]))
        except (KeyError, IndexError, TypeError, ValueError):
            raise GatewayError("Unexpected Geocoding answer.") from None

    def route(self, origin: Coordinates, destination: Coordinates) -> RouteInfo | None:
        def waypoint(point: Coordinates) -> dict:
            return {"location": {"latLng": {"latitude": point.lat, "longitude": point.lng}}}

        payload = self._call(
            "POST",
            ROUTES_URL,
            headers={"X-Goog-Api-Key": self._key, "X-Goog-FieldMask": ROUTES_FIELDS},
            json={
                "origin": waypoint(origin),
                "destination": waypoint(destination),
                "travelMode": self._mode,
            },
        )
        routes = payload.get("routes")
        if not routes:
            return None
        try:
            route = routes[0]
            match = _DURATION.match(str(route["duration"]))
            if match is None:
                raise ValueError
            step_m, step_text = None, ""
            steps = (route.get("legs") or [{}])[0].get("steps") or []
            if steps:
                step_m = int(steps[0].get("distanceMeters", 0))
                step_text = str(
                    (steps[0].get("navigationInstruction") or {}).get("instructions") or ""
                )[:200]
            return RouteInfo(
                distance_m=int(route["distanceMeters"]),
                duration_s=int(match.group(1)),
                first_step_m=step_m,
                first_step_text=step_text,
            )
        except (KeyError, TypeError, ValueError, IndexError):
            raise GatewayError("Unexpected Routes answer.") from None
