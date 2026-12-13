"""
Benchmark script evaluating BriefReady vs a plain single-call LLM baseline across
separate Easy and Hard sets, measuring traceability (verifiable quote with exact
character positions), faithfulness, unclear/missing detection, and false flags.

Rule-based fallbacks during an AI run are NEVER mixed into AI metrics: they are
recorded per-sample, excluded from AI aggregates, and counted transparently.
"""

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings  # noqa: E402
from app.services.groq_client import GroqService  # noqa: E402
from app.services.llm_providers import CrossModelOrchestrator, GeminiProvider, GroqProvider, get_global_breaker  # noqa: E402
from app.services.pipeline import run_analysis_pipeline  # noqa: E402
from app.services.trust_layer import EXCLUSION_MARKER_RE, find_quote_char_span  # noqa: E402

DATASET_PATH = Path(__file__).resolve().parent / "dataset.json"
RESULTS_PATH = Path(__file__).resolve().parent / "results.json"
INDIRECT_NEGATION_DATASET_PATH = Path(__file__).resolve().parent / "indirect_negation_dataset.json"
INDIRECT_NEGATION_RESULTS_PATH = Path(__file__).resolve().parent / "indirect_negation_results.json"

_EXCLUSION_CLAUSE_RE = re.compile(
    r"\b(?:out\s+of\s+scope|not\s+needed|not\s+required|will\s+not\s+include|excluded?)\b",
    re.IGNORECASE,
)
_CLAIM_CLAUSE_RE = re.compile(r"(?:[.;!\n,]+|\s*[—–]\s*|\s*--\s*|\s+-\s+)")


def claim_violates_forbidden(title: str, statement: str, forbidden_keywords: List[str]) -> bool:
    """
    Negation-aware forbidden keyword check using the shared EXCLUSION_MARKER_RE constant:
    A forbidden keyword counts ONLY when it appears in an affirmative requirement,
    not in an item stating an exclusion (e.g. 'will not include customer login').
    Applied identically to BriefReady and baseline claims.
    """
    if not forbidden_keywords:
        return False

    claim_text = f"{title} {statement}".lower()
    clauses = [c.strip() for c in _CLAIM_CLAUSE_RE.split(claim_text) if c.strip()] or [claim_text]

    for fb in forbidden_keywords:
        fb_low = fb.strip().lower()
        if not fb_low or fb_low not in claim_text:
            continue

        for clause in clauses:
            idx = clause.find(fb_low)
            if idx == -1:
                continue
            prefix = clause[:idx]
            if EXCLUSION_MARKER_RE.search(prefix) or _EXCLUSION_CLAUSE_RE.search(clause):
                continue
            return True

    return False


def _run_plain_llm_baseline(
    message: str,
    cleaned_source: str,
    category: str,
    forbidden_keywords: List[str],
    groq_service: GroqService,
) -> Dict[str, Any]:
    """
    Plain single-call LLM extraction with NO backend Quote Verification and NO Semantic Verification.
    Fairly asks the LLM to provide verbatim quotes, then measures traceability and forbidden claims
    using the exact same deterministic span matcher.
    """
    if not groq_service.is_available:
        return {"ran": False, "claims_count": 0, "traceable_count": 0, "faithful_count": 0, "unsupported_count": 0}

    system_prompt = (
        "Extract explicit client requirements from the client message as JSON: "
        '{"claims": [{"title": "...", "statement": "...", "quote": "<exact verbatim quote from message>"}]}. '
        "Only include requirements the client actually asked for."
    )
    user_prompt = f"Category: {category}\nMessage:\n{message}"

    parsed = None
    for attempt in range(2):
        try:
            raw = groq_service._call_groq_raw(system_prompt, user_prompt)
            parsed = json.loads(raw)
            break
        except Exception as exc:
            if attempt == 0 and "RateLimitError" in type(exc).__name__:
                import re

                m = re.search(r"try again in\s+([\d.]+)s", str(exc), re.IGNORECASE)
                wait_s = min(float(m.group(1)) + 1.0, 45.0) if m else 20.0
                time.sleep(wait_s)
                continue
            return {"ran": False, "claims_count": 0, "traceable_count": 0, "faithful_count": 0, "unsupported_count": 0}

    claims = parsed.get("claims", []) if isinstance(parsed, dict) else []
    if not isinstance(claims, list):
        claims = []

    traceable = 0
    faithful = 0
    unsupported = 0
    raw_claims: List[Dict[str, Any]] = []
    for c in claims:
        if not isinstance(c, dict):
            continue
        title = str(c.get("title", "") or "")
        statement = str(c.get("statement", "") or "")
        quote = str(c.get("quote", "") or "")
        # Fairly check against either raw message or cleaned message
        found_raw, span_raw, _ = find_quote_char_span(quote, message)
        found_clean, span_clean, _ = find_quote_char_span(quote, cleaned_source)
        has_traceable_quote = (found_raw and span_raw is not None) or (found_clean and span_clean is not None)

        violates_forbidden = claim_violates_forbidden(title, statement, forbidden_keywords)

        if has_traceable_quote:
            traceable += 1
        if has_traceable_quote and not violates_forbidden:
            faithful += 1
        else:
            unsupported += 1

        raw_claims.append(
            {
                "title": title,
                "statement": statement,
                "quote": quote,
                "traceable": has_traceable_quote,
                "violates_forbidden": violates_forbidden,
            }
        )

    return {
        "ran": True,
        "claims_count": len(claims),
        "traceable_count": traceable,
        "faithful_count": faithful,
        "unsupported_count": unsupported,
        "raw_claims": raw_claims,
    }


def _aggregate_group(samples: List[Dict[str, Any]], use_ai: bool) -> Dict[str, Any]:
    """Aggregate metrics for a difficulty group, excluding rule-based fallbacks from AI metrics."""
    if use_ai:
        br_eligible = [s for s in samples if s["actual_mode"] == "ai"]
        br_excluded = len(samples) - len(br_eligible)
        base_eligible = [s for s in samples if s["baseline_ran"]]
        base_excluded = len(samples) - len(base_eligible)
    else:
        br_eligible = list(samples)
        br_excluded = 0
        base_eligible = []
        base_excluded = 0

    if br_eligible:
        total_conf = sum(s["confirmed_count"] for s in br_eligible)
        traceable_conf = sum(s["confirmed_with_real_quote"] for s in br_eligible)
        faithful_conf = sum(s["faithful_confirmed"] for s in br_eligible)
        exp_um = sum(s["unclear_missing_expected"] for s in br_eligible)
        det_um = sum(s["unclear_missing_detected"] for s in br_eligible)
        ff_total = sum(s["false_flags"] for s in br_eligible)

        br_metrics = {
            "samples_evaluated": len(br_eligible),
            "confirmed_total": total_conf,
            "traceable_confirmed_count": traceable_conf,
            "traceability_pct": round((traceable_conf / total_conf * 100.0) if total_conf else 100.0, 1),
            "confirmed_with_real_quote_count": traceable_conf,
            "confirmed_with_real_quote_pct": round((traceable_conf / total_conf * 100.0) if total_conf else 100.0, 1),
            "confirmed_faithfulness_pct": round((faithful_conf / total_conf * 100.0) if total_conf else 100.0, 1),
            "unclear_missing_expected": exp_um,
            "unclear_missing_detected": det_um,
            "unclear_missing_detection_pct": round((det_um / exp_um * 100.0) if exp_um else 100.0, 1),
            "false_flags_total": ff_total,
            "false_flags_per_message": round(ff_total / len(br_eligible), 2),
        }
    else:
        br_metrics = {
            "samples_evaluated": 0,
            "confirmed_total": 0,
            "traceable_confirmed_count": 0,
            "traceability_pct": None,
            "confirmed_with_real_quote_count": 0,
            "confirmed_with_real_quote_pct": None,
            "confirmed_faithfulness_pct": None,
            "unclear_missing_expected": 0,
            "unclear_missing_detected": 0,
            "unclear_missing_detection_pct": None,
            "false_flags_total": 0,
            "false_flags_per_message": None,
        }

    if base_eligible:
        b_total = sum(s["baseline_claims_count"] for s in base_eligible)
        b_traceable = sum(s["baseline_traceable_count"] for s in base_eligible)
        b_faithful = sum(s["baseline_faithful_count"] for s in base_eligible)
        b_unsupported = sum(s["baseline_unsupported"] for s in base_eligible)
        base_metrics = {
            "ran": True,
            "samples_evaluated": len(base_eligible),
            "total_claims": b_total,
            "traceable_claims_count": b_traceable,
            "traceability_pct": round((b_traceable / b_total * 100.0) if b_total else 0.0, 1),
            "faithfulness_pct": round((b_faithful / b_total * 100.0) if b_total else 0.0, 1),
            "unsupported_claims": b_unsupported,
            "unsupported_pct": round((b_unsupported / b_total * 100.0) if b_total else 0.0, 1),
        }
    else:
        base_metrics = {
            "ran": False,
            "samples_evaluated": 0,
            "total_claims": 0,
            "traceable_claims_count": 0,
            "traceability_pct": None,
            "faithfulness_pct": None,
            "unsupported_claims": 0,
            "unsupported_pct": None,
        }

    return {
        "sample_size": len(samples),
        "briefready_excluded_fallback_count": br_excluded,
        "baseline_excluded_count": base_excluded,
        "briefready_metrics": br_metrics,
        "baseline_metrics": base_metrics,
    }


def execute_benchmark(
    use_ai: bool = False,
    include_baseline: bool = False,
    delay_seconds: float = 8.0,
    model_override: str | None = None,
    dataset_items: List[Dict[str, Any]] | None = None,
    ids_filter: set[str] | None = None,
    set_label: str | None = None,
) -> Dict[str, Any]:
    dataset: List[Dict[str, Any]] = (
        list(dataset_items)
        if dataset_items is not None
        else json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    )
    if ids_filter:
        dataset = [item for item in dataset if item.get("id") in ids_filter]
    if model_override:
        os.environ["GROQ_MODEL"] = model_override
        get_settings.cache_clear()
    if use_ai:
        os.environ["GROQ_BENCHMARK_PACING"] = "1"
    settings = get_settings()
    groq = GroqService() if (use_ai and settings.is_groq_configured) else GroqService(completion_fn=None)

    class DisabledGroq(GroqService):
        @property
        def is_available(self) -> bool:
            return False

    per_sample: List[Dict[str, Any]] = []

    for item in dataset:
        svc = groq if (use_ai and settings.is_groq_configured) else DisabledGroq()

        res = run_analysis_pipeline(
            raw_message=item["message"],
            category=item.get("category", "Website"),
            groq_service=svc,
            allow_sample_mode_label=False,
        )

        combined_source = "\n".join(res.sources.values())
        confirmed_reqs = [r for r in res.requirements if r.status.value == "confirmed"]
        forbidden = [k.lower() for k in item.get("forbidden_confirm_keywords", [])]

        sample_confirmed_traceable = 0
        sample_faithful = 0

        for r in confirmed_reqs:
            # Verify exact quote and exact [start, end] character positions
            src_msg = res.sources.get(r.source_message_id or "", combined_source)
            quote_ok, span, _ = find_quote_char_span(r.evidence_quote, src_msg)
            has_exact_span = bool(
                quote_ok
                and r.substring_verified
                and r.char_span is not None
                and len(r.char_span) == 2
                and span is not None
            )
            if has_exact_span:
                sample_confirmed_traceable += 1

            violates_forbidden = claim_violates_forbidden(r.title, r.statement, forbidden)
            if has_exact_span and not violates_forbidden:
                sample_faithful += 1

        by_slot = {r.slot_key: r for r in res.requirements if r.slot_key}
        exp_unclear = item.get("expected_unclear_slots", [])
        exp_missing = item.get("expected_missing_slots", [])
        um_expected = len(exp_unclear) + len(exp_missing)
        um_detected = 0

        for s in exp_unclear:
            rec = by_slot.get(s)
            if rec and rec.status.value in ("unclear", "pending_review", "missing"):
                um_detected += 1

        for s in exp_missing:
            rec = by_slot.get(s)
            if rec and rec.status.value in ("missing", "unclear", "pending_review"):
                um_detected += 1

        sample_false_flags = 0
        if not item.get("expected_contradiction", False):
            sample_false_flags = sum(
                1 for r in res.requirements if r.semantic_verified.value == "contradicted"
            )

        b_res = {"ran": False, "claims_count": 0, "traceable_count": 0, "faithful_count": 0, "unsupported_count": 0}
        if include_baseline and use_ai and settings.is_groq_configured:
            b_res = _run_plain_llm_baseline(
                item["message"],
                combined_source,
                item.get("category", "Website"),
                forbidden,
                groq,
            )

        excluded_from_ai = bool(use_ai and res.mode != "ai")

        per_sample.append(
            {
                "id": item["id"],
                "difficulty": item.get("difficulty", "hard"),
                "label": item["label"],
                "channel": item["channel"],
                "actual_mode": res.mode,
                "excluded_from_ai_metrics": excluded_from_ai,
                "score": res.readiness.overall_score,
                "verdict": res.readiness.verdict,
                "confirmed_count": len(confirmed_reqs),
                "confirmed_with_real_quote": sample_confirmed_traceable,
                "faithful_confirmed": sample_faithful,
                "unclear_missing_expected": um_expected,
                "unclear_missing_detected": um_detected,
                "false_flags": sample_false_flags,
                "caught_count": len(res.pipeline_stats.rejected_claims),
                "baseline_ran": b_res["ran"],
                "baseline_claims_count": b_res["claims_count"],
                "baseline_traceable_count": b_res["traceable_count"],
                "baseline_faithful_count": b_res["faithful_count"],
                "baseline_unsupported": b_res["unsupported_count"] if b_res["ran"] else None,
                "raw_briefready_requirements": [
                    {
                        "requirement_id": r.requirement_id,
                        "slot_key": r.slot_key,
                        "title": r.title,
                        "statement": r.statement,
                        "status": r.status.value,
                        "semantic_verified": r.semantic_verified.value,
                        "substring_verified": r.substring_verified,
                        "evidence_quote": r.evidence_quote,
                        "char_span": list(r.char_span) if r.char_span else None,
                        "previous_value": r.previous_value,
                        "previous_quote": r.previous_quote,
                        "verification_reason": r.verification_reason,
                    }
                    for r in res.requirements
                    if r.status.value != "missing"
                ],
                "raw_rejected_claims": [
                    c.model_dump(mode="json") for c in res.pipeline_stats.rejected_claims
                ],
                "raw_baseline_claims": b_res.get("raw_claims", []),
            }
        )

        if use_ai and delay_seconds > 0:
            time.sleep(delay_seconds)
        print(
            f"Evaluated {item['id']} [{item.get('difficulty', 'hard')}] ({res.mode}) -> "
            f"score={res.readiness.overall_score}, trace={sample_confirmed_traceable}/{len(confirmed_reqs)}",
            flush=True,
        )

    easy_samples = [s for s in per_sample if s["difficulty"] == "easy"]
    hard_samples = [s for s in per_sample if s["difficulty"] == "hard"]

    overall_agg = _aggregate_group(per_sample, use_ai=use_ai)
    easy_agg = _aggregate_group(easy_samples, use_ai=use_ai)
    hard_agg = _aggregate_group(hard_samples, use_ai=use_ai)

    return {
        "run_at": datetime.now(timezone.utc).isoformat(),
        "set_label": set_label or "original",
        "execution_mode": "ai" if (use_ai and settings.is_groq_configured) else "rule_based",
        "model_name": settings.GROQ_MODEL if (use_ai and settings.is_groq_configured) else "deterministic-rules-v1",
        "sample_size": len(dataset),
        "excluded_rule_based_fallback_count": overall_agg["briefready_excluded_fallback_count"],
        "baseline_excluded_count": overall_agg["baseline_excluded_count"],
        "groups": {
            "easy": easy_agg,
            "hard": hard_agg,
        },
        "briefready_metrics": overall_agg["briefready_metrics"],
        "baseline_metrics": overall_agg["baseline_metrics"],
        "targets": {
            "traceability_pct_target": 100.0,
            "confirmed_faithfulness_pct_target": 95.0,
            "unclear_missing_detection_pct_target": 85.0,
            "false_flags_per_message_target_max": 0.25,
        },
        "limits_note": (
            f"{set_label + ': ' if set_label else ''}Small hand-labelled benchmark set (n={len(dataset)}: "
            f"{len(easy_samples)} easy, {len(hard_samples)} hard); results depend on the sample messages "
            "and configured model. Any rule-based fallbacks during an AI run are excluded from AI metrics and counted separately."
        ),
        "samples": per_sample,
    }


def execute_cross_model_benchmark(
    delay_seconds: float = 4.5,
    dataset_path: Path | None = None,
    orchestrator: CrossModelOrchestrator | None = None,
) -> Dict[str, Any]:
    """
    Evaluate ONLY the 8 indirect-negation cases in cross-model parallel Step B mode
    (never re-running on the legacy 25 cases). Records exact API calls made and honest caveats.
    """
    get_global_breaker().reset()
    path = dataset_path or INDIRECT_NEGATION_DATASET_PATH
    cases = json.loads(path.read_text(encoding="utf-8"))

    if orchestrator is None:
        groq_pv = GroqProvider(timeout_seconds=25.0, backoff_cap_seconds=15.0)
        gem_pv = GeminiProvider(timeout_seconds=25.0, backoff_cap_seconds=15.0)
        # Ensure we wrap _post_json_completion call counters cleanly without altering logic
        orchestrator = CrossModelOrchestrator(providers=[groq_pv, gem_pv])

    api_call_counts: Dict[str, int] = {pv.provider_name: 0 for pv in orchestrator.configured_providers}
    for pv in orchestrator.configured_providers:
        orig_post = pv._post_json_completion

        def _make_counted(fn, pname):
            def _wrapped(*args, **kwargs):
                api_call_counts[pname] = api_call_counts.get(pname, 0) + 1
                return fn(*args, **kwargs)
            return _wrapped

        pv._post_json_completion = _make_counted(orig_post, pv.provider_name)  # type: ignore[method-assign]

    rows: List[Dict[str, Any]] = []
    agree_count = 0
    both_evaluated_count = 0
    disagreements: List[Dict[str, Any]] = []
    match_counts: Dict[str, int] = {}

    for idx, item in enumerate(cases):
        combined_map, _ = orchestrator.verify_claims_parallel_batch(
            [
                {
                    "claim_id": item["id"],
                    "claim_title": item["claim_title"],
                    "claim_statement": item["claim_statement"],
                    "surrounding_context": item["message"],
                }
            ]
        )
        comb = combined_map.get(item["id"], {})
        checks = comb.get("checks", [])
        by_provider = {c["provider"]: c for c in checks}
        expected = item["expected_verdict"].upper()

        ok_verdicts = {p: c["verdict"] for p, c in by_provider.items() if c.get("status") == "ok"}
        for p, v in ok_verdicts.items():
            if v == expected:
                match_counts[p] = match_counts.get(p, 0) + 1

        matched_models = [p for p, v in ok_verdicts.items() if v == expected]
        is_agree = comb.get("agreement") == "both_agree"
        if len(ok_verdicts) >= 2:
            both_evaluated_count += 1
            if is_agree:
                agree_count += 1
            else:
                disagreements.append(
                    {
                        "id": item["id"],
                        "phrase_type": item.get("phrase_type"),
                        "expected_verdict": expected,
                        "verdicts": ok_verdicts,
                        "matched_models": matched_models,
                    }
                )

        rows.append(
            {
                "id": item["id"],
                "phrase_type": item.get("phrase_type"),
                "claim_title": item["claim_title"],
                "expected_verdict": expected,
                "combined_verdict": (comb.get("semantic_verdict") or "unavailable").upper(),
                "agreement": comb.get("agreement", "unavailable"),
                "verification_mode": comb.get("verification_mode", ""),
                "matched_models": matched_models,
                "provider_checks": checks,
            }
        )
        print(
            f"[Cross-Model] {item['id']} expected={expected} | verdicts={ok_verdicts} | agreement={comb.get('agreement')}",
            flush=True,
        )
        if delay_seconds > 0 and idx < len(cases) - 1:
            time.sleep(delay_seconds)

    total_calls = sum(api_call_counts.values())
    agreement_rate = round((agree_count / both_evaluated_count) * 100, 2) if both_evaluated_count else 0.0

    return {
        "run_at": datetime.now(timezone.utc).isoformat(),
        "set_label": "indirect_negation_8_cases",
        "sample_size": len(cases),
        "total_api_calls_made": total_calls,
        "api_calls_by_provider": api_call_counts,
        "both_providers_responded_count": both_evaluated_count,
        "agreement_count": agree_count,
        "agreement_rate_pct": agreement_rate,
        "disagreements_count": len(disagreements),
        "disagreements": disagreements,
        "label_match_by_provider": match_counts,
        "caveats": [
            "Two models agreeing does not guarantee correctness.",
            f"The indirect-negation sample is tiny (n={len(cases)}).",
            "Results depend on the specific models accessible on each API key at runtime.",
        ],
        "cases": rows,
    }


def main():
    parser = argparse.ArgumentParser(description="Run BriefReady verification benchmark.")
    parser.add_argument("--cross-model", action="store_true", help="Run ONLY the 8 new indirect-negation cases in cross-model mode.")
    parser.add_argument("--ai", action="store_true", help="Run with Groq AI enabled when GROQ_API_KEY is configured.")
    parser.add_argument("--baseline", action="store_true", help="Also run plain single-call LLM baseline (requires GROQ_API_KEY).")
    parser.add_argument("--model", type=str, default=None, help="Optional single Groq model override for benchmark run.")
    parser.add_argument("--delay", type=float, default=8.0, help="Seconds to wait between samples for rate limits.")
    parser.add_argument("--dataset", type=str, default=None, help="Optional extra/custom dataset JSON path.")
    parser.add_argument("--ids", type=str, default=None, help="Comma-separated list of sample IDs to evaluate.")
    parser.add_argument("--output", type=str, default=None, help="Output JSON path (defaults to benchmark/results.json).")
    parser.add_argument("--set-label", type=str, default=None, help="Label describing the evaluated set.")
    args = parser.parse_args()

    if args.cross_model:
        out_cm = Path(args.output) if args.output else INDIRECT_NEGATION_RESULTS_PATH
        cm_results = execute_cross_model_benchmark(
            delay_seconds=args.delay if args.delay != 8.0 else 4.5,
            dataset_path=Path(args.dataset) if args.dataset else None,
        )
        out_cm.write_text(json.dumps(cm_results, indent=2), encoding="utf-8")
        print(
            f"[Cross-Model Summary] n={cm_results['sample_size']}, api_calls={cm_results['total_api_calls_made']} "
            f"({cm_results['api_calls_by_provider']}), agreement={cm_results['agreement_rate_pct']}%, "
            f"disagreements={cm_results['disagreements_count']}, label_matches={cm_results['label_match_by_provider']}",
            flush=True,
        )
        return

    loaded_items = None
    if args.dataset:
        loaded_items = json.loads(Path(args.dataset).read_text(encoding="utf-8"))
        if args.ids:
            # Also allow mixing IDs from main dataset.json (e.g. BM-10,19,23,25 + unseen post-fix set)
            existing_ids = {item["id"] for item in loaded_items}
            main_items = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
            for item in main_items:
                if item["id"] not in existing_ids:
                    loaded_items.append(item)

    ids_filter = {s.strip() for s in args.ids.split(",") if s.strip()} if args.ids else None
    out_path = Path(args.output) if args.output else RESULTS_PATH

    results = execute_benchmark(
        use_ai=args.ai,
        include_baseline=args.baseline,
        delay_seconds=args.delay,
        model_override=args.model,
        dataset_items=loaded_items,
        ids_filter=ids_filter,
        set_label=args.set_label,
    )
    out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")

    for gname in ("easy", "hard"):
        g = results["groups"][gname]
        bm = g["briefready_metrics"]
        base = g["baseline_metrics"]
        print(
            f"[{gname.upper()}] n={g['sample_size']}, excluded_fallbacks={g['briefready_excluded_fallback_count']} | "
            f"BriefReady trace={bm['traceability_pct']}%, faith={bm['confirmed_faithfulness_pct']}%, "
            f"unclear/missing={bm['unclear_missing_detection_pct']}% | "
            f"Baseline trace={base['traceability_pct']}%, faith={base['faithfulness_pct']}%, "
            f"unsupported={base['unsupported_claims']}/{base['total_claims']}"
        )


if __name__ == "__main__":
    main()
