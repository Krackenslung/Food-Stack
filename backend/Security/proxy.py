"""Trust a fixed number of reverse proxies for the client address.

Behind Azure App Service every request reaches Flask from the front end, so
``request.remote_addr`` is the same for every visitor and the rate limiter would share one
bucket. Setting ``TRUSTED_PROXY_HOPS`` to the number of proxies in front of the app makes
Werkzeug's ProxyFix read the client from ``X-Forwarded-For``, counting from the right. Hops
that are not ours stay untrusted, so a client cannot choose its own address by sending the
header itself.

App Service writes the client entries as ``ip:port``. ProxyFix does not understand a port,
so :class:`StripForwardedPorts` removes it first. The default is 0 (trust nothing): turn it on
only after checking the real header on the deployed site.
"""

import re

from werkzeug.middleware.proxy_fix import ProxyFix

_IPV4_PORT = re.compile(r"^(\d{1,3}(?:\.\d{1,3}){3}):\d+$")
_IPV6_PORT = re.compile(r"^\[([0-9A-Fa-f:.]+)\]:\d+$")


def strip_port(entry: str) -> str:
    entry = entry.strip()
    for pattern in (_IPV4_PORT, _IPV6_PORT):
        match = pattern.match(entry)
        if match:
            return match.group(1)
    return entry


class StripForwardedPorts:
    """WSGI middleware: ``1.2.3.4:5678`` -> ``1.2.3.4`` in every X-Forwarded-For entry."""

    def __init__(self, app):
        self.app = app

    def __call__(self, environ, start_response):
        header = environ.get("HTTP_X_FORWARDED_FOR")
        if header:
            environ["HTTP_X_FORWARDED_FOR"] = ", ".join(strip_port(p) for p in header.split(","))
        return self.app(environ, start_response)


def install_proxy_fix(app, hops: int) -> None:
    """Wrap ``app`` so ``remote_addr`` is the client seen by the ``hops``-th proxy from us."""
    if hops <= 0:
        return
    app.wsgi_app = StripForwardedPorts(ProxyFix(app.wsgi_app, x_for=hops))
