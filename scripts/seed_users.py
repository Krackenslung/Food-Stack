"""Create the admin/staff/customer/driver @foodstack.local test users (local or dev databases only)."""

import os
import sys

import bcrypt

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from backend.Infrastructure import database

USERS = [
    ("Admin", "User", "admin@foodstack.local", "Admin123!", "admin"),
    ("Staff", "User", "staff@foodstack.local", "Staff123!", "staff"),
    ("Test", "Customer", "customer@foodstack.local", "Customer123!", "customer"),
    ("Delivery", "Driver", "driver@foodstack.local", "Driver123!", "driver"),
]

with database.connect() as conn:
    cursor = conn.cursor()
    for name, lastname, email, password, role in USERS:
        if cursor.execute("SELECT 1 FROM Users WHERE email = ?", email).fetchone():
            print(f"exists: {email}")
            continue
        password_hash = bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        new_id = cursor.execute(
            "INSERT INTO Users (name, lastname, phone_number, email, password_hash, role, status) "
            "VALUES (?, ?, ?, ?, ?, ?, 1) RETURNING id",
            name,
            lastname,
            "5551234567",
            email,
            password_hash,
            role,
        ).fetchone()[0]
        print(f"created: {email} (id {new_id})")
    conn.commit()
