"""Dashboard activity logging and project metadata helpers."""

from typing import Optional
import uuid
from sqlalchemy.orm import Session

from app.models.project import ActivityLog, Project


def create_activity(
    db: Session,
    *,
    event_type: str,
    message: str,
    project_id: Optional[str] = None,
    project_name: str = "",
    user_id: Optional[str] = None,
) -> ActivityLog:
    """Append a workspace activity event to the current database session."""
    resolved_uid = user_id
    if resolved_uid is None and project_id:
        resolved_uid = db.query(Project.user_id).filter(Project.id == project_id).scalar()
    entry = ActivityLog(
        id=str(uuid.uuid4()),
        user_id=resolved_uid,
        project_id=project_id,
        project_name=project_name,
        event_type=event_type,
        message=message,
    )
    db.add(entry)
    return entry


def derive_client_name(project: Project) -> str:
    """Return explicit client_name or infer a clean sender label from cleaned_messages."""
    if getattr(project, "client_name", None) and project.client_name.strip():
        return project.client_name.strip()
    for msg in project.cleaned_messages or []:
        sender = (msg.get("sender") or "").strip()
        if sender and sender.lower() not in ("client", "customer", "sender", "client reply"):
            return sender
    return "Local client"


def compute_open_blockers_count(project: Project) -> int:
    """Count open blocking clarification questions (falling back to open blocking debt items)."""
    questions = project.questions or []
    if questions:
        return sum(
            1
            for q in questions
            if q.get("status", "open") in ("open", "sent") and q.get("priority") == "blocking"
        )
    return sum(
        1
        for d in (project.debt_items or [])
        if d.get("status", "open") == "open" and d.get("priority") == "blocking"
    )
