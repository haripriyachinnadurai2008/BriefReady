"""Reply Merge service: verifies client replies, detects contradictions, builds before/after diff, and merges safely."""

import copy
import re
from typing import Dict, List, Optional, Tuple

from app.rules.import_parsers import apply_participant_roles, auto_detect_and_parse_text
from app.rules.scoring_engine import evaluate_readiness
from app.schemas.reply import ReplyDiffItem
from app.schemas.requirement import (
    ProvenanceType,
    QuestionItem,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
)
from app.services.brief_builder import build_brief_document
from app.services.groq_client import GroqService
from app.services.pipeline import run_analysis_pipeline
from app.services.question_generator import build_debt_items, generate_clarification_questions


def _statements_conflict(existing: RequirementRecord, incoming: RequirementRecord) -> bool:
    """Detect if incoming reply conflicts with an already-confirmed requirement."""
    if existing.status != RequirementStatus.CONFIRMED:
        return False

    ex_low = existing.statement.lower()
    in_low = incoming.statement.lower()

    # Negation vs positive assertion
    ex_neg = any(k in ex_low for k in ("not need", "excluded", "do not"))
    in_neg = any(k in in_low for k in ("not need", "excluded", "do not"))
    if ex_neg != in_neg:
        return True

    # Numeric or date change on confirmed budget/deadline/content
    ex_nums = set(re.findall(r"\d[\d,]*", ex_low))
    in_nums = set(re.findall(r"\d[\d,]*", in_low))
    if ex_nums and in_nums and ex_nums != in_nums:
        return True

    # Different gateway/host when already confirmed (e.g., Stripe vs Razorpay)
    gateways = {"razorpay", "stripe", "paypal", "paytm", "aws", "vercel", "netlify"}
    ex_gw = {g for g in gateways if g in ex_low}
    in_gw = {g for g in gateways if g in in_low}
    if ex_gw and in_gw and ex_gw != in_gw:
        return True

    # If quotes are materially different on deadline/budget
    if existing.slot_key in ("target_deadline", "budget") and existing.evidence_quote.lower() != incoming.evidence_quote.lower():
        return True

    return False


def preview_reply_merge(
    existing_requirements: List[RequirementRecord],
    existing_debt_items: List[dict],
    reply_text: str,
    reply_number: int = 1,
    category: str = "Website",
    groq_service: Optional[GroqService] = None,
    participant_roles: Optional[Dict[str, str]] = None,
    default_client_name: Optional[str] = None,
) -> dict:
    """
    Clean & verify a client reply, compare against existing requirements, detect contradictions,
    and produce a before/after diff + proposed readiness without mutating saved state.
    Preserves speaker attribution when replies contain WhatsApp/Email/Slack sender headers.
    """
    msg_prefix = f"REPLY-{reply_number:03d}"
    parsed_reply = auto_detect_and_parse_text(reply_text)
    if parsed_reply.is_multi_speaker:
        for i, p in enumerate(parsed_reply.messages, start=1):
            p.message_id = f"{msg_prefix}-{i:03d}"
        effective_roles = participant_roles if participant_roles else {}
        attributed_parts = apply_participant_roles(parsed_reply.messages, effective_roles, default_plain_to_client=False)
        pass_roles: Optional[Dict[str, str]] = effective_roles
    else:
        attributed_parts = parsed_reply.messages
        for i, p in enumerate(attributed_parts, start=1):
            p.message_id = f"{msg_prefix}-{i:03d}"
            p.sender = default_client_name or "Client"
            p.sender_role = "client"
            p.source_type = "client_reply"
            p.timestamp_note = "client reply"
        pass_roles = None

    result = run_analysis_pipeline(
        raw_message=reply_text,
        category=category,
        groq_service=groq_service,
        id_prefix=msg_prefix,
        provenance=ProvenanceType.CLIENT_REPLY,
        include_missing_checklist=False,
        allow_sample_mode_label=False,
        parsed_messages=attributed_parts,
        participant_roles=pass_roles,
    )

    cleaned_reply = "\n".join(p.cleaned_text for p in result.cleaned_messages)
    source_msg_id = result.cleaned_messages[0].message_id if result.cleaned_messages else f"{msg_prefix}-001"
    parts_by_id = {p.message_id: p for p in result.cleaned_messages}

    by_slot: Dict[str, RequirementRecord] = {
        r.slot_key: r for r in existing_requirements if r.slot_key
    }

    diff_items: List[ReplyDiffItem] = []
    contradictions = 0

    for idx, incoming in enumerate(result.requirements, start=1):
        matched = by_slot.get(incoming.slot_key) if incoming.slot_key else None
        if not matched:
            for ex in existing_requirements:
                if ex.category == incoming.category and ex.title.lower() == incoming.title.lower():
                    matched = ex
                    break

        span_list = list(incoming.char_span) if incoming.char_span else None
        inc_msg_id = incoming.source_message_id or source_msg_id
        inc_part = parts_by_id.get(inc_msg_id)
        inc_sender = incoming.source_sender or (inc_part.sender if inc_part else (default_client_name or "Client"))
        inc_ts = incoming.source_timestamp or ((inc_part.raw_timestamp or inc_part.timestamp) if inc_part else None)

        if matched:
            if _statements_conflict(matched, incoming):
                contradictions += 1
                diff_items.append(
                    ReplyDiffItem(
                        diff_id=f"DIFF-{idx:03d}",
                        change_type="contradiction",
                        requirement_id=matched.requirement_id,
                        slot_key=matched.slot_key,
                        category=matched.category.value,
                        title=matched.title,
                        before_status=matched.status.value,
                        before_statement=matched.statement,
                        before_quote=matched.evidence_quote,
                        before_source_message_id=matched.source_message_id,
                        after_status="pending_review",
                        after_statement=incoming.statement,
                        evidence_quote=incoming.evidence_quote,
                        char_span=span_list,
                        source_message_id=inc_msg_id,
                        source_sender=inc_sender,
                        source_timestamp=inc_ts,
                        substring_verified=incoming.substring_verified,
                        semantic_verified="contradicted",
                        verification_reason=(
                            "Possible contradiction with an already Confirmed requirement. "
                            "Never silently overwritten — human review required."
                        ),
                        is_contradiction=True,
                        requires_human_review=True,
                        selected=False,
                        action="review",
                    )
                )
            elif matched.status != RequirementStatus.CONFIRMED or matched.statement != incoming.statement:
                diff_items.append(
                    ReplyDiffItem(
                        diff_id=f"DIFF-{idx:03d}",
                        change_type="clarified" if matched.status != RequirementStatus.CONFIRMED else "confirmed_update",
                        requirement_id=matched.requirement_id,
                        slot_key=matched.slot_key,
                        category=matched.category.value,
                        title=incoming.title,
                        before_status=matched.status.value,
                        before_statement=matched.statement,
                        after_status=incoming.status.value,
                        after_statement=incoming.statement,
                        evidence_quote=incoming.evidence_quote,
                        char_span=span_list,
                        source_message_id=inc_msg_id,
                        source_sender=inc_sender,
                        source_timestamp=inc_ts,
                        substring_verified=incoming.substring_verified,
                        semantic_verified=incoming.semantic_verified.value,
                        verification_reason=incoming.verification_reason,
                        checks=list(incoming.checks or []),
                        agreement=incoming.agreement,
                        verification_mode=incoming.verification_mode,
                        is_contradiction=False,
                        requires_human_review=True,
                        selected=True,
                        action="apply",
                    )
                )
        else:
            diff_items.append(
                ReplyDiffItem(
                    diff_id=f"DIFF-{idx:03d}",
                    change_type="new_requirement",
                    requirement_id=None,
                    slot_key=incoming.slot_key,
                    category=incoming.category.value,
                    title=incoming.title,
                    before_status=None,
                    before_statement=None,
                    after_status=incoming.status.value,
                    after_statement=incoming.statement,
                    evidence_quote=incoming.evidence_quote,
                    char_span=span_list,
                    source_message_id=inc_msg_id,
                    source_sender=inc_sender,
                    source_timestamp=inc_ts,
                    substring_verified=incoming.substring_verified,
                    semantic_verified=incoming.semantic_verified.value,
                    verification_reason=incoming.verification_reason,
                    checks=list(incoming.checks or []),
                    agreement=incoming.agreement,
                    verification_mode=incoming.verification_mode,
                    is_contradiction=False,
                    requires_human_review=True,
                    selected=True,
                    action="apply",
                )
            )

    current_readiness = evaluate_readiness(existing_requirements, existing_debt_items)

    # Simulate proposed readiness when non-contradiction diffs are applied
    simulated_reqs, _ = apply_diff_to_requirements(
        existing_requirements=existing_requirements,
        diff_items=diff_items,
        accepted_diff_ids=[d.diff_id for d in diff_items if not d.is_contradiction],
        resolution_choices={d.diff_id: ("mark_contradiction" if d.is_contradiction else "apply") for d in diff_items},
    )
    sim_debt = build_debt_items(simulated_reqs)
    proposed_readiness = evaluate_readiness(simulated_reqs, [d.model_dump(mode="json") for d in sim_debt])

    return {
        "source_message_id": source_msg_id,
        "cleaned_reply": cleaned_reply,
        "cleaned_reply_messages": [m.model_dump(mode="json") for m in result.cleaned_messages],
        "mode": result.mode,
        "mode_notice": result.mode_notice,
        "diff_items": [d.model_dump(mode="json") for d in diff_items],
        "contradictions_detected": contradictions,
        "current_readiness": current_readiness.model_dump(mode="json"),
        "proposed_readiness": proposed_readiness.model_dump(mode="json"),
    }


def apply_diff_to_requirements(
    existing_requirements: List[RequirementRecord],
    diff_items: List[ReplyDiffItem],
    accepted_diff_ids: List[str],
    resolution_choices: Dict[str, str],
) -> Tuple[List[RequirementRecord], List[str]]:
    """Apply human-approved merge choices to requirements, preserving history on contradictions."""
    updated = [copy.deepcopy(r) for r in existing_requirements]
    req_by_id = {r.requirement_id: r for r in updated}
    clarified_req_ids: List[str] = []

    for diff in diff_items:
        choice = resolution_choices.get(diff.diff_id)
        if not choice:
            choice = "apply" if diff.diff_id in accepted_diff_ids else "keep_existing"

        if choice == "keep_existing":
            continue

        if diff.requirement_id and diff.requirement_id in req_by_id:
            target = req_by_id[diff.requirement_id]
            if choice == "mark_contradiction":
                target.status = RequirementStatus.PENDING_REVIEW
                target.semantic_verified = SemanticStatus.CONTRADICTED
                target.risk_level = RiskLevel.HIGH
                target.verification_reason = (
                    f"Contradiction flagged during Reply Merge ({diff.source_message_id}): "
                    f"previous='{target.statement}' vs reply='{diff.after_statement}'."
                )
            elif choice == "apply":
                # Preserve old value note in verification_reason while updating to verified reply
                prev_note = f"Previous: {target.statement}" if target.status != RequirementStatus.MISSING else ""
                target.title = diff.title
                target.statement = diff.after_statement
                resolved_status = (
                    RequirementStatus.CONFIRMED
                    if (diff.substring_verified and diff.semantic_verified in ("supported", "contradicted") and (not diff.is_contradiction or diff.is_contradiction))
                    else RequirementStatus(diff.after_status)
                )
                if not diff.is_contradiction and diff.substring_verified and diff.semantic_verified == "supported":
                    resolved_status = RequirementStatus.CONFIRMED
                elif diff.is_contradiction and diff.substring_verified:
                    resolved_status = RequirementStatus.CONFIRMED
                else:
                    resolved_status = RequirementStatus(diff.after_status)
                target.status = resolved_status
                target.provenance = ProvenanceType.CLIENT_REPLY
                target.source_message_id = diff.source_message_id
                if diff.source_sender:
                    target.source_sender = diff.source_sender
                if diff.source_timestamp:
                    target.source_timestamp = diff.source_timestamp
                target.evidence_quote = diff.evidence_quote
                target.char_span = (diff.char_span[0], diff.char_span[1]) if diff.char_span else None
                target.substring_verified = diff.substring_verified
                target.semantic_verified = SemanticStatus(diff.semantic_verified) if diff.semantic_verified != "contradicted" else SemanticStatus.SUPPORTED
                if diff.is_contradiction and target.risk_level == RiskLevel.HIGH:
                    target.risk_level = RiskLevel.MEDIUM
                target.approved_by_human = True
                if diff.checks:
                    target.checks = list(diff.checks)
                if diff.agreement is not None:
                    target.agreement = diff.agreement
                if diff.verification_mode is not None:
                    target.verification_mode = diff.verification_mode
                target.verification_reason = (
                    f"{diff.verification_reason} {prev_note}".strip()
                )
                if target.status == RequirementStatus.CONFIRMED:
                    clarified_req_ids.append(target.requirement_id)
        elif choice == "apply":
            new_id = f"REQ-{len(updated) + 1:03d}"
            req_status = (
                RequirementStatus.CONFIRMED
                if (diff.substring_verified and diff.semantic_verified == "supported")
                else RequirementStatus(diff.after_status)
            )
            updated.append(
                RequirementRecord(
                    requirement_id=new_id,
                    category=diff.category,  # type: ignore[arg-type]
                    slot_key=diff.slot_key,
                    title=diff.title,
                    statement=diff.after_statement,
                    status=req_status,
                    provenance=ProvenanceType.CLIENT_REPLY,
                    source_message_id=diff.source_message_id,
                    source_sender=diff.source_sender,
                    source_timestamp=diff.source_timestamp,
                    evidence_quote=diff.evidence_quote,
                    char_span=(diff.char_span[0], diff.char_span[1]) if diff.char_span else None,
                    substring_verified=diff.substring_verified,
                    semantic_verified=SemanticStatus(diff.semantic_verified),
                    verification_reason=diff.verification_reason,
                    checks=list(diff.checks or []),
                    agreement=diff.agreement,
                    verification_mode=diff.verification_mode,
                    approved_by_human=True,
                )
            )
            clarified_req_ids.append(new_id)

    return updated, clarified_req_ids


def finalize_reply_merge(
    project_name: str,
    category: str,
    existing_requirements: List[RequirementRecord],
    existing_suggestions: List[SuggestionRecord],
    existing_questions: List[QuestionItem],
    existing_brief: dict,
    diff_items: List[ReplyDiffItem],
    accepted_diff_ids: List[str],
    resolution_choices: Dict[str, str],
    existing_debt_items: Optional[List[dict]] = None,
) -> dict:
    """Apply selected diff items, mark answered questions & resolved debt, recompute brief and readiness."""
    updated_reqs, clarified_ids = apply_diff_to_requirements(
        existing_requirements=existing_requirements,
        diff_items=diff_items,
        accepted_diff_ids=accepted_diff_ids,
        resolution_choices=resolution_choices,
    )

    # Mark matching clarification questions as answered with client quote
    quote_by_req = {
        d.requirement_id: d.evidence_quote
        for d in diff_items
        if d.requirement_id in clarified_ids and d.evidence_quote
    }
    updated_questions: List[QuestionItem] = []
    for q in existing_questions:
        q_copy = copy.deepcopy(q)
        if q_copy.requirement_id and q_copy.requirement_id in clarified_ids:
            q_copy.status = "answered"
            q_copy.client_response = quote_by_req.get(q_copy.requirement_id, "Clarified in client reply.")
        updated_questions.append(q_copy)

    debt_models = build_debt_items(updated_reqs)
    debt_items = [d.model_dump(mode="json") for d in debt_models]
    seen_req_ids = {d.get("requirement_id") for d in debt_items if d.get("requirement_id")}
    for prev_d in (existing_debt_items or []):
        prev_copy = copy.deepcopy(prev_d)
        rid = prev_copy.get("requirement_id")
        if rid and rid in clarified_ids:
            prev_copy["status"] = "resolved"
            prev_copy["resolution_answer"] = quote_by_req.get(rid, "Clarified in client reply.")
        is_custom = rid is None or str(prev_copy.get("id", "")).startswith(("DEBT-SUG-", "DEBT-MAN-"))
        is_resolved = prev_copy.get("status") == "resolved" and rid not in seen_req_ids
        if is_custom or is_resolved:
            debt_items.append(prev_copy)
            if rid:
                seen_req_ids.add(rid)

    questions = generate_clarification_questions(updated_reqs, existing_questions=updated_questions)
    readiness = evaluate_readiness(updated_reqs, debt_items)
    brief = build_brief_document(
        project_name=project_name,
        category=category,
        requirements=updated_reqs,
        suggestions=existing_suggestions,
        questions=questions,
        existing_brief=existing_brief,
    )

    return {
        "requirements": [r.model_dump(mode="json") for r in updated_reqs],
        "debt_items": debt_items,
        "questions": [q.model_dump(mode="json") for q in questions],
        "readiness": readiness.model_dump(mode="json"),
        "brief": brief,
    }
