"""Vague-term dictionary that forces ambiguous client phrasing into Unclear status."""

from typing import Dict, List

# Vague terms mapped by domain so we can force Unclear when concrete metrics/specs are absent
VAGUE_DESIGN_TERMS: List[str] = [
    "modern",
    "attractive",
    "nice",
    "clean",
    "sleek",
    "beautiful",
    "eye-catching",
    "professional",
    "good looking",
    "good-looking",
    "user-friendly",
    "user friendly",
    "intuitive",
    "simple",
    "premium look",
    "fresh",
    "stylish",
    "cool",
]

VAGUE_TIMELINE_TERMS: List[str] = [
    "quickly",
    "quick",
    "soon",
    "asap",
    "urgent",
    "urgently",
    "at the earliest",
    "as soon as possible",
    "fast",
    "shortly",
    "right away",
    "early",
    "soonest",
]

VAGUE_BUDGET_TERMS: List[str] = [
    "reasonable budget",
    "reasonable",
    "affordable",
    "flexible budget",
    "flexible",
    "low budget",
    "tight budget",
    "economical",
    "competitive price",
    "best price",
    "good price",
    "minimal cost",
    "not too expensive",
    "standard budget",
]

VAGUE_SCOPE_TERMS: List[str] = [
    "complete",
    "everything needed",
    "all standard features",
    "usual features",
    "etc",
    "and more",
    "full package",
    "end to end",
    "end-to-end",
    "all features",
]

ALL_VAGUE_TERMS: Dict[str, List[str]] = {
    "design": VAGUE_DESIGN_TERMS,
    "deadline": VAGUE_TIMELINE_TERMS,
    "budget": VAGUE_BUDGET_TERMS,
    "scope": VAGUE_SCOPE_TERMS,
}


def find_vague_terms(text: str, domain: str | None = None) -> List[str]:
    """Return matching vague terms found in text (case-insensitive word/phrase search)."""
    lowered = text.lower()
    terms_to_check = (
        ALL_VAGUE_TERMS.get(domain, [])
        if domain
        else [term for group in ALL_VAGUE_TERMS.values() for term in group]
    )
    found: List[str] = []
    for term in terms_to_check:
        # Check word boundaries for single words or substring for phrases
        if " " in term or "-" in term:
            if term in lowered:
                found.append(term)
        else:
            import re

            if re.search(rf"\b{re.escape(term)}\b", lowered):
                found.append(term)
    return found
