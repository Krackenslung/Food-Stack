"""SQL adapter for device sessions: ``Devices`` joined to ``Users``."""

from backend.Infrastructure.sql_common import SqlBase


class SqlDeviceRepository(SqlBase):
    def device_for_user(self, user_id: int) -> dict | None:
        rows = self._query(
            "SELECT Id, Session_Epoch, Type FROM Devices WHERE User_Id = ? AND Status = 1",
            user_id,
        )
        return (
            {"id": rows[0].Id, "epoch": rows[0].Session_Epoch, "type": rows[0].Type}
            if rows
            else None
        )

    def session_valid(self, user_id: int, device_id: int, epoch: int) -> bool:
        rows = self._query(
            "SELECT 1 FROM Devices d JOIN Users u ON u.id = d.User_Id "
            "WHERE d.Id = ? AND d.User_Id = ? AND d.Status = 1 AND d.Session_Epoch = ? "
            "AND u.status = 1",
            device_id,
            user_id,
            epoch,
        )
        return bool(rows)
