"""Project Brief builder: constructs the 15-section editable brief with provenance & visual status distinction."""

from typing import Dict, List

from app.schemas.project import BriefDocument, BriefSection, BriefSectionItem
from app.schemas.requirement import (
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    SuggestionRecord,
)


def _req_to_brief_item(req: RequirementRecord) -> BriefSectionItem:
    if req.status == RequirementStatus.CONFIRMED:
        item_status = "confirmed"
    else:
        item_status = "unresolved"
    return BriefSectionItem(
        id=req.requirement_id,
        text=f"{req.title}: {req.statement}",
        status=item_status,
        provenance=req.provenance.value,
        evidence_quote=req.evidence_quote,
        source_message_id=req.source_message_id,
        source_sender=req.source_sender,
        source_timestamp=req.source_timestamp,
    )


def build_brief_document(
    project_name: str,
    category: str,
    requirements: List[RequirementRecord],
    suggestions: List[SuggestionRecord],
    questions: List[QuestionItem],
    existing_brief: Dict | None = None,
) -> Dict:
    """Build or refresh the 15-section BriefDocument while preserving manual section summaries."""
    prev = existing_brief or {}

    def prev_summary(key: str, default: str) -> str:
        sec = prev.get(key)
        if isinstance(sec, dict) and sec.get("summary"):
            return sec["summary"]
        return default

    by_cat: Dict[RequirementCategory, List[RequirementRecord]] = {}
    for req in requirements:
        by_cat.setdefault(req.category, []).append(req)

    confirmed_reqs = [r for r in requirements if r.status == RequirementStatus.CONFIRMED]
    unresolved_reqs = [r for r in requirements if r.status != RequirementStatus.CONFIRMED]
    approved_suggestions = [s for s in suggestions if s.status == "approved"]
    pending_suggestions = [s for s in suggestions if s.status == "suggested"]
    open_qs = [q for q in questions if q.status in ("open", "sent")]

    def items_for(cats: List[RequirementCategory], only_confirmed: bool = False) -> List[BriefSectionItem]:
        out: List[BriefSectionItem] = []
        for c in cats:
            for r in by_cat.get(c, []):
                if only_confirmed and r.status != RequirementStatus.CONFIRMED:
                    continue
                out.append(_req_to_brief_item(r))
        return out

    overview_items = items_for([RequirementCategory.PROJECT_OVERVIEW])
    deliv_items = items_for([RequirementCategory.DELIVERABLES])
    feature_items = items_for([RequirementCategory.SCOPE_FEATURES])
    for sug in approved_suggestions:
        if sug.category == RequirementCategory.SCOPE_FEATURES:
            feature_items.append(
                BriefSectionItem(
                    id=sug.id,
                    text=f"{sug.title}: {sug.statement}",
                    status="suggested",
                    provenance="approved_suggestion",
                )
            )

    pages_items = items_for([RequirementCategory.PAGES_SCREENS])
    tech_items = items_for([RequirementCategory.TECHNICAL_REQUIREMENTS, RequirementCategory.HOSTING_DEPLOYMENT])
    deadline_items = items_for([RequirementCategory.DEADLINE, RequirementCategory.MILESTONES])
    budget_items = items_for([RequirementCategory.BUDGET])
    content_items = items_for([RequirementCategory.CONTENT_ASSETS])

    client_resp = [
        BriefSectionItem(
            id=f"CR-{idx+1}",
            text=item.text,
            status=item.status,
            provenance=item.provenance,
            evidence_quote=item.evidence_quote,
            source_message_id=item.source_message_id,
        )
        for idx, item in enumerate(content_items)
    ]
    if not any(i.status == "confirmed" for i in client_resp):
        client_resp.append(
            BriefSectionItem(
                id="CR-PENDING",
                text="Provide final brand assets, copy, and product/content materials on agreed schedule.",
                status="unresolved",
                provenance="to_be_confirmed",
            )
        )

    dev_resp = [
        BriefSectionItem(
            id="DR-1",
            text=f"Design, build, and QA the agreed {category.lower()} deliverables against verified scope.",
            status="developer_note",
            provenance="you_added",
        ),
        BriefSectionItem(
            id="DR-2",
            text="Flag scope changes via Reply Merge before committing to delivery dates.",
            status="developer_note",
            provenance="you_added",
        ),
    ]

    missing_items = [
        BriefSectionItem(
            id=r.requirement_id,
            text=f"[{r.status.value.upper()}] {r.title}: {r.statement}",
            status="unresolved",
            provenance=r.provenance.value,
            evidence_quote=r.evidence_quote,
            source_message_id=r.source_message_id,
        )
        for r in unresolved_reqs
    ]

    assumption_items = [
        BriefSectionItem(
            id=s.id,
            text=f"{s.title}: {s.statement}",
            status="suggested",
            provenance=s.provenance.value,
        )
        for s in (approved_suggestions + pending_suggestions)
    ]

    acceptance_items = [
        BriefSectionItem(
            id=f"AC-{idx+1}",
            text=f"Verified requirement {r.requirement_id} ({r.title}) passes QA review.",
            status="confirmed",
            provenance=r.provenance.value,
            evidence_quote=r.evidence_quote,
            source_message_id=r.source_message_id,
        )
        for idx, r in enumerate(confirmed_reqs[:6])
    ]

    question_items = [
        BriefSectionItem(
            id=q.id,
            text=f"[{q.priority.value.upper()}] {q.question}",
            status="unresolved",
            provenance="to_be_confirmed",
        )
        for q in open_qs
    ]

    doc = BriefDocument(
        project_overview=BriefSection(
            key="project_overview",
            title="Project Overview",
            summary=prev_summary("project_overview", f"Verified project brief for {project_name} ({category})."),
            items=overview_items,
        ),
        objectives=BriefSection(
            key="objectives",
            title="Objectives",
            summary=prev_summary("objectives", "Deliver a verified, scope-aligned build with zero unapproved assumptions."),
            items=overview_items[:2],
        ),
        confirmed_scope=BriefSection(
            key="confirmed_scope",
            title="Confirmed Scope",
            summary=prev_summary("confirmed_scope", f"{len(confirmed_reqs)} requirement(s) passed Quote + Meaning verification."),
            items=[_req_to_brief_item(r) for r in confirmed_reqs],
        ),
        deliverables=BriefSection(
            key="deliverables",
            title="Deliverables",
            summary=prev_summary("deliverables", "Primary build deliverables."),
            items=deliv_items,
        ),
        features=BriefSection(
            key="features",
            title="Features",
            summary=prev_summary("features", "Requested and approved functional capabilities."),
            items=feature_items,
        ),
        pages_screens=BriefSection(
            key="pages_screens",
            title="Pages/Screens",
            summary=prev_summary("pages_screens", "Visual direction, design references, and screen scope."),
            items=pages_items,
        ),
        technical_requirements=BriefSection(
            key="technical_requirements",
            title="Technical Requirements",
            summary=prev_summary("technical_requirements", "Integrations, payment gateways, and hosting."),
            items=tech_items,
        ),
        deadline_and_milestones=BriefSection(
            key="deadline_and_milestones",
            title="Deadline and Milestones",
            summary=prev_summary("deadline_and_milestones", "Schedule targets and delivery milestones."),
            items=deadline_items,
        ),
        budget=BriefSection(
            key="budget",
            title="Budget",
            summary=prev_summary("budget", "Commercial ceiling and budget alignment."),
            items=budget_items,
        ),
        client_responsibilities=BriefSection(
            key="client_responsibilities",
            title="Client Responsibilities",
            summary=prev_summary("client_responsibilities", "Content, product data, and timely review approvals."),
            items=client_resp,
        ),
        developer_responsibilities=BriefSection(
            key="developer_responsibilities",
            title="Developer Responsibilities",
            summary=prev_summary("developer_responsibilities", "Implementation, testing, and deployment within confirmed scope."),
            items=dev_resp,
        ),
        missing_information=BriefSection(
            key="missing_information",
            title="Missing Information",
            summary=prev_summary("missing_information", f"{len(unresolved_reqs)} item(s) missing, unclear, or pending review."),
            items=missing_items,
        ),
        assumptions=BriefSection(
            key="assumptions",
            title="Assumptions",
            summary=prev_summary("assumptions", "AI suggestions and assumptions kept separate from client promises."),
            items=assumption_items,
        ),
        acceptance_criteria=BriefSection(
            key="acceptance_criteria",
            title="Acceptance Criteria",
            summary=prev_summary("acceptance_criteria", "Criteria derived strictly from confirmed requirements."),
            items=acceptance_items,
        ),
        open_questions=BriefSection(
            key="open_questions",
            title="Open Questions",
            summary=prev_summary("open_questions", f"{len(open_qs)} open clarification question(s) for client."),
            items=question_items,
        ),
    )
    return doc.model_dump(mode="json")
