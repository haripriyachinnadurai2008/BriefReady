"""Unified analysis pipeline shared by both real projects and the stateless interactive demo."""

from dataclasses import dataclass
from typing import Dict, List, Optional

from app.rules.checklist import WEBSITE_APP_CHECKLIST
from app.rules.revision_detector import RevisionConflict, detect_cross_message_revisions
from app.rules.rule_extractor import build_rule_suggestions, extract_requirements_rule_based
from app.rules.scoring_engine import compute_path_to_green, evaluate_readiness
from app.rules.thread_cleaner import clean_message_thread
from app.rules.vague_terms import find_vague_terms
from app.schemas.analysis import (
    CleanedMessagePart,
    PathToGreenResult,
    PipelineStats,
    ReadinessResult,
    RejectedClaimInfo,
)
from app.schemas.requirement import (
    DebtItem,
    PriorityLevel,
    ProvenanceType,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
    UnverifiedAssumptionRecord,
)
from app.services.demo_presets import is_exact_preset_text
from app.services.groq_client import GroqExtractionPayload, GroqService
from app.services.question_generator import build_debt_items, generate_clarification_questions
from app.services.trust_layer import find_quote_char_span, verify_requirements_batch


@dataclass
class PipelineResult:
    mode: str  # ai | rule_based | sample_data
    mode_notice: str
    cleaned_messages: List[CleanedMessagePart]
    requirements: List[RequirementRecord]
    ai_suggestions: List[SuggestionRecord]
    unverified_assumptions: List[UnverifiedAssumptionRecord]
    debt_items: List[DebtItem]
    questions: List[QuestionItem]
    readiness: ReadinessResult
    sources: Dict[str, str]
    pipeline_stats: PipelineStats
    path_to_green: PathToGreenResult


def build_pipeline_stats(
    raw_reqs: List[RequirementRecord],
    verified_reqs: List[RequirementRecord],
    demoted_claims: List[dict],
) -> PipelineStats:
    """Summarize exact Trust Layer counts and plain-English reasons for caught/rejected claims."""
    passed_quote = sum(1 for r in verified_reqs if r.substring_verified)
    proposed = max(sum(1 for r in raw_reqs if r.status != RequirementStatus.MISSING), passed_quote)
    supported_meaning = sum(
        1
        for r in verified_reqs
        if r.substring_verified and r.semantic_verified == SemanticStatus.SUPPORTED
    )
    sent_to_review = sum(
        1
        for r in verified_reqs
        if r.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW)
    )

    rejected: List[RejectedClaimInfo] = []
    for claim in demoted_claims:
        cat_val = claim["category"].value if hasattr(claim["category"], "value") else str(claim["category"])
        rejected.append(
            RejectedClaimInfo(
                title=claim["title"],
                statement=claim["statement"],
                category=cat_val,
                reason=f"Quote not found in client message — {claim['reason']}",
                stage_failed="quote_check",
                evidence_quote="",
            )
        )

    for req in verified_reqs:
        if req.semantic_verified == SemanticStatus.CONTRADICTED:
            if req.previous_value and req.revised_value:
                reason_text = req.verification_reason
            else:
                reason_text = f"Client said they do NOT need this / contradicted earlier note: {req.verification_reason}"
            rejected.append(
                RejectedClaimInfo(
                    title=req.title,
                    statement=req.statement,
                    category=req.category.value,
                    reason=reason_text,
                    stage_failed="meaning_check",
                    evidence_quote=req.evidence_quote,
                    previous_value=req.previous_value,
                    previous_quote=req.previous_quote,
                )
            )
        elif req.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW):
            vague = find_vague_terms(req.evidence_quote)
            if vague:
                reason = f"Vague wording: '{', '.join(vague)}' — requires measurable client detail."
                stage = "vague_wording"
            else:
                reason = req.verification_reason or "Needs human review before confirming."
                stage = "meaning_check"
            rejected.append(
                RejectedClaimInfo(
                    title=req.title,
                    statement=req.statement,
                    category=req.category.value,
                    reason=reason,
                    stage_failed=stage,
                    evidence_quote=req.evidence_quote,
                )
            )

    return PipelineStats(
        claims_proposed_by_ai=proposed,
        passed_quote_check=passed_quote,
        supported_by_meaning_check=supported_meaning,
        sent_to_review=sent_to_review,
        demoted_to_suggestion=len(demoted_claims),
        rejected_claims=rejected,
    )


def _merge_ai_extraction_with_checklist(
    ai_payload: GroqExtractionPayload,
    default_msg_id: str,
    valid_source_ids: set[str],
    provenance: ProvenanceType,
    include_missing_checklist: bool,
) -> tuple[List[RequirementRecord], List[SuggestionRecord]]:
    """Convert Groq JSON output into RequirementRecords and merge missing canonical checklist slots."""
    slot_lookup = {s.slot_key: s for s in WEBSITE_APP_CHECKLIST}
    used_slots = set()
    records: List[RequirementRecord] = []

    for idx, item in enumerate(ai_payload.requirements, start=1):
        slot_key = item.slot_key if item.slot_key in slot_lookup else None
        if slot_key:
            used_slots.add(slot_key)
        slot_def = slot_lookup.get(slot_key) if slot_key else None

        # Force unclear if vague terms are present without numeric/reference specifics
        status = RequirementStatus.PENDING_REVIEW
        if item.suggested_status == "unclear" or find_vague_terms(item.evidence_quote):
            status = RequirementStatus.UNCLEAR

        src_id = item.source_message_id if item.source_message_id in valid_source_ids else default_msg_id

        records.append(
            RequirementRecord(
                requirement_id=f"REQ-{idx:03d}",
                category=item.category,
                slot_key=slot_key,
                title=item.title,
                statement=item.statement,
                status=status,
                provenance=provenance,
                source_message_id=src_id,
                evidence_quote=item.evidence_quote,
                risk_level=slot_def.risk_level if slot_def else item.risk_level,
                priority=slot_def.priority if slot_def else item.priority,
                blocks=list(slot_def.blocks) if slot_def else list(item.blocks),
                is_critical=slot_def.is_critical if slot_def else False,
            )
        )

    counter = len(records) + 1
    if include_missing_checklist:
        for slot in WEBSITE_APP_CHECKLIST:
            if slot.slot_key not in used_slots:
                records.append(
                    RequirementRecord(
                        requirement_id=f"REQ-{counter:03d}",
                        category=slot.category,
                        slot_key=slot.slot_key,
                        title=slot.title,
                        statement=slot.default_missing_statement,
                        status=RequirementStatus.MISSING,
                        provenance=ProvenanceType.TO_BE_CONFIRMED,
                        source_message_id=None,
                        evidence_quote="",
                        risk_level=slot.risk_level,
                        priority=slot.priority,
                        blocks=list(slot.blocks),
                        is_critical=slot.is_critical,
                    )
                )
                counter += 1

    suggestions = [
        SuggestionRecord(
            id=f"SUG-{idx:03d}",
            category=s.category,
            title=s.title,
            statement=s.statement,
            rationale=s.rationale,
            provenance=ProvenanceType.TO_BE_CONFIRMED,
            priority=s.priority,
            blocks=list(s.blocks),
        )
        for idx, s in enumerate(ai_payload.suggestions, start=1)
    ]
    return records, suggestions


def _apply_cross_message_revisions(
    verified_reqs: List[RequirementRecord],
    revisions: List[RevisionConflict],
    sources: Dict[str, str],
    provenance: ProvenanceType,
) -> List[RequirementRecord]:
    """
    Apply deterministic cross-message revision conflicts onto verified requirements
    so LLM consolidation never hides a changed budget, deadline, or tech choice.
    """
    reqs = list(verified_reqs)
    assigned_indices: set[int] = set()

    for rev in revisions:
        src_text = sources.get(rev.revised_message_id, "") or "\n".join(sources.values())
        quote_ok, span, _ = find_quote_char_span(rev.revised_quote, src_text)

        prev_low = rev.previous_value.lower()
        rev_low = rev.revised_value.lower()

        matching_indices: List[int] = []
        for idx, r in enumerate(reqs):
            if idx in assigned_indices:
                continue
            blob = f"{r.title} {r.statement} {r.evidence_quote}".lower()
            if rev.slot_key in ("budget", "target_deadline"):
                if r.slot_key == rev.slot_key or r.category == rev.category:
                    matching_indices.append(idx)
            else:
                if r.slot_key == rev.slot_key or (
                    (r.category == rev.category or r.slot_key is None)
                    and (prev_low in blob or rev_low in blob)
                ):
                    matching_indices.append(idx)

        if matching_indices:
            primary_idx = matching_indices[0]
            target = reqs[primary_idx]
            assigned_indices.add(primary_idx)
            # Remove duplicate records covering the same conflicted slot
            to_drop = set()
            for dup_idx in matching_indices[1:]:
                dup = reqs[dup_idx]
                dup_blob = f"{dup.title} {dup.statement} {dup.evidence_quote}".lower()
                if prev_low in dup_blob or rev_low in dup_blob or dup.slot_key == rev.slot_key:
                    to_drop.add(dup_idx)
        else:
            target = RequirementRecord(
                requirement_id=f"REQ-{len(reqs) + 1:03d}",
                category=rev.category,
                slot_key=rev.slot_key,
                title=rev.title,
                statement="",
                status=RequirementStatus.PENDING_REVIEW,
                provenance=provenance,
            )
            reqs.append(target)
            assigned_indices.add(len(reqs) - 1)
            to_drop = set()

        target.slot_key = rev.slot_key
        target.category = rev.category
        target.title = rev.title
        target.statement = f"Client changed {rev.slot_label} from {rev.previous_value} to {rev.revised_value}."
        target.status = RequirementStatus.PENDING_REVIEW
        target.provenance = provenance
        target.source_message_id = rev.revised_message_id
        target.evidence_quote = rev.revised_quote
        target.char_span = span if quote_ok else None
        target.substring_verified = bool(quote_ok)
        target.semantic_verified = SemanticStatus.CONTRADICTED
        target.verification_reason = rev.reason
        target.risk_level = RiskLevel.HIGH
        target.priority = rev.priority
        target.approved_by_human = False
        target.is_critical = rev.is_critical
        target.blocks = list(rev.blocks)
        target.previous_value = rev.previous_value
        target.previous_quote = rev.previous_quote
        target.previous_message_id = rev.previous_message_id
        target.revised_value = rev.revised_value

        if to_drop:
            new_reqs: List[RequirementRecord] = []
            new_assigned: set[int] = set()
            for idx, r in enumerate(reqs):
                if idx in to_drop:
                    continue
                if idx in assigned_indices:
                    new_assigned.add(len(new_reqs))
                new_reqs.append(r)
            reqs = new_reqs
            assigned_indices = new_assigned

    return reqs


def run_analysis_pipeline(
    raw_message: str,
    category: str = "Website",
    groq_service: Optional[GroqService] = None,
    id_prefix: str = "MSG",
    provenance: ProvenanceType = ProvenanceType.CLIENT_SAID,
    include_missing_checklist: bool = True,
    allow_sample_mode_label: bool = True,
    force_demo_mode: bool = False,
) -> PipelineResult:
    """
    Execute cleaning -> extraction (AI with fallback to rules) -> Trust Layer -> Debt/Questions -> Scoring.
    Never sets Confirmed without Stage A + Stage B verification.
    """
    cleaned_parts = clean_message_thread(raw_message, id_prefix=id_prefix)
    sources = {p.message_id: p.cleaned_text for p in cleaned_parts}
    combined_cleaned = "\n".join(f"[{p.message_id}] {p.cleaned_text}" for p in cleaned_parts)

    if force_demo_mode:
        class _OfflineGroq(GroqService):
            @property
            def is_available(self) -> bool:
                return False

        groq = _OfflineGroq()
    else:
        groq = groq_service or GroqService()
    used_ai = False
    ai_payload = None

    if groq.is_available:
        ai_payload, _err = groq.extract_requirements(combined_cleaned, category=category)
        if ai_payload is not None and ai_payload.requirements:
            used_ai = True

    if used_ai and ai_payload is not None:
        default_msg_id = cleaned_parts[0].message_id if cleaned_parts else f"{id_prefix}-001"
        raw_reqs, suggestions = _merge_ai_extraction_with_checklist(
            ai_payload=ai_payload,
            default_msg_id=default_msg_id,
            valid_source_ids=set(sources.keys()),
            provenance=provenance,
            include_missing_checklist=include_missing_checklist,
        )
        mode = "ai"
        mode_notice = "AI mode active (Groq + backend Trust Layer verification)"
    else:
        raw_reqs, suggestions = extract_requirements_rule_based(
            cleaned_parts=cleaned_parts,
            category=category,
            provenance=provenance,
            include_missing_checklist=include_missing_checklist,
        )
        if allow_sample_mode_label and is_exact_preset_text(raw_message) is not None:
            mode = "sample_data"
            mode_notice = "Sample data preset — AI unavailable, evaluated by deterministic rules & Trust Layer"
        else:
            mode = "rule_based"
            mode_notice = "AI unavailable, rule-based results only"

    # Mandatory Backend Trust Layer Verification (Stage A + Stage B)
    verified_reqs, demoted_claims = verify_requirements_batch(
        requirements=raw_reqs,
        source_texts_by_id=sources,
        groq_service=groq if used_ai else None,
        use_ai_semantic=used_ai,
    )

    # Deterministic cross-message revision check (independent of LLM)
    revisions = detect_cross_message_revisions(cleaned_parts)
    if revisions:
        verified_reqs = _apply_cross_message_revisions(
            verified_reqs=verified_reqs,
            revisions=revisions,
            sources=sources,
            provenance=provenance,
        )

    # Re-index requirement IDs cleanly
    for idx, req in enumerate(verified_reqs, start=1):
        req.requirement_id = f"REQ-{idx:03d}"

    # Any AI claim that failed Quote Verification becomes an AI suggestion & unverified assumption
    unverified_assumptions: List[UnverifiedAssumptionRecord] = []
    sug_counter = len(suggestions) + 1
    unv_counter = 1

    for claim in demoted_claims:
        suggestions.append(
            SuggestionRecord(
                id=f"SUG-{sug_counter:03d}",
                category=claim["category"],
                title=claim["title"],
                statement=claim["statement"],
                rationale=f"Demoted by Trust Layer: {claim['reason']}",
                provenance=ProvenanceType.TO_BE_CONFIRMED,
                priority=claim["priority"],
                blocks=list(claim["blocks"]),
                source_claim_rejected=True,
            )
        )
        sug_counter += 1
        unverified_assumptions.append(
            UnverifiedAssumptionRecord(
                id=f"UNV-{unv_counter:03d}",
                category=claim["category"],
                title=claim["title"],
                statement=claim["statement"],
                reason=claim["reason"],
                provenance=ProvenanceType.TO_BE_CONFIRMED,
                semantic_verified=SemanticStatus.NOT_CHECKED,
                risk_level=RiskLevel.MEDIUM,
            )
        )
        unv_counter += 1

    for req in verified_reqs:
        if req.status == RequirementStatus.PENDING_REVIEW or req.semantic_verified == SemanticStatus.CONTRADICTED:
            unverified_assumptions.append(
                UnverifiedAssumptionRecord(
                    id=f"UNV-{unv_counter:03d}",
                    requirement_id=req.requirement_id,
                    category=req.category,
                    title=req.title,
                    statement=req.statement,
                    reason=req.verification_reason or "Pending human verification.",
                    evidence_quote=req.evidence_quote,
                    source_message_id=req.source_message_id,
                    provenance=req.provenance,
                    semantic_verified=req.semantic_verified,
                    risk_level=req.risk_level,
                )
            )
            unv_counter += 1

    if not suggestions:
        suggestions = build_rule_suggestions(verified_reqs, category=category)

    debt_items = build_debt_items(verified_reqs)
    debt_dicts = [d.model_dump(mode="json") for d in debt_items]
    questions = generate_clarification_questions(verified_reqs)
    readiness = evaluate_readiness(verified_reqs, debt_dicts)
    pipeline_stats = build_pipeline_stats(raw_reqs, verified_reqs, demoted_claims)
    path_to_green = compute_path_to_green(verified_reqs, questions, debt_dicts)

    return PipelineResult(
        mode=mode,
        mode_notice=mode_notice,
        cleaned_messages=cleaned_parts,
        requirements=verified_reqs,
        ai_suggestions=suggestions,
        unverified_assumptions=unverified_assumptions,
        debt_items=debt_items,
        questions=questions,
        readiness=readiness,
        sources=sources,
        pipeline_stats=pipeline_stats,
        path_to_green=path_to_green,
    )
