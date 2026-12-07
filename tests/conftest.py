import pytest
from psycopg.conninfo import conninfo_to_dict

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
