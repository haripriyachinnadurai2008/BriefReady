"""Authentication endpoints: signup, login (rate-limited), me, logout, profile, and password."""

import re
import uuid
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import (
    check_login_rate_limit,
    clear_failed_logins,
    create_access_token,
    get_client_ip,
    get_current_user,
    hash_password,
    record_failed_login,
    validate_password_strength,
    verify_password,
)
from app.core.config import get_settings
from app.core.errors import AppError, ValidationAppError
from app.database.session import get_db
from app.models.project import AppSettings, User
from app.services.seed_service import seed_demo_user_and_sample_project

router = APIRouter(prefix="/api/auth", tags=["auth"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _user_to_dict(user: User) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


class SignupRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=8, max_length=200)
    role: str = Field(default="Freelancer", pattern="^(Freelancer|Agency|Student team)$")


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=200)
    remember_me: bool = False


class ProfileUpdateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    role: str = Field(..., pattern="^(Freelancer|Agency|Student team)$")


class PasswordUpdateRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=200)
    new_password: str = Field(..., min_length=8, max_length=200)


@router.post("/signup", status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Session = Depends(get_db)):
    clean_name = payload.name.strip()
    clean_email = payload.email.strip().lower()

    if not clean_name:
        raise ValidationAppError("Full name is required.")
    if not _EMAIL_RE.match(clean_email):
        raise ValidationAppError("Please enter a valid email address.")

    pw_err = validate_password_strength(payload.password)
    if pw_err:
        raise ValidationAppError(pw_err)

    existing = db.query(User).filter(User.email == clean_email).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email is already registered.",
        )

    user = User(
        id=str(uuid.uuid4()),
        name=clean_name,
        email=clean_email,
        password_hash=hash_password(payload.password),
        role=payload.role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token, expires_in = create_access_token(user.id, user.email, remember_me=False)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in_seconds": expires_in,
        "user": _user_to_dict(user),
    }


@router.post("/login")
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    clean_email = payload.email.strip().lower()
    ip = get_client_ip(request)
    check_login_rate_limit(ip, clean_email)

    user = db.query(User).filter(User.email == clean_email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        record_failed_login(ip, clean_email)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )

    clear_failed_logins(ip, clean_email)
    token, expires_in = create_access_token(user.id, user.email, remember_me=payload.remember_me)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in_seconds": expires_in,
        "user": _user_to_dict(user),
    }


@router.post("/demo-login")
def demo_login(db: Session = Depends(get_db)):
    """Sign into the local demonstration account (disabled on Vercel/production deployments)."""
    settings = get_settings()
    if not settings.demo_auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo login and demo credentials are disabled in this deployment. Please sign up or log in.",
        )
    demo_user, sample_proj = seed_demo_user_and_sample_project(db)
    token, expires_in = create_access_token(demo_user.id, demo_user.email, remember_me=False)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in_seconds": expires_in,
        "user": _user_to_dict(demo_user),
        "demo_project_id": sample_proj.id if sample_proj else None,
    }


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user)):
    return _user_to_dict(current_user)


@router.post("/logout")
def logout(current_user: User = Depends(get_current_user)):
    return {"ok": True, "message": "Logged out."}


@router.put("/profile")
def update_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    clean_name = payload.name.strip()
    if not clean_name:
        raise ValidationAppError("Name cannot be empty.")

    current_user.name = clean_name
    current_user.role = payload.role

    # Sync profile fields on settings row if present
    settings_row = db.query(AppSettings).filter(AppSettings.id == current_user.id).first()
    if settings_row:
        settings_row.profile_name = clean_name
        settings_row.profile_role = payload.role

    db.commit()
    db.refresh(current_user)
    return _user_to_dict(current_user)


@router.put("/password")
def change_password(
    payload: PasswordUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise AppError("Current password is incorrect.", status_code=400, code="wrong_password")

    pw_err = validate_password_strength(payload.new_password)
    if pw_err:
        raise ValidationAppError(pw_err)

    current_user.password_hash = hash_password(payload.new_password)
    db.commit()
    return {"ok": True, "message": "Password updated successfully."}
