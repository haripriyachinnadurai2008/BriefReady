"""Deterministic cross-message revision detector (independent of any LLM)."""

from dataclasses import dataclass
import re
from typing import Dict, List, Optional, Tuple

from app.schemas.analysis import CleanedMessagePart
from app.schemas.requirement import PriorityLevel, RequirementCategory

_MONTH_MAP = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}

_CURRENCY_MAP = {
    "rs": "INR",
    "rs.": "INR",
    "inr": "INR",
    "₹": "INR",
    "rupee": "INR",
    "rupees": "INR",
    "$": "USD",
    "usd": "USD",
    "dollar": "USD",
    "dollars": "USD",
    "€": "EUR",
    "eur": "EUR",
    "£": "GBP",
    "gbp": "GBP",
    "pound": "GBP",
    "pounds": "GBP",
}

_REVISION_CUE_RE = re.compile(
    r"\b(?:actually|sorry|revised|revision|changed|change|instead|now|update|updated|"
    r"push(?:ed)?|postpone(?:d)?|moved?|delay(?:ed)?|switch(?:ed)?|replace(?:d)?|cut|reduced|increased)\b",
    re.IGNORECASE,
)

_UNIT_TAIL = r"(?:\s*(?:k|mn|m|lakhs?|l|cr|crore)(?![A-Za-z0-9]))?"
_UNIT_MULTIPLIERS = {
    "k": 1_000.0,
    "l": 100_000.0,
    "lakh": 100_000.0,
    "lakhs": 100_000.0,
    "m": 1_000_000.0,
    "mn": 1_000_000.0,
    "cr": 10_000_000.0,
    "crore": 10_000_000.0,
}

_BUDGET_RE = re.compile(
    rf"(?P<quote>(?:budget(?:\s+(?:is|was|revised(?:\s+it)?(?:\s+to)?|of|to|around|at))?\s*)?"
    rf"(?P<val>(?:Rs\.?|INR|USD|EUR|GBP|₹|\$|€|£)\s*\d[\d,]*(?:\.\d+)?{_UNIT_TAIL}|"
    rf"\d[\d,]*(?:\.\d+)?{_UNIT_TAIL}\s*(?:rupees|dollars|usd|inr|eur|gbp|pounds)\b))",
    re.IGNORECASE,
)

_BUDGET_CONTEXT_RE = re.compile(
    rf"(?P<quote>\bbudget(?:\s+(?:is|was|revised(?:\s+it)?(?:\s+to)?|of|to|around|at))?\s*"
    rf"(?P<val>(?:Rs\.?|INR|USD|EUR|GBP|₹|\$|€|£)?\s*\d[\d,]*(?:\.\d+)?{_UNIT_TAIL}"
    rf"(?:\s*(?:rupees|dollars|usd|inr|eur|gbp|pounds))?))(?![A-Za-z0-9])",
    re.IGNORECASE,
)

_MONTH_NAMES = (
    r"Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?"
)

_DEADLINE_RE = re.compile(
    rf"(?P<quote>(?:(?:launch|complete|deliver|ready|go\s+live|live|deadline|finish|push(?:\s+launch)?|"
    rf"move(?:\s+deadline)?|moved?|postpone(?:d)?|changed?|target)\s+(?:by|before|on|to|until)\s+|"
    rf"(?:by|before|until|within|in)\s+)?"
    rf"(?P<val>"
    rf"\d{{1,2}}\s+(?:{_MONTH_NAMES})(?:\s+\d{{4}})?|"
    rf"(?:{_MONTH_NAMES})\s+\d{{1,2}}(?:,?\s+\d{{4}})?|"
    rf"\d+\s+(?:days?|weeks?|months?)|"
    rf"\d{{4}}-\d{{2}}-\d{{2}}|\d{{1,2}}[/-]\d{{1,2}}[/-]\d{{2,4}}"
    rf"))",
    re.IGNORECASE,
)

_TECH_GROUPS: Dict[str, Dict] = {
    "payment_gateway": {
        "slot_key": "technical_requirements",
        "slot_label": "payment gateway",
        "title": "Payment Gateway Integration",
        "category": RequirementCategory.TECHNICAL_REQUIREMENTS,
        "options": {
            "razorpay": "Razorpay",
            "stripe": "Stripe",
            "paypal": "PayPal",
            "paytm": "Paytm",
            "phonepe": "PhonePe",
            "cashfree": "Cashfree",
            "square": "Square",
            "braintree": "Braintree",
            "adyen": "Adyen",
        },
    },
    "frontend_platform": {
        "slot_key": "technical_requirements",
        "slot_label": "platform choice",
        "title": "Platform / Framework Choice",
        "category": RequirementCategory.TECHNICAL_REQUIREMENTS,
        "options": {
            "shopify": "Shopify",
            "woocommerce": "WooCommerce",
            "wordpress": "WordPress",
            "webflow": "Webflow",
            "squarespace": "Squarespace",
            "wix": "Wix",
            "next.js": "Next.js",
            "nextjs": "Next.js",
            "react": "React",
            "vue": "Vue",
            "angular": "Angular",
            "svelte": "Svelte",
        },
    },
    "backend_db": {
        "slot_key": "technical_requirements",
        "slot_label": "technical stack",
        "title": "Backend / Database Choice",
        "category": RequirementCategory.TECHNICAL_REQUIREMENTS,
        "options": {
            "postgresql": "PostgreSQL",
            "postgres": "PostgreSQL",
            "mysql": "MySQL",
            "mongodb": "MongoDB",
            "firebase": "Firebase",
            "supabase": "Supabase",
            "fastapi": "FastAPI",
            "django": "Django",
            "flask": "Flask",
            "node.js": "Node.js",
            "nodejs": "Node.js",
        },
    },
}

_EXCLUDED_TECH_PREFIX_RE = re.compile(
    r"(?:instead\s+of|rather\s+than|switch(?:ed|ing)?\s+from|replace(?:d|ing)?|drop(?:ped)?|"
    r"don'?t\s+(?:use|need|want)|do\s+not\s+(?:use|need|want)|not|no|without|from)\s*$",
    re.IGNORECASE,
)


@dataclass
class Mention:
    norm_key: str
    display_value: str
    quote: str
    message_id: str
    start: int
    end: int


@dataclass
class RevisionConflict:
    slot_key: str
    category: RequirementCategory
    slot_label: str
    title: str
    previous_value: str
    previous_quote: str
    previous_message_id: str
    revised_value: str
    revised_quote: str
    revised_message_id: str
    reason: str
    question: str
    is_critical: bool
    priority: PriorityLevel
    blocks: List[str]


def parse_budget_amount(val_str: str) -> Optional[float]:
    """
    Parse a budget expression into a plain numeric value.
    Unit suffixes (k, m, mn, l, lakh, lakhs, cr, crore) apply ONLY as whole tokens
    not followed by any letter/digit, preventing words like 'max' from matching 'm'.
    """
    s = val_str.strip().rstrip(".,;:!?")
    num_m = re.search(r"\d[\d,]*(?:\.\d+)?", s)
    if not num_m:
        return None
    raw_num = float(num_m.group(0).replace(",", ""))
    after = s[num_m.end() :].strip()
    suffix_m = re.match(r"^(k|mn|m|lakhs?|l|cr|crore)(?![A-Za-z0-9])", after, re.IGNORECASE)
    if suffix_m:
        raw_num *= _UNIT_MULTIPLIERS[suffix_m.group(1).lower()]
    return raw_num


def _normalize_budget(val_str: str) -> Optional[Tuple[str, str]]:
    clean_display = val_str.strip().rstrip(".,;:!?")
    amount = parse_budget_amount(clean_display)
    if amount is None:
        return None
    norm_str = str(int(amount)) if amount.is_integer() else str(round(amount, 2))
    return norm_str, clean_display


def _extract_budget_mentions(text: str, msg_id: str) -> List[Mention]:
    mentions: List[Mention] = []
    seen_spans: List[Tuple[int, int]] = []

    for pattern in (_BUDGET_RE, _BUDGET_CONTEXT_RE):
        for m in pattern.finditer(text):
            start, end = m.start(), m.end()
            if any(not (end <= s or start >= e) for s, e in seen_spans):
                continue
            val = m.group("val").strip()
            norm = _normalize_budget(val)
            if not norm:
                continue
            seen_spans.append((start, end))
            mentions.append(
                Mention(
                    norm_key=norm[0],
                    display_value=norm[1],
                    quote=m.group("quote").strip(),
                    message_id=msg_id,
                    start=start,
                    end=end,
                )
            )
    mentions.sort(key=lambda item: item.start)
    return mentions


def _normalize_deadline(val_str: str) -> Optional[Tuple[str, str]]:
    s = val_str.strip()
    low = s.lower()

    # Day Month [Year]
    m1 = re.match(r"^(\d{1,2})\s+([a-z]+)(?:\s+(\d{4}))?$", low)
    if m1:
        month = _MONTH_MAP.get(m1.group(2))
        if month:
            yr = m1.group(3) or ""
            return f"date:{yr}-{month:02d}-{int(m1.group(1)):02d}", s

    # Month Day [Year]
    m2 = re.match(r"^([a-z]+)\s+(\d{1,2})(?:,?\s+(\d{4}))?$", low)
    if m2:
        month = _MONTH_MAP.get(m2.group(1))
        if month:
            yr = m2.group(3) or ""
            return f"date:{yr}-{month:02d}-{int(m2.group(2)):02d}", s

    # Relative duration
    m3 = re.match(r"^(\d+)\s+(day|week|month)s?$", low)
    if m3:
        return f"dur:{m3.group(1)}:{m3.group(2)}", s

    # Numeric ISO / slash date
    if re.match(r"^\d{4}-\d{2}-\d{2}$", s) or re.match(r"^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$", s):
        return f"raw:{s}", s

    return None


def _extract_deadline_mentions(text: str, msg_id: str) -> List[Mention]:
    mentions: List[Mention] = []
    for m in _DEADLINE_RE.finditer(text):
        quote = m.group("quote").strip()
        val = m.group("val").strip()
        # Require a deadline/preposition cue OR month name (avoid raw number/date false positives)
        has_month = any(mon in val.lower() for mon in _MONTH_MAP)
        has_cue = quote.lower() != val.lower()
        if not (has_month or has_cue):
            continue
        # Ignore phrases like "for 30 days warranty" or "last 6 months"
        if re.search(r"\b(?:last|past|ago|experience|history)\b", text[max(0, m.start() - 18) : m.start()], re.I):
            continue
        norm = _normalize_deadline(val)
        if not norm:
            continue
        mentions.append(
            Mention(
                norm_key=norm[0],
                display_value=norm[1],
                quote=quote,
                message_id=msg_id,
                start=m.start(),
                end=m.end(),
            )
        )
    return mentions


def _extract_clause_around(text: str, start: int, end: int) -> str:
    left = max(
        text.rfind(".", 0, start),
        text.rfind("\n", 0, start),
        text.rfind(";", 0, start),
    )
    candidates = [i for i in (text.find(".", end), text.find("\n", end), text.find(";", end)) if i != -1]
    right = min(candidates) if candidates else len(text)
    snippet = text[left + 1 : right].strip(" .,\n;")
    return snippet or text[start:end]


def _extract_tech_mentions(text: str, msg_id: str) -> Dict[str, List[Mention]]:
    grouped: Dict[str, List[Mention]] = {}
    for group_key, cfg in _TECH_GROUPS.items():
        options = cfg["options"]
        pattern = re.compile(
            r"\b(" + "|".join(re.escape(k) for k in sorted(options.keys(), key=len, reverse=True)) + r")\b",
            re.IGNORECASE,
        )
        items: List[Mention] = []
        for m in pattern.finditer(text):
            prefix = text[max(0, m.start() - 28) : m.start()]
            if _EXCLUDED_TECH_PREFIX_RE.search(prefix):
                continue
            canonical = options[m.group(1).lower()]
            quote = _extract_clause_around(text, m.start(), m.end())
            items.append(
                Mention(
                    norm_key=canonical.lower(),
                    display_value=canonical,
                    quote=quote,
                    message_id=msg_id,
                    start=m.start(),
                    end=m.end(),
                )
            )
        if items:
            grouped[group_key] = items
    return grouped


def _find_conflict_across_parts(
    mentions_by_part: List[Tuple[str, str, List[Mention]]],
    allow_intra_message: bool = True,
) -> Optional[Tuple[Mention, Mention]]:
    """
    Compare earliest vs latest distinct values across messages.
    Falls back to intra-message revisions only when separated by revision wording
    (and not a range like '$3,000 - $4,000').
    """
    part_reps: List[Mention] = []
    for _msg_id, _text, mlist in mentions_by_part:
        if not mlist:
            continue
        # If one message intentionally lists multiple distinct tech items ("React and Vue"), skip collapsing unless later message changes
        unique_keys = list(dict.fromkeys(m.norm_key for m in mlist))
        if len(unique_keys) == 1:
            part_reps.append(mlist[0])
        else:
            # Prefer last non-range value if message itself contains a revision cue
            part_reps.append(mlist[-1])

    if len(part_reps) >= 2:
        first = part_reps[0]
        last = part_reps[-1]
        if first.norm_key != last.norm_key:
            return first, last

    if allow_intra_message and len(mentions_by_part) == 1:
        _msg_id, text, mlist = mentions_by_part[0]
        if len(mlist) >= 2:
            first, last = mlist[0], mlist[-1]
            if first.norm_key != last.norm_key:
                between = text[first.end : last.start]
                is_range = bool(re.match(r"^\s*(?:-|–|to|and|or)\s*$", between, re.I))
                if not is_range and _REVISION_CUE_RE.search(between):
                    return first, last
    return None


def detect_cross_message_revisions(cleaned_parts: List[CleanedMessagePart]) -> List[RevisionConflict]:
    """
    Deterministically compare budget, deadline, and payment gateway/technical choices
    across cleaned message parts, independent of the LLM.
    """
    if not cleaned_parts:
        return []

    conflicts: List[RevisionConflict] = []

    # 1. Budget revisions
    budget_parts = [
        (p.message_id, p.cleaned_text, _extract_budget_mentions(p.cleaned_text, p.message_id))
        for p in cleaned_parts
    ]
    b_pair = _find_conflict_across_parts(budget_parts)
    if b_pair:
        first, last = b_pair
        conflicts.append(
            RevisionConflict(
                slot_key="budget",
                category=RequirementCategory.BUDGET,
                slot_label="budget",
                title="Budget Range",
                previous_value=first.display_value,
                previous_quote=first.quote,
                previous_message_id=first.message_id,
                revised_value=last.display_value,
                revised_quote=last.quote,
                revised_message_id=last.message_id,
                reason=f"Client changed budget from {first.display_value} to {last.display_value}. Confirm which is final.",
                question=f"You mentioned {first.display_value} earlier and {last.display_value} later. Which should we use?",
                is_critical=True,
                priority=PriorityLevel.BLOCKING,
                blocks=["Scope lock", "Pricing"],
            )
        )

    # 2. Deadline revisions
    deadline_parts = [
        (p.message_id, p.cleaned_text, _extract_deadline_mentions(p.cleaned_text, p.message_id))
        for p in cleaned_parts
    ]
    d_pair = _find_conflict_across_parts(deadline_parts)
    if d_pair:
        first, last = d_pair
        conflicts.append(
            RevisionConflict(
                slot_key="target_deadline",
                category=RequirementCategory.DEADLINE,
                slot_label="deadline",
                title="Target Deadline",
                previous_value=first.display_value,
                previous_quote=first.quote,
                previous_message_id=first.message_id,
                revised_value=last.display_value,
                revised_quote=last.quote,
                revised_message_id=last.message_id,
                reason=f"Client changed deadline from {first.display_value} to {last.display_value}. Confirm which is final.",
                question=f"You mentioned {first.display_value} earlier and {last.display_value} later. Which should we use?",
                is_critical=True,
                priority=PriorityLevel.BLOCKING,
                blocks=["Timeline", "Milestones"],
            )
        )

    # 3. Payment gateway & technical choices
    tech_by_part = [_extract_tech_mentions(p.cleaned_text, p.message_id) for p in cleaned_parts]
    for group_key, cfg in _TECH_GROUPS.items():
        group_parts: List[Tuple[str, str, List[Mention]]] = []
        for p, gmap in zip(cleaned_parts, tech_by_part):
            group_parts.append((p.message_id, p.cleaned_text, gmap.get(group_key, [])))
        t_pair = _find_conflict_across_parts(group_parts)
        if t_pair:
            first, last = t_pair
            conflicts.append(
                RevisionConflict(
                    slot_key=cfg["slot_key"],
                    category=cfg["category"],
                    slot_label=cfg["slot_label"],
                    title=cfg["title"],
                    previous_value=first.display_value,
                    previous_quote=first.quote,
                    previous_message_id=first.message_id,
                    revised_value=last.display_value,
                    revised_quote=last.quote,
                    revised_message_id=last.message_id,
                    reason=f"Client changed {cfg['slot_label']} from {first.display_value} to {last.display_value}. Confirm which is final.",
                    question=f"You mentioned {first.display_value} earlier and {last.display_value} later. Which should we use?",
                    is_critical=False,
                    priority=PriorityLevel.BLOCKING,
                    blocks=["Architecture", "Integrations"],
                )
            )

    return conflicts
