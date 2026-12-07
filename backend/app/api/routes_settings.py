"""Global user settings endpoints backed by SQLite, with secret masking and safe validation."""

from datetime import datetime, timezone
import json
from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.config import get_settings
from app.core.errors import ValidationAppError
from app.database.session import get_db
from app.models.project import (
    ActivityLog,
    AppSettings,
    BriefShareLink,
    ClientLink,
    ClientReply,
    Project,
    ProjectVersion,
    User,
)
from app.rules.scoring_config import PILLARS

router = APIRouter(prefix="/api/settings", tags=["settings"])

DEFAULT_WEIGHTS: Dict[str, float] = {p.key: float(p.weight) for p in PILLARS}


def _mask_key(raw: str) -> str:
    clean = (raw or "").strip()
    if not clean:
        return ""
    if len(clean) <= 8:
        return "****"
    return f"{clean[:4]}{'*' * min(16, len(clean) - 8)}{clean[-4:]}"


def _get_or_create_settings(db: Session, user: Optional[User] = None) -> AppSettings:
    key_id = user.id if user else "default"
    row = db.query(AppSettings).filter(AppSettings.id == key_id).first()
    if not row:
        cfg = get_settings()
        row = AppSettings(
            id=key_id,
            profile_name=user.name if user else "",
            profile_role=user.role if user else "Freelancer",
            groq_model=cfg.GROQ_MODEL,
            pillar_weights=dict(DEFAULT_WEIGHTS),
        )
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def _serialize_settings(row: AppSettings) -> Dict[str, Any]:
    cfg = get_settings()
    stored_key = (row.groq_api_key or "").strip()
    env_key = (cfg.GROQ_API_KEY or "").strip() if cfg.is_groq_configured else ""
    effective_key = stored_key or env_key

    weights = row.pillar_weights or dict(DEFAULT_WEIGHTS)
    # Ensure all 5 pillar keys are present
    full_weights = {p.key: float(weights.get(p.key, p.weight)) for p in PILLARS}

    return {
        "profile_name": row.profile_name,
        "profile_role": row.profile_role,
        "default_domain": row.default_domain,
        "theme": row.theme,
        "accent_color": row.accent_color,
        "density": row.density,
        "analysis_mode_pref": row.analysis_mode_pref,
        "groq_model": row.groq_model or cfg.GROQ_MODEL,
        "has_api_key": bool(effective_key),
        "api_key_source": "settings" if stored_key else ("env" if env_key else "none"),
        "api_key_masked": _mask_key(stored_key) if stored_key else (_mask_key(env_key) if env_key else ""),
        "larger_text": bool(row.larger_text),
        "reduced_motion": bool(row.reduced_motion),
        "high_contrast": bool(row.high_contrast),
        "always_show_status_text": bool(row.always_show_status_text),
        "auto_redact_pii": bool(row.auto_redact_pii),
        "custom_weights_enabled": bool(row.custom_weights_enabled),
        "pillar_weights": full_weights,
        "pillar_labels": {p.key: p.label for p in PILLARS},
        "default_weights": dict(DEFAULT_WEIGHTS),
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


class SettingsUpdateRequest(BaseModel):
    profile_name: Optional[str] = Field(default=None, max_length=200)
    profile_role: Optional[str] = Field(default=None, pattern="^(Freelancer|Agency|Student team)$")
    default_domain: Optional[str] = Field(default=None, pattern="^(Website|App)$")
    theme: Optional[str] = Field(default=None, pattern="^(light|dark|system)$")
    accent_color: Optional[str] = Field(default=None, pattern="^(blue|violet|emerald|amber|rose)$")
    density: Optional[str] = Field(default=None, pattern="^(comfortable|compact)$")
    analysis_mode_pref: Optional[str] = Field(default=None, pattern="^(ai|groq|gemini|demo)$")
    groq_model: Optional[str] = Field(default=None, min_length=2, max_length=120)
    groq_api_key: Optional[str] = Field(default=None, max_length=300)
    clear_api_key: bool = False
    larger_text: Optional[bool] = None
    reduced_motion: Optional[bool] = None
    high_contrast: Optional[bool] = None
    always_show_status_text: Optional[bool] = None
    auto_redact_pii: Optional[bool] = None
    custom_weights_enabled: Optional[bool] = None
    pillar_weights: Optional[Dict[str, float]] = None

    @field_validator("pillar_weights")
    @classmethod
    def check_weights_sum(cls, v):
        if v is None:
            return v
        expected_keys = {p.key for p in PILLARS}
        if set(v.keys()) != expected_keys:
            raise ValueError("All 5 pillar keys are required.")
        if any(float(val) < 0 for val in v.values()):
            raise ValueError("Weights cannot be negative.")
        total = round(sum(float(val) for val in v.values()), 2)
        if abs(total - 100.0) > 0.01:
            raise ValueError(f"Pillar weights must sum to 100 (got {total}).")
        return {k: float(val) for k, val in v.items()}


class TestConnectionRequest(BaseModel):
    api_key: Optional[str] = Field(default=None, max_length=300)
    model: Optional[str] = Field(default=None, max_length=120)


@router.get("")
def get_app_settings(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = _get_or_create_settings(db, current_user)
    return _serialize_settings(row)


@router.put("")
def update_app_settings(
    payload: SettingsUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = _get_or_create_settings(db, current_user)

    if payload.profile_name is not None:
        row.profile_name = payload.profile_name.strip()
    if payload.profile_role is not None:
        row.profile_role = payload.profile_role
    if payload.default_domain is not None:
        row.default_domain = payload.default_domain
    if payload.theme is not None:
        row.theme = payload.theme
    if payload.accent_color is not None:
        row.accent_color = payload.accent_color
    if payload.density is not None:
        row.density = payload.density
    if payload.analysis_mode_pref is not None:
        row.analysis_mode_pref = payload.analysis_mode_pref
    if payload.groq_model is not None:
        row.groq_model = payload.groq_model.strip()

    # Never log API key! Empty string leaves existing key unchanged unless clear_api_key is True.
    if payload.clear_api_key:
        row.groq_api_key = ""
    elif payload.groq_api_key is not None and payload.groq_api_key.strip():
        row.groq_api_key = payload.groq_api_key.strip()

    if payload.larger_text is not None:
        row.larger_text = payload.larger_text
    if payload.reduced_motion is not None:
        row.reduced_motion = payload.reduced_motion
    if payload.high_contrast is not None:
        row.high_contrast = payload.high_contrast
    if payload.always_show_status_text is not None:
        row.always_show_status_text = payload.always_show_status_text
    if payload.auto_redact_pii is not None:
        row.auto_redact_pii = payload.auto_redact_pii

    if payload.custom_weights_enabled is not None:
        row.custom_weights_enabled = payload.custom_weights_enabled
        if not payload.custom_weights_enabled and payload.pillar_weights is None:
            row.pillar_weights = dict(DEFAULT_WEIGHTS)
    if payload.pillar_weights is not None:
        row.pillar_weights = payload.pillar_weights

    db.commit()
    db.refresh(row)
    return _serialize_settings(row)


@router.post("/test-connection")
def test_llm_connection(
    payload: TestConnectionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Test Groq connection using submitted or server-stored API key without logging secrets."""
    row = _get_or_create_settings(db, current_user)
    cfg = get_settings()
    key = (payload.api_key or "").strip() or (row.groq_api_key or "").strip() or (cfg.GROQ_API_KEY or "").strip()
    model = (payload.model or "").strip() or row.groq_model or cfg.GROQ_MODEL

    if not key:
        return {
            "ok": False,
            "model": model,
            "message": "No API key configured. BriefReady is running in offline rule-based Demo mode.",
        }

    try:
        from groq import Groq

        client = Groq(api_key=key, timeout=10.0)
        res = client.chat.completions.create(
            model=model,
            temperature=0.0,
            max_tokens=8,
            messages=[{"role": "user", "content": "Reply with OK"}],
        )
        reply = (res.choices[0].message.content or "").strip()
        return {
            "ok": True,
            "model": model,
            "message": f"Connected successfully to Groq ({model}). Reply: {reply or 'OK'}",
        }
    except Exception as exc:
        err_name = exc.__class__.__name__
        return {
            "ok": False,
            "model": model,
            "message": f"Connection failed ({err_name}). Check API key, model name, or network connectivity.",
        }


@router.get("/export-all")
def export_all_data(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Download all stored projects, versions, replies, share links, activities, and sanitized settings for current user."""
    row = _get_or_create_settings(db, current_user)
    projects = db.query(Project).filter(Project.user_id == current_user.id).order_by(Project.created_at.desc()).all()
    proj_ids = [p.id for p in projects]
    versions = db.query(ProjectVersion).filter(ProjectVersion.project_id.in_(proj_ids)).order_by(ProjectVersion.created_at.asc()).all() if proj_ids else []
    replies = db.query(ClientReply).filter(ClientReply.project_id.in_(proj_ids)).order_by(ClientReply.created_at.asc()).all() if proj_ids else []
    shares = db.query(BriefShareLink).filter(BriefShareLink.project_id.in_(proj_ids)).order_by(BriefShareLink.created_at.asc()).all() if proj_ids else []
    activities = db.query(ActivityLog).filter(ActivityLog.user_id == current_user.id).order_by(ActivityLog.created_at.desc()).limit(200).all()

    bundle = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "settings": _serialize_settings(row),
        "projects": [
            {
                "id": p.id,
                "name": p.name,
                "client_name": p.client_name,
                "category": p.category,
                "raw_message": p.raw_message,
                "requirements": p.requirements,
                "ai_suggestions": p.ai_suggestions,
                "debt_items": p.debt_items,
                "questions": p.questions,
                "brief": p.brief,
                "readiness_score": p.readiness_score,
                "readiness_verdict": p.readiness_verdict,
                "created_at": p.created_at.isoformat() if p.created_at else None,
            }
            for p in projects
        ],
        "versions": [
            {
                "id": v.id,
                "project_id": v.project_id,
                "version_number": v.version_number,
                "change_summary": v.change_summary,
                "snapshot": v.snapshot,
                "created_at": v.created_at.isoformat() if v.created_at else None,
            }
            for v in versions
        ],
        "client_replies": [
            {
                "id": r.id,
                "project_id": r.project_id,
                "message_id": r.message_id,
                "cleaned_text": r.cleaned_text,
                "applied": r.applied,
            }
            for r in replies
        ],
        "brief_share_links": [
            {
                "id": s.id,
                "project_id": s.project_id,
                "version_number": s.version_number,
                "status": s.status,
                "responded_at": s.responded_at.isoformat() if s.responded_at else None,
            }
            for s in shares
        ],
        "activity_logs": [
            {
                "id": a.id,
                "event_type": a.event_type,
                "message": a.message,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a in activities
        ],
    }
    return Response(
        content=json.dumps(bundle, indent=2, default=str),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="briefready_all_data.json"'},
    )


@router.delete("/projects")
def delete_all_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Delete all projects and associated records owned by the current user."""
    projects = db.query(Project).filter(Project.user_id == current_user.id).all()
    count = len(projects)
    proj_ids = [p.id for p in projects]
    if proj_ids:
        db.query(BriefShareLink).filter(BriefShareLink.project_id.in_(proj_ids)).delete(synchronize_session=False)
        db.query(ClientLink).filter(ClientLink.project_id.in_(proj_ids)).delete(synchronize_session=False)
        db.query(ClientReply).filter(ClientReply.project_id.in_(proj_ids)).delete(synchronize_session=False)
        db.query(ProjectVersion).filter(ProjectVersion.project_id.in_(proj_ids)).delete(synchronize_session=False)
    db.query(ActivityLog).filter(ActivityLog.user_id == current_user.id).delete(synchronize_session=False)
    db.query(Project).filter(Project.user_id == current_user.id).delete(synchronize_session=False)
    db.commit()
    return {"deleted_projects": count}
