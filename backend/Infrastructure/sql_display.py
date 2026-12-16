"""SQL adapter for the customer-facing display (F-02). Needs migration 018."""

import json
from datetime import datetime, timedelta

from psycopg.errors import UniqueViolation

from backend.Infrastructure.sql_common import SqlBase, iso, money

SEEN_EVERY = timedelta(seconds=10)  # Last_Seen_At is refreshed at most this often per display


class SqlDisplayRepository(SqlBase):
    def register(self, register_id: int | None) -> dict | None:
        if register_id is None:
            rows = self._query(
                "SELECT Id, Name FROM Registers WHERE Status = 1 ORDER BY Id LIMIT 1"
            )
        else:
            rows = self._query(
                "SELECT Id, Name FROM Registers WHERE Id = ? AND Status = 1", register_id
            )
        return {"id": rows[0].Id, "name": rows[0].Name} if rows else None

    # ---- pairing -----------------------------------------------------------------------------

    def create_pairing(self, pairing_hash, code, expires_at, now) -> bool:
        try:
            with self._tx() as cur:
                cur.execute(
                    "UPDATE Display_Pairings SET Status = 0 "
                    "WHERE Used_At IS NULL AND Status = 1 AND Expires_At <= ?",
                    now,
                )
                cur.execute(
                    "INSERT INTO Display_Pairings (Pairing_Hash, Code, Expires_At) VALUES (?,?,?)",
                    pairing_hash,
                    code,
                    expires_at,
                )
        except UniqueViolation:
            return False
        return True

    def pending_pairings(self, now: datetime) -> int:
        return self._query(
            "SELECT COUNT(*) AS N FROM Display_Pairings "
            "WHERE Used_At IS NULL AND Status = 1 AND Expires_At > ?",
            now,
        )[0].N

    def pair_with_code(self, code, register_id, now) -> dict | None:
        with self._tx() as cur:
            pairing = cur.execute(
                "SELECT Id FROM Display_Pairings WHERE Code = ? AND Used_At IS NULL "
                "AND Status = 1 AND Expires_At > ? FOR UPDATE",
                code,
                now,
            ).fetchone()
            if pairing is None:
                return None
            count = (
                cur.execute(
                    "SELECT COUNT(*) AS N FROM Devices "
                    "WHERE Type = 'cfd' AND Register_Id = ? AND Status = 1",
                    register_id,
                )
                .fetchone()
                .N
            )
            name = f"Display {count + 1}"
            device_id = (
                cur.execute(
                    "INSERT INTO Devices (Type, Name, Register_Id) "
                    "VALUES ('cfd', ?, ?) RETURNING Id",
                    name,
                    register_id,
                )
                .fetchone()
                .Id
            )
            cur.execute(
                "UPDATE Display_Pairings SET Used_At = ?, Register_Id = ?, Device_Id = ? "
                "WHERE Id = ?",
                now,
                register_id,
                device_id,
                pairing.Id,
            )
        return {"id": device_id, "name": name, "registerId": register_id}

    def claim_pairing(self, pairing_hash, token_hash, now) -> str:
        with self._tx() as cur:
            row = cur.execute(
                "SELECT Id, Device_Id, Delivered_At, Expires_At, Status FROM Display_Pairings "
                "WHERE Pairing_Hash = ? FOR UPDATE",
                pairing_hash,
            ).fetchone()
            if row is None:
                return "unknown"
            if row.Device_Id is None:
                return "expired" if row.Status == 0 or row.Expires_At <= now else "waiting"
            if row.Delivered_At is not None:
                return "delivered"
            cur.execute("UPDATE Display_Pairings SET Delivered_At = ? WHERE Id = ?", now, row.Id)
            cur.execute("UPDATE Devices SET Token_Hash = ? WHERE Id = ?", token_hash, row.Device_Id)
            return "paired"

    def device_by_token(self, token_hash, now) -> dict | None:
        rows = self._query(
            "SELECT d.Id, d.Register_Id, d.Last_Seen_At, r.Name FROM Devices d "
            "JOIN Registers r ON r.Id = d.Register_Id "
            "WHERE d.Token_Hash = ? AND d.Type = 'cfd' AND d.Status = 1 AND r.Status = 1",
            token_hash,
        )
        if not rows:
            return None
        row = rows[0]
        if row.Last_Seen_At is None or now - row.Last_Seen_At > SEEN_EVERY:
            with self._tx() as cur:
                cur.execute("UPDATE Devices SET Last_Seen_At = ? WHERE Id = ?", now, row.Id)
        return {"id": row.Id, "registerId": row.Register_Id, "registerName": row.Name}

    def displays(self, register_id) -> list[dict]:
        rows = self._query(
            "SELECT Id, Name, Last_Seen_At FROM Devices "
            "WHERE Type = 'cfd' AND Register_Id = ? AND Status = 1 ORDER BY Id",
            register_id,
        )
        return [{"id": r.Id, "name": r.Name, "lastSeenAt": iso(r.Last_Seen_At)} for r in rows]

    def unpair(self, device_id) -> bool:
        with self._tx() as cur:
            done = cur.execute(
                "UPDATE Devices SET Status = 0, Token_Hash = NULL "
                "WHERE Id = ? AND Type = 'cfd' AND Status = 1",
                device_id,
            )
            return done.rowcount == 1

    # ---- state -------------------------------------------------------------------------------

    def publish(self, register_id, state) -> int:
        with self._tx() as cur:
            row = cur.execute(
                "INSERT INTO Register_Display_State (Register_Id, State) VALUES (?, ?::jsonb) "
                "ON CONFLICT (Register_Id) DO UPDATE SET State = EXCLUDED.State, "
                "Version = Register_Display_State.Version + 1, Updated_At = now() "
                "WHERE Register_Display_State.State IS DISTINCT FROM EXCLUDED.State "
                "RETURNING Version",
                register_id,
                json.dumps(state),
            ).fetchone()
            if row is not None:
                return row.Version
            return (
                cur.execute(
                    "SELECT Version FROM Register_Display_State WHERE Register_Id = ?", register_id
                )
                .fetchone()
                .Version
            )

    def read_state(self, register_id):
        rows = self._query(
            "SELECT Version, State FROM Register_Display_State WHERE Register_Id = ?", register_id
        )
        if not rows:
            return 0, None
        state = rows[0].State
        return rows[0].Version, json.loads(state) if isinstance(state, str) else state

    # ---- receipt -----------------------------------------------------------------------------

    def receipt_token(self, order_id, candidate, created_by=None) -> str | None:
        with self._tx() as cur:
            row = cur.execute(
                "SELECT Receipt_Token, Created_By_User_Id FROM Orders WHERE Id = ? FOR UPDATE",
                order_id,
            ).fetchone()
            if row is None or (created_by is not None and row.Created_By_User_Id != created_by):
                return None
            if row.Receipt_Token:
                return row.Receipt_Token
            cur.execute("UPDATE Orders SET Receipt_Token = ? WHERE Id = ?", candidate, order_id)
        return candidate

    def receipt(self, token, lang) -> dict | None:
        rows = self._query(
            "SELECT Id, Order_Number, Datetime, Currency, Subtotal, Discount, Service_Fee, "
            "Delivery_Fee, Tax, Total, Payment_Method FROM Orders WHERE Receipt_Token = ?",
            token,
        )
        if not rows:
            return None
        o = rows[0]
        lines = self._query(
            "SELECT COALESCE(pt.Name, p.Name) AS Name, op.Quantity, "
            "op.Price * op.Quantity + COALESCE((SELECT SUM(opi.Quantity * opi.Unit_Extra_Price) "
            "  FROM Order_Product_Ingredients opi JOIN Product_Ingredients pi "
            "  ON pi.Id = opi.Product_Ingredient_Id WHERE opi.Order_Product_Id = op.Id "
            "  AND opi.Quantity > pi.Default_Ingredients), 0) AS LineTotal "
            "FROM Order_Products op JOIN Products p ON p.Id = op.Product_Id "
            "LEFT JOIN Product_Translations pt ON pt.Product_Id = p.Id AND pt.Lang = ? "
            "WHERE op.Order_Id = ? ORDER BY op.Id",
            lang,
            o.Id,
        )
        return {
            "orderNumber": o.Order_Number,
            "date": iso(o.Datetime),
            "currency": (o.Currency or "usd").upper(),
            "paymentMethod": o.Payment_Method,
            "lines": [
                {"name": r.Name, "quantity": r.Quantity, "lineTotal": money(r.LineTotal)}
                for r in lines
            ],
            "subtotal": money(o.Subtotal),
            "discount": money(o.Discount),
            "serviceFee": money(o.Service_Fee),
            "deliveryFee": money(o.Delivery_Fee),
            "tax": money(o.Tax),
            "total": money(o.Total),
        }
