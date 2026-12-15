"""What counts as a usable phone number and delivery address at checkout.

The store needs to reach the customer and find the door, so obvious filler ("x", "casa") is refused.
The rules stay loose on purpose: they never try to prove that a number or a street exists.
``frontend/src/lib/contact.ts`` mirrors them; change both together.
"""

import re

PHONE_CHARS = re.compile(r"^\+?[0-9\s().-]+$")
# Mexico and the US both use 10 national digits; 15 is the E.164 maximum with country code.
PHONE_MIN_DIGITS = 10
PHONE_MAX_DIGITS = 15

ADDRESS_MIN_LENGTH = 8
# A house number, or the usual Mexican ways to say there is none.
STREET_NUMBER = re.compile(r"[0-9]|\bs\s?/\s?n\b|\bsin n[uú]mero\b", re.IGNORECASE)


def valid_phone(value: str) -> bool:
    if not PHONE_CHARS.match(value):
        return False
    digits = re.sub(r"[^0-9]", "", value)
    if not PHONE_MIN_DIGITS <= len(digits) <= PHONE_MAX_DIGITS:
        return False
    return len(set(digits)) > 1  # 0000000000


def valid_address(value: str) -> bool:
    """A street name (letters), a number or "s/n", and at least two words."""
    return (
        len(value) >= ADDRESS_MIN_LENGTH
        and len(value.split()) >= 2
        and any(char.isalpha() for char in value)
        and STREET_NUMBER.search(value) is not None
    )
