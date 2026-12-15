"""DELIVERY_* configuration, the migration file list and the layering of the new modules."""

import pytest

from backend.config import ConfigError, load_config
from backend.Services.container import build_sql_services
from scripts.migrate import migration_files

PRODUCTION = {
    "APP_ENV": "production",
    "DATABASE_URL": "postgresql://u:p@h/d",
    "JWT_SECRET_KEY": "j",
    "FLASK_SECRET_KEY": "f",
}
UBER = {
    "UBER_DIRECT_CUSTOMER_ID": "c",
    "UBER_DIRECT_CLIENT_ID": "i",
    "UBER_DIRECT_CLIENT_SECRET": "s",
    "UBER_DIRECT_WEBHOOK_SIGNING_KEY": "k",
    "STORE_PHONE": "6641234567",
}


def test_dispatch_is_off_by_default_and_ignores_everything_else():
    config = load_config({"UBER_DIRECT_CLIENT_ID": "half", "STORE_LAT": "nonsense"})
    assert config.delivery_dispatch_enabled is False
    assert config.uber_direct_enabled is False
    assert config.delivery_travel_mode == "TWO_WHEELER"


def test_enabled_in_development_needs_nothing_else():
    config = load_config({"DELIVERY_DISPATCH_ENABLED": "1"})
    assert config.delivery_dispatch_enabled and config.store_lat is None
    assert config.delivery_rider_max_pickup_minutes == 15
    assert config.delivery_rider_location_max_age_seconds == 120


def test_values_are_parsed():
    config = load_config(
        {
            "DELIVERY_DISPATCH_ENABLED": "1",
            "STORE_LAT": "32.53",
            "STORE_LNG": "-117.02",
            "DELIVERY_TRAVEL_MODE": "drive",
            "DELIVERY_RIDER_MAX_PICKUP_MINUTES": "9",
            "DELIVERY_RIDER_LOCATION_MAX_AGE_SECONDS": "45",
            **UBER,
        }
    )
    assert (config.store_lat, config.store_lng) == (32.53, -117.02)
    assert config.delivery_travel_mode == "DRIVE"
    assert config.delivery_rider_max_pickup_minutes == 9
    assert config.uber_direct_enabled


@pytest.mark.parametrize(
    "env",
    [
        {"DELIVERY_DISPATCH_ENABLED": "yes"},
        {"DELIVERY_DISPATCH_ENABLED": "1", "DELIVERY_TRAVEL_MODE": "FLY"},
        {"DELIVERY_DISPATCH_ENABLED": "1", "STORE_LAT": "32.5"},
        {"DELIVERY_DISPATCH_ENABLED": "1", "STORE_LAT": "99", "STORE_LNG": "0"},
        {"DELIVERY_DISPATCH_ENABLED": "1", "STORE_LAT": "x", "STORE_LNG": "0"},
        {"DELIVERY_DISPATCH_ENABLED": "1", "UBER_DIRECT_CLIENT_ID": "only-one"},
        {"DELIVERY_DISPATCH_ENABLED": "1", **{**UBER, "STORE_PHONE": ""}},
        {"DELIVERY_DISPATCH_ENABLED": "1", "DELIVERY_RIDER_MAX_PICKUP_MINUTES": "0"},
    ],
)
def test_misconfiguration_fails_fast(env):
    with pytest.raises(ConfigError):
        load_config(env)


def test_production_with_dispatch_needs_maps_and_store_position():
    with pytest.raises(ConfigError) as excinfo:
        load_config({**PRODUCTION, "DELIVERY_DISPATCH_ENABLED": "1"})
    for name in ("GOOGLE_MAPS_API_KEY", "STORE_LAT", "STORE_LNG"):
        assert name in str(excinfo.value)
    ok = load_config(
        {
            **PRODUCTION,
            "DELIVERY_DISPATCH_ENABLED": "1",
            "GOOGLE_MAPS_API_KEY": "k",
            "STORE_LAT": "32.5",
            "STORE_LNG": "-117",
        }
    )
    assert ok.delivery_dispatch_enabled
    assert load_config(PRODUCTION).delivery_dispatch_enabled is False  # off: nothing required


def test_secrets_stay_out_of_the_config_repr():
    config = load_config(
        {"DELIVERY_DISPATCH_ENABLED": "1", "GOOGLE_MAPS_API_KEY": "maps-secret", **UBER}
    )
    text = repr(config)
    assert "maps-secret" not in text and "'s'" not in text and "'k'" not in text


def test_the_sql_services_have_no_delivery_when_the_flag_is_off(monkeypatch):
    services = build_sql_services(load_config({}))
    assert services.delivery is None


def test_the_migration_runner_copes_with_the_012_gap():
    names = [path.name for path in migration_files()]
    assert names[0].startswith("000_")
    assert names[1:5] == [
        "013_delivery_dispatch.sql",
        "014_promo_code_reuse.sql",
        "015_guest_checkout.sql",
        "016_groundwork.sql",
    ]
    assert not any(name.startswith("012_") for name in names)
    # Pey's 012 is only a draft (docs/sql/postgres/drafts/): migrate.py, and so the production
    # cutover, must never find it in migrations/.
    assert not any(name.startswith("012_") for name in names)
    assert names == sorted(names)


def test_the_015_migration_is_idempotent_and_changes_no_data():
    from pathlib import Path

    file_015 = next(f for f in migration_files() if f.name.startswith("015_"))
    sql = Path(file_015).read_text(encoding="utf-8")
    code = " ".join(line for line in sql.splitlines() if not line.startswith("--"))
    assert "ALTER COLUMN User_Id DROP NOT NULL" in code
    assert "ADD COLUMN IF NOT EXISTS Guest_Token" in code
    assert "CREATE UNIQUE INDEX IF NOT EXISTS UX_Orders_Guest_Token" in code
    # The constraint is added once (guarded by a lookup), so a re-run changes nothing.
    assert "IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_orders_owner')" in code
    for statement in ("INSERT ", "UPDATE ", "DELETE ", "TRUNCATE ", "DROP TABLE"):
        assert statement not in code.upper()


def test_the_014_migration_is_idempotent_and_changes_no_data():
    from pathlib import Path

    file_014 = next(f for f in migration_files() if f.name.startswith("014_"))
    sql = Path(file_014).read_text(encoding="utf-8")
    code = " ".join(line for line in sql.splitlines() if not line.startswith("--"))
    assert "CREATE UNIQUE INDEX IF NOT EXISTS UX_Promo_Codes_Code_Live" in code
    assert "WHERE Status = 1" in code
    # The only DROP is the old inline UNIQUE, found by its columns inside a DO block.
    assert code.upper().count("DROP ") == 1 and "DO $m014$" in code
    for statement in ("INSERT ", "UPDATE ", "DELETE ", "TRUNCATE "):
        assert statement not in code.upper()


def test_the_013_migration_is_idempotent_and_adds_only_new_tables():
    from pathlib import Path

    file_013 = next(f for f in migration_files() if f.name.startswith("013_"))
    sql = Path(file_013).read_text(encoding="utf-8")
    assert sql.count("CREATE TABLE IF NOT EXISTS") == 3
    for table in ("Riders", "Deliveries", "Delivery_Events"):
        assert f"CREATE TABLE IF NOT EXISTS {table} " in sql or f"IF NOT EXISTS {table}" in sql
    # The only ALTER is the idempotent re-add of a column of one of the three new tables.
    alters = [line for line in sql.splitlines() if line.upper().startswith("ALTER TABLE")]
    assert alters == [
        "ALTER TABLE Delivery_Events ADD COLUMN IF NOT EXISTS Provider_Event_Id VARCHAR(100) NULL;"
    ]
    assert "DROP " not in sql.upper()
    for line in sql.splitlines():
        if line.startswith("CREATE") and "INDEX" in line:
            assert "IF NOT EXISTS" in line
    code = " ".join(line for line in sql.splitlines() if not line.startswith("--")).lower()
    for forbidden in ("earning", "payout", "tip_", "boost", "commission"):
        assert forbidden not in code
