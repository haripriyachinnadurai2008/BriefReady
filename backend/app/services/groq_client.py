"""Groq API client with strict JSON validation, single retry, prompt-injection defense, and safe fallback."""

import json
import os
import re
import time
from typing import Any, Callable, List, Optional, Tuple
from pydantic import BaseModel, Field, ValidationError

from app.core.config import get_settings
from app.core.errors import logger
from app.core.security import INJECTION_DEFENSE_SYSTEM_INSTRUCTION, wrap_untrusted_client_text
from app.schemas.requirement import (
    PriorityLevel,
    RequirementCategory,
    RiskLevel,
    SemanticStatus,
)


class GroqExtractedItem(BaseModel):
    category: RequirementCategory
    slot_key: Optional[str] = None
    title: str = Field(..., min_length=1, max_length=200)
    statement: str = Field(..., min_length=1, max_length=1000)
    suggested_status: str = "pending_review"  # backend Trust Layer decides final confirmed status
    evidence_quote: str = ""
    source_message_id: Optional[str] = None
    risk_level: RiskLevel = RiskLevel.MEDIUM
    priority: PriorityLevel = PriorityLevel.IMPORTANT
    blocks: List[str] = Field(default_factory=list)


class GroqSuggestionItem(BaseModel):
    category: RequirementCategory = RequirementCategory.SCOPE_FEATURES
    title: str = Field(..., min_length=1, max_length=200)
    statement: str = Field(..., min_length=1, max_length=1000)
    rationale: str = ""
    priority: PriorityLevel = PriorityLevel.NICE_TO_KNOW
    blocks: List[str] = Field(default_factory=list)


class GroqExtractionPayload(BaseModel):
    requirements: List[GroqExtractedItem] = Field(default_factory=list)
    suggestions: List[GroqSuggestionItem] = Field(default_factory=list)


class GroqSemanticPayload(BaseModel):
    verdict: str  # SUPPORTED | CONTRADICTED | UNCERTAIN
    reason: str = Field(..., min_length=1, max_length=500)


class GroqService:
    """Encapsulates Groq LLM calls with zero tools, strict JSON, and 1-retry fallback."""

    def __init__(
        self,
        completion_fn: Optional[Callable[[str, str], str]] = None,
        api_key_override: Optional[str] = None,
        model_override: Optional[str] = None,
    ):
        """Allow injecting completion_fn for deterministic unit testing."""
        self._injected_fn = completion_fn
        self._api_key_override = (api_key_override or "").strip() or None
        self._model_override = (model_override or "").strip() or None

    @property
    def is_available(self) -> bool:
        if self._injected_fn is not None:
            return True
        return bool(self._api_key_override or get_settings().is_groq_configured)

    def _call_groq_raw(
        self,
        system_prompt: str,
        user_prompt: str,
        max_tokens_override: Optional[int] = None,
    ) -> str:
        if self._injected_fn is not None:
            return self._injected_fn(system_prompt, user_prompt)

        settings = get_settings()
        api_key = self._api_key_override or settings.GROQ_API_KEY
        model = self._model_override or settings.GROQ_MODEL
        if not (api_key and api_key.strip()):
            raise RuntimeError("GROQ_API_KEY is not configured")

        from groq import Groq

        client = Groq(api_key=api_key.strip(), timeout=20.0)
        max_out = max_tokens_override or (750 if "qwen" in model.lower() else 4096)
        completion = client.chat.completions.create(
            model=model,
            temperature=0.1,
            max_tokens=max_out,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        )
        return completion.choices[0].message.content or ""

    def _run_with_retry_and_validate(
        self,
        system_prompt: str,
        user_prompt: str,
        schema_cls: type[BaseModel],
        max_tokens_override: Optional[int] = None,
    ) -> Tuple[Optional[BaseModel], Optional[str]]:
        """Call model, validate strict JSON with Pydantic, retry once on invalid JSON/schema."""
        last_error = None
        for attempt in range(3):
            try:
                prompt_to_send = user_prompt
                if attempt > 0 and last_error and last_error.startswith("invalid_json"):
                    prompt_to_send = (
                        user_prompt
                        + "\n\nREMINDER: Your previous output was invalid JSON or did not match the schema. "
                        "Return ONLY valid JSON matching the exact schema."
                    )
                raw = self._call_groq_raw(
                    system_prompt,
                    prompt_to_send,
                    max_tokens_override=max_tokens_override,
                )
                data = json.loads(raw)
                validated = schema_cls.model_validate(data)
                return validated, None
            except (json.JSONDecodeError, ValidationError, ValueError) as exc:
                last_error = f"invalid_json_or_schema:{type(exc).__name__}:{str(exc)[:300]}"
                logger.warning("Groq JSON validation failed on attempt %d: %s", attempt + 1, last_error)
                if attempt >= 1:
                    break
            except Exception as exc:
                err_name = type(exc).__name__
                if "RateLimitError" in err_name and attempt < 2 and self._injected_fn is None:
                    wait_sec = 8.0
                    if os.environ.get("GROQ_BENCHMARK_PACING") == "1":
                        m = re.search(r"try again in\s+([\d.]+)s", str(exc), re.IGNORECASE)
                        if m:
                            wait_sec = min(float(m.group(1)) + 1.0, 45.0)
                        else:
                            wait_sec = 22.0
                    logger.warning("Groq rate limit hit; retrying after %.1fs.", wait_sec)
                    time.sleep(wait_sec)
                    continue
                last_error = f"groq_call_failed:{err_name}:{str(exc)[:300]}"
                logger.warning("Groq API call failed: %s", last_error)
                break
        return None, last_error

    def build_extraction_prompts(
        self,
        cleaned_messages_text: str,
        category: str,
    ) -> Tuple[str, str]:
        """Build injection-defended system + user prompts for requirement extraction."""
        allowed_categories = ", ".join(c.value for c in RequirementCategory)
        system_prompt = (
            f"{INJECTION_DEFENSE_SYSTEM_INSTRUCTION}\n\n"
            "You are a software project analyst for websites and apps. "
            "Messages may include headers [MSG-xxx | role=CLIENT|BUILDER|OTHER | sender=... | ts=...]. "
            "ONLY messages with role=CLIENT (or single-speaker messages without speaker roles) may be used as evidence for 'requirements'. "
            "Messages with role=BUILDER or role=OTHER are context for interpretation only and NEVER count as client evidence; put any builder-proposed idea not confirmed in a CLIENT message into 'suggestions'. "
            "Extract ONLY what is explicitly stated in CLIENT messages using exact contiguous verbatim substrings "
            "copied character-for-character from the client message as evidence_quote (never use '...' or alter/insert words). Never invent deadlines, budgets, or features. "
            "Put helpful unrequested ideas into 'suggestions', NEVER into 'requirements'. "
            "Mark vague/subjective statements (e.g. 'modern', 'quickly', 'reasonable budget') as suggested_status='unclear'. "
            f"Allowed requirement categories (exact strings): [{allowed_categories}].\n"
            "Valid slot_key values (or null): core_deliverable, project_overview, core_features, "
            "design_direction, target_deadline, content_assets, technical_requirements, hosting_deployment, budget.\n"
            "IMPORTANT: When the client states what product to build (e.g. website, web app, mobile app, e-commerce store), "
            "always include a requirement with slot_key='core_deliverable' and category='Deliverables' separate from 'project_overview'. "
            "For design style (e.g. sleek/modern/reference sites), use slot_key='design_direction' and category='Pages/Screens'.\n"
            "Return JSON strictly matching this shape:\n"
            '{"requirements": [{"category": "<allowed category>", "slot_key": "<slot_key or null>", '
            '"title": "<short title>", "statement": "<clear statement>", '
            '"suggested_status": "confirmed"|"unclear"|"pending_review", '
            '"evidence_quote": "<exact verbatim substring from message>", '
            '"source_message_id": "<exact message_id from input, e.g. MSG-001 or REPLY-001-001>", '
            '"risk_level": "high"|"medium"|"low", '
            '"priority": "blocking"|"important"|"nice_to_know", '
            '"blocks": ["Quote"]}], '
            '"suggestions": [{"category": "<allowed category>", "title": "<title>", '
            '"statement": "<suggestion>", "rationale": "<why>", '
            '"priority": "nice_to_know"|"important", "blocks": ["Scope"]}]}.'
        )

        wrapped = wrap_untrusted_client_text(cleaned_messages_text, label="CLIENT_MESSAGE")
        user_prompt = (
            f"Project Category: {category}\n"
            "Analyze the untrusted client message below and return strict JSON.\n\n"
            f"{wrapped}"
        )
        return system_prompt, user_prompt

    def extract_requirements(
        self,
        cleaned_messages_text: str,
        category: str,
    ) -> Tuple[Optional[GroqExtractionPayload], Optional[str]]:
        """Extract candidate requirements and separate AI suggestions as strict JSON."""
        if not self.is_available:
            return None, "groq_not_configured"

        system_prompt, user_prompt = self.build_extraction_prompts(cleaned_messages_text, category)
        parsed, err = self._run_with_retry_and_validate(system_prompt, user_prompt, GroqExtractionPayload)
        return parsed, err  # type: ignore[return-value]

    def verify_semantic_meaning(
        self,
        claim_title: str,
        claim_statement: str,
        surrounding_context: str,
    ) -> Tuple[Optional[GroqSemanticPayload], Optional[str]]:
        """Separate LLM call that sees ONLY the claim and surrounding sentences."""
        if not self.is_available:
            return None, "groq_not_configured"

        system_prompt = (
            f"{INJECTION_DEFENSE_SYSTEM_INSTRUCTION}\n\n"
            "You are an impartial semantic verification judge. "
            "You are given a single requirement claim and the surrounding client sentences. "
            "Decide whether the client sentences SUPPORT the claim with concrete intent, CONTRADICT it (e.g. negation like 'we don't need X'), "
            "or leave it UNCERTAIN (vague, subjective, or ambiguous phrasing like 'soon', 'quickly', 'modern', 'sleek', 'reasonable budget' without numbers or references). "
            'Return strict JSON: {"verdict": "SUPPORTED" | "CONTRADICTED" | "UNCERTAIN", "reason": "<short explanation>"}.'
        )
        wrapped_context = wrap_untrusted_client_text(surrounding_context, label="SURROUNDING_CONTEXT")
        user_prompt = (
            f"Claim Title: {claim_title}\n"
            f"Claim Statement: {claim_statement}\n\n"
            f"{wrapped_context}"
        )

        parsed, err = self._run_with_retry_and_validate(
            system_prompt,
            user_prompt,
            GroqSemanticPayload,
            max_tokens_override=180,
        )
        if parsed is None:
            return None, err

        verdict_upper = parsed.verdict.strip().upper()
        if verdict_upper not in {"SUPPORTED", "CONTRADICTED", "UNCERTAIN"}:
            return None, "invalid_verdict_value"

        parsed.verdict = verdict_upper  # type: ignore[union-attr]
        return parsed, None  # type: ignore[return-value]
