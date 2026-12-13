"""Standard-library PBKDF2-SHA256 password hashing, HS256 JWT tokens, login rate limiting, and FastAPI dependency."""

import base64
from collections import defaultdict
import hashlib
import hmac
import json
import os
import re
import time
from typing import Dict, List, Optional, Tuple
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.database.session import get_db
from app.models.project import Project, User

PBKDF2_ITERATIONS = 240_000
TOKEN_EXPIRY_DEFAULT_SECONDS = 24 * 60 * 60
TOKEN_EXPIRY_REMEMBER_SECONDS = 7 * 24 * 60 * 60

RATE_LIMIT_MAX_ATTEMPTS = 5
RATE_LIMIT_WINDOW_SECONDS = 15 * 60
_FAILED_ATTEMPTS: Dict[Tuple[str, str], List[float]] = defaultdict(list)

bearer_scheme = HTTPBearer(auto_error=False)

_PASSWORD_LETTER_RE = re.compile(r"[A-Za-z]")
_PASSWORD_DIGIT_RE = re.compile(r"[0-9]")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


def validate_password_strength(password: str) -> Optional[str]:
    if len(password or "") < 8:
        return "Password must be at least 8 characters long."
    if not _PASSWORD_LETTER_RE.search(password or ""):
        return "Password must contain at least one letter."
    if not _PASSWORD_DIGIT_RE.search(password or ""):
        return "Password must contain at least one number."
    return None


def hash_password(password: str) -> str:
    """Hash password with PBKDF2-HMAC-SHA256 and a random 16-byte salt (>= 200,000 iterations)."""
    salt = os.urandom(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return (
        f"pbkdf2_sha256${PBKDF2_ITERATIONS}$"
        f"{base64.b64encode(salt).decode('ascii')}$"
        f"{base64.b64encode(digest).decode('ascii')}"
    )


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against stored PBKDF2-HMAC-SHA256 hash using constant-time hmac.compare_digest."""
    try:
        scheme, iter_str, salt_b64, digest_b64 = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = base64.b64decode(salt_b64.encode("ascii"))
        expected_digest = base64.b64decode(digest_b64.encode("ascii"))
        candidate_digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt,
            iterations,
        )
        return hmac.compare_digest(candidate_digest, expected_digest)
    except Exception:
        return False


def create_access_token(user_id: str, email: str, remember_me: bool = False) -> Tuple[str, int]:
    """Create a signed HS256 JWT token valid for 24 hours (or 7 days with remember_me)."""
    settings = get_settings()
    try:
        secret = settings.require_jwt_secret_bytes()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=str(exc),
        ) from exc
    now = int(time.time())
    ttl = TOKEN_EXPIRY_REMEMBER_SECONDS if remember_me else TOKEN_EXPIRY_DEFAULT_SECONDS
    exp = now + ttl

    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user_id,
        "email": email,
        "iat": now,
        "exp": exp,
    }
    signing_input = f"{_b64url_encode(json.dumps(header, separators=(',', ':')).encode('utf-8'))}.{_b64url_encode(json.dumps(payload, separators=(',', ':')).encode('utf-8'))}"
    signature = hmac.new(secret, signing_input.encode("ascii"), hashlib.sha256).digest()
    token = f"{signing_input}.{_b64url_encode(signature)}"
    return token, ttl


def decode_access_token(token: str) -> dict:
    """Verify HS256 JWT signature and expiry cleanly."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            raise ValueError("Invalid token structure")
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}"

        settings = get_settings()
        secret = settings.require_jwt_secret_bytes()
        expected_sig = hmac.new(secret, signing_input.encode("ascii"), hashlib.sha256).digest()
        provided_sig = _b64url_decode(sig_b64)

        if not hmac.compare_digest(expected_sig, provided_sig):
            raise ValueError("Invalid token signature")

        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) <= int(time.time()):
            raise ValueError("Token expired")
        return payload
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def check_login_rate_limit(ip: str, email: str) -> None:
    """Enforce max 5 failed login attempts per 15 minutes per (ip, email)."""
    now = time.time()
    cutoff = now - RATE_LIMIT_WINDOW_SECONDS
    key = (ip, email.strip().lower())
    recent = [ts for ts in _FAILED_ATTEMPTS[key] if ts > cutoff]
    _FAILED_ATTEMPTS[key] = recent
    if len(recent) >= RATE_LIMIT_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please wait 15 minutes and try again.",
        )


def record_failed_login(ip: str, email: str) -> None:
    key = (ip, email.strip().lower())
    _FAILED_ATTEMPTS[key].append(time.time())


def clear_failed_logins(ip: str, email: str) -> None:
    key = (ip, email.strip().lower())
    _FAILED_ATTEMPTS.pop(key, None)


def clear_all_rate_limits() -> None:
    _FAILED_ATTEMPTS.clear()


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """FastAPI dependency returning authenticated User or raising HTTP 401."""
    if not credentials or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(credentials.credentials)
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated user account not found.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_owned_project_or_404(db: Session, project_id: str, user_id: str) -> Project:
    """Return project only if it exists AND belongs to the given user_id."""
    project = (
        db.query(Project)
        .filter(Project.id == project_id, Project.user_id == user_id)
        .first()
    )
    if not project:
        raise NotFoundError("Project not found.")
    return project
