"""Cross-model LLM provider abstraction (Groq & Google Gemini) with dynamic model discovery, circuit breaker, retry/backoff, automatic failover, and parallel Step B verification."""

from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import json
import os
import re
import threading
import time
from typing import Any, Dict, List, Optional, Tuple, Type
import httpx
from pydantic import BaseModel, Field, ValidationError

from app.core.config import get_settings
from app.core.errors import logger
from app.core.security import INJECTION_DEFENSE_SYSTEM_INSTRUCTION, wrap_untrusted_client_text

_JSON_BLOCK_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)


def _strip_json_fences(raw_text: str) -> str:
    txt = (raw_text or "").strip()
    m = _JSON_BLOCK_RE.search(txt)
    if m:
        txt = m.group(1).strip()
    if not txt.startswith("{"):
        start = txt.find("{")
        end = txt.rfind("}")
        if start != -1 and end > start:
            txt = txt[start : end + 1]
    return txt


def normalize_model_verdict(raw_verdict: str) -> Optional[str]:
    """Normalize validated model verdict tokens (SUPPORTS/SUPPORTED -> SUPPORTED, CONTRADICTS/CONTRADICTED -> CONTRADICTED)."""
    vu = (raw_verdict or "").strip().upper()
    if vu in ("SUPPORTS", "SUPPORTED"):
        return "SUPPORTED"
    if vu in ("CONTRADICTS", "CONTRADICTED"):
        return "CONTRADICTED"
    if vu == "UNCERTAIN":
        return "UNCERTAIN"
    return None


def display_model_verdict(norm_verdict: str) -> str:
    """Return prompt-aligned label (SUPPORTS | CONTRADICTS | UNCERTAIN | UNAVAILABLE)."""
    vu = (norm_verdict or "").strip().upper()
    if vu in ("SUPPORTED", "SUPPORTS"):
        return "SUPPORTS"
    if vu in ("CONTRADICTED", "CONTRADICTS"):
        return "CONTRADICTS"
    if vu == "UNCERTAIN":
        return "UNCERTAIN"
    return "UNAVAILABLE"


class BatchSemanticItem(BaseModel):
    claim_id: str
    verdict: str  # SUPPORTS | CONTRADICTS | UNCERTAIN (or SUPPORTED | CONTRADICTED)
    reason: str = Field(..., min_length=1, max_length=500)
    message_ids: List[str] = Field(default_factory=list)


class BatchSemanticPayload(BaseModel):
    verdicts: List[BatchSemanticItem] = Field(default_factory=list)


class SingleSemanticPayload(BaseModel):
    verdict: str
    reason: str = Field(..., min_length=1, max_length=500)
    message_ids: List[str] = Field(default_factory=list)


@dataclass
class ProviderCallResult:
    provider: str
    model: str
    ok: bool
    payload: Optional[Any] = None
    status: str = "ok"  # ok | rate_limited | timeout | invalid_json | error | degraded | simulated_down | unavailable
    error_code: Optional[str] = None
    latency_ms: int = 0


class CircuitBreakerState:
    """Thread-safe per-provider failure tracker with timed cooldown."""

    def __init__(self, failure_threshold: int = 3, cooldown_seconds: float = 60.0):
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self._lock = threading.Lock()
        self._failures: Dict[str, int] = {}
        self._open_until: Dict[str, float] = {}
        self._last_error: Dict[str, str] = {}

    def is_open(self, provider: str) -> Tuple[bool, int]:
        with self._lock:
            until = self._open_until.get(provider, 0.0)
            now = time.monotonic()
            if until > now:
                return True, max(1, int(round(until - now)))
            if until and until <= now:
                self._open_until[provider] = 0.0
                self._failures[provider] = 0
            return False, 0

    def record_success(self, provider: str) -> None:
        with self._lock:
            self._failures[provider] = 0
            self._open_until[provider] = 0.0
            self._last_error.pop(provider, None)

    def record_failure(self, provider: str, error_code: str) -> None:
        with self._lock:
            count = self._failures.get(provider, 0) + 1
            self._failures[provider] = count
            self._last_error[provider] = error_code
            if count >= self.failure_threshold:
                self._open_until[provider] = time.monotonic() + self.cooldown_seconds

    def status_snapshot(self, provider: str) -> Dict[str, Any]:
        is_open, remaining = self.is_open(provider)
        with self._lock:
            return {
                "degraded": is_open,
                "cooldown_remaining_s": remaining,
                "consecutive_failures": self._failures.get(provider, 0),
                "last_error": self._last_error.get(provider),
            }

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()
            self._open_until.clear()
            self._last_error.clear()


_GLOBAL_BREAKER = CircuitBreakerState()


def get_global_breaker() -> CircuitBreakerState:
    return _GLOBAL_BREAKER


def _is_simulated_down(provider_name: str) -> bool:
    settings = get_settings()
    sim = (os.getenv("SIMULATE_PROVIDER_DOWN") or settings.SIMULATE_PROVIDER_DOWN or "").strip().lower()
    return sim == provider_name.lower()


def _extract_error_code(exc: Exception) -> Tuple[str, str, Optional[float]]:
    """Classify exception into (status, error_code, retry_after_seconds) without logging message content."""
    if isinstance(exc, (httpx.TimeoutException, TimeoutError)):
        return "timeout", "timeout", None
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code == 429:
            ra = exc.response.headers.get("retry-after")
            try:
                wait = float(ra) if ra else None
            except Exception:
                wait = None
            return "rate_limited", "429", wait
        return "error", f"http_{code}", None
    msg = str(exc).lower()
    if "429" in msg or "rate_limit" in msg or "rate limit" in msg or "resource_exhausted" in msg:
        m = re.search(r"try again in\s+(\d+(?:\.\d+)?)s", msg)
        wait = float(m.group(1)) if m else None
        return "rate_limited", "429", wait
    if "timeout" in msg or "timed out" in msg:
        return "timeout", "timeout", None
    return "error", exc.__class__.__name__, None


class LLMProvider(ABC):
    """Unified JSON-mode LLM provider interface."""

    provider_name: str = "unknown"

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        timeout_seconds: float = 20.0,
        breaker: Optional[CircuitBreakerState] = None,
        backoff_cap_seconds: float = 12.0,
    ):
        self._api_key = (api_key or "").strip()
        self._preferred_model = (model or "").strip()
        self.timeout_seconds = timeout_seconds
        self.breaker = breaker or _GLOBAL_BREAKER
        self.backoff_cap_seconds = backoff_cap_seconds
        self._discovered_model: Optional[str] = None

    @abstractmethod
    def is_configured(self) -> bool:
        ...

    @abstractmethod
    def list_accessible_models(self) -> List[str]:
        ...

    @abstractmethod
    def _post_json_completion(
        self,
        system_prompt: str,
        user_prompt: str,
        model: str,
        max_tokens: int,
    ) -> str:
        ...

    def get_active_model(self) -> str:
        if self._discovered_model:
            return self._discovered_model
        available = self.list_accessible_models() if self.is_configured() else []
        if self._preferred_model and (not available or self._preferred_model in available):
            self._discovered_model = self._preferred_model
            return self._discovered_model
        if available:
            json_capable = self._select_json_capable_model(available)
            self._discovered_model = json_capable
            return self._discovered_model
        return self._preferred_model

    def _select_json_capable_model(self, models: List[str]) -> str:
        return models[0] if models else self._preferred_model

    def call_json(
        self,
        system_prompt: str,
        user_prompt: str,
        schema: Type[BaseModel],
        max_tokens: int = 2048,
    ) -> ProviderCallResult:
        if not self.is_configured():
            return ProviderCallResult(
                provider=self.provider_name,
                model=self._preferred_model or "",
                ok=False,
                status="unavailable",
                error_code="not_configured",
            )
        if _is_simulated_down(self.provider_name):
            return ProviderCallResult(
                provider=self.provider_name,
                model=self._preferred_model or self.get_active_model(),
                ok=False,
                status="simulated_down",
                error_code="simulated_down",
            )
        breaker_open, _rem = self.breaker.is_open(self.provider_name)
        if breaker_open:
            return ProviderCallResult(
                provider=self.provider_name,
                model=self._preferred_model or "",
                ok=False,
                status="degraded",
                error_code="circuit_open",
            )

        model = self.get_active_model()
        t0 = time.perf_counter()
        last_status = "error"
        last_code = "unknown"

        for attempt in range(2):
            try:
                raw_text = self._post_json_completion(
                    system_prompt=system_prompt,
                    user_prompt=user_prompt,
                    model=model,
                    max_tokens=max_tokens,
                )
                cleaned = _strip_json_fences(raw_text)
                data = json.loads(cleaned)
                validated = schema.model_validate(data)
                elapsed = int((time.perf_counter() - t0) * 1000)
                self.breaker.record_success(self.provider_name)
                return ProviderCallResult(
                    provider=self.provider_name,
                    model=model,
                    ok=True,
                    payload=validated,
                    status="ok",
                    latency_ms=elapsed,
                )
            except (json.JSONDecodeError, ValidationError) as val_exc:
                last_status = "invalid_json"
                last_code = val_exc.__class__.__name__
                logger.warning("%s returned invalid JSON (attempt %d): %s", self.provider_name, attempt + 1, last_code)
                if attempt == 0:
                    continue
            except Exception as exc:
                last_status, last_code, retry_after = _extract_error_code(exc)
                logger.warning("%s call failed (attempt %d): %s", self.provider_name, attempt + 1, last_code)
                if attempt == 0 and last_status in ("rate_limited", "timeout"):
                    wait = min(retry_after or 1.5, self.backoff_cap_seconds)
                    if wait > 0:
                        time.sleep(wait)
                    continue
                break

        self.breaker.record_failure(self.provider_name, last_code)
        elapsed = int((time.perf_counter() - t0) * 1000)
        return ProviderCallResult(
            provider=self.provider_name,
            model=model,
            ok=False,
            status=last_status,
            error_code=last_code,
            latency_ms=elapsed,
        )


class GroqProvider(LLMProvider):
    """Groq OpenAI-compatible JSON provider using httpx REST + dynamic model discovery."""

    provider_name = "groq"
    _MODELS_CACHE: Dict[str, List[str]] = {}

    def __init__(self, api_key: Optional[str] = None, model: Optional[str] = None, **kwargs: Any):
        settings = get_settings()
        eff_key = api_key if api_key is not None else settings.GROQ_API_KEY
        eff_model = model if model is not None else settings.GROQ_MODEL
        super().__init__(api_key=eff_key, model=eff_model, **kwargs)

    def is_configured(self) -> bool:
        return bool(self._api_key and self._api_key not in ("your_groq_api_key_here",))

    def list_accessible_models(self) -> List[str]:
        if not self.is_configured():
            return []
        cache_key = self._api_key[-6:]
        if cache_key in self._MODELS_CACHE:
            return list(self._MODELS_CACHE[cache_key])
        try:
            with httpx.Client(timeout=min(self.timeout_seconds, 10.0)) as client:
                resp = client.get(
                    "https://api.groq.com/openai/v1/models",
                    headers={"Authorization": f"Bearer {self._api_key}"},
                )
                resp.raise_for_status()
                items = resp.json().get("data", [])
                chat_models = [
                    str(m["id"])
                    for m in items
                    if isinstance(m, dict)
                    and m.get("id")
                    and not any(skip in str(m["id"]).lower() for skip in ("whisper", "guard", "tts"))
                ]
                self._MODELS_CACHE[cache_key] = chat_models
                return list(chat_models)
        except Exception:
            return [self._preferred_model] if self._preferred_model else []

    def _select_json_capable_model(self, models: List[str]) -> str:
        if self._preferred_model and self._preferred_model in models:
            return self._preferred_model
        for cand in models:
            low = cand.lower()
            if any(k in low for k in ("llama-3.3-70b", "gpt-oss", "qwen", "mixtral", "llama-3.1")):
                return cand
        return models[0] if models else self._preferred_model

    def _post_json_completion(
        self,
        system_prompt: str,
        user_prompt: str,
        model: str,
        max_tokens: int,
    ) -> str:
        eff_max = min(max_tokens, 750) if "qwen" in model.lower() else max_tokens
        with httpx.Client(timeout=self.timeout_seconds) as client:
            resp = client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": model,
                    "temperature": 0.1,
                    "max_tokens": eff_max,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                },
            )
            resp.raise_for_status()
            data = resp.json()
            return str(data["choices"][0]["message"]["content"] or "")


class GeminiProvider(LLMProvider):
    """Google Gemini REST JSON provider using httpx + dynamic model discovery."""

    provider_name = "gemini"
    _MODELS_CACHE: Dict[str, List[str]] = {}

    def __init__(self, api_key: Optional[str] = None, model: Optional[str] = None, **kwargs: Any):
        settings = get_settings()
        eff_key = api_key if api_key is not None else settings.GEMINI_API_KEY
        eff_model = model if model is not None else settings.GEMINI_MODEL
        super().__init__(api_key=eff_key, model=eff_model, **kwargs)

    def is_configured(self) -> bool:
        return bool(self._api_key and self._api_key not in ("your_gemini_api_key_here",))

    def list_accessible_models(self) -> List[str]:
        if not self.is_configured():
            return []
        cache_key = self._api_key[-6:]
        if cache_key in self._MODELS_CACHE:
            return list(self._MODELS_CACHE[cache_key])
        try:
            with httpx.Client(timeout=min(self.timeout_seconds, 10.0)) as client:
                resp = client.get(
                    "https://generativelanguage.googleapis.com/v1beta/models",
                    params={"key": self._api_key},
                )
                resp.raise_for_status()
                items = resp.json().get("models", [])
                usable = []
                for m in items:
                    if not isinstance(m, dict):
                        continue
                    methods = m.get("supportedGenerationMethods") or []
                    name = str(m.get("name") or "").replace("models/", "")
                    if (
                        "generateContent" in methods
                        and "gemini" in name.lower()
                        and not any(skip in name.lower() for skip in ("embedding", "aqa", "imagen", "veo", "tts"))
                    ):
                        usable.append(name)
                self._MODELS_CACHE[cache_key] = usable
                return list(usable)
        except Exception:
            return [self._preferred_model] if self._preferred_model else []

    def _select_json_capable_model(self, models: List[str]) -> str:
        if self._preferred_model and self._preferred_model in models:
            return self._preferred_model
        for cand in models:
            low = cand.lower()
            if "flash" in low and ("2.5" in low or "2.0" in low or "1.5" in low):
                return cand
        return models[0] if models else self._preferred_model

    def _post_json_completion(
        self,
        system_prompt: str,
        user_prompt: str,
        model: str,
        max_tokens: int,
    ) -> str:
        model_id = model.replace("models/", "")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent"
        with httpx.Client(timeout=self.timeout_seconds) as client:
            resp = client.post(
                url,
                params={"key": self._api_key},
                json={
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                    "generationConfig": {
                        "temperature": 0.1,
                        "maxOutputTokens": max_tokens,
                        "responseMimeType": "application/json",
                    },
                },
            )
            resp.raise_for_status()
            data = resp.json()
            candidates = data.get("candidates") or []
            parts = (candidates[0].get("content") or {}).get("parts") or []
            return "".join(str(p.get("text") or "") for p in parts)


class CrossModelOrchestrator:
    """
    Coordinates primary/secondary failover for extraction/generation tasks and
    parallel independent Step B semantic verification across active providers.
    """

    def __init__(
        self,
        providers: Optional[List[LLMProvider]] = None,
        groq_key: Optional[str] = None,
        groq_model: Optional[str] = None,
        gemini_key: Optional[str] = None,
        gemini_model: Optional[str] = None,
        require_dual_for_confirmed: Optional[bool] = None,
    ):
        settings = get_settings()
        if providers is not None:
            self.providers = providers
        else:
            p_map = {
                "groq": GroqProvider(api_key=groq_key, model=groq_model),
                "gemini": GeminiProvider(api_key=gemini_key, model=gemini_model),
            }
            ordered = []
            for name in (settings.LLM_PRIMARY, settings.LLM_SECONDARY):
                k = (name or "").strip().lower()
                if k in p_map and p_map[k] not in ordered:
                    ordered.append(p_map[k])
            for pv in p_map.values():
                if pv not in ordered:
                    ordered.append(pv)
            self.providers = ordered

        self.require_dual_for_confirmed = (
            settings.REQUIRE_DUAL_FOR_CONFIRMED
            if require_dual_for_confirmed is None
            else require_dual_for_confirmed
        )

    @property
    def configured_providers(self) -> List[LLMProvider]:
        return [p for p in self.providers if p.is_configured()]

    @property
    def is_available(self) -> bool:
        return len(self.configured_providers) > 0

    def call_with_failover(
        self,
        system_prompt: str,
        user_prompt: str,
        schema: Type[BaseModel],
        max_tokens: int = 2048,
    ) -> Tuple[Optional[Any], List[Dict[str, Any]]]:
        """Try primary provider, failing over automatically to secondary on error/timeout/429/simulated_down."""
        attempts: List[Dict[str, Any]] = []
        for pv in self.configured_providers:
            res = pv.call_json(system_prompt, user_prompt, schema, max_tokens=max_tokens)
            attempts.append(
                {
                    "provider": res.provider,
                    "model": res.model,
                    "status": res.status,
                    "error_code": res.error_code,
                    "latency_ms": res.latency_ms,
                }
            )
            if res.ok and res.payload is not None:
                return res.payload, attempts
        return None, attempts

    def verify_claims_parallel_batch(
        self,
        claim_contexts: List[Dict[str, str]],
    ) -> Tuple[Dict[str, Dict[str, Any]], List[Dict[str, Any]]]:
        """
        Run Step B across ALL configured providers independently & in parallel using 1 batched call per provider
        (falling back to per-claim calls only if batch JSON validation fails for that provider).
        Returns (combined_by_claim_id, provider_run_summaries).
        """
        active = self.configured_providers
        if not active or not claim_contexts:
            return {}, []

        sys_batch = (
            f"{INJECTION_DEFENSE_SYSTEM_INSTRUCTION}\n\n"
            "You are an impartial semantic verification judge. "
            "Evaluate EACH requirement claim independently against its surrounding client sentences. "
            "Set verdict='SUPPORTS' ONLY when the client clearly states concrete intent supporting the claim. "
            "Set verdict='CONTRADICTS' when the client negates, rejects, defers (e.g. 'skip X', 'fine without X for now', 'can wait', 'not needed', 'decided against', 'not a priority'), or contradicts it. "
            "Set verdict='UNCERTAIN' when vague, tentative ('maybe'/'might'), competitor-comparison only, or ambiguous without concrete numbers/specs. "
            'Return strict JSON: {"verdicts": [{"claim_id": "<exact id>", "verdict": "SUPPORTS"|"CONTRADICTS"|"UNCERTAIN", "reason": "<short reason>", "message_ids": ["<source_message_id>"]}]}.'
        )
        claim_msg_map = {
            c["claim_id"]: ([c["source_message_id"]] if c.get("source_message_id") else [])
            for c in claim_contexts
        }
        blocks = []
        for item in claim_contexts:
            wrapped = wrap_untrusted_client_text(item["surrounding_context"], label=f"CONTEXT_{item['claim_id']}")
            msg_ref = item.get("source_message_id") or "MSG-001"
            blocks.append(
                f"CLAIM_ID: {item['claim_id']}\n"
                f"SOURCE_MESSAGE_ID: {msg_ref}\n"
                f"Title: {item['claim_title']}\n"
                f"Statement: {item['claim_statement']}\n"
                f"{wrapped}"
            )
        user_batch = "\n\n---\n\n".join(blocks)

        def _run_one_provider(pv: LLMProvider) -> Dict[str, Any]:
            res = pv.call_json(sys_batch, user_batch, BatchSemanticPayload, max_tokens=1600)
            per_claim: Dict[str, Dict[str, Any]] = {}
            if res.ok and res.payload is not None:
                for v in res.payload.verdicts:
                    norm_v = normalize_model_verdict(v.verdict)
                    if norm_v in ("SUPPORTED", "CONTRADICTED", "UNCERTAIN"):
                        mids = [str(m) for m in (v.message_ids or []) if str(m).strip()] or claim_msg_map.get(v.claim_id, [])
                        per_claim[v.claim_id] = {
                            "provider": res.provider,
                            "model": res.model,
                            "verdict": norm_v,
                            "display_verdict": display_model_verdict(norm_v),
                            "reason": v.reason.strip(),
                            "message_ids": mids,
                            "latency_ms": res.latency_ms,
                            "status": "ok",
                            "error_code": None,
                        }

            # Fallback per-claim ONLY if batch response failed invalid_json/schema OR omitted claim_ids while provider is up
            missing_items = [
                c for c in claim_contexts if c["claim_id"] not in per_claim
            ]
            if missing_items and res.status in ("ok", "invalid_json"):
                sys_single = (
                    f"{INJECTION_DEFENSE_SYSTEM_INSTRUCTION}\n\n"
                    "You are an impartial semantic verification judge. "
                    "Decide if surrounding client sentences SUPPORTS the claim, CONTRADICTS/defers it, or leave it UNCERTAIN. "
                    'Return strict JSON: {"verdict": "SUPPORTS"|"CONTRADICTS"|"UNCERTAIN", "reason": "<short reason>", "message_ids": ["<id>"]}.'
                )
                for item in missing_items:
                    single_usr = (
                        f"Source Message ID: {item.get('source_message_id') or 'MSG-001'}\n"
                        f"Claim Title: {item['claim_title']}\n"
                        f"Claim Statement: {item['claim_statement']}\n\n"
                        f"{wrap_untrusted_client_text(item['surrounding_context'], label='SURROUNDING_CONTEXT')}"
                    )
                    s_res = pv.call_json(sys_single, single_usr, SingleSemanticPayload, max_tokens=200)
                    if s_res.ok and s_res.payload is not None:
                        norm_v = normalize_model_verdict(s_res.payload.verdict)
                        if norm_v in ("SUPPORTED", "CONTRADICTED", "UNCERTAIN"):
                            mids = [str(m) for m in (s_res.payload.message_ids or []) if str(m).strip()] or claim_msg_map.get(item["claim_id"], [])
                            per_claim[item["claim_id"]] = {
                                "provider": s_res.provider,
                                "model": s_res.model,
                                "verdict": norm_v,
                                "display_verdict": display_model_verdict(norm_v),
                                "reason": s_res.payload.reason.strip(),
                                "message_ids": mids,
                                "latency_ms": s_res.latency_ms,
                                "status": "ok",
                                "error_code": None,
                            }
                    else:
                        per_claim[item["claim_id"]] = {
                            "provider": s_res.provider,
                            "model": s_res.model,
                            "verdict": "UNAVAILABLE",
                            "display_verdict": "UNAVAILABLE",
                            "reason": f"Provider {s_res.provider} failed ({s_res.error_code or s_res.status}).",
                            "message_ids": claim_msg_map.get(item["claim_id"], []),
                            "latency_ms": s_res.latency_ms,
                            "status": s_res.status,
                            "error_code": s_res.error_code,
                        }
            elif not res.ok:
                for item in claim_contexts:
                    per_claim[item["claim_id"]] = {
                        "provider": res.provider,
                        "model": res.model,
                        "verdict": "UNAVAILABLE",
                        "display_verdict": "UNAVAILABLE",
                        "reason": f"Provider {res.provider} unavailable ({res.error_code or res.status}).",
                        "message_ids": claim_msg_map.get(item["claim_id"], []),
                        "latency_ms": res.latency_ms,
                        "status": res.status,
                        "error_code": res.error_code,
                    }

            return {
                "provider": pv.provider_name,
                "model": res.model or pv.get_active_model(),
                "status": "ok" if any(x["status"] == "ok" for x in per_claim.values()) else res.status,
                "error_code": res.error_code if res.status != "ok" else None,
                "per_claim": per_claim,
            }

        with ThreadPoolExecutor(max_workers=max(1, len(active))) as pool:
            provider_results = list(pool.map(_run_one_provider, active))

        combined: Dict[str, Dict[str, Any]] = {}
        for item in claim_contexts:
            cid = item["claim_id"]
            checks = [pr["per_claim"][cid] for pr in provider_results if cid in pr["per_claim"]]
            combined[cid] = combine_provider_verdicts(
                checks,
                require_dual_for_confirmed=self.require_dual_for_confirmed,
            )

        summaries = [
            {
                "provider": pr["provider"],
                "model": pr["model"],
                "status": pr["status"],
                "error_code": pr["error_code"],
            }
            for pr in provider_results
        ]
        return combined, summaries


def combine_provider_verdicts(
    checks: List[Dict[str, Any]],
    require_dual_for_confirmed: bool = False,
) -> Dict[str, Any]:
    """
    Deterministic verdict combiner:
    - Both SUPPORTED -> supported
    - Both CONTRADICTED -> contradicted
    - Any disagreement -> uncertain + force_pending_review=True (agreement='disagree')
    - Single healthy model -> use that model's verdict unless require_dual_for_confirmed blocks Confirmed
    - Zero healthy models -> unavailable (caller falls back to rule-based semantic check)
    """
    ok_checks = [c for c in checks if c.get("status") == "ok" and normalize_model_verdict(c.get("verdict") or "") in ("SUPPORTED", "CONTRADICTED", "UNCERTAIN")]

    if len(ok_checks) >= 2:
        v0 = normalize_model_verdict(ok_checks[0]["verdict"]) or "UNCERTAIN"
        v1 = normalize_model_verdict(ok_checks[1]["verdict"]) or "UNCERTAIN"
        d0, d1 = display_model_verdict(v0), display_model_verdict(v1)
        p0, p1 = ok_checks[0]["provider"], ok_checks[1]["provider"]
        if v0 == v1:
            verdict_lower = v0.lower()
            return {
                "semantic_verdict": verdict_lower,
                "agreement": "both_agree",
                "verification_mode": f"dual_model ({p0} + {p1})",
                "force_pending_review": v0 == "CONTRADICTED",
                "reason": f"Both {p0} and {p1} returned {d0}: {ok_checks[0]['reason']}",
                "checks": checks,
            }
        # Any disagreement (including SUPPORTED vs UNCERTAIN or SUPPORTED vs CONTRADICTED) -> Pending Review
        return {
            "semantic_verdict": "uncertain",
            "agreement": "disagree",
            "verification_mode": f"dual_model ({p0} vs {p1})",
            "force_pending_review": True,
            "reason": (
                f"Models disagree ({p0}: {d0} — {ok_checks[0]['reason']}; "
                f"{p1}: {d1} — {ok_checks[1]['reason']}). Human review needed."
            ),
            "checks": checks,
        }

    if len(ok_checks) == 1:
        only = ok_checks[0]
        v = normalize_model_verdict(only["verdict"]) or "UNCERTAIN"
        dv = display_model_verdict(v)
        pname = only["provider"]
        label = f"SINGLE_MODEL_VERIFIED — checked by a single model ({pname}: {only.get('model') or pname})"
        failed_others = [c for c in checks if c.get("status") != "ok"]
        fail_note = ""
        if failed_others:
            f0 = failed_others[0]
            fail_note = f"; {f0['provider']} {f0.get('error_code') or f0.get('status')}"

        if require_dual_for_confirmed and v == "SUPPORTED":
            return {
                "semantic_verdict": "uncertain",
                "agreement": "single_model",
                "verification_mode": label,
                "force_pending_review": True,
                "reason": f"SINGLE_MODEL_VERIFIED ({dv} by {pname}{fail_note}), but REQUIRE_DUAL_FOR_CONFIRMED requires 2 agreeing models before confirming.",
                "checks": checks,
            }
        return {
            "semantic_verdict": v.lower(),
            "agreement": "single_model",
            "verification_mode": label,
            "force_pending_review": v == "CONTRADICTED",
            "reason": f"SINGLE_MODEL_VERIFIED ({pname}: {only.get('model') or pname}{fail_note}): {only['reason']}",
            "checks": checks,
        }

    return {
        "semantic_verdict": "unavailable",
        "agreement": "unavailable",
        "verification_mode": "rule_based_fallback",
        "force_pending_review": bool(checks),
        "reason": "Both AI verification models failed or unavailable; downgraded to rules-only verification (cannot confirm automatically).",
        "checks": checks,
    }


def get_providers_status_snapshot(
    groq_key_override: Optional[str] = None,
    groq_model_override: Optional[str] = None,
) -> Dict[str, Any]:
    """Inspect health/configuration of Groq & Gemini without exposing secret keys."""
    settings = get_settings()
    breaker = get_global_breaker()
    sim = (os.getenv("SIMULATE_PROVIDER_DOWN") or settings.SIMULATE_PROVIDER_DOWN or "").strip().lower()

    providers_list: List[Dict[str, Any]] = []
    for pv in (
        GroqProvider(api_key=groq_key_override, model=groq_model_override),
        GeminiProvider(),
    ):
        cfg = pv.is_configured()
        snap = breaker.status_snapshot(pv.provider_name)
        is_sim = sim == pv.provider_name
        if not cfg:
            status = "unconfigured"
        elif is_sim:
            status = "simulated_down"
        elif snap["degraded"]:
            status = "degraded"
        else:
            status = "healthy"
        providers_list.append(
            {
                "provider": pv.provider_name,
                "configured": cfg,
                "status": status,
                "model": pv._preferred_model,
                "cooldown_remaining_s": snap["cooldown_remaining_s"],
                "last_error": snap["last_error"],
            }
        )

    healthy = [p for p in providers_list if p["status"] == "healthy"]
    down_notes = [
        f"{p['provider'].capitalize()} {'simulated down' if p['status'] == 'simulated_down' else p.get('last_error') or p['status']}"
        for p in providers_list
        if p["configured"] and p["status"] != "healthy"
    ]

    if len(healthy) >= 2:
        mode = "ai"
        mode_badge = "AI mode: 2 models"
    elif len(healthy) == 1:
        mode = "ai"
        h_name = healthy[0]["provider"].capitalize()
        suffix = f"; {'; '.join(down_notes)}" if down_notes else ""
        mode_badge = f"AI mode: single model ({h_name}{suffix})"
    else:
        mode = "rule_based"
        mode_badge = "AI unavailable, rule-based results only"

    return {
        "mode": mode,
        "mode_badge": mode_badge,
        "primary": settings.LLM_PRIMARY,
        "secondary": settings.LLM_SECONDARY,
        "require_dual_for_confirmed": settings.REQUIRE_DUAL_FOR_CONFIRMED,
        "simulate_provider_down": sim,
        "providers": providers_list,
    }
