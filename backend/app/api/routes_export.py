"""Customizable brief export preview/PDF and public /share/:token confirmation endpoints."""

from datetime import datetime, timezone
import secrets
from typing import Any, Dict, Optional
import uuid
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.routes_projects import _project_to_dict
from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.errors import NotFoundError
from app.database.session import get_db
from app.models.project import BriefShareLink, Project, ProjectVersion, User
from app.services.activity_service import create_activity, derive_client_name
from app.services.exporter import (
    build_export_document_data,
    export_custom_markdown,
    export_custom_pdf,
    sanitize_plain_text,
)

router = APIRouter(prefix="/api", tags=["export-share"])


class ExportOptionsPayload(BaseModel):
    version_number: Optional[int] = None
    template: str = Field(default="full_brief", pattern="^(short_summary|full_brief)$")
    client_name: Optional[str] = Field(default=None, max_length=200)
    project_title: Optional[str] = Field(default=None, max_length=200)
    include_confirmed_scope: bool = True
    include_pending_requirements: bool = True
    include_assumptions_approved: bool = True
    include_open_decisions: bool = True
    include_evidence_quotes: bool = True
    include_readiness_summary: bool = True
    include_version_history: bool = False


class ShareRespondRequest(BaseModel):
    action: str = Field(..., pattern="^(confirm|request_change)$")
    client_name: str = Field(default="", max_length=200)
    comment: str = Field(default="", max_length=2000)


def _get_latest_share_info(db: Session, project_id: str) -> Dict[str, Any]:
    latest = (
        db.query(BriefShareLink)
        .filter(BriefShareLink.project_id == project_id)
        .order_by(BriefShareLink.created_at.desc())
        .first()
    )
    if not latest:
        return {"status": "not_sent"}
    return {
        "status": latest.status,
        "client_name": latest.client_name,
        "comment": latest.comment,
        "responded_at": latest.responded_at.isoformat() if latest.responded_at else None,
        "share_path": f"/share/{latest.token}",
        "token": latest.token,
        "version_number": latest.version_number,
    }


def _compile_project_doc(
    db: Session,
    project: Project,
    options: ExportOptionsPayload,
    approval_override: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    versions = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project.id)
        .order_by(ProjectVersion.version_number.desc())
        .all()
    )
    latest_v = versions[0].version_number if versions else 1
    chosen_v = options.version_number or latest_v

    snapshot_dict = _project_to_dict(project)
    if options.version_number:
        matched_v = next((v for v in versions if v.version_number == options.version_number), None)
        if matched_v and matched_v.snapshot:
            snap = dict(matched_v.snapshot)
            snap.setdefault("client_name", derive_client_name(project))
            snapshot_dict = snap

    versions_history = [
        {
            "version_number": v.version_number,
            "change_summary": v.change_summary,
            "score": (v.snapshot or {}).get("readiness_score", 0.0),
            "verdict": (v.snapshot or {}).get("readiness_verdict", "RED"),
            "created_at": v.created_at.isoformat() if v.created_at else "",
        }
        for v in versions
    ]

    approval = approval_override if approval_override is not None else _get_latest_share_info(db, project.id)
    return build_export_document_data(
        snapshot_dict=snapshot_dict,
        version_number=chosen_v,
        options=options.model_dump(),
        versions_history=versions_history,
        approval_info=approval,
    )


@router.post("/projects/{project_id}/export/preview")
def preview_custom_export(
    project_id: str,
    payload: ExportOptionsPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    doc_data = _compile_project_doc(db, project, payload)
    markdown = export_custom_markdown(doc_data)
    return {
        "project_id": project.id,
        "document": doc_data,
        "markdown": markdown,
    }


@router.post("/projects/{project_id}/export/pdf")
def download_custom_pdf(
    project_id: str,
    payload: ExportOptionsPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    doc_data = _compile_project_doc(db, project, payload)
    pdf_bytes = export_custom_pdf(doc_data)
    ver = doc_data["header"]["version_number"]
    safe_slug = (
        "".join(c if c.isalnum() or c in "-_" else "_" for c in doc_data["header"]["project_title"].lower()).strip("_")
        or "brief"
    )
    create_activity(
        db,
        event_type="brief_exported",
        message=f"Brief exported (PDF) for {project.name} v{ver}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug}_v{ver}.pdf"'},
    )


@router.post("/projects/{project_id}/share-link")
def create_brief_share_link(
    project_id: str,
    payload: ExportOptionsPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    versions_count = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project.id)
        .count()
    ) or 1
    chosen_v = payload.version_number or versions_count
    token = secrets.token_urlsafe(24)

    share_row = BriefShareLink(
        id=str(uuid.uuid4()),
        project_id=project.id,
        token=token,
        version_number=chosen_v,
        options_json=payload.model_dump(),
        status="awaiting",
        client_name=sanitize_plain_text(payload.client_name or derive_client_name(project) or ""),
    )
    db.add(share_row)
    create_activity(
        db,
        event_type="share_link_created",
        message=f"Generated client brief confirmation link for {project.name} v{chosen_v}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(share_row)

    return {
        "id": share_row.id,
        "token": share_row.token,
        "share_path": f"/share/{share_row.token}",
        "status": share_row.status,
        "version_number": share_row.version_number,
        "created_at": share_row.created_at.isoformat(),
    }


@router.get("/share/{token}")
def get_public_shared_brief(token: str, db: Session = Depends(get_db)):
    share = db.query(BriefShareLink).filter(BriefShareLink.token == token).first()
    if not share:
        raise NotFoundError("Shared brief link is invalid or not found.")

    project = db.query(Project).filter(Project.id == share.project_id).first()
    if not project:
        raise NotFoundError("Project not found.")

    opts = ExportOptionsPayload(**(share.options_json or {}))
    opts.version_number = opts.version_number or share.version_number
    approval_info = {
        "status": share.status,
        "client_name": share.client_name,
        "comment": share.comment,
        "responded_at": share.responded_at.isoformat() if share.responded_at else None,
        "share_path": f"/share/{share.token}",
    }
    doc_data = _compile_project_doc(db, project, opts, approval_override=approval_info)
    return {
        "token": share.token,
        "document": doc_data,
        "approval": approval_info,
    }


@router.post("/share/{token}/respond")
def submit_public_brief_response(
    token: str,
    payload: ShareRespondRequest,
    db: Session = Depends(get_db),
):
    share = db.query(BriefShareLink).filter(BriefShareLink.token == token).first()
    if not share:
        raise NotFoundError("Shared brief link is invalid or not found.")

    project = db.query(Project).filter(Project.id == share.project_id).first()
    if not project:
        raise NotFoundError("Project not found.")

    now = datetime.now(timezone.utc)
    share.status = "confirmed" if payload.action == "confirm" else "change_requested"
    if payload.client_name.strip():
        share.client_name = sanitize_plain_text(payload.client_name)
    share.comment = sanitize_plain_text(payload.comment)
    share.responded_at = now

    create_activity(
        db,
        event_type="client_brief_confirmed" if payload.action == "confirm" else "client_brief_change_requested",
        message=(
            f"Client confirmed brief for {project.name} v{share.version_number}"
            if payload.action == "confirm"
            else f"Client requested change on brief for {project.name} v{share.version_number}"
        ),
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(share)

    opts = ExportOptionsPayload(**(share.options_json or {}))
    opts.version_number = opts.version_number or share.version_number
    approval_info = {
        "status": share.status,
        "client_name": share.client_name,
        "comment": share.comment,
        "responded_at": share.responded_at.isoformat() if share.responded_at else None,
        "share_path": f"/share/{share.token}",
    }
    doc_data = _compile_project_doc(db, project, opts, approval_override=approval_info)
    return {
        "token": share.token,
        "status": share.status,
        "responded_at": approval_info["responded_at"],
        "document": doc_data,
        "approval": approval_info,
    }


@router.get("/briefs")
def list_final_briefs(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List exported / final brief summaries across current user's projects for /briefs."""
    projects = (
        db.query(Project)
        .filter(Project.user_id == current_user.id)
        .order_by(Project.updated_at.desc())
        .all()
    )
    items = []
    for p in projects:
        versions_count = (
            db.query(ProjectVersion)
            .filter(ProjectVersion.project_id == p.id)
            .count()
        ) or 1
        reqs = p.requirements or []
        confirmed_count = sum(
            1
            for r in reqs
            if r.get("status") == "confirmed" and r.get("provenance") not in ("approved_suggestion", "to_be_confirmed")
        )
        approved_sug_count = sum(
            1 for r in reqs if r.get("provenance") == "approved_suggestion"
        ) + sum(1 for s in (p.ai_suggestions or []) if s.get("status") == "approved")
        pending_count = sum(1 for r in reqs if r.get("status") != "confirmed")
        approval = _get_latest_share_info(db, p.id)
        status_map = {
            "not_sent": "Not sent",
            "awaiting": "Awaiting",
            "confirmed": "Confirmed",
            "change_requested": "Change requested",
        }
        items.append(
            {
                "project_id": p.id,
                "project_name": p.name,
                "client_name": derive_client_name(p),
                "category": p.category,
                "version_number": versions_count,
                "readiness_score": float(p.readiness_score or 0.0),
                "readiness_verdict": p.readiness_verdict or "RED",
                "confirmed_count": confirmed_count,
                "approved_suggestions_count": approved_sug_count,
                "pending_count": pending_count,
                "approval_status": approval.get("status", "not_sent"),
                "approval_label": status_map.get(approval.get("status", "not_sent"), "Not sent"),
                "share_path": approval.get("share_path", ""),
                "updated_at": p.updated_at.isoformat() if p.updated_at else None,
            }
        )
    return {"briefs": items}

