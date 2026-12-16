"""Environment-driven configuration, validated once at startup."""

import base64
import binascii
import os
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation

from dotenv import load_dotenv

from backend.store_hours import HoursError, parse_hours

load_dotenv()

REQUIRED_IN_PRODUCTION = (
    "DATABASE_URL",
    "JWT_SECRET_KEY",
    "FLASK_SECRET_KEY",
)


class ConfigError(RuntimeError):
    """Raised at startup when the environment is incomplete or malformed."""


def _decimal(env, name, default):
    raw = env.get(name)
    if raw is None or str(raw).strip() == "":
        return Decimal(default)
    try:
        value = Decimal(str(raw).strip())
    except InvalidOperation as exc:
        raise ConfigError(f"{name} must be a number, got {raw!r}.") from exc
    if value < 0:
        raise ConfigError(f"{name} must not be negative, got {raw!r}.")
    return value


def _positive_int(env, name, default):
    raw = _text(env, name, str(default))
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be a whole number, got {raw!r}.") from exc
    if value < 1:
        raise ConfigError(f"{name} must be at least 1, got {raw!r}.")
    return value


def _hops(env):
    raw = _text(env, "TRUSTED_PROXY_HOPS", "0")
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigError(f"TRUSTED_PROXY_HOPS must be a whole number, got {raw!r}.") from exc
    if value < 0 or value > 5:
        raise ConfigError(f"TRUSTED_PROXY_HOPS must be between 0 and 5, got {raw!r}.")
    return value


def _text(env, name, default=""):
    return (env.get(name) or default).strip()


@dataclass(frozen=True)
class Config:
    app_env: str
    flask_secret_key: str
    frontend_origin: str
    # Business rules (see CLAUDE.md "Business rules"); override through env.
    tax_rate: Decimal
    service_fee: Decimal
    delivery_fee: Decimal
    currency: str
    store_name: str
    store_address: str
    store_timezone: str
    store_hours: str
    stripe_secret_key: str
    stripe_webhook_secret: str
    google_client_id: str
    # Customer segments (admin Customers screen); override through env.
    vip_min_spend: Decimal = Decimal("200")
    customer_new_days: int = 30
    customer_inactive_days: int = 60
    pey_enabled: bool = False
    pey_api_base_url: str = "https://api.pey.mx"
    pey_api_key: str = field(default="", repr=False)
    pey_webhook_secret: str = field(default="", repr=False)
    pey_bank_account_id: str | None = None
    #: Hackathon demo: when set, every CoDi charge is exactly this amount (PEY_DEMO_AMOUNT).
    pey_demo_amount: Decimal | None = None
    # Stripe Tap to Pay (F-09). Off by default; MXN orders only (see Services/tap_to_pay_service).
    stripe_tap_to_pay_enabled: bool = False
    stripe_terminal_location_id: str = ""
    # Delivery dispatch (Phase 12). Off by default; see docs/phase-12.md.
    delivery_dispatch_enabled: bool = False
    google_maps_api_key: str = field(default="", repr=False)
    store_lat: float | None = None
    store_lng: float | None = None
    store_phone: str = ""
    delivery_travel_mode: str = "TWO_WHEELER"
    delivery_rider_max_pickup_minutes: int = 15
    delivery_rider_location_max_age_seconds: int = 120
    uber_direct_customer_id: str = ""
    uber_direct_client_id: str = ""
    uber_direct_client_secret: str = field(default="", repr=False)
    uber_direct_webhook_signing_key: str = field(default="", repr=False)
    # In-memory, per-process rate limits (see backend/Security/rate_limit.py).
    rate_limit_enabled: bool = True
    rate_limit_auth_per_minute: int = 20
    rate_limit_checkout_per_minute: int = 10
    rate_limit_tap_per_minute: int = 60
    rate_limit_display_pair_per_minute: int = 10
    # Reverse proxies whose X-Forwarded-For we trust (0 = none; see Security/proxy.py).
    trusted_proxy_hops: int = 0
    # Table QR codes (F-06): the domain printed in the QR (default: FRONTEND_ORIGIN) and the limits
    # on unpaid table orders that curb fake orders.
    table_qr_base_url: str = ""
    table_max_unpaid_per_table: int = 3
    table_max_unpaid_per_phone: int = 3
    table_unpaid_window_minutes: int = 60
    # CSRF double-submit on cookie-authenticated writes (see Security/csrf.py).
    csrf_enabled: bool = True
    # Domain attribute of the readable csrf_token cookie. Empty = host-only (same origin). Set it
    # when the SPA and the API are on sibling hosts (SPA on foodstack.example.com, API on
    # api.foodstack.example.com): the SPA can only read a cookie scoped to a parent domain.
    cookie_domain: str = ""
    # Admin PIN that leaves kiosk mode (F-03). Empty = the feature is off (503).
    kiosk_exit_pin: str = field(default="", repr=False)

    @property
    def is_production(self):
        return self.app_env == "production"

    @property
    def payments_enabled(self):
        """Card payments need both keys: without the webhook secret nothing could ever confirm."""
        return bool(self.stripe_secret_key and self.stripe_webhook_secret)

    @property
    def uber_direct_enabled(self):
        return bool(
            self.delivery_dispatch_enabled
            and self.uber_direct_customer_id
            and self.uber_direct_client_id
            and self.uber_direct_client_secret
            and self.uber_direct_webhook_signing_key
        )


def _demo_amount(env):
    raw = _text(env, "PEY_DEMO_AMOUNT")
    if not raw:
        return None
    try:
        amount = Decimal(raw)
        exact = amount.quantize(Decimal("0.01"))
    except InvalidOperation:
        raise ConfigError("PEY_DEMO_AMOUNT must be an amount such as 0.01.") from None
    if not amount.is_finite() or exact != amount or exact < Decimal("0.01"):
        # Never 0: a zero-amount CoDi QR lets the payer type any amount.
        raise ConfigError("PEY_DEMO_AMOUNT must be at least 0.01 with two decimals.")
    return exact


def _pey_config(env):
    enabled = _text(env, "PEY_ENABLED", "0")
    if enabled not in {"0", "1"}:
        raise ConfigError("PEY_ENABLED must be 0 or 1.")
    if enabled == "0":
        return {}

    base_url = _text(env, "PEY_API_BASE_URL", "https://api.pey.mx").rstrip("/")
    api_key = _text(env, "PEY_API_KEY")
    secret = _text(env, "PEY_WEBHOOK_SECRET")
    bank_id = _text(env, "PEY_BANK_ACCOUNT_ID")
    if base_url != "https://api.pey.mx":
        raise ConfigError("PEY_API_BASE_URL must be the documented Pey origin.")
    if not re.fullmatch(r"[!-~]{1,4096}", api_key) or not secret:
        raise ConfigError("PEY_API_KEY and PEY_WEBHOOK_SECRET are required.")
    try:
        encoded = secret.removeprefix("whsec_")
        decoded = base64.b64decode(encoded + "=" * (-len(encoded) % 4), validate=True)
        if not decoded:
            raise ValueError
    except (ValueError, binascii.Error):
        raise ConfigError("PEY_WEBHOOK_SECRET must be a Standard Webhooks secret.") from None
    if bank_id and not re.fullmatch(r"[0-7][0-9A-HJKMNP-TV-Z]{25}", bank_id, re.IGNORECASE):
        raise ConfigError("PEY_BANK_ACCOUNT_ID must be a Pey ULID.")
    return {
        "pey_enabled": True,
        "pey_api_base_url": base_url,
        "pey_api_key": api_key,
        "pey_webhook_secret": secret,
        "pey_bank_account_id": bank_id or None,
        "pey_demo_amount": _demo_amount(env),
    }


def _tap_to_pay_config(env):
    enabled = _text(env, "STRIPE_TAP_TO_PAY_ENABLED", "0")
    if enabled not in {"0", "1"}:
        raise ConfigError("STRIPE_TAP_TO_PAY_ENABLED must be 0 or 1.")
    if enabled == "0":
        return {}
    location = _text(env, "STRIPE_TERMINAL_LOCATION_ID")
    if not re.fullmatch(r"tml_\w+", location):
        raise ConfigError("STRIPE_TERMINAL_LOCATION_ID (tml_...) is required for Tap to Pay.")
    if not (_text(env, "STRIPE_SECRET_KEY") and _text(env, "STRIPE_WEBHOOK_SECRET")):
        raise ConfigError("Tap to Pay needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.")
    return {"stripe_tap_to_pay_enabled": True, "stripe_terminal_location_id": location}


TRAVEL_MODES = ("DRIVE", "TWO_WHEELER", "BICYCLE", "WALK")
UBER_DIRECT_VARS = (
    "UBER_DIRECT_CUSTOMER_ID",
    "UBER_DIRECT_CLIENT_ID",
    "UBER_DIRECT_CLIENT_SECRET",
    "UBER_DIRECT_WEBHOOK_SIGNING_KEY",
)


def _coordinate(env, name, limit):
    raw = _text(env, name)
    if not raw:
        return None
    try:
        value = float(raw)
    except ValueError:
        raise ConfigError(f"{name} must be a number, got {raw!r}.") from None
    if not -limit <= value <= limit:
        raise ConfigError(f"{name} is out of range, got {raw!r}.")
    return value


def _delivery_config(env, app_env):
    """Delivery dispatch settings. Nothing is read (or validated) while the flag is 0."""
    enabled = _text(env, "DELIVERY_DISPATCH_ENABLED", "0")
    if enabled not in {"0", "1"}:
        raise ConfigError("DELIVERY_DISPATCH_ENABLED must be 0 or 1.")
    if enabled == "0":
        return {}

    mode = _text(env, "DELIVERY_TRAVEL_MODE", "TWO_WHEELER").upper()
    if mode not in TRAVEL_MODES:
        raise ConfigError("DELIVERY_TRAVEL_MODE must be one of " + ", ".join(TRAVEL_MODES) + ".")
    lat = _coordinate(env, "STORE_LAT", 90)
    lng = _coordinate(env, "STORE_LNG", 180)
    if (lat is None) != (lng is None):
        raise ConfigError("STORE_LAT and STORE_LNG must be set together.")
    uber_set = [name for name in UBER_DIRECT_VARS if _text(env, name)]
    if uber_set and len(uber_set) != len(UBER_DIRECT_VARS):
        raise ConfigError("Uber Direct needs all of " + ", ".join(UBER_DIRECT_VARS) + ".")
    maps_key = _text(env, "GOOGLE_MAPS_API_KEY")
    store_phone = _text(env, "STORE_PHONE")
    if uber_set and not store_phone:
        raise ConfigError("STORE_PHONE is required when Uber Direct is configured.")
    if app_env == "production":
        missing = [
            name
            for name, value in (
                ("GOOGLE_MAPS_API_KEY", maps_key),
                ("STORE_LAT", lat),
                ("STORE_LNG", lng),
            )
            if value in ("", None)
        ]
        if missing:
            raise ConfigError(
                "Delivery dispatch is enabled but these are missing: " + ", ".join(missing)
            )
    return {
        "delivery_dispatch_enabled": True,
        "google_maps_api_key": maps_key,
        "store_lat": lat,
        "store_lng": lng,
        "store_phone": store_phone,
        "delivery_travel_mode": mode,
        "delivery_rider_max_pickup_minutes": _positive_int(
            env, "DELIVERY_RIDER_MAX_PICKUP_MINUTES", 15
        ),
        "delivery_rider_location_max_age_seconds": _positive_int(
            env, "DELIVERY_RIDER_LOCATION_MAX_AGE_SECONDS", 120
        ),
        "uber_direct_customer_id": _text(env, "UBER_DIRECT_CUSTOMER_ID"),
        "uber_direct_client_id": _text(env, "UBER_DIRECT_CLIENT_ID"),
        "uber_direct_client_secret": _text(env, "UBER_DIRECT_CLIENT_SECRET"),
        "uber_direct_webhook_signing_key": _text(env, "UBER_DIRECT_WEBHOOK_SIGNING_KEY"),
    }


def load_config(env=None):
    """Build a Config from ``env`` (defaults to os.environ), failing fast on problems."""
    env = os.environ if env is None else env

    app_env = _text(env, "APP_ENV", "development").lower()
    if app_env not in ("development", "production"):
        raise ConfigError(f"APP_ENV must be development or production, got {app_env!r}.")

    if app_env == "production":
        missing = [name for name in REQUIRED_IN_PRODUCTION if not _text(env, name)]
        if missing:
            raise ConfigError(
                "Missing required environment variable(s) for production: " + ", ".join(missing)
            )

    if _text(env, "STRIPE_SECRET_KEY") and not _text(env, "STRIPE_WEBHOOK_SECRET"):
        raise ConfigError("STRIPE_WEBHOOK_SECRET is required when STRIPE_SECRET_KEY is set.")

    tax_rate = _decimal(env, "TAX_RATE", "0.08")
    if tax_rate > 1:
        raise ConfigError("TAX_RATE is a fraction (0.08 = 8%), got a value above 1.")

    store_hours = _text(env, "STORE_HOURS", "mon-sun 11:00-23:00")
    store_timezone = _text(env, "STORE_TIMEZONE", "America/Tijuana")
    try:
        parse_hours(store_hours, store_timezone)
    except HoursError as exc:
        raise ConfigError(str(exc)) from exc

    return Config(
        app_env=app_env,
        flask_secret_key=_text(env, "FLASK_SECRET_KEY", "dev-secret-key"),
        frontend_origin=_text(env, "FRONTEND_ORIGIN").rstrip("/"),
        tax_rate=tax_rate,
        service_fee=_decimal(env, "SERVICE_FEE", "1.50"),
        delivery_fee=_decimal(env, "DELIVERY_FEE", "2.99"),
        currency=_text(env, "CURRENCY", _text(env, "STRIPE_CURRENCY", "usd")).upper(),
        store_name=_text(env, "STORE_NAME", "FoodStack"),
        store_address=_text(env, "STORE_ADDRESS"),
        store_timezone=store_timezone,
        store_hours=store_hours,
        stripe_secret_key=_text(env, "STRIPE_SECRET_KEY"),
        stripe_webhook_secret=_text(env, "STRIPE_WEBHOOK_SECRET"),
        google_client_id=_text(env, "GOOGLE_CLIENT_ID"),
        vip_min_spend=_decimal(env, "VIP_MIN_SPEND", "200"),
        customer_new_days=int(_decimal(env, "CUSTOMER_NEW_DAYS", "30")),
        customer_inactive_days=int(_decimal(env, "CUSTOMER_INACTIVE_DAYS", "60")),
        rate_limit_enabled=_text(env, "RATE_LIMIT_ENABLED", "1") != "0",
        rate_limit_auth_per_minute=_positive_int(env, "RATE_LIMIT_AUTH_PER_MINUTE", 20),
        rate_limit_checkout_per_minute=_positive_int(env, "RATE_LIMIT_CHECKOUT_PER_MINUTE", 10),
        rate_limit_tap_per_minute=_positive_int(env, "RATE_LIMIT_TAP_PER_MINUTE", 60),
        rate_limit_display_pair_per_minute=_positive_int(
            env, "RATE_LIMIT_DISPLAY_PAIR_PER_MINUTE", 10
        ),
        trusted_proxy_hops=_hops(env),
        table_qr_base_url=(_text(env, "TABLE_QR_BASE_URL") or _text(env, "FRONTEND_ORIGIN")).rstrip(
            "/"
        ),
        table_max_unpaid_per_table=_positive_int(env, "TABLE_MAX_UNPAID_PER_TABLE", 3),
        table_max_unpaid_per_phone=_positive_int(env, "TABLE_MAX_UNPAID_PER_PHONE", 3),
        table_unpaid_window_minutes=_positive_int(env, "TABLE_UNPAID_WINDOW_MINUTES", 60),
        csrf_enabled=_text(env, "CSRF_ENABLED", "1") != "0",
        cookie_domain=_text(env, "COOKIE_DOMAIN").lstrip("."),
        kiosk_exit_pin=_text(env, "KIOSK_EXIT_PIN"),
        **_pey_config(env),
        **_tap_to_pay_config(env),
        **_delivery_config(env, app_env),
    )
