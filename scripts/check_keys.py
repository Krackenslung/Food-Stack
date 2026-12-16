"""Says which keys are set. Never prints a value."""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACK, FRONT = ROOT / ".env", ROOT / "frontend" / ".env"
STRIPE = "Stripe (test)"
CLIENT_ID = r"[\w-]+\.apps\.googleusercontent\.com"
# group, file, variable, expected format, needed now
KEYS = [
    ("Base", BACK, "DATABASE_URL", r"postgres(ql)?://(?!user:password@).+", True),
    ("Base", BACK, "JWT_SECRET_KEY", r".{32,}", True),
    ("Base", BACK, "FLASK_SECRET_KEY", r".{32,}", True),
    ("pey", BACK, "PEY_API_KEY", r"[!-~]+", True),
    ("pey", BACK, "PEY_WEBHOOK_SECRET", r"(whsec_)?[A-Za-z0-9+/=]+", True),
    (STRIPE, FRONT, "VITE_STRIPE_PUBLISHABLE_KEY", r"pk_test_\w+", True),
    (STRIPE, BACK, "STRIPE_SECRET_KEY", r"(sk|rk)_test_\w+", True),
    (STRIPE, BACK, "STRIPE_WEBHOOK_SECRET", r"whsec_\w+", True),
    ("Google sign-in", BACK, "GOOGLE_CLIENT_ID", CLIENT_ID, True),
    ("Google sign-in", FRONT, "VITE_GOOGLE_CLIENT_ID", CLIENT_ID, True),
    ("Google Maps", BACK, "GOOGLE_MAPS_API_KEY", r"\S{20,}", False),
    ("Uber Direct", BACK, "UBER_DIRECT_CUSTOMER_ID", r"\S+", False),
    ("Uber Direct", BACK, "UBER_DIRECT_CLIENT_ID", r"\S+", False),
    ("Uber Direct", BACK, "UBER_DIRECT_CLIENT_SECRET", r"\S+", False),
    ("Uber Direct", BACK, "UBER_DIRECT_WEBHOOK_SIGNING_KEY", r"\S+", False),
    ("Tap to Pay", BACK, "STRIPE_TERMINAL_LOCATION_ID", r"tml_\w+", False),
]


def load(path):
    values = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            name, sep, value = line.strip().partition("=")
            if sep and not name.startswith("#"):
                values[name.strip()] = value.split(" #")[0].strip().strip("\"'")
    return values


def main():
    files = {path: load(path) for path in (BACK, FRONT)}
    pending = 0
    for group, path, name, pattern, now in KEYS:
        value = files[path].get(name, "")
        if not value:
            state = "missing" if now else "later"
        else:
            state = "ok" if re.fullmatch(pattern, value) else "wrong format"
        pending += now and state != "ok"
        print(f"{state:<13}{group:<16}{name}  ({path.relative_to(ROOT).as_posix()})")
    ids = {files[BACK].get("GOOGLE_CLIENT_ID"), files[FRONT].get("VITE_GOOGLE_CLIENT_ID")}
    if len(ids) == 2 and all(ids):
        pending += 1
        print("wrong format Google sign-in  the two client ids must be equal")
    print(f"\n{pending} needed now")
    return 1 if pending else 0


if __name__ == "__main__":
    sys.exit(main())
