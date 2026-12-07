"""Direct analysis, Trust Layer verification, question generation, and reply merge endpoints."""

import copy
import email
from email import policy
import uuid
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.core.security import validate_message_text
from app.database.session import get_db
from app.models.project import AppSettings, ClientReply, Project, User
from typing import Optional
from app.rules.thread_cleaner import clean_message_thread, clean_thread_with_metadata
from app.schemas.analysis import (
    AnalyzeRequest,
    QuestionsRequest,
    VerifyClaimRequest,
    VerifyClaimResponse,
)
from app.schemas.reply import (
    ReplyDiffItem,
    ReplyMergeApplyRequest,
    ReplyMergePreviewRequest,
    ReplyMergePreviewResponse,
)
from app.schemas.requirement import QuestionItem, RequirementRecord, SuggestionRecord
from app.services.groq_client import GroqService
from app.services.activity_service import create_activity
from app.services.brief_builder import build_brief_document
from app.services.pipeline import run_analysis_pipeline
from app.services.question_generator import generate_clarification_questions
from app.services.reply_merger import finalize_reply_merge, preview_reply_merge
from app.services.trust_layer import verify_claim_against_text
from app.services.version_manager import record_project_version

router = APIRouter(prefix="/api", tags=["analysis"])


@router.post("/analyze")
def analyze_message(
    payload: AnalyzeRequest,
    _current_user: User = Depends(get_current_user),
):
    """Run cleaning, extraction, Trust Layer verification, question generation, and readiness scoring."""
    settings = get_settings()
    validate_message_text(payload.message, settings.MAX_MESSAGE_CHARS)

    result = run_analysis_pipeline(
        raw_message=payload.message,
        category=payload.category,
        allow_sample_mode_label=True,
    )
    return {
        "mode": result.mode,
        "mode_notice": result.mode_notice,
        "cleaned_messages": [m.model_dump(mode="json") for m in result.cleaned_messages],
        "requirements": [r.model_dump(mode="json") for r in result.requirements],
        "ai_suggestions": [s.model_dump(mode="json") for s in result.ai_suggestions],
        "unverified_assumptions": [u.model_dump(mode="json") for u in result.unverified_assumptions],
        "debt_items": [d.model_dump(mode="json") for d in result.debt_items],
        "questions": [q.model_dump(mode="json") for q in result.questions],
        "readiness": result.readiness.model_dump(mode="json"),
        "sources": result.sources,
        "pipeline_stats": result.pipeline_stats.model_dump(mode="json"),
        "path_to_green": result.path_to_green.model_dump(mode="json"),
    }


class CleanThreadRequest(BaseModel):
    message: str = Field(..., min_length=1)
    id_prefix: str = "msg"


@router.post("/clean-thread")
def clean_thread_preview(
    payload: CleanThreadRequest,
    _current_user: User = Depends(get_current_user),
):
    """Run rule-based thread cleaner and return cleaned text, msg_01.. ids, index map, and removal summary."""
    settings = get_settings()
    validate_message_text(payload.message, settings.MAX_MESSAGE_CHARS)
    res = clean_thread_with_metadata(
        raw_text=payload.message,
        id_prefix=payload.id_prefix,
        keep_speaker_labels=True,
    )
    return {
        "cleaned_text": res.cleaned_text,
        "messages": [m.model_dump(mode="json") for m in res.messages],
        "index_map": res.index_map,
        "stats": res.stats,
        "summary": res.summary,
    }


class AnalyseBriefRequest(BaseModel):
    message: str = Field(..., min_length=1)
    project_name: Optional[str] = Field(default=None, max_length=200)
    client_name: Optional[str] = Field(default=None, max_length=200)
    source_type: str = "WhatsApp"
    category: str = "Website"
    mode: Optional[str] = None  # "ai" | "demo" | None
    create_project: bool = True


@router.post("/analyse")
def analyse_and_create_project(
    payload: AnalyseBriefRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Run full Cleaning -> Extraction -> Quote Verification -> Scoring pipeline (AI or Demo mode)
    and optionally persist a new workspace project in the database.
    """
    settings = get_settings()
    validate_message_text(payload.message, settings.MAX_MESSAGE_CHARS)

    settings_row = db.query(AppSettings).filter(AppSettings.id == current_user.id).first()
    force_demo = (
        (payload.mode or "").strip().lower() == "demo"
        or (settings_row is not None and settings_row.analysis_mode_pref == "demo")
    )
    groq_svc = (
        GroqService(
            api_key_override=settings_row.groq_api_key,
            model_override=settings_row.groq_model,
        )
        if settings_row and (settings_row.groq_api_key or settings_row.groq_model)
        else None
    )
    result = run_analysis_pipeline(
        raw_message=payload.message,
        category=payload.category,
        groq_service=groq_svc,
        allow_sample_mode_label=True,
        force_demo_mode=force_demo,
    )

    project_id = None
    if payload.create_project:
        name_clean = (payload.project_name or "").strip() or "Untitled Brief"
        project_id = str(uuid.uuid4())
        brief = build_brief_document(
            project_name=name_clean,
            category=payload.category,
            requirements=result.requirements,
            suggestions=result.ai_suggestions,
            questions=result.questions,
        )
        project = Project(
            id=project_id,
            user_id=current_user.id,
            name=name_clean,
            client_name=payload.client_name.strip() if payload.client_name and payload.client_name.strip() else None,
            category=payload.category,
            raw_message=payload.message,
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
        )
        db.add(project)
        db.flush()
        record_project_version(
            db=db,
            project=project,
            change_summary=f"Initial {payload.source_type} brief analysis & Trust Layer verification",
            change_reason="Created from /new workspace",
        )
        create_activity(
            db,
            event_type="project_created",
            message=f"Created brief '{project.name}' ({project.readiness_verdict}, {int(project.readiness_score) if float(project.readiness_score).is_integer() else project.readiness_score}/100)",
            project_id=project.id,
            project_name=project.name,
        )
        db.commit()

    return {
        "project_id": project_id,
        "mode": result.mode,
        "mode_notice": result.mode_notice,
        "cleaned_messages": [m.model_dump(mode="json") for m in result.cleaned_messages],
        "requirements": [r.model_dump(mode="json") for r in result.requirements],
        "ai_suggestions": [s.model_dump(mode="json") for s in result.ai_suggestions],
        "unverified_assumptions": [u.model_dump(mode="json") for u in result.unverified_assumptions],
        "debt_items": [d.model_dump(mode="json") for d in result.debt_items],
        "questions": [q.model_dump(mode="json") for q in result.questions],
        "readiness": result.readiness.model_dump(mode="json"),
        "sources": result.sources,
        "pipeline_stats": result.pipeline_stats.model_dump(mode="json"),
        "path_to_green": result.path_to_green.model_dump(mode="json"),
    }


class ImportFileTextRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=255)
    content: str = Field(..., min_length=1)


def _extract_eml_body(raw_eml: str) -> str:
    msg = email.message_from_string(raw_eml, policy=policy.default)
    if msg.is_multipart():
        parts = []
        for part in msg.walk():
            if part.get_content_type() == "text/plain" and not part.get_filename():
                try:
                    parts.append(part.get_content())
                except Exception:
                    payload = part.get_payload(decode=True)
                    if payload:
                        parts.append(payload.decode("utf-8", errors="replace"))
        if parts:
            return "\n".join(parts).strip()
    else:
        try:
            body = msg.get_content()
            if isinstance(body, str) and body.strip():
                return body.strip()
        except Exception:
            pass
    return raw_eml


@router.post("/import-file")
def import_client_file(
    payload: ImportFileTextRequest,
    _current_user: User = Depends(get_current_user),
):
    """Parse uploaded WhatsApp (.txt), plain (.txt), or email (.eml) files through the thread cleaner."""
    settings = get_settings()
    raw = payload.content
    if payload.filename.lower().endswith(".eml"):
        raw = _extract_eml_body(raw)

    validate_message_text(raw, settings.MAX_MESSAGE_CHARS)
    cleaned_parts = clean_message_thread(raw, id_prefix="MSG")
    cleaned_joined = "\n".join(
        f"{(p.sender + ': ') if p.sender else ''}{p.cleaned_text}" for p in cleaned_parts
    ).strip()

    return {
        "filename": payload.filename,
        "extracted_text": cleaned_joined or raw.strip(),
        "cleaned_messages": [m.model_dump(mode="json") for m in cleaned_parts],
        "char_count": len(cleaned_joined or raw.strip()),
    }


@router.post("/verify", response_model=VerifyClaimResponse)
def verify_claim(
    payload: VerifyClaimRequest,
    _current_user: User = Depends(get_current_user),
):
    """Run Trust Layer Stage A (quote check) + Stage B (meaning check) on a single claim."""
    settings = get_settings()
    validate_message_text(payload.source_text, settings.MAX_MESSAGE_CHARS)

    groq = GroqService()
    return verify_claim_against_text(
        claim_title=payload.claim_title,
        claim_statement=payload.claim_statement,
        evidence_quote=payload.evidence_quote,
        source_text=payload.source_text,
        groq_service=groq if groq.is_available else None,
        use_ai_semantic=groq.is_available,
    )


@router.post("/questions")
def build_questions(
    payload: QuestionsRequest,
    _current_user: User = Depends(get_current_user),
):
    """Generate ranked clarification questions without repeating answered items."""
    questions = generate_clarification_questions(
        requirements=payload.requirements,
        existing_questions=payload.existing_questions,
    )
    return {"questions": [q.model_dump(mode="json") for q in questions]}


@router.post("/replies/merge", response_model=ReplyMergePreviewResponse)
def merge_reply_preview(
    payload: ReplyMergePreviewRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Clean & verify a client reply, detect contradictions, and return a before/after diff preview."""
    settings = get_settings()
    validate_message_text(payload.reply_text, settings.MAX_MESSAGE_CHARS)

    project = get_owned_project_or_404(db, payload.project_id, current_user.id)

    existing_reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    reply_num = len(project.replies or []) + 1

    preview = preview_reply_merge(
        existing_requirements=existing_reqs,
        existing_debt_items=project.debt_items or [],
        reply_text=payload.reply_text,
        reply_number=reply_num,
        category=project.category,
    )

    # Save pending merge preview on project so user can review & approve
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


@router.post("/replies/merge/apply")
def apply_reply_merge(
    payload: ReplyMergeApplyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Commit human-approved Reply Merge changes, preserve old values, and record a new version."""
    settings = get_settings()
    validate_message_text(payload.reply_text, settings.MAX_MESSAGE_CHARS)

    project = get_owned_project_or_404(db, payload.project_id, current_user.id)

    existing_reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    existing_sugs = [SuggestionRecord(**s) for s in (project.ai_suggestions or [])]
    existing_qs = [QuestionItem(**q) for q in (project.questions or [])]

    # Re-run or read pending merge diff items
    if project.pending_merge and project.pending_merge.get("source_message_id") == payload.source_message_id:
        diff_items = [ReplyDiffItem(**d) for d in project.pending_merge.get("diff_items", [])]
        cleaned_reply = project.pending_merge.get("cleaned_reply", payload.reply_text)
    else:
        reply_num = len(project.replies or []) + 1
        preview = preview_reply_merge(
            existing_requirements=existing_reqs,
            existing_debt_items=project.debt_items or [],
            reply_text=payload.reply_text,
            reply_number=reply_num,
            category=project.category,
        )
        diff_items = [ReplyDiffItem(**d) for d in preview["diff_items"]]
        cleaned_reply = preview["cleaned_reply"]

    merged = finalize_reply_merge(
        project_name=project.name,
        category=project.category,
        existing_requirements=existing_reqs,
        existing_suggestions=existing_sugs,
        existing_questions=existing_qs,
        existing_brief=project.brief or {},
        diff_items=diff_items,
        accepted_diff_ids=payload.accepted_diff_ids,
        resolution_choices=payload.resolution_choices,
        existing_debt_items=project.debt_items or [],
    )

    # Persist reply source message so evidence spans remain inspectable
    cleaned_msgs = copy.deepcopy(project.cleaned_messages or [])
    cleaned_msgs.append(
        {
            "message_id": payload.source_message_id,
            "sender": "Client Reply",
            "timestamp": None,
            "raw_text": payload.reply_text,
            "cleaned_text": cleaned_reply,
        }
    )

    reply_row = ClientReply(
        id=str(uuid.uuid4()),
        project_id=project.id,
        message_id=payload.source_message_id,
        raw_text=payload.reply_text,
        cleaned_text=cleaned_reply,
        applied=True,
        diff_summary={
            "accepted_diff_ids": payload.accepted_diff_ids,
            "resolution_choices": payload.resolution_choices,
            "diff_items": [d.model_dump(mode="json") for d in diff_items],
        },
    )
    db.add(reply_row)

    project.cleaned_messages = cleaned_msgs
    project.requirements = merged["requirements"]
    project.debt_items = merged["debt_items"]
    project.questions = merged["questions"]
    project.readiness_data = merged["readiness"]
    project.readiness_score = merged["readiness"]["overall_score"]
    project.readiness_verdict = merged["readiness"]["verdict"]
    project.brief = merged["brief"]
    project.pending_merge = None
    merged_reqs = [RequirementRecord(**r) for r in merged["requirements"]]
    project.pipeline_stats = {
        "claims_proposed_by_ai": len([r for r in merged_reqs if r.status.value != "missing"]),
        "passed_quote_check": len([r for r in merged_reqs if r.substring_verified]),
        "supported_by_meaning_check": len(
            [r for r in merged_reqs if r.substring_verified and r.semantic_verified.value == "supported"]
        ),
        "sent_to_review": len(
            [r for r in merged_reqs if r.status.value in ("unclear", "pending_review")]
        ),
        "demoted_to_suggestion": (project.pipeline_stats or {}).get("demoted_to_suggestion", 0),
        "rejected_claims": (project.pipeline_stats or {}).get("rejected_claims", []),
    }

    reply_idx = len(project.replies or [])
    v = record_project_version(
        db=db,
        project=project,
        change_summary=f"Reply {reply_idx} merged: +{len(payload.accepted_diff_ids)} confirmed",
        change_reason=payload.reason,
    )
    create_activity(
        db,
        event_type="reply_merged",
        message=f"Reply merged into {project.name} v{v.version_number}",
        project_id=project.id,
        project_name=project.name,
    )

    db.commit()
    db.refresh(project)

    return {
        "project_id": project.id,
        "readiness_score": project.readiness_score,
        "readiness_verdict": project.readiness_verdict,
        "readiness_data": project.readiness_data,
        "requirements": project.requirements,
        "debt_items": project.debt_items,
        "questions": project.questions,
        "brief": project.brief,
        "cleaned_messages": project.cleaned_messages,
    }
