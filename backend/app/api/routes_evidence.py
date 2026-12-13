"""Evidence & benchmark results routes for /evidence."""

import json
from pathlib import Path
from fastapi import APIRouter
from pydantic import BaseModel

from app.core.config import get_settings

router = APIRouter(prefix="/api", tags=["evidence"])

ROOT_DIR = Path(__file__).resolve().parents[3]
BENCHMARK_DIR = ROOT_DIR / "benchmark"
RESULTS_PATH = BENCHMARK_DIR / "results.json"
POST_FIX_RESULTS_PATH = BENCHMARK_DIR / "post_fix_results.json"
CROSS_MODEL_RESULTS_PATH = BENCHMARK_DIR / "indirect_negation_results.json"


def _load_json_if_exists(path: Path) -> dict | None:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
    return None


def _load_post_fix_results() -> dict | None:
    return _load_json_if_exists(POST_FIX_RESULTS_PATH)


def _load_cross_model_results() -> dict | None:
    return _load_json_if_exists(CROSS_MODEL_RESULTS_PATH)


class RunBenchmarkRequest(BaseModel):
    use_ai: bool = False


def _load_or_generate_results() -> dict:
    if RESULTS_PATH.exists():
        try:
            return json.loads(RESULTS_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass

    if str(ROOT_DIR) not in __import__("sys").path:
        __import__("sys").path.insert(0, str(ROOT_DIR))
    from benchmark.run_benchmark import execute_benchmark

    results = execute_benchmark(use_ai=False, include_baseline=False, delay_seconds=0.0)
    RESULTS_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
    return results


@router.get("/evidence")
def get_evidence_benchmark():
    """Return real measured benchmark metrics saved in benchmark/results.json."""
    settings = get_settings()
    data = _load_or_generate_results()
    return {
        "groq_configured": settings.is_groq_configured,
        "gemini_configured": settings.is_gemini_configured,
        "configured_model": settings.GROQ_MODEL,
        "gemini_model": settings.GEMINI_MODEL,
        "post_fix_results": _load_post_fix_results(),
        "cross_model_results": _load_cross_model_results(),
        **data,
    }


@router.post("/evidence/run")
def run_evidence_benchmark(payload: RunBenchmarkRequest):
    """
    Execute the benchmark safely (rule-based runs instantly offline; AI mode runs
    only when Groq is configured and uses small delays for rate-limit safety).
    """
    if str(ROOT_DIR) not in __import__("sys").path:
        __import__("sys").path.insert(0, str(ROOT_DIR))
    from benchmark.run_benchmark import execute_benchmark

    settings = get_settings()
    run_ai = payload.use_ai and settings.is_groq_configured
    results = execute_benchmark(
        use_ai=run_ai,
        include_baseline=run_ai,
        delay_seconds=0.35 if run_ai else 0.0,
    )
    RESULTS_PATH.write_text(json.dumps(results, indent=2), encoding="utf-8")
    return {
        "groq_configured": settings.is_groq_configured,
        "gemini_configured": settings.is_gemini_configured,
        "configured_model": settings.GROQ_MODEL,
        "gemini_model": settings.GEMINI_MODEL,
        "post_fix_results": _load_post_fix_results(),
        "cross_model_results": _load_cross_model_results(),
        **results,
    }
