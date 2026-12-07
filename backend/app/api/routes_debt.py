"""Assumption Debt CRUD, domain priority defaults, resolution, and live readiness recalculation."""

import copy
from typing import Dict, List, Optional
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.errors import NotFoundError, ValidationAppError
from app.database.session import get_db
from app.models.project import Project, User
from app.rules.checklist import WEBSITE_APP_CHECKLIST
from app.schemas.requirement import PriorityLevel, QuestionItem, RequirementCategory
from app.services.activity_service import create_activity
from app.services.version_manager import record_project_version
from app.api.routes_projects import _project_to_dict, _recalculate_project_state

router = APIRouter(prefix="/api/projects", tags=["debt"])

_CRITICAL_CATEGORIES = {"Deliverables", "Deadline", "Budget"}
_PRIORITY_ORDER = {"blocking": 0, "important": 1, "nice_to_know": 2}


class DebtCreateRequest(BaseModel):
    decision: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    category: RequirementCategory = RequirementCategory.SCOPE_FEATURES
    priority: Optional[PriorityLevel] = None
    blocks: Optional[List[str]] = None
    requirement_id: Optional[str] = None
    source: str = "manual"
    suggested_clarification: str = ""


class DebtPatchRequest(BaseModel):
    status: Optional[str] = Field(default=None, pattern="^(open|resolved)$")
    resolution_answer: Optional[str] = None
    priority: Optional[PriorityLevel] = None
    decision: Optional[str] = None
    description: Optional[str] = None
    blocks: Optional[List[str]] = None
    requirement_id: Optional[str] = None


def _checklist_defaults_for_category(category: RequirementCategory) -> Dict:
    for slot in WEBSITE_APP_CHECKLIST:
        if slot.category == category:
            return {
                "priority": slot.priority.value,
                "risk_level": slot.risk_level.value,
                "blocks": list(slot.blocks),
                "is_critical": slot.is_critical,
            }
    return {
        "priority": PriorityLevel.IMPORTANT.value,
        "risk_level": "medium",
        "blocks": ["Scope"],
        "is_critical": category.value in _CRITICAL_CATEGORIES,
    }


def _enrich_debt_items(debt_items: List[dict], requirements: List[dict]) -> List[dict]:
    req_map = {r.get("requirement_id"): r for r in requirements if r.get("requirement_id")}
    enriched: List[dict] = []
    for raw in debt_items:
        d = copy.deepcopy(raw)
        req = req_map.get(d.get("requirement_id"))
        if not d.get("decision"):
            if req:
                d["decision"] = req.get("title") or d.get("category", "Decision")
            else:
                desc = d.get("description", "")
                d["decision"] = desc.split(":")[0][:60] if desc else d.get("category", "Decision")
        if not d.get("source"):
            if d.get("id", "").startswith("DEBT-SUG-"):
                d["source"] = "firewall ask_client"
            elif req and req.get("semantic_verified") == "contradicted":
                d["source"] = "contradiction"
            elif req and req.get("status") == "unclear":
                d["source"] = "unclear term"
            else:
                d["source"] = "missing from message"
        if "is_critical" not in d or not d["is_critical"]:
            d["is_critical"] = bool(
                (req and (req.get("is_critical") or req.get("slot_key") in ("core_deliverable", "target_deadline", "budget")))
                or d.get("category") in _CRITICAL_CATEGORIES
            )
        enriched.append(d)
    enriched.sort(
        key=lambda item: (
            0 if item.get("status", "open") == "open" else 1,
            _PRIORITY_ORDER.get(item.get("priority", "important"), 2),
            item.get("id", ""),
        )
    )
    return enriched


def _build_debt_summary(items: List[dict]) -> Dict:
    open_items = [d for d in items if d.get("status", "open") == "open"]
    resolved_items = [d for d in items if d.get("status") == "resolved"]
    blocked_map: Dict[str, Dict[str, int]] = {}
    for d in open_items:
        for b in d.get("blocks") or []:
            entry = blocked_map.setdefault(b, {"count": 0, "blocking_count": 0})
            entry["count"] += 1
            if d.get("priority") == "blocking":
                entry["blocking_count"] += 1

    blocked_activities = [
        {"activity": act, "count": vals["count"], "blocking_count": vals["blocking_count"]}
        for act, vals in sorted(blocked_map.items(), key=lambda kv: (-kv[1]["blocking_count"], -kv[1]["count"], kv[0]))
    ]
    return {
        "total": len(items),
        "open": len(open_items),
        "resolved": len(resolved_items),
        "by_priority": {
            "blocking": sum(1 for d in open_items if d.get("priority") == "blocking"),
            "important": sum(1 for d in open_items if d.get("priority") == "important"),
            "nice_to_know": sum(1 for d in open_items if d.get("priority") == "nice_to_know"),
        },
        "blocked_activities": blocked_activities,
    }


@router.get("/{project_id}/debt")
def list_project_debt(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)
    items = _enrich_debt_items(project.debt_items or [], project.requirements or [])
    return {
        "project_id": project.id,
        "project_name": project.name,
        "summary": _build_debt_summary(items),
        "items": items,
        "readiness": project.readiness_data or {},
    }


@router.post("/{project_id}/debt", status_code=201)
def create_debt_item(
    project_id: str,
    payload: DebtCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    defaults = _checklist_defaults_for_category(payload.category)
    debt_items = copy.deepcopy(project.debt_items or [])
    next_idx = len(debt_items) + 1
    new_item = {
        "id": f"DEBT-MAN-{next_idx:03d}",
        "requirement_id": payload.requirement_id,
        "decision": payload.decision.strip(),
        "description": (payload.description or "").strip() or f"{payload.decision.strip()} requires clarification.",
        "category": payload.category.value,
        "risk_level": defaults["risk_level"],
        "priority": payload.priority.value if payload.priority else defaults["priority"],
        "blocks": payload.blocks if payload.blocks is not None else defaults["blocks"],
        "source": payload.source or "manual",
        "is_critical": defaults["is_critical"],
        "status": "open",
        "suggested_clarification": payload.suggested_clarification or f"Please clarify {payload.decision.strip()}.",
        "resolution_answer": None,
    }
    debt_items.append(new_item)
    previous_score = project.readiness_score
    project.debt_items = debt_items
    _recalculate_project_state(project, rebuild_questions=False)

    record_project_version(
        db=db,
        project=project,
        change_summary=f"Added debt item '{new_item['decision']}'",
        change_reason="Assumption Debt created",
    )
    create_activity(
        db,
        event_type="debt_created",
        message=f"Added debt decision '{new_item['decision']}' in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)

    enriched = _enrich_debt_items(project.debt_items or [], project.requirements or [])
    return {
        "item": new_item,
        "summary": _build_debt_summary(enriched),
        "score_delta": round((project.readiness_score or 0) - (previous_score or 0), 2),
        "project": _project_to_dict(project),
    }


@router.patch("/{project_id}/debt/{debt_id}")
def update_debt_item(
    project_id: str,
    debt_id: str,
    payload: DebtPatchRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    debt_items = copy.deepcopy(project.debt_items or [])
    target = next((d for d in debt_items if d.get("id") == debt_id), None)
    if not target:
        raise NotFoundError("Debt item not found.")

    previous_score = float(project.readiness_score or 0.0)
    reqs = copy.deepcopy(project.requirements or [])

    if payload.priority is not None:
        target["priority"] = payload.priority.value
    if payload.decision is not None and payload.decision.strip():
        target["decision"] = payload.decision.strip()
    if payload.description is not None:
        target["description"] = payload.description.strip()
    if payload.blocks is not None:
        target["blocks"] = payload.blocks
    if payload.requirement_id is not None:
        target["requirement_id"] = payload.requirement_id or None

    if payload.resolution_answer is not None:
        target["resolution_answer"] = payload.resolution_answer.strip()

    if payload.status is not None:
        target["status"] = payload.status
        req_id = target.get("requirement_id")
        if req_id:
            linked_req = next((r for r in reqs if r.get("requirement_id") == req_id), None)
            if linked_req:
                if payload.status == "resolved":
                    answer_txt = (payload.resolution_answer or target.get("resolution_answer") or "").strip()
                    if answer_txt:
                        linked_req["statement"] = answer_txt
                    linked_req["status"] = "confirmed"
                    linked_req["approved_by_human"] = True
                    linked_req["semantic_verified"] = "supported"
                    if not linked_req.get("substring_verified"):
                        linked_req["provenance"] = "you_added"
                    linked_req["verification_reason"] = (
                        f"Resolved via Assumption Debt Tracker: {answer_txt}"
                        if answer_txt
                        else "Resolved via Assumption Debt Tracker."
                    )
                elif payload.status == "open":
                    linked_req["status"] = "unclear"
                    linked_req["approved_by_human"] = False

    project.requirements = reqs
    project.debt_items = debt_items

    # Keep linked clarification questions in sync with Debt Tracker changes
    qs = copy.deepcopy(project.questions or [])
    for q in qs:
        matches_debt = q.get("debt_id") == debt_id or (
            target.get("requirement_id") and q.get("requirement_id") == target.get("requirement_id")
        )
        if not matches_debt:
            continue
        if payload.priority is not None:
            q["priority"] = payload.priority.value
        if payload.status == "resolved":
            q["status"] = "answered"
            ans = (payload.resolution_answer or target.get("resolution_answer") or "").strip()
            if ans:
                q["client_response"] = ans
        elif payload.status == "open":
            q["status"] = "open"
    project.questions = qs

    _recalculate_project_state(project, rebuild_questions=True)

    new_score = float(project.readiness_score or 0.0)
    score_delta = round(new_score - previous_score, 2)

    action_desc = f"Resolved '{target.get('decision') or debt_id}'" if payload.status == "resolved" else f"Updated debt '{target.get('decision') or debt_id}'"
    v = record_project_version(
        db=db,
        project=project,
        change_summary=action_desc,
        change_reason="Assumption Debt update",
    )
    create_activity(
        db,
        event_type="debt_resolved" if payload.status == "resolved" else "debt_updated",
        message=f"{action_desc} in {project.name} v{v.version_number}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)

    enriched = _enrich_debt_items(project.debt_items or [], project.requirements or [])
    return {
        "previous_score": previous_score,
        "new_score": new_score,
        "score_delta": score_delta,
        "summary": _build_debt_summary(enriched),
        "project": _project_to_dict(project),
    }


@router.post("/{project_id}/debt/{debt_id}/question")
def create_question_from_debt(
    project_id: str,
    debt_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    items = _enrich_debt_items(project.debt_items or [], project.requirements or [])
    target = next((d for d in items if d.get("id") == debt_id), None)
    if not target:
        raise NotFoundError("Debt item not found.")

    qs = copy.deepcopy(project.questions or [])
    q_text = (target.get("suggested_clarification") or "").strip() or (
        f"Could you confirm details for '{target.get('decision')}'?"
    )

    if not any(q.get("question", "").strip().lower() == q_text.lower() for q in qs):
        new_q = QuestionItem(
            id=f"Q-{len(qs) + 1:03d}",
            requirement_id=target.get("requirement_id"),
            debt_id=debt_id,
            question=q_text,
            category=RequirementCategory(target.get("category", "Scope and Features")),
            priority=PriorityLevel(target.get("priority", "important")),
            blocks=list(target.get("blocks") or []),
            reason=f"Created from Assumption Debt ({debt_id}).",
            status="open",
        ).model_dump(mode="json")
        qs.append(new_q)
    else:
        new_q = next(q for q in qs if q.get("question", "").strip().lower() == q_text.lower())

    project.questions = qs
    _recalculate_project_state(project, rebuild_questions=False)
    create_activity(
        db,
        event_type="question_created",
        message=f"Created clarification question for '{target.get('decision')}' in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return {
        "question": new_q,
        "project": _project_to_dict(project),
    }


@router.delete("/{project_id}/debt/{debt_id}")
def delete_debt_item(
    project_id: str,
    debt_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    debt_items = copy.deepcopy(project.debt_items or [])
    target = next((d for d in debt_items if d.get("id") == debt_id), None)
    if not target:
        raise NotFoundError("Debt item not found.")
    if target.get("requirement_id") and not str(debt_id).startswith(("DEBT-MAN-", "DEBT-SUG-")):
        raise ValidationAppError("Auto-synced requirement debt items should be resolved rather than deleted.")

    project.debt_items = [d for d in debt_items if d.get("id") != debt_id]
    _recalculate_project_state(project, rebuild_questions=False)
    create_activity(
        db,
        event_type="debt_deleted",
        message=f"Removed debt item '{target.get('decision') or debt_id}' in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    enriched = _enrich_debt_items(project.debt_items or [], project.requirements or [])
    return {
        "deleted_id": debt_id,
        "summary": _build_debt_summary(enriched),
        "project": _project_to_dict(project),
    }
