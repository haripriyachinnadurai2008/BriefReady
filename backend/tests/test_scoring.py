"""Tests for Safe-to-Start deterministic scoring gate and required 40 -> 77.5 -> 92.5 regression."""

from app.rules.scoring_engine import compute_readiness, evaluate_readiness
from app.schemas.reply import ReplyDiffItem
from app.schemas.requirement import (
    PriorityLevel,
    ProvenanceType,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
)
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1, EXAMPLE_REPLY_2
from app.services.pipeline import run_analysis_pipeline
from app.services.question_generator import build_debt_items
from app.services.reply_merger import apply_diff_to_requirements, preview_reply_merge


def test_example_regression_40_to_77_5_to_92_5():
    """Verify exact progression: 40 RED -> 77.5 AMBER -> 92.5 GREEN with Hosting open."""
    # Step 1: Initial vague e-commerce message
    res0 = run_analysis_pipeline(EXAMPLE_ECOMMERCE_MESSAGE, category="Website")
    pillars0 = {p.key: p.value for p in res0.readiness.pillars}

    assert pillars0["scope_deliverables"] == 0.5
    assert pillars0["deadline_milestones"] == 0.5
    assert pillars0["content_assets"] == 0.0
    assert pillars0["technical_hosting"] == 0.5
    assert pillars0["budget_commercials"] == 0.5
    assert res0.readiness.overall_score == 40.0
    assert res0.readiness.verdict == "RED"

    # Step 2: Merge Reply 1
    reqs = res0.requirements
    debt = [d.model_dump(mode="json") for d in res0.debt_items]
    preview1 = preview_reply_merge(reqs, debt, EXAMPLE_REPLY_1, reply_number=1)
    diffs1 = [ReplyDiffItem(**d) for d in preview1["diff_items"]]
    reqs, _ = apply_diff_to_requirements(
        reqs,
        diffs1,
        [d.diff_id for d in diffs1 if not d.is_contradiction],
        {d.diff_id: "apply" for d in diffs1},
    )
    debt1 = [d.model_dump(mode="json") for d in build_debt_items(reqs)]
    readiness1 = evaluate_readiness(reqs, debt1)
    pillars1 = {p.key: p.value for p in readiness1.pillars}

    assert pillars1["scope_deliverables"] == 0.5
    assert pillars1["deadline_milestones"] == 1.0
    assert pillars1["content_assets"] == 1.0
    assert pillars1["technical_hosting"] == 0.5
    assert pillars1["budget_commercials"] == 1.0
    assert readiness1.overall_score == 77.5
    assert readiness1.verdict == "AMBER"

    # Step 3: Merge Reply 2 -> initial Msg 1 items stay at PENDING_REVIEW until human approval
    preview2 = preview_reply_merge(reqs, debt1, EXAMPLE_REPLY_2, reply_number=2)
    diffs2 = [ReplyDiffItem(**d) for d in preview2["diff_items"]]
    reqs, _ = apply_diff_to_requirements(
        reqs,
        diffs2,
        [d.diff_id for d in diffs2 if not d.is_contradiction],
        {d.diff_id: "apply" for d in diffs2},
    )
    assert any(r.status == RequirementStatus.PENDING_REVIEW for r in reqs)

    # Human approves the quote-verified affirmative items from Message 1
    for r in reqs:
        if r.status == RequirementStatus.PENDING_REVIEW and r.substring_verified and r.semantic_verified == SemanticStatus.SUPPORTED:
            r.status = RequirementStatus.CONFIRMED
            r.approved_by_human = True

    debt2 = [d.model_dump(mode="json") for d in build_debt_items(reqs)]
    readiness2 = evaluate_readiness(reqs, debt2)
    pillars2 = {p.key: p.value for p in readiness2.pillars}

    assert pillars2["scope_deliverables"] == 1.0
    assert pillars2["deadline_milestones"] == 1.0
    assert pillars2["content_assets"] == 1.0
    assert pillars2["technical_hosting"] == 0.5
    assert pillars2["budget_commercials"] == 1.0
    assert readiness2.overall_score == 92.5
    assert readiness2.verdict == "GREEN"

    # Hosting stays open as an Important item
    hosting_reqs = [r for r in reqs if r.slot_key == "hosting_deployment"]
    assert len(hosting_reqs) == 1
    assert hosting_reqs[0].status == RequirementStatus.MISSING
    assert hosting_reqs[0].priority == PriorityLevel.IMPORTANT


def test_missing_critical_item_blocks_green_even_above_80():
    """A high score (>= 80) must NEVER override a missing critical item."""
    reqs = [
        RequirementRecord(
            requirement_id="REQ-001",
            category=RequirementCategory.DELIVERABLES,
            slot_key="core_deliverable",
            title="Core Deliverable",
            statement="Build web app",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
            is_critical=True,
        ),
        RequirementRecord(
            requirement_id="REQ-002",
            category=RequirementCategory.DEADLINE,
            slot_key="target_deadline",
            title="Deadline",
            statement="Launch 15 Jan",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
            is_critical=True,
        ),
        RequirementRecord(
            requirement_id="REQ-003",
            category=RequirementCategory.CONTENT_ASSETS,
            slot_key="content_assets",
            title="Content",
            statement="80 products ready",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
        ),
        RequirementRecord(
            requirement_id="REQ-004",
            category=RequirementCategory.TECHNICAL_REQUIREMENTS,
            slot_key="technical_requirements",
            title="Tech",
            statement="Razorpay",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
        ),
        RequirementRecord(
            requirement_id="REQ-005",
            category=RequirementCategory.BUDGET,
            slot_key="budget",
            title="Budget",
            statement="Budget missing",
            status=RequirementStatus.MISSING,
            provenance=ProvenanceType.TO_BE_CONFIRMED,
            is_critical=True,
        ),
    ]
    res = evaluate_readiness(reqs)
    assert res.overall_score == 90.0  # 30 + 25 + 20 + 15 + 0
    assert res.verdict == "RED"
    assert "Budget" in res.missing_critical_items


def test_high_risk_contradiction_forces_red():
    """Open contradiction forces RED regardless of score."""
    reqs = [
        RequirementRecord(
            requirement_id="REQ-001",
            category=RequirementCategory.DELIVERABLES,
            slot_key="core_deliverable",
            title="Core Deliverable",
            statement="Build website",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
            is_critical=True,
        ),
        RequirementRecord(
            requirement_id="REQ-002",
            category=RequirementCategory.DEADLINE,
            slot_key="target_deadline",
            title="Deadline",
            statement="15 Jan",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
            is_critical=True,
        ),
        RequirementRecord(
            requirement_id="REQ-003",
            category=RequirementCategory.BUDGET,
            slot_key="budget",
            title="Budget",
            statement="Rs 60,000",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
            is_critical=True,
        ),
        RequirementRecord(
            requirement_id="REQ-004",
            category=RequirementCategory.CONTENT_ASSETS,
            slot_key="content_assets",
            title="Content",
            statement="Photos ready",
            status=RequirementStatus.CONFIRMED,
            provenance=ProvenanceType.CLIENT_SAID,
        ),
        RequirementRecord(
            requirement_id="REQ-005",
            category=RequirementCategory.TECHNICAL_REQUIREMENTS,
            slot_key="technical_requirements",
            title="Online Payment",
            statement="Enable online payment",
            status=RequirementStatus.PENDING_REVIEW,
            provenance=ProvenanceType.CLIENT_SAID,
            semantic_verified=SemanticStatus.CONTRADICTED,
            risk_level=RiskLevel.HIGH,
        ),
    ]
    res = evaluate_readiness(reqs)
    assert res.overall_score >= 80.0
    assert res.verdict == "RED"
    assert len(res.open_contradictions) == 1


def test_compute_readiness_pure_function_40_red_77_5_amber_92_5_green():
    """Explicit unit test for pure compute_readiness(requirements) across 40 RED -> 77.5 AMBER -> 92.5 GREEN."""
    from app.schemas.requirement import RequirementStatus

    res0 = run_analysis_pipeline(EXAMPLE_ECOMMERCE_MESSAGE, category="Website")
    r0 = compute_readiness(res0.requirements)
    assert r0.overall_score == 40.0
    assert r0.verdict == "RED"

    # After reply 1 -> 77.5 AMBER
    preview1 = preview_reply_merge(res0.requirements, [d.model_dump(mode="json") for d in res0.debt_items], EXAMPLE_REPLY_1, reply_number=1)
    diffs1 = [ReplyDiffItem(**d) for d in preview1["diff_items"]]
    reqs1, _ = apply_diff_to_requirements(
        res0.requirements,
        diffs1,
        [d.diff_id for d in diffs1 if not d.is_contradiction],
        {d.diff_id: "apply" for d in diffs1},
    )
    r1 = compute_readiness(reqs1)
    assert r1.overall_score == 77.5
    assert r1.verdict == "AMBER"

    # After reply 2 + human approval of quote-verified pending items from initial message -> 92.5 GREEN
    preview2 = preview_reply_merge(reqs1, [d.model_dump(mode="json") for d in build_debt_items(reqs1)], EXAMPLE_REPLY_2, reply_number=2)
    diffs2 = [ReplyDiffItem(**d) for d in preview2["diff_items"]]
    reqs2, _ = apply_diff_to_requirements(
        reqs1,
        diffs2,
        [d.diff_id for d in diffs2 if not d.is_contradiction],
        {d.diff_id: "apply" for d in diffs2},
    )
    for r in reqs2:
        if r.status == RequirementStatus.PENDING_REVIEW and r.substring_verified and r.semantic_verified == SemanticStatus.SUPPORTED:
            r.status = RequirementStatus.CONFIRMED
            r.approved_by_human = True
    r2 = compute_readiness(reqs2)
    assert r2.overall_score == 92.5
    assert r2.verdict == "GREEN"
    assert any(r.status == RequirementStatus.MISSING for r in reqs2)
