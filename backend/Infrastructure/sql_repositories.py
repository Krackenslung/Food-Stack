"""PostgreSQL implementations of the repository Protocols in ``Services/ports.py``.

Raw parameterized SQL over psycopg, borrowing a pooled connection per call. Every write that
touches more than one table runs in a single transaction. ``connect`` is injectable so the
integration tests can point the repositories at a scratch database.
"""

from decimal import Decimal

from psycopg.errors import UniqueViolation

from backend.errors import ConflictError
from backend.Infrastructure.sql_common import SqlBase, to_decimal
from backend.Services.order_service import validate_transition
from backend.Services.ports import (
    CatalogIngredient,
    CatalogProduct,
    IdempotencyConflict,
    OrderRecord,
    PromoRecord,
    UserRecord,
)

# ---- catalog --------------------------------------------------------------------------------


class SqlCatalogRepository(SqlBase):
    def get_products(self, product_ids: list[int]) -> dict[int, CatalogProduct]:
        ids = sorted({int(i) for i in product_ids})
        if not ids:
            return {}
        marks = ",".join("?" for _ in ids)
        products: dict[int, CatalogProduct] = {}
        for row in self._query(
            f"SELECT Id, Name, Price, Allow_Customization, Is_Available, Publish_Status, Stock "
            f"FROM Products WHERE Status = 1 AND Id IN ({marks})",
            *ids,
        ):
            products[row.Id] = CatalogProduct(
                id=row.Id,
                name=row.Name,
                price=to_decimal(row.Price),
                allow_customization=bool(row.Allow_Customization),
                is_available=bool(row.Is_Available),
                publish_status=row.Publish_Status,
                stock=row.Stock,
            )
        if products:
            marks = ",".join("?" for _ in products)
            for row in self._query(
                f"SELECT pi.Id, pi.Product_Id, pi.Default_Ingredients, pi.Max_Ingredients, "
                f"pi.Is_Removable, i.Extra_Price FROM Product_Ingredients pi "
                f"JOIN Ingredients i ON i.Id = pi.Ingredient_Id "
                f"WHERE pi.Status = 1 AND i.Status = 1 AND pi.Product_Id IN ({marks}) "
                f"ORDER BY pi.Sort_Order, pi.Id",
                *products,
            ):
                products[row.Product_Id].ingredients.append(
                    CatalogIngredient(
                        product_ingredient_id=row.Id,
                        extra_price=to_decimal(row.Extra_Price),
                        default=row.Default_Ingredients,
                        max=row.Max_Ingredients,
                        removable=bool(row.Is_Removable),
                    )
                )
        return products

    def get_promo(self, code: str) -> PromoRecord | None:
        rows = self._query(
            "SELECT Id, Code, Status, Percent_Off, Amount_Off, Min_Subtotal, First_Order_Only, "
            "Max_Redemptions, Times_Redeemed, Starts_At, Expires_At "
            "FROM Promo_Codes WHERE Code = ? "
            "ORDER BY Status DESC, Id DESC LIMIT 1",  # a live row first
            code,
        )
        if not rows:
            return None
        r = rows[0]
        return PromoRecord(
            id=r.Id,
            code=r.Code,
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

    def has_prior_order_for_email(self, email: str) -> bool:
        rows = self._query(
            "SELECT 1 FROM Orders WHERE lower(Contact_Email) = lower(?) "
            "AND (Payment_Status = 'paid' OR Status = 'completed') LIMIT 1",
            email,
        )
        return bool(rows)

    def has_prior_order(self, user_id: int) -> bool:
        rows = self._query(
            "SELECT 1 FROM Orders WHERE User_Id = ? "
            "AND (Payment_Status = 'paid' OR Status = 'completed') LIMIT 1",
            user_id,
        )
        return bool(rows)


# ---- orders ---------------------------------------------------------------------------------


def _record(row) -> OrderRecord:
    return OrderRecord(
        id=row.Id,
        user_id=row.User_Id,
        total=to_decimal(row.Total),
        currency=row.Currency,
        status=row.Status,
        payment_status=row.Payment_Status,
        payment_method=row.Payment_Method,
        stripe_payment_intent_id=row.Stripe_Payment_Intent_Id,
        promo_code_id=row.Promo_Code_Id,
        guest_token=row.Guest_Token,
        channel=row.Channel,
        created_by_user_id=row.Created_By_User_Id,
    )


ORDER_COLUMNS = (
    "Id, User_Id, Total, Currency, Status, Payment_Status, Payment_Method, "
    "Stripe_Payment_Intent_Id, Promo_Code_Id, Guest_Token, Channel, Created_By_User_Id"
)


class SqlOrderRepository(SqlBase):
    # ---- reads ----
    def get_order(self, order_id: int) -> OrderRecord | None:
        rows = self._query(f"SELECT {ORDER_COLUMNS} FROM Orders WHERE Id = ?", order_id)
        return _record(rows[0]) if rows else None

    def total_refunded(self, order_id: int) -> Decimal:
        rows = self._query(
            "SELECT COALESCE(SUM(Amount), 0) FROM Payments "
            "WHERE Order_Id = ? AND Kind = 'refund' AND Payment_State = 'succeeded'",
            order_id,
        )
        return to_decimal(rows[0][0])

    def find_order_by_key(self, idempotency_key: str) -> OrderRecord | None:
        rows = self._query(
            f"SELECT {ORDER_COLUMNS} FROM Orders WHERE Idempotency_Key = ?", idempotency_key
        )
        return _record(rows[0]) if rows else None

    # ---- create ----
    def create_order(self, draft: dict) -> OrderRecord:
        try:
            return self._insert_order(draft)
        except UniqueViolation as exc:
            # Only the idempotency key can collide here (the guest token is random).
            if draft.get("idempotency_key") and "idempotency" in str(exc).lower():
                raise IdempotencyConflict from exc
            raise

    def _insert_order(self, draft: dict) -> OrderRecord:
        quote = draft["quote"]
        contact = draft["contact"]
        with self._tx() as cur:
            order_id = cur.execute(
                "INSERT INTO Orders (User_Id, Total, Status, Payment_Status, Payment_Method, "
                "Fulfillment_Type, Contact_Name, Contact_Phone, Contact_Email, Delivery_Address, "
                "Scheduled_For, Currency, Subtotal, Discount, Service_Fee, Delivery_Fee, Tax, "
                "Promo_Code_Id, Guest_Token, Channel, Created_By_User_Id, Device_Id, "
                "Idempotency_Key, Table_Id, Table_Name) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING Id",
                draft["user_id"],
                quote.total,
                draft["status"],
                draft["payment_status"],
                draft["payment_method"],
                draft["fulfillment_type"],
                contact["name"],
                contact["phone"],
                contact["email"],
                draft["delivery_address"],
                draft["scheduled_for"],
                draft["currency"],
                quote.subtotal,
                quote.discount,
                quote.service_fee,
                quote.delivery_fee,
                quote.tax,
                draft["promo_code_id"],
                draft.get("guest_token"),
                draft.get("channel", "web"),
                draft.get("created_by_user_id"),
                draft.get("device_id"),
                draft.get("idempotency_key"),
                draft.get("table_id"),
                draft.get("table_name"),
            ).fetchone()[0]

            for item in draft["items"]:
                line_id = cur.execute(
                    "INSERT INTO Order_Products (Order_Id, Product_Id, Quantity, Price, Notes) "
                    "VALUES (?,?,?,?,?) RETURNING Id",
                    order_id,
                    item["product_id"],
                    item["quantity"],
                    item["unit_price"],
                    item.get("notes") or None,
                ).fetchone()[0]
                for choice in item["ingredients"]:
                    cur.execute(
                        "INSERT INTO Order_Product_Ingredients (Order_Product_Id, "
                        "Product_Ingredient_Id, Quantity, Unit_Extra_Price) VALUES (?,?,?,?)",
                        line_id,
                        choice["product_ingredient_id"],
                        choice["quantity"],
                        choice["extra_price"],
                    )

            self._history(
                cur,
                order_id,
                None,
                draft["status"],
                draft["user_id"] or draft.get("created_by_user_id"),
            )
            if draft["consume_on_create"]:
                self._consume(cur, order_id)
            row = cur.execute(
                f"SELECT {ORDER_COLUMNS} FROM Orders WHERE Id = ?", order_id
            ).fetchone()
            return _record(row)

    def save_payment_intent(self, order_id: int, intent_id: str) -> None:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Orders SET Stripe_Payment_Intent_Id = ?, Updated_At = now() WHERE Id = ?",
                intent_id,
                order_id,
            )

    # ---- webhook idempotency ----
    def claim_stripe_event(self, event_id: str, event_type: str, order_id: int | None) -> bool:
        with self._conn() as conn:
            try:
                conn.cursor().execute(
                    "INSERT INTO Stripe_Events (Event_Id, Type, Order_Id) VALUES (?,?,?)",
                    event_id,
                    event_type,
                    order_id,
                )
                conn.commit()
                return True
            except UniqueViolation:
                conn.rollback()
                return False

    def release_stripe_event(self, event_id: str) -> None:
        with self._tx() as cur:
            cur.execute("DELETE FROM Stripe_Events WHERE Event_Id = ?", event_id)

    # ---- payment outcomes ----
    def mark_paid(self, order_id: int, *, intent_id: str, amount: Decimal) -> None:
        with self._tx() as cur:
            current = cur.execute(
                "SELECT Status, Currency FROM Orders WHERE Id = ? FOR UPDATE", order_id
            ).fetchone()
            self._payment_row(cur, order_id, "charge", intent_id, amount, current.Currency)
            cur.execute(
                "UPDATE Orders SET Payment_Status = 'paid', Stripe_Payment_Intent_Id = ?, "
                "Updated_At = now() WHERE Id = ?",
                intent_id,
                order_id,
            )
            if current.Status == "pending_payment":
                cur.execute("UPDATE Orders SET Status = 'received' WHERE Id = ?", order_id)
                self._history(cur, order_id, "pending_payment", "received", None)
                self._consume(cur, order_id)

    def mark_payment_failed(self, order_id: int, intent_id: str) -> None:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Orders SET Payment_Status = 'failed', Updated_At = now() "
                "WHERE Id = ? AND Payment_Status <> 'paid'",
                order_id,
            )

    def mark_cancelled(
        self, order_id: int, *, actor_user_id: int | None, reason: str | None
    ) -> None:
        with self._tx() as cur:
            current = cur.execute(
                "SELECT Status, Payment_Status FROM Orders WHERE Id = ? FOR UPDATE", order_id
            ).fetchone()
            # Checked again now that the row is locked: the caller validated an earlier read.
            if current.Status == "cancelled":
                return
            if current.Payment_Status != "refunded":  # money already returned: always cancel
                validate_transition(current.Status, "cancelled", "system")
            cur.execute(
                "UPDATE Orders SET Status = 'cancelled', Cancel_Reason = ?, "
                "Updated_At = now() WHERE Id = ?",
                reason,
                order_id,
            )
            self._history(cur, order_id, current.Status, "cancelled", actor_user_id, reason)
            self._restore(cur, order_id)

    def record_late_payment_refunded(
        self, order_id: int, *, intent_id: str, refund_id: str, amount: Decimal
    ) -> None:
        with self._tx() as cur:
            currency = (
                cur.execute("SELECT Currency FROM Orders WHERE Id = ?", order_id)
                .fetchone()
                .Currency
            )
            self._payment_row(cur, order_id, "charge", intent_id, amount, currency)
            self._payment_row(cur, order_id, "refund", refund_id, amount, currency)
            cur.execute(
                "UPDATE Orders SET Payment_Status = 'refunded', Stripe_Payment_Intent_Id = ?, "
                "Updated_At = now() WHERE Id = ?",
                intent_id,
                order_id,
            )

    def record_refund(self, order_id: int, *, refund_id: str, amount: Decimal, full: bool) -> None:
        with self._tx() as cur:
            currency = (
                cur.execute("SELECT Currency FROM Orders WHERE Id = ?", order_id)
                .fetchone()
                .Currency
            )
            self._payment_row(cur, order_id, "refund", refund_id, amount, currency)
            if full:
                cur.execute(
                    "UPDATE Orders SET Payment_Status = 'refunded', "
                    "Updated_At = now() WHERE Id = ?",
                    order_id,
                )

    # ---- status moves made by staff (used by the kitchen and the admin drawer) ----
    def change_status(
        self, order_id: int, target: str, *, actor_user_id: int | None, note: str | None = None
    ) -> str:
        """Set the status and write the history row. The caller has validated the transition
        for the actor; it is checked again here, once the row is locked, so two people acting on
        the same order cannot both win."""
        with self._tx() as cur:
            current = cur.execute(
                "SELECT Status FROM Orders WHERE Id = ? FOR UPDATE", order_id
            ).fetchone()
            validate_transition(current.Status, target, "system")
            cur.execute(
                "UPDATE Orders SET Status = ?, Updated_At = now() WHERE Id = ?",
                target,
                order_id,
            )
            self._history(cur, order_id, current.Status, target, actor_user_id, note)
            if target == "cancelled":
                self._restore(cur, order_id)
            elif current.Status == "pending_payment" and target == "received":
                self._consume(cur, order_id)
            return current.Status

    # ---- helpers (all run inside the caller's transaction) ----
    @staticmethod
    def _history(cur, order_id, from_status, to_status, user_id, note=None) -> None:
        cur.execute(
            "INSERT INTO Order_Status_History (Order_Id, From_Status, To_Status, "
            "Changed_By_User_Id, Note) VALUES (?,?,?,?,?)",
            order_id,
            from_status,
            to_status,
            user_id,
            note,
        )

    @staticmethod
    def _payment_row(cur, order_id, kind, ref, amount, currency, provider="stripe") -> None:
        cur.execute(
            "INSERT INTO Payments (Order_Id, Kind, Provider, Provider_Ref, Amount, Currency) "
            "SELECT ?, ?, ?, ?, ?, ? "
            "WHERE NOT EXISTS (SELECT 1 FROM Payments WHERE Provider_Ref = ? AND Kind = ?)",
            order_id,
            kind,
            provider,
            ref,
            amount,
            currency,
            ref,
            kind,
        )

    @staticmethod
    def _consume(cur, order_id: int) -> None:
        """Decrement stock and count the promo redemption, once per order."""
        flag = cur.execute(
            "SELECT Stock_Consumed, Promo_Code_Id FROM Orders WHERE Id = ? FOR UPDATE",
            order_id,
        ).fetchone()
        if flag.Stock_Consumed:
            return
        lines = cur.execute(
            "SELECT Product_Id, SUM(Quantity) AS Qty FROM Order_Products "
            "WHERE Order_Id = ? GROUP BY Product_Id ORDER BY Product_Id",
            order_id,
        ).fetchall()
        for line in lines:
            # NO KEY: inserting the order lines already holds a KEY SHARE lock on the product (the
            # foreign key). A plain FOR UPDATE conflicts with everyone else's and two customers
            # buying the same product at once would deadlock.
            stock = cur.execute(
                "SELECT Stock, Name FROM Products WHERE Id = ? FOR NO KEY UPDATE",
                line.Product_Id,
            ).fetchone()
            if stock.Stock is None:
                continue
            if stock.Stock < line.Qty:
                raise ConflictError(
                    f"Only {stock.Stock} of {stock.Name} left.", error_code="INSUFFICIENT_STOCK"
                )
            cur.execute(
                "UPDATE Products SET Stock = Stock - ?, Updated_At = now() WHERE Id = ?",
                line.Qty,
                line.Product_Id,
            )
        if flag.Promo_Code_Id is not None:
            cur.execute(
                "UPDATE Promo_Codes SET Times_Redeemed = Times_Redeemed + 1 WHERE Id = ?",
                flag.Promo_Code_Id,
            )
        cur.execute("UPDATE Orders SET Stock_Consumed = 1 WHERE Id = ?", order_id)

    @staticmethod
    def _restore(cur, order_id: int) -> None:
        flag = cur.execute(
            "SELECT Stock_Consumed FROM Orders WHERE Id = ? FOR UPDATE", order_id
        ).fetchone()
        if not flag.Stock_Consumed:
            return
        # Same lock order as _consume, so a cancellation and a new order cannot deadlock.
        cur.execute(
            "SELECT Id FROM Products WHERE Id IN "
            "(SELECT Product_Id FROM Order_Products WHERE Order_Id = ?) "
            "ORDER BY Id FOR NO KEY UPDATE",
            order_id,
        )
        cur.execute(
            "UPDATE Products p SET Stock = p.Stock + l.Qty, Updated_At = now() "
            "FROM (SELECT Product_Id, SUM(Quantity) AS Qty "
            "FROM Order_Products WHERE Order_Id = ? GROUP BY Product_Id) l "
            "WHERE l.Product_Id = p.Id AND p.Stock IS NOT NULL",
            order_id,
        )
        cur.execute("UPDATE Orders SET Stock_Consumed = 0 WHERE Id = ?", order_id)


# ---- users ----------------------------------------------------------------------------------


def _user(row) -> UserRecord:
    return UserRecord(
        id=row.id,
        name=row.name,
        lastname=row.lastname,
        email=row.email,
        role=row.role,
        status=int(row.status),
        google_sub=row.google_sub,
        auth_provider=row.auth_provider,
    )


USER_COLUMNS = "id, name, lastname, email, role, status, google_sub, auth_provider"


class SqlUserRepository(SqlBase):
    def find_by_google_sub(self, google_sub: str) -> UserRecord | None:
        rows = self._query(f"SELECT {USER_COLUMNS} FROM Users WHERE google_sub = ?", google_sub)
        return _user(rows[0]) if rows else None

    def find_by_email(self, email: str) -> UserRecord | None:
        rows = self._query(f"SELECT {USER_COLUMNS} FROM Users WHERE LOWER(email) = LOWER(?)", email)
        return _user(rows[0]) if rows else None

    def create_google_user(
        self, *, email: str, name: str, lastname: str, google_sub: str, avatar_url: str | None
    ) -> UserRecord:
        with self._tx() as cur:
            row = cur.execute(
                "INSERT INTO Users (name, lastname, email, password_hash, role, google_sub, "
                "auth_provider, avatar_url, status) "
                "VALUES (?,?,?,NULL,'customer',?,'google',?,1) RETURNING id",
                name,
                lastname,
                email,
                google_sub,
                avatar_url,
            ).fetchone()
            return _user(
                cur.execute(f"SELECT {USER_COLUMNS} FROM Users WHERE id = ?", row[0]).fetchone()
            )

    def link_google(self, user_id: int, *, google_sub: str, avatar_url: str | None) -> UserRecord:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Users SET google_sub = ?, avatar_url = COALESCE(?, avatar_url) "
                "WHERE id = ?",
                google_sub,
                avatar_url,
                user_id,
            )
            return _user(
                cur.execute(f"SELECT {USER_COLUMNS} FROM Users WHERE id = ?", user_id).fetchone()
            )

    def touch_login(self, user_id: int) -> None:
        with self._tx() as cur:
            cur.execute("UPDATE Users SET last_login_at = now() WHERE id = ?", user_id)


# ---- account (password sign-in and profile) ------------------------------------------------

PROFILE_COLUMNS = (
    "id, name, lastname, email, role, status, preferred_language, preferred_theme, password_hash"
)


def _profile(row) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "lastname": row.lastname,
        "email": row.email,
        "role": row.role,
        "status": int(row.status),
        "preferred_language": row.preferred_language,
        "preferred_theme": row.preferred_theme,
        "password_hash": row.password_hash,
    }


class SqlAccountRepository(SqlUserRepository):
    def find_credentials(self, email: str) -> dict | None:
        rows = self._query(
            f"SELECT {PROFILE_COLUMNS} FROM Users WHERE LOWER(email) = LOWER(?)", email
        )
        return _profile(rows[0]) if rows else None

    def get_profile(self, user_id: int) -> dict | None:
        rows = self._query(f"SELECT {PROFILE_COLUMNS} FROM Users WHERE id = ?", user_id)
        return _profile(rows[0]) if rows else None

    def create_password_user(
        self, *, name: str, lastname: str, phone: str | None, email: str, password_hash: str
    ) -> int:
        with self._tx() as cur:
            return cur.execute(
                "INSERT INTO Users (name, lastname, phone_number, email, password_hash, role, "
                "auth_provider, status) VALUES "
                "(?,?,?,?,?,'customer','password',1) RETURNING id",
                name,
                lastname,
                phone,
                email,
                password_hash,
            ).fetchone()[0]

    def update_profile(self, user_id: int, changes: dict) -> None:
        allowed = {"name", "phone_number", "preferred_language", "preferred_theme"}
        columns = [c for c in changes if c in allowed]
        if not columns:
            return
        sets = ", ".join(f"{c} = ?" for c in columns)
        with self._tx() as cur:
            cur.execute(
                f"UPDATE Users SET {sets} WHERE id = ?",
                *[changes[c] for c in columns],
                user_id,
            )
