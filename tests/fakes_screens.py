"""In-memory ``ScreensRepository`` (the SQL rules are tested against PostgreSQL in
test_sql_devices_admin.py). It also drives a ``MemoryDevices`` so a sign-out takes effect."""

from backend.errors import ConflictError


class MemoryScreens:
    def __init__(self, devices=None):
        self.devices = devices  # tests.fakes_devices.MemoryDevices
        self.rows: dict[int, dict] = {}
        self.emails: set[str] = set()
        self.next_id = 1
        self.users: dict[int, dict] = {}  # user id -> {email, hash, status}
        self.boards: dict[int, dict] = {}  # board user -> {draft, published}
        self.beats: dict[tuple[int, int], dict] = {}
        self.products = {"bbq bacon burger": 11, "baja shrimp burrito": 12, "baja fish burger": 13}
        self.orders = {"preparing": ["FS-1001"], "ready": ["FS-1000"]}
        self.menu = []
        self.epoch_calls = 0

    # ---- devices ----
    def _shape(self, row):
        user = self.users.get(row["userId"]) if row["userId"] else None
        return {
            **{k: row[k] for k in ("id", "userId", "type", "name", "location", "orientation")},
            "registerId": row.get("registerId"),
            "registerName": None,
            "lastSeenAt": row.get("lastSeenAt"),
            "online": bool(row.get("online")),
            "email": user["email"] if user else None,
            "disabled": bool(user and user["status"] != 1),
        }

    def list_devices(self):
        return [self._shape(r) for r in self.rows.values() if r["status"] == 1]

    def get_device(self, device_id):
        row = self.rows.get(device_id)
        return self._shape(row) if row and row["status"] == 1 else None

    def add_cfd(self, name="Display 1"):
        """A customer display made by F-02: no account, extra columns the listing must ignore."""
        device_id = self.next_id
        self.next_id += 1
        self.rows[device_id] = {
            "id": device_id,
            "userId": None,
            "type": "cfd",
            "name": name,
            "location": None,
            "orientation": "landscape",
            "registerId": 1,
            "token_hash": "secret",
            "status": 1,
        }
        return device_id

    def create_device(self, kind, name, location, email, password_hash):
        if email in self.emails:
            raise ConflictError("taken", error_code="EMAIL_TAKEN")
        self.emails.add(email)
        user_id = 100 + self.next_id
        device_id = self.next_id
        self.next_id += 1
        self.users[user_id] = {"email": email, "hash": password_hash, "status": 1}
        self.rows[device_id] = {
            "id": device_id,
            "userId": user_id,
            "type": kind,
            "name": name,
            "location": location,
            "orientation": "landscape",
            "epoch": 1,
            "status": 1,
        }
        if self.devices is not None:
            self.devices.add(user_id, device_id, kind)
        if kind == "menu_board":
            self.boards[user_id] = {"draft": None, "published": None}
        return device_id

    def set_password(self, user_id, password_hash):
        self.users[user_id]["hash"] = password_hash

    def bump_epoch(self, device_id):
        self.epoch_calls += 1
        row = self.rows[device_id]
        row["epoch"] += 1
        if self.devices is not None:
            self.devices.by_user[row["userId"]]["epoch"] = row["epoch"]

    def update_device(self, device_id, changes):
        self.rows[device_id].update(changes)

    def set_disabled(self, user_id, disabled):
        self.users[user_id]["status"] = 0 if disabled else 1
        if self.devices is not None:
            (self.devices.disabled_users.add if disabled else self.devices.disabled_users.discard)(
                user_id
            )

    def retire_device(self, device_id):
        row = self.rows[device_id]
        row["status"] = 0
        if row["userId"]:
            self.users[row["userId"]]["status"] = 0
            if self.devices is not None:
                self.devices.by_user[row["userId"]]["alive"] = False

    # ---- boards ----
    def board_exists(self, board_user_id):
        return board_user_id in self.boards

    def get_screens(self, board_user_id, draft):
        return self.boards[board_user_id]["draft" if draft else "published"]

    def save_draft(self, board_user_id, count, orientation, screens):
        self.boards[board_user_id]["draft"] = {
            "screenCount": count,
            "orientation": orientation,
            "publishedAt": None,
            "screens": [dict(s) for s in screens],
        }

    def publish(self, board_user_id):
        board = self.boards[board_user_id]
        if board["draft"] is None:
            return False
        board["published"] = {
            **board["draft"],
            "screens": [dict(s) for s in board["draft"]["screens"]],
            "publishedAt": "2026-12-15T12:00:00Z",
        }
        return True

    def screen_status(self, board_user_id):
        return {
            n: {"online": b["online"], "lastSeenAt": b["seen"]}
            for (u, n), b in self.beats.items()
            if u == board_user_id
        }

    def heartbeat(self, board_user_id, screen_number, client_id):
        beat = self.beats.get((board_user_id, screen_number))
        if beat is None or not beat["online"]:
            self.beats[(board_user_id, screen_number)] = {
                "client": client_id,
                "online": True,
                "seen": "2026-12-15T12:00:00Z",
            }
            return False
        return bool(client_id and beat["client"] and beat["client"] != client_id)

    def find_product_ids(self, names):
        return {n: self.products[n] for n in names if n in self.products}

    def product_exists(self, product_id):
        return product_id in self.products.values() or product_id == 1

    def board_menu(self, lang):
        return self.menu

    def board_orders(self):
        return {**self.orders, "name": "must never leak", "total": "1.00"}
