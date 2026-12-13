"""Tests for Improvement 2: Acceptance Criteria review, deterministic Scope-Creep Guard, GREEN-gated Sign-Off Pack, Outdated trigger, and PDF/MD exports."""

import json
import pytest
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1, EXAMPLE_REPLY_2
from app.services.signoff_pack import SIGN_OFF_DISCLAIMER, check_scope_creep


def _create_green_clothing_project(client) -> str:
    created = client.post(
        "/api/projects",
        json={
            "name": "Green Signoff Clothing Store",
            "client_name": "Riya",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    )
    assert created.status_code == 201
    proj = created.json()
    pid = proj["id"]
    assert proj["readiness_verdict"] == "RED"

    # Blocked on RED
    blocked_red = client.post(f"/api/projects/{pid}/signoff-pack", json={})
    assert blocked_red.status_code == 400
    assert "RED" in blocked_red.json()["error"]["message"]

    # Merge Reply 1 -> AMBER (77.5)
    p1 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_1}).json()
    a1 = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_1,
            "source_message_id": p1["source_message_id"],
            "accepted_diff_ids": [d["diff_id"] for d in p1["diff_items"]],
            "resolution_choices": {d["diff_id"]: "apply" for d in p1["diff_items"]},
        },
    )
    assert a1.status_code == 200
    assert a1.json()["readiness_verdict"] == "AMBER"

    # Still blocked on AMBER
    blocked_amber = client.post(f"/api/projects/{pid}/signoff-pack", json={})
    assert blocked_amber.status_code == 400
    assert "AMBER" in blocked_amber.json()["error"]["message"]

    # Merge Reply 2, then human approves initial quote-verified affirmative items -> GREEN (92.5)
    p2 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_2}).json()
    a2 = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_2,
            "source_message_id": p2["source_message_id"],
            "accepted_diff_ids": [d["diff_id"] for d in p2["diff_items"]],
            "resolution_choices": {d["diff_id"]: "apply" for d in p2["diff_items"]},
        },
    )
    assert a2.status_code == 200
    for r in a2.json()["requirements"]:
        if r["status"] == "pending_review" and r["substring_verified"] and r["semantic_verified"] == "supported":
            client.post(
                f"/api/projects/{pid}/approve",
                json={"action": "approve_requirement", "target_id": r["requirement_id"], "reason": "Human approved"},
            )
    final_proj = client.get(f"/api/projects/{pid}").json()
    assert final_proj["readiness_verdict"] == "GREEN"
    return pid


def test_deterministic_scope_creep_guard():
    reqs = [
        {
            "requirement_id": "REQ-001",
            "status": "confirmed",
            "statement": "Use Razorpay for online payment, budget Rs 60,000, 80 products, launch 15 January.",
            "evidence_quote": "use Razorpay",
        }
    ]
    # Grounded criterion passes cleanly
    flagged_ok, _, _ = check_scope_creep(
        "Customer can pay with Razorpay and sees an order confirmation.",
        source_quote="use Razorpay",
        approved_requirements=reqs,
    )
    assert flagged_ok is False

    # Unquoted payment gateway / amount / date / product count flagged!
    flagged_bad, reason, tokens = check_scope_creep(
        "Support Stripe billing for 500 products at Rs 15,000 by 30 March.",
        source_quote="use Razorpay",
        approved_requirements=reqs,
    )
    assert flagged_bad is True
    assert "Introduces a value the client did not state. Check before approving." in reason
    tok_low = " ".join(tokens).lower()
    assert "stripe" in tok_low
    assert "500 products" in tok_low
    assert "15,000" in tok_low


def test_green_gate_criteria_lifecycle_unapproved_excluded_and_outdated_trigger(client):
    pid = _create_green_clothing_project(client)

    # 1. Draft criteria in rule-based offline mode + verify backend copied quotes & status=suggested
    draft = client.post(f"/api/projects/{pid}/criteria/generate", json={"force_rule_only": True})
    assert draft.status_code == 200
    criteria = draft.json()["acceptance_criteria"]
    assert len(criteria) >= 3
    for c in criteria:
        assert c["status"] == "suggested"
        assert c["provenance"] == "AI-drafted"
        assert c["approved_by_human"] is False
        assert "source_quote" in c

    # 2. Add manual criterion ("You added") in rule-based mode WITH ungrounded gateway -> Scope-creep warning!
    manual = client.post(
        f"/api/projects/{pid}/criteria",
        json={"text": "Also enable Stripe webhooks with AWS S3 archival for 250 products."},
    )
    assert manual.status_code == 201
    m_item = manual.json()["item"]
    assert m_item["provenance"] == "You added"
    assert m_item["scope_creep_warning"] is True
    assert "Introduces a value the client did not state" in m_item["scope_creep_reason"]

    # 3. Approve first criterion, reject second, leave rest suggested; flagged criterion stays approvable too
    c0, c1 = criteria[0]["criterion_id"], criteria[1]["criterion_id"]
    client.patch(f"/api/projects/{pid}/criteria/{c0}", json={"action": "approve"})
    client.patch(f"/api/projects/{pid}/criteria/{c1}", json={"action": "reject"})

    # 4. Generate Sign-Off Pack on GREEN
    gen_pack = client.post(
        f"/api/projects/{pid}/signoff-pack",
        json={"client_name": "Riya Apparel", "manual_out_of_scope": ["Mobile native app deferred to Phase 2"]},
    )
    assert gen_pack.status_code == 201
    pack = gen_pack.json()["pack"]
    assert pack["pack_version"] == 1
    assert len(pack["content_hash"]) == 64
    pd = pack["pack_data"]
    assert pd["readiness_verdict"] == "GREEN"
    assert pd["disclaimer"] == SIGN_OFF_DISCLAIMER

    # Unapproved/rejected criteria MUST NEVER appear; confirmed reqs with no approved criteria get "No acceptance criteria yet"
    included_cids = {c["criterion_id"] for r in pd["confirmed_requirements"] for c in r["criteria"]}
    assert c0 in included_cids
    assert c1 not in included_cids
    if len(criteria) > 2:
        assert criteria[2]["criterion_id"] not in included_cids

    # Explicit out-of-scope includes manual "You added" item
    assert any(ex["provenance"] == "You added" and "Mobile native app" in ex["label"] for ex in pd["out_of_scope"])

    # 5. Export Markdown and PDF cleanly
    md_resp = client.get(f"/api/projects/{pid}/signoff-pack/export?format=md")
    assert md_resp.status_code == 200
    md_text = md_resp.text
    assert SIGN_OFF_DISCLAIMER in md_text
    assert "No acceptance criteria yet" in md_text
    assert "Mobile native app deferred to Phase 2" in md_text
    assert "Source Quote (" in md_text

    pdf_resp = client.get(f"/api/projects/{pid}/signoff-pack/export?format=pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"].startswith("application/pdf")
    assert pdf_resp.content.startswith(b"%PDF")

    # 6. Merge a new reply after generating pack -> marks pack Outdated and blocks export until regenerated!
    r3_text = "We also want Shopify theme export options."
    p3 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": r3_text}).json()
    client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": r3_text,
            "source_message_id": p3["source_message_id"],
            "accepted_diff_ids": [d["diff_id"] for d in p3["diff_items"]],
            "resolution_choices": {d["diff_id"]: "apply" for d in p3["diff_items"]},
        },
    )
    proj_after = client.get(f"/api/projects/{pid}").json()
    assert proj_after["pack_outdated"] is True

    exp_outdated = client.get(f"/api/projects/{pid}/signoff-pack/export?format=md")
    assert exp_outdated.status_code == 409
    assert "Outdated" in exp_outdated.json()["error"]["message"]

    # Regenerating pack succeeds with new pack_version=2 and clears outdated flag
    regen = client.post(f"/api/projects/{pid}/signoff-pack", json={})
    assert regen.status_code == 201
    assert regen.json()["pack"]["pack_version"] == 2
    assert regen.json()["project"]["pack_outdated"] is False
