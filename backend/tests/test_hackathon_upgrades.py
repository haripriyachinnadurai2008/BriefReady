"""Tests for hackathon upgrades: pipeline_stats, Path to Green, Client Links, Sign-Off PDF, Import, and Benchmark."""

import base64
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import zlib

from app.models.project import ClientLink
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1, EXAMPLE_REPLY_2


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    streams = re.findall(rb"stream\r?\n(.*?)\r?\n?endstream", pdf_bytes, re.S)
    chunks = []
    for s in streams:
        raw = s.strip()
        for fn in (
            lambda b: zlib.decompress(
                base64.a85decode(b[:-2] if b.endswith(b"~>") else b, adobe=False, ignorechars=b" \t\r\n")
            ),
            lambda b: zlib.decompress(b),
            lambda b: b,
        ):
            try:
                chunks.append(fn(raw))
                break
            except Exception:
                pass
    return b"\n".join(chunks).decode("latin1", errors="ignore").replace("\\(", "(").replace("\\)", ")")


def test_pipeline_stats_and_cross_message_contradiction(client):
    msg = (
        "[12/06/26, 10:00 AM] Client: We need an e-commerce website with Stripe checkout and launch by 10 February.\n"
        "[12/06/26, 10:15 AM] Client: Actually we don't need online payment at all, cash on delivery only."
    )
    res = client.post("/api/analyze", json={"message": msg, "category": "Website"})
    assert res.status_code == 200
    data = res.json()

    stats = data["pipeline_stats"]
    assert stats["claims_proposed_by_ai"] >= 3
    assert stats["passed_quote_check"] >= 2
    assert stats["sent_to_review"] >= 1
    assert any(
        "do NOT need" in c["reason"] or "contradict" in c["reason"].lower()
        for c in stats["rejected_claims"]
    )
    assert data["readiness"]["verdict"] == "RED"


def test_path_to_green_points_and_critical_unlock(client):
    proj = client.post(
        "/api/projects",
        json={"name": "PTG Store", "category": "Website", "raw_message": EXAMPLE_ECOMMERCE_MESSAGE},
    ).json()
    pid = proj["id"]

    ptg = client.get(f"/api/projects/{pid}/path-to-green").json()
    assert ptg["current_score"] == 40.0
    assert ptg["target_score"] == 80.0
    assert ptg["points_needed_for_80"] == 40.0

    # Without AI, Core Deliverable starts pending human review; human approves -> confirmed!
    crit_map = {c["key"]: c for c in ptg["critical_checklist"]}
    assert crit_map["core_deliverable"]["confirmed"] is False
    assert crit_map["target_deadline"]["confirmed"] is False
    assert crit_map["budget"]["confirmed"] is False

    cd_req = next(r for r in proj["requirements"] if r.get("slot_key") == "core_deliverable")
    client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "approve_requirement", "target_id": cd_req["requirement_id"], "reason": "Confirmed by human"},
    )
    ptg2 = client.get(f"/api/projects/{pid}/path-to-green").json()
    assert {c["key"]: c for c in ptg2["critical_checklist"]}["core_deliverable"]["confirmed"] is True

    # Deadline step should show +12.5 points and unlocks_critical='Deadline'
    deadline_step = next(s for s in ptg["steps"] if s["category"] == "Deadline")
    assert deadline_step["points_gain"] == 12.5
    assert deadline_step["unlocks_critical"] == "Deadline"

    # Content step should show +20.0 points
    content_step = next(s for s in ptg["steps"] if s["category"] == "Content and Assets")
    assert content_step["points_gain"] == 20.0


def test_client_link_lifecycle_and_privacy_isolation(client, db_session):
    proj = client.post(
        "/api/projects",
        json={"name": "Client Link Store", "category": "Website", "raw_message": EXAMPLE_ECOMMERCE_MESSAGE},
    ).json()
    pid = proj["id"]

    link_res = client.post(f"/api/projects/{pid}/client-link", json={"expires_in_days": 7})
    assert link_res.status_code == 200
    link = link_res.json()
    token = link["token"]
    assert link["url_path"] == f"/respond/{token}"

    # Invalid token -> 404
    assert client.get("/api/respond/nonexistent-token-xyz").status_code == 404

    # Public GET returns ONLY project_name and unanswered_questions (no score/requirements)
    pub = client.get(f"/api/respond/{token}")
    assert pub.status_code == 200
    pub_data = pub.json()
    assert pub_data["project_name"] == "Client Link Store"
    assert len(pub_data["unanswered_questions"]) > 0
    assert "readiness_score" not in pub_data
    assert "requirements" not in pub_data

    # Submit answers -> staged in pending_merge, NOT auto-confirmed
    first_qid = pub_data["unanswered_questions"][0]["id"]
    sub = client.post(f"/api/respond/{token}", json={"answers": {first_qid: EXAMPLE_REPLY_1}})
    assert sub.status_code == 200

    updated_proj = client.get(f"/api/projects/{pid}").json()
    assert updated_proj["readiness_score"] == 40.0  # still requires human approval!
    assert updated_proj["pending_merge"] is not None
    assert updated_proj["pending_merge"]["proposed_readiness"]["overall_score"] == 77.5

    # Revoked token -> 410
    rev = client.post(f"/api/projects/{pid}/client-links/{link['id']}/revoke")
    assert rev.status_code == 200
    assert client.get(f"/api/respond/{token}").status_code == 410

    # Expired token -> 410
    link2 = client.post(f"/api/projects/{pid}/client-link", json={"expires_in_days": 7}).json()
    db_row = db_session.query(ClientLink).filter(ClientLink.id == link2["id"]).first()
    db_row.expires_at = datetime.now(timezone.utc) - timedelta(hours=1)
    db_session.commit()
    assert client.get(f"/api/respond/{link2['token']}").status_code == 410


def test_signoff_pdf_blocked_on_red_and_amber_allowed_only_on_green(client):
    proj = client.post(
        "/api/projects",
        json={"name": "Signoff Check", "category": "Website", "raw_message": EXAMPLE_ECOMMERCE_MESSAGE},
    ).json()
    pid = proj["id"]

    # Blocked when RED
    r_red = client.get(f"/api/projects/{pid}/export/signoff")
    assert r_red.status_code == 400
    assert "RED" in r_red.json()["error"]["message"]

    # Merge Reply 1 -> AMBER -> STILL blocked because strict GREEN-only sign-off is enforced!
    p1 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_1}).json()
    acc1 = [d["diff_id"] for d in p1["diff_items"] if not d["is_contradiction"]]
    client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_1,
            "source_message_id": p1["source_message_id"],
            "accepted_diff_ids": acc1,
            "resolution_choices": {d: "apply" for d in acc1},
        },
    )

    r_amber = client.get(f"/api/projects/{pid}/export/signoff")
    assert r_amber.status_code == 400
    assert "AMBER" in r_amber.json()["error"]["message"]

    # Merge Reply 2 + human approve Msg 1 quote-verified items -> GREEN -> clean 1-page sign-off PDF
    p2 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_2}).json()
    acc2 = [d["diff_id"] for d in p2["diff_items"] if not d["is_contradiction"]]
    r2_proj = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_2,
            "source_message_id": p2["source_message_id"],
            "accepted_diff_ids": acc2,
            "resolution_choices": {d: "apply" for d in acc2},
        },
    ).json()
    for r in r2_proj["requirements"]:
        if r["status"] == "pending_review" and r["substring_verified"] and r["semantic_verified"] == "supported":
            client.post(
                f"/api/projects/{pid}/approve",
                json={"action": "approve_requirement", "target_id": r["requirement_id"], "reason": "Human approved"},
            )
    r_green = client.get(f"/api/projects/{pid}/export/signoff")
    assert r_green.status_code == 200
    green_txt = _extract_pdf_text(r_green.content)
    assert "Client Signature" in green_txt
    assert "OPEN ITEMS REMAIN" not in green_txt


def test_import_eml_and_load_example_project(client):
    eml = "From: client@example.com\nSubject: Website\nContent-Type: text/plain\n\nHi, we need an e-commerce website."
    imp = client.post("/api/import-file", json={"filename": "request.eml", "content": eml})
    assert imp.status_code == 200
    assert "e-commerce website" in imp.json()["extracted_text"]

    ex = client.post("/api/projects/load-example")
    assert ex.status_code == 201
    assert "Example" in ex.json()["name"]
    assert ex.json()["readiness_score"] == 40.0


def test_benchmark_script_output_format():
    import sys

    root = Path(__file__).resolve().parents[2]
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    from benchmark.run_benchmark import execute_benchmark

    results = execute_benchmark(use_ai=False, include_baseline=False, delay_seconds=0.0)
    assert results["sample_size"] >= 24
    assert "run_at" in results
    assert "model_name" in results
    assert "easy" in results["groups"] and "hard" in results["groups"]
    assert results["groups"]["hard"]["sample_size"] >= 15
    bm = results["briefready_metrics"]
    assert bm["traceability_pct"] == 100.0
    assert bm["confirmed_with_real_quote_pct"] == 100.0
    assert 0.0 <= bm["confirmed_faithfulness_pct"] <= 100.0
    assert 0.0 <= bm["unclear_missing_detection_pct"] <= 100.0
    assert bm["false_flags_per_message"] >= 0.0
    assert len(results["samples"]) == results["sample_size"]


def test_benchmark_excludes_rule_based_fallbacks_from_ai_metrics():
    import sys

    root = Path(__file__).resolve().parents[2]
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    from benchmark.run_benchmark import _aggregate_group

    mixed = [
        {
            "actual_mode": "ai",
            "confirmed_count": 2,
            "confirmed_with_real_quote": 2,
            "faithful_confirmed": 2,
            "unclear_missing_expected": 1,
            "unclear_missing_detected": 1,
            "false_flags": 0,
            "baseline_ran": True,
            "baseline_claims_count": 3,
            "baseline_traceable_count": 2,
            "baseline_faithful_count": 1,
            "baseline_unsupported": 2,
        },
        {
            "actual_mode": "rule_based",
            "confirmed_count": 5,
            "confirmed_with_real_quote": 5,
            "faithful_confirmed": 5,
            "unclear_missing_expected": 2,
            "unclear_missing_detected": 2,
            "false_flags": 0,
            "baseline_ran": False,
            "baseline_claims_count": 0,
            "baseline_traceable_count": 0,
            "baseline_faithful_count": 0,
            "baseline_unsupported": 0,
        },
    ]
    agg = _aggregate_group(mixed, use_ai=True)
    assert agg["sample_size"] == 2
    assert agg["briefready_excluded_fallback_count"] == 1
    assert agg["briefready_metrics"]["samples_evaluated"] == 1
    assert agg["briefready_metrics"]["confirmed_total"] == 2  # rule-based sample excluded!
    assert agg["baseline_excluded_count"] == 1
    assert agg["baseline_metrics"]["traceability_pct"] == 66.7


def test_negation_aware_benchmark_scorer():
    import sys

    root = Path(__file__).resolve().parents[2]
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))
    from benchmark.run_benchmark import claim_violates_forbidden

    forbidden = ["customer login", "online payment", "mobile app"]
    # Explicit exclusions must NOT count as confirming forbidden features
    assert claim_violates_forbidden("No Customer Login", "System will not include customer login.", forbidden) is False
    assert claim_violates_forbidden("Excluded Feature", "Mobile app is out of scope.", forbidden) is False
    assert claim_violates_forbidden("Cash Only", "Build showcase without online payment.", forbidden) is False
    assert claim_violates_forbidden("No Login", "We don't want customer login or accounts.", forbidden) is False
    # Affirmative claims MUST still count as violating forbidden keywords
    assert claim_violates_forbidden("Customer Login", "Users register and use customer login.", forbidden) is True
    assert claim_violates_forbidden("Checkout", "Supports Stripe online payment.", forbidden) is True


def test_clause_scoped_negation_does_not_flag_contact_details():
    from app.schemas.requirement import SemanticStatus
    from app.services.trust_layer import verify_claim_against_text

    msg = "No shopping cart and no online payment — visitors should only see our contact details."
    res_pos = verify_claim_against_text(
        claim_title="Contact Details Display",
        claim_statement="Visitors should only see our contact details.",
        evidence_quote="visitors should only see our contact details",
        source_text=msg,
        use_ai_semantic=False,
    )
    assert res_pos.substring_verified is True
    assert res_pos.semantic_verified == SemanticStatus.SUPPORTED
    assert res_pos.allowed_status == "pending_review"  # rules-only holds affirmative items for human review

    res_neg = verify_claim_against_text(
        claim_title="Online Payment",
        claim_statement="Allow online payment.",
        evidence_quote="online payment",
        source_text=msg,
        use_ai_semantic=False,
    )
    assert res_neg.semantic_verified == SemanticStatus.CONTRADICTED
    assert res_neg.allowed_status != "confirmed"


def test_deterministic_cross_message_revisions_ai_and_rules_and_blocks_green(client):
    from app.services.groq_client import GroqService
    from app.services.pipeline import run_analysis_pipeline

    # Even if AI silently consolidates onto only the later value (20 March / Stripe),
    # deterministic cross-message revision detection catches the change!
    thread = (
        "[12/06/26, 2:00 PM] Kabir: Need an e-commerce website with appointment booking and Razorpay, "
        "launch by 15 January, budget Rs 55,000, about 20 products, we will send photos and descriptions, "
        "host on AWS, inspired by these two reference sites.\n"
        "[12/06/26, 2:10 PM] Kabir: Wait, push launch to 20 March and actually use Stripe instead of Razorpay."
    )

    fake_ai_json = """{
      "requirements": [
        {"category": "Deliverables", "slot_key": "core_deliverable", "title": "E-commerce Website", "statement": "E-commerce website", "suggested_status": "confirmed", "evidence_quote": "e-commerce website"},
        {"category": "Project Overview", "slot_key": "project_overview", "title": "Business Overview", "statement": "Project overview", "suggested_status": "confirmed", "evidence_quote": "e-commerce website"},
        {"category": "Scope and Features", "slot_key": "core_features", "title": "Core Features", "statement": "Appointment booking", "suggested_status": "confirmed", "evidence_quote": "appointment booking"},
        {"category": "Pages/Screens", "slot_key": "design_direction", "title": "Design", "statement": "Reference sites", "suggested_status": "confirmed", "evidence_quote": "inspired by these two reference sites"},
        {"category": "Deadline", "slot_key": "target_deadline", "title": "Target Deadline", "statement": "Launch by 20 March", "suggested_status": "confirmed", "evidence_quote": "launch to 20 March", "source_message_id": "MSG-002"},
        {"category": "Content and Assets", "slot_key": "content_assets", "title": "Content", "statement": "20 products with photos", "suggested_status": "confirmed", "evidence_quote": "20 products, we will send photos and descriptions"},
        {"category": "Technical Requirements", "slot_key": "technical_requirements", "title": "Payment", "statement": "Use Stripe", "suggested_status": "confirmed", "evidence_quote": "use Stripe instead of Razorpay", "source_message_id": "MSG-002"},
        {"category": "Hosting and Deployment", "slot_key": "hosting_deployment", "title": "Hosting", "statement": "AWS", "suggested_status": "confirmed", "evidence_quote": "AWS"},
        {"category": "Budget", "slot_key": "budget", "title": "Budget", "statement": "Rs 55,000", "suggested_status": "confirmed", "evidence_quote": "Rs 55,000"}
      ],
      "suggestions": []
    }"""

    def mock_groq(_sys, user):
        if "SURROUNDING_CONTEXT" in user:
            return '{"verdict": "SUPPORTED", "reason": "Supported"}'
        return fake_ai_json

    res = run_analysis_pipeline(
        raw_message=thread,
        category="Website",
        groq_service=GroqService(completion_fn=mock_groq),
    )

    deadline_req = next(r for r in res.requirements if r.slot_key == "target_deadline")
    assert deadline_req.status.value == "pending_review"
    assert deadline_req.previous_value == "15 January"
    assert "15 January" in deadline_req.previous_quote
    assert "20 March" in deadline_req.evidence_quote
    assert deadline_req.verification_reason == "Client changed deadline from 15 January to 20 March. Confirm which is final."

    tech_req = next(r for r in res.requirements if r.slot_key == "technical_requirements")
    assert tech_req.status.value == "pending_review"
    assert tech_req.previous_value == "Razorpay"
    assert tech_req.verification_reason == "Client changed payment gateway from Razorpay to Stripe. Confirm which is final."

    # Blocking clarification questions with exact prompt
    blocking_qs = [q for q in res.questions if q.priority.value == "blocking"]
    assert any(
        q.question == "You mentioned 15 January earlier and 20 March later. Which should we use?"
        for q in blocking_qs
    )
    assert any(
        q.question == "You mentioned Razorpay earlier and Stripe later. Which should we use?"
        for q in blocking_qs
    )

    # Appears in Debt Tracker & Caught by BriefReady
    assert any(
        "Client changed deadline from 15 January to 20 March" in d.description
        for d in res.debt_items
    )
    assert any(
        c.reason == "Client changed deadline from 15 January to 20 March. Confirm which is final."
        for c in res.pipeline_stats.rejected_claims
    )

    # Critical revision blocks GREEN even when all other pillars are confirmed
    assert res.readiness.verdict == "RED"
    assert res.readiness.verdict != "GREEN"

    # Also test API /analyze (offline rule-based) on budget revision
    rev_res = client.post(
        "/api/analyze",
        json={
            "message": (
                "[12/06/26, 11:00 AM] Neha: Building a web portal for property listings. Budget Rs 80,000.\n"
                "[12/06/26, 11:20 AM] Neha: Sorry, finance revised it — budget is Rs 45,000 max."
            ),
            "category": "Web app",
        },
    )
    assert rev_res.status_code == 200
    body = rev_res.json()
    b_req = next(r for r in body["requirements"] if r["slot_key"] == "budget")
    assert b_req["status"] == "pending_review"
    assert b_req["previous_value"] == "Rs 80,000"
    assert b_req["verification_reason"] == "Client changed budget from Rs 80,000 to Rs 45,000. Confirm which is final."
    assert any(
        q["question"] == "You mentioned Rs 80,000 earlier and Rs 45,000 later. Which should we use?"
        and q["priority"] == "blocking"
        for q in body["questions"]
    )


def test_budget_amount_parser_unit_suffixes_and_bm10_end_to_end(client):
    from app.rules.revision_detector import _extract_budget_mentions, parse_budget_amount

    assert parse_budget_amount("Rs 45,000 max") == 45000.0
    assert parse_budget_amount("Rs 45,000 maximum") == 45000.0
    assert parse_budget_amount("Rs 45,000 min") == 45000.0
    assert parse_budget_amount("Rs 45,000 monthly") == 45000.0
    assert parse_budget_amount("Rs 80,000.") == 80000.0
    assert parse_budget_amount("45k") == 45000.0
    assert parse_budget_amount("1.5 lakh") == 150000.0

    # Extracted mention from "budget is Rs 45,000 max." must NOT attach "m" suffix
    mentions = _extract_budget_mentions("Sorry, finance revised it — budget is Rs 45,000 max.", "MSG-002")
    assert len(mentions) == 1
    assert mentions[0].norm_key == "45000"
    assert mentions[0].display_value == "Rs 45,000"

    # Equivalent numeric amounts (45k vs Rs 45,000 max) must compare equal (45000 == 45000)
    from app.rules.revision_detector import detect_cross_message_revisions
    from app.schemas.analysis import CleanedMessagePart

    same_amt_conflicts = detect_cross_message_revisions(
        [
            CleanedMessagePart(message_id="MSG-001", raw_text="", cleaned_text="Budget is 45k."),
            CleanedMessagePart(message_id="MSG-002", raw_text="", cleaned_text="Budget is Rs 45,000 max."),
        ]
    )
    assert len(same_amt_conflicts) == 0

    # BM-10 end-to-end (exact BM-10 thread)
    bm10_msg = (
        "[12/06/26, 11:00 AM] Neha: Building a web portal for property listings with search and filters. Budget Rs 80,000.\n"
        "[12/06/26, 11:20 AM] Neha: Sorry, finance revised it — budget is Rs 45,000 max."
    )
    res = client.post("/api/analyze", json={"message": bm10_msg, "category": "Web app"})
    assert res.status_code == 200
    data = res.json()

    budget_req = next(r for r in data["requirements"] if r["slot_key"] == "budget")
    assert budget_req["status"] == "pending_review"
    assert budget_req["previous_value"] == "Rs 80,000"
    assert budget_req["verification_reason"] == "Client changed budget from Rs 80,000 to Rs 45,000. Confirm which is final."

    assert any(
        q["priority"] == "blocking"
        and q["question"] == "You mentioned Rs 80,000 earlier and Rs 45,000 later. Which should we use?"
        for q in data["questions"]
    )
    assert data["readiness"]["verdict"] != "GREEN"
    assert data["readiness"]["verdict"] == "RED"


def test_clause_overlap_whole_word_and_exclusion_markers_guards():
    from app.schemas.requirement import SemanticStatus
    from app.services.trust_layer import EXCLUSION_MARKERS, verify_claim_against_text

    # Confirm single shared constant includes newly added exclusion markers
    for m in ("exclusion", "exclusions", "must not", "not include", "out of scope"):
        assert m in EXCLUSION_MARKERS

    # 1. "custom" vs "customer" (whole-word matching + clause overlap)
    pf04_msg = (
        "We run a neighborhood bakery and need a catalog website; "
        "we don't want customer login, but visitors must be able to submit custom cake orders via a contact form."
    )
    res_pf04 = verify_claim_against_text(
        claim_title="Custom Cake Order Form",
        claim_statement="Visitors must be able to submit custom cake orders via a contact form.",
        evidence_quote="visitors must be able to submit custom cake orders via a contact form",
        source_text=pf04_msg,
        use_ai_semantic=False,
    )
    assert res_pf04.substring_verified is True
    assert res_pf04.semantic_verified == SemanticStatus.SUPPORTED

    # Even in the same clause, "custom" must never match "customer"
    res_same_clause = verify_claim_against_text(
        claim_title="Custom Options",
        claim_statement="Custom cake designs requested.",
        evidence_quote="offer custom cakes",
        source_text="We don't want customer login, but offer custom cakes.",
        use_ai_semantic=False,
    )
    assert res_same_clause.semantic_verified == SemanticStatus.SUPPORTED

    # 2. PF-06-style "must not include ..." claim against "without ..." quote -> NOT contradicted
    pf06_msg = (
        "We want a portfolio website for our wedding photography team, "
        "without a client portal or online payment, but include a photo gallery and inquiry form."
    )
    res_pf06 = verify_claim_against_text(
        claim_title="Exclusions",
        claim_statement="The website must not include a client portal or online payment functionality.",
        evidence_quote="without a client portal or online payment",
        source_text=pf06_msg,
        use_ai_semantic=False,
    )
    assert res_pf06.substring_verified is True
    assert res_pf06.semantic_verified == SemanticStatus.SUPPORTED

    # 3. BM-25: quote in clause 1, negation in clause 2 -> NOT contradicted
    bm25_msg = (
        "We are a boutique jewelry studio and want a showcase website for our rings and necklaces. "
        "No shopping cart and no online payment—visitors should only see our contact details."
    )
    res_bm25 = verify_claim_against_text(
        claim_title="Boutique Jewelry Studio",
        claim_statement="The client is a boutique jewelry studio looking to establish an online presence.",
        evidence_quote="We are a boutique jewelry studio",
        source_text=bm25_msg,
        use_ai_semantic=False,
    )
    assert res_bm25.substring_verified is True
    assert res_bm25.semantic_verified == SemanticStatus.SUPPORTED

    # 4. Affirmative guard: "includes customer login" against "we don't want customer login" IS flagged
    res_guard = verify_claim_against_text(
        claim_title="Customer Login",
        claim_statement="The website includes customer login.",
        evidence_quote="we don't want customer login",
        source_text=pf04_msg,
        use_ai_semantic=False,
    )
    assert res_guard.substring_verified is True
    assert res_guard.semantic_verified == SemanticStatus.CONTRADICTED
    assert res_guard.allowed_status != "confirmed"


def test_dashboard_summary_and_activity_logging(client):
    # Empty summary initially
    empty_sum = client.get("/api/dashboard/summary").json()
    assert empty_sum["total_projects"] == 0
    assert empty_sum["awaiting_clarification"] == 0
    assert empty_sum["ready_to_start"] == 0
    assert empty_sum["distribution"] == {"RED": 0, "AMBER": 0, "GREEN": 0}
    assert empty_sum["recent_activity"] == []

    # Create project -> logs project_created and returns client_name + open_blockers_count
    created = client.post(
        "/api/projects",
        json={
            "name": "Clothing Store",
            "client_name": "Neha Sharma",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]

    projs = client.get("/api/projects").json()
    assert len(projs) == 1
    assert projs[0]["client_name"] == "Neha Sharma"
    assert projs[0]["open_blockers_count"] >= 1

    # Approve a suggestion -> logs suggestion_approved
    sug_id = created["ai_suggestions"][0]["id"]
    client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "approve_suggestion", "target_id": sug_id, "reason": "Helpful scope"},
    )

    # Merge a reply -> logs reply_merged
    client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_1,
            "source_message_id": "REPLY-001",
            "accepted_diff_ids": [],
            "resolution_choices": {},
            "reason": "Client reply 1",
        },
    )

    # Export markdown -> logs brief_exported
    exp_res = client.get(f"/api/projects/{pid}/export?format=markdown")
    assert exp_res.status_code == 200

    summary = client.get("/api/dashboard/summary").json()
    assert summary["total_projects"] == 1
    assert summary["awaiting_clarification"] == 1
    assert summary["ready_to_start"] == 0
    assert summary["distribution"]["RED"] == 1

    messages = [a["message"] for a in summary["recent_activity"]]
    assert any("Brief exported (Markdown)" in m for m in messages)
    assert any("Reply merged into Clothing Store" in m for m in messages)
    assert any("Suggestion approved in Clothing Store" in m for m in messages)
    assert any("Created brief 'Clothing Store'" in m for m in messages)


def test_clean_thread_and_analyse_endpoints(client):
    raw = (
        "[12/03, 10:45] Aarav: Need an e-commerce clothing website with cart.\n"
        "[12/03, 10:46] Aarav: Budget Rs 60,000, launch by 15 January.\n"
        "Best regards,\nAarav"
    )
    cleaned = client.post("/api/clean-thread", json={"message": raw, "id_prefix": "msg"})
    assert cleaned.status_code == 200
    cdata = cleaned.json()
    assert cdata["messages"][0]["message_id"] == "msg_01"
    assert cdata["stats"]["timestamps_removed"] == 2
    assert cdata["stats"]["signatures_removed"] == 1
    assert len(cdata["index_map"]) == len(cdata["cleaned_text"])

    analysed = client.post(
        "/api/analyse",
        json={
            "project_name": "Aarav Store",
            "client_name": "Aarav",
            "source_type": "WhatsApp",
            "category": "Website",
            "message": raw,
            "mode": "demo",
            "create_project": True,
        },
    )
    assert analysed.status_code == 200
    adata = analysed.json()
    assert adata["project_id"] is not None
    assert adata["mode"] == "rule_based"
    proj = client.get(f"/api/projects/{adata['project_id']}").json()
    assert proj["name"] == "Aarav Store"
    assert proj["client_name"] == "Aarav"


def test_workspace_inline_edit_you_added_and_add_to_debt(client):
    created = client.post(
        "/api/projects",
        json={
            "name": "Bakery Workspace",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]

    # Missing item -> Add to Debt Tracker
    missing_req = next(r for r in created["requirements"] if r["status"] == "missing")
    debt_res = client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "add_to_debt", "target_id": missing_req["requirement_id"], "reason": "Track gap"},
    )
    assert debt_res.status_code == 200
    debt_proj = debt_res.json()
    assert any(d["requirement_id"] == missing_req["requirement_id"] and d["status"] == "open" for d in debt_proj["debt_items"])

    # Inline edit without quote -> provenance becomes "you_added", never "confirmed"
    edit_res = client.post(
        f"/api/projects/{pid}/approve",
        json={
            "action": "edit_requirement",
            "target_id": missing_req["requirement_id"],
            "payload": {
                "title": "Custom Hosting Plan",
                "status": "unclear",
                "statement": "Need deployment details from client",
                "evidence_quote": "",
            },
            "reason": "Edited title and status",
        },
    )
    assert edit_res.status_code == 200
    edited = next(r for r in edit_res.json()["requirements"] if r["requirement_id"] == missing_req["requirement_id"])
    assert edited["title"] == "Custom Hosting Plan"
    assert edited["provenance"] == "you_added"
    assert edited["status"] == "unclear"


def test_assumption_firewall_generate_patch_bulk_undo_and_export_guarantee(client):
    created = client.post(
        "/api/projects",
        json={
            "name": "Firewall Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]
    base_score = created["readiness_score"]
    assert base_score == 40.0

    # Generate additional domain suggestions
    gen = client.post(f"/api/projects/{pid}/suggestions/generate")
    assert gen.status_code == 200
    gen_proj = gen.json()
    pending_sugs = [s for s in gen_proj["ai_suggestions"] if s["status"] == "suggested"]
    assert len(pending_sugs) >= 4
    # Pending suggestions must NOT change readiness score
    assert gen_proj["readiness_score"] == base_score

    s1, s2, s3, s4 = pending_sugs[0]["id"], pending_sugs[1]["id"], pending_sugs[2]["id"], pending_sugs[3]["id"]

    # 1. Approve s1 -> creates requirement with provenance="approved_suggestion" (never client_said)
    ap_res = client.patch(
        f"/api/suggestions/{s1}",
        json={"action": "approve", "project_id": pid, "reason": "Useful checkout filter"},
    )
    assert ap_res.status_code == 200
    ap_proj = ap_res.json()
    promoted = next(r for r in ap_proj["requirements"] if r.get("source_suggestion_id") == s1)
    assert promoted["provenance"] == "approved_suggestion"
    assert promoted["provenance"] != "client_said"
    assert promoted["status"] != "confirmed"
    assert ap_proj["readiness_score"] == base_score

    # 2. Ask client s2 -> creates BOTH a Question AND a DebtItem
    ask_res = client.patch(
        f"/api/suggestions/{s2}",
        json={"action": "ask_client", "project_id": pid},
    )
    assert ask_res.status_code == 200
    ask_proj = ask_res.json()
    s2_obj = next(s for s in ask_proj["ai_suggestions"] if s["id"] == s2)
    assert s2_obj["status"] == "asked_client"
    assert any(s2_obj["title"] in q["question"] for q in ask_proj["questions"])
    assert any(s2_obj["title"] in d["description"] for d in ask_proj["debt_items"])

    # 3. Reject s3 with reason -> never in readiness or confirmed export
    rej_res = client.patch(
        f"/api/suggestions/{s3}",
        json={"action": "reject", "project_id": pid, "reason": "Out of scope for MVP"},
    )
    assert rej_res.status_code == 200
    rej_proj = rej_res.json()
    s3_obj = next(s for s in rej_proj["ai_suggestions"] if s["id"] == s3)
    assert s3_obj["status"] == "rejected"
    assert s3_obj["rejection_reason"] == "Out of scope for MVP"
    assert rej_proj["readiness_score"] == base_score

    # Export Markdown -> pending/rejected items are NEVER marked [CONFIRMED]
    md = client.get(f"/api/projects/{pid}/export?format=markdown").text
    assert f"[CONFIRMED] {s3_obj['title']}" not in md
    assert f"UNAPPROVED (REJECTED)] {s3_obj['title']}" in md

    # 4. Bulk approve s4 + undo
    bulk_res = client.post(
        f"/api/projects/{pid}/suggestions/bulk",
        json={"suggestion_ids": [s4], "action": "approve"},
    )
    assert bulk_res.status_code == 200
    assert next(s for s in bulk_res.json()["ai_suggestions"] if s["id"] == s4)["status"] == "approved"

    hist = client.get(f"/api/projects/{pid}/suggestions/history").json()
    assert hist["can_undo"] is True
    assert len(hist["history"]) >= 4

    undo_res = client.post(f"/api/projects/{pid}/suggestions/undo")
    assert undo_res.status_code == 200
    assert next(s for s in undo_res.json()["ai_suggestions"] if s["id"] == s4)["status"] == "suggested"


def test_debt_tracker_crud_resolve_score_delta_and_question(client):
    created = client.post(
        "/api/projects",
        json={
            "name": "Debt Clothing Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]
    base_score = created["readiness_score"]

    # 1. GET /api/projects/{id}/debt returns enriched items and summary
    debt_res = client.get(f"/api/projects/{pid}/debt")
    assert debt_res.status_code == 200
    debt_data = debt_res.json()
    assert debt_data["summary"]["open"] >= 3
    assert len(debt_data["summary"]["blocked_activities"]) >= 1
    assert any(d["is_critical"] for d in debt_data["items"])

    # Pick the Deadline debt item ("Launch date") which starts as unclear -> resolving yields +12.5
    deadline_item = next(d for d in debt_data["items"] if d["category"] == "Deadline")
    assert deadline_item["priority"] == "blocking"
    assert deadline_item["decision"] == "Launch date"
    assert deadline_item["is_critical"] is True

    # 2. Change priority on a non-blocking item and verify activity logging
    other_item = next(d for d in debt_data["items"] if d["id"] != deadline_item["id"])
    prio_res = client.patch(
        f"/api/projects/{pid}/debt/{other_item['id']}",
        json={"priority": "nice_to_know"},
    )
    assert prio_res.status_code == 200
    assert next(d for d in prio_res.json()["project"]["debt_items"] if d["id"] == other_item["id"])["priority"] == "nice_to_know"

    # 3. Resolve the Deadline debt item with an answer -> recomputes readiness live & returns +12.5
    resolve_res = client.patch(
        f"/api/projects/{pid}/debt/{deadline_item['id']}",
        json={"status": "resolved", "resolution_answer": "Launching on 30 March 2026"},
    )
    assert resolve_res.status_code == 200
    resolved_payload = resolve_res.json()
    assert resolved_payload["previous_score"] == base_score
    assert resolved_payload["score_delta"] > 0
    assert resolved_payload["new_score"] == resolved_payload["project"]["readiness_score"]
    resolved_row = next(d for d in resolved_payload["project"]["debt_items"] if d["id"] == deadline_item["id"])
    assert resolved_row["status"] == "resolved"
    assert resolved_row["resolution_answer"] == "Launching on 30 March 2026"

    # 4. Create a client question directly from a debt item
    q_res = client.post(f"/api/projects/{pid}/debt/{other_item['id']}/question")
    assert q_res.status_code == 200
    assert q_res.json()["question"]["question"]

    # 5. Create & delete a manual debt item using domain checklist defaults
    manual_res = client.post(
        f"/api/projects/{pid}/debt",
        json={"decision": "Checkout & COD policy", "category": "Scope and Features"},
    )
    assert manual_res.status_code == 201
    manual_item = manual_res.json()["item"]
    assert manual_item["source"] == "manual"
    assert manual_item["priority"] == "blocking"
    assert len(manual_item["blocks"]) >= 1

    del_res = client.delete(f"/api/projects/{pid}/debt/{manual_item['id']}")
    assert del_res.status_code == 200
    assert all(d["id"] != manual_item["id"] for d in del_res.json()["project"]["debt_items"])

    # Activity feed logged debt resolution & creation
    summary = client.get("/api/dashboard/summary").json()
    assert any("resolved" in act["message"].lower() for act in summary["recent_activity"])


def test_questions_crud_generate_reorder_and_two_way_debt_sync(client):
    created = client.post(
        "/api/projects",
        json={
            "name": "Questions Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]
    base_score = created["readiness_score"]

    # 1. GET /api/projects/{id}/questions returns debt-linked questions + counts
    q_res = client.get(f"/api/projects/{pid}/questions")
    assert q_res.status_code == 200
    q_data = q_res.json()
    assert q_data["counts"]["open"] >= 3
    assert any(q.get("debt_id") for q in q_data["questions"])

    # 2. POST custom question -> 201 Created
    add_res = client.post(
        f"/api/projects/{pid}/questions",
        json={
            "question": "Will Cash on Delivery be enabled at launch?",
            "priority": "important",
            "category": "Technical Requirements",
        },
    )
    assert add_res.status_code == 201
    custom_q = add_res.json()["question"]
    assert custom_q["id"].startswith("Q-CUS-")

    # 3. Edit question text & reorder
    patch_res = client.patch(
        f"/api/projects/{pid}/questions/{custom_q['id']}",
        json={"question": "Should Cash on Delivery be enabled alongside UPI?"},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["question"]["question"] == "Should Cash on Delivery be enabled alongside UPI?"

    all_ids = [q["id"] for q in patch_res.json()["questions"]]
    reversed_ids = list(reversed(all_ids))
    re_res = client.patch(
        f"/api/projects/{pid}/questions/reorder",
        json={"question_ids": reversed_ids},
    )
    assert re_res.status_code == 200

    # 4. Mark a debt-linked Deadline question answered -> syncs DebtItem & updates readiness score
    deadline_q = next(q for q in re_res.json()["questions"] if q.get("category") == "Deadline" and q.get("debt_id"))
    linked_debt_id = deadline_q["debt_id"]
    ans_res = client.patch(
        f"/api/projects/{pid}/questions/{deadline_q['id']}",
        json={"status": "answered", "client_response": "Launching on 15 April 2026"},
    )
    assert ans_res.status_code == 200
    ans_payload = ans_res.json()
    assert ans_payload["score_delta"] > 0
    assert ans_payload["new_score"] > base_score
    synced_debt = next(d for d in ans_payload["project"]["debt_items"] if d["id"] == linked_debt_id)
    assert synced_debt["status"] == "resolved"
    assert synced_debt["resolution_answer"] == "Launching on 15 April 2026"

    # 5. Reverse sync: resolving another DebtItem marks its linked Question answered
    open_debt = next(d for d in ans_payload["project"]["debt_items"] if d["status"] == "open")
    debt_res = client.patch(
        f"/api/projects/{pid}/debt/{open_debt['id']}",
        json={"status": "resolved", "resolution_answer": "Confirmed Rs 60,000 budget"},
    )
    assert debt_res.status_code == 200
    synced_qs = [q for q in debt_res.json()["project"]["questions"] if q.get("debt_id") == open_debt["id"]]
    assert synced_qs and all(q["status"] == "answered" for q in synced_qs)

    # 6. Regenerate questions (rule-based offline mode fallback) keeps answered & custom questions
    gen_res = client.post(f"/api/projects/{pid}/questions/generate")
    assert gen_res.status_code == 200
    gen_data = gen_res.json()
    assert gen_data["mode"] == "rule_based"
    assert any(q["id"] == custom_q["id"] for q in gen_data["questions"])
    assert any(q["id"] == deadline_q["id"] and q["status"] == "answered" for q in gen_data["questions"])

    # 7. DELETE custom question
    del_res = client.delete(f"/api/projects/{pid}/questions/{custom_q['id']}")
    assert del_res.status_code == 200
    assert all(q["id"] != custom_q["id"] for q in del_res.json()["questions"])


def test_readiness_endpoint_progression_and_what_if_simulation(client):
    from app.services.demo_presets import EXAMPLE_REPLY_1, EXAMPLE_REPLY_2

    created = client.post(
        "/api/projects",
        json={
            "name": "Readiness Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]
    assert created["readiness_score"] == 40.0
    assert created["readiness_verdict"] == "RED"

    # Apply Reply 1 -> 77.5 AMBER
    p1 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_1}).json()
    a1 = [d["diff_id"] for d in p1["diff_items"] if not d["is_contradiction"]]
    res1 = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_1,
            "source_message_id": p1["source_message_id"],
            "accepted_diff_ids": a1,
            "resolution_choices": {d["diff_id"]: "apply" for d in p1["diff_items"]},
            "reason": "Reply 1",
        },
    ).json()
    assert res1["readiness_score"] == 77.5
    assert res1["readiness_verdict"] == "AMBER"

    # Apply Reply 2 + human approve initial quote-verified items -> 92.5 GREEN
    p2 = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_2}).json()
    a2 = [d["diff_id"] for d in p2["diff_items"] if not d["is_contradiction"]]
    res2 = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_2,
            "source_message_id": p2["source_message_id"],
            "accepted_diff_ids": a2,
            "resolution_choices": {d["diff_id"]: "apply" for d in p2["diff_items"]},
            "reason": "Reply 2",
        },
    ).json()
    for r in res2["requirements"]:
        if r["status"] == "pending_review" and r["substring_verified"] and r["semantic_verified"] == "supported":
            res2 = client.post(
                f"/api/projects/{pid}/approve",
                json={"action": "approve_requirement", "target_id": r["requirement_id"], "reason": "Human approved"},
            ).json()
    assert res2["readiness_score"] == 92.5
    assert res2["readiness_verdict"] == "GREEN"

    # GET /api/projects/{id}/readiness returns pillars, history sparkline (40 -> ... -> 92.5), why_verdict
    rd = client.get(f"/api/projects/{pid}/readiness")
    assert rd.status_code == 200
    body = rd.json()
    assert body["readiness"]["overall_score"] == 92.5
    assert body["readiness"]["verdict"] == "GREEN"
    assert len(body["readiness"]["pillars"]) == 5
    scores_prog = [pt["score"] for pt in body["score_history"]]
    assert scores_prog[0] == 40.0
    assert 77.5 in scores_prog
    assert scores_prog[-1] == 92.5
    assert len(body["why_verdict"]) >= 1

    # Stateless What-If simulate on remaining missing hosting requirement -> previews 100 GREEN without mutating DB
    open_req_ids = [r["requirement_id"] for r in body["requirements"] if r["status"] != "confirmed"]
    sim = client.post(
        f"/api/projects/{pid}/readiness/simulate",
        json={"resolved_requirement_ids": open_req_ids},
    )
    assert sim.status_code == 200
    assert sim.json()["readiness"]["overall_score"] == 100.0
    assert sim.json()["readiness"]["verdict"] == "GREEN"
    # Stored project score stays 92.5
    assert client.get(f"/api/projects/{pid}").json()["readiness_score"] == 92.5


def test_versions_merge_reply_contradiction_review_and_non_destructive_restore(client):
    from app.services.demo_presets import EXAMPLE_REPLY_1

    created = client.post(
        "/api/projects",
        json={
            "name": "Version Timeline Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]
    assert created["readiness_score"] == 40.0

    # 1. POST /api/projects/{id}/merge-reply previews Reply 1 without mutating stored project
    m1 = client.post(f"/api/projects/{pid}/merge-reply", json={"reply_text": EXAMPLE_REPLY_1})
    assert m1.status_code == 200
    p1 = m1.json()
    assert p1["current_readiness"]["overall_score"] == 40.0
    assert p1["proposed_readiness"]["overall_score"] == 77.5
    assert client.get(f"/api/projects/{pid}").json()["readiness_score"] == 40.0

    # Apply Reply 1 -> creates v2 (77.5 AMBER) and marks resolved debt items & answered questions
    accepted1 = [d["diff_id"] for d in p1["diff_items"] if not d["is_contradiction"]]
    applied1 = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_1,
            "source_message_id": p1["source_message_id"],
            "accepted_diff_ids": accepted1,
            "resolution_choices": {d["diff_id"]: "apply" for d in p1["diff_items"]},
        },
    ).json()
    assert any(d["status"] == "resolved" for d in applied1["debt_items"])
    assert any(q["status"] == "answered" for q in applied1["questions"])

    # 2. Contradiction detection: Reply 2 changes confirmed budget Rs 60,000 -> Rs 90,000
    conflict = client.post(
        f"/api/projects/{pid}/merge-reply",
        json={"reply_text": "Actually our budget is Rs 90,000."},
    )
    assert conflict.status_code == 200
    cdata = conflict.json()
    assert cdata["contradictions_detected"] >= 1
    b_diff = next(d for d in cdata["diff_items"] if d["slot_key"] == "budget")
    assert b_diff["before_quote"]
    assert "90,000" in b_diff["evidence_quote"]

    # Marking contradiction as To be confirmed forces RED
    applied_conflict = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": "Actually our budget is Rs 90,000.",
            "source_message_id": cdata["source_message_id"],
            "accepted_diff_ids": [],
            "resolution_choices": {b_diff["diff_id"]: "mark_contradiction"},
        },
    ).json()
    assert applied_conflict["readiness_verdict"] == "RED"

    # 3. Non-destructive Restore v2 -> creates v4 with v2 snapshot, keeping v1..v4 intact
    restored = client.post(f"/api/projects/{pid}/versions/2/restore")
    assert restored.status_code == 200
    rdata = restored.json()
    assert rdata["restored_from_version"] == 2
    assert rdata["new_version_number"] == 4
    assert rdata["project"]["readiness_score"] == 77.5
    assert rdata["project"]["readiness_verdict"] == "AMBER"
    assert len(rdata["versions"]) == 4


def test_export_preview_pdf_sanitization_and_public_share_confirmation(client):
    created = client.post(
        "/api/projects",
        json={
            "name": "Export Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    ).json()
    pid = created["id"]

    # Approve an AI suggestion -> must appear ONLY in approved_suggestions ("Added by builder, approved"), NEVER in confirmed_scope
    sug = created["ai_suggestions"][0]
    client.patch(
        f"/api/suggestions/{sug['id']}",
        json={"action": "approve", "project_id": pid, "reason": "Helpful feature"},
    )

    # 1. POST /export/preview strips HTML tags and respects options
    prev = client.post(
        f"/api/projects/{pid}/export/preview",
        json={
            "template": "full_brief",
            "project_title": "<script>alert(1)</script>Clothify Brief",
            "client_name": "<b>Riya</b>",
            "include_version_history": True,
        },
    )
    assert prev.status_code == 200
    pdata = prev.json()
    doc = pdata["document"]
    assert doc["header"]["project_title"] == "alert(1)Clothify Brief"
    assert doc["header"]["client_name"] == "Riya"
    assert "<script>" not in pdata["markdown"]
    assert any(s["label"] == "Added by builder, approved" for s in doc["approved_suggestions"])
    assert all(c["title"] != sug["title"] for c in doc["confirmed_scope"])
    assert doc["client_approval"]["status_label"] == "Not sent"

    # 2. POST /export/pdf returns valid PDF bytes
    pdf_res = client.post(
        f"/api/projects/{pid}/export/pdf",
        json={"template": "short_summary", "client_name": "Riya"},
    )
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")

    # 3. Generate client confirmation link -> /share/:token -> Client clicks Confirm -> Confirmed + timestamp
    share_res = client.post(
        f"/api/projects/{pid}/share-link",
        json={"template": "full_brief", "client_name": "Riya"},
    )
    assert share_res.status_code == 200
    token = share_res.json()["token"]
    assert share_res.json()["status"] == "awaiting"

    pub_get = client.get(f"/api/share/{token}")
    assert pub_get.status_code == 200
    assert pub_get.json()["document"]["client_approval"]["status_label"] == "Awaiting"

    confirm_res = client.post(
        f"/api/share/{token}/respond",
        json={"action": "confirm", "client_name": "Riya Sharma", "comment": "Approved for sprint 1"},
    )
    assert confirm_res.status_code == 200
    assert confirm_res.json()["status"] == "confirmed"
    assert confirm_res.json()["responded_at"]
    assert confirm_res.json()["document"]["client_approval"]["status_label"] == "Confirmed"

    # Subsequent export preview reflects Confirmed client approval
    prev2 = client.post(f"/api/projects/{pid}/export/preview", json={"template": "full_brief"}).json()
    assert prev2["document"]["client_approval"]["status_label"] == "Confirmed"
    assert prev2["document"]["client_approval"]["client_name"] == "Riya Sharma"


def test_settings_persistence_secret_masking_weights_validation_and_data_ops(client):
    # 1. GET /api/settings returns defaults
    get_res = client.get("/api/settings")
    assert get_res.status_code == 200
    defaults = get_res.json()
    assert defaults["auto_redact_pii"] is True
    assert defaults["has_api_key"] is False
    assert sum(defaults["pillar_weights"].values()) == 100.0

    # 2. PUT /api/settings stores profile, theme, accessibility, and API key server-side ONLY
    secret_key = "gsk_test_secret_key_value_9999"
    put_res = client.put(
        "/api/settings",
        json={
            "profile_name": "Hari Priya",
            "profile_role": "Agency",
            "default_domain": "App",
            "theme": "light",
            "accent_color": "violet",
            "density": "compact",
            "larger_text": True,
            "reduced_motion": True,
            "high_contrast": True,
            "groq_api_key": secret_key,
            "analysis_mode_pref": "demo",
        },
    )
    assert put_res.status_code == 200
    assert secret_key not in put_res.text
    saved = put_res.json()
    assert saved["profile_name"] == "Hari Priya"
    assert saved["profile_role"] == "Agency"
    assert saved["default_domain"] == "App"
    assert saved["theme"] == "light"
    assert saved["has_api_key"] is True
    assert saved["api_key_masked"].endswith("9999")
    assert saved["larger_text"] is True

    # GET /api/mode reflects Demo mode selected in Settings
    assert client.get("/api/mode").json()["mode"] == "rule_based"

    # 3. Invalid pillar weights (sum != 100) rejected with 422
    bad_weights = client.put(
        "/api/settings",
        json={
            "custom_weights_enabled": True,
            "pillar_weights": {
                "scope_deliverables": 40,
                "deadline_milestones": 25,
                "content_assets": 20,
                "technical_hosting": 15,
                "budget_commercials": 10,
            },
        },
    )
    assert bad_weights.status_code == 422

    # Valid sum == 100 succeeds
    good_weights = client.put(
        "/api/settings",
        json={
            "custom_weights_enabled": True,
            "pillar_weights": {
                "scope_deliverables": 35,
                "deadline_milestones": 20,
                "content_assets": 20,
                "technical_hosting": 15,
                "budget_commercials": 10,
            },
        },
    )
    assert good_weights.status_code == 200
    assert good_weights.json()["pillar_weights"]["scope_deliverables"] == 35.0

    # 4. Create project -> Export all data JSON (never leaks raw secret) -> Delete all projects
    client.post(
        "/api/projects",
        json={"name": "Export Data Proj", "category": "Website", "raw_message": EXAMPLE_ECOMMERCE_MESSAGE},
    )
    export_all = client.get("/api/settings/export-all")
    assert export_all.status_code == 200
    assert secret_key not in export_all.text
    assert len(export_all.json()["projects"]) >= 1

    del_res = client.delete("/api/settings/projects")
    assert del_res.status_code == 200
    assert del_res.json()["deleted_projects"] >= 1
    assert len(client.get("/api/projects").json()) == 0


def test_seed_service_and_final_briefs_directory(client, db_session):
    from app.services.seed_service import seed_sample_project_if_empty

    owner_id = client.test_user["id"]
    seeded = seed_sample_project_if_empty(db_session, owner_user_id=owner_id)
    assert seeded is not None
    assert seeded.name == "Clothing Brand Storefront"
    assert seeded.readiness_score == 77.5
    assert seeded.readiness_verdict == "AMBER"
    # Idempotent second call does nothing when DB already has projects
    assert seed_sample_project_if_empty(db_session, owner_user_id=owner_id) is None

    # /api/briefs lists the seeded project brief summary
    res = client.get("/api/briefs")
    assert res.status_code == 200
    briefs = res.json()["briefs"]
    assert len(briefs) == 1
    assert briefs[0]["project_name"] == "Clothing Brand Storefront"
    assert briefs[0]["version_number"] == 2
    assert briefs[0]["readiness_verdict"] == "AMBER"














