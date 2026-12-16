from dataclasses import dataclass

from backend.config import Config
from backend.Infrastructure.google_oauth import GoogleTokenVerifier
from backend.Infrastructure.stripe_client import StripeGateway
from backend.Services.account_service import AccountService
from backend.Services.admin_service import AdminService
from backend.Services.auth_service import AuthService
from backend.Services.business_service import BusinessService
from backend.Services.checkout_service import CheckoutService
from backend.Services.delivery_service import DeliveryService
from backend.Services.device_service import DeviceService
from backend.Services.display_service import DisplayService
from backend.Services.kiosk_service import KioskService
from backend.Services.payment_service import PaymentService
from backend.Services.pey_payment_service import PeyPaymentService
from backend.Services.ports import (
    CatalogRepository,
    GoogleVerifier,
    OrderRepository,
    PaymentGateway,
    UserRepository,
)
from backend.Services.pos_service import PosService
from backend.Services.promo_admin_service import PromoAdminService
from backend.Services.public_service import PublicService
from backend.Services.screens_service import ScreensService
from backend.Services.table_service import TableService
from backend.Services.tap_to_pay_service import TapToPayService


@dataclass
class Services:
    """Wired services. Both are None until a SQL-backed repository exists; the checkout and
    payment endpoints then answer 503 NOT_CONFIGURED instead of pretending to work."""

    checkout: CheckoutService | None = None
    payments: PaymentService | None = None
    # Cancelling works without Stripe (pay-at-counter orders): the same service as ``payments``
    # when card payments are on, one without a gateway when they are off.
    cancellations: PaymentService | None = None
    auth: AuthService | None = None
    admin: AdminService | None = None
    business: BusinessService | None = None
    promos: PromoAdminService | None = None
    public: PublicService | None = None
    account: AccountService | None = None
    delivery: DeliveryService | None = None  # only with DELIVERY_DISPATCH_ENABLED=1
    devices: DeviceService | None = None  # kiosk and menu-board sessions (F-00)
    pey: PeyPaymentService | None = None  # only with PEY_ENABLED=1 (F-08)
    pos: PosService | None = None  # cashier: shifts and cash (F-01)
    tap_to_pay: TapToPayService | None = None  # Tap to Pay (F-09); refuses unless enabled
    kiosk: KioskService | None = None  # leaving kiosk mode (F-03)
    display: DisplayService | None = None  # customer-facing display (F-02)
    screens: ScreensService | None = None  # devices admin and menu boards (F-04, F-05)
    tables: TableService | None = None  # table QR codes (F-06)


def _wire_core(
    config: Config,
    catalog: CatalogRepository,
    orders: OrderRepository,
    gateway: PaymentGateway | None,
    users: UserRepository | None,
    google: GoogleVerifier | None,
) -> tuple[CheckoutService, PaymentService | None, AuthService | None]:
    """Checkout, payments and auth. Card payments are enabled only when both Stripe keys are
    configured or a gateway is injected; Google sign-in only with a client id or a verifier."""
    if gateway is None and config.payments_enabled:
        gateway = StripeGateway(config.stripe_secret_key, config.stripe_webhook_secret)
    payments = PaymentService(gateway, orders) if gateway is not None else None
    if google is None and config.google_client_id:
        google = GoogleTokenVerifier(config.google_client_id)
    auth = AuthService(google, users) if users is not None and google is not None else None
    return CheckoutService(config, catalog, orders, payments), payments, auth


def build_services(
    config: Config,
    catalog: CatalogRepository,
    orders: OrderRepository,
    gateway: PaymentGateway | None = None,
    users: UserRepository | None = None,
    google: GoogleVerifier | None = None,
) -> Services:
    """Wire the services around real (or fake) repositories. Card payments are enabled only when
    both Stripe keys are configured or a gateway is injected."""
    checkout, payments, auth = _wire_core(config, catalog, orders, gateway, users, google)
    return Services(
        checkout=checkout,
        payments=payments,
        cancellations=payments or PaymentService(None, orders),
        auth=auth,
        tap_to_pay=TapToPayService(payments, orders, config),
    )


def build_sql_services(config: Config) -> Services:
    """Wire the services over the SQL repositories (used by app.py when the database is set up)."""
    from backend.Infrastructure.blob_storage import BlobStorage
    from backend.Infrastructure.sql_business import SqlBusinessRepository
    from backend.Infrastructure.sql_devices import SqlDeviceRepository
    from backend.Infrastructure.sql_display import SqlDisplayRepository
    from backend.Infrastructure.sql_pos import SqlPosRepository
    from backend.Infrastructure.sql_promos import SqlPromoRepository
    from backend.Infrastructure.sql_public import SqlPublicRepository
    from backend.Infrastructure.sql_repositories import (
        SqlAccountRepository,
        SqlCatalogRepository,
        SqlOrderRepository,
    )
    from backend.Infrastructure.sql_screens import SqlScreensRepository
    from backend.Infrastructure.sql_tables import SqlTableRepository

    orders = SqlOrderRepository()
    public_repo = SqlPublicRepository()
    checkout, payments, auth = _wire_core(
        config, SqlCatalogRepository(), orders, None, SqlAccountRepository(), None
    )
    cancellations = payments or PaymentService(None, orders)
    devices = DeviceService(SqlDeviceRepository())
    tables = TableService(SqlTableRepository(), config)
    checkout.tables = tables
    return Services(
        checkout=checkout,
        payments=payments,
        cancellations=cancellations,
        auth=auth,
        devices=devices,
        pey=_build_pey(config),
        pos=PosService(SqlPosRepository()),
        tap_to_pay=TapToPayService(payments, orders, config),
        kiosk=KioskService(config.kiosk_exit_pin),
        display=DisplayService(SqlDisplayRepository()),
        screens=ScreensService(SqlScreensRepository(), devices),
        tables=tables,
        delivery=_build_delivery(config),
        admin=AdminService(public_repo, orders, cancellations, BlobStorage.from_env()),
        business=BusinessService(SqlBusinessRepository(), config),
        promos=PromoAdminService(SqlPromoRepository()),
        public=PublicService(public_repo, config, payments_enabled=payments is not None),
        account=AccountService(SqlAccountRepository(), devices=devices),
    )


def _build_pey(config: Config) -> PeyPaymentService | None:
    """CoDi (F-08) exists only with PEY_ENABLED=1, which needs the key and the webhook secret and
    the 012 tables (not applied by ``migrate.py``: Jesús reviews them). Nothing here calls pey."""
    if not config.pey_enabled:
        return None
    from backend.Infrastructure.pey_client import PeyClient
    from backend.Infrastructure.sql_pey import SqlPeyRepository

    client = PeyClient(
        config.pey_api_key,
        config.pey_api_base_url,
        bank_account_id=config.pey_bank_account_id,
        allow_writes=True,
    )
    return PeyPaymentService(client, SqlPeyRepository(), demo_amount=config.pey_demo_amount)


def _build_delivery(config: Config) -> DeliveryService | None:
    """Delivery dispatch (Phase 12) exists only when DELIVERY_DISPATCH_ENABLED=1. Google and Uber
    Direct are wired only when their keys are set; nothing here calls them."""
    if not config.delivery_dispatch_enabled:
        return None
    from backend.Infrastructure.google_maps import GoogleMapsClient
    from backend.Infrastructure.sql_delivery import SqlDeliveryRepository
    from backend.Infrastructure.uber_direct import UberDirectClient

    geo = (
        GoogleMapsClient(config.google_maps_api_key, config.delivery_travel_mode)
        if config.google_maps_api_key
        else None
    )
    courier = (
        UberDirectClient(
            config.uber_direct_customer_id,
            config.uber_direct_client_id,
            config.uber_direct_client_secret,
            config.uber_direct_webhook_signing_key,
        )
        if config.uber_direct_enabled
        else None
    )
    return DeliveryService(SqlDeliveryRepository(), config, geo, courier)
