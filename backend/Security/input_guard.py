"""Reject input PostgreSQL cannot store, with a 4xx instead of an unhandled 500.

Three kinds of request used to reach the database and fail there:

* a NUL character (``\x00``) in any string: PostgreSQL text cannot hold it;
* a number outside the 32-bit range in the JSON body (ids and counts are ``INT`` columns, money
  is ``DECIMAL(10,2)``): the driver raises an out-of-range error;
* a path id above the 32-bit range, e.g. ``/api/orders/99999999999``: see
  :class:`BoundedIntConverter`, which makes such a path simply not match (404).

Webhooks are skipped: their signature is checked on the raw bytes and they are never ours to
reject.
"""

from flask import request
from werkzeug.routing import IntegerConverter
from werkzeug.routing import ValidationError as NoRouteMatch

from backend.errors import AppError, ValidationError

MAX_INT32 = 2**31 - 1
_SKIPPED_PREFIXES = ("/api/payments/webhook", "/api/pey/webhook", "/api/uber/webhook")


class BoundedIntConverter(IntegerConverter):
    """``<int:id>`` that only matches values a PostgreSQL ``INT`` can hold."""

    def to_python(self, value):
        number = int(value)
        if number > MAX_INT32:
            raise NoRouteMatch  # "no match": a plain 404, never a database error
        return number


class InvalidCharacters(AppError):
    http_status = 400
    error_code = "INVALID_CHARACTERS"


def _check(value, path: str = "") -> None:
    if isinstance(value, str):
        if "\x00" in value:
            raise InvalidCharacters("Text cannot contain null characters.")
    elif isinstance(value, bool):
        return
    elif isinstance(value, (int, float)):
        if abs(value) > MAX_INT32:
            raise ValidationError("A number is out of range.", error_code="NUMBER_OUT_OF_RANGE")
    elif isinstance(value, dict):
        for key, item in value.items():
            _check(key)
            _check(item)
    elif isinstance(value, list):
        for item in value:
            _check(item)


def register_input_guard(app) -> None:
    app.url_map.converters["int"] = BoundedIntConverter

    @app.before_request
    def reject_unstorable_input():
        if request.method == "OPTIONS" or request.path.startswith(_SKIPPED_PREFIXES):
            return None
        for key, values in request.args.lists():
            _check(key)
            for value in values:
                _check(value)
        if request.is_json:
            body = request.get_json(silent=True)
            if body is not None:
                _check(body)
        return None
