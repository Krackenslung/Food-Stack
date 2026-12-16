"""SQL adapter for the screens admin (F-05) and the menu boards (F-04). Needs migrations 016 and
019. The device listing selects only the columns it needs, so extra columns that another feature
adds to ``Devices`` (a customer display's token hash) neither break it nor leak."""

from psycopg.errors import UniqueViolation

from backend.errors import ConflictError
from backend.Infrastructure.sql_common import SqlBase, iso, money

ONLINE_SQL = "d.Last_Seen_At IS NOT NULL AND d.Last_Seen_At > now() - interval '2 minutes'"
DEVICE_SELECT = (
    "SELECT d.Id, d.User_Id, d.Type, d.Name, d.Location, d.Register_Id, r.Name AS Register_Name, "
    "d.Orientation, d.Last_Seen_At, (" + ONLINE_SQL + ") AS Online, u.email AS Email, "
    "u.status AS User_Status FROM Devices d LEFT JOIN Users u ON u.id = d.User_Id "
    "LEFT JOIN Registers r ON r.Id = d.Register_Id WHERE d.Status = 1 "
)
BOARD_PRODUCTS = (
    "SELECT p.Id, COALESCE(pt.Name, p.Name) AS Name, "
    "COALESCE(pt.Description, p.Description) AS Description, p.Image, p.Price, p.Is_Available, "
    "p.Stock, c.Id AS CatId, c.Slug, COALESCE(ct.Name, c.Name) AS CatName "
    "FROM Products p JOIN Categories c ON c.Id = p.Category_Id "
    "LEFT JOIN Product_Translations pt ON pt.Product_Id = p.Id AND pt.Lang = ? "
    "LEFT JOIN Category_Translations ct ON ct.Category_Id = c.Id AND ct.Lang = ? "
    "WHERE p.Status = 1 AND c.Status = 1 AND c.Is_Visible = 1 AND c.Slug IS NOT NULL "
    "AND p.Publish_Status = 'active' ORDER BY c.Sort_Order, p.Id"
)


def _device(r) -> dict:
    return {
        "id": r.Id,
        "userId": r.User_Id,
        "type": r.Type,
        "name": r.Name,
        "location": r.Location,
        "registerId": r.Register_Id,
        "registerName": r.Register_Name,
        "orientation": r.Orientation,
        "lastSeenAt": iso(r.Last_Seen_At),
        "online": bool(r.Online),
        "email": r.Email,
        "disabled": r.User_Status is not None and int(r.User_Status) != 1,
    }


class SqlScreensRepository(SqlBase):
    # ---- devices ----
    def list_devices(self) -> list[dict]:
        return [_device(r) for r in self._query(DEVICE_SELECT + "ORDER BY d.Type, d.Id")]

    def get_device(self, device_id: int) -> dict | None:
        rows = self._query(DEVICE_SELECT + "AND d.Id = ?", device_id)
        return _device(rows[0]) if rows else None

    def create_device(self, kind, name, location, email, password_hash) -> int:
        try:
            with self._tx() as cur:
                user_id = cur.execute(
                    "INSERT INTO Users (name, lastname, email, password_hash, role, "
                    "auth_provider, status) VALUES (?, 'Device', ?, ?, ?, 'password', 1) "
                    "RETURNING id",
                    name,
                    email,
                    password_hash,
                    kind,
                ).fetchone()[0]
                return cur.execute(
                    "INSERT INTO Devices (User_Id, Type, Name, Location) VALUES (?,?,?,?) "
                    "RETURNING Id",
                    user_id,
                    kind,
                    name,
                    location,
                ).fetchone()[0]
        except UniqueViolation:
            raise ConflictError("That email is already in use.", error_code="EMAIL_TAKEN") from None

    def set_password(self, user_id: int, password_hash: str) -> None:
        with self._tx() as cur:
            cur.execute("UPDATE Users SET password_hash = ? WHERE id = ?", password_hash, user_id)

    def bump_epoch(self, device_id: int) -> None:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Devices SET Session_Epoch = Session_Epoch + 1 WHERE Id = ?", device_id
            )

    def update_device(self, device_id: int, changes: dict) -> None:
        allowed = {"name": "Name", "location": "Location", "orientation": "Orientation"}
        columns = [c for c in changes if c in allowed]
        if not columns:
            return
        sets = ", ".join(f"{allowed[c]} = ?" for c in columns)
        with self._tx() as cur:
            cur.execute(
                f"UPDATE Devices SET {sets} WHERE Id = ?",
                *[changes[c] for c in columns],
                device_id,
            )

    def set_disabled(self, user_id: int, disabled: bool) -> None:
        with self._tx() as cur:
            cur.execute("UPDATE Users SET status = ? WHERE id = ?", 0 if disabled else 1, user_id)

    def retire_device(self, device_id: int) -> None:
        with self._tx() as cur:
            row = cur.execute(
                "UPDATE Devices SET Status = 0 WHERE Id = ? RETURNING User_Id", device_id
            ).fetchone()
            if row is not None and row[0] is not None:
                cur.execute("UPDATE Users SET status = 0 WHERE id = ?", row[0])

    # ---- boards ----
    def board_exists(self, board_user_id: int) -> bool:
        return bool(
            self._query(
                "SELECT 1 FROM Devices WHERE User_Id = ? AND Type = 'menu_board' AND Status = 1",
                board_user_id,
            )
        )

    def get_screens(self, board_user_id: int, draft: bool) -> dict | None:
        rows = self._query(
            "SELECT Screen_Count, Screen_Number, Content_Key, Product_Id, Orientation, "
            "Published_At FROM Menu_Board_Screens WHERE Board_User_Id = ? AND Is_Draft = ? "
            "AND Status = 1 ORDER BY Screen_Number",
            board_user_id,
            1 if draft else 0,
        )
        if not rows:
            return None
        return {
            "screenCount": rows[0].Screen_Count,
            "orientation": rows[0].Orientation,
            "publishedAt": None if draft else iso(rows[0].Published_At),
            "screens": [
                {
                    "screenNumber": r.Screen_Number,
                    "contentKey": r.Content_Key,
                    "productId": r.Product_Id,
                }
                for r in rows
            ],
        }

    def save_draft(self, board_user_id, count, orientation, screens) -> None:
        with self._tx() as cur:
            # Screens above the new count are retired (Status = 0), never deleted.
            cur.execute(
                "UPDATE Menu_Board_Screens SET Status = 0 WHERE Board_User_Id = ? AND Is_Draft = 1 "
                "AND Status = 1 AND Screen_Number > ?",
                board_user_id,
                count,
            )
            for s in screens:
                cur.execute(
                    "INSERT INTO Menu_Board_Screens (Board_User_Id, Screen_Count, Screen_Number, "
                    "Content_Key, Product_Id, Orientation, Is_Draft) VALUES (?,?,?,?,?,?,1) "
                    "ON CONFLICT (Board_User_Id, Screen_Number, Is_Draft) WHERE Status = 1 "
                    "DO UPDATE SET Screen_Count = EXCLUDED.Screen_Count, "
                    "Content_Key = EXCLUDED.Content_Key, Product_Id = EXCLUDED.Product_Id, "
                    "Orientation = EXCLUDED.Orientation",
                    board_user_id,
                    count,
                    s["screenNumber"],
                    s["contentKey"],
                    s["productId"],
                    orientation,
                )
            # Rows kept (screens 1..count) must all carry the new count and orientation.
            cur.execute(
                "UPDATE Menu_Board_Screens SET Screen_Count = ?, Orientation = ? "
                "WHERE Board_User_Id = ? AND Is_Draft = 1 AND Status = 1",
                count,
                orientation,
                board_user_id,
            )

    def publish(self, board_user_id: int) -> bool:
        with self._tx() as cur:
            draft = cur.execute(
                "SELECT Screen_Count, Screen_Number, Content_Key, Product_Id, Orientation "
                "FROM Menu_Board_Screens WHERE Board_User_Id = ? AND Is_Draft = 1 AND Status = 1 "
                "ORDER BY Screen_Number FOR UPDATE",
                board_user_id,
            ).fetchall()
            if not draft:
                return False
            cur.execute(
                "UPDATE Menu_Board_Screens SET Status = 0 WHERE Board_User_Id = ? "
                "AND Is_Draft = 0 AND Status = 1",
                board_user_id,
            )
            for r in draft:
                cur.execute(
                    "INSERT INTO Menu_Board_Screens (Board_User_Id, Screen_Count, Screen_Number, "
                    "Content_Key, Product_Id, Orientation, Is_Draft, Published_At) "
                    "VALUES (?,?,?,?,?,?,0, now())",
                    board_user_id,
                    r.Screen_Count,
                    r.Screen_Number,
                    r.Content_Key,
                    r.Product_Id,
                    r.Orientation,
                )
        return True

    def screen_status(self, board_user_id: int) -> dict[int, dict]:
        rows = self._query(
            "SELECT Screen_Number, Last_Seen_At, Last_Seen_At > now() - interval '2 minutes' "
            "AS Online FROM Menu_Board_Heartbeats WHERE Board_User_Id = ? AND Status = 1",
            board_user_id,
        )
        return {
            r.Screen_Number: {"online": bool(r.Online), "lastSeenAt": iso(r.Last_Seen_At)}
            for r in rows
        }

    def heartbeat(self, board_user_id: int, screen_number: int, client_id: str | None) -> bool:
        with self._tx() as cur:
            cur.execute(
                "UPDATE Devices SET Last_Seen_At = now() WHERE User_Id = ? AND Status = 1",
                board_user_id,
            )
            row = cur.execute(
                "SELECT Client_Id, Last_Seen_At > now() - interval '2 minutes' AS Fresh "
                "FROM Menu_Board_Heartbeats WHERE Board_User_Id = ? AND Screen_Number = ? "
                "FOR UPDATE",
                board_user_id,
                screen_number,
            ).fetchone()
            if row is None:
                cur.execute(
                    "INSERT INTO Menu_Board_Heartbeats (Board_User_Id, Screen_Number, Client_Id) "
                    "VALUES (?,?,?) ON CONFLICT (Board_User_Id, Screen_Number) "
                    "DO UPDATE SET Client_Id = EXCLUDED.Client_Id, Last_Seen_At = now()",
                    board_user_id,
                    screen_number,
                    client_id,
                )
                return False
            if (
                row.Fresh
                and client_id is not None
                and row.Client_Id is not None
                and row.Client_Id != client_id
            ):
                return True  # another TV is alive on this number: allowed, but it must warn
            cur.execute(
                "UPDATE Menu_Board_Heartbeats SET Client_Id = ?, Last_Seen_At = now() "
                "WHERE Board_User_Id = ? AND Screen_Number = ?",
                client_id,
                board_user_id,
                screen_number,
            )
            return False

    def find_product_ids(self, names: list[str]) -> dict[str, int]:
        if not names:
            return {}
        rows = self._query(
            "SELECT lower(Name) AS N, MIN(Id) AS Id FROM Products WHERE Status = 1 "
            "AND lower(Name) IN (" + ",".join("?" * len(names)) + ") GROUP BY lower(Name)",
            *names,
        )
        return {r.N: r.Id for r in rows}

    def product_exists(self, product_id: int) -> bool:
        return bool(self._query("SELECT 1 FROM Products WHERE Id = ? AND Status = 1", product_id))

    def board_menu(self, lang: str) -> list[dict]:
        sections: dict[int, dict] = {}
        for r in self._query(BOARD_PRODUCTS, lang, lang):
            section = sections.setdefault(
                r.CatId,
                {"category": {"id": r.CatId, "slug": r.Slug, "name": r.CatName}, "products": []},
            )
            section["products"].append(
                {
                    "id": r.Id,
                    "name": r.Name,
                    "description": r.Description or "",
                    "image": r.Image or "",
                    "price": money(r.Price),
                    "category": r.Slug,
                    "soldOut": (not r.Is_Available) or (r.Stock is not None and r.Stock <= 0),
                }
            )
        return list(sections.values())

    def board_orders(self) -> dict:
        rows = self._query(
            "SELECT Order_Number, Status FROM Orders WHERE Order_Number IS NOT NULL "
            "AND Created_At > now() - interval '1 day' AND ("
            "Status IN ('received', 'preparing') "
            "OR (Status = 'ready' "
            "AND COALESCE(Updated_At, Created_At) > now() - interval '10 minutes')) "
            "ORDER BY Id LIMIT 200"
        )
        return {
            "preparing": [r.Order_Number for r in rows if r.Status in ("received", "preparing")],
            "ready": [r.Order_Number for r in rows if r.Status == "ready"],
        }
