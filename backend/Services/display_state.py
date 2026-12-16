"""What a register may show on its customer display (F-02). The register (a browser) publishes a
state; this module keeps only an allow-list of fields and caps their sizes, so a compromised or
buggy POS can never push a phone number, an email, an address or a kitchen note to a public
screen. The display never computes money: it shows the strings the POS got from the server quote."""

import re

from backend.errors import ValidationError

STEPS = ("welcome", "order", "card", "pey", "paid")
MAX_LINES = 60
MAX_TEXT = 80
MAX_QR_SVG = 20000

_MONEY = re.compile(r"^-?\d{1,10}(\.\d{1,2})?$")
_NUMBER = re.compile(r"^[A-Za-z0-9-]{1,20}$")
_CURRENCY = re.compile(r"^[A-Za-z]{3}$")
_IMAGE = re.compile(r"^(/(?!/)|https://)[^\s\"'<>]{1,200}$")
_RECEIPT = re.compile(r"^(https?://[^/\s]{1,100})?/r/[A-Za-z0-9_-]{16,64}$")
_PHONE_LIKE = re.compile(r"\d.*\d.*\d.*\d.*\d.*\d.*\d")  # seven digits, in any spacing
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


def invalid(field: str) -> ValidationError:
    return ValidationError(f"{field} is invalid.", error_code="DISPLAY_STATE_INVALID")


def _text(value, field: str, *, limit: int = MAX_TEXT) -> str:
    if not isinstance(value, str):
        raise invalid(field)
    cleaned = _CONTROL.sub(" ", value).strip()
    if len(cleaned) > limit or "@" in cleaned or _PHONE_LIKE.search(cleaned):
        raise invalid(field)  # an email or a phone number has no place on this screen
    return cleaned


def _money(value, field: str) -> str:
    if not isinstance(value, str) or not _MONEY.match(value.strip()):
        raise invalid(field)
    return value.strip()


def first_name(value) -> str | None:
    """The first word only, and nothing that looks like contact data."""
    if not isinstance(value, str):
        return None
    words = _CONTROL.sub(" ", value).split()
    if not words:
        return None
    word = words[0][:40]
    if "@" in word or any(c.isdigit() for c in word):
        return None
    return word


def _line(raw) -> dict:
    if not isinstance(raw, dict):
        raise invalid("lines")
    quantity = raw.get("quantity")
    if isinstance(quantity, bool) or not isinstance(quantity, int) or not 1 <= quantity <= 99:
        raise invalid("quantity")
    line = {
        "name": _text(raw.get("name"), "name"),
        "quantity": quantity,
        "lineTotal": _money(raw.get("lineTotal"), "lineTotal"),
    }
    if not line["name"]:
        raise invalid("name")
    if raw.get("highlight") is True:
        line["highlight"] = True
    # A short summary of the customization ("No tomato"), never the free-text kitchen note.
    detail = raw.get("detail")
    if isinstance(detail, str) and detail.strip():
        line["detail"] = _text(detail, "detail")
    image = raw.get("image")
    if isinstance(image, str) and _IMAGE.match(image):
        line["image"] = image
    return line


def sanitize(raw) -> dict:
    """The state to store. Unknown fields are dropped; a wrong type or size is refused."""
    if not isinstance(raw, dict):
        raise invalid("state")
    step = raw.get("step")
    if step not in STEPS:
        raise invalid("step")
    if step == "welcome":
        return {"step": "welcome"}
    state: dict = {"step": step}
    lines = raw.get("lines", [])
    if not isinstance(lines, list) or len(lines) > MAX_LINES:
        raise invalid("lines")
    state["lines"] = [_line(item) for item in lines]
    state["total"] = _money(raw.get("total"), "total")
    for field in ("subtotal", "discount", "serviceFee", "tax"):
        if raw.get(field) is not None:
            state[field] = _money(raw[field], field)
    if step == "paid":
        for field in ("change", "received"):  # cash only: the POS sends them for a cash sale
            if raw.get(field) is not None:
                state[field] = _money(raw[field], field)
    if raw.get("firstName") is not None and (name := first_name(raw["firstName"])):
        state["firstName"] = name
    if raw.get("cashierName") is not None and (name := first_name(raw["cashierName"])):
        state["cashierName"] = name
    number = raw.get("orderNumber")
    if isinstance(number, str) and _NUMBER.match(number.strip()):
        state["orderNumber"] = number.strip()
    currency = raw.get("currency")
    if isinstance(currency, str) and _CURRENCY.match(currency):
        state["currency"] = currency.upper()
    expires = raw.get("expiresAt")
    if isinstance(expires, str) and re.match(
        r"^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$", expires
    ):
        state["expiresAt"] = expires
    if step == "pey":
        svg = raw.get("qrSvg")
        if not isinstance(svg, str) or not svg.startswith("<svg") or len(svg) > MAX_QR_SVG:
            raise invalid("qrSvg")
        if re.search(r"<\s*(script|foreignObject)|\son\w+\s*=|javascript:", svg, re.I):
            raise invalid("qrSvg")
        state["qrSvg"] = svg
    if step == "paid":
        url = raw.get("receiptUrl")
        if isinstance(url, str) and _RECEIPT.match(url):
            state["receiptUrl"] = url
    return state
