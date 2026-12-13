"""Assumption Firewall & AI Suggestions queue endpoints."""

import copy
from datetime import datetime, timezone
import json
from typing import Any, Dict, List, Optional
import uuid
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.errors import NotFoundError, ValidationAppError
from app.database.session import get_db
from app.models.project import Project, User
from app.rules.rule_extractor import build_rule_suggestions
from app.schemas.requirement import (
    PriorityLevel,
    ProvenanceType,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
)
from app.services.activity_service import create_activity
from app.services.groq_client import GroqService
from app.services.llm_providers import CrossModelOrchestrator
from app.services.version_manager import record_project_version
from app.api.routes_projects import _project_to_dict, _recalculate_project_state

router = APIRouter(prefix="/api", tags=["suggestions"])

_DOMAIN_SUGGESTION_CATALOG: List[Dict[str, Any]] = [
    {
        "title": "Customer Login & Account Portal",
        "category": RequirementCategory.SCOPE_FEATURES,
        "statement": "Provide user registration, login, and password reset accounts.",
        "rationale": "Common web/app capability; not explicitly requested by the client.",
        "priority": PriorityLevel.NICE_TO_KNOW,
        "blocks": ["Auth", "Scope"],
    },
    {
        "title": "Admin Dashboard",
        "category": RequirementCategory.SCOPE_FEATURES,
        "statement": "Include a role-protected admin dashboard to manage content, orders, or bookings.",
        "rationale": "Operational management UI inferred from business workflow.",
        "priority": PriorityLevel.IMPORTANT,
        "blocks": ["Operations", "Permissions"],
    },
    {
        "title": "Discount Coupons & Promo Codes",
        "category": RequirementCategory.SCOPE_FEATURES,
        "statement": "Support percentage or flat discount coupon codes at checkout.",
        "rationale": "Frequently expected in online stores, requires pricing rules confirmation.",
        "priority": PriorityLevel.NICE_TO_KNOW,
        "blocks": ["Checkout", "Pricing"],
    },
    {
        "title": "SSL, Analytics & Privacy Compliance",
        "category": RequirementCategory.TECHNICAL_REQUIREMENTS,
        "statement": "Configure HTTPS/SSL, SEO meta tags, cookie consent, and privacy-friendly analytics.",
        "rationale": "Production launch checklist standard not stated in raw message.",
        "priority": PriorityLevel.NICE_TO_KNOW,
        "blocks": ["Launch", "Compliance"],
    },
    {
        "title": "Automated Email & Notification Alerts",
        "category": RequirementCategory.TECHNICAL_REQUIREMENTS,
        "statement": "Send confirmation emails or WhatsApp notifications upon form/order submission.",
        "rationale": "Improves user response tracking; requires provider confirmation.",
        "priority": PriorityLevel.IMPORTANT,
        "blocks": ["Integrations"],
    },
]


class PatchSuggestionRequest(BaseModel):
    action: str = Field(..., pattern="^(approve|reject|ask_client|pending|edit)$")
    reason: str = ""
    title: Optional[str] = None
    statement: Optional[str] = None
    project_id: Optional[str] = None


class BulkSuggestionsRequest(BaseModel):
    suggestion_ids: List[str] = Field(..., min_length=1)
    action: str = Field(..., pattern="^(approve|reject)$")
    reason: str = ""


def _snapshot_state(project: Project) -> Dict[str, Any]:
    return {
        "ai_suggestions": copy.deepcopy(project.ai_suggestions or []),
        "requirements": copy.deepcopy(project.requirements or []),
        "questions": copy.deepcopy(project.questions or []),
        "debt_items": copy.deepcopy(project.debt_items or []),
    }


def _apply_suggestion_transition(
    project: Project,
    sug: Dict[str, Any],
    action: str,
    reason: str = "",
    title: Optional[str] = None,
    statement: Optional[str] = None,
) -> str:
    reqs = copy.deepcopy(project.requirements or [])
    qs = copy.deepcopy(project.questions or [])
    debt = copy.deepcopy(project.debt_items or [])
    sug_id = sug["id"]

    if title and title.strip():
        sug["title"] = title.strip()
    if statement and statement.strip():
        sug["statement"] = statement.strip()

    if action == "approve":
        sug["status"] = "approved"
        sug["provenance"] = ProvenanceType.APPROVED_SUGGESTION.value
        sug["rejection_reason"] = None

        # Promote to a Requirement with provenance="approved_suggestion" (never "client_said")
        existing_req = next(
            (r for r in reqs if r.get("source_suggestion_id") == sug_id),
            None,
        )
        if not existing_req:
            reqs.append(
                RequirementRecord(
                    requirement_id=f"REQ-{len(reqs) + 1:03d}",
                    category=RequirementCategory(sug.get("category", "Scope and Features")),
                    title=sug["title"],
                    statement=sug["statement"],
                    status=RequirementStatus.PENDING_REVIEW,
                    provenance=ProvenanceType.APPROVED_SUGGESTION,
                    source_message_id=None,
                    evidence_quote="",
                    char_span=None,
                    substring_verified=False,
                    semantic_verified=SemanticStatus.NOT_CHECKED,
                    verification_reason="Developer-approved AI assumption ('approved_suggestion'); not stated by client.",
                    risk_level=RiskLevel.MEDIUM,
                    approved_by_human=True,
                    priority=PriorityLevel(sug.get("priority", "nice_to_know")),
                    blocks=list(sug.get("blocks", [])),
                    source_suggestion_id=sug_id,
                ).model_dump(mode="json")
            )
        else:
            existing_req["title"] = sug["title"]
            existing_req["statement"] = sug["statement"]
            existing_req["provenance"] = ProvenanceType.APPROVED_SUGGESTION.value
            existing_req["status"] = RequirementStatus.PENDING_REVIEW.value
            existing_req["approved_by_human"] = True

        summary = f"Approved suggestion '{sug['title']}' (provenance: approved_suggestion)"

    elif action == "reject":
        sug["status"] = "rejected"
        sug["rejection_reason"] = reason.strip() or None
        reqs = [r for r in reqs if r.get("source_suggestion_id") != sug_id]
        summary = f"Rejected suggestion '{sug['title']}'"

    elif action == "ask_client":
        sug["status"] = "asked_client"
        reqs = [r for r in reqs if r.get("source_suggestion_id") != sug_id]
        cat = RequirementCategory(sug.get("category", "Scope and Features"))
        is_builder = bool(sug.get("builder_proposed"))
        if is_builder:
            q_text = f"Do you want {sug['title']}? ({sug.get('evidence_quote') or sug['statement']})"
            q_priority = (
                PriorityLevel(sug.get("priority", "important"))
                if sug.get("priority") in ("blocking", "important")
                else PriorityLevel.IMPORTANT
            )
            q_reason = (
                f"Proposed by {sug.get('source_sender') or 'builder'} "
                f"({sug.get('source_timestamp') or 'as exported'}) — not confirmed by client."
            )
            debt_src = "builder proposal"
        else:
            q_text = f"Would you like to include '{sug['title']}' ({sug['statement']}) in scope?"
            q_priority = PriorityLevel(sug.get("priority", "nice_to_know"))
            q_reason = "AI assumption moved to client clarification via Assumption Firewall."
            debt_src = "firewall ask_client"
        if not any(q.get("question", "").strip().lower() == q_text.lower() for q in qs):
            qs.append(
                QuestionItem(
                    id=f"Q-{len(qs) + 1:03d}",
                    requirement_id=None,
                    question=q_text,
                    category=cat,
                    priority=q_priority,
                    blocks=list(sug.get("blocks", [])),
                    reason=q_reason,
                    status="open",
                ).model_dump(mode="json")
            )
        debt_desc = f"{'Builder proposal' if is_builder else 'AI assumption'} to confirm — {sug['title']}: {sug['statement']}"
        if not any(d.get("description") == debt_desc for d in debt):
            debt.append(
                {
                    "id": f"DEBT-SUG-{len(debt) + 1:03d}",
                    "requirement_id": None,
                    "decision": sug["title"],
                    "description": debt_desc,
                    "category": cat.value,
                    "risk_level": "medium",
                    "priority": q_priority.value,
                    "blocks": list(sug.get("blocks", [])),
                    "source": debt_src,
                    "is_critical": False,
                    "status": "open",
                    "suggested_clarification": q_text,
                }
            )
        summary = f"Asked client about '{sug['title']}' (Question + Debt item created)"

    elif action == "pending":
        sug["status"] = "suggested"
        sug["provenance"] = ProvenanceType.TO_BE_CONFIRMED.value
        reqs = [r for r in reqs if r.get("source_suggestion_id") != sug_id]
        summary = f"Moved '{sug['title']}' back to Pending"
    else:
        summary = f"Edited suggestion '{sug['title']}'"

    project.requirements = reqs
    project.questions = qs
    project.debt_items = debt
    return summary


@router.post("/projects/{project_id}/suggestions/generate")
def generate_project_suggestions(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Generate AI & domain checklist suggestions without ever promoting them as client facts."""
    project = get_owned_project_or_404(db, project_id, current_user.id)

    reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    existing_sugs = copy.deepcopy(project.ai_suggestions or [])
    existing_titles = {s.get("title", "").strip().lower() for s in existing_sugs}
    existing_titles.update(r.title.strip().lower() for r in reqs)

    candidates: List[SuggestionRecord] = build_rule_suggestions(reqs, category=project.category)
    for item in _DOMAIN_SUGGESTION_CATALOG:
        candidates.append(
            SuggestionRecord(
                id="TEMP",
                category=item["category"],
                title=item["title"],
                statement=item["statement"],
                rationale=item["rationale"],
                provenance=ProvenanceType.TO_BE_CONFIRMED,
                status="suggested",
                priority=item["priority"],
                blocks=list(item["blocks"]),
            )
        )

    # Optional LLM enrichment with primary/secondary failover (strict fallback to domain rules)
    orch = CrossModelOrchestrator()
    if orch.is_available:
        class _SugListPayload(BaseModel):
            suggestions: List[Dict[str, Any]] = Field(default_factory=list)

        sys_p = (
            "Suggest 2 optional web/app features not stated by the client as JSON: "
            '{"suggestions": [{"category": "Scope and Features", "title": "...", "statement": "...", "rationale": "..."}]}.'
        )
        usr_p = f"Category: {project.category}\nClient request:\n{project.raw_message[:1500]}"
        parsed_sugs, _attempts = orch.call_with_failover(sys_p, usr_p, _SugListPayload, max_tokens=600)
        if parsed_sugs:
            for s in (parsed_sugs.suggestions or [])[:3]:
                if isinstance(s, dict) and s.get("title") and s.get("statement"):
                    cat_val = s.get("category", "Scope and Features")
                    try:
                        cat_enum = RequirementCategory(cat_val)
                    except ValueError:
                        cat_enum = RequirementCategory.SCOPE_FEATURES
                    candidates.append(
                        SuggestionRecord(
                            id="TEMP",
                            category=cat_enum,
                            title=str(s["title"])[:120],
                            statement=str(s["statement"])[:300],
                            rationale=str(s.get("rationale") or "Suggested by AI from project context."),
                            provenance=ProvenanceType.TO_BE_CONFIRMED,
                            status="suggested",
                            priority=PriorityLevel.NICE_TO_KNOW,
                            blocks=["Scope"],
                        )
                    )

    added_count = 0
    next_num = len(existing_sugs) + 1
    for cand in candidates:
        key = cand.title.strip().lower()
        if key in existing_titles:
            continue
        existing_titles.add(key)
        cand.id = f"SUG-{next_num:03d}"
        cand.provenance = ProvenanceType.TO_BE_CONFIRMED
        cand.status = "suggested"
        existing_sugs.append(cand.model_dump(mode="json"))
        next_num += 1
        added_count += 1
        if added_count >= 5:
            break

    project.ai_suggestions = existing_sugs
    _recalculate_project_state(project)
    create_activity(
        db,
        event_type="suggestions_generated",
        message=f"Generated {added_count} AI suggestion(s) in {project.name}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.patch("/suggestions/{suggestion_id}")
def patch_suggestion_state(
    suggestion_id: str,
    payload: PatchSuggestionRequest,
    project_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Update a suggestion's state (approve / reject / ask_client / pending / edit), log activity & history."""
    pid = payload.project_id or project_id
    project: Optional[Project] = None
    if pid:
        project = get_owned_project_or_404(db, pid, current_user.id)
    else:
        for cand in (
            db.query(Project)
            .filter(Project.user_id == current_user.id)
            .order_by(Project.updated_at.desc())
            .all()
        ):
            if any(s.get("id") == suggestion_id for s in (cand.ai_suggestions or [])):
                project = cand
                break

    if not project:
        raise NotFoundError("Project or suggestion not found.")

    sugs = copy.deepcopy(project.ai_suggestions or [])
    sug = next((s for s in sugs if s.get("id") == suggestion_id), None)
    if not sug:
        raise NotFoundError("Suggestion not found.")

    snap = _snapshot_state(project)
    summary = _apply_suggestion_transition(
        project=project,
        sug=sug,
        action=payload.action,
        reason=payload.reason,
        title=payload.title,
        statement=payload.statement,
    )
    project.ai_suggestions = sugs
    _recalculate_project_state(project, rebuild_questions=(payload.action != "ask_client"))

    v = record_project_version(
        db=db,
        project=project,
        change_summary=summary,
        change_reason=payload.reason or f"Firewall action: {payload.action}",
    )

    history = copy.deepcopy(project.firewall_history or [])
    history.append(
        {
            "id": str(uuid.uuid4()),
            "action": payload.action,
            "target_id": suggestion_id,
            "target_title": sug["title"],
            "actor": "Reviewer",
            "reason": payload.reason or summary,
            "summary": summary,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "undo_snapshot": snap,
        }
    )
    project.firewall_history = history

    act_type = "suggestion_approved" if payload.action == "approve" else f"suggestion_{payload.action}"
    create_activity(
        db,
        event_type=act_type,
        message=f"{summary} ({project.name} v{v.version_number})",
        project_id=project.id,
        project_name=project.name,
    )

    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.post("/projects/{project_id}/suggestions/bulk")
def bulk_update_suggestions(
    project_id: str,
    payload: BulkSuggestionsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Bulk approve or reject selected AI suggestions with a single undoable history record."""
    project = get_owned_project_or_404(db, project_id, current_user.id)

    snap = _snapshot_state(project)
    sugs = copy.deepcopy(project.ai_suggestions or [])
    id_set = set(payload.suggestion_ids)
    changed_titles: List[str] = []

    for sug in sugs:
        if sug.get("id") in id_set:
            _apply_suggestion_transition(
                project=project,
                sug=sug,
                action=payload.action,
                reason=payload.reason,
            )
            changed_titles.append(sug.get("title", sug.get("id")))

    if not changed_titles:
        raise ValidationAppError("No matching suggestions found for bulk update.")

    project.ai_suggestions = sugs
    _recalculate_project_state(project)
    summary = f"Bulk {payload.action} ({len(changed_titles)} item(s))"
    v = record_project_version(
        db=db,
        project=project,
        change_summary=summary,
        change_reason=payload.reason or f"Bulk {payload.action}",
    )

    history = copy.deepcopy(project.firewall_history or [])
    history.append(
        {
            "id": str(uuid.uuid4()),
            "action": f"bulk_{payload.action}",
            "target_id": ",".join(payload.suggestion_ids),
            "target_title": ", ".join(changed_titles[:3]),
            "actor": "Reviewer",
            "reason": payload.reason or summary,
            "summary": summary,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "undo_snapshot": snap,
        }
    )
    project.firewall_history = history
    create_activity(
        db,
        event_type=f"suggestion_{payload.action}",
        message=f"{summary} in {project.name} v{v.version_number}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return _project_to_dict(project)


@router.get("/projects/{project_id}/suggestions/history")
def get_project_firewall_history(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)
    hist = project.firewall_history or []
    return {
        "can_undo": len(hist) > 0,
        "history": [
            {k: v for k, v in h.items() if k != "undo_snapshot"}
            for h in reversed(hist)
        ],
    }


@router.get("/suggestions/history")
def get_suggestions_history_query(
    project_id: str = Query(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_project_firewall_history(project_id=project_id, current_user=current_user, db=db)


@router.post("/projects/{project_id}/suggestions/undo")
def undo_last_firewall_action(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Undo the most recent Assumption Firewall action using its stored snapshot."""
    project = get_owned_project_or_404(db, project_id, current_user.id)

    history = copy.deepcopy(project.firewall_history or [])
    if not history:
        raise ValidationAppError("Nothing to undo in Assumption Firewall history.")

    last_entry = history.pop()
    snap = last_entry.get("undo_snapshot")
    if not snap:
        raise ValidationAppError("Undo snapshot unavailable for the last action.")

    project.ai_suggestions = snap.get("ai_suggestions", [])
    project.requirements = snap.get("requirements", [])
    project.questions = snap.get("questions", [])
    project.debt_items = snap.get("debt_items", [])
    project.firewall_history = history

    _recalculate_project_state(project, rebuild_questions=False)
    v = record_project_version(
        db=db,
        project=project,
        change_summary=f"Undid firewall action: {last_entry.get('summary', last_entry.get('action'))}",
        change_reason="Undo firewall review",
    )
    create_activity(
        db,
        event_type="firewall_undo",
        message=f"Undid '{last_entry.get('target_title', 'suggestion')}' in {project.name} v{v.version_number}",
        project_id=project.id,
        project_name=project.name,
    )
    db.commit()
    db.refresh(project)
    return _project_to_dict(project)
