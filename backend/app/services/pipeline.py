"""Unified analysis pipeline shared by both real projects and the stateless interactive demo."""

from dataclasses import dataclass, field
from datetime import datetime, timezone
import re
from typing import Dict, List, Optional, Sequence

from app.rules.checklist import WEBSITE_APP_CHECKLIST
from app.rules.import_parsers import apply_participant_roles, auto_detect_and_parse_text, build_participants_summary
from app.rules.revision_detector import RevisionConflict, detect_cross_message_revisions
from app.rules.rule_extractor import build_rule_suggestions, extract_requirements_rule_based
from app.rules.scoring_engine import compute_path_to_green, evaluate_readiness
from app.rules.thread_cleaner import clean_message_thread
from app.rules.vague_terms import find_vague_terms
from app.schemas.analysis import (
    CleanedMessagePart,
    PathToGreenResult,
    PipelineStats,
    ReadinessResult,
    RejectedClaimInfo,
)
from app.schemas.requirement import (
    DebtItem,
    PriorityLevel,
    ProvenanceType,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RequirementStatus,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
    UnverifiedAssumptionRecord,
)
from app.services.demo_presets import is_exact_preset_text
from app.services.groq_client import GroqExtractionPayload, GroqService
from app.services.llm_providers import CrossModelOrchestrator, get_providers_status_snapshot
from app.services.question_generator import build_debt_items, generate_clarification_questions
from app.services.trust_layer import find_quote_char_span, verify_requirements_batch


@dataclass
class PipelineResult:
    mode: str  # ai | rule_based | sample_data
    mode_notice: str
    cleaned_messages: List[CleanedMessagePart]
    requirements: List[RequirementRecord]
    ai_suggestions: List[SuggestionRecord]
    unverified_assumptions: List[UnverifiedAssumptionRecord]
    debt_items: List[DebtItem]
    questions: List[QuestionItem]
    readiness: ReadinessResult
    sources: Dict[str, str]
    pipeline_stats: PipelineStats
    path_to_green: PathToGreenResult
    audit_log: List[dict] = field(default_factory=list)


def build_verification_audit_entries(
    verified_reqs: Sequence[RequirementRecord],
    default_mode: str = "rule_based",
) -> List[dict]:
    """Build immutable per-requirement audit entries capturing message IDs, model verdicts, consensus, mode, and status."""
    now_iso = datetime.now(timezone.utc).isoformat()
    entries: List[dict] = []
    for req in verified_reqs:
        if req.status == RequirementStatus.MISSING and not req.checks and not req.evidence_quote:
            continue
        verdicts: Dict[str, str] = {}
        provider_status: Dict[str, str] = {}
        msg_ids: List[str] = []
        if req.source_message_id:
            msg_ids.append(req.source_message_id)
        for chk in (req.checks or []):
            pv = str(chk.get("provider") or "unknown")
            dv = str(chk.get("display_verdict") or chk.get("verdict") or "UNAVAILABLE").upper()
            if dv == "SUPPORTED":
                dv = "SUPPORTS"
            elif dv == "CONTRADICTED":
                dv = "CONTRADICTS"
            verdicts[pv] = dv
            provider_status[pv] = str(chk.get("status") or "unknown")
            for mid in (chk.get("message_ids") or []):
                if mid and mid not in msg_ids:
                    msg_ids.append(mid)
        if not verdicts:
            verdicts["deterministic_trust_layer"] = (
                "SUPPORTS"
                if req.semantic_verified == SemanticStatus.SUPPORTED
                else (
                    "CONTRADICTS"
                    if req.semantic_verified == SemanticStatus.CONTRADICTED
                    else "UNCERTAIN"
                )
            )
            provider_status["deterministic_trust_layer"] = "ok"

        entries.append(
            {
                "audit_id": f"AUD-{req.requirement_id}-{len(entries) + 1:03d}",
                "requirement_id": req.requirement_id,
                "requirement_title": req.title,
                "message_ids": msg_ids,
                "evidence_quote": req.evidence_quote,
                "source_sender": req.source_sender,
                "verdicts": verdicts,
                "provider_status": provider_status,
                "consensus": req.agreement or default_mode,
                "mode": req.verification_mode or default_mode,
                "human_decision": (
                    "human_approved"
                    if req.approved_by_human
                    else ("pending_human_review" if req.status == RequirementStatus.PENDING_REVIEW else "auto_evaluated")
                ),
                "resulting_status": req.status.value,
                "timestamp": now_iso,
            }
        )
    return entries


def build_pipeline_stats(
    raw_reqs: List[RequirementRecord],
    verified_reqs: List[RequirementRecord],
    demoted_claims: List[dict],
) -> PipelineStats:
    """Summarize exact Trust Layer counts and plain-English reasons for caught/rejected claims."""
    passed_quote = sum(1 for r in verified_reqs if r.substring_verified)
    proposed = max(sum(1 for r in raw_reqs if r.status != RequirementStatus.MISSING), passed_quote)
    supported_meaning = sum(
        1
        for r in verified_reqs
        if r.substring_verified and r.semantic_verified == SemanticStatus.SUPPORTED
    )
    sent_to_review = sum(
        1
        for r in verified_reqs
        if r.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW)
    )

    rejected: List[RejectedClaimInfo] = []
    for claim in demoted_claims:
        is_builder = bool(claim.get("builder_proposed"))
        cat_val = claim["category"].value if hasattr(claim["category"], "value") else str(claim["category"])
        rejected.append(
            RejectedClaimInfo(
                title=claim["title"],
                statement=claim["statement"],
                category=cat_val,
                reason=(
                    claim["reason"]
                    if is_builder
                    else f"Quote not found in client message — {claim['reason']}"
                ),
                stage_failed="non_client_speaker" if is_builder else "quote_check",
                evidence_quote=claim.get("evidence_quote", ""),
                source_sender=claim.get("source_sender"),
                source_timestamp=claim.get("source_timestamp"),
            )
        )

    for req in verified_reqs:
        if req.semantic_verified == SemanticStatus.CONTRADICTED:
            if req.previous_value and req.revised_value:
                reason_text = req.verification_reason
            else:
                reason_text = f"Client said they do NOT need this / contradicted earlier note: {req.verification_reason}"
            rejected.append(
                RejectedClaimInfo(
                    title=req.title,
                    statement=req.statement,
                    category=req.category.value,
                    reason=reason_text,
                    stage_failed="meaning_check",
                    evidence_quote=req.evidence_quote,
                    previous_value=req.previous_value,
                    previous_quote=req.previous_quote,
                )
            )
        elif req.status in (RequirementStatus.UNCLEAR, RequirementStatus.PENDING_REVIEW):
            vague = find_vague_terms(req.evidence_quote)
            if vague:
                reason = f"Vague wording: '{', '.join(vague)}' — requires measurable client detail."
                stage = "vague_wording"
            else:
                reason = req.verification_reason or "Needs human review before confirming."
                stage = "meaning_check"
            rejected.append(
                RejectedClaimInfo(
                    title=req.title,
                    statement=req.statement,
                    category=req.category.value,
                    reason=reason,
                    stage_failed=stage,
                    evidence_quote=req.evidence_quote,
                )
            )

    return PipelineStats(
        claims_proposed_by_ai=proposed,
        passed_quote_check=passed_quote,
        supported_by_meaning_check=supported_meaning,
        sent_to_review=sent_to_review,
        demoted_to_suggestion=len(demoted_claims),
        builder_proposed_count=sum(1 for c in demoted_claims if c.get("builder_proposed")),
        disagreements=sum(1 for r in verified_reqs if r.agreement == "disagree"),
        single_model_checks=sum(1 for r in verified_reqs if r.agreement == "single_model"),
        rejected_claims=rejected,
    )


def _merge_ai_extraction_with_checklist(
    ai_payload: GroqExtractionPayload,
    default_msg_id: str,
    valid_source_ids: set[str],
    provenance: ProvenanceType,
    include_missing_checklist: bool,
) -> tuple[List[RequirementRecord], List[SuggestionRecord]]:
    """Convert Groq JSON output into RequirementRecords and merge missing canonical checklist slots."""
    slot_lookup = {s.slot_key: s for s in WEBSITE_APP_CHECKLIST}
    used_slots = set()
    records: List[RequirementRecord] = []

    for idx, item in enumerate(ai_payload.requirements, start=1):
        slot_key = item.slot_key if item.slot_key in slot_lookup else None
        if slot_key:
            used_slots.add(slot_key)
        slot_def = slot_lookup.get(slot_key) if slot_key else None

        # Force unclear if vague terms are present without numeric/reference specifics
        status = RequirementStatus.PENDING_REVIEW
        if item.suggested_status == "unclear" or find_vague_terms(item.evidence_quote):
            status = RequirementStatus.UNCLEAR

        src_id = item.source_message_id if item.source_message_id in valid_source_ids else default_msg_id

        records.append(
            RequirementRecord(
                requirement_id=f"REQ-{idx:03d}",
                category=item.category,
                slot_key=slot_key,
                title=item.title,
                statement=item.statement,
                status=status,
                provenance=provenance,
                source_message_id=src_id,
                evidence_quote=item.evidence_quote,
                risk_level=slot_def.risk_level if slot_def else item.risk_level,
                priority=slot_def.priority if slot_def else item.priority,
                blocks=list(slot_def.blocks) if slot_def else list(item.blocks),
                is_critical=slot_def.is_critical if slot_def else False,
            )
        )

    counter = len(records) + 1
    if include_missing_checklist:
        for slot in WEBSITE_APP_CHECKLIST:
            if slot.slot_key not in used_slots:
                records.append(
                    RequirementRecord(
                        requirement_id=f"REQ-{counter:03d}",
                        category=slot.category,
                        slot_key=slot.slot_key,
                        title=slot.title,
                        statement=slot.default_missing_statement,
                        status=RequirementStatus.MISSING,
                        provenance=ProvenanceType.TO_BE_CONFIRMED,
                        source_message_id=None,
                        evidence_quote="",
                        risk_level=slot.risk_level,
                        priority=slot.priority,
                        blocks=list(slot.blocks),
                        is_critical=slot.is_critical,
                    )
                )
                counter += 1

    suggestions = [
        SuggestionRecord(
            id=f"SUG-{idx:03d}",
            category=s.category,
            title=s.title,
            statement=s.statement,
            rationale=s.rationale,
            provenance=ProvenanceType.TO_BE_CONFIRMED,
            priority=s.priority,
            blocks=list(s.blocks),
        )
        for idx, s in enumerate(ai_payload.suggestions, start=1)
    ]
    return records, suggestions


def _apply_cross_message_revisions(
    verified_reqs: List[RequirementRecord],
    revisions: List[RevisionConflict],
    sources: Dict[str, str],
    provenance: ProvenanceType,
) -> List[RequirementRecord]:
    """
    Apply deterministic cross-message revision conflicts onto verified requirements
    so LLM consolidation never hides a changed budget, deadline, or tech choice.
    """
    reqs = list(verified_reqs)
    assigned_indices: set[int] = set()

    for rev in revisions:
        src_text = sources.get(rev.revised_message_id, "") or "\n".join(sources.values())
        quote_ok, span, _ = find_quote_char_span(rev.revised_quote, src_text)

        prev_low = rev.previous_value.lower()
        rev_low = rev.revised_value.lower()

        matching_indices: List[int] = []
        for idx, r in enumerate(reqs):
            if idx in assigned_indices:
                continue
            blob = f"{r.title} {r.statement} {r.evidence_quote}".lower()
            if rev.slot_key in ("budget", "target_deadline"):
                if r.slot_key == rev.slot_key or r.category == rev.category:
                    matching_indices.append(idx)
            else:
                if r.slot_key == rev.slot_key or (
                    (r.category == rev.category or r.slot_key is None)
                    and (prev_low in blob or rev_low in blob)
                ):
                    matching_indices.append(idx)

        if matching_indices:
            primary_idx = matching_indices[0]
            target = reqs[primary_idx]
            assigned_indices.add(primary_idx)
            # Remove duplicate records covering the same conflicted slot
            to_drop = set()
            for dup_idx in matching_indices[1:]:
                dup = reqs[dup_idx]
                dup_blob = f"{dup.title} {dup.statement} {dup.evidence_quote}".lower()
                if prev_low in dup_blob or rev_low in dup_blob or dup.slot_key == rev.slot_key:
                    to_drop.add(dup_idx)
        else:
            target = RequirementRecord(
                requirement_id=f"REQ-{len(reqs) + 1:03d}",
                category=rev.category,
                slot_key=rev.slot_key,
                title=rev.title,
                statement="",
                status=RequirementStatus.PENDING_REVIEW,
                provenance=provenance,
            )
            reqs.append(target)
            assigned_indices.add(len(reqs) - 1)
            to_drop = set()

        target.slot_key = rev.slot_key
        target.category = rev.category
        target.title = rev.title
        target.statement = f"Client changed {rev.slot_label} from {rev.previous_value} to {rev.revised_value}."
        target.status = RequirementStatus.PENDING_REVIEW
        target.provenance = provenance
        target.source_message_id = rev.revised_message_id
        target.evidence_quote = rev.revised_quote
        target.char_span = span if quote_ok else None
        target.substring_verified = bool(quote_ok)
        target.semantic_verified = SemanticStatus.CONTRADICTED
        target.verification_reason = rev.reason
        target.risk_level = RiskLevel.HIGH
        target.priority = rev.priority
        target.approved_by_human = False
        target.is_critical = rev.is_critical
        target.blocks = list(rev.blocks)
        target.previous_value = rev.previous_value
        target.previous_quote = rev.previous_quote
        target.previous_message_id = rev.previous_message_id
        target.revised_value = rev.revised_value

        if to_drop:
            new_reqs: List[RequirementRecord] = []
            new_assigned: set[int] = set()
            for idx, r in enumerate(reqs):
                if idx in to_drop:
                    continue
                if idx in assigned_indices:
                    new_assigned.add(len(new_reqs))
                new_reqs.append(r)
            reqs = new_reqs
            assigned_indices = new_assigned

    return reqs


_CHUNK_CHAR_LIMIT = 12000

_AFFIRMATION_RE = re.compile(
    r"^\s*(?:yes|yep|yeah|yeah\s+exactly|yes\s+exactly|yes\s+please|yes\s+sure|"
    r"sure|ok|okay|ok\s+sure|okay\s+sure|sounds\s+good|looks\s+good|works\s+for\s+me|"
    r"go\s+ahead|agreed|let'?s\s+do\s+(?:that|it)|perfect|great|definitely|absolutely|confirmed)[.!,\s]*$",
    re.IGNORECASE,
)

_BUILDER_PROPOSAL_PATTERNS = [
    (re.compile(r"\b(login\s+page|user\s+login|user\s+accounts?|sign-?up\s+flow)\b", re.IGNORECASE), "User Login & Accounts", RequirementCategory.SCOPE_FEATURES, PriorityLevel.IMPORTANT),
    (re.compile(r"\b(admin\s+(?:panel|dashboard)|backoffice)\b", re.IGNORECASE), "Admin Dashboard", RequirementCategory.SCOPE_FEATURES, PriorityLevel.IMPORTANT),
    (re.compile(r"\b(wish\s*list|favorites)\b", re.IGNORECASE), "Customer Wishlist", RequirementCategory.SCOPE_FEATURES, PriorityLevel.NICE_TO_KNOW),
    (re.compile(r"\b(blog\s+(?:section|page)|cms\s+blog)\b", re.IGNORECASE), "Blog Section", RequirementCategory.PAGES_SCREENS, PriorityLevel.NICE_TO_KNOW),
    (re.compile(r"\b(live\s+chat|chat\s+widget|whatsapp\s+bot)\b", re.IGNORECASE), "Live Chat / Bot", RequirementCategory.TECHNICAL_REQUIREMENTS, PriorityLevel.NICE_TO_KNOW),
    (re.compile(r"\b(order\s+tracking|inventory\s+management|shopping\s+cart|checkout|analytics)\b", re.IGNORECASE), "Additional Store Feature", RequirementCategory.SCOPE_FEATURES, PriorityLevel.IMPORTANT),
    (re.compile(r"\b(razorpay|stripe|paypal|paytm|aws|vercel|netlify|shopify|woocommerce|wordpress|oauth)\b", re.IGNORECASE), "Proposed Tech / Integration", RequirementCategory.TECHNICAL_REQUIREMENTS, PriorityLevel.IMPORTANT),
]


def _extract_builder_proposal_from_part(part: CleanedMessagePart) -> Optional[dict]:
    """Deterministically detect a concrete feature/tech proposal inside a builder/non-client message."""
    text = (part.cleaned_text or "").strip()
    if not text or part.is_system:
        return None
    for pat, title, category, priority in _BUILDER_PROPOSAL_PATTERNS:
        m = pat.search(text)
        if m:
            phrase = m.group(0).strip()
            return {
                "title": title,
                "phrase": phrase,
                "statement": f"{part.sender or 'Builder'} proposed '{phrase}' ({text}).",
                "category": category,
                "priority": priority,
                "evidence_quote": text,
                "source_message_id": part.message_id,
                "source_sender": part.sender,
                "source_timestamp": part.raw_timestamp or part.timestamp,
            }
    return None


def _is_short_client_affirmation(part: CleanedMessagePart) -> bool:
    if part.is_system or part.sender_role not in (None, "client"):
        return False
    txt = (part.cleaned_text or "").strip()
    if not txt or len(txt) > 80:
        return False
    return bool(_AFFIRMATION_RE.match(txt))


def _format_parts_for_llm(parts: Sequence[CleanedMessagePart]) -> str:
    lines: List[str] = []
    for p in parts:
        role_tag = (p.sender_role or "client").upper()
        sender_tag = p.sender or "Client"
        ts_tag = p.raw_timestamp or p.timestamp or "no-timestamp"
        lines.append(f"[{p.message_id} | role={role_tag} | sender={sender_tag} | ts={ts_tag}] {p.cleaned_text}")
    return "\n".join(lines)


def _chunk_message_parts(
    parts: Sequence[CleanedMessagePart],
    limit_chars: int = _CHUNK_CHAR_LIMIT,
) -> List[List[CleanedMessagePart]]:
    """Split active messages into ordered chunks by message boundaries without cutting inside a message."""
    if not parts:
        return []
    chunks: List[List[CleanedMessagePart]] = []
    current: List[CleanedMessagePart] = []
    current_len = 0
    for p in parts:
        line_len = len(_format_parts_for_llm([p])) + 1
        if current and current_len + line_len > limit_chars:
            chunks.append(current)
            current = [p]
            current_len = line_len
        else:
            current.append(p)
            current_len += line_len
    if current:
        chunks.append(current)
    return chunks


def _extract_affirmations_and_builder_proposals(
    cleaned_parts: Sequence[CleanedMessagePart],
) -> tuple[List[RequirementRecord], List[dict]]:
    """
    Pair builder proposals immediately followed by short client affirmations -> Pending Review (client_affirmed),
    and catch unanswered builder/non-client proposals -> demoted builder-proposed items.
    """
    active = [p for p in cleaned_parts if not p.is_system and p.sender_role != "ignore"]
    affirmed_reqs: List[RequirementRecord] = []
    unanswered_proposals: List[dict] = []

    for idx, part in enumerate(active):
        if part.sender_role not in ("builder", "other"):
            continue
        proposal = _extract_builder_proposal_from_part(part)
        if not proposal:
            continue

        # Check if the next non-system message is a short client affirmation
        next_part = active[idx + 1] if idx + 1 < len(active) else None
        if next_part is not None and _is_short_client_affirmation(next_part):
            affirmed_reqs.append(
                RequirementRecord(
                    requirement_id="TEMP-AFF",
                    category=proposal["category"],
                    slot_key=None,
                    title=proposal["title"],
                    statement=(
                        f"{part.sender or 'Builder'} proposed '{proposal['phrase']}' and "
                        f"{next_part.sender or 'Client'} replied '{next_part.cleaned_text}'."
                    ),
                    status=RequirementStatus.PENDING_REVIEW,
                    provenance=ProvenanceType.CLIENT_AFFIRMED,
                    source_message_id=next_part.message_id,
                    evidence_quote=next_part.cleaned_text,
                    source_sender=next_part.sender,
                    source_timestamp=next_part.raw_timestamp or next_part.timestamp,
                    source_timestamp_note=next_part.timestamp_note,
                    builder_message_id=part.message_id,
                    builder_quote=part.cleaned_text,
                    builder_sender=part.sender,
                    builder_timestamp=part.raw_timestamp or part.timestamp,
                    substring_verified=True,
                    semantic_verified=SemanticStatus.UNCERTAIN,
                    verification_reason=(
                        f"Client ({next_part.sender or 'Client'}) replied '{next_part.cleaned_text}' "
                        f"to {part.sender or 'Builder'}'s proposal '{part.cleaned_text}'. "
                        "Human confirmation required — never auto-Confirmed."
                    ),
                    risk_level=RiskLevel.MEDIUM,
                    approved_by_human=False,
                    priority=proposal["priority"],
                    blocks=["Scope"],
                )
            )
        else:
            unanswered_proposals.append(
                {
                    "title": proposal["title"],
                    "statement": proposal["statement"],
                    "category": proposal["category"],
                    "reason": (
                        f"Proposed by {part.sender or 'Builder'} ({part.sender_role or 'builder'}), "
                        "not confirmed by client."
                    ),
                    "priority": proposal["priority"],
                    "blocks": ["Scope", "Quote"],
                    "builder_proposed": True,
                    "evidence_quote": part.cleaned_text,
                    "source_message_id": part.message_id,
                    "source_sender": part.sender,
                    "source_timestamp": part.raw_timestamp or part.timestamp,
                }
            )

    return affirmed_reqs, unanswered_proposals


def _build_firewall_and_stats(
    cleaned_parts: List[CleanedMessagePart],
    raw_reqs: List[RequirementRecord],
    verified_reqs: List[RequirementRecord],
    demoted_claims: List[dict],
    suggestions: List[SuggestionRecord],
    category: str,
    chunk_count: int = 1,
    active_count: int = 0,
) -> tuple[List[RequirementRecord], List[SuggestionRecord], List[UnverifiedAssumptionRecord], PipelineStats]:
    for idx, req in enumerate(verified_reqs, start=1):
        req.requirement_id = f"REQ-{idx:03d}"

    unverified_assumptions: List[UnverifiedAssumptionRecord] = []
    sug_counter = len(suggestions) + 1
    unv_counter = 1

    seen_builder_keys = {
        (s.title.lower(), (s.source_message_id or ""), (s.evidence_quote or "").lower())
        for s in suggestions
    }

    for claim in demoted_claims:
        is_builder = bool(claim.get("builder_proposed"))
        dedup_k = (claim["title"].lower(), claim.get("source_message_id") or "", claim.get("evidence_quote", "").lower())
        if dedup_k not in seen_builder_keys:
            seen_builder_keys.add(dedup_k)
            suggestions.append(
                SuggestionRecord(
                    id=f"SUG-{sug_counter:03d}",
                    category=claim["category"],
                    title=claim["title"],
                    statement=claim["statement"],
                    rationale=claim["reason"] if is_builder else f"Demoted by Trust Layer: {claim['reason']}",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    priority=claim["priority"],
                    blocks=list(claim["blocks"]),
                    source_claim_rejected=True,
                    builder_proposed=is_builder,
                    source_message_id=claim.get("source_message_id"),
                    source_sender=claim.get("source_sender"),
                    source_timestamp=claim.get("source_timestamp"),
                    evidence_quote=claim.get("evidence_quote", ""),
                )
            )
            sug_counter += 1

        unverified_assumptions.append(
            UnverifiedAssumptionRecord(
                id=f"UNV-{unv_counter:03d}",
                category=claim["category"],
                title=claim["title"],
                statement=claim["statement"],
                reason=claim["reason"],
                evidence_quote=claim.get("evidence_quote", ""),
                source_message_id=claim.get("source_message_id"),
                source_sender=claim.get("source_sender"),
                source_timestamp=claim.get("source_timestamp"),
                builder_proposed=is_builder,
                provenance=ProvenanceType.TO_BE_CONFIRMED,
                semantic_verified=SemanticStatus.NOT_CHECKED,
                risk_level=RiskLevel.MEDIUM,
            )
        )
        unv_counter += 1

    for req in verified_reqs:
        if req.status == RequirementStatus.PENDING_REVIEW or req.semantic_verified == SemanticStatus.CONTRADICTED:
            unverified_assumptions.append(
                UnverifiedAssumptionRecord(
                    id=f"UNV-{unv_counter:03d}",
                    requirement_id=req.requirement_id,
                    category=req.category,
                    title=req.title,
                    statement=req.statement,
                    reason=req.verification_reason or "Pending human verification.",
                    evidence_quote=req.evidence_quote,
                    source_message_id=req.source_message_id,
                    source_sender=req.source_sender,
                    source_timestamp=req.source_timestamp,
                    provenance=req.provenance,
                    semantic_verified=req.semantic_verified,
                    risk_level=req.risk_level,
                )
            )
            unv_counter += 1

    if not suggestions:
        suggestions = build_rule_suggestions(verified_reqs, category=category)

    stats = build_pipeline_stats(raw_reqs, verified_reqs, demoted_claims)
    if chunk_count > 1:
        stats.chunked = True
        stats.chunk_count = chunk_count
        stats.chunk_notice = (
            f"Long thread split across {chunk_count} message chunks ({active_count} active messages analyzed) "
            "to stay within model limits; results merged."
        )
    return verified_reqs, suggestions, unverified_assumptions, stats


def run_analysis_pipeline(
    raw_message: str,
    category: str = "Website",
    groq_service: Optional[GroqService] = None,
    id_prefix: str = "MSG",
    provenance: ProvenanceType = ProvenanceType.CLIENT_SAID,
    include_missing_checklist: bool = True,
    allow_sample_mode_label: bool = True,
    force_demo_mode: bool = False,
    parsed_messages: Optional[List[CleanedMessagePart]] = None,
    participant_roles: Optional[Dict[str, str]] = None,
    date_preference: Optional[str] = None,
    orchestrator: Optional[CrossModelOrchestrator] = None,
) -> PipelineResult:
    """
    Execute cleaning -> extraction (AI with failover to secondary / rules) -> Trust Layer -> Debt/Questions -> Scoring.
    Enforces speaker roles and dual-model parallel Step B when active providers exist.
    """
    if parsed_messages is not None:
        cleaned_parts = [m.model_copy(deep=True) for m in parsed_messages]
        speakers = {m.sender for m in cleaned_parts if not m.is_system and m.sender}
        is_multi_import = len(speakers) > 1 or any(
            (m.source_type or "plain") not in ("plain", "client_reply") for m in cleaned_parts
        )
    else:
        parsed_import = auto_detect_and_parse_text(raw_message, date_preference=date_preference)
        speakers = {m.sender for m in parsed_import.messages if not m.is_system and m.sender}
        is_multi_import = len(speakers) > 1 or any(
            str(s).lower().startswith("unknown") for s in speakers
        )
        if parsed_import.is_multi_speaker or participant_roles:
            cleaned_parts = parsed_import.messages
            if id_prefix != "MSG":
                for i, p in enumerate(cleaned_parts, start=1):
                    p.message_id = f"{id_prefix}-{i:03d}"
        else:
            cleaned_parts = clean_message_thread(raw_message, id_prefix=id_prefix)
            for idx, p in enumerate(cleaned_parts):
                p.sender = p.sender or "Client"
                p.source_type = "plain"
                p.sender_role = "client"
                p.order_index = idx
                p.timestamp_note = p.timestamp_note or "plain paste"

    if participant_roles is not None:
        cleaned_parts = apply_participant_roles(cleaned_parts, participant_roles, default_plain_to_client=False)
    elif is_multi_import:
        # Multi-speaker or explicitly structured import without roles: unassigned senders stay 'unknown'
        cleaned_parts = apply_participant_roles(cleaned_parts, None, default_plain_to_client=False)
    else:
        # Single-speaker plain/self-submitted message -> declared client unless already explicitly tagged non-client
        for p in cleaned_parts:
            if not p.is_system and not p.sender_role:
                p.sender_role = "client"

    parts_by_id = {p.message_id: p for p in cleaned_parts}
    sources = {p.message_id: p.cleaned_text for p in cleaned_parts}
    client_parts = [p for p in cleaned_parts if not p.is_system and p.sender_role == "client"]
    llm_parts = [p for p in cleaned_parts if not p.is_system and p.sender_role != "ignore"]

    has_custom_groq_double = (
        groq_service is not None
        and (type(groq_service) is not GroqService or groq_service._injected_fn is not None)
    )

    if force_demo_mode:
        class _OfflineGroq(GroqService):
            @property
            def is_available(self) -> bool:
                return False

        groq = _OfflineGroq()
        active_orch: Optional[CrossModelOrchestrator] = None
    elif has_custom_groq_double:
        groq = groq_service
        active_orch = None
    else:
        groq = groq_service or GroqService()
        active_orch = orchestrator or CrossModelOrchestrator(
            groq_key=groq._api_key_override,
            groq_model=groq._model_override,
        )

    use_orch = active_orch is not None and active_orch.is_available
    ai_capable = bool((use_orch) or (not use_orch and groq.is_available))

    used_ai = False
    ai_payload: Optional[GroqExtractionPayload] = None
    extract_attempts: List[dict] = []
    chunks = _chunk_message_parts(llm_parts) if ai_capable and llm_parts else []

    if ai_capable and chunks:
        merged_reqs = []
        merged_sugs = []
        seen_req_keys = set()
        seen_sug_keys = set()
        prompt_builder = GroqService()
        for chunk in chunks:
            chunk_text = _format_parts_for_llm(chunk)
            if use_orch and active_orch is not None:
                sys_p, usr_p = prompt_builder.build_extraction_prompts(chunk_text, category=category)
                chunk_payload, attempts = active_orch.call_with_failover(
                    sys_p,
                    usr_p,
                    GroqExtractionPayload,
                    max_tokens=4096,
                )
                extract_attempts.extend(attempts)
            else:
                chunk_payload, _err = groq.extract_requirements(chunk_text, category=category)
            if chunk_payload:
                for item in chunk_payload.requirements:
                    rk = ((item.slot_key or item.title.lower()), item.evidence_quote.strip().lower())
                    if rk not in seen_req_keys:
                        seen_req_keys.add(rk)
                        merged_reqs.append(item)
                for sug in chunk_payload.suggestions:
                    sk = sug.title.strip().lower()
                    if sk not in seen_sug_keys:
                        seen_sug_keys.add(sk)
                        merged_sugs.append(sug)
        if merged_reqs or merged_sugs:
            ai_payload = GroqExtractionPayload(requirements=merged_reqs, suggestions=merged_sugs)
            used_ai = True

    if used_ai and ai_payload is not None:
        default_msg_id = client_parts[0].message_id if client_parts else (cleaned_parts[0].message_id if cleaned_parts else f"{id_prefix}-001")
        raw_reqs, suggestions = _merge_ai_extraction_with_checklist(
            ai_payload=ai_payload,
            default_msg_id=default_msg_id,
            valid_source_ids=set(sources.keys()),
            provenance=provenance,
            include_missing_checklist=include_missing_checklist,
        )
        mode = "ai"
        mode_notice = "AI mode active (Groq + backend Trust Layer verification)"
    else:
        raw_reqs, suggestions = extract_requirements_rule_based(
            cleaned_parts=client_parts,
            category=category,
            provenance=provenance,
            include_missing_checklist=include_missing_checklist,
        )
        if allow_sample_mode_label and is_exact_preset_text(raw_message) is not None:
            mode = "sample_data"
            mode_notice = "Sample data preset — AI unavailable, evaluated by deterministic rules & Trust Layer"
        else:
            mode = "rule_based"
            mode_notice = "AI unavailable, rule-based results only"

    # Extract deterministic client affirmations (Pending Review) & unanswered builder proposals
    affirmed_reqs, unanswered_builder_proposals = _extract_affirmations_and_builder_proposals(cleaned_parts)
    if affirmed_reqs:
        raw_reqs.extend(affirmed_reqs)

    # Mandatory Backend Trust Layer Verification (Stage A CLIENT-ONLY + Step B parallel cross-model)
    verified_reqs, demoted_claims = verify_requirements_batch(
        requirements=raw_reqs,
        source_texts_by_id=sources,
        groq_service=groq if (used_ai and not use_orch) else None,
        use_ai_semantic=used_ai,
        source_parts_by_id=parts_by_id,
        orchestrator=active_orch if (used_ai and use_orch) else None,
    )

    # If AI providers were configured and ALL extraction attempts failed -> rules-only mode, confirm nothing automatically
    if ai_capable and not used_ai and extract_attempts:
        for vr in verified_reqs:
            if vr.status == RequirementStatus.CONFIRMED:
                vr.status = RequirementStatus.PENDING_REVIEW
                vr.approved_by_human = False
                vr.verification_mode = "rule_based_fallback"
                vr.verification_reason = (
                    "All configured AI providers failed during extraction; "
                    "downgraded to rules-only review and cannot confirm automatically."
                )
        mode = "rule_based"
        mode_notice = "Both AI models failed; rules-only fallback active (no requirements auto-confirmed)"

    # Derive accurate AI mode label from actual Step B / provider status
    if used_ai and use_orch and active_orch is not None:
        all_checks = [c for r in verified_reqs for c in (r.checks or [])]
        ok_providers = sorted({c["provider"] for c in all_checks if c.get("status") == "ok"})
        failed_notes = []
        seen_fail = set()
        for c in all_checks:
            if c.get("status") != "ok" and c.get("provider") not in seen_fail:
                seen_fail.add(c.get("provider"))
                reason_tag = "rate-limited" if c.get("status") == "rate_limited" else (c.get("error_code") or c.get("status"))
                failed_notes.append(f"{c['provider'].capitalize()} {reason_tag}")
        for att in extract_attempts:
            if att.get("status") != "ok" and att.get("provider") not in seen_fail and att.get("provider") not in ok_providers:
                seen_fail.add(att["provider"])
                reason_tag = "rate-limited" if att.get("status") == "rate_limited" else (att.get("error_code") or att.get("status"))
                failed_notes.append(f"{att['provider'].capitalize()} {reason_tag}")
        if len(ok_providers) >= 2:
            mode_notice = "AI mode: 2 models"
        elif len(ok_providers) == 1:
            p_label = ok_providers[0].capitalize()
            suffix = f"; {'; '.join(failed_notes)}" if failed_notes else ""
            mode_notice = f"AI mode: single model ({p_label}{suffix})"
        elif all_checks:
            mode = "rule_based"
            mode_notice = "AI unavailable, rule-based results only"
        else:
            snap = get_providers_status_snapshot(groq._api_key_override, groq._model_override)
            mode_notice = snap["mode_badge"]

    # Merge unanswered builder proposals without duplicating claims already demoted by Stage A
    existing_demoted_quotes = {
        (c.get("source_message_id"), (c.get("evidence_quote") or "").lower())
        for c in demoted_claims
    }
    for bp in unanswered_builder_proposals:
        bp_key = (bp.get("source_message_id"), (bp.get("evidence_quote") or "").lower())
        if bp_key not in existing_demoted_quotes:
            demoted_claims.append(bp)
            existing_demoted_quotes.add(bp_key)

    # Deterministic cross-message revision check strictly on active CLIENT messages
    revisions = detect_cross_message_revisions(client_parts)
    if revisions:
        verified_reqs = _apply_cross_message_revisions(
            verified_reqs=verified_reqs,
            revisions=revisions,
            sources=sources,
            provenance=provenance,
        )
        for req in verified_reqs:
            if req.source_message_id in parts_by_id:
                pt = parts_by_id[req.source_message_id]
                req.source_sender = pt.sender
                req.source_timestamp = pt.raw_timestamp or pt.timestamp
                req.source_timestamp_note = pt.timestamp_note

    verified_reqs, suggestions, unverified_assumptions, pipeline_stats = _build_firewall_and_stats(
        cleaned_parts=cleaned_parts,
        raw_reqs=raw_reqs,
        verified_reqs=verified_reqs,
        demoted_claims=demoted_claims,
        suggestions=suggestions,
        category=category,
        chunk_count=max(len(chunks), 1),
        active_count=len(llm_parts),
    )

    debt_items = build_debt_items(verified_reqs)
    debt_dicts = [d.model_dump(mode="json") for d in debt_items]
    questions = generate_clarification_questions(verified_reqs)
    readiness = evaluate_readiness(verified_reqs, debt_dicts)
    path_to_green = compute_path_to_green(verified_reqs, questions, debt_dicts)
    audit_log = build_verification_audit_entries(verified_reqs, default_mode=mode)

    return PipelineResult(
        mode=mode,
        mode_notice=mode_notice,
        cleaned_messages=cleaned_parts,
        requirements=verified_reqs,
        ai_suggestions=suggestions,
        unverified_assumptions=unverified_assumptions,
        debt_items=debt_items,
        questions=questions,
        readiness=readiness,
        sources=sources,
        pipeline_stats=pipeline_stats,
        path_to_green=path_to_green,
        audit_log=audit_log,
    )


def rerun_verification_for_roles(
    raw_message: str,
    existing_cleaned_messages: List[dict],
    new_participant_roles: Dict[str, str],
    category: str = "Website",
    existing_suggestions: Optional[List[dict]] = None,
    existing_questions: Optional[List[dict]] = None,
    existing_requirements: Optional[List[dict]] = None,
    existing_debt_items: Optional[List[dict]] = None,
    existing_audit_log: Optional[List[dict]] = None,
) -> PipelineResult:
    """Re-apply participant roles and re-run verification while preserving manual ('you_added', custom/resolved debt, custom questions, human edits) work."""
    parts = [CleanedMessagePart(**m) for m in (existing_cleaned_messages or [])]
    if not parts:
        parsed_import = auto_detect_and_parse_text(raw_message)
        parts = parsed_import.messages

    updated_parts = apply_participant_roles(parts, new_participant_roles, default_plain_to_client=False)
    result = run_analysis_pipeline(
        raw_message=raw_message,
        category=category,
        parsed_messages=updated_parts,
        participant_roles=new_participant_roles,
        allow_sample_mode_label=False,
    )

    client_msg_ids = {
        p.message_id
        for p in updated_parts
        if not p.is_system and p.sender_role == "client"
    }

    # Preserve manually added requirements, approved suggestions, and manual human-approved edits still backed by valid client quotes
    existing_slot_titles = {(r.slot_key, r.title.lower()): idx for idx, r in enumerate(result.requirements)}
    for raw_ex in (existing_requirements or []):
        ex = RequirementRecord(**raw_ex)
        is_manual = ex.provenance in (ProvenanceType.YOU_ADDED, ProvenanceType.APPROVED_SUGGESTION)
        if is_manual:
            # Verify manual item if it cites a non-client message -> clear false client confirmation
            if ex.source_message_id and ex.source_message_id not in client_msg_ids:
                ex.status = RequirementStatus.PENDING_REVIEW
                ex.substring_verified = False
                ex.source_sender = None
                ex.verification_reason = "Original source message is no longer a Client participant; human re-confirmation required."
            if (ex.slot_key, ex.title.lower()) not in existing_slot_titles:
                ex.requirement_id = f"REQ-{len(result.requirements) + 1:03d}"
                result.requirements.append(ex)
                existing_slot_titles[(ex.slot_key, ex.title.lower())] = len(result.requirements) - 1
            continue

        # Preserve human review decisions on matching slot/title ONLY if speaker is still Client
        if ex.approved_by_human and ex.source_message_id in client_msg_ids and ex.substring_verified:
            idx = existing_slot_titles.get((ex.slot_key, ex.title.lower()))
            if idx is not None:
                target = result.requirements[idx]
                if ex.title:
                    target.title = ex.title
                if ex.statement and ex.statement != target.statement:
                    target.statement = ex.statement
                target.approved_by_human = True

    # Preserve non-rejected user-approved/asked suggestions when titles don't collide
    kept_manual_sugs = [
        SuggestionRecord(**s)
        for s in (existing_suggestions or [])
        if s.get("status") in ("approved", "rejected", "asked_client") and not s.get("builder_proposed")
    ]
    existing_titles = {s.title.lower() for s in result.ai_suggestions}
    for ks in kept_manual_sugs:
        if ks.title.lower() not in existing_titles:
            result.ai_suggestions.append(ks)

    # Preserve custom debt items (DEBT-MAN-*, DEBT-SUG-*) and previously resolved non-client-dependent resolutions
    merged_debt = [d.model_dump(mode="json") for d in result.debt_items]
    seen_debt_ids = {d.get("id") for d in merged_debt}
    resolved_by_req = {
        d.get("requirement_id"): d
        for d in (existing_debt_items or [])
        if d.get("requirement_id") and d.get("status") == "resolved"
    }
    for d in merged_debt:
        rid = d.get("requirement_id")
        if rid and rid in resolved_by_req:
            # Keep resolution only if that requirement isn't freshly missing from role change
            req_obj = next((r for r in result.requirements if r.requirement_id == rid), None)
            if req_obj and req_obj.status == RequirementStatus.CONFIRMED:
                d["status"] = "resolved"
                d["resolution_answer"] = resolved_by_req[rid].get("resolution_answer")
    for prev_d in (existing_debt_items or []):
        did = str(prev_d.get("id") or "")
        is_custom = did.startswith(("DEBT-MAN-", "DEBT-SUG-")) or prev_d.get("requirement_id") is None
        if is_custom and did not in seen_debt_ids:
            merged_debt.append(dict(prev_d))
            seen_debt_ids.add(did)
    result.debt_items = [DebtItem(**d) for d in merged_debt]

    if existing_questions:
        ex_qs = [QuestionItem(**q) for q in existing_questions]
        custom_qs = [q for q in ex_qs if q.requirement_id is None and q.status != "removed"]
        regen_qs = generate_clarification_questions(result.requirements, existing_questions=ex_qs)
        seen_q_txt = {q.question.strip().lower() for q in regen_qs}
        for cq in custom_qs:
            if cq.question.strip().lower() not in seen_q_txt:
                regen_qs.append(cq)
        result.questions = regen_qs

    debt_dicts = [d.model_dump(mode="json") for d in result.debt_items]
    result.readiness = evaluate_readiness(result.requirements, debt_dicts)
    result.path_to_green = compute_path_to_green(result.requirements, result.questions, debt_dicts)
    new_audit = build_verification_audit_entries(result.requirements, default_mode=result.mode)
    result.audit_log = list(existing_audit_log or []) + new_audit

    return result
