"""Usable phones and delivery addresses (frontend/src/lib/contact.test.ts has the same cases)."""

import pytest

from backend.Services.contact_rules import valid_address, valid_phone


@pytest.mark.parametrize(
    "phone", ["6641234567", "+52 664 123 4567", "(619) 555-0148", "664.123.4567", " 5551234567 "]
)
def test_real_phone_formats_are_accepted(phone):
    assert valid_phone(phone)


@pytest.mark.parametrize(
    "phone", ["", "x", "123", "0000000000", "664123456", "1" * 16, "664-ABC-4567", "++6641234567"]
)
def test_unusable_phones_are_refused(phone):
    assert not valid_phone(phone)


@pytest.mark.parametrize(
    "address",
    ["Calle 5 #10", "Av. Revolución 1234, Zona Centro", "Calle Olmo s/n", "Calle Olmo sin número"],
)
def test_real_addresses_are_accepted(address):
    assert valid_address(address)


@pytest.mark.parametrize("address", ["", "x", "casa", "1234567890", "mi casa azul", "a 1"])
def test_unusable_addresses_are_refused(address):
    assert not valid_address(address)
