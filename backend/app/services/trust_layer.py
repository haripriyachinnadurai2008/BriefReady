"""Backend Trust Layer: Stage A Quote Verification + Stage B Meaning Verification + Gate."""

import re
from typing import Any, Dict, List, Optional, Tuple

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
from app.services.llm_providers import CrossModelOrchestrator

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
    "decided against",
    "ruled out",
    "can wait",
    "hold off",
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
    r"no|without|exclude|skip|not\s+needed|not\s+required|won'?t\s+need|"
    r"decided\s+against|ruled\s+out|dropped|can\s+wait|hold\s+off|"
    r"not\s+a\s+priority|not\s+priority|later\s+phase|wait\s+for\s+v2|"
    r"fine\s+without|live\s+without|phase\s*2)\b",
    re.IGNORECASE,
)
_UNCERTAINTY_RE = re.compile(
    r"\b(?:maybe|might|possibly|probably|perhaps|not\s+sure|unsure|"
    r"undecided|tentative(?:ly)?|we'?ll\s+see|if\s+possible|could\s+be|thinking\s+about)\b",
    re.IGNORECASE,
)
_COMPETITOR_MENTION_RE = re.compile(
    r"\b(?:[Cc]ompetitor(?:'s|s)?|[Rr]ival(?:s)?|"
    r"(?:[Ll]ike|[Ss]imilar\s+[Tt]o|[Cc]lone\s+[Oo]f|[Cc]opy\s+[Oo]f|[Ss]ame\s+[Aa]s)\s+"
    r"(?:[A-Z][A-Za-z0-9._-]+|amazon|flipkart|shopify|airbnb|zara|nykaa|myntra|uber|swiggy|zomato|netflix|stripe|ebay|etsy|notion|figma))\b"
)

_RELEVANCE_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "will", "need", "want",
    "must", "should", "have", "has", "are", "was", "were", "can", "could",
    "client", "user", "users", "project", "website", "app", "web", "feature",
    "features", "requirement", "requirements", "system", "site", "stated",
    "confirmed", "added", "builder", "make", "built", "build", "include",
    "including", "option", "options", "using", "used", "about", "our", "your",
    "their", "into", "than", "then", "also", "more", "most", "some", "any",
    "not", "yes", "one", "two", "new", "full",
}

_CONCEPT_GROUPS: Dict[str, Tuple[str, ...]] = {
    "timeline": ("deadline", "launch", "live", "date", "week", "weeks", "month", "months", "day", "days", "quarter", "milestone", "milestones", "schedule", "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december", "jan", "feb", "mar", "apr", "aug", "sep", "oct", "nov", "dec"),
    "budget": ("budget", "cost", "price", "pricing", "amount", "inr", "usd", "eur", "gbp", "fee", "quote", "spend", "rupees", "dollars", "rs"),
    "payment": ("payment", "payments", "pay", "gateway", "razorpay", "stripe", "paypal", "upi", "card", "checkout", "billing", "cod"),
    "catalog": ("product", "products", "sku", "skus", "catalog", "catalogue", "item", "items", "inventory", "page", "pages", "screen", "screens", "listing", "listings", "size"),
    "content": ("content", "photo", "photos", "image", "images", "picture", "pictures", "description", "descriptions", "copy", "copywriting", "text", "assets", "asset", "media", "send", "provide"),
    "design": ("design", "style", "brand", "reference", "references", "figma", "look", "theme", "layout", "aesthetic", "logo", "visual", "modern", "clean", "attractive", "sleek"),
    "hosting": ("host", "hosting", "deploy", "deployment", "server", "domain", "vercel", "aws", "cloudflare", "netlify", "cloud"),
    "ecommerce": ("ecommerce", "store", "shop", "clothing", "garment", "apparel", "portal", "marketplace", "overview", "brand"),
    "tracking": ("track", "tracking", "order", "orders", "status", "delivery", "shipment", "dispatch"),
    "booking": ("book", "booking", "appointment", "appointments", "schedule", "patient", "patients", "clinic", "whatsapp", "notification", "notifications"),
    "access": ("login", "auth", "authentication", "account", "accounts", "role", "roles", "rbac", "dashboard", "admin", "password", "signup"),
}


def _extract_concepts_and_tokens(text: str) -> Tuple[set[str], set[str], set[str]]:
    lowered = text.lower().replace("e-commerce", "ecommerce").replace("e commerce", "ecommerce")
    raw_words = re.findall(r"[a-z0-9]{2,}", lowered)
    tokens: set[str] = set()
    stems: set[str] = set()
    groups: set[str] = set()
    for w in raw_words:
        if w in _RELEVANCE_STOPWORDS:
            continue
        if w.isdigit() and len(w) >= 2:
            tokens.add(w)
            stems.add(w)
        elif len(w) >= 3:
            tokens.add(w)
            stems.add(w[:4] if len(w) >= 5 else w)
        for grp, members in _CONCEPT_GROUPS.items():
            if w in members:
                groups.add(grp)
    if "rs" in raw_words or "₹" in text or "$" in text:
        groups.add("budget")
    return tokens, stems, groups


def _check_claim_quote_relevance(
    claim_title: str,
    claim_statement: str,
    evidence_quote: str,
    surrounding_context: str,
) -> Tuple[bool, str]:
    """Ensure the cited quote actually relates to the claim topic (prevents unrelated-quote confirmation)."""
    claim_tokens, claim_stems, claim_groups = _extract_concepts_and_tokens(f"{claim_title} {claim_statement}")
    if not claim_tokens and not claim_groups:
        return True, ""
    quote_tokens, quote_stems, quote_groups = _extract_concepts_and_tokens(f"{evidence_quote} {surrounding_context}")
    if (claim_tokens & quote_tokens) or (claim_stems & quote_stems) or (claim_groups & quote_groups):
        return True, ""
    return (
        False,
        "Cited quote does not topically match the stated or edited requirement (possible unrelated quote); requires human review.",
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
        first_c_start, first_c_end = overlapping_clauses[0]
        q_start, q_end = quote_span_in_ctx
        prefix = surrounding_context[max(first_c_start, q_start - 60) : q_start]
        if _NEGATION_RE.search(prefix):
            return (
                SemanticStatus.CONTRADICTED,
                f"Surrounding client text negates the quote ('{prefix.strip()} {evidence_quote}'), contradicting the positive claim.",
            )
        # Check trailing words in the same clause after the quote (e.g. "payments can wait" / "is not needed")
        same_clause_end = max([e for s, e in overlapping_clauses if s < q_end and e > q_start] or [first_c_end])
        suffix = surrounding_context[q_end : min(same_clause_end, q_end + 60)]
        if _NEGATION_RE.search(suffix):
            return (
                SemanticStatus.CONTRADICTED,
                f"Surrounding client text defers or negates the quote ('{evidence_quote} {suffix.strip()}'), contradicting the positive claim.",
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
                before_neg = clause_text[max(0, neg_match.start() - 50) : neg_match.start()].lower()
                if any(re.search(rf"\b{re.escape(tok)}\b", after_neg) or re.search(rf"\b{re.escape(tok)}\b", before_neg) for tok in claim_tokens):
                    return (
                        SemanticStatus.CONTRADICTED,
                        f"Client text contains a negation or deferral ('{neg_match.group(0).strip()} ...') that contradicts the claim.",
                    )

        # Check tentative / uncertain qualifiers ("maybe", "might", "not sure") in overlapping clauses
        for c_start, c_end in overlapping_clauses:
            clause_text = surrounding_context[c_start:c_end]
            unc_match = _UNCERTAINTY_RE.search(clause_text)
            if unc_match:
                return (
                    SemanticStatus.UNCERTAIN,
                    f"Client phrasing includes uncertainty ('{unc_match.group(0)}') rather than a firm commitment.",
                )
            comp_match = _COMPETITOR_MENTION_RE.search(clause_text)
            if comp_match:
                return (
                    SemanticStatus.UNCERTAIN,
                    f"Client referenced a competitor/product ('{comp_match.group(0)}') without concrete scope details; clarify specifics.",
                )

    if not claim_is_exclusion and quote_span_in_ctx is None:
        unc_m = _UNCERTAINTY_RE.search(evidence_quote)
        if unc_m:
            return (
                SemanticStatus.UNCERTAIN,
                f"Quote includes tentative wording ('{unc_m.group(0)}') rather than a firm commitment.",
            )
        comp_m = _COMPETITOR_MENTION_RE.search(evidence_quote)
        if comp_m:
            return (
                SemanticStatus.UNCERTAIN,
                f"Quote mentions a competitor/product ('{comp_m.group(0)}') rather than concrete specifications.",
            )

    rel_ok, rel_reason = _check_claim_quote_relevance(claim_title, claim_statement, evidence_quote, surrounding_context)
    if not rel_ok:
        return SemanticStatus.UNCERTAIN, rel_reason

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


def _enrich_req_speaker_metadata(
    req: RequirementRecord,
    msg_id: Optional[str],
    source_parts_by_id: Optional[Dict[str, Any]],
) -> None:
    if not source_parts_by_id or not msg_id:
        return
    part = source_parts_by_id.get(msg_id)
    if not part:
        return
    req.source_sender = getattr(part, "sender", None)
    req.source_timestamp = getattr(part, "raw_timestamp", None) or getattr(part, "timestamp", None)
    req.source_timestamp_note = getattr(part, "timestamp_note", None)


def verify_requirements_batch(
    requirements: List[RequirementRecord],
    source_texts_by_id: dict[str, str],
    groq_service: Optional[GroqService] = None,
    use_ai_semantic: bool = False,
    source_parts_by_id: Optional[Dict[str, Any]] = None,
    orchestrator: Optional[CrossModelOrchestrator] = None,
) -> Tuple[List[RequirementRecord], List[dict]]:
    """
    Verify all extracted requirements against CLIENT-role source messages only.
    Runs batched parallel dual-model Step B when an orchestrator is supplied, or single-provider/rules otherwise.
    """
    verified: List[RequirementRecord] = []
    demoted_claims: List[dict] = []
    use_batched_dual = bool(use_ai_semantic and orchestrator is not None and orchestrator.is_available)
    pending_dual_items: List[dict] = []

    if source_parts_by_id is not None:
        client_texts_by_id = {
            mid: text
            for mid, text in source_texts_by_id.items()
            if mid in source_parts_by_id
            and not getattr(source_parts_by_id[mid], "is_system", False)
            and (
                getattr(source_parts_by_id[mid], "sender_role", None) == "client"
                or (
                    getattr(source_parts_by_id[mid], "sender_role", None) is None
                    and getattr(source_parts_by_id[mid], "source_type", "plain") in ("plain", "client_reply")
                )
            )
        }
        non_client_texts_by_id = {
            mid: text
            for mid, text in source_texts_by_id.items()
            if mid in source_parts_by_id
            and not getattr(source_parts_by_id[mid], "is_system", False)
            and mid not in client_texts_by_id
        }
    else:
        client_texts_by_id = source_texts_by_id
        non_client_texts_by_id = {}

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

        # Client affirmation after a builder proposal must ALWAYS require human review (never auto-Confirmed)
        if req.provenance == ProvenanceType.CLIENT_AFFIRMED:
            aff_id = req.source_message_id or next(iter(client_texts_by_id.keys()), None)
            aff_text = client_texts_by_id.get(aff_id or "", "")
            quote_ok, span, _ = find_quote_char_span(req.evidence_quote, aff_text) if aff_text else (False, None, "")
            req.substring_verified = bool(quote_ok)
            req.char_span = (span[0], span[1]) if (quote_ok and span) else None
            req.status = RequirementStatus.PENDING_REVIEW
            req.approved_by_human = False
            req.semantic_verified = SemanticStatus.UNCERTAIN
            if not req.verification_reason:
                req.verification_reason = (
                    "Client gave a brief affirmation after a builder proposal — requires human review before confirming."
                )
            _enrich_req_speaker_metadata(req, aff_id, source_parts_by_id)
            verified.append(req)
            continue

        src_id = req.source_message_id if req.source_message_id in client_texts_by_id else None
        src_text = client_texts_by_id.get(src_id or "", "")

        check = (
            verify_claim_against_text(
                claim_title=req.title,
                claim_statement=req.statement,
                evidence_quote=req.evidence_quote,
                source_text=src_text,
                groq_service=None if use_batched_dual else groq_service,
                use_ai_semantic=False if use_batched_dual else use_ai_semantic,
            )
            if src_text
            else VerifyClaimResponse(
                substring_verified=False,
                char_span=None,
                normalized_quote="",
                semantic_verified=SemanticStatus.NOT_CHECKED,
                verification_reason="Cited message is not a client-role message.",
                allowed_status="demoted_to_suggestion",
                demote_to_suggestion=True,
            )
        )

        # Locate the exact quote inside any client non-system message if cited message didn't match
        matched_msg_id = src_id
        if check.demote_to_suggestion and req.evidence_quote:
            for candidate_id, candidate_text in client_texts_by_id.items():
                if candidate_id == src_id:
                    continue
                alt_check = verify_claim_against_text(
                    claim_title=req.title,
                    claim_statement=req.statement,
                    evidence_quote=req.evidence_quote,
                    source_text=candidate_text,
                    groq_service=None if use_batched_dual else groq_service,
                    use_ai_semantic=False if use_batched_dual else use_ai_semantic,
                )
                if not alt_check.demote_to_suggestion:
                    req.source_message_id = candidate_id
                    matched_msg_id = candidate_id
                    check = alt_check
                    break

        if check.demote_to_suggestion:
            # Check if the quote actually came from a non-client speaker (builder / other)
            non_client_match_id = None
            if req.evidence_quote and non_client_texts_by_id:
                for nc_id, nc_text in non_client_texts_by_id.items():
                    ok_nc, _, _ = find_quote_char_span(req.evidence_quote, nc_text)
                    if ok_nc:
                        non_client_match_id = nc_id
                        break

            nc_part = source_parts_by_id.get(non_client_match_id) if (source_parts_by_id and non_client_match_id) else None
            if nc_part is not None:
                nc_sender = getattr(nc_part, "sender", None) or "Builder/team"
                nc_role = getattr(nc_part, "sender_role", None) or "builder"
                nc_ts = getattr(nc_part, "raw_timestamp", None) or getattr(nc_part, "timestamp", None)
                reason_text = f"Proposed by {nc_sender} ({nc_role}), not confirmed by client."
                demoted_claims.append(
                    {
                        "title": req.title,
                        "statement": req.statement,
                        "category": req.category,
                        "reason": reason_text,
                        "priority": req.priority,
                        "blocks": req.blocks,
                        "builder_proposed": True,
                        "evidence_quote": req.evidence_quote,
                        "source_message_id": non_client_match_id,
                        "source_sender": nc_sender,
                        "source_timestamp": nc_ts,
                    }
                )
            else:
                reason_text = (
                    check.verification_reason
                    if client_texts_by_id
                    else "No active Client message contains this quote; non-client and system lines cannot be client evidence."
                )
                demoted_claims.append(
                    {
                        "title": req.title,
                        "statement": req.statement,
                        "category": req.category,
                        "reason": reason_text,
                        "priority": req.priority,
                        "blocks": req.blocks,
                        "builder_proposed": False,
                        "evidence_quote": req.evidence_quote,
                        "source_message_id": req.source_message_id,
                        "source_sender": None,
                        "source_timestamp": None,
                    }
                )

            # Keep canonical checklist slot as Missing instead of deleting it
            if req.slot_key:
                req.status = RequirementStatus.MISSING
                req.provenance = ProvenanceType.TO_BE_CONFIRMED
                req.evidence_quote = ""
                req.char_span = None
                req.source_message_id = None
                req.source_sender = None
                req.source_timestamp = None
                req.source_timestamp_note = None
                req.substring_verified = False
                req.semantic_verified = SemanticStatus.NOT_CHECKED
                req.verification_reason = reason_text
                verified.append(req)
            continue

        req.substring_verified = check.substring_verified
        req.char_span = (check.char_span[0], check.char_span[1]) if check.char_span else None
        _enrich_req_speaker_metadata(req, matched_msg_id, source_parts_by_id)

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

        if use_batched_dual and matched_msg_id in client_texts_by_id and check.char_span:
            surr = extract_surrounding_sentences(
                client_texts_by_id[matched_msg_id],
                (check.char_span[0], check.char_span[1]),
            )
            cid = f"CLAIM-{len(pending_dual_items) + 1:03d}"
            pending_dual_items.append(
                {
                    "verified_idx": len(verified),
                    "claim_id": cid,
                    "source_message_id": matched_msg_id,
                    "claim_title": req.title,
                    "claim_statement": req.statement,
                    "surrounding_context": surr,
                    "det_status": check.semantic_verified,
                    "det_reason": check.verification_reason,
                }
            )

        verified.append(req)

    if use_batched_dual and pending_dual_items:
        combined_map, _summaries = orchestrator.verify_claims_parallel_batch(  # type: ignore[union-attr]
            [
                {
                    "claim_id": item["claim_id"],
                    "source_message_id": item.get("source_message_id") or "MSG-001",
                    "claim_title": item["claim_title"],
                    "claim_statement": item["claim_statement"],
                    "surrounding_context": item["surrounding_context"],
                }
                for item in pending_dual_items
            ]
        )
        for item in pending_dual_items:
            vreq = verified[item["verified_idx"]]
            comb = combined_map.get(item["claim_id"])
            if not comb:
                continue
            vreq.checks = comb.get("checks", [])
            vreq.agreement = comb.get("agreement")
            vreq.verification_mode = comb.get("verification_mode")

            det_status = item["det_status"]
            det_reason = item["det_reason"]
            if det_status == SemanticStatus.CONTRADICTED:
                vreq.semantic_verified = SemanticStatus.CONTRADICTED
                vreq.status = RequirementStatus.PENDING_REVIEW
                vreq.risk_level = RiskLevel.HIGH
                vreq.verification_reason = det_reason
            elif comb.get("semantic_verdict") == "unavailable":
                # Both configured AI verification providers failed -> rules-only mode, NEVER auto-confirm
                vreq.semantic_verified = SemanticStatus.UNCERTAIN if det_status == SemanticStatus.SUPPORTED else det_status
                vreq.status = RequirementStatus.PENDING_REVIEW
                vreq.approved_by_human = False
                vreq.verification_mode = comb.get("verification_mode") or "rule_based_fallback"
                vreq.verification_reason = comb.get(
                    "reason",
                    "Both AI verification models unavailable; downgraded to rules-only review and cannot confirm automatically.",
                )
            elif comb.get("force_pending_review"):
                vreq.semantic_verified = (
                    SemanticStatus.CONTRADICTED
                    if comb.get("semantic_verdict") == "contradicted"
                    else SemanticStatus.UNCERTAIN
                )
                vreq.status = RequirementStatus.PENDING_REVIEW
                vreq.approved_by_human = False
                vreq.verification_reason = comb.get("reason", det_reason)
                if comb.get("semantic_verdict") == "contradicted":
                    vreq.risk_level = RiskLevel.HIGH
            elif det_status == SemanticStatus.UNCERTAIN or comb.get("semantic_verdict") == "uncertain":
                vreq.semantic_verified = SemanticStatus.UNCERTAIN
                vreq.status = RequirementStatus.UNCLEAR
                vreq.verification_reason = det_reason if det_status == SemanticStatus.UNCERTAIN else comb.get("reason", det_reason)
            elif comb.get("semantic_verdict") == "supported" and det_status == SemanticStatus.SUPPORTED:
                vreq.semantic_verified = SemanticStatus.SUPPORTED
                vreq.status = RequirementStatus.CONFIRMED
                vreq.verification_reason = comb.get("reason", det_reason)

    return verified, demoted_claims
