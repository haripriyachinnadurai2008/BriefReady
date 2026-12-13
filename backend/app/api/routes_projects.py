"""Project CRUD, readiness, human approval, versions, and export endpoints."""

import copy
import json
import uuid
from typing import List
from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.config import get_settings
from app.core.errors import AppError, NotFoundError, ValidationAppError
from app.core.security import validate_message_text
from app.database.session import get_db
from app.models.project import Project, ProjectVersion, User
from app.rules.import_parsers import build_participants_summary
from app.rules.scoring_engine import compute_path_to_green, evaluate_readiness
from app.schemas.analysis import CleanedMessagePart
from app.schemas.project import (
    ParticipantRolesUpdateRequest,
    ProjectApproveRequest,
    ProjectCreateRequest,
    ProjectDetail,
    ProjectSummary,
    ProjectUpdateRequest,
    ProjectVersionResponse,
)
from app.schemas.requirement import (
    ProvenanceType,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
)
from app.services.activity_service import (
    compute_open_blockers_count,
    create_activity,
    derive_client_name,
)
from app.services.brief_builder import build_brief_document
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE
from app.services.exporter import (
    export_project_json,
    export_project_markdown,
    export_project_pdf,
    export_signoff_pdf,
)
from app.services.groq_client import GroqService
from app.services.pipeline import rerun_verification_for_roles, run_analysis_pipeline
from app.services.question_generator import build_debt_items, generate_clarification_questions
from app.services.reply_merger import preview_reply_merge
from app.services.trust_layer import verify_claim_against_text
from app.services.version_manager import record_project_version
from app.schemas.reply import ReplyDiffItem, ReplyMergePreviewResponse

router = APIRouter(prefix="/api/projects", tags=["projects"])


def _project_to_dict(project: Project) -> dict:
    reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    qs = [QuestionItem(**q) for q in (project.questions or [])]
    path_to_green = compute_path_to_green(reqs, qs, project.debt_items or []).model_dump(mode="json")
    cleaned_objs = [CleanedMessagePart(**m) for m in (project.cleaned_messages or [])]
    participants = build_participants_summary(cleaned_objs, project.participant_roles or {})

    return {
        "id": project.id,
        "name": project.name,
        "client_name": derive_client_name(project),
        "category": project.category,
        "raw_message": project.raw_message,
        "cleaned_messages": project.cleaned_messages or [],
        "requirements": project.requirements or [],
        "ai_suggestions": project.ai_suggestions or [],
        "unverified_assumptions": project.unverified_assumptions or [],
        "debt_items": project.debt_items or [],
        "questions": project.questions or [],
        "brief": project.brief or {},
        "readiness_score": project.readiness_score,
        "readiness_verdict": project.readiness_verdict,
        "readiness_data": project.readiness_data or {},
        "analysis_mode": project.analysis_mode,
        "mode_notice": project.mode_notice,
        "pending_merge": project.pending_merge,
        "pipeline_stats": project.pipeline_stats or {},
        "path_to_green": path_to_green,
        "firewall_history": [
            {k: v for k, v in h.items() if k != "undo_snapshot"}
            for h in (project.firewall_history or [])
        ],
        "participant_roles": project.participant_roles or {},
        "participants": participants,
        "import_metadata": project.import_metadata or {},
        "acceptance_criteria": project.acceptance_criteria or [],
        "signoff_packs": project.signoff_packs or [],
        "pack_outdated": bool(project.pack_outdated),
        "replies": [
            {
                "id": r.id,
                "message_id": r.message_id,
                "cleaned_text": r.cleaned_text,
                "applied": r.applied,
                "diff_summary": r.diff_summary,
                "created_at": r.created_at.isoformat(),
            }
            for r in (project.replies or [])
        ],
        "created_at": project.created_at,
        "updated_at": project.updated_at,
    }


def _recalculate_project_state(project: Project, rebuild_questions: bool = True) -> None:
    reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    sugs = [SuggestionRecord(**s) for s in (project.ai_suggestions or [])]
    existing_qs = [QuestionItem(**q) for q in (project.questions or [])]

    debt = build_debt_items(reqs)
    # Preserve user edits on debt items (status, priority, decision, blocks, resolution_answer, id)
    old_debt_by_id = {d.get("id"): d for d in (project.debt_items or []) if d.get("id")}
    old_debt_by_key = {
        (d.get("requirement_id"), d.get("description")): d
        for d in (project.debt_items or [])
    }
    debt_dicts = []
    for d in debt:
        dd = d.model_dump(mode="json")
        key = (dd.get("requirement_id"), dd.get("description"))
        prev = old_debt_by_id.get(dd.get("id")) or old_debt_by_key.get(key)
        if prev:
            dd["status"] = prev.get("status", dd.get("status", "open"))
            if prev.get("priority"):
                dd["priority"] = prev["priority"]
            if prev.get("decision"):
                dd["decision"] = prev["decision"]
            if prev.get("blocks"):
                dd["blocks"] = prev["blocks"]
            if prev.get("resolution_answer"):
                dd["resolution_answer"] = prev["resolution_answer"]
            if prev.get("source"):
                dd["source"] = prev["source"]
        debt_dicts.append(dd)

    # Preserve custom Debt Tracker items (Ask Client / Manual) and already-resolved debt items for progress tracking
    seen_custom_keys = {(d.get("requirement_id"), d.get("description")) for d in debt_dicts}
    seen_req_ids = {d.get("requirement_id") for d in debt_dicts if d.get("requirement_id")}
    for old_d in (project.debt_items or []):
        old_req_id = old_d.get("requirement_id")
        is_custom = old_req_id is None or str(old_d.get("id", "")).startswith(("DEBT-SUG-", "DEBT-MAN-"))
        is_resolved_req = old_d.get("status") == "resolved" and old_req_id not in seen_req_ids
        if is_custom or is_resolved_req:
            ck = (old_req_id, old_d.get("description"))
            if ck not in seen_custom_keys:
                debt_dicts.append(old_d)
                seen_custom_keys.add(ck)
                if old_req_id:
                    seen_req_ids.add(old_req_id)

    if rebuild_questions:
        qs = generate_clarification_questions(reqs, existing_questions=existing_qs)
        project.questions = [q.model_dump(mode="json") for q in qs]
    else:
        qs = existing_qs

    readiness = evaluate_readiness(reqs, debt_dicts)
    project.debt_items = debt_dicts
    project.readiness_data = readiness.model_dump(mode="json")
    project.readiness_score = readiness.overall_score
    project.readiness_verdict = readiness.verdict
    project.brief = build_brief_document(
        project_name=project.name,
        category=project.category,
        requirements=reqs,
        suggestions=sugs,
        questions=qs,
        existing_brief=project.brief,
    )


def _enforce_trust_layer_on_patch(
    incoming_reqs: List[dict],
    existing_reqs: List[dict],
    source_texts_by_id: dict[str, str],
) -> List[dict]:
    """
    Prevent frontend from setting status='confirmed' directly without backend Trust Layer verification.
    """
    existing_by_id = {r.get("requirement_id"): r for r in existing_reqs}
    groq = GroqService()
    sanitized: List[dict] = []

    for raw in incoming_reqs:
        req = RequirementRecord(**raw)
        prev = existing_by_id.get(req.requirement_id)

        if req.status == RequirementStatus.CONFIRMED:
            already_verified = (
                prev is not None
                and prev.get("status") == "confirmed"
                and prev.get("substring_verified") is True
                and prev.get("semantic_verified") == "supported"
                and prev.get("statement") == req.statement
                and prev.get("evidence_quote") == req.evidence_quote
            )
            if not already_verified:
                src_text = source_texts_by_id.get(req.source_message_id or "", "") or "\n".join(source_texts_by_id.values())
                if not src_text:
                    req.substring_verified = False
                    req.semantic_verified = SemanticStatus.NOT_CHECKED
                    req.verification_reason = "No active Client message contains this quote."
                    req.status = RequirementStatus.PENDING_REVIEW
                    sanitized.append(req.model_dump(mode="json"))
                    continue
                check = verify_claim_against_text(
                    claim_title=req.title,
                    claim_statement=req.statement,
                    evidence_quote=req.evidence_quote,
                    source_text=src_text,
                    groq_service=groq if groq.is_available else None,
                    use_ai_semantic=groq.is_available,
                )
                req.substring_verified = check.substring_verified
                req.char_span = (check.char_span[0], check.char_span[1]) if check.char_span else None
                req.semantic_verified = check.semantic_verified
                req.verification_reason = check.verification_reason
                if check.substring_verified and check.semantic_verified == SemanticStatus.SUPPORTED:
                    req.status = RequirementStatus.CONFIRMED
                else:
                    req.status = RequirementStatus.PENDING_REVIEW

        sanitized.append(req.model_dump(mode="json"))
    return sanitized


@router.get("", response_model=List[ProjectSummary])
def list_projects(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    projects = (
        db.query(Project)
        .filter(Project.user_id == current_user.id)
        .order_by(Project.updated_at.desc())
        .all()
    )
    summaries: List[ProjectSummary] = []
    for p in projects:
        unresolved = sum(
            1 for r in (p.requirements or []) if r.get("status") != "confirmed"
        )
        summaries.append(
            ProjectSummary(
                id=p.id,
                name=p.name,
                client_name=derive_client_name(p),
                category=p.category,
                readiness_score=p.readiness_score,
                readiness_verdict=p.readiness_verdict,
                unresolved_count=unresolved,
                open_blockers_count=compute_open_blockers_count(p),
                analysis_mode=p.analysis_mode,
                mode_notice=p.mode_notice,
                created_at=p.created_at,
                updated_at=p.updated_at,
            )
        )
    return summaries


@router.post("", response_model=ProjectDetail, status_code=201)
def create_project(
    payload: ProjectCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    validate_message_text(payload.raw_message, settings.MAX_MESSAGE_CHARS)

    parsed_objs = [CleanedMessagePart(**m) for m in payload.parsed_messages] if payload.parsed_messages else None
    if payload.participant_roles is not None and not any(v == "client" for v in payload.participant_roles.values()):
        raise ValidationAppError("Assign at least one participant as 'Client' before creating the project.")

    result = run_analysis_pipeline(
        raw_message=payload.raw_message,
        category=payload.category,
        allow_sample_mode_label=True,
        parsed_messages=parsed_objs,
        participant_roles=payload.participant_roles,
        date_preference=payload.date_preference,
    )

    project_id = str(uuid.uuid4())
    brief = build_brief_document(
        project_name=payload.name.strip(),
        category=payload.category,
        requirements=result.requirements,
        suggestions=result.ai_suggestions,
        questions=result.questions,
    )

    import_meta = dict(payload.import_metadata or {})
    if payload.date_preference:
        import_meta["date_preference"] = payload.date_preference

    project = Project(
        id=project_id,
        user_id=current_user.id,
        name=payload.name.strip(),
        client_name=payload.client_name.strip() if payload.client_name and payload.client_name.strip() else None,
        category=payload.category,
        raw_message=payload.raw_message,
        cleaned_messages=[m.model_dump(mode="json") for m in result.cleaned_messages],
        requirements=[r.model_dump(mode="json") for r in result.requirements],
        ai_suggestions=[s.model_dump(mode="json") for s in result.ai_suggestions],
        unverified_assumptions=[u.model_dump(mode="json") for u in result.unverified_assumptions],
        debt_items=[d.model_dump(mode="json") for d in result.debt_items],
        questions=[q.model_dump(mode="json") for q in result.questions],
        brief=brief,
        readiness_score=result.readiness.overall_score,
        readiness_verdict=result.readiness.verdict,
        readiness_data=result.readiness.model_dump(mode="json"),
        analysis_mode=result.mode,
        mode_notice=result.mode_notice,
        pipeline_stats=result.pipeline_stats.model_dump(mode="json"),
        participant_roles=payload.participant_roles or {},
        import_metadata=import_meta,
    )
    db.add(project)
    db.flush()

    record_project_version(
        db=db,
        project=project,
        change_summary="Initial project analysis & Trust Layer verification",
        change_reason="Project created",
    )
    create_activity(
        db,
        event_type="project_created",
        message=f"Created brief '{project.name}' ({project.readiness_verdict}, {int(project.readiness_score) if float(project.readiness_score).is_integer() else project.readiness_score}/100)",
        project_id=project.id,
        project_name=project.name,
    )

    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.post("/load-example", response_model=ProjectDetail, status_code=201)
def load_example_project(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Create a real project in the local database from the built-in example message."""
    return create_project(
        ProjectCreateRequest(
            name="Example: Clothing Brand E-Commerce",
            category="Website",
            raw_message=EXAMPLE_ECOMMERCE_MESSAGE,
        ),
        current_user=current_user,
        db=db,
    )


@router.get("/{project_id}", response_model=ProjectDetail)
def get_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)
    return _project_to_dict(project)


@router.patch("/{project_id}", response_model=ProjectDetail)
def update_project(
    project_id: str,
    payload: ProjectUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    changed_substantive = False
    summary_parts: List[str] = []

    if payload.name is not None and payload.name.strip():
        project.name = payload.name.strip()
        summary_parts.append("Renamed project")

    if payload.client_name is not None:
        project.client_name = payload.client_name.strip() or None
        summary_parts.append("Updated client name")

    if payload.category is not None:
        project.category = payload.category
        summary_parts.append("Updated category")

    sources = {
        m.get("message_id", "MSG-001"): m.get("cleaned_text", "")
        for m in (project.cleaned_messages or [])
        if not m.get("is_system") and m.get("sender_role") in (None, "client")
    }

    if payload.requirements is not None:
        project.requirements = _enforce_trust_layer_on_patch(
            incoming_reqs=payload.requirements,
            existing_reqs=project.requirements or [],
            source_texts_by_id=sources,
        )
        changed_substantive = True
        summary_parts.append("Updated requirements")

    if payload.ai_suggestions is not None:
        project.ai_suggestions = payload.ai_suggestions
        changed_substantive = True
        summary_parts.append("Updated AI suggestions")

    if payload.unverified_assumptions is not None:
        project.unverified_assumptions = payload.unverified_assumptions
        changed_substantive = True

    if payload.debt_items is not None:
        project.debt_items = payload.debt_items
        # Re-evaluate readiness with updated debt items (do not overwrite debt statuses)
        reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
        readiness = evaluate_readiness(reqs, project.debt_items)
        project.readiness_data = readiness.model_dump(mode="json")
        project.readiness_score = readiness.overall_score
        project.readiness_verdict = readiness.verdict
        summary_parts.append("Updated assumption debt tracker")

    if payload.questions is not None:
        project.questions = payload.questions
        changed_substantive = True
        summary_parts.append("Updated clarification questions")

    if payload.brief is not None:
        project.brief = payload.brief
        changed_substantive = True
        summary_parts.append("Edited project brief")

    if payload.requirements is not None or payload.ai_suggestions is not None or payload.questions is not None:
        # Preserve edited brief summaries while syncing structured items unless brief was directly edited
        rebuild_qs = payload.questions is None
        _recalculate_project_state(project, rebuild_questions=rebuild_qs)

    if changed_substantive or payload.brief is not None:
        v = record_project_version(
            db=db,
            project=project,
            change_summary=payload.change_summary or (", ".join(summary_parts) or "Updated project"),
            change_reason=payload.change_reason or "Manual update",
        )
        act_msg = (
            f"Brief edited in {project.name} v{v.version_number}"
            if payload.brief is not None
            else f"{payload.change_summary or (', '.join(summary_parts) or 'Updated project')} in {project.name} v{v.version_number}"
        )
        create_activity(
            db,
            event_type="brief_edited" if payload.brief is not None else "project_updated",
            message=act_msg,
            project_id=project.id,
            project_name=project.name,
        )

    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.delete("/{project_id}", status_code=204)
def delete_project(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)
    deleted_name = project.name
    db.delete(project)
    create_activity(
        db,
        event_type="project_deleted",
        message=f"Deleted project '{deleted_name}'",
        project_id=None,
        project_name=deleted_name,
        user_id=current_user.id,
    )
    db.commit()
    return Response(status_code=204)


@router.get("/{project_id}/path-to-green")
def get_project_path_to_green(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)
    reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    qs = [QuestionItem(**q) for q in (project.questions or [])]
    ptg = compute_path_to_green(reqs, qs, project.debt_items or [])
    return ptg.model_dump(mode="json")


@router.get("/{project_id}/versions", response_model=List[ProjectVersionResponse])
def get_project_versions(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_owned_project_or_404(db, project_id, current_user.id)
    versions = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .order_by(ProjectVersion.version_number.desc())
        .all()
    )
    return versions


class ProjectMergeReplyRequest(BaseModel):
    reply_text: str = Field(..., min_length=1)


@router.post("/{project_id}/merge-reply", response_model=ReplyMergePreviewResponse)
def merge_project_reply_preview(
    project_id: str,
    payload: ProjectMergeReplyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Run cleaning + Trust Layer verification on a reply and return proposed changes and diff without applying."""
    settings = get_settings()
    validate_message_text(payload.reply_text, settings.MAX_MESSAGE_CHARS)

    project = get_owned_project_or_404(db, project_id, current_user.id)

    existing_reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    reply_num = len(project.replies or []) + 1

    preview = preview_reply_merge(
        existing_requirements=existing_reqs,
        existing_debt_items=project.debt_items or [],
        reply_text=payload.reply_text,
        reply_number=reply_num,
        category=project.category,
    )

    project.pending_merge = {
        "reply_text": payload.reply_text,
        **preview,
    }
    db.commit()

    return ReplyMergePreviewResponse(
        project_id=project.id,
        source_message_id=preview["source_message_id"],
        cleaned_reply=preview["cleaned_reply"],
        mode=preview["mode"],
        mode_notice=preview["mode_notice"],
        diff_items=[ReplyDiffItem(**d) for d in preview["diff_items"]],
        contradictions_detected=preview["contradictions_detected"],
        proposed_readiness=preview["proposed_readiness"],
        current_readiness=preview["current_readiness"],
    )


@router.post("/{project_id}/versions/{version_number}/restore")
def restore_project_version(
    project_id: str,
    version_number: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Restore an immutable prior version snapshot as a new version (never destructive)."""
    project = get_owned_project_or_404(db, project_id, current_user.id)

    target_version = (
        db.query(ProjectVersion)
        .filter(
            ProjectVersion.project_id == project_id,
            ProjectVersion.version_number == version_number,
        )
        .first()
    )
    if not target_version:
        raise NotFoundError(f"Version v{version_number} not found.")

    snap = copy.deepcopy(target_version.snapshot or {})
    project.requirements = snap.get("requirements", project.requirements)
    project.ai_suggestions = snap.get("ai_suggestions", project.ai_suggestions)
    project.unverified_assumptions = snap.get("unverified_assumptions", project.unverified_assumptions)
    project.debt_items = snap.get("debt_items", project.debt_items)
    project.questions = snap.get("questions", project.questions)
    project.brief = snap.get("brief", project.brief)
    project.readiness_data = snap.get("readiness_data", project.readiness_data)
    project.readiness_score = snap.get("readiness_score", project.readiness_score)
    project.readiness_verdict = snap.get("readiness_verdict", project.readiness_verdict)
    project.pending_merge = None

    new_v = record_project_version(
        db=db,
        project=project,
        change_summary=f"Restored snapshot from v{version_number}",
        change_reason=f"Non-destructive restore to v{version_number}",
    )
    create_activity(
        db,
        event_type="version_restored",
        message=f"Restored {project.name} from v{version_number} as v{new_v.version_number}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)

    versions = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .order_by(ProjectVersion.version_number.desc())
        .all()
    )
    return {
        "restored_from_version": version_number,
        "new_version_number": new_v.version_number,
        "project": _project_to_dict(project),
        "versions": [
            ProjectVersionResponse.model_validate(v, from_attributes=True).model_dump(mode="json")
            for v in versions
        ],
    }


@router.post("/{project_id}/approve", response_model=ProjectDetail)
def approve_or_decide(
    project_id: str,
    payload: ProjectApproveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Human review endpoint for Requirements, Trust Layer claims, and Assumption Firewall actions.
    Confirmed status still requires Trust Layer Stage A + Stage B pass.
    """
    project = get_owned_project_or_404(db, project_id, current_user.id)

    reqs = copy.deepcopy(project.requirements or [])
    sugs = copy.deepcopy(project.ai_suggestions or [])
    unv = copy.deepcopy(project.unverified_assumptions or [])
    qs = copy.deepcopy(project.questions or [])
    sources = {
        m.get("message_id", "MSG-001"): m.get("cleaned_text", "")
        for m in (project.cleaned_messages or [])
        if not m.get("is_system") and m.get("sender_role") in (None, "client")
    }

    action = payload.action
    target_id = payload.target_id
    data = payload.payload or {}
    change_summary = f"Human review: {action}"

    if action in ("approve_requirement", "edit_requirement", "reject_requirement"):
        target = next((r for r in reqs if r.get("requirement_id") == target_id), None)
        if not target:
            raise NotFoundError("Requirement not found.")

        if action == "reject_requirement":
            target["status"] = "missing" if target.get("slot_key") else "pending_review"
            target["approved_by_human"] = False
            target["semantic_verified"] = "not_checked"
            target["verification_reason"] = f"Rejected by human reviewer: {payload.reason}"
            change_summary = f"Rejected requirement {target_id}"
        else:
            if data.get("title"):
                target["title"] = data["title"]
            if data.get("statement"):
                target["statement"] = data["statement"]
            if data.get("evidence_quote") is not None:
                target["evidence_quote"] = data["evidence_quote"]

            if action == "approve_requirement" and target.get("provenance") == "client_affirmed":
                target["status"] = "confirmed"
                target["approved_by_human"] = True
                target["semantic_verified"] = "supported"
                target["verification_reason"] = (
                    payload.reason or "Human approved client affirmation of builder proposal."
                )
                change_summary = f"Approved client-affirmed requirement {target_id}"
            else:
                quote_str = (target.get("evidence_quote") or "").strip()
                src_text = sources.get(target.get("source_message_id") or "", "") or "\n".join(sources.values())
                groq = GroqService()
                check = verify_claim_against_text(
                    claim_title=target["title"],
                    claim_statement=target["statement"],
                    evidence_quote=quote_str,
                    source_text=src_text,
                    groq_service=groq if groq.is_available else None,
                    use_ai_semantic=groq.is_available,
                )
                if not check.substring_verified and quote_str:
                    for cand_id, cand_text in sources.items():
                        alt = verify_claim_against_text(
                            claim_title=target["title"],
                            claim_statement=target["statement"],
                            evidence_quote=quote_str,
                            source_text=cand_text,
                            groq_service=groq if groq.is_available else None,
                            use_ai_semantic=groq.is_available,
                        )
                        if alt.substring_verified:
                            target["source_message_id"] = cand_id
                            check = alt
                            break

                target["substring_verified"] = check.substring_verified
                target["char_span"] = check.char_span
                target["semantic_verified"] = check.semantic_verified.value
                target["verification_reason"] = check.verification_reason

                if action == "edit_requirement" and not check.substring_verified:
                    target["provenance"] = "you_added"

                requested_status = (data.get("status") or "").strip().lower()
                if check.substring_verified and check.semantic_verified == SemanticStatus.SUPPORTED:
                    if requested_status in ("unclear", "missing", "pending_review"):
                        target["status"] = requested_status
                        target["approved_by_human"] = False
                    else:
                        target["status"] = "confirmed"
                        target["approved_by_human"] = True
                elif action == "edit_requirement" and requested_status in ("unclear", "missing", "pending_review"):
                    target["status"] = requested_status
                    target["approved_by_human"] = False
                else:
                    target["status"] = "pending_review" if check.semantic_verified == SemanticStatus.CONTRADICTED else "unclear"
                    target["approved_by_human"] = False
                change_summary = f"Reviewed & verified {target_id} -> {target['status']}"

    elif action == "add_to_debt":
        target = next((r for r in reqs if r.get("requirement_id") == target_id), None)
        if not target:
            raise NotFoundError("Requirement not found.")
        updated_debt = copy.deepcopy(project.debt_items or [])
        existing_debt = next((d for d in updated_debt if d.get("requirement_id") == target_id), None)
        if existing_debt:
            existing_debt["status"] = "open"
        else:
            updated_debt.append(
                {
                    "id": f"DEBT-{len(updated_debt) + 1:03d}",
                    "requirement_id": target_id,
                    "description": f"Not stated by client — {target.get('title')}: {target.get('statement')}",
                    "category": target.get("category", "Scope and Features"),
                    "risk_level": target.get("risk_level", "high"),
                    "priority": target.get("priority", "blocking"),
                    "blocks": target.get("blocks", []),
                    "status": "open",
                    "suggested_clarification": f"Ask client to confirm {target.get('title')}.",
                }
            )
        project.debt_items = updated_debt
        change_summary = f"Added '{target.get('title')}' to Debt Tracker"

    elif action == "add_requirement":
        title = (data.get("title") or "").strip()
        statement = (data.get("statement") or "").strip()
        if not title or not statement:
            raise ValidationAppError("Title and statement are required when adding a requirement.")

        new_id = f"REQ-{len(reqs) + 1:03d}"
        quote = (data.get("evidence_quote") or "").strip()
        status = "pending_review"
        sub_ok = False
        sem_status = "not_checked"
        span = None
        reason = "Added manually by developer ('You added'); awaiting client quote or confirmation."

        if quote:
            src_text = "\n".join(sources.values())
            check = verify_claim_against_text(
                claim_title=title,
                claim_statement=statement,
                evidence_quote=quote,
                source_text=src_text,
                use_ai_semantic=False,
            )
            sub_ok = check.substring_verified
            span = check.char_span
            sem_status = check.semantic_verified.value
            reason = check.verification_reason
            if check.substring_verified and check.semantic_verified == SemanticStatus.SUPPORTED:
                status = "confirmed"

        reqs.append(
            RequirementRecord(
                requirement_id=new_id,
                category=RequirementCategory(data.get("category", "Scope and Features")),
                title=title,
                statement=statement,
                status=RequirementStatus(status),
                provenance=ProvenanceType.YOU_ADDED,
                source_message_id=next(iter(sources.keys()), None) if quote else None,
                evidence_quote=quote,
                char_span=tuple(span) if span else None,
                substring_verified=sub_ok,
                semantic_verified=SemanticStatus(sem_status),
                verification_reason=reason,
                approved_by_human=True,
                priority=data.get("priority", "important"),
                blocks=data.get("blocks", []),
            ).model_dump(mode="json")
        )
        change_summary = f"Added requirement {new_id} (You added)"

    elif action in ("approve_suggestion", "reject_suggestion", "edit_suggestion", "suggestion_to_question"):
        sug = next((s for s in sugs if s.get("id") == target_id), None)
        if not sug:
            raise NotFoundError("Suggestion not found.")

        if action == "approve_suggestion":
            # Approving labels it "Approved suggestion" and NEVER implies client agreement
            sug["status"] = "approved"
            sug["provenance"] = "approved_suggestion"
            change_summary = f"Approved AI suggestion {target_id} (labelled Approved suggestion)"
        elif action == "reject_suggestion":
            sug["status"] = "rejected"
            change_summary = f"Rejected AI suggestion {target_id}"
        elif action == "edit_suggestion":
            if data.get("title"):
                sug["title"] = data["title"]
            if data.get("statement"):
                sug["statement"] = data["statement"]
            change_summary = f"Edited AI suggestion {target_id}"
        elif action == "suggestion_to_question":
            new_q = QuestionItem(
                id=f"Q-{len(qs) + 1:03d}",
                question=f"Would you like to include '{sug['title']}' ({sug['statement']}) in scope?",
                category=RequirementCategory(sug.get("category", "Scope and Features")),
                priority=sug.get("priority", "nice_to_know"),
                blocks=sug.get("blocks", []),
                reason="Converted from AI suggestion via Assumption Firewall.",
                status="open",
            ).model_dump(mode="json")
            qs.append(new_q)
            sug["status"] = "asked_client"
            change_summary = f"Converted suggestion {target_id} into client clarification question"

    elif action in ("resolve_assumption", "reject_assumption"):
        item = next((u for u in unv if u.get("id") == target_id), None)
        if not item:
            raise NotFoundError("Unverified assumption not found.")
        unv = [u for u in unv if u.get("id") != target_id]
        change_summary = f"Dismissed unverified assumption {target_id}"
    else:
        raise ValidationAppError(f"Unsupported approval action: {action}")

    project.requirements = reqs
    project.ai_suggestions = sugs
    project.unverified_assumptions = unv
    project.questions = qs
    _recalculate_project_state(project, rebuild_questions=(action != "suggestion_to_question"))

    v = record_project_version(
        db=db,
        project=project,
        change_summary=change_summary,
        change_reason=payload.reason,
    )
    act_type = "suggestion_approved" if action == "approve_suggestion" else "workspace_review"
    act_text = (
        f"Suggestion approved in {project.name} v{v.version_number}"
        if action == "approve_suggestion"
        else f"{change_summary} — {project.name} v{v.version_number}"
    )
    create_activity(
        db,
        event_type=act_type,
        message=act_text,
        project_id=project.id,
        project_name=project.name,
    )

    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.patch("/{project_id}/participants", response_model=ProjectDetail)
def update_project_participants(
    project_id: str,
    payload: ParticipantRolesUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update speaker roles, re-run verification strictly on active client messages, and create a new immutable version."""
    project = get_owned_project_or_404(db, project_id, current_user.id)
    valid_roles = {"client", "builder", "other", "ignore"}
    for sender, role in payload.participant_roles.items():
        if role not in valid_roles:
            raise ValidationAppError(f"Invalid role '{role}' for participant '{sender}'.")

    if not any(role == "client" for role in payload.participant_roles.values()):
        raise ValidationAppError("Assign at least one participant as 'Client' before re-running verification.")

    res = rerun_verification_for_roles(
        raw_message=project.raw_message,
        existing_cleaned_messages=project.cleaned_messages or [],
        new_participant_roles=payload.participant_roles,
        category=project.category,
        existing_suggestions=project.ai_suggestions or [],
        existing_questions=project.questions or [],
    )

    project.participant_roles = dict(payload.participant_roles)
    project.cleaned_messages = [m.model_dump(mode="json") for m in res.cleaned_messages]
    project.requirements = [r.model_dump(mode="json") for r in res.requirements]
    project.ai_suggestions = [s.model_dump(mode="json") for s in res.ai_suggestions]
    project.unverified_assumptions = [u.model_dump(mode="json") for u in res.unverified_assumptions]
    project.debt_items = [d.model_dump(mode="json") for d in res.debt_items]
    project.questions = [q.model_dump(mode="json") for q in res.questions]
    project.readiness_score = res.readiness.overall_score
    project.readiness_verdict = res.readiness.verdict
    project.readiness_data = res.readiness.model_dump(mode="json")
    project.analysis_mode = res.mode
    project.mode_notice = res.mode_notice
    project.pipeline_stats = res.pipeline_stats.model_dump(mode="json")
    project.brief = build_brief_document(
        project_name=project.name,
        category=project.category,
        requirements=res.requirements,
        suggestions=res.ai_suggestions,
        questions=res.questions,
        existing_brief=project.brief,
    )
    if project.signoff_packs:
        project.pack_outdated = True
        updated_packs = []
        for pk in project.signoff_packs:
            pk_copy = dict(pk)
            pk_copy["outdated"] = True
            updated_packs.append(pk_copy)
        project.signoff_packs = updated_packs

    v = record_project_version(
        db=db,
        project=project,
        change_summary="Participant roles updated & verification re-run",
        change_reason="Participant roles changed",
    )
    create_activity(
        db,
        event_type="participant_roles_updated",
        message=f"Participant roles updated in {project.name} v{v.version_number} ({project.readiness_verdict})",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.get("/{project_id}/export")
def export_project(
    project_id: str,
    format: str = Query(default="markdown", pattern="^(pdf|markdown|json)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    latest_version = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .count()
    ) or 1
    proj_dict = _project_to_dict(project)
    safe_slug = "".join(c if c.isalnum() or c in "-_" else "_" for c in project.name.lower()).strip("_") or "brief"

    if format == "json":
        payload = export_project_json(proj_dict, latest_version)
        create_activity(
            db,
            event_type="brief_exported",
            message=f"Brief exported (JSON) for {project.name} v{latest_version}",
            project_id=project.id,
            project_name=project.name,
        )
        db.commit()
        return Response(
            content=json.dumps(payload, indent=2, default=str),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{safe_slug}_v{latest_version}.json"'},
        )
    if format == "markdown":
        md = export_project_markdown(proj_dict, latest_version)
        create_activity(
            db,
            event_type="brief_exported",
            message=f"Brief exported (Markdown) for {project.name} v{latest_version}",
            project_id=project.id,
            project_name=project.name,
        )
        db.commit()
        return Response(
            content=md,
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_slug}_v{latest_version}.md"'},
        )

    pdf_bytes = export_project_pdf(proj_dict, latest_version)
    create_activity(
        db,
        event_type="brief_exported",
        message=f"Brief exported (PDF) for {project.name} v{latest_version}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug}_v{latest_version}.pdf"'},
    )


@router.get("/{project_id}/export/signoff")
def export_project_signoff_pdf(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Export one-page Scope Sign-Off PDF. Blocked when verdict is RED."""
    project = get_owned_project_or_404(db, project_id, current_user.id)

    if project.readiness_verdict == "RED":
        reasons = (project.readiness_data or {}).get("reasons", [])
        detail = " ".join(reasons) if reasons else "Score is below 45, a critical item is missing, or a contradiction is open."
        raise AppError(
            f"Sign-off PDF is blocked because Safe-to-Start verdict is RED. {detail}",
            status_code=400,
            code="signoff_blocked_red",
        )

    latest_version = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .count()
    ) or 1
    proj_dict = _project_to_dict(project)
    safe_slug = "".join(c if c.isalnum() or c in "-_" else "_" for c in project.name.lower()).strip("_") or "brief"
    pdf_bytes = export_signoff_pdf(proj_dict, latest_version)
    create_activity(
        db,
        event_type="brief_exported",
        message=f"Scope Sign-Off PDF exported for {project.name} v{latest_version}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_slug}_signoff_v{latest_version}.pdf"'},
    )
