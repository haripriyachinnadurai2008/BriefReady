"""Stateless interactive demo routes (never saves to database)."""

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import validate_message_text
from app.database.session import get_db
from app.models.project import AppSettings
from app.rules.scoring_engine import compute_path_to_green, evaluate_readiness
from app.schemas.analysis import (
    AnalysisModeInfo,
    DemoAnalyzeRequest,
    DemoReplyRequest,
    DemoResponse,
)
from app.schemas.reply import ReplyDiffItem
from app.services.demo_presets import DEMO_PRESETS, is_exact_preset_text
from app.services.pipeline import build_pipeline_stats, run_analysis_pipeline
from app.services.question_generator import build_debt_items, generate_clarification_questions
from app.services.reply_merger import apply_diff_to_requirements, preview_reply_merge

router = APIRouter(prefix="/api", tags=["demo"])


@router.get("/mode", response_model=AnalysisModeInfo)
def get_analysis_mode(db: Session = Depends(get_db)):
    settings = get_settings()
    row = db.query(AppSettings).filter(AppSettings.id == "default").first()
    pref = row.analysis_mode_pref if row else "ai"
    stored_key = (row.groq_api_key or "").strip() if row else ""
    model = (row.groq_model or "").strip() if row and row.groq_model else settings.GROQ_MODEL
    has_key = bool(stored_key or settings.is_groq_configured)

    if pref == "demo":
        return AnalysisModeInfo(
            mode="rule_based",
            notice="Demo mode selected in Settings (rule-based offline mode)",
            groq_configured=has_key,
            model_name=model,
        )
    if has_key:
        return AnalysisModeInfo(
            mode="ai",
            notice=f"AI mode ready (Groq: {model})",
            groq_configured=True,
            model_name=model,
        )
    return AnalysisModeInfo(
        mode="rule_based",
        notice="AI unavailable, rule-based results only",
        groq_configured=False,
        model_name=model,
    )


@router.get("/demo/presets")
def get_demo_presets():
    return {"presets": DEMO_PRESETS}


@router.post("/demo/analyze", response_model=DemoResponse)
def demo_analyze(payload: DemoAnalyzeRequest):
    """Stateless demo analysis using the exact same pipeline and scoring engine as real projects."""
    settings = get_settings()
    validate_message_text(payload.message, settings.MAX_MESSAGE_CHARS)

    result = run_analysis_pipeline(
        raw_message=payload.message,
        category=payload.category,
        allow_sample_mode_label=True,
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
