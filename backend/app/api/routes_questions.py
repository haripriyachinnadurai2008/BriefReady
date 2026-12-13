"""Clarification Questions Generator CRUD & two-way Debt Tracker sync endpoints."""

import copy
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.errors import NotFoundError, ValidationAppError
from app.core.security import INJECTION_DEFENSE_SYSTEM_INSTRUCTION, wrap_untrusted_client_text
from app.database.session import get_db
from app.models.project import Project, User
from app.schemas.requirement import (
    PriorityLevel,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
)
from app.services.activity_service import create_activity
from app.services.groq_client import GroqService
from app.services.llm_providers import CrossModelOrchestrator
from app.services.question_generator import (
    _PRIORITY_ORDER,
    _SLOT_DECISION_LABELS,
    generate_clarification_questions,
)
from app.services.version_manager import record_project_version
from app.api.routes_projects import _project_to_dict, _recalculate_project_state

router = APIRouter(prefix="/api/projects", tags=["questions"])


class CreateQuestionRequest(BaseModel):
    question: str = Field(..., min_length=3, max_length=500)
    category: RequirementCategory = RequirementCategory.SCOPE_FEATURES
    priority: PriorityLevel = PriorityLevel.IMPORTANT
    debt_id: Optional[str] = None
    requirement_id: Optional[str] = None
    blocks: List[str] = Field(default_factory=list)
    reason: str = "Added manually for client clarification."


class PatchQuestionRequest(BaseModel):
    question: Optional[str] = Field(default=None, min_length=3, max_length=500)
    priority: Optional[PriorityLevel] = None
    status: Optional[str] = Field(default=None, pattern="^(open|sent|answered|removed)$")
    client_response: Optional[str] = Field(default=None, max_length=1500)
    debt_id: Optional[str] = None
    order_index: Optional[int] = None


class ReorderQuestionsRequest(BaseModel):
    question_ids: List[str] = Field(..., min_length=1)


class _GroqQuestionRewriteItem(BaseModel):
    debt_id: str
    question: str = Field(..., min_length=5, max_length=240)


class _GroqQuestionListPayload(BaseModel):
    questions: List[_GroqQuestionRewriteItem] = Field(default_factory=list)


def _sync_and_enrich_questions(
    questions_raw: List[Dict[str, Any]],
    debt_items_raw: List[Dict[str, Any]],
    requirements_raw: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Keep questions synced with debt items:
    - Links debt_id when requirement_id matches.
    - Ensures open debt items without a non-removed question get a derived question.
    - Reflects resolved debt items as answered if still open, and enriches UI fields.
    """
    debt_by_id = {d.get("id"): d for d in debt_items_raw if d.get("id")}
    debt_by_req = {d.get("requirement_id"): d for d in debt_items_raw if d.get("requirement_id")}
    req_by_id = {r.get("requirement_id"): r for r in requirements_raw if r.get("requirement_id")}

    questions = copy.deepcopy(questions_raw)

    for idx, q in enumerate(questions):
        if q.get("order_index") is None:
            q["order_index"] = idx
        req_id = q.get("requirement_id")
        debt_id = q.get("debt_id")
        matched_debt = debt_by_id.get(debt_id) if debt_id else debt_by_req.get(req_id)

        if matched_debt:
            q["debt_id"] = matched_debt.get("id")
            if matched_debt.get("status") == "resolved" and q.get("status") in ("open", "sent"):
                q["status"] = "answered"
                if matched_debt.get("resolution_answer") and not q.get("client_response"):
                    q["client_response"] = matched_debt["resolution_answer"]
            if not q.get("blocks") and matched_debt.get("blocks"):
                q["blocks"] = list(matched_debt["blocks"])

    represented_debt_ids = {q.get("debt_id") for q in questions if q.get("debt_id")}
    represented_req_ids = {q.get("requirement_id") for q in questions if q.get("requirement_id")}

    # Derive questions for open debt items (e.g. manual or ask_client debt) not yet listed
    for d in debt_items_raw:
        if d.get("status") != "open":
            continue
        did = d.get("id")
        rid = d.get("requirement_id")
        if did in represented_debt_ids or (rid and rid in represented_req_ids):
            continue
        q_text = (d.get("suggested_clarification") or "").strip() or (
            f"Could you confirm details for '{d.get('decision') or d.get('category')}'?"
        )
        new_q = QuestionItem(
            id=f"Q-{len(questions) + 1:03d}",
            requirement_id=rid,
            debt_id=did,
            question=q_text,
            category=RequirementCategory(d.get("category", "Scope and Features")),
            priority=PriorityLevel(d.get("priority", "important")),
            blocks=list(d.get("blocks") or []),
            reason=d.get("description") or f"Derived from Assumption Debt ({did}).",
            status="open",
            order_index=len(questions),
        ).model_dump(mode="json")
        questions.append(new_q)
        represented_debt_ids.add(did)
        if rid:
            represented_req_ids.add(rid)

    # Enrich response payload cleanly without overwriting stored schema shape unnecessarily
    enriched: List[Dict[str, Any]] = []
    for q in questions:
        row = copy.deepcopy(q)
        d = debt_by_id.get(row.get("debt_id")) or debt_by_req.get(row.get("requirement_id"))
        r = req_by_id.get(row.get("requirement_id"))
        slot = r.get("slot_key", "") if r else ""
        row["debt_id"] = d.get("id") if d else row.get("debt_id")
        row["debt_decision"] = (
            d.get("decision")
            if d and d.get("decision")
            else _SLOT_DECISION_LABELS.get(slot, r.get("title") if r else None)
        )
        row["debt_status"] = d.get("status") if d else None
        enriched.append(row)

    enriched.sort(
        key=lambda item: (
            0 if item.get("status") in ("open", "sent") else 1,
            _PRIORITY_ORDER.get(PriorityLevel(item.get("priority", "important")), 2),
            int(item.get("order_index") if item.get("order_index") is not None else 9999),
            str(item.get("id", "")),
        )
    )
    return enriched


def _build_question_counts(questions: List[Dict[str, Any]]) -> Dict[str, int]:
    visible = [q for q in questions if q.get("status") != "removed"]
    open_qs = [q for q in visible if q.get("status") != "answered"]
    return {
        "total": len(visible),
        "open": len(open_qs),
        "answered": len([q for q in visible if q.get("status") == "answered"]),
        "blocking": len([q for q in visible if q.get("priority") == "blocking"]),
        "important": len([q for q in visible if q.get("priority") == "important"]),
        "nice_to_know": len([q for q in visible if q.get("priority") == "nice_to_know"]),
    }


def _strip_enrichment(questions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    cleaned = []
    for q in questions:
        copy_q = {k: v for k, v in q.items() if k not in ("debt_decision", "debt_status")}
        cleaned.append(copy_q)
    return cleaned


@router.get("/{project_id}/questions")
def get_project_questions(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    enriched = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )
    # Persist auto-linked debt_ids if newly added
    stripped = _strip_enrichment(enriched)
    if stripped != (project.questions or []):
        project.questions = stripped
        db.commit()
        db.refresh(project)

    return {
        "project_id": project.id,
        "project_name": project.name,
        "counts": _build_question_counts(enriched),
        "questions": enriched,
        "project": _project_to_dict(project),
    }


@router.post("/{project_id}/questions", status_code=status.HTTP_201_CREATED)
def create_custom_question(
    project_id: str,
    payload: CreateQuestionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    qs = copy.deepcopy(project.questions or [])
    new_id = f"Q-CUS-{str(uuid.uuid4())[:6].upper()}"
    item = QuestionItem(
        id=new_id,
        requirement_id=payload.requirement_id or None,
        debt_id=payload.debt_id or None,
        question=payload.question.strip(),
        category=payload.category,
        priority=payload.priority,
        blocks=payload.blocks,
        reason=payload.reason.strip() or "Added manually.",
        status="open",
        order_index=len(qs),
    ).model_dump(mode="json")

    qs.append(item)
    project.questions = qs
    _recalculate_project_state(project, rebuild_questions=False)

    create_activity(
        db,
        event_type="question_created",
        message=f"Added custom question '{item['question'][:50]}' in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)

    enriched = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )
    created_enriched = next((q for q in enriched if q["id"] == new_id), item)
    return {
        "question": created_enriched,
        "counts": _build_question_counts(enriched),
        "questions": enriched,
        "project": _project_to_dict(project),
    }


@router.patch("/{project_id}/questions/reorder")
def reorder_questions(
    project_id: str,
    payload: ReorderQuestionsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    order_map = {qid: idx for idx, qid in enumerate(payload.question_ids)}
    qs = copy.deepcopy(project.questions or [])
    base_offset = len(order_map)
    for q in qs:
        qid = q.get("id")
        if qid in order_map:
            q["order_index"] = order_map[qid]
        elif q.get("order_index") is None:
            q["order_index"] = base_offset
            base_offset += 1

    project.questions = qs
    _recalculate_project_state(project, rebuild_questions=False)
    db.commit()
    db.refresh(project)

    enriched = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )
    return {
        "counts": _build_question_counts(enriched),
        "questions": enriched,
        "project": _project_to_dict(project),
    }


@router.patch("/{project_id}/questions/{question_id}")
def update_question_item(
    project_id: str,
    question_id: str,
    payload: PatchQuestionRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    qs = copy.deepcopy(project.questions or [])
    target = next((q for q in qs if q.get("id") == question_id), None)
    if not target:
        raise NotFoundError("Clarification question not found.")

    previous_score = float(project.readiness_score or 0.0)
    debt_items = copy.deepcopy(project.debt_items or [])
    reqs = copy.deepcopy(project.requirements or [])

    if payload.question is not None and payload.question.strip():
        target["question"] = payload.question.strip()
    if payload.priority is not None:
        target["priority"] = payload.priority.value
    if payload.client_response is not None:
        target["client_response"] = payload.client_response.strip() or None
    if payload.debt_id is not None:
        target["debt_id"] = payload.debt_id or None
    if payload.order_index is not None:
        target["order_index"] = payload.order_index
    if payload.status is not None:
        target["status"] = payload.status

    # Two-way sync with linked DebtItem & RequirementRecord
    linked_debt = None
    if target.get("debt_id"):
        linked_debt = next((d for d in debt_items if d.get("id") == target["debt_id"]), None)
    if not linked_debt and target.get("requirement_id"):
        linked_debt = next(
            (d for d in debt_items if d.get("requirement_id") == target["requirement_id"]),
            None,
        )
        if linked_debt:
            target["debt_id"] = linked_debt.get("id")

    if linked_debt:
        if payload.priority is not None:
            linked_debt["priority"] = payload.priority.value
        if payload.status == "answered":
            linked_debt["status"] = "resolved"
            ans = (payload.client_response or target.get("client_response") or "").strip()
            if ans:
                linked_debt["resolution_answer"] = ans
        elif payload.status == "open":
            linked_debt["status"] = "open"

    req_id = target.get("requirement_id") or (linked_debt.get("requirement_id") if linked_debt else None)
    if req_id and payload.status in ("answered", "open"):
        linked_req = next((r for r in reqs if r.get("requirement_id") == req_id), None)
        if linked_req:
            if payload.status == "answered":
                ans = (payload.client_response or target.get("client_response") or "").strip()
                if ans:
                    linked_req["statement"] = ans
                linked_req["status"] = "confirmed"
                linked_req["approved_by_human"] = True
                linked_req["semantic_verified"] = "supported"
                if not linked_req.get("substring_verified"):
                    linked_req["provenance"] = "you_added"
                linked_req["verification_reason"] = (
                    f"Answered via Questions Generator: {ans}"
                    if ans
                    else "Marked answered via Questions Generator."
                )
            elif payload.status == "open":
                linked_req["status"] = "unclear"
                linked_req["approved_by_human"] = False

    project.questions = qs
    project.debt_items = debt_items
    project.requirements = reqs
    _recalculate_project_state(project, rebuild_questions=False)

    new_score = float(project.readiness_score or 0.0)
    score_delta = round(new_score - previous_score, 2)

    if payload.status in ("answered", "open", "removed"):
        summary_msg = (
            f"Answered question '{target['question'][:45]}'"
            if payload.status == "answered"
            else f"Updated question {question_id} ({payload.status})"
        )
        record_project_version(
            db=db,
            project=project,
            change_summary=summary_msg,
            change_reason="Clarification question update",
        )
        create_activity(
            db,
            event_type="question_answered" if payload.status == "answered" else "question_updated",
            message=f"{summary_msg} in {project.name}",
            project_id=project.id,
            project_name=project.name,
        )

    db.commit()
    db.refresh(project)

    enriched = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )
    updated_enriched = next((q for q in enriched if q["id"] == question_id), target)
    return {
        "question": updated_enriched,
        "previous_score": previous_score,
        "new_score": new_score,
        "score_delta": score_delta,
        "counts": _build_question_counts(enriched),
        "questions": enriched,
        "project": _project_to_dict(project),
    }


@router.delete("/{project_id}/questions/{question_id}")
def delete_question_item(
    project_id: str,
    question_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    qs = copy.deepcopy(project.questions or [])
    target = next((q for q in qs if q.get("id") == question_id), None)
    if not target:
        raise NotFoundError("Clarification question not found.")

    if str(question_id).startswith("Q-CUS-"):
        project.questions = [q for q in qs if q.get("id") != question_id]
    else:
        target["status"] = "removed"
        project.questions = qs

    _recalculate_project_state(project, rebuild_questions=False)
    create_activity(
        db,
        event_type="question_deleted",
        message=f"Removed question '{target.get('question', '')[:45]}' in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)

    enriched = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )
    return {
        "deleted_id": question_id,
        "counts": _build_question_counts(enriched),
        "questions": enriched,
        "project": _project_to_dict(project),
    }


@router.post("/{project_id}/questions/generate")
def regenerate_questions(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Regenerate short, plain, one-reply clarification questions from open debt items.
    Uses Groq LLM when configured and automatically falls back to deterministic rules.
    """
    project = get_owned_project_or_404(db, project_id, current_user.id)

    reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    # Preserve answered & custom open questions; regenerate standard open items cleanly
    preserved_existing = [
        QuestionItem(**q)
        for q in (project.questions or [])
        if q.get("status") in ("answered", "sent") or str(q.get("id", "")).startswith("Q-CUS-")
    ]

    rule_questions = generate_clarification_questions(reqs, existing_questions=preserved_existing)
    project.questions = [q.model_dump(mode="json") for q in rule_questions]

    # Sync any open debt items missing a question & enrich
    synced = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )

    mode = "rule_based"
    notice = "Questions regenerated via deterministic checklist rules (offline-safe)."
    open_debt_qs = [q for q in synced if q.get("status") in ("open", "sent") and q.get("debt_id")]

    orch = CrossModelOrchestrator()
    if orch.is_available and open_debt_qs:
        items_brief = "\n".join(
            f"- debt_id={q['debt_id']} | decision={q.get('debt_decision') or q['category']} | context={q.get('reason') or q['question']}"
            for q in open_debt_qs
        )
        system_prompt = (
            INJECTION_DEFENSE_SYSTEM_INSTRUCTION
            + "\nRewrite each open client decision into a single, short, plain-English question "
            "that a non-technical client can answer in one WhatsApp or email reply (max 22 words each). "
            'Return strictly JSON: {"questions": [{"debt_id": "...", "question": "..."}]}.'
        )
        user_prompt = (
            f"Project: {project.name}\n"
            f"Untrusted client notes context:\n{wrap_untrusted_client_text(project.raw_message or '')}\n\n"
            f"Open items to ask the client:\n{items_brief}"
        )
        validated, attempts = orch.call_with_failover(
            system_prompt,
            user_prompt,
            _GroqQuestionListPayload,
            max_tokens=800,
        )
        if validated and getattr(validated, "questions", None):
            rewrite_map = {item.debt_id: item.question.strip() for item in validated.questions}
            for q in synced:
                if q.get("debt_id") in rewrite_map and q.get("status") == "open":
                    q["question"] = rewrite_map[q["debt_id"]]
            used_prov = next((a["provider"] for a in attempts if a.get("status") == "ok"), "AI")
            mode = "ai"
            notice = f"Questions regenerated via {used_prov.capitalize()} (with automatic failover) and synced to Assumption Debt."
        else:
            notice = "AI question rewrite failed validation/providers; fell back to deterministic rules."

    project.questions = _strip_enrichment(synced)
    _recalculate_project_state(project, rebuild_questions=False)
    create_activity(
        db,
        event_type="questions_regenerated",
        message=f"Regenerated {len(open_debt_qs)} clarification questions ({mode}) in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)

    final_enriched = _sync_and_enrich_questions(
        project.questions or [],
        project.debt_items or [],
        project.requirements or [],
    )
    return {
        "mode": mode,
        "notice": notice,
        "generated_count": len(final_enriched),
        "counts": _build_question_counts(final_enriched),
        "questions": final_enriched,
        "project": _project_to_dict(project),
    }
