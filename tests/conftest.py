import os

import psycopg
import pytest
from flask.testing import FlaskClient
from psycopg.conninfo import conninfo_to_dict
from werkzeug.datastructures import Headers

from backend.app_factory import create_app
from backend.config import load_config
from backend.Infrastructure import database
from backend.Security.Auth import generate_token


def require_scratch(url: str | None) -> str:
    """The SQL integration tests write rows: only a database named *scratch* is allowed."""
    name = (conninfo_to_dict(url).get("dbname") or "") if url else ""
    if "scratch" not in name.lower():
        pytest.exit("TEST_DATABASE_URL must point to a scratch database (name contains 'scratch').")
    return url


class SpaClient(FlaskClient):
    """A test client that behaves like the SPA: it copies the ``csrf_token`` cookie into the
    ``X-CSRF-Token`` header of every write. Use it for tests that sign in with the session cookie
    and then write; tests of the CSRF rule itself use the plain client."""

    def open(self, *args, **kwargs):
        if str(kwargs.get("method", "GET")).upper() in ("POST", "PUT", "PATCH", "DELETE"):
            headers = Headers(kwargs.get("headers") or {})
            token = self.get_cookie("csrf_token")
            if token and "X-CSRF-Token" not in headers:
                headers["X-CSRF-Token"] = token.value
            kwargs["headers"] = headers
        return super().open(*args, **kwargs)


def spa_client(app):
    app.test_client_class = SpaClient
    return app.test_client()


@pytest.fixture(scope="session", autouse=True)
def _top_up_scratch_stock():
    """Orders consume stock and nothing gives it back, so every run of the SQL tests drains the
    products they order until a later run fails with "not available". Top the two they use back
    up once per session (scratch database only; tracked stock only, NULL stays untracked)."""
    url = os.getenv("TEST_DATABASE_URL")
    if url:
        with psycopg.connect(require_scratch(url)) as conn:
            conn.execute(
                "UPDATE Products SET Stock = 1000 "
                "WHERE Id IN (1, 2) AND Stock IS NOT NULL AND Stock < 1000"
            )
    yield


@pytest.fixture(scope="session", autouse=True)
def _close_pool_at_end():
    yield
    database.close_pool()


@pytest.fixture
def config():
    return load_config({})


@pytest.fixture
def app(config):
    return create_app(config)


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def auth_header():
    def build(user_id, role):
        return {"Authorization": f"Bearer {generate_token(user_id, role)}"}

    return build
