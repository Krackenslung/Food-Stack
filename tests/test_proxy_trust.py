"""TRUSTED_PROXY_HOPS: the rate limiter keys on the real client only when told to trust a proxy."""

import pytest

from backend.app_factory import create_app
from backend.config import ConfigError, load_config
from backend.Security.proxy import strip_port


def make_app(hops: int):
    return create_app(
        load_config({"TRUSTED_PROXY_HOPS": str(hops), "RATE_LIMIT_AUTH_PER_MINUTE": "2"}),
        frontend_dir=None,
    )


def hit(client, forwarded: str | None, remote="10.0.0.9"):
    headers = {"X-Forwarded-For": forwarded} if forwarded else {}
    return client.post(
        "/api/auth/login",
        json={},
        headers=headers,
        environ_overrides={"REMOTE_ADDR": remote},
    )


def test_default_trusts_no_proxy_so_a_spoofed_header_changes_nothing():
    client = make_app(0).test_client()
    codes = [hit(client, f"203.0.113.{i}").status_code for i in range(3)]
    assert codes[-1] == 429  # the header was ignored: all three came from one address


def test_one_trusted_hop_separates_clients_behind_the_proxy():
    client = make_app(1).test_client()
    for _ in range(2):
        assert hit(client, "198.51.100.1:4000").status_code != 429  # App Service adds a port
    assert hit(client, "198.51.100.1:4001").status_code == 429  # same client, new source port
    assert hit(client, "198.51.100.2:4000").status_code != 429  # a different client


def test_a_client_cannot_pick_its_own_address_by_prepending_entries():
    client = make_app(1).test_client()
    # The proxy appends the real client on the right; what the client put on the left is ignored.
    for i in range(2):
        hit(client, f"192.0.2.{i}, 198.51.100.7:1")
    assert hit(client, "192.0.2.99, 198.51.100.7:1").status_code == 429


@pytest.mark.parametrize(
    ("raw", "clean"),
    [
        ("1.2.3.4:5678", "1.2.3.4"),
        ("1.2.3.4", "1.2.3.4"),
        ("[2001:db8::1]:443", "2001:db8::1"),
        ("2001:db8::1", "2001:db8::1"),
        (" 1.2.3.4:80 ", "1.2.3.4"),
    ],
)
def test_ports_are_stripped_from_forwarded_entries(raw, clean):
    assert strip_port(raw) == clean


@pytest.mark.parametrize("bad", ["-1", "6", "x"])
def test_hops_must_be_a_small_whole_number(bad):
    with pytest.raises(ConfigError):
        load_config({"TRUSTED_PROXY_HOPS": bad})
