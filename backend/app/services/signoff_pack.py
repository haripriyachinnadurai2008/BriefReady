"""Client Sign-Off Pack service: Acceptance Criteria drafting, deterministic scope-creep guard, strict GREEN gate, immutable hashed packs, and PDF/Markdown exports."""

from datetime import datetime, timezone
import hashlib
import io
import json
import re
from typing import Any, Dict, List, Optional, Tuple
import uuid
from pydantic import BaseModel, Field

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.core.security import INJECTION_DEFENSE_SYSTEM_INSTRUCTION, wrap_untrusted_client_text
from app.services.exporter import _format_speaker_attr, sanitize_plain_text
from app.services.llm_providers import CrossModelOrchestrator

SIGN_OFF_DISCLAIMER = (
    "Scope summary for sign-off, not a legal contract. "
    "No electronic signature is implemented; print and sign or confirm by reply."
)

_CURRENCY_RE = re.compile(
    r"(?:(?:Rs\.?|INR|USD|EUR|GBP|₹|\$|€|£)\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:k|mn|m|lakhs?|l|cr))?|"
    r"\d[\d,]*(?:\.\d+)?\s*(?:rupees|dollars|usd|inr|eur|gbp|pounds|k\b))",
    re.IGNORECASE,
)
_COUNT_UNIT_RE = re.compile(
    r"\b\d[\d,]*\s+(?:products?|items?|skus?|pages?|screens?|users?|days?|weeks?|months?|hours?|minutes?|seconds?|photos?|posters?|categories?|tiers?)\b",
    re.IGNORECASE,
)
_DATE_RE = re.compile(
    r"(?:\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
    r"Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)(?:\s+\d{4})?\b|"
    r"\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?\b|"
    r"\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b)",
    re.IGNORECASE,
)
_NAMED_SERVICE_RE = re.compile(
    r"\b(?:razorpay|stripe|paypal|paytm|phonepe|upi|cashfree|"
    r"shopify|woocommerce|wordpress|magento|webflow|framer|wix|"
    r"aws|vercel|netlify|render|heroku|digitalocean|cloudflare|firebase|supabase|"
    r"twilio|whatsapp|sendgrid|mailchimp|shiprocket|delhivery|oauth|"
    r"google\s+(?:pay|login|analytics)|apple\s+pay|hubspot|salesforce|zoho)\b",
    re.IGNORECASE,
)


class _DraftCriterionItem(BaseModel):
    requirement_id: str
    criteria: List[str] = Field(default_factory=list)


class _DraftCriteriaPayload(BaseModel):
    items: List[_DraftCriterionItem] = Field(default_factory=list)


def check_scope_creep(
    criterion_text: str,
    source_quote: str = "",
    approved_requirements: Optional[List[Dict[str, Any]]] = None,
) -> Tuple[bool, str, List[str]]:
    """
    Deterministic backend guard (NO LLM):
    Flags any amount, date, product/page count, or named service/gateway in criterion_text
    that does NOT appear in the source quote or already-approved requirement quotes/statements.
    """
    clean_text = sanitize_plain_text(criterion_text)
    if not clean_text:
        return False, "", []

    allowed_chunks = [source_quote or ""]
    for req in approved_requirements or []:
        if req.get("status") == "confirmed" or req.get("approved_by_human"):
            allowed_chunks.append(req.get("evidence_quote") or "")
            allowed_chunks.append(req.get("statement") or "")
    allowed_blob = " ".join(allowed_chunks).lower()
    allowed_digits = set(re.findall(r"\d[\d,]*", allowed_blob))

    ungrounded: List[str] = []

    for pat in (_CURRENCY_RE, _COUNT_UNIT_RE, _DATE_RE, _NAMED_SERVICE_RE):
        for m in pat.finditer(clean_text):
            token = m.group(0).strip()
            tok_low = token.lower()
            if tok_low in allowed_blob:
                continue
            # Allow equivalent numeric amount if digits + context overlap
            digits = re.findall(r"\d[\d,]*", tok_low)
            if digits and pat in (_CURRENCY_RE, _COUNT_UNIT_RE) and all(d in allowed_digits for d in digits):
                # Still check if unit noun changed cleanly only for named entities
                unit_words = [w for w in re.findall(r"[a-z]+", tok_low) if w not in ("rs", "inr", "usd", "eur", "gbp")]
                if not unit_words or any(w in allowed_blob for w in unit_words):
                    continue
            if token not in ungrounded:
                ungrounded.append(token)

    if ungrounded:
        reason = (
            "Introduces a value the client did not state. Check before approving. "
            f"(Flagged: {', '.join(ungrounded)})"
        )
        return True, reason, ungrounded
    return False, "", []


def _rule_draft_criteria_for_req(req: Dict[str, Any]) -> List[str]:
    title = sanitize_plain_text(req.get("title") or "Requirement")
    quote = sanitize_plain_text(req.get("evidence_quote") or req.get("statement") or "")
    slot = (req.get("slot_key") or "").lower()
    quote_low = quote.lower()

    if slot == "technical_requirements" and "razorpay" in quote_low:
        return [
            "Customer can complete checkout payment with Razorpay and receive an order confirmation.",
            "Failed or cancelled Razorpay payments show a clear retry message without creating paid orders.",
        ]
    if slot == "content_assets":
        return [
            f"All agreed content deliverables ({quote or title}) are uploaded and visible on the live site.",
        ]
    if slot == "target_deadline":
        return [
            f"Production build is deployed and ready for final client walkthrough by {quote or 'the agreed date'}.",
        ]
    if slot == "budget":
        return [
            f"Delivered initial scope aligns within {quote or 'the confirmed budget'} with zero unapproved add-ons.",
        ]
    if slot == "design_direction":
        return [
            f"Visual layout and typography follow the shared reference direction ({quote or title}) across desktop and mobile.",
        ]
    return [
        f"'{title}' behaves as agreed ({quote or sanitize_plain_text(req.get('statement'))}) and passes QA verification.",
    ]


def draft_acceptance_criteria(
    requirements: List[Dict[str, Any]],
    existing_criteria: Optional[List[Dict[str, Any]]] = None,
    orchestrator: Optional[CrossModelOrchestrator] = None,
    force_rule_only: bool = False,
) -> Tuple[List[Dict[str, Any]], str]:
    """
    Draft 1-3 plain-language testable criteria per Confirmed requirement.
    Backend ALWAYS copies source quote/sender/timestamp from the requirement (never LLM-generated).
    Preserves existing approved/edited/rejected criteria cleanly.
    """
    confirmed_reqs = [r for r in requirements if r.get("status") == "confirmed"]
    existing = list(existing_criteria or [])

    # Preserve non-rejected user decisions & manual criteria; replace only stale 'suggested' AI drafts for matching reqs
    kept: List[Dict[str, Any]] = [
        c
        for c in existing
        if c.get("provenance") == "You added" or c.get("status") in ("approved", "edited", "rejected")
    ]
    already_reviewed_req_ids = {
        c.get("requirement_id")
        for c in kept
        if c.get("requirement_id") and c.get("status") in ("approved", "edited")
    }

    target_reqs = [r for r in confirmed_reqs if r.get("requirement_id") not in already_reviewed_req_ids]
    if not target_reqs:
        return existing, "All confirmed requirements already have reviewed criteria."

    ai_drafts_by_id: Dict[str, List[str]] = {}
    mode_used = "deterministic rules"

    orch = None if force_rule_only else (orchestrator or CrossModelOrchestrator())
    if orch is not None and orch.is_available:
        sys_p = (
            f"{INJECTION_DEFENSE_SYSTEM_INSTRUCTION}\n\n"
            "Draft 1 to 3 short, plain-language testable acceptance criteria for each confirmed requirement. "
            "Do NOT invent new prices, deadlines, product counts, or third-party integrations that are not in the requirement quote. "
            'Return strict JSON: {"items": [{"requirement_id": "REQ-001", "criteria": ["...", "..."]}]}.'
        )
        req_lines = "\n".join(
            f"- {r['requirement_id']} | {r.get('title')}: {r.get('statement')} (quote: {r.get('evidence_quote', '')})"
            for r in target_reqs
        )
        usr_p = f"Draft criteria for these confirmed requirements:\n{wrap_untrusted_client_text(req_lines, label='CONFIRMED_REQS')}"
        payload, attempts = orch.call_with_failover(sys_p, usr_p, _DraftCriteriaPayload, max_tokens=1500)
        if payload and getattr(payload, "items", None):
            ok_prov = next((a["provider"] for a in attempts if a.get("status") == "ok"), "AI")
            mode_used = f"{ok_prov.capitalize()} AI-drafted"
            for item in payload.items:
                clean_list = [sanitize_plain_text(t) for t in (item.criteria or []) if sanitize_plain_text(t)]
                if clean_list:
                    ai_drafts_by_id[item.requirement_id] = clean_list[:3]

    next_idx = len(kept) + 1
    existing_ids = {c.get("criterion_id") for c in kept}
    now_iso = datetime.now(timezone.utc).isoformat()

    new_items: List[Dict[str, Any]] = []
    for req in target_reqs:
        rid = req.get("requirement_id")
        texts = ai_drafts_by_id.get(rid) or _rule_draft_criteria_for_req(req)
        src_quote = sanitize_plain_text(req.get("evidence_quote") or "")
        src_sender = sanitize_plain_text(req.get("source_sender") or "")
        src_ts = sanitize_plain_text(req.get("source_timestamp") or "")
        src_mid = sanitize_plain_text(req.get("source_message_id") or "")

        for txt in texts[:3]:
            while f"CRIT-{next_idx:03d}" in existing_ids:
                next_idx += 1
            cid = f"CRIT-{next_idx:03d}"
            existing_ids.add(cid)
            flagged, reason, tokens = check_scope_creep(txt, src_quote, requirements)
            new_items.append(
                {
                    "criterion_id": cid,
                    "requirement_id": rid,
                    "requirement_title": sanitize_plain_text(req.get("title") or ""),
                    "text": txt,
                    "source_quote": src_quote,
                    "source_sender": src_sender or None,
                    "source_timestamp": src_ts or None,
                    "source_message_id": src_mid or None,
                    "provenance": "AI-drafted",
                    "status": "suggested",
                    "approved_by_human": False,
                    "scope_creep_warning": flagged,
                    "scope_creep_reason": reason,
                    "scope_creep_tokens": tokens,
                    "created_at": now_iso,
                    "updated_at": now_iso,
                }
            )
            next_idx += 1

    return kept + new_items, mode_used


def create_manual_criterion(
    text: str,
    requirements: List[Dict[str, Any]],
    existing_criteria: List[Dict[str, Any]],
    requirement_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Create a manually authored criterion ('You added') working cleanly in rule-based mode."""
    clean_text = sanitize_plain_text(text)
    matched_req = next((r for r in requirements if r.get("requirement_id") == requirement_id), None)
    src_quote = sanitize_plain_text(matched_req.get("evidence_quote") or "") if matched_req else ""
    flagged, reason, tokens = check_scope_creep(clean_text, src_quote, requirements)

    existing_ids = {c.get("criterion_id") for c in existing_criteria}
    idx = len(existing_criteria) + 1
    while f"CRIT-{idx:03d}" in existing_ids:
        idx += 1

    now_iso = datetime.now(timezone.utc).isoformat()
    return {
        "criterion_id": f"CRIT-{idx:03d}",
        "requirement_id": matched_req.get("requirement_id") if matched_req else None,
        "requirement_title": sanitize_plain_text(matched_req.get("title")) if matched_req else "Manual Scope Criterion",
        "text": clean_text,
        "source_quote": src_quote,
        "source_sender": sanitize_plain_text(matched_req.get("source_sender")) if matched_req and matched_req.get("source_sender") else None,
        "source_timestamp": sanitize_plain_text(matched_req.get("source_timestamp")) if matched_req and matched_req.get("source_timestamp") else None,
        "source_message_id": sanitize_plain_text(matched_req.get("source_message_id")) if matched_req and matched_req.get("source_message_id") else None,
        "provenance": "You added",
        "status": "suggested",
        "approved_by_human": False,
        "scope_creep_warning": flagged,
        "scope_creep_reason": reason,
        "scope_creep_tokens": tokens,
        "created_at": now_iso,
        "updated_at": now_iso,
    }


def update_criterion_entry(
    criteria: List[Dict[str, Any]],
    criterion_id: str,
    action: str,
    requirements: List[Dict[str, Any]],
    new_text: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    target = next((c for c in criteria if c.get("criterion_id") == criterion_id), None)
    if not target:
        return None

    now_iso = datetime.now(timezone.utc).isoformat()
    if new_text is not None and sanitize_plain_text(new_text):
        target["text"] = sanitize_plain_text(new_text)
        flagged, reason, tokens = check_scope_creep(
            target["text"],
            target.get("source_quote") or "",
            requirements,
        )
        target["scope_creep_warning"] = flagged
        target["scope_creep_reason"] = reason
        target["scope_creep_tokens"] = tokens

    if action == "approve":
        target["status"] = "approved"
        target["approved_by_human"] = True
    elif action == "edit":
        target["status"] = "edited"
        target["approved_by_human"] = True
    elif action == "reject":
        target["status"] = "rejected"
        target["approved_by_human"] = False
    target["updated_at"] = now_iso
    return target


def check_green_pack_gate(project_dict: Dict[str, Any]) -> Tuple[bool, List[str]]:
    """Sign-Off Pack is ONLY allowed when readiness_verdict == 'GREEN'."""
    verdict = str(project_dict.get("readiness_verdict") or "RED").upper()
    if verdict == "GREEN":
        return True, []
    rd = project_dict.get("readiness_data") or {}
    reasons = list(rd.get("reasons") or [])
    missing_crit = list(rd.get("missing_critical_items") or [])
    contradictions = list(rd.get("open_contradictions") or [])
    msg_parts = [f"Safe-to-Start verdict is {verdict} ({rd.get('overall_score', project_dict.get('readiness_score', 0))}/100); GREEN is required to generate the Client Sign-Off Pack."]
    if missing_crit:
        msg_parts.append(f"Missing critical items: {', '.join(missing_crit)}.")
    if contradictions:
        msg_parts.append(f"Open contradictions: {'; '.join(contradictions)}.")
    for r in reasons:
        if r not in msg_parts:
            msg_parts.append(r)
    return False, msg_parts


def _extract_out_of_scope_exclusions(
    requirements: List[Dict[str, Any]],
    manual_out_of_scope: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    exclusions: List[Dict[str, Any]] = []
    seen = set()
    neg_cue = re.compile(
        r"\b(?:don'?t\s+need|do\s+not\s+need|not\s+needed|not\s+required|skip|can\s+wait|"
        r"fine\s+without|not\s+a\s+priority|hold\s+off|maybe\s+later|phase\s*2|out\s+of\s+scope|excluded?)\b",
        re.IGNORECASE,
    )
    for r in requirements:
        quote = sanitize_plain_text(r.get("evidence_quote") or "")
        stmt = sanitize_plain_text(r.get("statement") or "")
        is_client_exclusion = (
            r.get("semantic_verified") == "contradicted"
            or "excluded" in (r.get("title") or "").lower()
            or (quote and neg_cue.search(quote))
            or neg_cue.search(stmt)
        )
        if is_client_exclusion and r.get("provenance") not in ("approved_suggestion", "to_be_confirmed"):
            key = (quote or stmt).lower()
            if key not in seen:
                seen.add(key)
                exclusions.append(
                    {
                        "label": sanitize_plain_text(r.get("title") or "Excluded Item"),
                        "detail": stmt,
                        "evidence_quote": quote,
                        "source_sender": r.get("source_sender"),
                        "source_timestamp": r.get("source_timestamp"),
                        "source_message_id": r.get("source_message_id"),
                        "provenance": "Client stated",
                    }
                )

    for entry in manual_out_of_scope or []:
        txt = sanitize_plain_text(entry)
        if txt and txt.lower() not in seen:
            seen.add(txt.lower())
            exclusions.append(
                {
                    "label": txt,
                    "detail": txt,
                    "evidence_quote": "",
                    "provenance": "You added",
                }
            )
    return exclusions


def build_signoff_pack(
    project_dict: Dict[str, Any],
    versions_history: List[Dict[str, Any]],
    client_name_override: Optional[str] = None,
    manual_out_of_scope: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Compile an immutable versioned Client Sign-Off Pack snapshot with SHA-256 hash."""
    reqs = project_dict.get("requirements") or []
    criteria = project_dict.get("acceptance_criteria") or []
    rd = project_dict.get("readiness_data") or {}
    latest_v = versions_history[0]["version_number"] if versions_history else 1

    approved_criteria_by_req: Dict[str, List[Dict[str, Any]]] = {}
    for c in criteria:
        # Unapproved, suggested, or rejected criteria NEVER appear!
        if c.get("approved_by_human") and c.get("status") in ("approved", "edited"):
            rid = c.get("requirement_id") or "GENERAL"
            approved_criteria_by_req.setdefault(rid, []).append(
                {
                    "criterion_id": c["criterion_id"],
                    "text": sanitize_plain_text(c["text"]),
                    "provenance": sanitize_plain_text(c.get("provenance") or "AI-drafted"),
                    "status": sanitize_plain_text(c["status"]),
                    "source_quote": sanitize_plain_text(c.get("source_quote") or ""),
                    "source_sender": c.get("source_sender"),
                    "source_timestamp": c.get("source_timestamp"),
                    "source_message_id": c.get("source_message_id"),
                    "scope_creep_warning": bool(c.get("scope_creep_warning")),
                }
            )

    confirmed_items: List[Dict[str, Any]] = []
    agreed_deadline = None
    agreed_budget = None
    deliverables_list: List[Dict[str, Any]] = []
    milestones_list: List[Dict[str, Any]] = []
    overview_list: List[str] = []
    client_resp_list: List[str] = []
    dev_resp_list: List[str] = []
    evidence_quotes_list: List[Dict[str, Any]] = []
    tbc_items: List[Dict[str, Any]] = []

    for r in reqs:
        if r.get("status") == "confirmed" and r.get("provenance") not in ("approved_suggestion", "to_be_confirmed"):
            rid = r.get("requirement_id")
            cat = sanitize_plain_text(r.get("category"))
            stmt = sanitize_plain_text(r.get("statement"))
            title = sanitize_plain_text(r.get("title"))
            quote = sanitize_plain_text(r.get("evidence_quote") or "")
            crit_list = approved_criteria_by_req.get(rid, [])
            entry = {
                "requirement_id": rid,
                "title": title,
                "category": cat,
                "statement": stmt,
                "evidence_quote": quote,
                "source_sender": r.get("source_sender"),
                "source_timestamp": r.get("source_timestamp"),
                "source_message_id": r.get("source_message_id"),
                "criteria": crit_list,
                "has_criteria": len(crit_list) > 0,
            }
            confirmed_items.append(entry)
            if quote:
                evidence_quotes_list.append(
                    {
                        "requirement_id": rid,
                        "title": title,
                        "evidence_quote": quote,
                        "source": _format_speaker_attr(entry),
                    }
                )
            if cat == "Project Overview" and stmt:
                overview_list.append(stmt)
            if cat in ("Deliverables", "Pages/Screens"):
                deliverables_list.append(entry)
            if cat == "Milestones":
                milestones_list.append(entry)
            if cat == "Content and Assets" and stmt:
                client_resp_list.append(f"{title}: {stmt}")
            if cat in ("Scope and Features", "Technical Requirements", "Hosting and Deployment", "Deliverables") and stmt:
                dev_resp_list.append(f"{title}: {stmt}")
            if r.get("slot_key") == "target_deadline" and not agreed_deadline:
                agreed_deadline = entry
            if r.get("slot_key") == "budget" and not agreed_budget:
                agreed_budget = entry
        elif r.get("status") != "confirmed" and r.get("provenance") != "approved_suggestion":
            tbc_items.append(
                {
                    "requirement_id": r.get("requirement_id"),
                    "title": sanitize_plain_text(r.get("title")),
                    "status": sanitize_plain_text(r.get("status")),
                    "priority": sanitize_plain_text(r.get("priority", "important")),
                    "statement": sanitize_plain_text(r.get("statement")),
                }
            )

    roles_map = project_dict.get("participant_roles") or {}
    client_speakers = [s for s, rl in roles_map.items() if rl == "client"]
    builder_speakers = [s for s, rl in roles_map.items() if rl == "builder"]
    resolved_client_name = sanitize_plain_text(
        client_name_override or project_dict.get("client_name") or (client_speakers[0] if client_speakers else "")
    ) or "Not specified"
    resolved_dev_name = sanitize_plain_text(builder_speakers[0] if builder_speakers else "") or "Not specified"

    manual_criteria = approved_criteria_by_req.get("GENERAL", [])
    out_of_scope = _extract_out_of_scope_exclusions(reqs, manual_out_of_scope)
    change_log = [
        {
            "version_number": v["version_number"],
            "change_summary": sanitize_plain_text(v.get("change_summary")),
            "change_reason": sanitize_plain_text(v.get("change_reason")),
            "score": (v.get("snapshot") or {}).get("readiness_score"),
            "verdict": (v.get("snapshot") or {}).get("readiness_verdict"),
            "created_at": str(v.get("created_at") or "")[:19],
        }
        for v in sorted(versions_history, key=lambda x: x["version_number"])
    ]

    now_dt = datetime.now(timezone.utc)
    pack_data = {
        "title": sanitize_plain_text(project_dict.get("name")) or "Not specified",
        "project_name": sanitize_plain_text(project_dict.get("name")) or "Not specified",
        "client_name": resolved_client_name,
        "client_details": {
            "name": resolved_client_name,
            "participants": client_speakers or (["Not specified"] if resolved_client_name == "Not specified" else [resolved_client_name]),
        },
        "developer_details": {
            "name": resolved_dev_name,
            "participants": builder_speakers or ["Not specified"],
        },
        "overview": " ".join(overview_list) if overview_list else "Not specified",
        "project_version": latest_v,
        "generated_date": now_dt.strftime("%Y-%m-%d"),
        "readiness_score": float(rd.get("overall_score", project_dict.get("readiness_score", 0.0))),
        "readiness_verdict": "GREEN",
        "agreed_deadline": agreed_deadline,
        "agreed_budget": agreed_budget,
        "budget": agreed_budget["statement"] if agreed_budget else "Not specified",
        "deadline_and_milestones": {
            "deadline": agreed_deadline["statement"] if agreed_deadline else "Not specified",
            "milestones": [f"{m['title']}: {m['statement']}" for m in milestones_list] or ["Not specified"],
        },
        "deliverables": deliverables_list,
        "client_responsibilities": client_resp_list or ["Not specified"],
        "developer_responsibilities": dev_resp_list or ["Not specified"],
        "scope": confirmed_items,
        "confirmed_requirements": confirmed_items,
        "criteria": [c for r in confirmed_items for c in r.get("criteria", [])] + manual_criteria,
        "standalone_approved_criteria": manual_criteria,
        "out_of_scope": out_of_scope,
        "to_be_confirmed": tbc_items,
        "evidence_quotes": evidence_quotes_list,
        "change_history": change_log,
        "change_log": change_log,
        "signoff_section": {
            "client_name": resolved_client_name,
            "developer_name": resolved_dev_name,
            "disclaimer": SIGN_OFF_DISCLAIMER,
        },
        "disclaimer": SIGN_OFF_DISCLAIMER,
    }
    canonical = json.dumps(pack_data, sort_keys=True, ensure_ascii=False)
    content_hash = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
    pack_num = len(project_dict.get("signoff_packs") or []) + 1

    return {
        "pack_id": f"PACK-{pack_num:03d}-{uuid.uuid4().hex[:6]}",
        "pack_version": pack_num,
        "project_version": latest_v,
        "created_at": now_dt.isoformat(),
        "content_hash": content_hash,
        "outdated": False,
        "pack_data": pack_data,
    }


def export_signoff_pack_markdown(pack_entry: Dict[str, Any]) -> str:
    pd = pack_entry["pack_data"]
    dev_name = (pd.get("developer_details") or {}).get("name") or "Not specified"
    dm = pd.get("deadline_and_milestones") or {}
    lines: List[str] = [
        f"# Scope Agreement & Client Sign-Off Pack — {pd['project_name']}",
        "",
        f"> **{pd['disclaimer']}**",
        "",
        f"- **Pack Version:** #{pack_entry['pack_version']} (Project v{pd['project_version']})",
        f"- **Content Hash (SHA-256):** `{pack_entry['content_hash']}`",
        f"- **Client Details:** {pd['client_name']}",
        f"- **Developer Details:** {dev_name}",
        f"- **Date:** {pd['generated_date']}",
        f"- **Safe-to-Start Verdict:** **{pd['readiness_verdict']} ({pd['readiness_score']}/100)**",
        "",
        "## Overview",
        pd.get("overview") or "Not specified",
        "",
        "## Budget, Deadline & Milestones",
    ]
    if pd.get("agreed_deadline"):
        d = pd["agreed_deadline"]
        lines.append(f"- **Deadline:** {d['statement']} — Quote ({_format_speaker_attr(d)}): \"{d['evidence_quote']}\"")
    else:
        lines.append(f"- **Deadline:** {dm.get('deadline') or 'Not specified'}")
    lines.append(f"- **Milestones:** {'; '.join(dm.get('milestones') or ['Not specified'])}")
    if pd.get("agreed_budget"):
        b = pd["agreed_budget"]
        lines.append(f"- **Budget:** {b['statement']} — Quote ({_format_speaker_attr(b)}): \"{b['evidence_quote']}\"")
    else:
        lines.append(f"- **Budget:** {pd.get('budget') or 'Not specified'}")

    lines.extend(["", "## Deliverables"])
    if pd.get("deliverables"):
        for dv in pd["deliverables"]:
            lines.append(f"- **{dv['title']}:** {dv['statement']}")
    else:
        lines.append("- Not specified")

    lines.extend(["", "## Responsibilities"])
    lines.append("- **Client Responsibilities:** " + "; ".join(pd.get("client_responsibilities") or ["Not specified"]))
    lines.append("- **Developer Responsibilities:** " + "; ".join(pd.get("developer_responsibilities") or ["Not specified"]))

    lines.extend(["", "## Confirmed Scope & Approved Acceptance Criteria"])
    for req in pd.get("confirmed_requirements", []):
        lines.append(f"### {req['requirement_id']}: {req['title']} ({req['category']})")
        lines.append(f"- **Requirement:** {req['statement']}")
        if req.get("evidence_quote"):
            lines.append(f"- **Source Quote ({_format_speaker_attr(req)}):** \"{req['evidence_quote']}\"")
        if req.get("criteria"):
            lines.append("- **Approved Acceptance Criteria:**")
            for c in req["criteria"]:
                lines.append(f"  - [{c['criterion_id']} | {c['provenance']}] {c['text']}")
        else:
            lines.append("- **Approved Acceptance Criteria:** No acceptance criteria yet")
        lines.append("")

    if pd.get("standalone_approved_criteria"):
        lines.append("### Additional Approved Criteria")
        for c in pd["standalone_approved_criteria"]:
            lines.append(f"- [{c.get('criterion_id', '')} | {c['provenance']}] {c['text']}")
        lines.append("")

    lines.append("## Explicit Out-of-Scope List")
    if not pd.get("out_of_scope"):
        lines.append("- Not specified")
    else:
        for ex in pd["out_of_scope"]:
            q = f' — Quote ({_format_speaker_attr(ex)}): "{ex["evidence_quote"]}"' if ex.get("evidence_quote") else ""
            lines.append(f"- **[{ex['provenance']}] {ex['label']}:** {ex['detail']}{q}")
    lines.append("")

    lines.append("## To Be Confirmed (Open Items)")
    if not pd.get("to_be_confirmed"):
        lines.append("- Not specified")
    else:
        for t in pd["to_be_confirmed"]:
            lines.append(f"- **[{t['priority'].upper()} | {t['status'].upper()}] {t['title']}:** {t['statement']}")
    lines.append("")

    lines.append("## Brief Evolution & Change History")
    for ch in pd.get("change_log", []):
        lines.append(f"- **v{ch['version_number']}** ({ch.get('score')}/100 {ch.get('verdict')}): {ch['change_summary']} — _{ch['change_reason']}_")
    lines.append("")

    lines.extend(
        [
            "## Sign-Off Signatures",
            "",
            "| Party | Name | Signature | Date |",
            "| --- | --- | --- | --- |",
            f"| **Client** | {pd['client_name']} | ________________________ | ____________ |",
            f"| **Developer** | {dev_name} | ________________________ | ____________ |",
        ]
    )
    return "\n".join(lines)


def _esc_pdf(val: Any) -> str:
    txt = sanitize_plain_text(val)
    return txt.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def export_signoff_pack_pdf(pack_entry: Dict[str, Any]) -> bytes:
    pd = pack_entry["pack_data"]
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=0.65 * inch,
        rightMargin=0.65 * inch,
        topMargin=0.6 * inch,
        bottomMargin=0.6 * inch,
        title=f"{pd['project_name']} - Client Sign-Off Pack v{pack_entry['pack_version']}",
    )
    styles = getSampleStyleSheet()
    title_st = ParagraphStyle("PackTitle", parent=styles["Heading1"], fontSize=16, spaceAfter=4, textColor=colors.HexColor("#0F172A"))
    h2_st = ParagraphStyle("PackH2", parent=styles["Heading2"], fontSize=11.5, spaceBefore=10, spaceAfter=4, textColor=colors.HexColor("#1E3A8A"))
    body_st = ParagraphStyle("PackBody", parent=styles["Normal"], fontSize=9, leading=12.5, spaceAfter=3.5, textColor=colors.HexColor("#1E293B"))
    meta_st = ParagraphStyle("PackMeta", parent=styles["Normal"], fontSize=8, leading=11, textColor=colors.HexColor("#475569"), spaceAfter=4)

    dev_name = (pd.get("developer_details") or {}).get("name") or "Not specified"
    dm = pd.get("deadline_and_milestones") or {}
    story: List[Any] = [
        Paragraph(_esc_pdf(f"SCOPE AGREEMENT — {pd['project_name']}"), title_st),
        Paragraph(
            f"<b>Pack:</b> #{pack_entry['pack_version']} (Project v{pd['project_version']}) &nbsp;|&nbsp; "
            f"<b>Client:</b> {_esc_pdf(pd['client_name'])} &nbsp;|&nbsp; "
            f"<b>Developer:</b> {_esc_pdf(dev_name)} &nbsp;|&nbsp; "
            f"<b>Date:</b> {_esc_pdf(pd['generated_date'])} &nbsp;|&nbsp; "
            f"<b>Verdict:</b> GREEN ({pd['readiness_score']}/100)",
            body_st,
        ),
        Paragraph(f"<i>{_esc_pdf(pd['disclaimer'])}</i>", meta_st),
        Paragraph(f"<i>Hash (SHA-256): {_esc_pdf(pack_entry['content_hash'])}</i>", meta_st),
        Spacer(1, 6),
        Paragraph("1. Project Overview", h2_st),
        Paragraph(_esc_pdf(pd.get("overview") or "Not specified"), body_st),
        Paragraph("2. Budget, Deadline & Milestones", h2_st),
    ]

    if pd.get("agreed_deadline"):
        d = pd["agreed_deadline"]
        story.append(Paragraph(f"&bull; <b>Deadline:</b> {_esc_pdf(d['statement'])} — <i>\"{_esc_pdf(d['evidence_quote'])}\" ({_esc_pdf(_format_speaker_attr(d))})</i>", body_st))
    else:
        story.append(Paragraph(f"&bull; <b>Deadline:</b> {_esc_pdf(dm.get('deadline') or 'Not specified')}", body_st))
    story.append(Paragraph(f"&bull; <b>Milestones:</b> {_esc_pdf('; '.join(dm.get('milestones') or ['Not specified']))}", body_st))
    if pd.get("agreed_budget"):
        b = pd["agreed_budget"]
        story.append(Paragraph(f"&bull; <b>Budget:</b> {_esc_pdf(b['statement'])} — <i>\"{_esc_pdf(b['evidence_quote'])}\" ({_esc_pdf(_format_speaker_attr(b))})</i>", body_st))
    else:
        story.append(Paragraph(f"&bull; <b>Budget:</b> {_esc_pdf(pd.get('budget') or 'Not specified')}", body_st))

    story.append(Paragraph("3. Deliverables & Responsibilities", h2_st))
    if pd.get("deliverables"):
        for dv in pd["deliverables"]:
            story.append(Paragraph(f"&bull; <b>{_esc_pdf(dv['title'])}:</b> {_esc_pdf(dv['statement'])}", body_st))
    else:
        story.append(Paragraph("&bull; <b>Deliverables:</b> Not specified", body_st))
    story.append(Paragraph(f"&bull; <b>Client Responsibilities:</b> {_esc_pdf('; '.join(pd.get('client_responsibilities') or ['Not specified']))}", body_st))
    story.append(Paragraph(f"&bull; <b>Developer Responsibilities:</b> {_esc_pdf('; '.join(pd.get('developer_responsibilities') or ['Not specified']))}", body_st))

    story.append(Paragraph("4. Confirmed Scope & Approved Acceptance Criteria", h2_st))
    for req in pd.get("confirmed_requirements", []):
        q_part = f' — Quote ({_esc_pdf(_format_speaker_attr(req))}): "{_esc_pdf(req["evidence_quote"])}"' if req.get("evidence_quote") else ""
        story.append(Paragraph(f"<b>{_esc_pdf(req['requirement_id'])}: {_esc_pdf(req['title'])}</b> ({_esc_pdf(req['category'])})<br/>{_esc_pdf(req['statement'])}<i>{q_part}</i>", body_st))
        if req.get("criteria"):
            for c in req["criteria"]:
                story.append(Paragraph(f"&nbsp;&nbsp;&bull; [{_esc_pdf(c['criterion_id'])} | {_esc_pdf(c['provenance'])}] {_esc_pdf(c['text'])}", body_st))
        else:
            story.append(Paragraph("&nbsp;&nbsp;&bull; <i>No acceptance criteria yet</i>", meta_st))

    story.append(Paragraph("5. Explicit Out-of-Scope List", h2_st))
    if not pd.get("out_of_scope"):
        story.append(Paragraph("&bull; Not specified.", body_st))
    else:
        for ex in pd["out_of_scope"]:
            q = f' — <i>"{_esc_pdf(ex["evidence_quote"])}" ({_esc_pdf(_format_speaker_attr(ex))})</i>' if ex.get("evidence_quote") else ""
            story.append(Paragraph(f"&bull; <b>[{_esc_pdf(ex['provenance'])}] {_esc_pdf(ex['label'])}:</b> {_esc_pdf(ex['detail'])}{q}", body_st))

    story.append(Paragraph("6. To Be Confirmed (Open Items)", h2_st))
    if not pd.get("to_be_confirmed"):
        story.append(Paragraph("&bull; Not specified.", body_st))
    else:
        for t in pd["to_be_confirmed"]:
            story.append(Paragraph(f"&bull; <b>[{_esc_pdf(t['priority'].upper())}] {_esc_pdf(t['title'])}:</b> {_esc_pdf(t['statement'])}", body_st))

    story.append(Paragraph("7. Brief Evolution & Change History", h2_st))
    for ch in pd.get("change_log", []):
        story.append(Paragraph(f"&bull; <b>v{ch['version_number']}</b> ({ch.get('score')}/100 {_esc_pdf(ch.get('verdict'))}): {_esc_pdf(ch['change_summary'])}", body_st))

    story.append(Spacer(1, 10))
    story.append(Paragraph("8. Scope Agreement Sign-Off", h2_st))
    sig_table = Table(
        [
            ["Party", "Name", "Signature", "Date"],
            ["Client", pd["client_name"], "________________________", "____________"],
            ["Developer", dev_name, "________________________", "____________"],
        ],
        colWidths=[1.0 * inch, 1.8 * inch, 2.3 * inch, 1.4 * inch],
    )
    sig_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E293B")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("PADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(sig_table)
    doc.build(story)
    return buffer.getvalue()
