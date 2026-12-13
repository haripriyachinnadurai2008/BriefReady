"""End-to-end API tests: Projects CRUD, Trust Layer, Reply Merge, Versions, Export, and Stateless Demo."""

from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1, EXAMPLE_REPLY_2


def test_stateless_demo_does_not_persist_and_reproduces_scores(client):
    r0 = client.post("/api/demo/analyze", json={"message": EXAMPLE_ECOMMERCE_MESSAGE, "category": "Website"})
    assert r0.status_code == 200
    d0 = r0.json()
    assert d0["readiness"]["overall_score"] == 40.0
    assert d0["readiness"]["verdict"] == "RED"
    assert d0["mode"] == "sample_data"

    # Simulate Reply 1
    r1 = client.post(
        "/api/demo/simulate-reply",
        json={"base_message": EXAMPLE_ECOMMERCE_MESSAGE, "replies": [EXAMPLE_REPLY_1], "category": "Website"},
    )
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["previous_readiness"]["overall_score"] == 40.0
    assert d1["readiness"]["overall_score"] == 77.5
    assert d1["readiness"]["verdict"] == "AMBER"

    # Simulate Reply 1 + Reply 2 without AI: initial message items stay at needs-human-review (never auto-confirmed)
    r2 = client.post(
        "/api/demo/simulate-reply",
        json={
            "base_message": EXAMPLE_ECOMMERCE_MESSAGE,
            "replies": [EXAMPLE_REPLY_1, EXAMPLE_REPLY_2],
            "category": "Website",
        },
    )
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["previous_readiness"]["overall_score"] == 77.5
    assert d2["readiness"]["overall_score"] == 77.5
    assert d2["readiness"]["verdict"] == "AMBER"
    assert any(r["status"] == "pending_review" for r in d2["requirements"])

    # Edited text must switch out of sample_data to rule_based (when no Groq key)
    r_custom = client.post(
        "/api/demo/analyze",
        json={"message": EXAMPLE_ECOMMERCE_MESSAGE + " Also add blog.", "category": "Website"},
    )
    assert r_custom.status_code == 200
    assert r_custom.json()["mode"] == "rule_based"

    # Demo must never save to DB
    list_res = client.get("/api/projects")
    assert list_res.status_code == 200
    assert list_res.json() == []


def test_full_project_lifecycle_versions_and_exports(client):
    create_res = client.post(
        "/api/projects",
        json={
            "name": "Velvet Thread Store",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
    )
    assert create_res.status_code == 201
    proj = create_res.json()
    pid = proj["id"]
    assert proj["readiness_score"] == 40.0
    assert proj["readiness_verdict"] == "RED"

    # Frontend cannot spoof Confirmed status via PATCH
    reqs = proj["requirements"]
    budget_req = next(r for r in reqs if r["slot_key"] == "budget")
    budget_req["status"] = "confirmed"  # spoof attempt without concrete quote
    patch_res = client.patch(f"/api/projects/{pid}", json={"requirements": reqs})
    assert patch_res.status_code == 200
    patched_budget = next(r for r in patch_res.json()["requirements"] if r["slot_key"] == "budget")
    assert patched_budget["status"] != "confirmed"

    # Approve AI suggestion -> stays labelled approved_suggestion
    sug_id = proj["ai_suggestions"][0]["id"]
    approve_res = client.post(
        f"/api/projects/{pid}/approve",
        json={"action": "approve_suggestion", "target_id": sug_id, "reason": "Good UX feature"},
    )
    assert approve_res.status_code == 200
    approved_sug = next(s for s in approve_res.json()["ai_suggestions"] if s["id"] == sug_id)
    assert approved_sug["status"] == "approved"
    assert approved_sug["provenance"] == "approved_suggestion"

    # Preview & apply Reply 1
    preview = client.post("/api/replies/merge", json={"project_id": pid, "reply_text": EXAMPLE_REPLY_1}).json()
    accepted = [d["diff_id"] for d in preview["diff_items"] if not d["is_contradiction"]]
    apply_res = client.post(
        "/api/replies/merge/apply",
        json={
            "project_id": pid,
            "reply_text": EXAMPLE_REPLY_1,
            "source_message_id": preview["source_message_id"],
            "accepted_diff_ids": accepted,
            "resolution_choices": {d: "apply" for d in accepted},
        },
    )
    assert apply_res.status_code == 200
    assert apply_res.json()["readiness_score"] == 77.5
    assert apply_res.json()["readiness_verdict"] == "AMBER"

    # Version history keeps all versions
    versions = client.get(f"/api/projects/{pid}/versions").json()
    assert len(versions) >= 3

    # Exports: JSON, Markdown, PDF
    exp_json = client.get(f"/api/projects/{pid}/export?format=json")
    assert exp_json.status_code == 200
    assert exp_json.json()["readiness"]["overall_score"] == 77.5

    exp_md = client.get(f"/api/projects/{pid}/export?format=markdown")
    assert exp_md.status_code == 200
    assert "Velvet Thread Store" in exp_md.text

    exp_pdf = client.get(f"/api/projects/{pid}/export?format=pdf")
    assert exp_pdf.status_code == 200
    assert exp_pdf.content.startswith(b"%PDF")

    # Delete project
    del_res = client.delete(f"/api/projects/{pid}")
    assert del_res.status_code == 204
    assert client.get(f"/api/projects/{pid}").status_code == 404


def test_message_length_limit_returns_413(client):
    oversized = "a" * 20050
    res = client.post("/api/analyze", json={"message": oversized, "category": "Website"})
    assert res.status_code == 413
