"""Tests for Backend Trust Layer: Quote verification, Meaning verification, and AI demotion."""

from app.schemas.requirement import (
    ProvenanceType,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    SemanticStatus,
)
from app.services.groq_client import GroqService
from app.services.pipeline import run_analysis_pipeline
from app.services.trust_layer import find_quote_char_span, verify_claim_against_text, verify_requirements_batch


def test_negated_payment_claim_cannot_be_confirmed():
    """
    Required test (1): payment claim against "we don't need online payment":
    quote passes Stage A, meaning check Stage B must NOT allow Confirmed.
    """
    source = "We want a clean portfolio site for our bakery. Note that we don't need online payment at all."
    result = verify_claim_against_text(
        claim_title="Online Payment Integration",
        claim_statement="Enable online payment checkout on the website.",
        evidence_quote="online payment",
        source_text=source,
        use_ai_semantic=False,
    )
    assert result.substring_verified is True
    assert result.char_span is not None
    assert source[result.char_span[0] : result.char_span[1]].lower() == "online payment"
    assert result.semantic_verified == SemanticStatus.CONTRADICTED
    assert result.allowed_status != "confirmed"


def test_unquoted_ai_customer_login_demoted_to_suggestion():
    """
    Required test (2): AI-proposed "customer login" with no client words fails check A
    and is demoted to an AI suggestion (never Confirmed).
    """
    fake_ai_json = """{
      "requirements": [
        {
          "category": "Deliverables",
          "slot_key": "core_deliverable",
          "title": "Clothing Website",
          "statement": "Build an e-commerce website",
          "suggested_status": "confirmed",
          "evidence_quote": "e-commerce website"
        },
        {
          "category": "Scope and Features",
          "title": "Customer Login",
          "statement": "Provide customer login and registration accounts.",
          "suggested_status": "confirmed",
          "evidence_quote": "customer login"
        }
      ],
      "suggestions": []
    }"""

    def mock_groq(_sys, user):
        if "SURROUNDING_CONTEXT" in user:
            return '{"verdict": "SUPPORTED", "reason": "Supported by quote"}'
        return fake_ai_json

    res = run_analysis_pipeline(
        raw_message="We need an e-commerce website for our clothing brand.",
        category="Website",
        groq_service=GroqService(completion_fn=mock_groq),
    )

    # Customer login must NOT appear as confirmed requirement
    login_reqs = [r for r in res.requirements if "login" in r.title.lower()]
    assert len(login_reqs) == 0

    # Customer login must be demoted to ai_suggestions with to_be_confirmed provenance
    login_sugs = [s for s in res.ai_suggestions if "login" in s.title.lower()]
    assert len(login_sugs) == 1
    assert login_sugs[0].provenance == ProvenanceType.TO_BE_CONFIRMED
    assert login_sugs[0].source_claim_rejected is True


def test_quote_normalization_index_map_smart_quotes_and_whitespace():
    """Stage A normalizes case, whitespace, and curly quotes while preserving exact char_span in original."""
    source = 'Client   said: “Use   Razorpay” for checkout.'
    found, span, _ = find_quote_char_span('"use razorpay"', source)
    assert found is True
    assert span is not None
    extracted = source[span[0] : span[1]]
    assert "Razorpay" in extracted
    assert extracted.startswith("“") and extracted.endswith("”")
