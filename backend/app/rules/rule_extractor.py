"""Deterministic rule-based requirement extractor (works without any LLM)."""

import re
from typing import Dict, List, Optional, Tuple

from app.rules.checklist import WEBSITE_APP_CHECKLIST, ChecklistSlot
from app.rules.vague_terms import find_vague_terms
from app.schemas.analysis import CleanedMessagePart
from app.schemas.requirement import (
    PriorityLevel,
    ProvenanceType,
    RequirementCategory,
    RequirementRecord,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
)

# Concrete patterns that extract exact verbatim quotes from cleaned text
_DELIVERABLE_RE = re.compile(
    r"\b(?:e-?commerce\s+(?:website|store|site|platform)|online\s+store|"
    r"mobile\s+app(?:lication)?|ios\s+and\s+android\s+app|android\s+app|ios\s+app|"
    r"web\s+app(?:lication)?|saas\s+(?:platform|app|dashboard)|"
    r"booking\s+(?:website|portal|system|app)|portfolio\s+(?:website|site)|"
    r"landing\s+page|company\s+website|website|web\s+portal)\b",
    re.IGNORECASE,
)

_BUSINESS_CONTEXT_RE = re.compile(
    r"(?:for\s+(?:our|a|an|the)\s+[^.,;\n]{3,60}|"
    r"we\s+(?:are|run|own)\s+(?:a|an)\s+[^.,;\n]{3,60})",
    re.IGNORECASE,
)

_CONCRETE_DEADLINE_RE = re.compile(
    r"(?:(?:launch|complete|deliver|ready|live|deadline|finish)\s+(?:by|before|on)\s+"
    r"(?:\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?|"
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?|"
    r"\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})|"
    r"(?:by|before)\s+\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?|"
    r"(?:within|in)\s+\d+\s+(?:days?|weeks?|months?))",
    re.IGNORECASE,
)

_CONCRETE_BUDGET_RE = re.compile(
    r"(?:(?:budget(?:\s+is|\s+of)?\s*)?(?:Rs\.?|INR|USD|EUR|GBP|₹|\$|€|£)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|mn|m|lakhs?|l|cr|crore)(?![A-Za-z0-9]))?|"
    r"(?:budget(?:\s+is|\s+of)?\s*)\d[\d,]*(?:\.\d+)?(?:\s*(?:k|mn|m|lakhs?|l|cr|crore)(?![A-Za-z0-9]))?\s*(?:rupees|dollars|usd|inr|eur|gbp|pounds)?)",
    re.IGNORECASE,
)

_CONCRETE_CONTENT_RE = re.compile(
    r"(?:(?:about|around|approx\.?|roughly)?\s*\d+\s+(?:products?|items?|skus?|pages?|screens?|articles?|listings?)"
    r"(?:\s*,\s*(?:we\s+will\s+(?:send|provide|share)|including)\s+[^.\n]+)?|"
    r"(?:we\s+will\s+(?:send|provide|share)|client\s+will\s+provide)\s+(?:photos|images|descriptions|copy|content|logos?|videos?|assets?)[^.\n]*|"
    r"(?:photos\s+and\s+descriptions|product\s+photos|product\s+descriptions|brand\s+assets|all\s+copy\s+is\s+ready))",
    re.IGNORECASE,
)

_CONCRETE_DESIGN_RE = re.compile(
    r"(?:(?:we\s+like|inspired\s+by|similar\s+to|following)?\s*(?:these\s+)?(?:\w+\s+)?reference\s+(?:sites?|websites?|links?|apps?)(?:\s+for\s+(?:the\s+)?design)?|"
    r"we\s+like\s+these\s+two\s+reference\s+sites\s+for\s+the\s+design\.?|"
    r"figma\s+(?:file|designs?|link|mockups?)|brand\s+guidelines|style\s+guide|"
    r"pages?\s*(?:needed|required|:)\s*[^.\n]+)",
    re.IGNORECASE,
)

_HOSTING_RE = re.compile(
    r"\b(?:aws|amazon\s+web\s+services|vercel|netlify|render|heroku|digitalocean|"
    r"cloudflare|gcp|google\s+cloud|azure|cpanel|godaddy|hostinger|bluehost|"
    r"own\s+server|vps|shared\s+hosting|existing\s+domain\s+and\s+hosting|"
    r"deploy(?:ed|ment)?\s+(?:on|to)\s+\w+)\b",
    re.IGNORECASE,
)

_TECH_RE = re.compile(
    r"\b(?:razorpay|stripe|paypal|paytm|phonepe|upi|cashfree|"
    r"online\s+payments?(?:\s+options?)?|payment\s+gateway|oauth|sso|graphql|"
    r"rest\s+api|postgresql|mysql|mongodb|firebase|supabase|shopify|woocommerce|wordpress|react|next\.?js|fastapi)\b",
    re.IGNORECASE,
)

_FEATURE_PHRASES_RE = re.compile(
    r"(?:online\s+payment\s+options?\s+and\s+order\s+tracking|"
    r"order\s+tracking|shopping\s+cart|checkout|product\s+catalog|inventory\s+management|"
    r"appointment\s+booking|calendar\s+sync|user\s+dashboard|admin\s+panel|admin\s+dashboard|"
    r"search\s+and\s+filters?|email\s+notifications|whatsapp\s+notifications|"
    r"contact\s+form|customer\s+reviews|analytics\s+dashboard|role-based\s+access)",
    re.IGNORECASE,
)

_NEGATION_WINDOW_RE = re.compile(
    r"\b(?:don'?t\s+need|do\s+not\s+need|don'?t\s+want|do\s+not\s+want|no|without|exclude|skip|not\s+needed)\b",
    re.IGNORECASE,
)


_CLAUSE_BOUNDARY_RE = re.compile(
    r"(?:[.;!?\n,]+|\s*[—–]\s*|\s*--\s*|\s+-\s+|\bbut\b)",
    re.IGNORECASE,
)


def _is_negated_before(text: str, match_start: int) -> bool:
    window_start = max(0, match_start - 45)
    for m in _CLAUSE_BOUNDARY_RE.finditer(text, 0, match_start):
        if m.end() > window_start:
            window_start = m.end()
    prefix = text[window_start:match_start]
    return bool(_NEGATION_WINDOW_RE.search(prefix))


def _find_sentence_around(text: str, start: int, end: int) -> str:
    left = max(text.rfind(".", 0, start), text.rfind("\n", 0, start))
    right_candidates = [idx for idx in (text.find(".", end), text.find("\n", end)) if idx != -1]
    right = min(right_candidates) + 1 if right_candidates else len(text)
    snippet = text[left + 1 : right].strip()
    return snippet or text[start:end]


def _extract_from_single_text(
    text: str,
    message_id: str,
    provenance: ProvenanceType,
) -> Dict[str, RequirementRecord]:
    """Extract matched checklist slots from a single cleaned message part."""
    found: Dict[str, RequirementRecord] = {}
    slot_lookup: Dict[str, ChecklistSlot] = {s.slot_key: s for s in WEBSITE_APP_CHECKLIST}

    # 1. Core Deliverable
    deliv_match = _DELIVERABLE_RE.search(text)
    if deliv_match:
        slot = slot_lookup["core_deliverable"]
        quote = deliv_match.group(0)
        found["core_deliverable"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title=slot.title,
            statement=f"Build a {quote.lower()} as the core deliverable.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 2. Project Overview / Business Context
    biz_match = _BUSINESS_CONTEXT_RE.search(text)
    if biz_match:
        slot = slot_lookup["project_overview"]
        quote = biz_match.group(0).strip()
        # Trim trailing feature clauses like "with online payment..."
        if " with " in quote.lower():
            idx = quote.lower().find(" with ")
            quote = quote[:idx].strip()
        found["project_overview"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title=slot.title,
            statement=f"Project built {quote}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 3. Core Features (respecting negations!)
    positive_features: List[str] = []
    negative_features: List[str] = []
    first_pos_quote = ""
    for m in _FEATURE_PHRASES_RE.finditer(text):
        phrase = m.group(0).strip()
        if _is_negated_before(text, m.start()):
            negative_features.append(phrase)
        else:
            if not first_pos_quote:
                first_pos_quote = phrase
            positive_features.append(phrase)

    if positive_features:
        slot = slot_lookup["core_features"]
        unique_feats = list(dict.fromkeys(positive_features))
        found["core_features"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Core Features (" + ", ".join(unique_feats[:2]) + ")",
            statement="Requested features: " + ", ".join(unique_feats) + ".",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=first_pos_quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )
    elif negative_features:
        # Explicit exclusion of a feature
        slot = slot_lookup["core_features"]
        neg_quote = _find_sentence_around(text, text.lower().find(negative_features[0].lower()), text.lower().find(negative_features[0].lower()) + len(negative_features[0]))
        found["core_features"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Excluded Feature Scope",
            statement="Client explicitly excluded: " + ", ".join(negative_features) + ". Core feature list still needs definition.",
            status="unclear",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=neg_quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 4. Design Direction & Pages
    design_concrete = _CONCRETE_DESIGN_RE.search(text)
    vague_design = find_vague_terms(text, "design")
    if design_concrete:
        slot = slot_lookup["design_direction"]
        quote = design_concrete.group(0).strip()
        found["design_direction"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Design Style & References",
            statement=f"Design direction clarified via client reference: {quote}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )
    elif vague_design:
        slot = slot_lookup["design_direction"]
        term = vague_design[0]
        pos = text.lower().find(term)
        quote = _find_sentence_around(text, pos, pos + len(term))
        found["design_direction"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Design Style & Pages/Screens",
            statement=f"Client used subjective design terms ({', '.join(vague_design)}) without visual references, brand guide, or page list.",
            status="unclear",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 5. Deadline
    deadline_concrete = _CONCRETE_DEADLINE_RE.search(text)
    vague_deadline = find_vague_terms(text, "deadline")
    if deadline_concrete:
        slot = slot_lookup["target_deadline"]
        quote = deadline_concrete.group(0).strip()
        found["target_deadline"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Launch Deadline",
            statement=f"Confirmed target timeline: {quote}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )
    elif vague_deadline:
        slot = slot_lookup["target_deadline"]
        term = vague_deadline[0]
        pos = text.lower().find(term)
        quote = _find_sentence_around(text, pos, pos + len(term))
        found["target_deadline"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Launch Deadline",
            statement=f"Timeline stated vaguely ('{term}') with no target date or sprint window.",
            status="unclear",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 6. Budget
    budget_concrete = _CONCRETE_BUDGET_RE.search(text)
    vague_budget = find_vague_terms(text, "budget")
    if budget_concrete:
        slot = slot_lookup["budget"]
        quote = budget_concrete.group(0).strip()
        found["budget"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Project Budget",
            statement=f"Confirmed client budget: {quote}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )
    elif vague_budget:
        slot = slot_lookup["budget"]
        term = vague_budget[0]
        pos = text.lower().find(term)
        quote = text[pos : pos + len(term)]
        found["budget"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Project Budget",
            statement=f"Budget phrased ambiguously ('{quote}') with no numeric figure or range.",
            status="unclear",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 7. Content & Assets
    content_concrete = _CONCRETE_CONTENT_RE.search(text)
    if content_concrete:
        slot = slot_lookup["content_assets"]
        quote = content_concrete.group(0).strip().rstrip(".,")
        found["content_assets"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Product Content & Media Assets",
            statement=f"Client confirmed content scope and asset delivery: {quote}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 8. Technical Requirements (respecting negations)
    tech_matches = [m for m in _TECH_RE.finditer(text) if not _is_negated_before(text, m.start())]
    negated_tech = [m for m in _TECH_RE.finditer(text) if _is_negated_before(text, m.start())]
    if tech_matches:
        slot = slot_lookup["technical_requirements"]
        tech_names = list(dict.fromkeys(m.group(0).strip() for m in tech_matches))
        # Prefer full phrase around Razorpay/Stripe if "use Razorpay" appears
        use_match = re.search(r"\buse\s+(?:razorpay|stripe|paypal|shopify|woocommerce|vercel)\b", text, re.IGNORECASE)
        quote = use_match.group(0) if use_match else tech_matches[0].group(0).strip()
        found["technical_requirements"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Payment & Technical Integrations",
            statement=f"Technical integration specified: {', '.join(tech_names)}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )
    elif negated_tech:
        slot = slot_lookup["technical_requirements"]
        m = negated_tech[0]
        quote = _find_sentence_around(text, m.start(), m.end())
        found["technical_requirements"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title="Excluded Technical Integration",
            statement=f"Client explicitly stated they do NOT need {m.group(0).strip()}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=RiskLevel.LOW,
            priority=PriorityLevel.IMPORTANT,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    # 9. Hosting & Deployment
    hosting_match = _HOSTING_RE.search(text)
    if hosting_match:
        slot = slot_lookup["hosting_deployment"]
        quote = hosting_match.group(0).strip()
        found["hosting_deployment"] = RequirementRecord(
            requirement_id="TEMP",
            category=slot.category,
            slot_key=slot.slot_key,
            title=slot.title,
            statement=f"Hosting / deployment target specified: {quote}.",
            status="confirmed",
            provenance=provenance,
            source_message_id=message_id,
            evidence_quote=quote,
            risk_level=slot.risk_level,
            priority=slot.priority,
            blocks=list(slot.blocks),
            is_critical=slot.is_critical,
        )

    return found


def build_rule_suggestions(requirements: List[RequirementRecord], category: str = "Website") -> List[SuggestionRecord]:
    """Generate clearly labelled AI/system suggestions kept strictly out of Confirmed items."""
    text_blob = " ".join(r.statement.lower() for r in requirements)
    suggestions: List[SuggestionRecord] = []

    if "e-commerce" in text_blob or "store" in text_blob or "product" in text_blob:
        suggestions.extend(
            [
                SuggestionRecord(
                    id="SUG-001",
                    category=RequirementCategory.SCOPE_FEATURES,
                    title="Product Filters & Category Search",
                    statement="Add size, price, and category filters so shoppers can browse clothing items quickly.",
                    rationale="Common e-commerce usability feature not mentioned by client.",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    priority=PriorityLevel.NICE_TO_KNOW,
                    blocks=["UX", "Catalog"],
                ),
                SuggestionRecord(
                    id="SUG-002",
                    category=RequirementCategory.SCOPE_FEATURES,
                    title="Customer Wishlist",
                    statement="Allow shoppers to save items to a wishlist before checkout.",
                    rationale="Useful for apparel brands, but requires account/session state.",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    priority=PriorityLevel.NICE_TO_KNOW,
                    blocks=["Scope", "Quote"],
                ),
                SuggestionRecord(
                    id="SUG-003",
                    category=RequirementCategory.SCOPE_FEATURES,
                    title="Admin Inventory & Order Panel",
                    statement="Include a lightweight admin panel to update order tracking statuses and stock counts.",
                    rationale="Order tracking requires a way for the store owner to update shipment status.",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    priority=PriorityLevel.IMPORTANT,
                    blocks=["Operations", "Order Tracking"],
                ),
            ]
        )
    else:
        suggestions.extend(
            [
                SuggestionRecord(
                    id="SUG-001",
                    category=RequirementCategory.TECHNICAL_REQUIREMENTS,
                    title="SSL, Analytics & SEO Basics",
                    statement="Configure HTTPS/SSL, basic SEO metadata, and privacy-friendly analytics.",
                    rationale="Standard production baseline not explicitly stated in the request.",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    priority=PriorityLevel.NICE_TO_KNOW,
                    blocks=["Launch"],
                ),
                SuggestionRecord(
                    id="SUG-002",
                    category=RequirementCategory.SCOPE_FEATURES,
                    title="Contact / Lead Capture Form",
                    statement="Include a validated contact form with spam protection and email notifications.",
                    rationale="Common baseline for " + category.lower() + " projects.",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    priority=PriorityLevel.NICE_TO_KNOW,
                    blocks=["Scope"],
                ),
            ]
        )

    return suggestions


def _cross_message_conflict(prev: RequirementRecord, incoming: RequirementRecord) -> bool:
    if prev.status != "confirmed":
        return False
    p_low = prev.statement.lower()
    i_low = incoming.statement.lower()
    p_neg = any(k in p_low for k in ("do not need", "not need", "excluded"))
    i_neg = any(k in i_low for k in ("do not need", "not need", "excluded"))
    if p_neg != i_neg:
        return True
    p_nums = set(re.findall(r"\d[\d,]*", p_low))
    i_nums = set(re.findall(r"\d[\d,]*", i_low))
    if p_nums and i_nums and p_nums != i_nums:
        return True
    gateways = {"razorpay", "stripe", "paypal", "paytm", "aws", "vercel", "netlify"}
    p_gw = {g for g in gateways if g in p_low}
    i_gw = {g for g in gateways if g in i_low}
    if p_gw and i_gw and p_gw != i_gw:
        return True
    return False


def extract_requirements_rule_based(
    cleaned_parts: List[CleanedMessagePart],
    category: str = "Website",
    provenance: ProvenanceType = ProvenanceType.CLIENT_SAID,
    include_missing_checklist: bool = True,
) -> Tuple[List[RequirementRecord], List[SuggestionRecord]]:
    """Run deterministic rule-based extraction across cleaned message parts."""
    merged_slots: Dict[str, RequirementRecord] = {}

    for part in cleaned_parts:
        part_found = _extract_from_single_text(part.cleaned_text, part.message_id, provenance)
        for slot_key, record in part_found.items():
            if slot_key not in merged_slots:
                merged_slots[slot_key] = record
                continue
            prev = merged_slots[slot_key]
            if _cross_message_conflict(prev, record):
                prev.status = "pending_review"
                prev.semantic_verified = SemanticStatus.CONTRADICTED
                prev.risk_level = RiskLevel.HIGH
                prev.statement = (
                    f"Contradiction across messages: '{prev.statement}' ({prev.source_message_id}) "
                    f"vs '{record.statement}' ({record.source_message_id})."
                )
                prev.verification_reason = (
                    f"Client contradicted themselves across messages ({prev.source_message_id} vs "
                    f"{record.source_message_id}): '{prev.evidence_quote}' vs '{record.evidence_quote}'."
                )
            elif prev.status != "confirmed" and record.status == "confirmed":
                merged_slots[slot_key] = record

    results: List[RequirementRecord] = []
    counter = 1

    for slot in WEBSITE_APP_CHECKLIST:
        if slot.slot_key in merged_slots:
            rec = merged_slots[slot.slot_key]
            rec.requirement_id = f"REQ-{counter:03d}"
            results.append(rec)
            counter += 1
        elif include_missing_checklist:
            results.append(
                RequirementRecord(
                    requirement_id=f"REQ-{counter:03d}",
                    category=slot.category,
                    slot_key=slot.slot_key,
                    title=slot.title,
                    statement=slot.default_missing_statement,
                    status="missing",
                    provenance=ProvenanceType.TO_BE_CONFIRMED,
                    source_message_id=None,
                    evidence_quote="",
                    char_span=None,
                    substring_verified=False,
                    semantic_verified=SemanticStatus.NOT_CHECKED,
                    verification_reason="Not mentioned in client message; marked Missing by website/app checklist.",
                    risk_level=slot.risk_level,
                    approved_by_human=False,
                    priority=slot.priority,
                    blocks=list(slot.blocks),
                    is_critical=slot.is_critical,
                )
            )
            counter += 1

    suggestions = build_rule_suggestions(results, category=category)
    return results, suggestions
