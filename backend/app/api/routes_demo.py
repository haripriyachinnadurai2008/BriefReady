"""Stateless interactive demo routes (never saves to database)."""

from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import validate_message_text
from app.services.signoff_pack import (
    build_signoff_pack,
    check_green_pack_gate,
    draft_acceptance_criteria,
    export_signoff_pack_markdown,
)
from app.database.session import get_db, get_storage_warning
from app.models.project import AppSettings, User
from app.rules.scoring_engine import compute_path_to_green, evaluate_readiness
from app.schemas.analysis import (
    AnalysisModeInfo,
    DemoAnalyzeRequest,
    DemoReplyRequest,
    DemoResponse,
)
from app.schemas.reply import ReplyDiffItem
from app.services.demo_presets import DEMO_PRESETS, is_exact_preset_text
from app.services.llm_providers import get_providers_status_snapshot
from app.services.pipeline import build_pipeline_stats, run_analysis_pipeline
from app.services.question_generator import build_debt_items, generate_clarification_questions
from app.services.reply_merger import apply_diff_to_requirements, preview_reply_merge

router = APIRouter(prefix="/api", tags=["demo"])


@router.get("/providers/status")
def get_providers_status(db: Session = Depends(get_db)):
    """Expose provider health (configured/healthy/degraded/simulated_down) without leaking secrets."""
    row = db.query(AppSettings).filter(AppSettings.id == "default").first()
    stored_key = (row.groq_api_key or "").strip() if row else None
    stored_model = (row.groq_model or "").strip() if row and row.groq_model else None
    return get_providers_status_snapshot(stored_key, stored_model)


@router.get("/mode", response_model=AnalysisModeInfo)
def get_analysis_mode(db: Session = Depends(get_db)):
    settings = get_settings()
    storage_warn = get_storage_warning()
    row = db.query(AppSettings).filter(AppSettings.id == "default").first()
    pref = row.analysis_mode_pref if row else "ai"
    stored_key = (row.groq_api_key or "").strip() if row else ""
    model = (row.groq_model or "").strip() if row and row.groq_model else settings.GROQ_MODEL
    snap = get_providers_status_snapshot(stored_key or None, model or None)
    has_key = bool(stored_key or settings.is_groq_configured or settings.is_gemini_configured)

    if pref == "demo":
        return AnalysisModeInfo(
            mode="rule_based",
            notice="Demo mode selected in Settings (rule-based offline mode)",
            groq_configured=has_key,
            model_name=model,
            mode_badge="Demo mode (rule-based offline)",
            simulate_provider_down=snap["simulate_provider_down"],
            require_dual_for_confirmed=snap["require_dual_for_confirmed"],
            providers=snap["providers"],
            demo_auth_enabled=settings.demo_auth_enabled,
            ephemeral_sqlite=bool(storage_warn),
            storage_warning=storage_warn,
        )
    if snap["mode"] == "ai":
        return AnalysisModeInfo(
            mode="ai",
            notice=snap["mode_badge"],
            groq_configured=True,
            model_name=model,
            mode_badge=snap["mode_badge"],
            simulate_provider_down=snap["simulate_provider_down"],
            require_dual_for_confirmed=snap["require_dual_for_confirmed"],
            providers=snap["providers"],
            demo_auth_enabled=settings.demo_auth_enabled,
            ephemeral_sqlite=bool(storage_warn),
            storage_warning=storage_warn,
        )
    return AnalysisModeInfo(
        mode="rule_based",
        notice=snap["mode_badge"],
        groq_configured=has_key,
        model_name=model,
        mode_badge=snap["mode_badge"],
        simulate_provider_down=snap["simulate_provider_down"],
        require_dual_for_confirmed=snap["require_dual_for_confirmed"],
        providers=snap["providers"],
        demo_auth_enabled=settings.demo_auth_enabled,
        ephemeral_sqlite=bool(storage_warn),
        storage_warning=storage_warn,
    )


@router.get("/demo/presets")
def get_demo_presets():
    return {"presets": DEMO_PRESETS}


@router.post("/demo/analyze", response_model=DemoResponse)
def demo_analyze(payload: DemoAnalyzeRequest):
    """Stateless demo analysis using the exact same pipeline and scoring engine as real projects."""
    settings = get_settings()
    validate_message_text(payload.message, settings.MAX_MESSAGE_CHARS)

    preset = is_exact_preset_text(payload.message)
    roles = payload.participant_roles or (preset.get("participant_roles") if preset else None)
    result = run_analysis_pipeline(
        raw_message=payload.message,
        category=payload.category,
        allow_sample_mode_label=True,
        participant_roles=roles,
    )

    return DemoResponse(
        mode=result.mode,
        mode_notice=result.mode_notice,
        cleaned_messages=result.cleaned_messages,
        requirements=result.requirements,
        ai_suggestions=result.ai_suggestions,
        unverified_assumptions=result.unverified_assumptions,
        debt_items=result.debt_items,
        questions=result.questions,
        readiness=result.readiness,
        previous_readiness=None,
        diff_items=[],
        sources=result.sources,
        pipeline_stats=result.pipeline_stats,
        path_to_green=result.path_to_green,
    )


@router.post("/demo/simulate-reply", response_model=DemoResponse)
def demo_simulate_reply(payload: DemoReplyRequest):
    """Stateless demo simulation applying 1 or more client replies sequentially and showing before/after diff."""
    settings = get_settings()
    validate_message_text(payload.base_message, settings.MAX_MESSAGE_CHARS)
    for rep in payload.replies:
        validate_message_text(rep, settings.MAX_MESSAGE_CHARS)

    base_res = run_analysis_pipeline(
        raw_message=payload.base_message,
        category=payload.category,
        allow_sample_mode_label=True,
    )

    current_reqs = base_res.requirements
    current_debt = [d.model_dump(mode="json") for d in base_res.debt_items]
    current_questions = base_res.questions
    previous_readiness = base_res.readiness
    all_sources = dict(base_res.sources)
    cleaned_messages = list(base_res.cleaned_messages)
    latest_diff_items = []
    mode = base_res.mode
    mode_notice = base_res.mode_notice

    for idx, reply_text in enumerate(payload.replies, start=1):
        previous_readiness = evaluate_readiness(current_reqs, current_debt)
        merge_preview = preview_reply_merge(
            existing_requirements=current_reqs,
            existing_debt_items=current_debt,
            reply_text=reply_text,
            reply_number=idx,
            category=payload.category,
        )
        diff_objs = [ReplyDiffItem(**d) for d in merge_preview["diff_items"]]
        latest_diff_items = merge_preview["diff_items"]

        # Store reply source message cleanly for evidence quote highlighting
        src_id = merge_preview["source_message_id"]
        all_sources[src_id] = merge_preview["cleaned_reply"]

        current_reqs, clarified_ids = apply_diff_to_requirements(
            existing_requirements=current_reqs,
            diff_items=diff_objs,
            accepted_diff_ids=[d.diff_id for d in diff_objs if not d.is_contradiction],
            resolution_choices={
                d.diff_id: ("mark_contradiction" if d.is_contradiction else "apply")
                for d in diff_objs
            },
        )
        # Mark answered questions
        updated_qs = []
        for q in current_questions:
            if q.requirement_id and q.requirement_id in clarified_ids:
                q.status = "answered"
                q.client_response = "Clarified in simulated client reply."
            updated_qs.append(q)

        current_debt_objs = build_debt_items(current_reqs)
        current_debt = [d.model_dump(mode="json") for d in current_debt_objs]
        current_questions = generate_clarification_questions(current_reqs, existing_questions=updated_qs)

        # Keep sample_data label only if base is an exact preset and AI is unavailable
        if merge_preview["mode"] == "ai":
            mode = "ai"
            mode_notice = merge_preview["mode_notice"]
        elif is_exact_preset_text(payload.base_message) is not None:
            mode = "sample_data"
            mode_notice = "Sample data preset — AI unavailable, evaluated by deterministic rules & Trust Layer"
        else:
            mode = "rule_based"
            mode_notice = "AI unavailable, rule-based results only"

    final_readiness = evaluate_readiness(current_reqs, current_debt)
    final_debt_objs = build_debt_items(current_reqs)
    final_stats = build_pipeline_stats(current_reqs, current_reqs, [])
    final_ptg = compute_path_to_green(current_reqs, current_questions, current_debt)

    return DemoResponse(
        mode=mode,
        mode_notice=mode_notice,
        cleaned_messages=cleaned_messages,
        requirements=current_reqs,
        ai_suggestions=base_res.ai_suggestions,
        unverified_assumptions=base_res.unverified_assumptions,
        debt_items=final_debt_objs,
        questions=current_questions,
        readiness=final_readiness,
        previous_readiness=previous_readiness,
        diff_items=latest_diff_items,
        sources=all_sources,
        pipeline_stats=final_stats,
        path_to_green=final_ptg,
    )


class DemoSignoffPackRequest(BaseModel):
    action: str = Field(default="draft", pattern="^(draft|build)$")
    project_name: str = "Clothing Brand E-Commerce"
    requirements: List[Dict[str, Any]] = Field(default_factory=list)
    readiness_score: float = 0.0
    readiness_verdict: str = "RED"
    readiness_data: Dict[str, Any] = Field(default_factory=dict)
    criteria: List[Dict[str, Any]] = Field(default_factory=list)
    manual_out_of_scope: List[str] = Field(default_factory=list)


@router.post("/demo/signoff-pack")
def demo_signoff_pack(
    payload: DemoSignoffPackRequest,
    _current_user: User = Depends(get_current_user),
):
    """Stateless demo endpoint to draft acceptance criteria and compile GREEN Sign-Off Pack Markdown."""
    if payload.action == "draft":
        criteria, mode_used = draft_acceptance_criteria(
            requirements=payload.requirements,
            existing_criteria=payload.criteria,
        )
        return {"mode_used": mode_used, "criteria": criteria}

    proj_dict = {
        "name": payload.project_name,
        "client_name": "Demo Client",
        "requirements": payload.requirements,
        "acceptance_criteria": payload.criteria,
        "readiness_score": payload.readiness_score,
        "readiness_verdict": payload.readiness_verdict,
        "readiness_data": payload.readiness_data,
        "signoff_packs": [],
    }
    eligible, reasons = check_green_pack_gate(proj_dict)
    if not eligible:
        raise AppError(
            "Sign-Off Pack is blocked until GREEN. " + " ".join(reasons),
            status_code=400,
            code="signoff_pack_blocked_not_green",
        )
    pack = build_signoff_pack(
        project_dict=proj_dict,
        versions_history=[
            {
                "version_number": 1,
                "change_summary": "Initial brief + simulated client replies",
                "change_reason": "Interactive sandbox demo",
                "snapshot": {
                    "readiness_score": payload.readiness_score,
                    "readiness_verdict": payload.readiness_verdict,
                },
            }
        ],
        manual_out_of_scope=payload.manual_out_of_scope,
    )
    md = export_signoff_pack_markdown(pack)
    return {"pack": pack, "markdown": md}
