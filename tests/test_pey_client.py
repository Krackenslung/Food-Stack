import json
import secrets
from decimal import Decimal
from unittest.mock import MagicMock

import pytest
import requests

from backend.Infrastructure.pey_client import PeyClient
from backend.Services.pey_ports import PeyError
from tests.test_pey_payment_service import BACK, LINK, QR, SUCCESS, TX1


@pytest.fixture
def rest(monkeypatch):
    session = MagicMock()
    response = MagicMock()
    session.__enter__.return_value = session
    session.request.return_value = response
    response.__enter__.return_value = response
    monkeypatch.setattr(requests, "Session", lambda: session)
    return session, response


def reply(response, status, payload):
    response.status_code = status
    response.iter_content.return_value = [json.dumps(payload).encode()]


def test_qr_creation_sends_exact_number_optional_account_and_reference(rest):
    session, response = rest
    reply(response, 201, {"id": QR, "qrString": "fixture", "qrImage": None})
    client = PeyClient(secrets.token_urlsafe(32), bank_account_id=LINK, allow_writes=True)
    assert client.create_qr(Decimal("0.01"), "attempt", "42", expiration=600).id == QR
    args, kwargs = session.request.call_args
    assert args == ("POST", "https://api.pey.mx/codi/qr")
    assert kwargs["data"].startswith('{"amount":0.01,')
    payload = json.loads(kwargs["data"], parse_float=Decimal)
    assert payload["amount"] == Decimal("0.01")
    assert payload["bankAccountId"] == LINK
    assert payload["metadata"] == {"foodstackAttempt": "attempt"}
    assert kwargs["allow_redirects"] is False
    assert session.trust_env is False


def test_create_and_get_payment_link_contract(rest):
    session, response = rest
    client = PeyClient(secrets.token_urlsafe(32), allow_writes=True)
    reply(response, 200, {"id": LINK, "url": "https://app.pey.mx/link-fixture"})
    assert client.create_link(Decimal("12.30"), "attempt", SUCCESS, BACK).id == LINK
    args, kwargs = session.request.call_args
    assert args == ("POST", "https://api.pey.mx/payment-link/create")
    body = json.loads(kwargs["data"])
    assert body["clientReferenceId"] == "attempt"
    assert body["hasTip"] is False and body["isMultiplePayments"] is False
    assert "paymentMethods" not in body and "bankAccountId" not in body
    reply(
        response,
        200,
        {
            "id": LINK,
            "clientReferenceId": "attempt",
            "amount": 12.3,
            "status": "PAID",
            "remainingAmount": 0,
            "paymentMethods": ["CODI"],
            "transactions": [{"transactionId": TX1}],
        },
    )
    assert client.get_link(LINK).transaction_ids == (TX1,)
    assert session.request.call_args.args == ("GET", "https://api.pey.mx/payment-link/" + LINK)


def test_transaction_and_qr_page_use_documented_routes_and_decimal(rest):
    session, response = rest
    tx = {
        "id": TX1,
        "status": "PAID",
        "amount": 31.0,
        "datePaid": 1050,
        "amountBreakdown": {"base": 29.47},
        "currency": "MXN",
        "paymentMethod": "CODI",
        "metadata": {"externalMetadata": {"foodstackAttempt": "trace"}},
    }
    client = PeyClient(secrets.token_urlsafe(32))
    reply(response, 200, dict(tx, payableType="PAYMENT_LINK", payableId=LINK))
    assert client.get_transaction(TX1).base == Decimal("29.47")
    assert session.request.call_args.args == ("GET", "https://api.pey.mx/transaction/" + TX1)
    reply(response, 200, {"items": [tx], "nextToken": "next"})
    page = client.get_qr_transactions(QR, "previous")
    assert page.items[0].reference == "trace"
    assert page.next_token == "next"
    assert session.request.call_args.args == ("GET", "https://api.pey.mx/transaction/codi/qr/" + QR)
    assert session.request.call_args.kwargs["params"] == {"nextToken": "previous"}


@pytest.mark.parametrize("status,code", [(429, "PEY_RATE_LIMITED"), (503, "PEY_UNAVAILABLE")])
def test_rest_write_errors_are_not_retried(rest, status, code):
    session, response = rest
    reply(response, status, {})
    client = PeyClient(secrets.token_urlsafe(32), allow_writes=True)
    with pytest.raises(PeyError, match=code) as caught:
        client.create_qr(Decimal("0.01"), "attempt", "42", expiration=600)
    assert caught.value.uncertain
    session.request.assert_called_once()


def test_lost_response_redacts_and_does_not_retry(rest):
    session, _ = rest
    token = secrets.token_urlsafe(32)
    session.request.side_effect = requests.Timeout(token)
    client = PeyClient(token, allow_writes=True)
    with pytest.raises(PeyError, match="PEY_RESPONSE_LOST") as caught:
        client.create_link(Decimal("0.01"), "attempt", SUCCESS, BACK)
    assert token not in str(caught.value)
    assert caught.value.uncertain
    session.request.assert_called_once()


def test_writes_and_redirects_are_not_accepted_implicitly(rest):
    session, response = rest
    client = PeyClient(secrets.token_urlsafe(32))
    with pytest.raises(PeyError, match="PEY_WRITES_DISABLED"):
        client.create_qr(Decimal("0.01"), "attempt", "42", expiration=600)
    session.request.assert_not_called()
    reply(response, 302, {})
    with pytest.raises(PeyError, match="PEY_REQUEST_FAILED"):
        client.get_link(LINK)
    assert not session.request.call_args.kwargs["allow_redirects"]
