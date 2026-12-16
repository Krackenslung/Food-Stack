"""In-memory ``DisplayRepository`` (the SQL rules are tested against PostgreSQL in
test_sql_display.py)."""

from datetime import timedelta


class MemoryDisplay:
    def __init__(self):
        self.registers = {1: "Register 1", 2: "Register 2"}
        self.pairings: dict[str, dict] = {}
        self.devices: dict[int, dict] = {}
        self.states: dict[int, tuple[int, dict]] = {}
        self.orders = {7: {"token": None}}

    def register(self, register_id):
        rid = register_id if register_id is not None else min(self.registers)
        return {"id": rid, "name": self.registers[rid]} if rid in self.registers else None

    def create_pairing(self, pairing_hash, code, expires_at, now):
        for p in self.pairings.values():
            if p["code"] == code and p["device"] is None and p["expires"] > now:
                return False
        self.pairings[pairing_hash] = {
            "code": code,
            "expires": expires_at,
            "device": None,
            "delivered": False,
        }
        return True

    def pending_pairings(self, now):
        return sum(1 for p in self.pairings.values() if p["device"] is None and p["expires"] > now)

    def pair_with_code(self, code, register_id, now):
        for p in self.pairings.values():
            if p["code"] == code and p["device"] is None and p["expires"] > now:
                device_id = len(self.devices) + 1
                live = sum(
                    1 for d in self.devices.values() if d["register"] == register_id and d["alive"]
                )
                name = f"Display {live + 1}"
                self.devices[device_id] = {
                    "register": register_id,
                    "name": name,
                    "alive": True,
                    "token": None,
                    "seen": None,
                }
                p["device"] = device_id
                return {"id": device_id, "name": name, "registerId": register_id}
        return None

    def claim_pairing(self, pairing_hash, token_hash, now):
        p = self.pairings.get(pairing_hash)
        if p is None:
            return "unknown"
        if p["device"] is None:
            return "expired" if p["expires"] <= now else "waiting"
        if p["delivered"]:
            return "delivered"
        p["delivered"] = True
        self.devices[p["device"]]["token"] = token_hash
        return "paired"

    def device_by_token(self, token_hash, now):
        for device_id, d in self.devices.items():
            if d["alive"] and d["token"] == token_hash:
                d["seen"] = now
                return {
                    "id": device_id,
                    "registerId": d["register"],
                    "registerName": self.registers[d["register"]],
                }
        return None

    def displays(self, register_id):
        return [
            {"id": i, "name": d["name"], "lastSeenAt": None}
            for i, d in self.devices.items()
            if d["register"] == register_id and d["alive"]
        ]

    def unpair(self, device_id):
        d = self.devices.get(device_id)
        if not d or not d["alive"]:
            return False
        d["alive"], d["token"] = False, None
        return True

    def publish(self, register_id, state):
        version, current = self.states.get(register_id, (0, None))
        if current == state:
            return version
        self.states[register_id] = (version + 1, state)
        return version + 1

    def read_state(self, register_id):
        return self.states.get(register_id, (0, None))

    def receipt_token(self, order_id, candidate, created_by=None):
        order = self.orders.get(order_id)
        if order is None or (created_by is not None and order.get("by") != created_by):
            return None
        order["token"] = order["token"] or candidate
        return order["token"]

    def receipt(self, token, lang):
        for order in self.orders.values():
            if order["token"] == token:
                return {"orderNumber": "FS-0007", "lines": [], "total": "28.80"}
        return None


def later(minutes: float):
    return timedelta(minutes=minutes)
