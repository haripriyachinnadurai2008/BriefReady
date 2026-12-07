"""Tests for Reply Merge contradiction detection and separate char_span sources."""

from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1
from app.services.pipeline import run_analysis_pipeline
from app.services.reply_merger import apply_diff_to_requirements, preview_reply_merge
from app.schemas.reply import ReplyDiffItem


def test_reply_merge_detects_contradiction_on_confirmed_budget():
    """When a client reply changes an already-Confirmed budget, flag contradiction and never silently overwrite."""
    base = run_analysis_pipeline(EXAMPLE_ECOMMERCE_MESSAGE)
    reqs = base.requirements
    debt = [d.model_dump(mode="json") for d in base.debt_items]

    # Apply Reply 1 to confirm Budget = Rs 60,000 and Deadline = 15 January
    p1 = preview_reply_merge(reqs, debt, EXAMPLE_REPLY_1, reply_number=1)
    d1 = [ReplyDiffItem(**d) for d in p1["diff_items"]]
    reqs, _ = apply_diff_to_requirements(
        reqs, d1, [x.diff_id for x in d1], {x.diff_id: "apply" for x in d1}
    )

    # Reply 2 changes budget to Rs 35,000 -> must flag contradiction!
    p2 = preview_reply_merge(reqs, debt, "Actually our budget is Rs 35,000.", reply_number=2)
    assert p2["contradictions_detected"] >= 1
    budget_diffs = [d for d in p2["diff_items"] if d["slot_key"] == "budget"]
    assert len(budget_diffs) == 1
    assert budget_diffs[0]["is_contradiction"] is True
    assert budget_diffs[0]["change_type"] == "contradiction"
    assert budget_diffs[0]["requires_human_review"] is True


def test_reply_char_span_refers_to_own_reply_message():
    """Each reply's char_span must index into its own source_message_id text."""
    base = run_analysis_pipeline(EXAMPLE_ECOMMERCE_MESSAGE)
    p1 = preview_reply_merge(base.requirements, [], EXAMPLE_REPLY_1, reply_number=1)
    budget_diff = next(d for d in p1["diff_items"] if d["slot_key"] == "budget")
    assert budget_diff["source_message_id"].startswith("REPLY-001")
    span = budget_diff["char_span"]
    assert span is not None
    sliced = p1["cleaned_reply"][span[0] : span[1]]
    assert "60,000" in sliced
