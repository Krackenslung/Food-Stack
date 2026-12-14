"""Admin CRUD over ``Promo_Codes``. Soft delete only (Status = 0); no schema change."""

from decimal import Decimal

import psycopg

from backend.errors import ConflictError
from backend.Infrastructure.sql_common import SqlBase, to_decimal
from backend.Services.ports import PromoRecord

COLUMNS = (
    "Id, Code, Status, Percent_Off, Amount_Off, Min_Subtotal, First_Order_Only, "
    "Max_Redemptions, Times_Redeemed, Starts_At, Expires_At"
)


def _record(r) -> PromoRecord:
    return PromoRecord(
        id=r.Id,
        code=str(r.Code),
        status=int(r.Status),
        percent_off=None if r.Percent_Off is None else Decimal(str(r.Percent_Off)),
        amount_off=None if r.Amount_Off is None else to_decimal(r.Amount_Off),
        min_subtotal=None if r.Min_Subtotal is None else to_decimal(r.Min_Subtotal),
        first_order_only=bool(r.First_Order_Only),
        max_redemptions=r.Max_Redemptions,
        times_redeemed=r.Times_Redeemed,
        starts_at=r.Starts_At,
        expires_at=r.Expires_At,
    )


def _like(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


class SqlPromoRepository(SqlBase):
    def list_promos(
        self, q: str | None, page: int, page_size: int
    ) -> tuple[list[PromoRecord], int]:
        where, params = "WHERE Status = 1", []
        if q:
            where += " AND Code ILIKE ?"
            params.append(_like(q))
        total = self._query(f"SELECT COUNT(*) AS N FROM Promo_Codes {where}", *params)[0].N
        rows = self._query(
            f"SELECT {COLUMNS} FROM Promo_Codes {where} ORDER BY Id DESC LIMIT ? OFFSET ?",
            *params,
            page_size,
            (page - 1) * page_size,
        )
        return [_record(r) for r in rows], int(total)

    def find_promo(self, promo_id: int) -> PromoRecord | None:
        rows = self._query(
            f"SELECT {COLUMNS} FROM Promo_Codes WHERE Id = ? AND Status = 1", promo_id
        )
        return _record(rows[0]) if rows else None

    def promo_code_exists(self, code: str, exclude_id: int | None = None) -> bool:
        if exclude_id is None:
            rows = self._query(
                "SELECT 1 FROM Promo_Codes WHERE Code = ? AND Status = 1 LIMIT 1", code
            )
        else:
            rows = self._query(
                "SELECT 1 FROM Promo_Codes WHERE Code = ? AND Status = 1 AND Id <> ? LIMIT 1",
                code,
                exclude_id,
            )
        return bool(rows)

    def save_promo(self, promo_id: int | None, data: dict) -> int | None:
        values = (
            data["code"],
            data["percent_off"],
            data["amount_off"],
            data["min_subtotal"],
            int(data["first_order_only"]),
            data["max_redemptions"],
            data["starts_at"],
            data["expires_at"],
        )
        try:
            with self._tx() as cur:
                if promo_id is None:
                    return cur.execute(
                        "INSERT INTO Promo_Codes (Code, Percent_Off, Amount_Off, Min_Subtotal, "
                        "First_Order_Only, Max_Redemptions, Starts_At, Expires_At) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING Id",
                        *values,
                    ).fetchone()[0]
                updated = cur.execute(
                    "UPDATE Promo_Codes SET Code = ?, Percent_Off = ?, Amount_Off = ?, "
                    "Min_Subtotal = ?, First_Order_Only = ?, Max_Redemptions = ?, "
                    "Starts_At = ?, Expires_At = ? WHERE Id = ? AND Status = 1 RETURNING Id",
                    *values,
                    promo_id,
                ).fetchone()
                return None if updated is None else updated[0]
        except psycopg.errors.UniqueViolation as exc:  # lost a race with another admin
            raise ConflictError(
                "That promo code already exists.", error_code="PROMO_CODE_TAKEN"
            ) from exc

    def soft_delete_promo(self, promo_id: int) -> bool:
        with self._tx() as cur:
            return (
                cur.execute(
                    "UPDATE Promo_Codes SET Status = 0 WHERE Id = ? AND Status = 1", promo_id
                ).rowcount
                > 0
            )
