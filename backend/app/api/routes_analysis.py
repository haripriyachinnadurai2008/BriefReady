"""Direct analysis, Trust Layer verification, question generation, and reply merge endpoints."""

import copy
import email
from email import policy
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.config import get_settings
from app.core.errors import NotFoundError, ValidationAppError
from app.core.security import validate_message_text
from app.database.session import get_db
from app.models.project import AppSettings, ClientReply, Project, User
from app.rules.import_parsers import (
    ParseImportResult,
    auto_detect_and_parse_text,
    build_participants_summary,
    parse_eml_files,
    parse_slack_channel_json,
    parse_slack_zip,
)
from app.rules.thread_cleaner import clean_message_thread, clean_thread_with_metadata
from app.schemas.analysis import (
    AnalyzeRequest,
    CleanedMessagePart,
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
    parsed_messages: Optional[List[Dict[str, Any]]] = None
    participant_roles: Optional[Dict[str, str]] = None
    date_preference: Optional[str] = None
    import_metadata: Optional[Dict[str, Any]] = None


def _validate_client_role_requirement(
    parsed_msgs: Optional[List[CleanedMessagePart]],
    participant_roles: Optional[Dict[str, str]],
    raw_message: str = "",
) -> None:
    if participant_roles is not None:
        if not any(role == "client" for role in participant_roles.values()):
            raise ValidationAppError("Assign at least one participant as 'Client' before running analysis.")
        if parsed_msgs:
            missing_senders = sorted(
                {
                    m.sender
                    for m in parsed_msgs
                    if not m.is_system and m.sender and m.sender not in participant_roles
                }
            )
            if missing_senders:
                raise ValidationAppError(
                    f"Unassigned participant(s): {', '.join(missing_senders)}. Assign a role (or Ignore) for every speaker."
                )
        return

    if parsed_msgs:
        speakers = {m.sender for m in parsed_msgs if not m.is_system and m.sender}
        is_multi = len(speakers) > 1 or any(
            (m.source_type or "plain") not in ("plain", "client_reply") for m in parsed_msgs
        )
        if is_multi:
            raise ValidationAppError("Imported/multi-speaker thread requires assigning participant roles with at least one Client.")
    elif raw_message.strip():
        detected = auto_detect_and_parse_text(raw_message)
        speakers = {m.sender for m in detected.messages if not m.is_system and m.sender}
        if len(speakers) > 1 or any(str(s).lower().startswith("unknown") for s in speakers):
            raise ValidationAppError("Multi-speaker chat/email thread detected: assign participant roles with at least one Client before analysing.")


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

    parsed_objs = [CleanedMessagePart(**m) for m in payload.parsed_messages] if payload.parsed_messages else None
    _validate_client_role_requirement(parsed_objs, payload.participant_roles, raw_message=payload.message)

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
        parsed_messages=parsed_objs,
        participant_roles=payload.participant_roles,
        date_preference=payload.date_preference,
    )

    participants = build_participants_summary(result.cleaned_messages, payload.participant_roles)
    import_meta = dict(payload.import_metadata or {})
    if payload.date_preference:
        import_meta["date_preference"] = payload.date_preference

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
            participant_roles=payload.participant_roles or {},
            import_metadata=import_meta,
            audit_log=result.audit_log,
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
        "participants": participants,
        "import_metadata": import_meta,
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
    date_preference: Optional[str] = None


def _import_result_response(filename: str, parsed: ParseImportResult) -> Dict[str, Any]:
    extracted_joined = "\n".join(
        f"[{p.raw_timestamp}] {(p.sender + ': ') if p.sender else ''}{p.cleaned_text}"
        if p.raw_timestamp
        else f"{(p.sender + ': ') if p.sender else ''}{p.cleaned_text}"
        for p in parsed.messages
        if not p.is_system
    ).strip()
    if not extracted_joined:
        extracted_joined = "\n".join(m.cleaned_text for m in parsed.messages).strip()
    return {
        "filename": filename,
        "source_type": parsed.source_type,
        "is_multi_speaker": parsed.is_multi_speaker,
        "date_format_ambiguous": parsed.date_format_ambiguous,
        "detected_date_format": parsed.detected_date_format,
        "attachments": parsed.attachments,
        "warnings": parsed.warnings,
        "participants": parsed.participants,
        "cleaned_messages": [m.model_dump(mode="json") for m in parsed.messages],
        "extracted_text": extracted_joined,
        "char_count": len(extracted_joined),
    }


@router.post("/import-file")
async def import_client_file(
    request: Request,
    _current_user: User = Depends(get_current_user),
):
    """Parse WhatsApp (.txt), Email (.eml / multi-.eml / pasted), Slack (.zip / .json + users.json / pasted), or plain text."""
    settings = get_settings()
    ctype = (request.headers.get("content-type") or "").lower()

    if "multipart/form-data" in ctype:
        form = await request.form()
        date_pref = str(form.get("date_preference") or "").strip() or None
        uploads: List[UploadFile] = []
        users_bytes: Optional[bytes] = None
        for key, val in form.multi_items():
            if hasattr(val, "read") and hasattr(val, "filename"):
                fname_low = (val.filename or "").lower()
                if key == "users_file" or fname_low == "users.json":
                    users_bytes = await val.read()
                else:
                    uploads.append(val)
        if not uploads:
            raise ValidationAppError("Please attach at least one file to import.")

        # All .eml files -> chronological thread
        if all((u.filename or "").lower().endswith(".eml") for u in uploads):
            eml_items = [(u.filename or f"msg_{idx+1}.eml", await u.read()) for idx, u in enumerate(uploads)]
            parsed = parse_eml_files(eml_items)
            return _import_result_response(", ".join(u.filename or "email.eml" for u in uploads), parsed)

        primary = uploads[0]
        fname = primary.filename or "upload.txt"
        raw_bytes = await primary.read()
        low = fname.lower()
        if low.endswith(".zip"):
            parsed = parse_slack_zip(raw_bytes)
        elif low.endswith(".json"):
            parsed = parse_slack_channel_json(raw_bytes, users_json_bytes=users_bytes)
        else:
            raw_text = raw_bytes.decode("utf-8", errors="replace")
            validate_message_text(raw_text, max(settings.MAX_MESSAGE_CHARS * 4, 120000))
            parsed = auto_detect_and_parse_text(raw_text, filename=fname, date_preference=date_pref)
        return _import_result_response(fname, parsed)

    try:
        body = await request.json()
    except Exception as exc:
        raise ValidationAppError("Invalid import payload.") from exc

    # Optional multi-file JSON payload for pasted/text .eml bundles
    if isinstance(body, dict) and isinstance(body.get("files"), list) and body["files"]:
        file_items = body["files"]
        if all(str(f.get("filename", "")).lower().endswith(".eml") for f in file_items):
            eml_pairs = [
                (str(f.get("filename") or "msg.eml"), str(f.get("content") or "").encode("utf-8", errors="replace"))
                for f in file_items
            ]
            parsed = parse_eml_files(eml_pairs)
            return _import_result_response(", ".join(p[0] for p in eml_pairs), parsed)

    payload = ImportFileTextRequest(**(body if isinstance(body, dict) else {}))
    validate_message_text(payload.content, max(settings.MAX_MESSAGE_CHARS * 4, 120000))
    parsed = auto_detect_and_parse_text(
        payload.content,
        filename=payload.filename,
        date_preference=payload.date_preference,
    )
    return _import_result_response(payload.filename, parsed)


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
        participant_roles=project.participant_roles or {},
        default_client_name=project.client_name,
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
    cleaned_reply_messages: List[dict] = []
    if project.pending_merge and project.pending_merge.get("source_message_id") == payload.source_message_id:
        diff_items = [ReplyDiffItem(**d) for d in project.pending_merge.get("diff_items", [])]
        cleaned_reply = project.pending_merge.get("cleaned_reply", payload.reply_text)
        cleaned_reply_messages = list(project.pending_merge.get("cleaned_reply_messages") or [])
    else:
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
        diff_items = [ReplyDiffItem(**d) for d in preview["diff_items"]]
        cleaned_reply = preview["cleaned_reply"]
        cleaned_reply_messages = list(preview.get("cleaned_reply_messages") or [])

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

    # Persist reply source messages with preserved speaker/timestamp metadata
    cleaned_msgs = copy.deepcopy(project.cleaned_messages or [])
    if cleaned_reply_messages:
        cleaned_msgs.extend(cleaned_reply_messages)
    else:
        cleaned_msgs.append(
            {
                "message_id": payload.source_message_id,
                "sender": project.client_name or "Client",
                "sender_role": "client",
                "is_system": False,
                "source_type": "client_reply",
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
    if project.signoff_packs:
        project.pack_outdated = True
        updated_packs = []
        for pk in project.signoff_packs:
            pk_copy = dict(pk)
            pk_copy["outdated"] = True
            updated_packs.append(pk_copy)
        project.signoff_packs = updated_packs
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
