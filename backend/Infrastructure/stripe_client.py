"""Thin Stripe adapter. Only the payment service talks to this; nothing else imports ``stripe``."""

import json

from backend.errors import AppError
from backend.Services.ports import PaymentIntentResult, RefundResult, TerminalIntentResult

WEBHOOK_TOLERANCE_SECONDS = 300


class StripeGateway:
    """Implements the PaymentGateway protocol on top of the Stripe SDK."""

    def __init__(self, secret_key: str, webhook_secret: str, client=None):
        self._webhook_secret = webhook_secret
        if client is None:
            import stripe

            client = stripe.StripeClient(secret_key)
        self._client = client

    def create_payment_intent(
        self, *, amount_cents: int, currency: str, order_id: int, idempotency_key: str
    ) -> PaymentIntentResult:
        intent = self._client.payment_intents.create(
            params={
                "amount": amount_cents,
                "currency": currency.lower(),
                # Apple Pay / Google Pay come with the Payment Element automatically.
                "automatic_payment_methods": {"enabled": True},
                "metadata": {"order_id": str(order_id)},
            },
            options={"idempotency_key": idempotency_key},
        )
        return PaymentIntentResult(id=intent.id, client_secret=intent.client_secret)

    def create_terminal_connection_token(self) -> str:
        return self._client.terminal.connection_tokens.create(params={}).secret

    def create_terminal_payment_intent(
        self, *, amount_cents: int, currency: str, order_id: int, idempotency_key: str
    ) -> TerminalIntentResult:
        # Tap to Pay: card_present only, charged as soon as the card is read. The same
        # metadata.order_id as the online intent, so the existing webhook marks the order paid.
        intent = self._client.payment_intents.create(
            params={
                "amount": amount_cents,
                "currency": currency.lower(),
                "payment_method_types": ["card_present"],
                "capture_method": "automatic",
                "metadata": {"order_id": str(order_id)},
            },
            options={"idempotency_key": idempotency_key},
        )
        return TerminalIntentResult(
            id=intent.id, client_secret=intent.client_secret, status=intent.status
        )

    def cancel_payment_intent(self, intent_id: str) -> str:
        import stripe

        try:
            return self._client.payment_intents.cancel(intent_id).status
        except stripe.InvalidRequestError:
            # Already succeeded or already canceled: report what it is, never fail the caller.
            return self._client.payment_intents.retrieve(intent_id).status

    def create_refund(
        self, *, payment_intent_id: str, amount_cents: int, idempotency_key: str
    ) -> RefundResult:
        refund = self._client.refunds.create(
            params={"payment_intent": payment_intent_id, "amount": amount_cents},
            options={"idempotency_key": idempotency_key},
        )
        return RefundResult(id=refund.id, status=refund.status)

    def parse_webhook(self, payload: bytes, signature: str) -> dict:
        import stripe

        try:
            stripe.WebhookSignature.verify_header(
                payload.decode("utf-8"),
                signature or "",
                self._webhook_secret,
                WEBHOOK_TOLERANCE_SECONDS,
            )
            return json.loads(payload)
        except (stripe.SignatureVerificationError, ValueError, UnicodeDecodeError) as exc:
            raise AppError(
                "Invalid webhook signature.", error_code="INVALID_SIGNATURE", http_status=400
            ) from exc
