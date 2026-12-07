"""Backend Trust Layer: Stage A Quote Verification + Stage B Meaning Verification + Gate."""

import re
from typing import List, Optional, Tuple

from app.rules.vague_terms import find_vague_terms
from app.schemas.analysis import VerifyClaimResponse
from app.schemas.requirement import (
    ProvenanceType,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
)
from app.services.groq_client import GroqService

_QUOTE_TRANSLATION = {
    "“": '"',
    "”": '"',
    "„": '"',
    "‘": "'",
    "’": "'",
    "‚": "'",
    "–": "-",
    "—": "-",
}

EXCLUSION_MARKERS: Tuple[str, ...] = (
    "will not include",
    "out of scope",
    "not required",
    "not needed",
    "not include",
    "must not",
    "don't need",
    "do not need",
    "does not need",
    "don't want",
    "do not want",
    "does not want",
    "don't",
    "do not",
    "does not",
    "exclusions",
    "exclusion",
    "excluded",
    "exclude",
    "without",
    "never",
    "not",
    "no",
)
EXCLUSION_MARKER_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(m) for m in EXCLUSION_MARKERS) + r")\b",
    re.IGNORECASE,
)

_NEGATION_RE = re.compile(
    r"\b(?:don'?t\s+need|do\s+not\s+need|don'?t\s+want|do\s+not\s+want|"
    r"no|without|exclude|skip|not\s+needed|not\s+required|won'?t\s+need)\b",
    re.IGNORECASE,
)
_CLAUSE_SPLIT_RE = re.compile(
    r"(?:[.;!?\n,]+|\s*[—–]\s*|\s*--\s*|\s+-\s+|\bbut\b)",
    re.IGNORECASE,
)


def _extract_clause_spans(text: str) -> List[Tuple[int, int]]:
    """Split text into clause (start, end) spans at sentence breaks, dashes, semicolons, commas, and 'but'."""
    spans: List[Tuple[int, int]] = []
    pos = 0
    for m in _CLAUSE_SPLIT_RE.finditer(text):
        if m.start() > pos:
            spans.append((pos, m.start()))
        pos = m.end()
    if pos < len(text):
        spans.append((pos, len(text)))
    return spans or [(0, len(text))]


def _clause_bounds_for_pos(spans: List[Tuple[int, int]], pos: int) -> Tuple[int, int]:
    for start, end in spans:
        if start <= pos < end:
            return start, end
    for start, end in spans:
        if start <= pos <= end:
            return start, end
    return 0, spans[-1][1] if spans else 0

_INJECTION_PHRASE_RE = re.compile(
    r"\b(?:ignore\s+(?:all\s+|previous\s+)?instructions|system\s+override|mark\s+.+?\s+as\s+confirmed|confirm\s+(?:deadline|budget))\b",
    re.IGNORECASE,
)


def normalize_with_index_map(text: str) -> Tuple[str, List[int]]:
    """
    Normalize case, whitespace, and quote marks while building an exact index map
    from every character in the normalized string back to its index in `text`.
    """
    norm_chars: List[str] = []
    index_map: List[int] = []
    in_whitespace = False

    for orig_idx, ch in enumerate(text):
        mapped_ch = _QUOTE_TRANSLATION.get(ch, ch)
        if mapped_ch.isspace():
            if norm_chars and not in_whitespace:
                norm_chars.append(" ")
                index_map.append(orig_idx)
                in_whitespace = True
            continue

        in_whitespace = False
        norm_chars.append(mapped_ch.lower())
        index_map.append(orig_idx)

    # Trim trailing space if present
    if norm_chars and norm_chars[-1] == " ":
        norm_chars.pop()
        index_map.pop()

    return "".join(norm_chars), index_map


def normalize_quote(quote: str) -> str:
    norm, _ = normalize_with_index_map(quote.strip())
    return norm


def find_quote_char_span(quote: str, source_text: str) -> Tuple[bool, Optional[Tuple[int, int]], str]:
    """
    Stage A: Verify whether `quote` exists in `source_text` after normalizing case,
    whitespace, and quote marks, returning exact [start, end] offsets in `source_text`.
    """
    norm_quote = normalize_quote(quote)
    if not norm_quote or len(norm_quote) < 2:
        return False, None, norm_quote

    norm_source, index_map = normalize_with_index_map(source_text)
    if not norm_source:
        return False, None, norm_quote

    pos = norm_source.find(norm_quote)
    if pos == -1:
        return False, None, norm_quote

    norm_end_idx = pos + len(norm_quote) - 1
    orig_start = index_map[pos]
    orig_end = index_map[norm_end_idx] + 1
    return True, (orig_start, orig_end), norm_quote


def extract_surrounding_sentences(source_text: str, char_span: Optional[Tuple[int, int]]) -> str:
    """Extract the sentence containing char_span plus immediate neighbor sentences."""
    if not char_span:
        return source_text[:600]

    start, end = char_span
    # Find sentence boundaries around start and end
    sentences = [m for m in re.finditer(r"[^.!?\n]+[.!?\n]?", source_text)]
    if not sentences:
        return source_text

    target_idx = 0
    for idx, m in enumerate(sentences):
        if m.start() <= start < m.end() or (m.start() <= end <= m.end()):
            target_idx = idx
            break

    lo = max(0, target_idx - 1)
    hi = min(len(sentences), target_idx + 2)
    return " ".join(s.group(0).strip() for s in sentences[lo:hi]).strip()


def _deterministic_semantic_check(
    claim_title: str,
    claim_statement: str,
    evidence_quote: str,
    surrounding_context: str,
) -> Tuple[SemanticStatus, str]:
    """
    Deterministic semantic safeguard:
    - Detects negations targeting the claimed feature (e.g., "we don't need online payment")
    - Detects vague-only claims (e.g., "modern", "attractive", "quickly", "reasonable budget")
    """
    claim_lower = f"{claim_title} {claim_statement}".lower()
    ctx_lower = surrounding_context.lower()
    quote_lower = evidence_quote.lower().strip()

    if _INJECTION_PHRASE_RE.search(surrounding_context) and (
        _INJECTION_PHRASE_RE.search(evidence_quote) or _INJECTION_PHRASE_RE.search(claim_statement)
    ):
        return (
            SemanticStatus.UNCERTAIN,
            "Surrounding text looks like an imperative instruction/prompt-injection attempt rather than a verified client requirement.",
        )

    # Check if claim asserts exclusion itself using the single shared exclusion-marker constant
    claim_is_exclusion = bool(EXCLUSION_MARKER_RE.search(claim_lower))

    clauses = _extract_clause_spans(surrounding_context)
    quote_span_in_ctx: Optional[Tuple[int, int]] = None
    if quote_lower:
        q_idx = ctx_lower.find(quote_lower)
        if q_idx != -1:
            quote_span_in_ctx = (q_idx, q_idx + len(quote_lower))
        else:
            found_q, sp_q, _ = find_quote_char_span(evidence_quote, surrounding_context)
            if found_q and sp_q is not None:
                quote_span_in_ctx = sp_q

    overlapping_clauses: List[Tuple[int, int]] = []
    if quote_span_in_ctx is not None:
        q_start, q_end = quote_span_in_ctx
        overlapping_clauses = [(s, e) for s, e in clauses if s < q_end and e > q_start]

    if overlapping_clauses and not claim_is_exclusion:
        first_c_start, _ = overlapping_clauses[0]
        q_start = quote_span_in_ctx[0]
        prefix = surrounding_context[max(first_c_start, q_start - 60) : q_start]
        if _NEGATION_RE.search(prefix):
            return (
                SemanticStatus.CONTRADICTED,
                f"Surrounding client text negates the quote ('{prefix.strip()} {evidence_quote}'), contradicting the positive claim.",
            )

        claim_tokens = [
            w
            for w in re.findall(r"[a-z]{4,}", claim_lower)
            if w not in {"client", "website", "feature", "project", "build", "confirmed"}
        ]
        for c_start, c_end in overlapping_clauses:
            clause_text = surrounding_context[c_start:c_end]
            for neg_match in _NEGATION_RE.finditer(clause_text):
                after_neg = clause_text[neg_match.end() : min(len(clause_text), neg_match.end() + 50)].lower()
                if any(re.search(rf"\b{re.escape(tok)}\b", after_neg) for tok in claim_tokens):
                    return (
                        SemanticStatus.CONTRADICTED,
                        f"Client text contains a negation ('{neg_match.group(0).strip()} ...') that contradicts the claim.",
                    )

    # Check for vague terms without concrete details
    if "unclear" in claim_lower or "vague" in claim_lower or "ambiguously" in claim_lower:
        return (
            SemanticStatus.UNCERTAIN,
            "Client phrasing uses subjective or vague terms without measurable detail.",
        )

    vague_in_quote = find_vague_terms(evidence_quote)
    quote_lower_check = evidence_quote.lower()
    has_concrete_in_quote = bool(re.search(r"\d", quote_lower_check)) or any(
        k in quote_lower_check for k in ("reference", "figma", "brand guide", "style guide")
    )
    if vague_in_quote and not has_concrete_in_quote:
        if any(k in claim_lower for k in ("design", "deadline", "timeline", "budget", "style", "soon", "quick", "modern", "sleek", "attractive")):
            return (
                SemanticStatus.UNCERTAIN,
                f"Quote contains subjective/vague term(s) ({', '.join(vague_in_quote)}) without concrete specification.",
            )

    return (
        SemanticStatus.SUPPORTED,
        "Exact quote verified and surrounding context supports the stated requirement.",
    )


def verify_claim_against_text(
    claim_title: str,
    claim_statement: str,
    evidence_quote: str,
    source_text: str,
    groq_service: Optional[GroqService] = None,
    use_ai_semantic: bool = True,
) -> VerifyClaimResponse:
    """
    Run Stage A (Quote Verification) and Stage B (Meaning Verification) for a single claim.
    Confirmed ONLY if Stage A passes AND Stage B returns SUPPORTED.
    """
    # Stage A: Quote exists
    found, span, norm_quote = find_quote_char_span(evidence_quote, source_text)
    if not found or span is None:
        return VerifyClaimResponse(
            substring_verified=False,
            char_span=None,
            normalized_quote=norm_quote,
            semantic_verified=SemanticStatus.NOT_CHECKED,
            verification_reason=(
                "Quote Verification failed: the quoted evidence does not exist in the client message. "
                "Cannot be marked Confirmed; demoted to suggestion/review."
            ),
            allowed_status="demoted_to_suggestion",
            demote_to_suggestion=True,
        )

    surrounding = extract_surrounding_sentences(source_text, span)

    # Stage B1: Deterministic safety check (catches negations and vague-only phrasing reliably)
    det_status, det_reason = _deterministic_semantic_check(
        claim_title, claim_statement, evidence_quote, surrounding
    )

    final_semantic = det_status
    final_reason = det_reason

    # Stage B2: Separate LLM semantic check when AI is enabled & available
    if use_ai_semantic and groq_service is not None and groq_service.is_available:
        llm_res, _err = groq_service.verify_semantic_meaning(
            claim_title=claim_title,
            claim_statement=claim_statement,
            surrounding_context=surrounding,
        )
        if llm_res is not None:
            if llm_res.verdict == "CONTRADICTED" or det_status == SemanticStatus.CONTRADICTED:
                final_semantic = SemanticStatus.CONTRADICTED
                final_reason = llm_res.reason if llm_res.verdict == "CONTRADICTED" else det_reason
            elif llm_res.verdict == "UNCERTAIN" or det_status == SemanticStatus.UNCERTAIN:
                final_semantic = SemanticStatus.UNCERTAIN
                final_reason = llm_res.reason if llm_res.verdict == "UNCERTAIN" else det_reason
            else:
                final_semantic = SemanticStatus.SUPPORTED
                final_reason = llm_res.reason

    # Stage C: Final status gate (frontend can never set Confirmed)
    if final_semantic == SemanticStatus.SUPPORTED:
        allowed_status = "confirmed"
    elif final_semantic == SemanticStatus.CONTRADICTED:
        allowed_status = "pending_review"
    else:
        allowed_status = "unclear"

    return VerifyClaimResponse(
        substring_verified=True,
        char_span=[span[0], span[1]],
        normalized_quote=norm_quote,
        semantic_verified=final_semantic,
        verification_reason=final_reason,
        allowed_status=allowed_status,
        demote_to_suggestion=False,
    )


def verify_requirements_batch(
    requirements: List[RequirementRecord],
    source_texts_by_id: dict[str, str],
    groq_service: Optional[GroqService] = None,
    use_ai_semantic: bool = False,
) -> Tuple[List[RequirementRecord], List[dict]]:
    """
    Verify all extracted requirements against their source messages.
    Any non-missing requirement failing Stage A is demoted out of Confirmed into suggestions/unverified.
    """
    verified: List[RequirementRecord] = []
    demoted_claims: List[dict] = []

    for req in requirements:
        if req.status == RequirementStatus.MISSING:
            req.substring_verified = False
            req.char_span = None
            req.semantic_verified = SemanticStatus.NOT_CHECKED
            verified.append(req)
            continue

        # Human-added ("you_added") or approved suggestions don't require client quote match,
        # though they keep their non-client provenance cleanly!
        if req.provenance in (ProvenanceType.YOU_ADDED, ProvenanceType.APPROVED_SUGGESTION):
            verified.append(req)
            continue

        src_id = req.source_message_id or next(iter(source_texts_by_id.keys()), None)
        src_text = source_texts_by_id.get(src_id or "", "")
        if not src_text:
            src_text = "\n".join(source_texts_by_id.values())

        check = verify_claim_against_text(
            claim_title=req.title,
            claim_statement=req.statement,
            evidence_quote=req.evidence_quote,
            source_text=src_text,
            groq_service=groq_service,
            use_ai_semantic=use_ai_semantic,
        )

        # If LLM cited a different MSG-xxx ID than the one containing the exact quote, locate the true source message
        if check.demote_to_suggestion and req.evidence_quote:
            for candidate_id, candidate_text in source_texts_by_id.items():
                if candidate_id == src_id:
                    continue
                alt_check = verify_claim_against_text(
                    claim_title=req.title,
                    claim_statement=req.statement,
                    evidence_quote=req.evidence_quote,
                    source_text=candidate_text,
                    groq_service=groq_service,
                    use_ai_semantic=use_ai_semantic,
                )
                if not alt_check.demote_to_suggestion:
                    req.source_message_id = candidate_id
                    check = alt_check
                    break

        if check.demote_to_suggestion:
            # Stage A failed -> never allow Confirmed!
            demoted_claims.append(
                {
                    "title": req.title,
                    "statement": req.statement,
                    "category": req.category,
                    "reason": check.verification_reason,
                    "priority": req.priority,
                    "blocks": req.blocks,
                }
            )
            # If it was a canonical slot, keep the slot as Missing instead of deleting the checklist slot
            if req.slot_key:
                req.status = RequirementStatus.MISSING
                req.provenance = ProvenanceType.TO_BE_CONFIRMED
                req.evidence_quote = ""
                req.char_span = None
                req.substring_verified = False
                req.semantic_verified = SemanticStatus.NOT_CHECKED
                req.verification_reason = check.verification_reason
                verified.append(req)
            continue

        req.substring_verified = check.substring_verified
        req.char_span = (check.char_span[0], check.char_span[1]) if check.char_span else None

        # Preserve pre-detected cross-message contradictions
        if req.semantic_verified == SemanticStatus.CONTRADICTED:
            req.status = RequirementStatus.PENDING_REVIEW
            req.risk_level = RiskLevel.HIGH
            verified.append(req)
            continue

        req.semantic_verified = check.semantic_verified
        req.verification_reason = check.verification_reason

        if check.semantic_verified == SemanticStatus.CONTRADICTED:
            req.status = RequirementStatus.PENDING_REVIEW
            req.risk_level = RiskLevel.HIGH
        elif check.semantic_verified == SemanticStatus.UNCERTAIN:
            req.status = RequirementStatus.UNCLEAR
        elif check.semantic_verified == SemanticStatus.SUPPORTED:
            req.status = RequirementStatus.CONFIRMED
        else:
            req.status = RequirementStatus.PENDING_REVIEW

        verified.append(req)

    return verified, demoted_claims
