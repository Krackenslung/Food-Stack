"""Without the SQL services (USE_SQL_SERVICES unset) the API answers 503 instead of falling back
to the removed legacy controllers, and the legacy-only paths are gone."""

import pytest


@pytest.mark.parametrize("path", ["/api/session", "/api/products/1", "/api/orders/1"])
def test_shared_paths_answer_not_configured(client, path):
    response = client.get(path)
    assert response.status_code == 503
    assert response.json["errorCode"] == "NOT_CONFIGURED"


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/api/users"),
        ("post", "/api/login"),
        ("get", "/api/categories"),
        ("get", "/api/ingredients"),
        ("get", "/api/product-ingredients"),
        ("get", "/api/order-products"),
        ("get", "/api/order-product-ingredients"),
        ("get", "/api/orders/user/5"),
    ],
)
def test_legacy_paths_are_gone(client, method, path):
    # GET falls to the API 404; other methods hit the SPA catch-all, which only allows GET.
    assert getattr(client, method)(path).status_code in (404, 405)
