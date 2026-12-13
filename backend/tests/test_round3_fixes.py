"""TDD regression tests for rules-only non-auto-confirm, negations, PP scoping, numeric quote check, and Postgres deps."""

from pathlib import Path
from app.database.session import create_db_engine, resolve_database_url
from app.services.trust_layer import verify_claim_against_text


def test_bug1_rules_only_rejects_doubtful_and_negative_payment_statements():
    claim_title = "Accept online payments"
    claim_stmt = "Accept online payments"
    doubtful_or_negative_sentences = [
        ("online payment", "I don't think we should have online payment"),
        ("online payment", "Online payment isn't necessary"),
        ("online payment", "Online payment is unnecessary"),
        ("online payment", "Let's not do online payment"),
        ("online payment", "We shouldn't add online payment"),
        ("online payment", "Cancel the online payment"),
        ("online payment", "Online payment is off the table"),
        ("online payment", "Probably consider online payment later if needed"),
        ("online payment", "Forget online payment"),
        ("online payment", "Online payment is out of scope"),
        ("online payment", "For online payment, I'd rather leave it out."),
        ("online payment", "Online payment? Nah."),
        ("online payment", "Online payment is too expensive"),
    ]
    for quote, src in doubtful_or_negative_sentences:
        res = verify_claim_against_text(
            claim_title=claim_title,
            claim_statement=claim_stmt,
            evidence_quote=quote,
            source_text=src,
            use_ai_semantic=False,
        )
        assert res.semantic_verified.value != "supported", f"Incorrectly SUPPORTED: {src}"
        assert res.allowed_status != "confirmed", f"Incorrectly confirmed: {src}"

    # When Groq & Gemini are unavailable, even clearly affirmative quote-verified items stay pending_review (never auto-confirmed)
    aff = verify_claim_against_text(
        claim_title=claim_title,
        claim_statement=claim_stmt,
        evidence_quote="online payment",
        source_text="We definitely need online payment via Razorpay for orders.",
        use_ai_semantic=False,
    )
    assert aff.substring_verified is True
    assert aff.semantic_verified.value == "supported"
    assert aff.allowed_status == "pending_review"
    assert "needs human review" in aff.verification_reason.lower()


def test_bug2_negation_on_adjacent_noun_does_not_contradict_online_payment():
    res = verify_claim_against_text(
        claim_title="Accept online payments",
        claim_statement="Accept online payments",
        evidence_quote="online payment",
        source_text="We need online payment with no login",
        use_ai_semantic=False,
    )
    # Not contradicted — recognized as affirmative (supported) and held at pending_review until human Accept or AI
    assert res.semantic_verified.value == "supported"
    assert res.allowed_status == "pending_review"


def test_rules_only_human_can_approve_affirmative_items_while_contradictions_stay_blocked(anon_client):
    signup = anon_client.post(
        "/api/auth/signup",
        json={"name": "Reviewer", "email": "r3approve@example.com", "password": "Password123", "role": "Freelancer"},
    )
    assert signup.status_code == 201
    headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}

    # Affirmative project without AI -> zero requirements auto-confirmed; affirmative items flagged pending_review
    created = anon_client.post(
        "/api/projects",
        json={
            "name": "No AI Store",
            "category": "Website",
            "raw_message": "We need an e-commerce store for our clothing brand. Budget is Rs 60,000 and launch by 15 January. Forget online payment.",
        },
        headers=headers,
    )
    assert created.status_code == 201
    proj = created.json()
    pid = proj["id"]

    # Nothing auto-confirmed when Groq and Gemini are unavailable
    assert all(r["status"] != "confirmed" for r in proj["requirements"])

    # Contradiction stays flagged contradicted
    contra_items = [r for r in proj["requirements"] if r["semantic_verified"] == "contradicted"]
    assert any("payment" in (r.get("title") or "").lower() or "payment" in (r.get("evidence_quote") or "").lower() or "forget" in (r.get("evidence_quote") or "").lower() for r in contra_items)

    # Human can approve quote-verified affirmative-looking items ('pending_review' + 'supported')
    budget_req = next(r for r in proj["requirements"] if r.get("slot_key") == "budget")
    assert budget_req["status"] == "pending_review"
    assert budget_req["semantic_verified"] == "supported"

    approved = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "approve_requirement", "target_id": budget_req["requirement_id"], "reason": "Human confirmed quote"},
        headers=headers,
    )
    assert approved.status_code == 200
    after_budget = next(r for r in approved.json()["requirements"] if r["requirement_id"] == budget_req["requirement_id"])
    assert after_budget["status"] == "confirmed"
    assert after_budget["approved_by_human"] is True


def test_bug3_patch_changing_budget_number_cannot_stay_confirmed_against_old_quote(anon_client):
    signup = anon_client.post(
        "/api/auth/signup",
        json={"name": "Round3 User", "email": "r3budget@example.com", "password": "Password123", "role": "Freelancer"},
    )
    assert signup.status_code == 201
    headers = {"Authorization": f"Bearer {signup.json()['access_token']}"}

    created = anon_client.post(
        "/api/projects",
        json={
            "name": "Budget Mismatch Check",
            "category": "Website",
            "raw_message": "We need an e-commerce store. Budget is Rs 60,000 and launch by 15 January.",
        },
        headers=headers,
    )
    assert created.status_code == 201
    proj = created.json()
    pid = proj["id"]

    budget_req = next(r for r in proj["requirements"] if r.get("slot_key") == "budget")
    # Offline initial state holds it at pending_review until human approves
    assert budget_req["status"] == "pending_review"
    assert "60,000" in budget_req["evidence_quote"]

    app_res = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "approve_requirement", "target_id": budget_req["requirement_id"], "reason": "Human verified Rs 60,000"},
        headers=headers,
    )
    assert app_res.status_code == 200

    # Attempt to PATCH budget statement to Rs 999,999 while keeping quote "Budget is Rs 60,000"
    edited_reqs = []
    for r in app_res.json()["requirements"]:
        copy_r = dict(r)
        if copy_r["requirement_id"] == budget_req["requirement_id"]:
            copy_r["statement"] = "Budget is Rs 999,999"
            copy_r["status"] = "confirmed"
        edited_reqs.append(copy_r)

    patched = anon_client.patch(f"/api/projects/{pid}", json={"requirements": edited_reqs}, headers=headers)
    assert patched.status_code == 200
    after_budget = next(r for r in patched.json()["requirements"] if r["requirement_id"] == budget_req["requirement_id"])
    assert after_budget["status"] != "confirmed"
    assert after_budget["approved_by_human"] is False


def test_bug4_root_and_backend_requirements_and_postgres_url_support():
    root = Path(__file__).resolve().parents[2]
    root_req = (root / "requirements.txt").read_text(encoding="utf-8").lower()
    backend_req = (root / "backend" / "requirements.txt").read_text(encoding="utf-8").lower()

    assert "python-multipart" in root_req
    assert ("psycopg2-binary" in root_req or "psycopg" in root_req)
    assert ("psycopg2-binary" in backend_req or "psycopg" in backend_req)

    # Postgres URL normalization + engine creation must work cleanly without sqlite-only errors
    assert resolve_database_url("postgres://user:pass@db.host:5432/briefready") == "postgresql://user:pass@db.host:5432/briefready"
    pg_engine = create_db_engine("postgresql://user:pass@localhost:5432/briefready")
    assert pg_engine.dialect.name == "postgresql"
