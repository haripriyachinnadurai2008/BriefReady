"""Readiness Gate & What-If simulation endpoints."""

import copy
from typing import Any, Dict, List
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.auth import get_current_user, get_owned_project_or_404
from app.core.errors import NotFoundError
from app.database.session import get_db
from app.models.project import AppSettings, Project, ProjectVersion, User
from app.rules.scoring_config import CRITICAL_SLOTS, GREEN_SCORE_THRESHOLD, RED_SCORE_THRESHOLD
from app.rules.scoring_engine import compute_path_to_green, compute_readiness
from app.schemas.requirement import (
    QuestionItem,
    RequirementRecord,
    RequirementStatus,
    SemanticStatus,
)

router = APIRouter(prefix="/api/projects", tags=["readiness"])


class SimulateReadinessRequest(BaseModel):
    resolved_requirement_ids: List[str] = Field(default_factory=list)


def _compute_minimum_green_steps(
    reqs: List[RequirementRecord],
    path_steps: List[Dict[str, Any]],
    debt_items: List[dict],
) -> List[Dict[str, Any]]:
    """Greedily pick the minimum items to resolve so verdict reaches GREEN."""
    sim_reqs = copy.deepcopy(reqs)
    sim_debt = copy.deepcopy(debt_items)
    current = compute_readiness(sim_reqs, sim_debt)
    if current.verdict == "GREEN":
        return []

    chosen: List[Dict[str, Any]] = []
    remaining = list(path_steps)

    # First resolve any contradicted items or critical items, then highest points_gain
    for step in remaining:
        req_id = step["requirement_id"]
        target_req = next((r for r in sim_reqs if r.requirement_id == req_id), None)
        if not target_req:
            continue

        target_req.status = RequirementStatus.CONFIRMED
        target_req.semantic_verified = SemanticStatus.SUPPORTED
        for d in sim_debt:
            if d.get("requirement_id") == req_id:
                d["status"] = "resolved"

        updated = compute_readiness(sim_reqs, sim_debt)
        step_entry = {
            **step,
            "projected_score": updated.overall_score,
            "projected_verdict": updated.verdict,
        }
        chosen.append(step_entry)
        if updated.verdict == "GREEN":
            break

    return chosen


def _build_critical_blockers(
    project_id: str,
    reqs: List[RequirementRecord],
    debt_items: List[dict],
    readiness_dict: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Build structured list of critical blockers causing RED or preventing GREEN."""
    blockers: List[Dict[str, Any]] = []
    category_fallback = {
        "core_deliverable": "Deliverables",
        "target_deadline": "Deadline",
        "budget": "Budget",
    }

    # 1. Open high-risk contradictions
    for r in reqs:
        if r.semantic_verified == SemanticStatus.CONTRADICTED:
            blockers.append(
                {
                    "id": r.requirement_id,
                    "title": r.title,
                    "severity": "RED",
                    "type": "contradiction",
                    "reason": r.verification_reason or "Open contradiction requires client confirmation.",
                    "link": f"/project/{project_id}/workspace?req={r.requirement_id}",
                    "link_label": "Resolve in Workspace",
                }
            )

    # 2. Missing or unclear critical slots (Core Deliverable, Deadline, Budget)
    for slot_key, label in CRITICAL_SLOTS.items():
        matching = [r for r in reqs if r.slot_key == slot_key]
        if not matching:
            matching = [r for r in reqs if r.category.value == category_fallback[slot_key]]

        if not matching or all(r.status == RequirementStatus.MISSING for r in matching):
            req_id = matching[0].requirement_id if matching else None
            blockers.append(
                {
                    "id": req_id or slot_key,
                    "title": f"Missing critical item: {label}",
                    "severity": "RED",
                    "type": "critical_missing",
                    "reason": f"{label} is missing from client messages — required before Safe-to-Start.",
                    "link": f"/project/{project_id}/questions",
                    "link_label": "Ask Client",
                }
            )
        elif not (
            any(r.status == RequirementStatus.CONFIRMED for r in matching)
            and not any(
                r.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW)
                for r in matching
            )
        ):
            req_id = matching[0].requirement_id
            blockers.append(
                {
                    "id": req_id,
                    "title": f"Unconfirmed critical item: {label}",
                    "severity": "AMBER",
                    "type": "critical_unclear",
                    "reason": f"{label} is {matching[0].status.value.replace('_', ' ')}; must be Confirmed to unlock GREEN.",
                    "link": f"/project/{project_id}/debt",
                    "link_label": "Resolve in Debt Tracker",
                }
            )

    # 3. Blocking debt items that are open without a contradiction already listed
    seen_ids = {b["id"] for b in blockers}
    for d in debt_items:
        if d.get("status") == "open" and d.get("priority") == "blocking":
            rid = d.get("requirement_id") or d.get("id")
            if rid not in seen_ids:
                blockers.append(
                    {
                        "id": d.get("id"),
                        "title": d.get("decision") or d.get("category") or "Blocking decision",
                        "severity": "AMBER" if readiness_dict.get("verdict") != "RED" else "RED",
                        "type": "blocking_debt",
                        "reason": d.get("description") or "Open blocking decision.",
                        "link": f"/project/{project_id}/debt",
                        "link_label": "Open Debt Tracker",
                    }
                )
                seen_ids.add(rid)

    return blockers


def _build_why_verdict(readiness_dict: Dict[str, Any]) -> List[str]:
    """Return plain-language rule explanation lines showing exactly which verdict rule triggered."""
    score = float(readiness_dict.get("overall_score", 0.0))
    verdict = readiness_dict.get("verdict", "RED")
    missing_crit = readiness_dict.get("missing_critical_items") or []
    contradictions = readiness_dict.get("open_contradictions") or []
    triggered: List[str] = []

    if verdict == "RED":
        if score < RED_SCORE_THRESHOLD:
            triggered.append(f"Rule 1 (RED): Score S = {score:.1f} is below {RED_SCORE_THRESHOLD:.0f}.")
        if missing_crit:
            triggered.append(
                f"Rule 1 (RED): Critical item missing ({', '.join(missing_crit)})."
            )
        if contradictions:
            triggered.append(
                f"Rule 1 (RED): Open high-risk contradiction ({contradictions[0]})."
            )
    elif verdict == "GREEN":
        triggered.append(
            f"Rule 2 (GREEN): Score S = {score:.1f} >= {GREEN_SCORE_THRESHOLD:.0f}, no RED blocker, and all 3 critical items are Confirmed."
        )
    else:
        triggered.append(
            f"Rule 3 (AMBER): No RED rule triggered, but GREEN requires S >= {GREEN_SCORE_THRESHOLD:.0f} with all 3 critical items Confirmed."
        )

    for extra in readiness_dict.get("reasons") or []:
        if extra not in triggered:
            triggered.append(extra)
    return triggered


@router.get("/{project_id}/readiness")
def get_project_readiness(
    project_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    qs = [QuestionItem(**q) for q in (project.questions or [])]
    debt_items = list(project.debt_items or [])

    cfg_row = db.query(AppSettings).filter(AppSettings.id == current_user.id).first()
    weights_override = (
        cfg_row.pillar_weights
        if cfg_row and cfg_row.custom_weights_enabled and cfg_row.pillar_weights
        else None
    )

    readiness = compute_readiness(reqs, debt_items, weight_overrides=weights_override)
    readiness_dict = readiness.model_dump(mode="json")
    path = compute_path_to_green(reqs, qs, debt_items).model_dump(mode="json")

    enriched_steps = [
        {
            **step,
            "projected_score": round(min(100.0, readiness.overall_score + step.get("points_gain", 0.0)), 2),
        }
        for step in (path.get("steps") or [])
    ]
    minimum_steps = _compute_minimum_green_steps(reqs, enriched_steps, debt_items)

    versions = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project_id)
        .order_by(ProjectVersion.version_number.asc())
        .all()
    )
    score_history = []
    for v in versions:
        snap = v.snapshot or {}
        snap_readiness = snap.get("readiness_data") or {}
        v_score = float(snap.get("readiness_score", snap_readiness.get("overall_score", 0.0)))
        v_verdict = (
            snap.get("readiness_verdict")
            or snap_readiness.get("verdict")
            or ("GREEN" if v_score >= 80 else "AMBER" if v_score >= 45 else "RED")
        )
        score_history.append(
            {
                "version_number": v.version_number,
                "score": v_score,
                "verdict": v_verdict,
                "change_summary": v.change_summary,
                "created_at": v.created_at.isoformat() if v.created_at else None,
            }
        )
    if not score_history:
        score_history = [
            {
                "version_number": 1,
                "score": readiness.overall_score,
                "verdict": readiness.verdict,
                "change_summary": "Initial analysis",
                "created_at": project.created_at.isoformat() if project.created_at else None,
            }
        ]

    return {
        **readiness_dict,
        "project_id": project.id,
        "project_name": project.name,
        "readiness": readiness_dict,
        "critical_blockers": _build_critical_blockers(project.id, reqs, debt_items, readiness_dict),
        "why_verdict": _build_why_verdict(readiness_dict),
        "how_to_reach_green": {
            **path,
            "steps": enriched_steps,
            "minimum_steps": minimum_steps,
        },
        "score_history": score_history,
        "requirements": project.requirements or [],
        "debt_items": debt_items,
    }


@router.post("/{project_id}/readiness/simulate")
def simulate_project_readiness(
    project_id: str,
    payload: SimulateReadinessRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project_or_404(db, project_id, current_user.id)

    sim_reqs = [RequirementRecord(**r) for r in (project.requirements or [])]
    sim_debt = copy.deepcopy(project.debt_items or [])
    resolved_set = set(payload.resolved_requirement_ids)

    for r in sim_reqs:
        if r.requirement_id in resolved_set:
            r.status = RequirementStatus.CONFIRMED
            r.semantic_verified = SemanticStatus.SUPPORTED

    for d in sim_debt:
        if d.get("requirement_id") in resolved_set:
            d["status"] = "resolved"

    result = compute_readiness(sim_reqs, sim_debt).model_dump(mode="json")
    return {
        "simulated": True,
        "resolved_requirement_ids": list(resolved_set),
        "readiness": result,
    }
