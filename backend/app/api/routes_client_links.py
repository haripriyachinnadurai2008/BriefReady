"""Shareable public Client Answer Link routes (/respond/{token}) with expiry, revocation, and Reply Merge staging."""

from datetime import datetime, timedelta, timezone
import secrets
from typing import Dict, List
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError, ValidationAppError
from app.core.security import validate_message_text
from app.database.session import get_db
from app.models.project import ClientLink, Project, User
from app.schemas.requirement import RequirementRecord
from app.services.reply_merger import preview_reply_merge
from app.services.activity_service import create_activity

router = APIRouter(prefix="/api", tags=["client-links"])


class CreateClientLinkRequest(BaseModel):
    expires_in_days: int = Field(default=7, ge=1, le=30)


class SubmitClientAnswersRequest(BaseModel):
    answers: Dict[str, str] = Field(default_factory=dict)


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


def _validate_active_link(token: str, db: Session) -> tuple[ClientLink, Project]:
    link = db.query(ClientLink).filter(ClientLink.token == token).first()
    if not link:
        raise NotFoundError("This client question link is invalid or does not exist.")
    if link.revoked:
        raise AppError("This client question link has been revoked by the project owner.", status_code=410, code="link_revoked")
    if _as_utc(link.expires_at) <= datetime.now(timezone.utc):
        raise AppError("This client question link has expired.", status_code=410, code="link_expired")

    project = db.query(Project).filter(Project.id == link.project_id).first()
    if not project:
        raise NotFoundError("Project not found.")
    return link, project


@router.post("/projects/{project_id}/client-link")
def create_client_link(
    project_id: str,
    payload: CreateClientLinkRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    days = payload.expires_in_days if payload else 7
    token = secrets.token_urlsafe(24)
    expires_at = datetime.now(timezone.utc) + timedelta(days=days)

    link = ClientLink(
        id=str(uuid.uuid4()),
        project_id=project.id,
        token=token,
        revoked=False,
        expires_at=expires_at,
    )
    db.add(link)
    create_activity(
        db,
        event_type="client_link_created",
        message=f"Created client link for {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(link)

    return {
        "id": link.id,
        "token": link.token,
        "url_path": f"/respond/{link.token}",
        "expires_at": link.expires_at.isoformat(),
        "revoked": link.revoked,
        "submitted_at": link.submitted_at.isoformat() if link.submitted_at else None,
        "created_at": link.created_at.isoformat(),
    }


@router.get("/projects/{project_id}/client-links")
def list_client_links(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    now = datetime.now(timezone.utc)
    links = (
        db.query(ClientLink)
        .filter(ClientLink.project_id == project_id)
        .order_by(ClientLink.created_at.desc())
        .all()
    )
    return {
        "links": [
            {
                "id": l.id,
                "token": l.token,
                "url_path": f"/respond/{l.token}",
                "expires_at": l.expires_at.isoformat(),
                "expired": _as_utc(l.expires_at) <= now,
                "revoked": l.revoked,
                "submitted_at": l.submitted_at.isoformat() if l.submitted_at else None,
                "created_at": l.created_at.isoformat(),
            }
            for l in links
        ]
    }


@router.post("/projects/{project_id}/client-links/{link_id}/revoke")
def revoke_client_link(
    project_id: str,
    link_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_owned_project_or_404(db, project_id, current_user.id)
    link = (
        db.query(ClientLink)
        .filter(ClientLink.id == link_id, ClientLink.project_id == project_id)
        .first()
    )
    if not link:
        raise NotFoundError("Client link not found.")
    link.revoked = True
    db.commit()
    return {"id": link.id, "revoked": True}


@router.get("/respond/{token}")
def get_public_client_questions(token: str, db: Session = Depends(get_db)):
    """
    Public endpoint returning ONLY the project name and unanswered questions.
    Never exposes scores, requirements, assumptions, or internal debt.
    """
    link, project = _validate_active_link(token, db)
    unanswered: List[dict] = []
    for q in project.questions or []:
        if q.get("status") in ("open", "sent"):
            unanswered.append(
                {
                    "id": q.get("id"),
                    "question": q.get("question"),
                    "category": q.get("category"),
                    "priority": q.get("priority"),
                }
            )

    return {
        "project_name": project.name,
        "expires_at": link.expires_at.isoformat(),
        "already_submitted": link.submitted_at is not None,
        "unanswered_questions": unanswered,
    }


@router.post("/respond/{token}")
def submit_public_client_answers(
    token: str,
    payload: SubmitClientAnswersRequest,
    db: Session = Depends(get_db),
):
    """
    Store client answers as a pending Reply Merge proposal with before/after diff.
    Human approval is still required before requirements change.
    """
    link, project = _validate_active_link(token, db)
    settings = get_settings()

    non_empty = [ans.strip() for ans in payload.answers.values() if ans and ans.strip()]
    if not non_empty:
        raise ValidationAppError("Please enter at least one answer before submitting.")

    combined_reply = ", ".join(non_empty)
    validate_message_text(combined_reply, settings.MAX_MESSAGE_CHARS)

    existing_reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    reply_num = len(project.replies or []) + 1
    preview = preview_reply_merge(
        existing_requirements=existing_reqs,
        existing_debt_items=project.debt_items or [],
        reply_text=combined_reply,
        reply_number=reply_num,
        category=project.category,
    )

    project.pending_merge = {
        "reply_text": combined_reply,
        "from_client_link": link.id,
        "raw_answers": {k: v.strip() for k, v in payload.answers.items() if v and v.strip()},
        **preview,
    }
    link.submitted_at = datetime.now(timezone.utc)
    create_activity(
        db,
        event_type="client_reply_received",
        message=f"Client submitted answers for {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()

    return {
        "status": "submitted",
        "message": "Thank you! Your responses have been sent for team review.",
    }
