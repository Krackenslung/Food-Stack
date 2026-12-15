"""In-memory ``DeviceRepository``."""


class MemoryDevices:
    def __init__(self):
        self.by_user: dict[int, dict] = {}  # user_id -> {id, epoch, type, alive}
        self.disabled_users: set[int] = set()
        self.reads = 0

    def add(self, user_id: int, device_id: int, kind: str = "kiosk", epoch: int = 1):
        self.by_user[user_id] = {"id": device_id, "epoch": epoch, "type": kind, "alive": True}

    def device_for_user(self, user_id):
        device = self.by_user.get(user_id)
        if device is None or not device["alive"]:
            return None
        return {"id": device["id"], "epoch": device["epoch"], "type": device["type"]}

    def session_valid(self, user_id, device_id, epoch):
        self.reads += 1
        device = self.by_user.get(user_id)
        return bool(
            device
            and device["alive"]
            and device["id"] == device_id
            and device["epoch"] == epoch
            and user_id not in self.disabled_users
        )
