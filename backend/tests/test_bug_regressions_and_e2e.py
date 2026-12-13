"""Comprehensive regression tests for all fixed bugs and full end-to-end BriefReady workflow."""

import io
import json
from pathlib import Path
import zipfile

from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import create_app
from app.rules.import_parsers import (
    apply_participant_roles,
    auto_detect_and_parse_text,
    parse_slack_channel_json,
)
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1, EXAMPLE_REPLY_2
from app.services.llm_providers import (
    CircuitBreakerState,
    CrossModelOrchestrator,
    LLMProvider,
)
from app.services.signoff_pack import check_green_pack_gate
from app.services.trust_layer import verify_claim_against_text, verify_requirements_batch
from app.schemas.requirement import (
    ProvenanceType,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
)


class _StubProvider(LLMProvider):
    def __init__(self, provider_name: str, responses):
        super().__init__(api_key="stub-key", model=f"{provider_name}-stub", breaker=CircuitBreakerState())
        self.provider_name = provider_name
        self._responses = list(responses)

    def is_configured(self) -> bool:
        return True

    def list_accessible_models(self):
        return [self._preferred_model]

    def _post_json_completion(self, system_prompt, user_prompt, model, max_tokens):
        if not self._responses:
            raise RuntimeError("No responses left")
        nxt = self._responses.pop(0)
        if isinstance(nxt, BaseException):
            raise nxt
        return nxt


def _signup_headers(client: TestClient, email: str = "e2e@briefready.test"):
    res = client.post(
        "/api/auth/signup",
        json={"name": "Akash Tester", "email": email, "password": "Password123", "role": "Freelancer"},
    )
    assert res.status_code == 201
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_bug_unassigned_senders_and_analyse_without_roles(anon_client):
    h = _signup_headers(anon_client, "unassigned@briefready.test")
    thread = (
        "[14/06/26, 10:00 AM] Meera: Online store for 40 sarees, budget Rs 50,000.\n"
        "[14/06/26, 10:02 AM] Aarav (Builder): Let's also include mobile iOS and Android apps."
    )
    # Bug 1a: /api/analyse rejects multi-speaker thread without participant_roles
    bad = anon_client.post(
        "/api/analyse",
        json={"project_name": "Test", "message": thread, "category": "Website"},
        headers=h,
    )
    assert bad.status_code == 422

    # Bug 1b: apply_participant_roles leaves omitted/unassigned senders as 'unknown', never 'client'
    parsed = auto_detect_and_parse_text(thread)
    mapped = apply_participant_roles(parsed.messages, {"Meera": "client"}, default_plain_to_client=False)
    roles_by_sender = {m.sender: m.sender_role for m in mapped}
    assert roles_by_sender["Meera"] == "client"
    assert roles_by_sender["Aarav (Builder)"] == "unknown"

    # Bug 1c: edited parsed_messages with omitted speaker also rejected
    bad_edited = anon_client.post(
        "/api/analyse",
        json={
            "project_name": "Test",
            "message": thread,
            "parsed_messages": [m.model_dump(mode="json") for m in parsed.messages],
            "participant_roles": {"Meera": "client"},
        },
        headers=h,
    )
    assert bad_edited.status_code == 422


def test_bug_pasted_outlook_thread_and_reply_merge_speaker_attribution(anon_client):
    outlook = (
        "From: Aarav Dev <aarav@dev.io>\n"
        "To: Priya Sharma <priya@brand.in>\n"
        "Subject: Re: Store Scope\n"
        "Sent: Monday, June 12, 2026 9:45 AM\n\n"
        "We recommend Shopify headless with multi-vendor portals.\n\n"
        "________________________________\n"
        "From: Priya Sharma <priya@brand.in>\n"
        "To: Aarav Dev <aarav@dev.io>\n"
        "Subject: Store Scope\n"
        "Date: Sun, 11 Jun 2026 16:15:00 +0000\n\n"
        "We need an e-commerce website for our clothing brand with online payments."
    )
    parsed = auto_detect_and_parse_text(outlook)
    assert parsed.source_type == "email"
    assert len(parsed.messages) == 2
    senders = [m.sender for m in parsed.messages]
    assert "Priya Sharma" in senders and "Aarav Dev" in senders

    h = _signup_headers(anon_client, "outlook@briefready.test")
    created = anon_client.post(
        "/api/analyse",
        json={
            "project_name": "Priya Outlook Store",
            "client_name": "Priya Sharma",
            "category": "Website",
            "message": outlook,
            "parsed_messages": [m.model_dump(mode="json") for m in parsed.messages],
            "participant_roles": {"Priya Sharma": "client", "Aarav Dev": "builder"},
        },
        headers=h,
    )
    assert created.status_code == 200
    pid = created.json()["project_id"]

    # Reply Merge containing BOTH builder line and client line must attribute client quote cleanly (not 'Client Reply')
    wa_reply = (
        "[12/06/26, 2:00 PM] Aarav Dev: Should we add AI recommendations too?\n"
        "[12/06/26, 2:05 PM] Priya Sharma: Launch by 15 January, budget Rs 60,000, use Razorpay."
    )
    prev = anon_client.post("/api/replies/merge", json={"project_id": pid, "reply_text": wa_reply}, headers=h)
    assert prev.status_code == 200
    diffs = prev.json()["diff_items"]
    assert all("recommendation" not in (d.get("title") or "").lower() for d in diffs)
    assert any(d.get("source_sender") == "Priya Sharma" for d in diffs)

    app_res = anon_client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": wa_reply,
            "source_message_id": prev.json()["source_message_id"],
            "accepted_diff_ids": [d["diff_id"] for d in diffs if not d["is_contradiction"]],
            "resolution_choices": {d["diff_id"]: "apply" for d in diffs if not d["is_contradiction"]},
        },
        headers=h,
    )
    assert app_res.status_code == 200
    msgs = app_res.json()["cleaned_messages"]
    assert all(m.get("sender") != "Client Reply" for m in msgs)


def test_bug_negations_deferrals_uncertainty_and_competitors_never_support():
    cases = [
        ("Online Payment", "Online payments", "Online payments", "Online payments can wait until phase 2, launch 15 January.", "contradicted"),
        ("Customer Login", "Add login page", "login page", "We decided against login page and guest checkout is not needed.", "contradicted"),
        ("Blog Section", "Build company blog", "blog", "Skip the blog, it is not needed for v1.", "contradicted"),
        ("Loyalty Program", "Include loyalty points", "loyalty points", "Maybe add loyalty points later if budget allows.", "uncertain"),
        ("Store Features", "Build marketplace", "like Airbnb", "Make our store work like Airbnb for boutique rentals.", "uncertain"),
        ("Checkout Stack", "Implement Shopify checkout", "competitor uses Shopify", "Our competitor uses Shopify so check that.", "uncertain"),
    ]
    for title, stmt, quote, src, expected_sem in cases:
        res = verify_claim_against_text(
            claim_title=title,
            claim_statement=stmt,
            evidence_quote=quote,
            source_text=src,
            use_ai_semantic=False,
        )
        assert res.semantic_verified.value == expected_sem, f"Failed on case: {src}"
        assert res.allowed_status != "confirmed"


def test_bug_edited_or_manual_requirements_reject_unrelated_quotes(anon_client):
    h = _signup_headers(anon_client, "unrelated@briefready.test")
    created = anon_client.post(
        "/api/projects",
        json={"name": "Quote Relevance", "category": "Website", "raw_message": EXAMPLE_ECOMMERCE_MESSAGE},
        headers=h,
    ).json()
    pid = created["id"]

    # Approve a quote-verified affirmative item first, then edit it to claim unrelated iOS mobile app -> CANNOT stay confirmed
    pending_ok = next(r for r in created["requirements"] if r["status"] == "pending_review" and r["semantic_verified"] == "supported")
    app_ok = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "approve_requirement", "target_id": pending_ok["requirement_id"], "reason": "Confirm initial item"},
        headers=h,
    )
    assert app_ok.status_code == 200
    target = next(r for r in app_ok.json()["requirements"] if r["requirement_id"] == pending_ok["requirement_id"])
    assert target["status"] == "confirmed"
    edit_res = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={
            "action": "edit_requirement",
            "target_id": target["requirement_id"],
            "payload": {
                "title": "Native iOS Push Notification Engine",
                "statement": "Build Swift iOS mobile push notifications with APNs.",
                "evidence_quote": target["evidence_quote"],
            },
        },
        headers=h,
    )
    assert edit_res.status_code == 200
    updated_target = next(r for r in edit_res.json()["requirements"] if r["requirement_id"] == target["requirement_id"])
    assert updated_target["status"] != "confirmed"
    assert updated_target["approved_by_human"] is False

    # PATCH /api/projects/:id cannot force confirmed with unrelated quote either
    bad_reqs = list(edit_res.json()["requirements"])
    for r in bad_reqs:
        if r["requirement_id"] == target["requirement_id"]:
            r["status"] = "confirmed"
    patched = anon_client.patch(f"/api/projects/{pid}", json={"requirements": bad_reqs}, headers=h)
    assert patched.status_code == 200
    patched_target = next(r for r in patched.json()["requirements"] if r["requirement_id"] == target["requirement_id"])
    assert patched_target["status"] != "confirmed"

    # Manual requirement with unrelated quote -> NEVER confirmed
    man = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={
            "action": "add_requirement",
            "payload": {
                "title": "Android Wear App",
                "statement": "Ship smartwatch app for riders",
                "evidence_quote": "clothing brand",
            },
        },
        headers=h,
    )
    assert man.status_code == 200
    man_item = man.json()["requirements"][-1]
    assert man_item["status"] != "confirmed"
    assert man_item["approved_by_human"] is False


def test_bug_multipart_uploads_and_malformed_slack_timestamps(anon_client):
    h = _signup_headers(anon_client, "uploads@briefready.test")

    # 1. Multipart .eml upload (tests python-multipart is installed and functional)
    eml_bytes = (
        b"From: Client User <client@brand.com>\r\n"
        b"Subject: Store Brief\r\n"
        b"Date: Mon, 12 Jun 2026 09:00:00 +0000\r\n"
        b"Content-Type: text/plain; charset=utf-8\r\n\r\n"
        b"We need an e-commerce store with 50 products."
    )
    res_eml = anon_client.post(
        "/api/import-file",
        files=[("files", ("client.eml", io.BytesIO(eml_bytes), "message/rfc822"))],
        headers=h,
    )
    assert res_eml.status_code == 200
    assert "e-commerce store" in res_eml.json()["extracted_text"]

    # 2. Multipart .json Slack upload with bad timestamps -> no crash, preserves messages + warning
    bad_slack = json.dumps(
        [
            {"user": "U1", "text": "Need booking site", "ts": "invalid-epoch"},
            {"user": "U2", "text": "Budget Rs 35,000", "ts": "NaN"},
            {"user": "U1", "text": "Launch 10 March", "ts": "999999999999999999"},
        ]
    ).encode("utf-8")
    res_json = anon_client.post(
        "/api/import-file",
        files=[("files", ("2026-06-12.json", io.BytesIO(bad_slack), "application/json"))],
        headers=h,
    )
    assert res_json.status_code == 200
    assert len(res_json.json()["cleaned_messages"]) == 3
    assert any("invalid timestamps" in w.lower() for w in res_json.json()["warnings"])

    # 3. Direct unit check on malformed Slack ts helper & multipart .zip upload
    direct_res = parse_slack_channel_json(bad_slack)
    assert len(direct_res.messages) == 3

    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w") as zf:
        zf.writestr("users.json", json.dumps([{"id": "U1", "real_name": "Meera"}]))
        zf.writestr("general/2026-06-12.json", json.dumps([{"user": "U1", "text": "Need store", "ts": "1718184000.0"}]))
    zbuf.seek(0)
    res_zip = anon_client.post(
        "/api/import-file",
        files=[("files", ("export.zip", zbuf, "application/zip"))],
        headers=h,
    )
    assert res_zip.status_code == 200
    assert res_zip.json()["cleaned_messages"][0]["sender"] == "Meera"


def test_bug_manual_criteria_not_auto_approved_and_role_recheck_preserves_manual_work(anon_client):
    h = _signup_headers(anon_client, "preserve@briefready.test")
    thread = (
        "[14/06/26, 10:00 AM] Meera: Online store for handmade candles, 30 products, launch 20 February, budget Rs 40,000.\n"
        "[14/06/26, 10:02 AM] Aarav: Use Razorpay for checkout."
    )
    created = anon_client.post(
        "/api/analyse",
        json={
            "project_name": "Preserve Test",
            "category": "Website",
            "message": thread,
            "participant_roles": {"Meera": "client", "Aarav": "builder"},
        },
        headers=h,
    ).json()
    pid = created["project_id"]

    # Add manual requirement + custom debt + manual acceptance criterion
    anon_client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "add_requirement", "payload": {"title": "Manual Accessibility Spec", "statement": "WCAG AA focus rings"}},
        headers=h,
    )
    man_crit = anon_client.post(
        f"/api/projects/{pid}/criteria",
        json={"text": "Hero image loads within 2 seconds."},
        headers=h,
    ).json()["item"]
    assert man_crit["status"] == "suggested"
    assert man_crit["approved_by_human"] is False

    # Re-assign roles -> manual 'you_added' requirement MUST be preserved!
    recheck = anon_client.patch(
        f"/api/projects/{pid}/participants",
        json={"participant_roles": {"Meera": "client", "Aarav": "client"}},
        headers=h,
    )
    assert recheck.status_code == 200
    titles = [r["title"] for r in recheck.json()["requirements"]]
    assert "Manual Accessibility Spec" in titles


def test_bug_vercel_hardening_jwt_demo_cors_signoff_maxduration_sqlite_warning(anon_client, monkeypatch):
    # 1. /api/demo/signoff-pack requires authentication
    unauth = anon_client.post("/api/demo/signoff-pack", json={"action": "draft", "requirements": []})
    assert unauth.status_code == 401

    # 2. vercel.json includes maxDuration
    vdata = json.loads((Path(__file__).resolve().parents[2] / "vercel.json").read_text(encoding="utf-8"))
    assert vdata["functions"]["api/index.py"].get("maxDuration", 0) >= 10

    # 3. CORS does NOT allow arbitrary *.vercel.app subdomains
    evil = anon_client.options(
        "/api/health",
        headers={"Origin": "https://evil-phishing.vercel.app", "Access-Control-Request-Method": "GET"},
    )
    assert evil.headers.get("access-control-allow-origin") != "https://evil-phishing.vercel.app"

    # 4. VERCEL=1 enforces strong JWT_SECRET, disables demo credentials/login, warns about SQLite data loss
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("JWT_SECRET", "briefready-local-dev-secret-change-me")
    get_settings.cache_clear()
    try:
        v_app = create_app()
        v_client = TestClient(v_app)
        health = v_client.get("/api/health").json()
        assert health["ephemeral_sqlite"] is True
        assert "tmp/briefready.db" in (health["storage_warning"] or "")

        blocked_demo = v_client.post("/api/auth/demo-login")
        assert blocked_demo.status_code == 403

        # Signing up without a real JWT_SECRET fails cleanly instead of signing with insecure fallback
        import pytest
        import uuid

        with pytest.raises(RuntimeError, match="JWT_SECRET"):
            get_settings().require_jwt_secret_bytes()

        weak_signup = v_client.post(
            "/api/auth/signup",
            json={
                "name": "Prod User",
                "email": f"prod-{uuid.uuid4().hex[:8]}@example.com",
                "password": "Password123",
                "role": "Agency",
            },
        )
        assert weak_signup.status_code == 500
    finally:
        get_settings.cache_clear()


def test_cross_model_single_model_label_disagreement_review_and_audit_trail(anon_client):
    h = _signup_headers(anon_client, "audit@briefready.test")
    orch = CrossModelOrchestrator(
        providers=[
            _StubProvider(
                "groq",
                [json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "SUPPORTS", "reason": "Confirmed by quote", "message_ids": ["MSG-001"]}]})],
            ),
            _StubProvider("gemini", [TimeoutError("Gemini down")]),
        ]
    )
    claim = RequirementRecord(
        requirement_id="REQ-001",
        category=RequirementCategory.SCOPE_FEATURES,
        title="Candle Store",
        statement="Build an online candle store with 30 products",
        status=RequirementStatus.PENDING_REVIEW,
        provenance=ProvenanceType.CLIENT_SAID,
        source_message_id="MSG-001",
        evidence_quote="online store for candles with 30 products",
    )
    vr, _ = verify_requirements_batch(
        [claim],
        {"MSG-001": "We need an online store for candles with 30 products."},
        use_ai_semantic=True,
        orchestrator=orch,
    )
    assert "SINGLE_MODEL_VERIFIED" in (vr[0].verification_mode or "")
    assert vr[0].checks[0]["display_verdict"] == "SUPPORTS"

    # Full review actions Contradicted + Request clarification write persistent audit_log entries
    proj = anon_client.post(
        "/api/projects",
        json={"name": "Audit Check", "category": "Website", "raw_message": EXAMPLE_ECOMMERCE_MESSAGE},
        headers=h,
    ).json()
    pid = proj["id"]
    target_id = proj["requirements"][0]["requirement_id"]

    c_res = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "contradicted", "target_id": target_id, "reason": "Conflicts with follow-up"},
        headers=h,
    )
    assert c_res.status_code == 200
    assert any(a["human_decision"] == "contradicted" and a["requirement_id"] == target_id for a in c_res.json()["audit_log"])

    q_res = anon_client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "request_clarification", "target_id": target_id, "reason": "Need exact scope"},
        headers=h,
    )
    assert q_res.status_code == 200
    assert any(a["human_decision"] == "request_clarification" for a in q_res.json()["audit_log"])
