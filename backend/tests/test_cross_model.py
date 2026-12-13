"""Tests for Improvement 3: Cross-model verification with automatic failover, circuit breaker, retry/backoff, and simulate-down flag."""

import json
import time
from typing import List

from app.core.config import get_settings
from app.schemas.requirement import RequirementCategory, RequirementRecord, RequirementStatus, RiskLevel, SemanticStatus, ProvenanceType
from app.services.llm_providers import (
    BatchSemanticPayload,
    CircuitBreakerState,
    CrossModelOrchestrator,
    LLMProvider,
    get_global_breaker,
)
from app.services.pipeline import run_analysis_pipeline
from app.services.trust_layer import verify_requirements_batch


class _FakeProvider(LLMProvider):
    def __init__(self, name: str, script: List[object], breaker: CircuitBreakerState | None = None, configured: bool = True):
        super().__init__(api_key="fake-key" if configured else "", model=f"{name}-test-model", breaker=breaker, backoff_cap_seconds=0.01)
        self.provider_name = name
        self._configured = configured
        self._script = list(script)
        self.calls = 0

    def is_configured(self) -> bool:
        return self._configured

    def list_accessible_models(self) -> List[str]:
        return [f"{self.provider_name}-test-model"]

    def _post_json_completion(self, system_prompt: str, user_prompt: str, model: str, max_tokens: int) -> str:
        self.calls += 1
        idx = min(self.calls - 1, len(self._script) - 1) if self._script else 0
        outcome = self._script[idx]
        if isinstance(outcome, Exception):
            raise outcome
        if callable(outcome):
            return outcome(system_prompt, user_prompt)
        return outcome


def _make_claim(title: str = "Online Store", quote: str = "online store for candles") -> RequirementRecord:
    return RequirementRecord(
        requirement_id="REQ-001",
        category=RequirementCategory.DELIVERABLES,
        slot_key="core_deliverable",
        title=title,
        statement="Client wants an online store for candles.",
        status=RequirementStatus.PENDING_REVIEW,
        provenance=ProvenanceType.CLIENT_SAID,
        source_message_id="MSG-001",
        evidence_quote=quote,
    )


def test_dual_model_both_agree_supported_confirms():
    breaker = CircuitBreakerState(failure_threshold=3, cooldown_seconds=30)
    ok_json = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "SUPPORTED", "reason": "Explicit online store request"}]})
    groq = _FakeProvider("groq", [ok_json], breaker=breaker)
    gemini = _FakeProvider("gemini", [ok_json], breaker=breaker)
    orch = CrossModelOrchestrator(providers=[groq, gemini])

    v_reqs, demoted = verify_requirements_batch(
        [_make_claim()],
        {"MSG-001": "We need an online store for candles launching 15 January."},
        use_ai_semantic=True,
        orchestrator=orch,
    )
    assert not demoted
    assert len(v_reqs) == 1
    req = v_reqs[0]
    assert req.status == RequirementStatus.CONFIRMED
    assert req.semantic_verified == SemanticStatus.SUPPORTED
    assert req.agreement == "both_agree"
    assert len(req.checks) == 2
    assert groq.calls == 1 and gemini.calls == 1


def test_dual_model_both_contradict_forces_pending_high_risk():
    breaker = CircuitBreakerState()
    bad_json = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "CONTRADICTED", "reason": "Deferred for now"}]})
    groq = _FakeProvider("groq", [bad_json], breaker=breaker)
    gemini = _FakeProvider("gemini", [bad_json], breaker=breaker)
    orch = CrossModelOrchestrator(providers=[groq, gemini])

    claim = _make_claim("Mobile App", "skip the mobile app for v1")
    v_reqs, _ = verify_requirements_batch(
        [claim],
        {"MSG-001": "Let's skip the mobile app for v1 and focus on the website."},
        use_ai_semantic=True,
        orchestrator=orch,
    )
    req = v_reqs[0]
    assert req.status == RequirementStatus.PENDING_REVIEW
    assert req.semantic_verified == SemanticStatus.CONTRADICTED
    assert req.risk_level == RiskLevel.HIGH
    assert req.agreement == "both_agree"


def test_dual_model_disagreement_never_confirms_and_stores_both_reasons():
    breaker = CircuitBreakerState()
    groq_sup = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "SUPPORTED", "reason": "Groq saw mention"}]})
    gem_unc = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "UNCERTAIN", "reason": "Gemini saw deferral cue"}]})
    orch = CrossModelOrchestrator(
        providers=[
            _FakeProvider("groq", [groq_sup], breaker=breaker),
            _FakeProvider("gemini", [gem_unc], breaker=breaker),
        ]
    )

    v_reqs, _ = verify_requirements_batch(
        [_make_claim()],
        {"MSG-001": "We need an online store for candles soon maybe."},
        use_ai_semantic=True,
        orchestrator=orch,
    )
    req = v_reqs[0]
    assert req.status == RequirementStatus.PENDING_REVIEW
    assert req.status != RequirementStatus.CONFIRMED
    assert req.approved_by_human is False
    assert req.agreement == "disagree"
    assert len(req.checks) == 2
    assert {c["provider"]: c["verdict"] for c in req.checks} == {"groq": "SUPPORTED", "gemini": "UNCERTAIN"}
    assert "Models disagree" in req.verification_reason


def test_one_provider_down_each_direction_and_require_dual_flag():
    breaker = CircuitBreakerState()
    ok_json = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "SUPPORTED", "reason": "Supported"}]})

    # Scenario A: Groq fails with 429 rate limit -> Gemini carries Verification
    groq_down = _FakeProvider("groq", [RuntimeError("HTTP 429 rate_limit exceeded")], breaker=breaker)
    gem_ok = _FakeProvider("gemini", [ok_json], breaker=breaker)
    orch_a = CrossModelOrchestrator(providers=[groq_down, gem_ok], require_dual_for_confirmed=False)
    res_a, _ = verify_requirements_batch([_make_claim()], {"MSG-001": "We need an online store for candles."}, use_ai_semantic=True, orchestrator=orch_a)
    assert res_a[0].status == RequirementStatus.CONFIRMED
    assert res_a[0].agreement == "single_model"
    assert "checked by a single model (gemini" in (res_a[0].verification_mode or "")

    # Scenario B: Gemini times out -> Groq carries Verification; with require_dual_for_confirmed=True cannot reach Confirmed!
    breaker2 = CircuitBreakerState()
    groq_ok = _FakeProvider("groq", [ok_json], breaker=breaker2)
    gem_timeout = _FakeProvider("gemini", [TimeoutError("timed out")], breaker=breaker2)
    orch_b = CrossModelOrchestrator(providers=[groq_ok, gem_timeout], require_dual_for_confirmed=True)
    res_b, _ = verify_requirements_batch([_make_claim()], {"MSG-001": "We need an online store for candles."}, use_ai_semantic=True, orchestrator=orch_b)
    assert res_b[0].status == RequirementStatus.PENDING_REVIEW
    assert res_b[0].status != RequirementStatus.CONFIRMED
    assert res_b[0].agreement == "single_model"
    assert "REQUIRE_DUAL_FOR_CONFIRMED" in res_b[0].verification_reason


def test_both_providers_down_falls_back_to_rules():
    breaker = CircuitBreakerState()
    orch = CrossModelOrchestrator(
        providers=[
            _FakeProvider("groq", [RuntimeError("503 down")], breaker=breaker),
            _FakeProvider("gemini", [TimeoutError("timeout")], breaker=breaker),
        ]
    )
    res, _ = verify_requirements_batch(
        [_make_claim()],
        {"MSG-001": "We need an online store for candles with 30 products."},
        use_ai_semantic=True,
        orchestrator=orch,
    )
    assert res[0].agreement == "unavailable"
    assert res[0].verification_mode == "rule_based_fallback"
    assert res[0].status == RequirementStatus.PENDING_REVIEW  # both AI models down -> rules-only confirms nothing automatically
    assert res[0].approved_by_human is False


def test_invalid_json_retries_once_and_circuit_breaker_opens_and_recovers():
    breaker = CircuitBreakerState(failure_threshold=2, cooldown_seconds=0.1)
    valid_payload = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "SUPPORTED", "reason": "Recovered after retry"}]})

    # Attempt 1 bad JSON -> Attempt 2 valid JSON succeeds on retry!
    retry_pv = _FakeProvider("groq", ["{bad json", valid_payload], breaker=breaker)
    r = retry_pv.call_json("sys", "usr", BatchSemanticPayload)
    assert r.ok is True
    assert retry_pv.calls == 2

    # Repeated failures open the circuit breaker and short-circuit without calling _post_json_completion
    failing_pv = _FakeProvider("groq", [RuntimeError("500 internal error"), RuntimeError("500 internal error")], breaker=breaker)
    assert failing_pv.call_json("sys", "usr", BatchSemanticPayload).status == "error"
    assert failing_pv.call_json("sys", "usr", BatchSemanticPayload).status == "error"
    assert failing_pv.calls == 2
    third = failing_pv.call_json("sys", "usr", BatchSemanticPayload)
    assert third.status == "degraded"
    assert failing_pv.calls == 2  # skipped while breaker open

    # Cooldown expiry restores calls
    time.sleep(0.12)
    is_open, _ = breaker.is_open("groq")
    assert is_open is False


def test_extraction_failover_and_simulate_provider_down_flag_and_status_endpoint(client, monkeypatch):
    get_global_breaker().reset()

    extract_json = json.dumps({
        "requirements": [
            {
                "category": "Deliverables",
                "slot_key": "core_deliverable",
                "title": "Online Store",
                "statement": "E-commerce website for candles.",
                "suggested_status": "confirmed",
                "evidence_quote": "e-commerce website for candles",
                "source_message_id": "MSG-001",
            }
        ],
        "suggestions": [],
    })
    batch_json = json.dumps({"verdicts": [{"claim_id": "CLAIM-001", "verdict": "SUPPORTED", "reason": "Explicit ask"}]})

    breaker = CircuitBreakerState()
    primary_down = _FakeProvider("groq", [RuntimeError("HTTP 429")], breaker=breaker)
    secondary_up = _FakeProvider("gemini", [extract_json, batch_json], breaker=breaker)
    orch = CrossModelOrchestrator(providers=[primary_down, secondary_up])

    res = run_analysis_pipeline(
        raw_message="We want an e-commerce website for candles, budget Rs 50,000.",
        category="Website",
        orchestrator=orch,
        allow_sample_mode_label=False,
    )
    assert res.mode == "ai"
    assert "single model (Gemini" in res.mode_notice
    assert res.pipeline_stats.single_model_checks >= 1

    # Simulate provider down flag reflected on GET /api/providers/status with zero secret keys leaked
    monkeypatch.setenv("GROQ_API_KEY", "gsk_secret_1234567890")
    monkeypatch.setenv("GEMINI_API_KEY", "AIza_secret_1234567890")
    monkeypatch.setenv("SIMULATE_PROVIDER_DOWN", "groq")
    get_settings.cache_clear()

    status_resp = client.get("/api/providers/status")
    assert status_resp.status_code == 200
    body = status_resp.json()
    assert body["simulate_provider_down"] == "groq"
    assert "gsk_secret" not in json.dumps(body)
    assert "AIza_secret" not in json.dumps(body)
    groq_entry = next(p for p in body["providers"] if p["provider"] == "groq")
    gem_entry = next(p for p in body["providers"] if p["provider"] == "gemini")
    assert groq_entry["status"] == "simulated_down"
    assert gem_entry["status"] == "healthy"
    assert "single model (Gemini" in body["mode_badge"]
