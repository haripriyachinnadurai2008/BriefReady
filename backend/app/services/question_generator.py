"""Clarification question generator and Assumption Debt builder."""

from typing import Dict, List

from app.schemas.requirement import (
    DebtItem,
    PriorityLevel,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    SemanticStatus,
)

_PRIORITY_ORDER: Dict[PriorityLevel, int] = {
    PriorityLevel.BLOCKING: 0,
    PriorityLevel.IMPORTANT: 1,
    PriorityLevel.NICE_TO_KNOW: 2,
}

_SLOT_DECISION_LABELS: Dict[str, str] = {
    "core_deliverable": "Core deliverable type",
    "project_overview": "Business audience & goal",
    "core_features": "Core user features",
    "design_direction": "Design references",
    "target_deadline": "Launch date",
    "content_assets": "Product count and content",
    "technical_requirements": "Payment gateway and delivery partner",
    "hosting_deployment": "Domain and hosting",
    "budget": "Budget range",
}

_SLOT_QUESTION_TEMPLATES: Dict[str, str] = {
    "core_deliverable": "Are we building a website, web app, or mobile app?",
    "project_overview": "Who is the target audience and main goal for this project?",
    "core_features": "Which must-have user features are needed for launch?",
    "design_direction": "Can you share 2-3 reference sites/apps or brand colors and logo files?",
    "target_deadline": "What exact launch date or week are you aiming for?",
    "content_assets": "How many pages or products are needed, and will you send photos and copy?",
    "technical_requirements": "Which payment gateway, delivery partner, or third-party tools are needed?",
    "hosting_deployment": "Do you already own a domain and hosting account, or should we set those up?",
    "budget": "What is your target budget range for this initial build?",
}


def build_debt_items(requirements: List[RequirementRecord]) -> List[DebtItem]:
    """Generate Assumption Debt Tracker items from missing, unclear, pending, or contradicted requirements."""
    debt: List[DebtItem] = []
    counter = 1

    for req in requirements:
        if req.status == RequirementStatus.CONFIRMED and req.semantic_verified != SemanticStatus.CONTRADICTED:
            continue

        if req.semantic_verified == SemanticStatus.CONTRADICTED:
            description = f"Contradiction on '{req.title}': {req.verification_reason}"
            source_label = "contradiction"
        elif req.status == RequirementStatus.MISSING:
            description = f"Missing {req.title}: {req.statement}"
            source_label = "missing from message"
        elif req.status == RequirementStatus.UNCLEAR:
            description = f"Unclear {req.title}: {req.statement}"
            source_label = "unclear term"
        else:
            description = f"Pending human review for '{req.title}': {req.verification_reason or req.statement}"
            source_label = "pending review"

        decision_label = _SLOT_DECISION_LABELS.get(req.slot_key or "", req.title)
        is_crit = bool(req.is_critical or (req.slot_key in ("core_deliverable", "target_deadline", "budget")))

        if req.semantic_verified == SemanticStatus.CONTRADICTED and req.previous_value and req.revised_value:
            suggested = f"You mentioned {req.previous_value} earlier and {req.revised_value} later. Which should we use?"
        else:
            suggested = _SLOT_QUESTION_TEMPLATES.get(
                req.slot_key or "",
                f"Please clarify exact scope and acceptance criteria for {req.title}.",
            )

        debt.append(
            DebtItem(
                id=f"DEBT-{counter:03d}",
                requirement_id=req.requirement_id,
                decision=decision_label,
                description=description,
                category=req.category,
                risk_level=req.risk_level,
                priority=req.priority,
                blocks=list(req.blocks),
                source=source_label,
                is_critical=is_crit,
                status="open",
                suggested_clarification=suggested,
            )
        )
        counter += 1

    debt.sort(key=lambda d: (_PRIORITY_ORDER.get(d.priority, 2), d.id))
    return debt


def generate_clarification_questions(
    requirements: List[RequirementRecord],
    existing_questions: List[QuestionItem] | None = None,
) -> List[QuestionItem]:
    """
    Generate plain-language, single-issue clarification questions ranked
    Blocking -> Important -> Nice-to-know, never repeating already answered items.
    """
    answered_keys = set()
    answered_req_ids = set()
    kept_existing: List[QuestionItem] = []

    if existing_questions:
        for q in existing_questions:
            if q.status == "answered":
                kept_existing.append(q)
                if q.requirement_id:
                    answered_req_ids.add(q.requirement_id)
                answered_keys.add((q.category.value, q.question.strip().lower()))
            elif q.status == "removed":
                if q.requirement_id:
                    answered_req_ids.add(q.requirement_id)
            elif q.status == "sent":
                kept_existing.append(q)
                if q.requirement_id:
                    answered_req_ids.add(q.requirement_id)
            elif q.status == "open" and q.requirement_id is None:
                # Preserve custom questions created from Assumption Firewall ("Ask Client")
                kept_existing.append(q)
                answered_keys.add((q.category.value, q.question.strip().lower()))

    generated: List[QuestionItem] = list(kept_existing)
    counter = len(generated) + 1

    for req in requirements:
        if req.status == RequirementStatus.CONFIRMED and req.semantic_verified != SemanticStatus.CONTRADICTED:
            continue
        if req.requirement_id in answered_req_ids:
            continue

        if req.semantic_verified == SemanticStatus.CONTRADICTED and req.previous_value and req.revised_value:
            q_text = f"You mentioned {req.previous_value} earlier and {req.revised_value} later. Which should we use?"
            reason = req.verification_reason or (
                f"Client changed {req.title.lower()} from {req.previous_value} to {req.revised_value}. Confirm which is final."
            )
        elif req.semantic_verified == SemanticStatus.CONTRADICTED:
            q_text = (
                f"Earlier notes mention '{req.evidence_quote}', which seems to conflict with '{req.title}'. "
                "Could you confirm whether this should be included or excluded?"
            )
            reason = "Possible contradiction detected by Trust Layer semantic verification."
        elif req.slot_key and req.slot_key in _SLOT_QUESTION_TEMPLATES:
            q_text = _SLOT_QUESTION_TEMPLATES[req.slot_key]
            reason = (
                f"Currently {req.status.value.replace('_', ' ')}; blocks {', '.join(req.blocks)}."
                if req.blocks
                else f"Currently {req.status.value.replace('_', ' ')}."
            )
        else:
            q_text = f"Could you clarify the specific requirements for '{req.title}'?"
            reason = req.statement

        key = (req.category.value, q_text.strip().lower())
        if key in answered_keys:
            continue

        generated.append(
            QuestionItem(
                id=f"Q-{counter:03d}",
                requirement_id=req.requirement_id,
                question=q_text,
                category=req.category,
                priority=req.priority,
                blocks=list(req.blocks),
                reason=reason,
                status="open",
            )
        )
        answered_keys.add(key)
        counter += 1

    # Sort open/sent first by priority, answered at bottom
    def sort_key(item: QuestionItem):
        status_rank = 0 if item.status in ("open", "sent") else 1
        return (status_rank, _PRIORITY_ORDER.get(item.priority, 2), item.id)

    generated.sort(key=sort_key)
    return generated
