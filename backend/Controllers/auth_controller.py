"""POST /api/auth/google: exchange a Google ID token for the same FoodStack session that
password login creates (HttpOnly cookie)."""

from flask import Blueprint, current_app, jsonify

from backend.Controllers._http import json_body, require_service
from backend.errors import ValidationError

auth_bp = Blueprint("auth_bp", __name__)

SESSION_SECONDS = 60 * 60 * 10


@auth_bp.route("/auth/google", methods=["POST"])
def google_login():
    auth = require_service(
        "auth",
        message="Google sign-in is not available.",
        error_code="GOOGLE_NOT_CONFIGURED",
    )

    token = json_body().get("idToken")
    if not isinstance(token, str) or not token.strip():
        raise ValidationError("idToken is required.", error_code="ID_TOKEN_REQUIRED")

    result = auth.login_with_google(token.strip())

    response = jsonify({"status": 0, "data": {"user": result["user"]}})
    response.set_cookie(
        "auth_token",
        result["token"],
        httponly=True,
        secure=current_app.config["FOODSTACK"].is_production,
        samesite="Lax",
        max_age=SESSION_SECONDS,
    )
    return response
