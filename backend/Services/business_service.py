"""Admin Categories, Ingredients, Customers and Reports: validation and the segment rules.

SQL lives in ``Infrastructure/sql_business.py``; controllers only parse input and shape responses.
"""

import re
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal

from backend.config import Config
from backend.errors import RecordNotFoundException, ValidationError
from backend.Infrastructure.sql_business import SEGMENTS

RANGE_DAYS = {"7d": 7, "30d": 30, "90d": 90}
GROUPS = ("proteins", "dairy", "bakery", "produce", "grains", "sauces", "other")
UNITS = ("pcs", "kg", "g", "L", "ml")
NUMBER = re.compile(r"^\d{1,8}(\.\d{1,2})?$")
MAX_PAGE_SIZE = 500


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _names(body: dict) -> dict:
    raw = body.get("names")
    raw = raw if isinstance(raw, dict) else {}
    names = {lang: str(raw.get(lang) or "").strip() for lang in ("en", "es")}
    if not all(names.values()) or any(len(name) > 100 for name in names.values()):
        raise ValidationError(
            "Name is required in English and Spanish.", error_code="NAME_REQUIRED"
        )
    return names


def _number(value, field: str) -> str:
    text = str(value if value is not None else "").strip()
    if not NUMBER.match(text):
        raise ValidationError(f"{field} must be a number.", error_code="VALIDATION_ERROR")
    return str(Decimal(text))


class BusinessService:
    def __init__(self, repo, config: Config, clock: Callable[[], datetime] = _utcnow):
        self._repo = repo
        self._config = config
        self._clock = clock

    # ---- categories -----------------------------------------------------------------------

    def categories(self, lang: str) -> dict:
        return self._repo.categories(lang, self._clock())

    def save_category(self, category_id: int | None, body: dict) -> dict:
        visible = body.get("isVisible", True)
        if not isinstance(visible, bool):
            raise ValidationError("isVisible must be true or false.", error_code="VALIDATION_ERROR")
        saved = self._repo.save_category(category_id, _names(body), visible)
        return self.get_category(saved)

    def get_category(self, category_id: int) -> dict:
        found = self._repo.category_names(category_id)
        if found is None:
            raise RecordNotFoundException(f"Category {category_id} not found.")
        return found

    def set_category_visible(self, category_id: int, body: dict) -> dict:
        value = body.get("isVisible")
        if not isinstance(value, bool):
            raise ValidationError("isVisible must be true or false.", error_code="VALIDATION_ERROR")
        self._repo.set_category_visible(category_id, value)
        return {"isVisible": value}

    def reorder_categories(self, body: dict) -> dict:
        ids = body.get("ids")
        live = self._repo.live_category_ids()
        if (
            not isinstance(ids, list)
            or not all(isinstance(i, int) for i in ids)
            or sorted(ids) != sorted(live)
        ):
            raise ValidationError(
                "The order must list every category exactly once.", error_code="REORDER_INVALID"
            )
        self._repo.reorder_categories(ids)
        return {"ids": ids}

    # ---- ingredients ----------------------------------------------------------------------

    def ingredients(self, group, q, page, page_size, lang, state=None) -> dict:
        if state not in (None, "", "all", "in", "low", "out"):
            raise ValidationError("Unknown stock state.", error_code="VALIDATION_ERROR")
        return self._repo.ingredients_overview(
            group or None,
            (q or "").strip() or None,
            max(1, page),
            min(max(1, page_size), MAX_PAGE_SIZE),
            lang,
            state if state in ("in", "low", "out") else None,
        )

    def get_ingredient(self, ingredient_id: int) -> dict:
        found = self._repo.ingredient(ingredient_id)
        if found is None:
            raise RecordNotFoundException(f"Ingredient {ingredient_id} not found.")
        return found

    def save_ingredient(self, ingredient_id: int | None, body: dict) -> dict:
        group = body.get("group", "other")
        unit = body.get("unit", "pcs")
        if group not in GROUPS or unit not in UNITS:
            raise ValidationError("Unknown group or unit.", error_code="VALIDATION_ERROR")
        data = {
            "names": _names(body),
            "group": group,
            "unit": unit,
            "cost": _number(body.get("cost", "0"), "cost"),
            "stock": _number(body.get("stock", "0"), "stock"),
            "reorderThreshold": _number(body.get("reorderThreshold", "0"), "reorderThreshold"),
            "extraPrice": _number(body.get("extraPrice", "0"), "extraPrice"),
        }
        return self.get_ingredient(self._repo.save_ingredient(ingredient_id, data))

    def delete_ingredient(self, ingredient_id: int) -> dict:
        self._repo.soft_delete_ingredient(ingredient_id)
        return {"id": ingredient_id}

    # ---- customers ------------------------------------------------------------------------

    def customers(self, segment, q, page, page_size) -> dict:
        if segment not in (None, "", "all", *SEGMENTS):
            raise ValidationError("Unknown segment.", error_code="SEGMENT_INVALID")
        rules = {
            "vip_min_spend": self._config.vip_min_spend,
            "new_days": self._config.customer_new_days,
            "inactive_days": self._config.customer_inactive_days,
        }
        data = self._repo.customers(
            segment or None,
            (q or "").strip() or None,
            max(1, page),
            min(max(1, page_size), MAX_PAGE_SIZE),
            self._clock(),
            rules,
        )
        data["rules"] = {
            "vipMinSpend": str(rules["vip_min_spend"]),
            "newDays": rules["new_days"],
            "inactiveDays": rules["inactive_days"],
        }
        return data

    # ---- reports --------------------------------------------------------------------------

    def report(self, range_key: str, lang: str) -> dict:
        days = RANGE_DAYS.get(range_key or "30d")
        if days is None:
            raise ValidationError("Unknown range.", error_code="RANGE_INVALID")
        data = self._repo.report(days, lang, self._clock())
        data["range"] = range_key or "30d"
        return data
