"""Deterministic Safe-to-Start Gate scoring engine (never computed by an LLM)."""

import copy
from typing import Dict, List, Optional

from app.rules.scoring_config import (
    CATEGORY_TO_PILLAR,
    CRITICAL_SLOTS,
    GREEN_SCORE_THRESHOLD,
    PILLARS,
    RED_SCORE_THRESHOLD,
    VERDICT_HEADLINES,
)
from app.schemas.analysis import (
    CriticalItemStatus,
    PathToGreenResult,
    PathToGreenStep,
    PillarScore,
    ReadinessResult,
)
from app.schemas.requirement import (
    ProvenanceType,
    QuestionItem,
    RequirementRecord,
    RequirementStatus,
    SemanticStatus,
)


def _compute_pillar_value(items: List[RequirementRecord]) -> float:
    if not items:
        return 0.0
    statuses = [item.status for item in items]
    if all(status == RequirementStatus.CONFIRMED for status in statuses):
        return 1.0
    if all(status == RequirementStatus.MISSING for status in statuses):
        return 0.0
    return 0.5


def evaluate_readiness(
    requirements: List[RequirementRecord],
    debt_items: List[dict] | None = None,
    weight_overrides: Optional[Dict[str, float]] = None,
) -> ReadinessResult:
    """Compute per-pillar scores, overall score S, and RED/AMBER/GREEN verdict deterministically."""
    grouped: Dict[str, List[RequirementRecord]] = {pillar.key: [] for pillar in PILLARS}

    for req in requirements:
        # AI assumptions (even developer-approved suggestions) do not count toward client readiness unless client-verified
        if req.provenance == ProvenanceType.APPROVED_SUGGESTION and req.status != RequirementStatus.CONFIRMED:
            continue
        pillar_key = CATEGORY_TO_PILLAR.get(req.category.value)
        if pillar_key and pillar_key in grouped:
            grouped[pillar_key].append(req)

    pillar_scores: List[PillarScore] = []
    overall_score = 0.0

    for pillar in PILLARS:
        items = grouped[pillar.key]
        value = _compute_pillar_value(items)
        weight = float(weight_overrides[pillar.key]) if weight_overrides and pillar.key in weight_overrides else pillar.weight
        weighted = round(weight * value, 2)
        overall_score += weighted
        pillar_scores.append(
            PillarScore(
                key=pillar.key,
                label=pillar.label,
                weight=weight,
                value=value,
                weighted_score=weighted,
                confirmed_count=sum(1 for i in items if i.status == RequirementStatus.CONFIRMED),
                unclear_count=sum(1 for i in items if i.status == RequirementStatus.UNCLEAR),
                missing_count=sum(1 for i in items if i.status == RequirementStatus.MISSING),
                pending_count=sum(1 for i in items if i.status == RequirementStatus.PENDING_REVIEW),
                item_ids=[i.requirement_id for i in items],
            )
        )

    overall_score = round(overall_score, 2)

    # Check critical items: Core Deliverable, Deadline, Budget
    slot_map: Dict[str, List[RequirementRecord]] = {}
    for req in requirements:
        if req.slot_key:
            slot_map.setdefault(req.slot_key, []).append(req)

    # Fallback mapping by category if slot_key wasn't set on custom items
    category_fallback = {
        "core_deliverable": "Deliverables",
        "target_deadline": "Deadline",
        "budget": "Budget",
    }

    missing_critical_items: List[str] = []
    unclear_critical_items: List[str] = []
    confirmed_critical_count = 0

    for slot_key, label in CRITICAL_SLOTS.items():
        matching = slot_map.get(slot_key, [])
        if not matching:
            fallback_cat = category_fallback[slot_key]
            matching = [r for r in requirements if r.category.value == fallback_cat]

        if not matching or all(r.status == RequirementStatus.MISSING for r in matching):
            missing_critical_items.append(label)
        elif any(r.status == RequirementStatus.CONFIRMED for r in matching) and not any(
            r.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW) for r in matching
        ):
            confirmed_critical_count += 1
        else:
            unclear_critical_items.append(label)

    all_critical_confirmed = (
        len(missing_critical_items) == 0
        and len(unclear_critical_items) == 0
        and confirmed_critical_count == len(CRITICAL_SLOTS)
    )

    # Check open high-risk contradictions
    open_contradictions: List[str] = []
    for req in requirements:
        if req.semantic_verified == SemanticStatus.CONTRADICTED:
            open_contradictions.append(f"{req.requirement_id}: {req.title}")

    if debt_items:
        for debt in debt_items:
            if (
                debt.get("status", "open") == "open"
                and debt.get("risk_level") == "high"
                and "contradiction" in (debt.get("description", "") or "").lower()
            ):
                desc = debt.get("description", "High-risk contradiction")
                if desc not in open_contradictions:
                    open_contradictions.append(desc)

    # Verdict evaluated strictly in required order: RED -> GREEN -> AMBER
    reasons: List[str] = []
    next_actions: List[str] = []

    if overall_score < RED_SCORE_THRESHOLD or missing_critical_items or open_contradictions:
        verdict = "RED"
        if overall_score < RED_SCORE_THRESHOLD:
            reasons.append(f"Overall readiness score {overall_score:.1f}/100 is below {RED_SCORE_THRESHOLD:.0f}.")
        if missing_critical_items:
            reasons.append(f"Missing critical item(s): {', '.join(missing_critical_items)}.")
        if open_contradictions:
            reasons.append(f"Open high-risk contradiction(s): {', '.join(open_contradictions)}.")
        next_actions.append("Send Blocking clarification questions to the client before quoting or starting development.")
        if open_contradictions:
            next_actions.append("Resolve all flagged contradictions in Trust Layer / Reply Merge review.")
    elif overall_score >= GREEN_SCORE_THRESHOLD and all_critical_confirmed:
        verdict = "GREEN"
        reasons.append(f"Overall readiness score {overall_score:.1f}/100 meets the {GREEN_SCORE_THRESHOLD:.0f}+ threshold.")
        reasons.append("All critical items (Core Deliverable, Deadline, Budget) are verified and Confirmed.")
        if any(p.missing_count > 0 or p.unclear_count > 0 for p in pillar_scores):
            open_pillars = [p.label for p in pillar_scores if p.missing_count > 0 or p.unclear_count > 0]
            reasons.append(f"Non-blocking items remain open in: {', '.join(open_pillars)}.")
            next_actions.append("Confirm remaining non-blocking items (such as hosting) during onboarding.")
        next_actions.append("Proceed to formal scope sign-off and kickoff.")
    else:
        verdict = "AMBER"
        if overall_score < GREEN_SCORE_THRESHOLD:
            reasons.append(f"Score {overall_score:.1f}/100 is between {RED_SCORE_THRESHOLD:.0f} and {GREEN_SCORE_THRESHOLD:.0f}.")
        if unclear_critical_items:
            reasons.append(f"Critical item(s) need clarification: {', '.join(unclear_critical_items)}.")
        open_unclear = [r.title for r in requirements if r.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW)]
        if open_unclear:
            reasons.append(f"Unresolved items requiring clarity: {', '.join(open_unclear[:4])}.")
        next_actions.append("Send targeted clarification questions and review pending items before locking scope.")

    return ReadinessResult(
        overall_score=overall_score,
        verdict=verdict,
        verdict_headline=VERDICT_HEADLINES[verdict],
        pillars=pillar_scores,
        missing_critical_items=missing_critical_items,
        open_contradictions=open_contradictions,
        reasons=reasons,
        next_actions=next_actions,
    )


def compute_readiness(
    requirements: List[RequirementRecord | dict],
    debt_items: List[dict] | None = None,
    weight_overrides: Optional[Dict[str, float]] = None,
) -> ReadinessResult:
    """Pure deterministic readiness computation: S = sum(weight * completion), evaluated RED -> GREEN -> AMBER."""
    normalized = [
        r if isinstance(r, RequirementRecord) else RequirementRecord(**r)
        for r in requirements
    ]
    return evaluate_readiness(normalized, debt_items=debt_items, weight_overrides=weight_overrides)


def compute_path_to_green(
    requirements: List[RequirementRecord],
    questions: List[QuestionItem] | None = None,
    debt_items: List[dict] | None = None,
) -> PathToGreenResult:
    """
    Deterministically compute how many points each open item gains if confirmed
    and whether it unlocks one of the 3 critical items. Never calls an LLM.
    """
    current = evaluate_readiness(requirements, debt_items)
    q_by_req: Dict[str, QuestionItem] = {}
    if questions:
        for q in questions:
            if q.requirement_id and q.status in ("open", "sent"):
                q_by_req.setdefault(q.requirement_id, q)

    category_fallback = {
        "core_deliverable": "Deliverables",
        "target_deadline": "Deadline",
        "budget": "Budget",
    }

    critical_checklist: List[CriticalItemStatus] = []
    unconfirmed_critical_slots: Dict[str, str] = {}
    for slot_key, label in CRITICAL_SLOTS.items():
        matching = [r for r in requirements if r.slot_key == slot_key]
        if not matching:
            matching = [r for r in requirements if r.category.value == category_fallback[slot_key]]
        if matching and any(r.status == RequirementStatus.CONFIRMED for r in matching) and not any(
            r.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW) for r in matching
        ):
            critical_checklist.append(
                CriticalItemStatus(key=slot_key, label=label, confirmed=True, status="confirmed")
            )
        else:
            st = matching[0].status.value if matching else "missing"
            critical_checklist.append(
                CriticalItemStatus(key=slot_key, label=label, confirmed=False, status=st)
            )
            unconfirmed_critical_slots[slot_key] = label

    steps: List[PathToGreenStep] = []
    for idx, req in enumerate(requirements):
        if req.status == RequirementStatus.CONFIRMED and req.semantic_verified != SemanticStatus.CONTRADICTED:
            continue

        sim_reqs = copy.deepcopy(requirements)
        sim_reqs[idx].status = RequirementStatus.CONFIRMED
        sim_reqs[idx].semantic_verified = SemanticStatus.SUPPORTED

        sim_debt = copy.deepcopy(debt_items) if debt_items else None
        if sim_debt:
            for d in sim_debt:
                if d.get("requirement_id") == req.requirement_id:
                    d["status"] = "resolved"

        sim_readiness = evaluate_readiness(sim_reqs, sim_debt)
        gain = round(max(0.0, sim_readiness.overall_score - current.overall_score), 2)

        unlocks_critical = None
        if req.slot_key in unconfirmed_critical_slots:
            unlocks_critical = unconfirmed_critical_slots[req.slot_key]
        else:
            for s_key, cat_name in category_fallback.items():
                if req.category.value == cat_name and s_key in unconfirmed_critical_slots:
                    unlocks_critical = unconfirmed_critical_slots[s_key]
                    break

        linked_q = q_by_req.get(req.requirement_id)
        question_text = (
            linked_q.question
            if linked_q
            else f"Clarify and confirm {req.title} ({req.category.value})."
        )

        steps.append(
            PathToGreenStep(
                requirement_id=req.requirement_id,
                question_id=linked_q.id if linked_q else None,
                category=req.category.value,
                title=req.title,
                question=question_text,
                current_status=req.status.value,
                priority=req.priority.value,
                points_gain=gain,
                unlocks_critical=unlocks_critical,
                blocks=list(req.blocks),
            )
        )

    prio_rank = {"blocking": 0, "important": 1, "nice_to_know": 2}
    steps.sort(
        key=lambda s: (
            0 if s.unlocks_critical else 1,
            -s.points_gain,
            prio_rank.get(s.priority, 2),
            s.requirement_id,
        )
    )

    return PathToGreenResult(
        current_score=current.overall_score,
        current_verdict=current.verdict,
        target_score=GREEN_SCORE_THRESHOLD,
        points_needed_for_80=round(max(0.0, GREEN_SCORE_THRESHOLD - current.overall_score), 2),
        critical_checklist=critical_checklist,
        steps=steps,
    )
