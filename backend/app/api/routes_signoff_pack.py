"""Acceptance Criteria review and GREEN-gated Client Sign-Off Pack endpoints."""

import copy
from typing import List, Optional
from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.routes_projects import _project_to_dict
from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.errors import AppError, NotFoundError, ValidationAppError
from app.database.session import get_db
from app.models.project import Project, ProjectVersion, User
from app.services.activity_service import create_activity
from app.services.signoff_pack import (
    build_signoff_pack,
    check_green_pack_gate,
    create_manual_criterion,
    draft_acceptance_criteria,
    export_signoff_pack_markdown,
    export_signoff_pack_pdf,
    update_criterion_entry,
)
from app.services.version_manager import record_project_version

router = APIRouter(prefix="/api/projects", tags=["signoff-pack"])


class GenerateCriteriaRequest(BaseModel):
    force_rule_only: bool = False


class CreateManualCriterionRequest(BaseModel):
    text: str = Field(..., min_length=3, max_length=600)
    requirement_id: Optional[str] = None


class PatchCriterionRequest(BaseModel):
    action: str = Field(..., pattern="^(approve|edit|reject)$")
    text: Optional[str] = Field(default=None, min_length=3, max_length=600)


class GenerateSignoffPackRequest(BaseModel):
    client_name: Optional[str] = Field(default=None, max_length=200)
    manual_out_of_scope: List[str] = Field(default_factory=list)


def _version_dicts(db: Session, project_id: str) -> List[dict]:
    rows = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .order_by(ProjectVersion.version_number.desc())
        .all()
    )
    return [
        {
            "version_number": v.version_number,
            "change_summary": v.change_summary,
            "change_reason": v.change_reason,
            "snapshot": v.snapshot or {},
            "created_at": v.created_at.isoformat() if v.created_at else "",
        }
        for v in rows
    ]


@router.get("/{project_id}/criteria")
def list_acceptance_criteria(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """List acceptance criteria, GREEN gate eligibility, block reasons, and saved packs."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    proj_dict = _project_to_dict(project)
    eligible, block_reasons = check_green_pack_gate(proj_dict)
    return {
        "project_id": project.id,
        "readiness_verdict": project.readiness_verdict,
        "readiness_score": project.readiness_score,
        "eligible_for_pack": eligible,
        "block_reasons": block_reasons,
        "pack_outdated": bool(project.pack_outdated),
        "acceptance_criteria": project.acceptance_criteria or [],
        "signoff_packs": project.signoff_packs or [],
    }


@router.post("/{project_id}/criteria/generate")
def generate_acceptance_criteria(
    project_id: str,
    payload: Optional[GenerateCriteriaRequest] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Draft 1-3 plain-language testable criteria per Confirmed requirement (with backend quote copy & scope-creep check)."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    force_rules = bool(payload.force_rule_only) if payload else False
    updated, mode_used = draft_acceptance_criteria(
        requirements=project.requirements or [],
        existing_criteria=project.acceptance_criteria or [],
        force_rule_only=force_rules,
    )
    project.acceptance_criteria = updated
    if project.signoff_packs:
        project.pack_outdated = True
        project.signoff_packs = [{**dict(p), "outdated": True} for p in project.signoff_packs]
    create_activity(
        db,
        event_type="criteria_drafted",
        message=f"Drafted acceptance criteria ({mode_used}) for {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return {
        "mode_used": mode_used,
        "acceptance_criteria": project.acceptance_criteria or [],
        "project": _project_to_dict(project),
    }


@router.post("/{project_id}/criteria", status_code=201)
def add_manual_acceptance_criterion(
    project_id: str,
    payload: CreateManualCriterionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Add a manual acceptance criterion ('You added') working offline/rule-based with scope-creep guard."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    existing = copy.deepcopy(project.acceptance_criteria or [])
    entry = create_manual_criterion(
        text=payload.text,
        requirements=project.requirements or [],
        existing_criteria=existing,
        requirement_id=payload.requirement_id,
    )
    existing.append(entry)
    project.acceptance_criteria = existing
    if project.signoff_packs:
        project.pack_outdated = True
        project.signoff_packs = [{**dict(p), "outdated": True} for p in project.signoff_packs]
    create_activity(
        db,
        event_type="criterion_added",
        message=f"Added manual criterion {entry['criterion_id']} in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return {"item": entry, "acceptance_criteria": project.acceptance_criteria or []}


@router.patch("/{project_id}/criteria/{criterion_id}")
def patch_acceptance_criterion(
    project_id: str,
    criterion_id: str,
    payload: PatchCriterionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Approve, edit, or reject an acceptance criterion in Assumption Firewall / Export preview."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    criteria = copy.deepcopy(project.acceptance_criteria or [])
    updated_item = update_criterion_entry(
        criteria=criteria,
        criterion_id=criterion_id,
        action=payload.action,
        requirements=project.requirements or [],
        new_text=payload.text,
    )
    if not updated_item:
        raise NotFoundError("Acceptance criterion not found.")
    if payload.action == "edit" and not (payload.text and payload.text.strip()):
        raise ValidationAppError("Edited text cannot be empty.")

    project.acceptance_criteria = criteria
    if project.signoff_packs:
        project.pack_outdated = True
        project.signoff_packs = [{**dict(p), "outdated": True} for p in project.signoff_packs]
    create_activity(
        db,
        event_type=f"criterion_{payload.action}",
        message=f"Criterion {criterion_id} marked {updated_item['status']} in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return {
        "item": updated_item,
        "acceptance_criteria": project.acceptance_criteria or [],
        "project": _project_to_dict(project),
    }


@router.post("/{project_id}/signoff-pack", status_code=201)
def generate_signoff_pack(
    project_id: str,
    payload: Optional[GenerateSignoffPackRequest] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Generate an immutable versioned Client Sign-Off Pack. Blocked with exact reasons unless verdict is GREEN."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    proj_dict = _project_to_dict(project)
    eligible, block_reasons = check_green_pack_gate(proj_dict)
    if not eligible:
        raise AppError(
            "Sign-Off Pack is blocked because verdict is not GREEN. " + " ".join(block_reasons),
            status_code=400,
            code="signoff_pack_blocked_not_green",
        )

    versions = _version_dicts(db, project.id)
    pack = build_signoff_pack(
        project_dict=proj_dict,
        versions_history=versions,
        client_name_override=payload.client_name if payload else None,
        manual_out_of_scope=payload.manual_out_of_scope if payload else None,
    )

    packs = copy.deepcopy(project.signoff_packs or [])
    packs.append(pack)
    project.signoff_packs = packs
    project.pack_outdated = False

    record_project_version(
        db=db,
        project=project,
        change_summary=f"Generated Sign-Off Pack #{pack['pack_version']} (hash {pack['content_hash'][:10]})",
        change_reason="Client Sign-Off Pack generated",
    )
    create_activity(
        db,
        event_type="signoff_pack_generated",
        message=f"Generated Sign-Off Pack #{pack['pack_version']} for {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return {"pack": pack, "project": _project_to_dict(project)}


@router.get("/{project_id}/signoff-pack/export")
def export_signoff_pack(
    project_id: str,
    format: str = Query(default="pdf", pattern="^(pdf|md)$"),
    pack_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Export Client Sign-Off Pack as PDF or Markdown. Blocked unless verdict is GREEN and current pack is up-to-date."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    proj_dict = _project_to_dict(project)
    eligible, block_reasons = check_green_pack_gate(proj_dict)
    if not eligible:
        raise AppError(
            "Sign-Off Pack export is blocked because verdict is not GREEN. " + " ".join(block_reasons),
            status_code=400,
            code="signoff_pack_blocked_not_green",
        )

    packs = list(project.signoff_packs or [])
    if project.pack_outdated:
        raise AppError(
            "Sign-Off Pack is Outdated because scope, criteria, or project state changed since it was created. Regenerate the Sign-Off Pack before exporting.",
            status_code=409,
            code="signoff_pack_outdated",
        )

    selected_pack = None
    if pack_id:
        selected_pack = next((p for p in packs if p.get("pack_id") == pack_id), None)
        if not selected_pack:
            raise NotFoundError("Sign-Off Pack version not found.")
        if selected_pack.get("outdated"):
            raise AppError(
                "Requested Sign-Off Pack version is Outdated. Regenerate a fresh Sign-Off Pack before exporting.",
                status_code=409,
                code="signoff_pack_outdated",
            )
    elif packs:
        selected_pack = packs[-1]
    else:
        # First export when GREEN and no pack existed yet -> generate canonical immutable pack v1
        versions = _version_dicts(db, project.id)
        selected_pack = build_signoff_pack(project_dict=proj_dict, versions_history=versions)
        packs.append(selected_pack)
        project.signoff_packs = packs
        project.pack_outdated = False
        db.commit()

    safe_slug = "".join(c if c.isalnum() or c in "-_" else "_" for c in project.name.lower()).strip("_") or "brief"
    if format == "md":
        md = export_signoff_pack_markdown(selected_pack)
        create_activity(
            db,
            event_type="signoff_pack_exported",
            message=f"Exported Sign-Off Pack #{selected_pack['pack_version']} (Markdown) for {project.name}",
            project_id=project.id,
            project_name=project.name,
        )
        db.commit()
        return Response(
            content=md,
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_slug}_signoff_pack_v{selected_pack["pack_version"]}.md"'},
        )

    pdf_bytes = export_signoff_pack_pdf(selected_pack)
    create_activity(
        db,
        event_type="signoff_pack_exported",
        message=f"Exported Sign-Off Pack #{selected_pack['pack_version']} (PDF) for {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug}_signoff_pack_v{selected_pack["pack_version"]}.pdf"'},
    )
