"""Read models and writes behind the admin Categories, Ingredients, Customers and Reports screens.

Aggregation happens in SQL Server. "Valid" orders are the ones that count as sales: everything
except ``cancelled`` and ``pending_payment``. All times are UTC. Soft delete only (Status = 0).
"""

import re
from datetime import datetime, timedelta
from decimal import Decimal

from backend.errors import ConflictError, RecordNotFoundException
from backend.Infrastructure.sql_admin import iso, lang_of, money
from backend.Infrastructure.sql_repositories import _Base

VALID = "o.Status NOT IN ('cancelled', 'pending_payment')"
SEGMENTS = ("vip", "repeat", "new", "inactive")


def _num(value) -> Decimal:
    return Decimal(str(value or 0))


def _qty(value) -> str:
    """Stock quantities: drop trailing zeros (4.20 -> 4.2, 140.00 -> 140)."""
    text = format(_num(value).normalize(), "f")
    return text


def _pct(part, whole) -> float:
    return 0.0 if not whole else round(float(part) / float(whole) * 100, 1)


def _delta(current, previous) -> float:
    return (
        0.0
        if not previous
        else round((float(current) - float(previous)) / float(previous) * 100, 1)
    )


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:50]


class SqlBusinessRepository(_Base):
    # ---- categories -----------------------------------------------------------------------

    def categories(self, lang: str, now: datetime) -> dict:
        since = now.replace(tzinfo=None) - timedelta(days=30)
        sales = {
            r.Category_Id: _num(r.Revenue)
            for r in self._query(
                "SELECT p.Category_Id, SUM(op.Quantity * op.Price) AS Revenue "
                "FROM dbo.Order_Products op JOIN dbo.Orders o ON o.Id = op.Order_Id "
                f"JOIN dbo.Products p ON p.Id = op.Product_Id WHERE {VALID} AND o.Created_At >= ? "
                "GROUP BY p.Category_Id",
                since,
            )
        }
        total_sales = sum(sales.values(), Decimal("0"))
        rows = self._query(
            "SELECT c.Id, c.Slug, COALESCE(ct.Name, c.Name) AS Name, c.Sort_Order, c.Is_Visible "
            "FROM dbo.Categories c "
            "LEFT JOIN dbo.Category_Translations ct ON ct.Category_Id = c.Id AND ct.Lang = ? "
            "WHERE c.Status = 1 AND c.Slug IS NOT NULL ORDER BY c.Sort_Order, c.Id",
            lang,
        )
        products: dict[int, list] = {}
        for r in self._query(
            "SELECT p.Category_Id, COALESCE(pt.Name, p.Name) AS Name, p.Image "
            "FROM dbo.Products p "
            "LEFT JOIN dbo.Product_Translations pt ON pt.Product_Id = p.Id AND pt.Lang = ? "
            "WHERE p.Status = 1 ORDER BY p.Id",
            lang,
        ):
            products.setdefault(r.Category_Id, []).append(r)

        items = []
        for r in rows:
            mine = products.get(r.Id, [])
            items.append(
                {
                    "id": r.Id,
                    "slug": r.Slug,
                    "name": r.Name,
                    "sortOrder": r.Sort_Order,
                    "isVisible": bool(r.Is_Visible),
                    "productCount": len(mine),
                    "productNames": [p.Name for p in mine[:3]],
                    "image": next((p.Image for p in mine if p.Image), ""),
                    "salesShare": _pct(sales.get(r.Id, 0), total_sales),
                }
            )
        top = max(items, key=lambda i: i["salesShare"], default=None)
        visible = [i for i in items if i["isVisible"]]
        return {
            "items": items,
            "stats": {
                "categories": len(items),
                "products": sum(i["productCount"] for i in visible),
                "hidden": len(items) - len(visible),
                "topCategory": (
                    {"name": top["name"], "share": top["salesShare"]}
                    if top and top["salesShare"] > 0
                    else None
                ),
            },
        }

    def category_names(self, category_id: int) -> dict | None:
        row = self._query(
            "SELECT Id, Slug, Name, Is_Visible FROM dbo.Categories WHERE Id = ? AND Status = 1",
            category_id,
        )
        if not row:
            return None
        names = {
            r.Lang: r.Name
            for r in self._query(
                "SELECT Lang, Name FROM dbo.Category_Translations WHERE Category_Id = ?",
                category_id,
            )
        }
        return {
            "id": row[0].Id,
            "slug": row[0].Slug,
            "isVisible": bool(row[0].Is_Visible),
            "names": {"en": names.get("en", row[0].Name), "es": names.get("es", row[0].Name)},
        }

    def save_category(self, category_id: int | None, names: dict, visible: bool) -> int:
        with self._tx() as cur:
            if category_id is None:
                slug = slugify(names["en"]) or "category"
                taken = cur.execute("SELECT 1 FROM dbo.Categories WHERE Slug = ?", slug).fetchone()
                if taken:
                    raise ConflictError(
                        "That category already exists.", error_code="CATEGORY_TAKEN"
                    )
                last = cur.execute(
                    "SELECT COALESCE(MAX(Sort_Order), 0) FROM dbo.Categories WHERE Status = 1"
                ).fetchone()[0]
                category_id = cur.execute(
                    "INSERT INTO dbo.Categories (Name, Slug, Sort_Order, Is_Visible) "
                    "OUTPUT INSERTED.Id VALUES (?, ?, ?, ?)",
                    names["en"],
                    slug,
                    last + 1,
                    int(visible),
                ).fetchone()[0]
            else:
                n = cur.execute(
                    "UPDATE dbo.Categories SET Name = ?, Is_Visible = ? WHERE Id = ? AND Status = 1",
                    names["en"],
                    int(visible),
                    category_id,
                ).rowcount
                if n == 0:
                    raise RecordNotFoundException(f"Category {category_id} not found.")
            for lang in ("en", "es"):
                cur.execute(
                    "MERGE dbo.Category_Translations AS t USING (SELECT ? AS Id, ? AS Lang) AS s "
                    "ON t.Category_Id = s.Id AND t.Lang = s.Lang "
                    "WHEN MATCHED THEN UPDATE SET Name = ? "
                    "WHEN NOT MATCHED THEN INSERT (Category_Id, Lang, Name) VALUES (s.Id, s.Lang, ?);",
                    category_id,
                    lang,
                    names[lang],
                    names[lang],
                )
        return category_id

    def set_category_visible(self, category_id: int, value: bool) -> None:
        with self._tx() as cur:
            n = cur.execute(
                "UPDATE dbo.Categories SET Is_Visible = ? WHERE Id = ? AND Status = 1",
                int(value),
                category_id,
            ).rowcount
            if n == 0:
                raise RecordNotFoundException(f"Category {category_id} not found.")

    def live_category_ids(self) -> list[int]:
        return [
            r.Id
            for r in self._query(
                "SELECT Id FROM dbo.Categories WHERE Status = 1 AND Slug IS NOT NULL "
                "ORDER BY Sort_Order, Id"
            )
        ]

    def reorder_categories(self, ids: list[int]) -> None:
        with self._tx() as cur:
            for position, category_id in enumerate(ids, start=1):
                cur.execute(
                    "UPDATE dbo.Categories SET Sort_Order = ? WHERE Id = ? AND Status = 1",
                    position,
                    category_id,
                )

    # ---- ingredients ----------------------------------------------------------------------

    def ingredients_overview(
        self,
        group: str | None,
        q: str | None,
        page: int,
        page_size: int,
        lang: str,
        state_filter: str | None = None,
    ) -> dict:
        rows = self._query(
            "SELECT i.Id, i.Code, COALESCE(it.Name, i.Name) AS Name, i.Group_Name, i.Unit, i.Cost, "
            "i.Stock, i.Reorder_Threshold, i.Extra_Price, "
            "(SELECT COUNT(DISTINCT pi.Product_Id) FROM dbo.Product_Ingredients pi "
            " JOIN dbo.Products p ON p.Id = pi.Product_Id AND p.Status = 1 "
            " WHERE pi.Ingredient_Id = i.Id AND pi.Status = 1) AS UsedIn "
            "FROM dbo.Ingredients i "
            "LEFT JOIN dbo.Ingredient_Translations it ON it.Ingredient_Id = i.Id AND it.Lang = ? "
            "WHERE i.Status = 1 ORDER BY i.Id",
            lang,
        )

        def state(r) -> str:
            if _num(r.Stock) == 0:
                return "out"
            return "low" if _num(r.Stock) <= _num(r.Reorder_Threshold) else "in"

        groups: dict[str, int] = {}
        for r in rows:
            groups[r.Group_Name] = groups.get(r.Group_Name, 0) + 1
        needle = (q or "").strip().lower()
        shown = [
            r
            for r in rows
            if (not group or group == "all" or r.Group_Name == group)
            and (not state_filter or state(r) == state_filter)
            and (not needle or needle in r.Name.lower() or needle in r.Code.lower())
        ]
        blocked = self._query(
            "SELECT COUNT(DISTINCT pi.Product_Id) FROM dbo.Product_Ingredients pi "
            "JOIN dbo.Ingredients i ON i.Id = pi.Ingredient_Id AND i.Status = 1 AND i.Stock = 0 "
            "JOIN dbo.Products p ON p.Id = pi.Product_Id AND p.Status = 1 "
            "WHERE pi.Status = 1 AND pi.Default_Ingredients > 0"
        )[0][0]
        start = (page - 1) * page_size
        return {
            "items": [
                {
                    "id": r.Id,
                    "code": r.Code,
                    "name": r.Name,
                    "group": r.Group_Name,
                    "unit": r.Unit,
                    "cost": money(r.Cost),
                    "stock": _qty(r.Stock),
                    "reorderThreshold": _qty(r.Reorder_Threshold),
                    "extraPrice": money(r.Extra_Price),
                    "usedIn": r.UsedIn,
                    "state": state(r),
                }
                for r in shown[start : start + page_size]
            ],
            "page": page,
            "pageSize": page_size,
            "total": len(shown),
            "groupCounts": {"all": len(rows), **groups},
            "stats": {
                "tracked": len(rows),
                "lowStock": sum(1 for r in rows if state(r) == "low"),
                "outOfStock": sum(1 for r in rows if state(r) == "out"),
                "blockedProducts": blocked,
                "inventoryValue": money(
                    sum((_num(r.Stock) * _num(r.Cost) for r in rows), Decimal(0))
                ),
            },
        }

    def ingredient(self, ingredient_id: int) -> dict | None:
        rows = self._query(
            "SELECT Id, Name, Group_Name, Unit, Cost, Stock, Reorder_Threshold, Extra_Price "
            "FROM dbo.Ingredients WHERE Id = ? AND Status = 1",
            ingredient_id,
        )
        if not rows:
            return None
        r = rows[0]
        names = {
            t.Lang: t.Name
            for t in self._query(
                "SELECT Lang, Name FROM dbo.Ingredient_Translations WHERE Ingredient_Id = ?",
                ingredient_id,
            )
        }
        return {
            "id": r.Id,
            "names": {"en": names.get("en", r.Name), "es": names.get("es", r.Name)},
            "group": r.Group_Name,
            "unit": r.Unit,
            "cost": money(r.Cost),
            "stock": _qty(r.Stock),
            "reorderThreshold": _qty(r.Reorder_Threshold),
            "extraPrice": money(r.Extra_Price),
        }

    def save_ingredient(self, ingredient_id: int | None, data: dict) -> int:
        values = (
            data["group"],
            data["unit"],
            data["cost"],
            data["stock"],
            data["reorderThreshold"],
            data["extraPrice"],
        )
        with self._tx() as cur:
            if ingredient_id is None:
                if cur.execute(
                    "SELECT 1 FROM dbo.Ingredients WHERE Status = 1 AND Name = ?",
                    data["names"]["en"],
                ).fetchone():
                    raise ConflictError(
                        "That ingredient already exists.", error_code="INGREDIENT_TAKEN"
                    )
                ingredient_id = cur.execute(
                    "INSERT INTO dbo.Ingredients (Name, Group_Name, Unit, Cost, Stock, "
                    "Reorder_Threshold, Extra_Price) OUTPUT INSERTED.Id VALUES (?, ?, ?, ?, ?, ?, ?)",
                    data["names"]["en"],
                    *values,
                ).fetchone()[0]
            else:
                n = cur.execute(
                    "UPDATE dbo.Ingredients SET Name = ?, Group_Name = ?, Unit = ?, Cost = ?, "
                    "Stock = ?, Reorder_Threshold = ?, Extra_Price = ? WHERE Id = ? AND Status = 1",
                    data["names"]["en"],
                    *values,
                    ingredient_id,
                ).rowcount
                if n == 0:
                    raise RecordNotFoundException(f"Ingredient {ingredient_id} not found.")
            for lang in ("en", "es"):
                cur.execute(
                    "MERGE dbo.Ingredient_Translations AS t USING (SELECT ? AS Id, ? AS Lang) AS s "
                    "ON t.Ingredient_Id = s.Id AND t.Lang = s.Lang "
                    "WHEN MATCHED THEN UPDATE SET Name = ? "
                    "WHEN NOT MATCHED THEN INSERT (Ingredient_Id, Lang, Name) VALUES (s.Id, s.Lang, ?);",
                    ingredient_id,
                    lang,
                    data["names"][lang],
                    data["names"][lang],
                )
        return ingredient_id

    def soft_delete_ingredient(self, ingredient_id: int) -> None:
        with self._tx() as cur:
            n = cur.execute(
                "UPDATE dbo.Ingredients SET Status = 0 WHERE Id = ? AND Status = 1", ingredient_id
            ).rowcount
            if n == 0:
                raise RecordNotFoundException(f"Ingredient {ingredient_id} not found.")

    # ---- customers ------------------------------------------------------------------------

    @staticmethod
    def _customers_cte(now: datetime, rules: dict) -> tuple[str, list]:
        """One row per live customer with order totals and the segment (see customer_segment)."""
        sql = (
            "WITH agg AS (SELECT u.id AS Id, u.name AS Name, u.lastname AS Lastname, "
            "u.email AS Email, u.created_at AS Joined, COUNT(o.Id) AS Orders, "
            "COALESCE(SUM(o.Total), 0) AS Spent, MAX(o.Created_At) AS LastOrder "
            "FROM dbo.Users u LEFT JOIN dbo.Orders o ON o.User_Id = u.id AND " + VALID + " "
            "WHERE u.role = 'customer' AND u.status = 1 "
            "GROUP BY u.id, u.name, u.lastname, u.email, u.created_at), "
            "seg AS (SELECT *, CASE "
            "WHEN (Orders > 0 AND LastOrder < DATEADD(day, -?, ?)) "
            "  OR (Orders = 0 AND Joined < DATEADD(day, -?, ?)) THEN 'inactive' "
            "WHEN Spent >= ? THEN 'vip' WHEN Orders > 1 THEN 'repeat' ELSE 'new' END AS Segment "
            "FROM agg) "
        )
        params = [
            rules["inactive_days"],
            now,
            rules["new_days"],
            now,
            rules["vip_min_spend"],
        ]
        return sql, params

    def customers(
        self, segment: str | None, q: str | None, page: int, page_size: int, now: datetime, rules
    ) -> dict:
        now = now.replace(tzinfo=None)
        cte, params = self._customers_cte(now, rules)
        counts = {s: 0 for s in SEGMENTS}
        for r in self._query(cte + "SELECT Segment, COUNT(*) FROM seg GROUP BY Segment", *params):
            counts[r[0]] = r[1]
        where, extra = [], []
        if segment in SEGMENTS:
            where.append("Segment = ?")
            extra.append(segment)
        if q:
            where.append(
                "(Name LIKE ? OR Lastname LIKE ? OR Email LIKE ? OR CONCAT(Name, ' ', Lastname) LIKE ?)"
            )
            extra += [f"%{q}%"] * 4
        clause = (" WHERE " + " AND ".join(where)) if where else ""
        total = self._query(cte + f"SELECT COUNT(*) FROM seg{clause}", *params, *extra)[0][0]
        rows = self._query(
            cte
            + f"SELECT * FROM seg{clause} ORDER BY Spent DESC, Id OFFSET ? ROWS FETCH NEXT ? ROWS ONLY",
            *params,
            *extra,
            (page - 1) * page_size,
            page_size,
        )

        month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        new_month = self._query(
            "SELECT COUNT(*) FROM dbo.Users WHERE role = 'customer' AND status = 1 AND created_at >= ?",
            month_start,
        )[0][0]
        repeat_base, repeat = self._query(
            cte
            + "SELECT COUNT(CASE WHEN Orders > 0 THEN 1 END), COUNT(CASE WHEN Orders > 1 THEN 1 END) FROM seg",
            *params,
        )[0]
        cur_start, prev_start = now - timedelta(days=30), now - timedelta(days=60)
        avg = self._query(
            "SELECT COALESCE(SUM(CASE WHEN o.Created_At >= ? THEN o.Total END), 0), "
            "COUNT(CASE WHEN o.Created_At >= ? THEN 1 END), "
            "COALESCE(SUM(CASE WHEN o.Created_At < ? THEN o.Total END), 0), "
            "COUNT(CASE WHEN o.Created_At < ? THEN 1 END) "
            f"FROM dbo.Orders o WHERE {VALID} AND o.Created_At >= ?",
            cur_start,
            cur_start,
            cur_start,
            cur_start,
            prev_start,
        )[0]
        aov = _num(avg[0]) / avg[1] if avg[1] else Decimal(0)
        prev_aov = _num(avg[2]) / avg[3] if avg[3] else Decimal(0)
        overall = self._query(f"SELECT COALESCE(AVG(o.Total), 0) FROM dbo.Orders o WHERE {VALID}")[
            0
        ][0]
        return {
            "items": [
                {
                    "id": r.Id,
                    "name": f"{r.Name} {r.Lastname}".strip(),
                    "email": r.Email,
                    "orders": r.Orders,
                    "totalSpent": money(r.Spent),
                    "avgOrder": money(_num(r.Spent) / r.Orders) if r.Orders else money(0),
                    "lastOrderAt": iso(r.LastOrder),
                    "segment": r.Segment,
                }
                for r in rows
            ],
            "page": page,
            "pageSize": page_size,
            "total": total,
            "segmentCounts": {"all": sum(counts.values()), **counts},
            "stats": {
                "total": sum(counts.values()),
                "newThisMonth": new_month,
                "repeatRate": _pct(repeat, repeat_base),
                "avgOrderValue": {
                    "value": money(aov if avg[1] else overall),
                    "deltaPct": _delta(aov, prev_aov),
                },
                "inactive": counts["inactive"],
            },
        }

    # ---- reports --------------------------------------------------------------------------

    def report(self, days: int, lang: str, now: datetime) -> dict:
        now = now.replace(tzinfo=None)
        start = (now - timedelta(days=days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
        prev_start = start - timedelta(days=days)
        end = now + timedelta(days=1)

        def totals(a, b):
            row = self._query(
                "SELECT COALESCE(SUM(CASE WHEN o.Status NOT IN ('cancelled','pending_payment') "
                "THEN o.Total END), 0), "
                "COUNT(CASE WHEN o.Status NOT IN ('cancelled','pending_payment') THEN 1 END), "
                "COUNT(CASE WHEN o.Status = 'cancelled' THEN 1 END) "
                "FROM dbo.Orders o WHERE o.Created_At >= ? AND o.Created_At < ?",
                a,
                b,
            )[0]
            return _num(row[0]), int(row[1]), int(row[2])

        revenue, orders, cancelled = totals(start, end)
        p_revenue, p_orders, p_cancelled = totals(prev_start, start)
        ticket = revenue / orders if orders else Decimal(0)
        p_ticket = p_revenue / p_orders if p_orders else Decimal(0)

        per_day = {
            r.Day: (_num(r.Revenue), r.N)
            for r in self._query(
                "SELECT CAST(o.Created_At AS DATE) AS Day, SUM(o.Total) AS Revenue, COUNT(*) AS N "
                f"FROM dbo.Orders o WHERE {VALID} AND o.Created_At >= ? "
                "GROUP BY CAST(o.Created_At AS DATE)",
                start,
            )
        }
        series = []
        for i in range(days):
            day = (start + timedelta(days=i)).date()
            rev, n = per_day.get(day, (Decimal(0), 0))
            series.append({"date": day.isoformat(), "revenue": money(rev), "orders": n})
        peak = max(series, key=lambda s: Decimal(s["revenue"]))

        cat_rows = self._query(
            "SELECT c.Id, COALESCE(ct.Name, c.Name) AS Name, SUM(op.Quantity * op.Price) AS Revenue "
            "FROM dbo.Order_Products op JOIN dbo.Orders o ON o.Id = op.Order_Id "
            "JOIN dbo.Products p ON p.Id = op.Product_Id "
            "JOIN dbo.Categories c ON c.Id = p.Category_Id "
            "LEFT JOIN dbo.Category_Translations ct ON ct.Category_Id = c.Id AND ct.Lang = ? "
            f"WHERE {VALID} AND o.Created_At >= ? "
            "GROUP BY c.Id, ct.Name, c.Name ORDER BY Revenue DESC",
            lang,
            start,
        )
        cat_total = sum((_num(r.Revenue) for r in cat_rows), Decimal(0))

        prev_revenue_by_product = {
            r.Id: _num(r.Revenue)
            for r in self._query(
                "SELECT p.Id, SUM(op.Quantity * op.Price) AS Revenue "
                "FROM dbo.Order_Products op JOIN dbo.Orders o ON o.Id = op.Order_Id "
                "JOIN dbo.Products p ON p.Id = op.Product_Id "
                f"WHERE {VALID} AND o.Created_At >= ? AND o.Created_At < ? GROUP BY p.Id",
                prev_start,
                start,
            )
        }
        top = self._query(
            "SELECT TOP 5 p.Id, p.Sku, COALESCE(pt.Name, p.Name) AS Name, p.Image, "
            "COALESCE(ct.Name, c.Name) AS CatName, SUM(op.Quantity) AS Units, "
            "SUM(op.Quantity * op.Price) AS Revenue "
            "FROM dbo.Order_Products op JOIN dbo.Orders o ON o.Id = op.Order_Id "
            "JOIN dbo.Products p ON p.Id = op.Product_Id "
            "JOIN dbo.Categories c ON c.Id = p.Category_Id "
            "LEFT JOIN dbo.Product_Translations pt ON pt.Product_Id = p.Id AND pt.Lang = ? "
            "LEFT JOIN dbo.Category_Translations ct ON ct.Category_Id = c.Id AND ct.Lang = ? "
            f"WHERE {VALID} AND o.Created_At >= ? "
            "GROUP BY p.Id, p.Sku, pt.Name, p.Name, p.Image, ct.Name, c.Name ORDER BY Revenue DESC",
            lang,
            lang,
            start,
        )
        return {
            "from": start.date().isoformat(),
            "to": now.date().isoformat(),
            "kpis": {
                "revenue": {"value": money(revenue), "deltaPct": _delta(revenue, p_revenue)},
                "orders": {"value": str(orders), "deltaPct": _delta(orders, p_orders)},
                "avgTicket": {"value": money(ticket), "deltaPct": _delta(ticket, p_ticket)},
                "cancelled": {
                    "value": str(cancelled),
                    "deltaPct": _delta(cancelled, p_cancelled),
                    "pctOfOrders": _pct(cancelled, orders + cancelled),
                },
            },
            "series": series,
            "peak": {"date": peak["date"], "revenue": peak["revenue"]},
            "byCategory": [
                {
                    "id": r.Id,
                    "name": r.Name,
                    "revenue": money(r.Revenue),
                    "sharePct": _pct(r.Revenue, cat_total),
                }
                for r in cat_rows
            ],
            "topProducts": [
                {
                    "rank": i,
                    "productId": r.Id,
                    "name": r.Name,
                    "sku": r.Sku or "",
                    "image": r.Image or "",
                    "category": r.CatName,
                    "units": r.Units,
                    "revenue": money(r.Revenue),
                    "trendPct": (
                        None
                        if not prev_revenue_by_product.get(r.Id)
                        else _delta(r.Revenue, prev_revenue_by_product[r.Id])
                    ),
                }
                for i, r in enumerate(top, start=1)
            ],
        }


__all__ = ["SqlBusinessRepository", "lang_of"]
