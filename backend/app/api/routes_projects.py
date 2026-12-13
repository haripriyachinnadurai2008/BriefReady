"""Project CRUD, readiness, human approval, versions, and export endpoints."""

import copy
from datetime import datetime, timezone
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
from app.rules.import_parsers import auto_detect_and_parse_text, build_participants_summary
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
        "audit_log": getattr(project, "audit_log", None) or [],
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


def _client_sources_by_id(cleaned_messages: List[dict]) -> dict[str, dict]:
    """Return active non-system client-authored messages keyed by message_id (never unknown/builder)."""
    out: dict[str, dict] = {}
    for m in cleaned_messages or []:
        if m.get("is_system"):
            continue
        role = m.get("sender_role")
        stype = m.get("source_type") or "plain"
        is_client = role == "client" or (role is None and stype in ("plain", "client_reply"))
        if is_client:
            mid = m.get("message_id") or "MSG-001"
            out[mid] = m
    return out


def _append_audit_entry(audit_list: List[dict], req: dict, decision: str) -> None:
    verdicts = {}
    pstatus = {}
    mids = [req["source_message_id"]] if req.get("source_message_id") else []
    for chk in req.get("checks") or []:
        pv = str(chk.get("provider") or "unknown")
        dv = str(chk.get("display_verdict") or chk.get("verdict") or "UNAVAILABLE").upper()
        if dv == "SUPPORTED":
            dv = "SUPPORTS"
        elif dv == "CONTRADICTED":
            dv = "CONTRADICTS"
        verdicts[pv] = dv
        pstatus[pv] = str(chk.get("status") or "unknown")
        for mid in chk.get("message_ids") or []:
            if mid and mid not in mids:
                mids.append(mid)
    audit_list.append(
        {
            "audit_id": f"AUD-{req.get('requirement_id', 'REQ')}-{len(audit_list) + 1:03d}",
            "requirement_id": req.get("requirement_id"),
            "requirement_title": req.get("title"),
            "message_ids": mids,
            "evidence_quote": req.get("evidence_quote", ""),
            "source_sender": req.get("source_sender"),
            "verdicts": verdicts,
            "provider_status": pstatus,
            "consensus": req.get("agreement") or "human_review",
            "mode": req.get("verification_mode") or "human_review",
            "human_decision": decision,
            "resulting_status": req.get("status"),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )


def _enforce_trust_layer_on_patch(
    incoming_reqs: List[dict],
    existing_reqs: List[dict],
    source_texts_by_id: dict[str, str],
) -> List[dict]:
    """
    Prevent frontend from setting status='confirmed' directly without backend Trust Layer verification.
    Re-verifies edited titles/statements/quotes strictly against Client messages.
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
                and prev.get("title") == req.title
                and prev.get("statement") == req.statement
                and prev.get("evidence_quote") == req.evidence_quote
            )
            if not already_verified:
                req.approved_by_human = False
                src_text = source_texts_by_id.get(req.source_message_id or "", "")
                matched_id = req.source_message_id if src_text else None
                check = None
                if src_text:
                    check = verify_claim_against_text(
                        claim_title=req.title,
                        claim_statement=req.statement,
                        evidence_quote=req.evidence_quote,
                        source_text=src_text,
                        groq_service=groq if groq.is_available else None,
                        use_ai_semantic=groq.is_available,
                    )
                if (check is None or not check.substring_verified) and req.evidence_quote:
                    for cand_id, cand_text in source_texts_by_id.items():
                        alt = verify_claim_against_text(
                            claim_title=req.title,
                            claim_statement=req.statement,
                            evidence_quote=req.evidence_quote,
                            source_text=cand_text,
                            groq_service=groq if groq.is_available else None,
                            use_ai_semantic=groq.is_available,
                        )
                        if alt.substring_verified:
                            matched_id = cand_id
                            check = alt
                            break
                if check is None or not check.substring_verified or not matched_id:
                    req.substring_verified = False
                    req.semantic_verified = SemanticStatus.NOT_CHECKED
                    req.verification_reason = "No active Client message contains this quote."
                    req.status = RequirementStatus.PENDING_REVIEW
                    sanitized.append(req.model_dump(mode="json"))
                    continue
                req.source_message_id = matched_id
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
    if payload.participant_roles is not None:
        if not any(v == "client" for v in payload.participant_roles.values()):
            raise ValidationAppError("Assign at least one participant as 'Client' before creating the project.")
        if parsed_objs:
            missing_senders = sorted(
                {
                    m.sender
                    for m in parsed_objs
                    if not m.is_system and m.sender and m.sender not in payload.participant_roles
                }
            )
            if missing_senders:
                raise ValidationAppError(
                    f"Unassigned participant(s): {', '.join(missing_senders)}. Assign roles before creating the project."
                )
    else:
        if parsed_objs and (
            len({m.sender for m in parsed_objs if not m.is_system and m.sender}) > 1
            or any((m.source_type or "plain") != "plain" for m in parsed_objs)
        ):
            raise ValidationAppError("Imported conversation requires assigning participant roles with at least one Client.")
        elif payload.raw_message.strip():
            detected = auto_detect_and_parse_text(payload.raw_message)
            speakers = {m.sender for m in detected.messages if not m.is_system and m.sender}
            if len(speakers) > 1 or any(str(s).lower().startswith("unknown") for s in speakers):
                raise ValidationAppError("Multi-speaker conversation detected: assign participant roles before creating the project.")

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
        audit_log=result.audit_log,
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

    client_map = _client_sources_by_id(project.cleaned_messages or [])
    sources = {mid: m.get("cleaned_text", "") for mid, m in client_map.items()}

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
        participant_roles=project.participant_roles or {},
        default_client_name=project.client_name,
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
    if "audit_log" in snap:
        project.audit_log = snap.get("audit_log", [])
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
    audit_entries = copy.deepcopy(getattr(project, "audit_log", None) or [])
    client_map = _client_sources_by_id(project.cleaned_messages or [])
    sources = {mid: m.get("cleaned_text", "") for mid, m in client_map.items()}

    action = payload.action
    target_id = payload.target_id
    data = payload.payload or {}
    change_summary = f"Human review: {action}"

    if action in ("approve_requirement", "edit_requirement", "reject_requirement", "contradicted", "request_clarification"):
        target = next((r for r in reqs if r.get("requirement_id") == target_id), None)
        if not target:
            raise NotFoundError("Requirement not found.")

        if action == "reject_requirement":
            target["status"] = "missing" if target.get("slot_key") else "pending_review"
            target["approved_by_human"] = False
            target["semantic_verified"] = "not_checked"
            target["verification_reason"] = f"Rejected by human reviewer: {payload.reason}"
            _append_audit_entry(audit_entries, target, "rejected")
            change_summary = f"Rejected requirement {target_id}"
        elif action == "contradicted":
            target["status"] = "pending_review"
            target["approved_by_human"] = False
            target["semantic_verified"] = "contradicted"
            target["risk_level"] = "high"
            target["verification_reason"] = f"Flagged contradicted by human reviewer: {payload.reason}"
            _append_audit_entry(audit_entries, target, "contradicted")
            change_summary = f"Marked {target_id} as Contradicted"
        elif action == "request_clarification":
            target["status"] = "unclear"
            target["approved_by_human"] = False
            target["verification_reason"] = f"Clarification requested by human reviewer: {payload.reason}"
            if not any(q.get("requirement_id") == target_id and q.get("status") != "removed" for q in qs):
                qs.append(
                    QuestionItem(
                        id=f"Q-{len(qs) + 1:03d}",
                        requirement_id=target_id,
                        question=f"Please clarify '{target.get('title')}': {target.get('statement')}",
                        category=RequirementCategory(target.get("category", "Scope and Features")),
                        priority=target.get("priority", "important"),
                        blocks=target.get("blocks", []),
                        reason=payload.reason or "Human reviewer requested client clarification.",
                        status="open",
                    ).model_dump(mode="json")
                )
            _append_audit_entry(audit_entries, target, "request_clarification")
            change_summary = f"Requested client clarification for {target_id}"
        else:
            if data.get("title"):
                target["title"] = data["title"]
            if data.get("statement"):
                target["statement"] = data["statement"]
            if data.get("evidence_quote") is not None:
                target["evidence_quote"] = data["evidence_quote"]
            if action == "edit_requirement":
                target["approved_by_human"] = False

            quote_str = (target.get("evidence_quote") or "").strip()
            src_mid = target.get("source_message_id")
            src_text = sources.get(src_mid or "", "")
            groq = GroqService()

            if action == "approve_requirement" and target.get("provenance") == "client_affirmed":
                matched_aff_id = src_mid if src_mid in sources else None
                aff_check = (
                    verify_claim_against_text(
                        claim_title=target["title"],
                        claim_statement=target["statement"],
                        evidence_quote=quote_str,
                        source_text=sources[matched_aff_id],
                        groq_service=None,
                        use_ai_semantic=False,
                    )
                    if matched_aff_id and quote_str
                    else None
                )
                if not matched_aff_id or not aff_check or not aff_check.substring_verified:
                    target["status"] = "pending_review"
                    target["substring_verified"] = False
                    target["approved_by_human"] = False
                    target["verification_reason"] = (
                        "Cannot confirm client-affirmed item: no active Client message quote exists."
                    )
                    _append_audit_entry(audit_entries, target, "blocked_no_client_quote")
                else:
                    target["substring_verified"] = True
                    target["char_span"] = aff_check.char_span
                    target["status"] = "confirmed"
                    target["approved_by_human"] = True
                    target["semantic_verified"] = "supported"
                    target["verification_reason"] = (
                        payload.reason or "Human approved verified client affirmation of builder proposal."
                    )
                    _append_audit_entry(audit_entries, target, "accepted")
                change_summary = f"Reviewed client-affirmed requirement {target_id}"
            else:
                matched_cid = src_mid if src_text else None
                check = (
                    verify_claim_against_text(
                        claim_title=target["title"],
                        claim_statement=target["statement"],
                        evidence_quote=quote_str,
                        source_text=src_text,
                        groq_service=groq if groq.is_available else None,
                        use_ai_semantic=groq.is_available,
                    )
                    if src_text
                    else None
                )
                if (check is None or not check.substring_verified) and quote_str:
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
                            matched_cid = cand_id
                            check = alt
                            break

                requested_status = (data.get("status") or "").strip().lower()
                if check is None or not check.substring_verified or not matched_cid:
                    target["substring_verified"] = False
                    target["char_span"] = None
                    target["semantic_verified"] = "not_checked"
                    target["verification_reason"] = (
                        "Quote or speaker verification failed: humans cannot confirm claims without a verbatim quote from a Client participant."
                    )
                    if action == "edit_requirement":
                        target["provenance"] = "you_added"
                    target["status"] = (
                        requested_status
                        if (action == "edit_requirement" and requested_status in ("unclear", "missing", "pending_review"))
                        else "pending_review"
                    )
                    target["approved_by_human"] = False
                    _append_audit_entry(audit_entries, target, f"{action}_unverified")
                else:
                    target["source_message_id"] = matched_cid
                    msg_meta = client_map.get(matched_cid) or {}
                    target["source_sender"] = msg_meta.get("sender")
                    target["source_timestamp"] = msg_meta.get("raw_timestamp") or msg_meta.get("timestamp")
                    target["substring_verified"] = check.substring_verified
                    target["char_span"] = check.char_span
                    target["semantic_verified"] = check.semantic_verified.value
                    target["verification_reason"] = check.verification_reason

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
                        target["status"] = (
                            "pending_review"
                            if check.semantic_verified == SemanticStatus.CONTRADICTED
                            else "unclear"
                        )
                        target["approved_by_human"] = False
                    _append_audit_entry(
                        audit_entries,
                        target,
                        "accepted" if target["status"] == "confirmed" else f"{action}_{target['status']}",
                    )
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

        matched_cand_id = None
        if quote:
            for cand_id, cand_text in sources.items():
                check = verify_claim_against_text(
                    claim_title=title,
                    claim_statement=statement,
                    evidence_quote=quote,
                    source_text=cand_text,
                    use_ai_semantic=False,
                )
                if check.substring_verified:
                    matched_cand_id = cand_id
                    sub_ok = check.substring_verified
                    span = check.char_span
                    sem_status = check.semantic_verified.value
                    reason = check.verification_reason
                    if check.semantic_verified == SemanticStatus.SUPPORTED:
                        status = "confirmed"
                    break
            if not matched_cand_id:
                reason = "Manual requirement quote not found in any active Client message; stays pending review."

        reqs.append(
            RequirementRecord(
                requirement_id=new_id,
                category=RequirementCategory(data.get("category", "Scope and Features")),
                title=title,
                statement=statement,
                status=RequirementStatus(status),
                provenance=ProvenanceType.YOU_ADDED,
                source_message_id=matched_cand_id,
                evidence_quote=quote,
                char_span=tuple(span) if span else None,
                substring_verified=sub_ok,
                semantic_verified=SemanticStatus(sem_status),
                verification_reason=reason,
                approved_by_human=(status == "confirmed"),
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
    project.audit_log = audit_entries
    if project.signoff_packs:
        project.pack_outdated = True
    _recalculate_project_state(project, rebuild_questions=(action not in ("suggestion_to_question", "request_clarification")))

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
        existing_requirements=project.requirements or [],
        existing_debt_items=project.debt_items or [],
        existing_audit_log=getattr(project, "audit_log", None) or [],
    )

    project.participant_roles = dict(payload.participant_roles)
    project.cleaned_messages = [m.model_dump(mode="json") for m in res.cleaned_messages]
    project.requirements = [r.model_dump(mode="json") for r in res.requirements]
    project.ai_suggestions = [s.model_dump(mode="json") for s in res.ai_suggestions]
    project.unverified_assumptions = [u.model_dump(mode="json") for u in res.unverified_assumptions]
    project.debt_items = [d.model_dump(mode="json") for d in res.debt_items]
    project.questions = [q.model_dump(mode="json") for q in res.questions]
    project.audit_log = res.audit_log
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
    """Export one-page Scope Sign-Off PDF. Strictly enforced at GREEN only (blocked on RED and AMBER)."""
    project = get_owned_project_or_404(db, project_id, current_user.id)

    if project.readiness_verdict != "GREEN":
        reasons = (project.readiness_data or {}).get("reasons", [])
        detail = " ".join(reasons) if reasons else "Readiness verdict must be GREEN before exporting scope sign-off."
        raise AppError(
            f"Sign-off PDF is blocked because Safe-to-Start verdict is {project.readiness_verdict} (requires GREEN). {detail}",
            status_code=400,
            code="signoff_blocked_not_green",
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
