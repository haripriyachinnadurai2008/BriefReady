"""Export project brief to JSON, Markdown, and PDF (via reportlab)."""

import io
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from reportlab.lib import colors
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _provenance_label(prov: str) -> str:
    mapping = {
        "client_said": "Client said",
        "client_reply": "Client reply",
        "client_affirmed": "Client affirmed (review)",
        "you_added": "You added",
        "approved_suggestion": "Approved suggestion",
        "to_be_confirmed": "To be confirmed (UNAPPROVED)",
    }
    return mapping.get(prov, prov)


def _format_speaker_attr(item: Dict[str, Any]) -> str:
    sender = item.get("source_sender") or ""
    ts = item.get("source_timestamp") or ""
    if sender and ts:
        return f"{sender}, {ts}"
    if sender:
        return sender
    if ts:
        return ts
    return item.get("source_message_id") or "MSG-001"


def export_project_json(project_dict: Dict[str, Any], latest_version: int) -> Dict[str, Any]:
    """Return structured JSON export preserving status, provenance, quotes, questions, assumptions, score & version."""
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "version_number": latest_version,
        "project": {
            "id": project_dict["id"],
            "name": project_dict["name"],
            "category": project_dict["category"],
            "analysis_mode": project_dict["analysis_mode"],
            "mode_notice": project_dict["mode_notice"],
        },
        "readiness": project_dict["readiness_data"],
        "requirements": project_dict["requirements"],
        "assumptions_and_suggestions": {
            "ai_suggestions": project_dict["ai_suggestions"],
            "unverified_assumptions": project_dict["unverified_assumptions"],
        },
        "assumption_debt": project_dict["debt_items"],
        "open_questions": project_dict["questions"],
        "brief": project_dict["brief"],
    }


def export_project_markdown(project_dict: Dict[str, Any], latest_version: int) -> str:
    """Render clean Markdown brief preserving status, provenance, evidence quotes, and unapproved markers."""
    readiness = project_dict.get("readiness_data", {})
    lines: List[str] = [
        f"# {project_dict['name']} — Verified Project Brief",
        "",
        f"- **Version:** v{latest_version}",
        f"- **Category:** {project_dict['category']}",
        f"- **Safe-to-Start Verdict:** **{readiness.get('verdict', 'RED')}** ({readiness.get('overall_score', 0)}/100) — {readiness.get('verdict_headline', '')}",
        f"- **Analysis Mode:** {project_dict.get('mode_notice', 'Rule-based')}",
        "",
        "## Readiness Pillars",
    ]
    for p in readiness.get("pillars", []):
        lines.append(f"- **{p['label']}:** {p['weighted_score']}/{p['weight']} (value={p['value']})")

    lines.extend(["", "## Requirements & Provenance"])
    for req in project_dict.get("requirements", []):
        prov = _provenance_label(req.get("provenance", "to_be_confirmed"))
        status = req.get("status", "missing").upper()
        unapproved_tag = "" if req.get("approved_by_human") or status == "CONFIRMED" else " [UNAPPROVED]"
        lines.append(f"- **[{status}]{unapproved_tag} {req['requirement_id']} — {req['title']}** ({req['category']})")
        lines.append(f"  - Statement: {req['statement']}")
        lines.append(f"  - Provenance: {prov}")
        if req.get("evidence_quote"):
            lines.append(f"  - Evidence ({_format_speaker_attr(req)}): \"{req['evidence_quote']}\"")
        lines.append(
            f"  - Verification: quote_verified={req.get('substring_verified', False)}, semantic={req.get('semantic_verified', 'not_checked')}"
        )

    lines.extend(["", "## Project Brief Sections"])
    brief = project_dict.get("brief", {})
    for sec in brief.values():
        if not isinstance(sec, dict):
            continue
        lines.append(f"### {sec.get('title', 'Section')}")
        if sec.get("summary"):
            lines.append(sec["summary"])
        for item in sec.get("items", []):
            tag = "[CONFIRMED]" if item.get("status") == "confirmed" else "[UNAPPROVED / OPEN]"
            quote = f" (Quote: \"{item['evidence_quote']}\")" if item.get("evidence_quote") else ""
            lines.append(f"- {tag} ({_provenance_label(item.get('provenance', ''))}) {item.get('text', '')}{quote}")
        lines.append("")

    lines.extend(["## Assumption Firewall — Suggestions & Unverified Items"])
    for sug in project_dict.get("ai_suggestions", []):
        status_label = "APPROVED SUGGESTION" if sug.get("status") == "approved" else f"UNAPPROVED ({sug.get('status', 'suggested').upper()})"
        lines.append(f"- **[{status_label}] {sug['title']}**: {sug['statement']}")

    lines.extend(["", "## Open Clarification Questions"])
    for q in project_dict.get("questions", []):
        if q.get("status") == "removed":
            continue
        lines.append(f"- **[{q.get('priority', 'important').upper()} | {q.get('status', 'open').upper()}]** {q['question']}")
        if q.get("client_response"):
            lines.append(f"  - Client Reply: {q['client_response']}")

    return "\n".join(lines)


def _esc(text: str) -> str:
    return (
        str(text or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def export_project_pdf(project_dict: Dict[str, Any], latest_version: int) -> bytes:
    """Generate a structured PDF brief using reportlab."""
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=LETTER,
        leftMargin=0.65 * inch,
        rightMargin=0.65 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
        title=f"{project_dict['name']} - BriefReady Brief",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "BriefTitle",
        parent=styles["Heading1"],
        fontSize=18,
        spaceAfter=6,
        textColor=colors.HexColor("#0F172A"),
    )
    h2_style = ParagraphStyle(
        "BriefH2",
        parent=styles["Heading2"],
        fontSize=13,
        spaceBefore=12,
        spaceAfter=6,
        textColor=colors.HexColor("#1E3A8A"),
    )
    body_style = ParagraphStyle(
        "BriefBody",
        parent=styles["Normal"],
        fontSize=9.5,
        leading=13.5,
        spaceAfter=4,
    )
    meta_style = ParagraphStyle(
        "BriefMeta",
        parent=styles["Normal"],
        fontSize=8.5,
        textColor=colors.HexColor("#475569"),
        spaceAfter=8,
    )

    readiness = project_dict.get("readiness_data", {})
    verdict = readiness.get("verdict", "RED")
    score = readiness.get("overall_score", 0)

    story: List[Any] = [
        Paragraph(_esc(f"{project_dict['name']} — Project Brief"), title_style),
        Paragraph(
            _esc(
                f"Version v{latest_version} | Category: {project_dict['category']} | "
                f"Safe-to-Start: {verdict} ({score}/100) — {readiness.get('verdict_headline', '')}"
            ),
            meta_style,
        ),
        Paragraph(_esc(f"Mode: {project_dict.get('mode_notice', 'Rule-based')}"), meta_style),
    ]

    # Pillar table
    pillar_rows = [["Pillar", "Weight", "Multiplier", "Score"]]
    for p in readiness.get("pillars", []):
        pillar_rows.append([p["label"], str(p["weight"]), str(p["value"]), str(p["weighted_score"])])
    pillar_rows.append(["Total Readiness Score", "100", "-", f"{score}/100 ({verdict})"])

    table = Table(pillar_rows, colWidths=[3.1 * inch, 1.0 * inch, 1.1 * inch, 1.6 * inch])
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E293B")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#F1F5F9")),
                ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
                ("PADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    story.append(table)
    story.append(Spacer(1, 10))

    story.append(Paragraph("Verified & Tracked Requirements", h2_style))
    for req in project_dict.get("requirements", []):
        status = req.get("status", "missing").upper()
        prov = _provenance_label(req.get("provenance", "to_be_confirmed"))
        unapproved = "" if (req.get("approved_by_human") or status == "CONFIRMED") else " [UNAPPROVED]"
        quote_part = f' | Quote ({_format_speaker_attr(req)}): "{req["evidence_quote"]}"' if req.get("evidence_quote") else ""
        text = (
            f"<b>[{_esc(status)}]{_esc(unapproved)} {_esc(req['requirement_id'])} — {_esc(req['title'])}</b> "
            f"({_esc(req['category'])})<br/>"
            f"{_esc(req['statement'])}<br/>"
            f"<i>Provenance: {_esc(prov)}{_esc(quote_part)} | "
            f"Quote Verified: {req.get('substring_verified', False)} | "
            f"Semantic: {_esc(req.get('semantic_verified', 'not_checked'))}</i>"
        )
        story.append(Paragraph(text, body_style))

    story.append(Paragraph("Brief Sections", h2_style))
    brief = project_dict.get("brief", {})
    for sec in brief.values():
        if not isinstance(sec, dict):
            continue
        story.append(Paragraph(f"<b>{_esc(sec.get('title', ''))}</b>: {_esc(sec.get('summary', ''))}", body_style))
        for item in sec.get("items", []):
            tag = "CONFIRMED" if item.get("status") == "confirmed" else "UNAPPROVED / OPEN"
            story.append(
                Paragraph(
                    f"&bull; [{_esc(tag)} | {_esc(_provenance_label(item.get('provenance', '')))}] {_esc(item.get('text', ''))}",
                    body_style,
                )
            )

    story.append(Paragraph("Assumption Firewall & Open Questions", h2_style))
    for sug in project_dict.get("ai_suggestions", []):
        tag = "APPROVED SUGGESTION" if sug.get("status") == "approved" else "UNAPPROVED SUGGESTION"
        story.append(
            Paragraph(f"&bull; <b>[{_esc(tag)}] {_esc(sug['title'])}</b>: {_esc(sug['statement'])}", body_style)
        )

    for q in project_dict.get("questions", []):
        if q.get("status") == "removed":
            continue
        story.append(
            Paragraph(
                f"&bull; <b>[{_esc(q.get('priority', 'important').upper())}]</b> {_esc(q['question'])}",
                body_style,
            )
        )

    doc.build(story)
    return buffer.getvalue()


_HTML_TAG_RE = re.compile(r"<[^>]+>")
_CTRL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def sanitize_plain_text(value: Any) -> str:
    """Strip HTML tags and control characters so exports contain clean plain text only."""
    text = str(value or "")
    text = _HTML_TAG_RE.sub("", text)
    text = _CTRL_CHAR_RE.sub("", text)
    return text.strip()


def build_export_document_data(
    snapshot_dict: Dict[str, Any],
    version_number: int,
    options: Dict[str, Any],
    versions_history: Optional[List[Dict[str, Any]]] = None,
    approval_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Compile structured, sanitized brief data for /project/:id/export and /share/:token.
    Strictly prevents AI suggestions or unapproved items from entering Confirmed Scope.
    """
    template = options.get("template", "full_brief")
    if template not in ("short_summary", "full_brief"):
        template = "full_brief"

    project_title = sanitize_plain_text(options.get("project_title") or snapshot_dict.get("name") or "Project Brief")
    client_name = sanitize_plain_text(options.get("client_name") or snapshot_dict.get("client_name") or "Client")

    include_confirmed = bool(options.get("include_confirmed_scope", True))
    include_pending = bool(options.get("include_pending_requirements", True))
    include_approved_sugs = bool(options.get("include_assumptions_approved", True))
    include_open_decisions = bool(options.get("include_open_decisions", True))
    include_quotes = bool(options.get("include_evidence_quotes", True))
    include_readiness = bool(options.get("include_readiness_summary", True))
    include_version_history = bool(options.get("include_version_history", False))

    readiness = snapshot_dict.get("readiness_data") or {}
    reqs = snapshot_dict.get("requirements") or []
    sugs = snapshot_dict.get("ai_suggestions") or []
    debt_items = snapshot_dict.get("debt_items") or []

    # 1. Confirmed Scope (NEVER includes approved_suggestion or to_be_confirmed)
    confirmed_scope: List[Dict[str, Any]] = []
    if include_confirmed:
        for r in reqs:
            prov = r.get("provenance", "to_be_confirmed")
            if r.get("status") == "confirmed" and prov not in ("approved_suggestion", "to_be_confirmed"):
                prov_label = _provenance_label(prov)
                if prov_label not in ("Client said", "Client reply", "You added"):
                    prov_label = "Client said"
                confirmed_scope.append(
                    {
                        "id": sanitize_plain_text(r.get("requirement_id")),
                        "title": sanitize_plain_text(r.get("title")),
                        "category": sanitize_plain_text(r.get("category")),
                        "statement": sanitize_plain_text(r.get("statement")),
                        "provenance_label": prov_label,
                        "evidence_quote": sanitize_plain_text(r.get("evidence_quote")) if include_quotes else "",
                        "source_message_id": sanitize_plain_text(r.get("source_message_id") or "MSG-001"),
                        "source_sender": sanitize_plain_text(r.get("source_sender") or ""),
                        "source_timestamp": sanitize_plain_text(r.get("source_timestamp") or ""),
                    }
                )
        if template == "short_summary":
            confirmed_scope = confirmed_scope[:6]

    # 2. Approved Suggestions (always explicitly labelled "Added by builder, approved")
    approved_suggestions: List[Dict[str, Any]] = []
    if include_approved_sugs:
        seen_titles = set()
        for r in reqs:
            if r.get("provenance") == "approved_suggestion":
                t = sanitize_plain_text(r.get("title"))
                seen_titles.add(t.lower())
                approved_suggestions.append(
                    {
                        "id": sanitize_plain_text(r.get("requirement_id")),
                        "title": t,
                        "category": sanitize_plain_text(r.get("category")),
                        "statement": sanitize_plain_text(r.get("statement")),
                        "label": "Added by builder, approved",
                    }
                )
        for s in sugs:
            if s.get("status") == "approved":
                t = sanitize_plain_text(s.get("title"))
                if t.lower() in seen_titles:
                    continue
                approved_suggestions.append(
                    {
                        "id": sanitize_plain_text(s.get("id")),
                        "title": t,
                        "category": sanitize_plain_text(s.get("category")),
                        "statement": sanitize_plain_text(s.get("statement")),
                        "label": "Added by builder, approved",
                    }
                )

    # 3. Pending / To Be Confirmed (with priority)
    pending_items: List[Dict[str, Any]] = []
    if include_pending:
        for r in reqs:
            prov = r.get("provenance", "to_be_confirmed")
            if r.get("status") != "confirmed" and prov != "approved_suggestion":
                pending_items.append(
                    {
                        "id": sanitize_plain_text(r.get("requirement_id")),
                        "title": sanitize_plain_text(r.get("title")),
                        "category": sanitize_plain_text(r.get("category")),
                        "status": sanitize_plain_text(r.get("status", "missing")),
                        "priority": sanitize_plain_text(r.get("priority", "important")),
                        "statement": sanitize_plain_text(r.get("statement")),
                        "label": "To be confirmed (UNAPPROVED)",
                    }
                )
        if template == "short_summary":
            pending_items = pending_items[:5]

    # 4. Open Decisions that block work
    open_decisions: List[Dict[str, Any]] = []
    if include_open_decisions:
        for d in debt_items:
            if d.get("status", "open") == "open":
                open_decisions.append(
                    {
                        "id": sanitize_plain_text(d.get("id")),
                        "decision": sanitize_plain_text(d.get("decision") or d.get("category") or "Open decision"),
                        "priority": sanitize_plain_text(d.get("priority", "important")),
                        "blocks": [sanitize_plain_text(b) for b in (d.get("blocks") or [])],
                        "description": sanitize_plain_text(d.get("description")),
                    }
                )
        if template == "short_summary":
            open_decisions = open_decisions[:5]

    # 5. Readiness Summary
    readiness_summary = None
    if include_readiness:
        readiness_summary = {
            "overall_score": float(readiness.get("overall_score", snapshot_dict.get("readiness_score", 0.0))),
            "verdict": sanitize_plain_text(readiness.get("verdict") or snapshot_dict.get("readiness_verdict") or "RED"),
            "verdict_headline": sanitize_plain_text(readiness.get("verdict_headline") or ""),
            "pillars": [
                {
                    "label": sanitize_plain_text(p.get("label")),
                    "weight": p.get("weight", 0),
                    "value": p.get("value", 0),
                    "weighted_score": p.get("weighted_score", 0),
                }
                for p in (readiness.get("pillars") or [])
            ],
        }

    # 6. Version History
    history_rows: List[Dict[str, Any]] = []
    if include_version_history and versions_history:
        for v in versions_history:
            history_rows.append(
                {
                    "version_number": v.get("version_number"),
                    "change_summary": sanitize_plain_text(v.get("change_summary")),
                    "score": v.get("score"),
                    "verdict": sanitize_plain_text(v.get("verdict")),
                    "created_at": sanitize_plain_text(v.get("created_at")),
                }
            )

    approval = approval_info or {"status": "not_sent"}
    raw_status = str(approval.get("status") or "not_sent")
    status_display_map = {
        "not_sent": "Not sent",
        "awaiting": "Awaiting",
        "confirmed": "Confirmed",
        "change_requested": "Change requested",
    }

    return {
        "header": {
            "project_title": project_title,
            "client_name": client_name,
            "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "version_number": version_number,
            "readiness_score": float(readiness.get("overall_score", snapshot_dict.get("readiness_score", 0.0))),
            "readiness_verdict": sanitize_plain_text(readiness.get("verdict") or snapshot_dict.get("readiness_verdict") or "RED"),
            "template": template,
        },
        "confirmed_scope": confirmed_scope,
        "approved_suggestions": approved_suggestions,
        "pending_items": pending_items,
        "open_decisions": open_decisions,
        "readiness_summary": readiness_summary,
        "version_history": history_rows,
        "client_approval": {
            "status": raw_status,
            "status_label": status_display_map.get(raw_status, "Not sent"),
            "client_name": sanitize_plain_text(approval.get("client_name") or client_name),
            "responded_at": sanitize_plain_text(approval.get("responded_at") or ""),
            "comment": sanitize_plain_text(approval.get("comment") or ""),
            "share_path": sanitize_plain_text(approval.get("share_path") or ""),
        },
    }


def export_custom_markdown(doc_data: Dict[str, Any]) -> str:
    """Render sanitized plain-text Markdown from compiled export data."""
    hdr = doc_data["header"]
    lines: List[str] = [
        f"# {hdr['project_title']}",
        "",
        f"- **Client:** {hdr['client_name']}",
        f"- **Date:** {hdr['date']}",
        f"- **Version:** v{hdr['version_number']}",
        f"- **Readiness Score & Verdict:** {hdr['readiness_score']}/100 ({hdr['readiness_verdict']})",
        f"- **Template:** {'Short summary' if hdr['template'] == 'short_summary' else 'Full brief'}",
        "",
    ]

    lines.append("## 1. Confirmed Scope")
    if not doc_data["confirmed_scope"]:
        lines.append("- No client-confirmed scope items yet.")
    else:
        for item in doc_data["confirmed_scope"]:
            quote_part = f' | Quote ({_format_speaker_attr(item)}): "{item["evidence_quote"]}"' if item.get("evidence_quote") else ""
            lines.append(f"- **[{item['provenance_label']}] {item['title']}** ({item['category']}): {item['statement']}{quote_part}")
    lines.append("")

    if doc_data["approved_suggestions"]:
        lines.append("## 2. Approved Suggestions (Added by builder, approved)")
        for s in doc_data["approved_suggestions"]:
            lines.append(f"- **[{s['label']}] {s['title']}**: {s['statement']}")
        lines.append("")

    if doc_data["pending_items"]:
        lines.append("## 3. Pending / To Be Confirmed")
        for p in doc_data["pending_items"]:
            lines.append(f"- **[{p['priority'].upper()} | {p['status'].upper()}] {p['title']}**: {p['statement']} ({p['label']})")
        lines.append("")

    if doc_data["open_decisions"]:
        lines.append("## 4. Open Decisions Blocking Work")
        for d in doc_data["open_decisions"]:
            blks = ", ".join(d["blocks"]) if d["blocks"] else "Scope lock"
            lines.append(f"- **[{d['priority'].upper()}] {d['decision']}** — Blocks: {blks}")
        lines.append("")

    if doc_data.get("readiness_summary"):
        rs = doc_data["readiness_summary"]
        lines.append("## Readiness Summary")
        lines.append(f"- Score: {rs['overall_score']}/100 ({rs['verdict']}) — {rs['verdict_headline']}")
        for p in rs.get("pillars", []):
            lines.append(f"  - {p['label']}: {p['value']} = {p['weighted_score']}/{p['weight']}")
        lines.append("")

    if doc_data.get("version_history"):
        lines.append("## Version History")
        for vh in doc_data["version_history"]:
            lines.append(f"- **v{vh['version_number']}** ({vh['score']}/100 {vh['verdict']}): {vh['change_summary']}")
        lines.append("")

    ca = doc_data["client_approval"]
    lines.extend([
        "## Client Approval Status",
        f"- **Status:** {ca['status_label']}",
        f"- **Signer Name:** {ca['client_name'] or '________________________'}",
        f"- **Date:** {ca['responded_at'][:10] if ca.get('responded_at') else '________________________'}",
    ])
    if ca.get("comment"):
        lines.append(f"- **Client Note:** {ca['comment']}")
    return "\n".join(lines)


def export_custom_pdf(doc_data: Dict[str, Any]) -> bytes:
    """Render sanitized plain-text brief into clean A4-style ReportLab PDF."""
    from reportlab.lib.pagesizes import A4

    buffer = io.BytesIO()
    hdr = doc_data["header"]
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=0.7 * inch,
        rightMargin=0.7 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
        title=f"{hdr['project_title']} - BriefReady Export v{hdr['version_number']}",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ExpTitle",
        parent=styles["Heading1"],
        fontSize=17,
        spaceAfter=4,
        textColor=colors.HexColor("#0F172A"),
    )
    h2_style = ParagraphStyle(
        "ExpH2",
        parent=styles["Heading2"],
        fontSize=12,
        spaceBefore=11,
        spaceAfter=4,
        textColor=colors.HexColor("#1E3A8A"),
    )
    body_style = ParagraphStyle(
        "ExpBody",
        parent=styles["Normal"],
        fontSize=9.5,
        leading=13,
        spaceAfter=4,
        textColor=colors.HexColor("#1E293B"),
    )

    story = [
        Paragraph(_esc(hdr["project_title"]), title_style),
        Paragraph(
            f"<b>Client:</b> {_esc(hdr['client_name'])} &nbsp;|&nbsp; "
            f"<b>Date:</b> {_esc(hdr['date'])} &nbsp;|&nbsp; "
            f"<b>Version:</b> v{hdr['version_number']} &nbsp;|&nbsp; "
            f"<b>Readiness:</b> {hdr['readiness_score']}/100 ({_esc(hdr['readiness_verdict'])})",
            body_style,
        ),
        Spacer(1, 8),
        Paragraph("1. Confirmed Scope", h2_style),
    ]

    if not doc_data["confirmed_scope"]:
        story.append(Paragraph("&bull; No client-confirmed scope items yet.", body_style))
    for item in doc_data["confirmed_scope"]:
        quote_str = f' — <i>"{_esc(item["evidence_quote"])}" ({_esc(_format_speaker_attr(item))})</i>' if item.get("evidence_quote") else ""
        story.append(
            Paragraph(
                f"&bull; <b>[{_esc(item['provenance_label'])}] {_esc(item['title'])}</b> "
                f"({_esc(item['category'])}): {_esc(item['statement'])}{quote_str}",
                body_style,
            )
        )

    if doc_data["approved_suggestions"]:
        story.append(Paragraph("2. Approved Suggestions (Added by builder, approved)", h2_style))
        for s in doc_data["approved_suggestions"]:
            story.append(
                Paragraph(
                    f"&bull; <b>[{_esc(s['label'])}] {_esc(s['title'])}:</b> {_esc(s['statement'])}",
                    body_style,
                )
            )

    if doc_data["pending_items"]:
        story.append(Paragraph("3. Pending / To Be Confirmed", h2_style))
        for p in doc_data["pending_items"]:
            story.append(
                Paragraph(
                    f"&bull; <b>[{_esc(p['priority'].upper())} | {_esc(p['status'].upper())}] {_esc(p['title'])}:</b> "
                    f"{_esc(p['statement'])} (<i>{_esc(p['label'])}</i>)",
                    body_style,
                )
            )

    if doc_data["open_decisions"]:
        story.append(Paragraph("4. Open Decisions Blocking Work", h2_style))
        for d in doc_data["open_decisions"]:
            blks = ", ".join(d["blocks"]) if d["blocks"] else "Scope lock"
            story.append(
                Paragraph(
                    f"&bull; <b>[{_esc(d['priority'].upper())}] {_esc(d['decision'])}</b> — Blocks: {_esc(blks)}",
                    body_style,
                )
            )

    if doc_data.get("readiness_summary"):
        rs = doc_data["readiness_summary"]
        story.append(Paragraph("Readiness Summary", h2_style))
        story.append(
            Paragraph(
                f"Score: <b>{rs['overall_score']}/100 ({_esc(rs['verdict'])})</b> — {_esc(rs['verdict_headline'])}",
                body_style,
            )
        )

    if doc_data.get("version_history"):
        story.append(Paragraph("Version History", h2_style))
        for vh in doc_data["version_history"]:
            story.append(
                Paragraph(
                    f"&bull; <b>v{vh['version_number']}</b> ({vh['score']}/100 {_esc(vh['verdict'])}): {_esc(vh['change_summary'])}",
                    body_style,
                )
            )

    ca = doc_data["client_approval"]
    story.append(Spacer(1, 10))
    story.append(Paragraph("Client Approval Status", h2_style))
    story.append(
        Paragraph(
            f"<b>Status:</b> {_esc(ca['status_label'])}<br/>"
            f"<b>Client Name:</b> {_esc(ca['client_name'] or '________________________')}<br/>"
            f"<b>Date / Timestamp:</b> {_esc(ca['responded_at'] or '________________________')}",
            body_style,
        )
    )
    if ca.get("comment"):
        story.append(Paragraph(f"<b>Client Note:</b> {_esc(ca['comment'])}", body_style))

    doc.build(story)
    return buffer.getvalue()


def export_signoff_pdf(project_dict: Dict[str, Any], latest_version: int) -> bytes:
    """
    Generate a one-page Scope Sign-Off PDF for AMBER/GREEN projects.
    Includes confirmed scope with quotes, budget, deadline, explicit exclusions,
    open assumptions, two signature lines, version number, and date.
    """
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=LETTER,
        leftMargin=0.55 * inch,
        rightMargin=0.55 * inch,
        topMargin=0.45 * inch,
        bottomMargin=0.45 * inch,
        title=f"{project_dict['name']} - Scope Sign-Off Summary",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "SignoffTitle",
        parent=styles["Heading1"],
        fontSize=15,
        spaceAfter=2,
        textColor=colors.HexColor("#0F172A"),
    )
    subtitle_style = ParagraphStyle(
        "SignoffSub",
        parent=styles["Normal"],
        fontSize=8.5,
        textColor=colors.HexColor("#475569"),
        spaceAfter=6,
    )
    h2_style = ParagraphStyle(
        "SignoffH2",
        parent=styles["Heading2"],
        fontSize=10.5,
        spaceBefore=6,
        spaceAfter=3,
        textColor=colors.HexColor("#1E3A8A"),
    )
    body_style = ParagraphStyle(
        "SignoffBody",
        parent=styles["Normal"],
        fontSize=8.5,
        leading=11.5,
        spaceAfter=2,
    )
    amber_style = ParagraphStyle(
        "SignoffAmber",
        parent=styles["Normal"],
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#92400E"),
        backColor=colors.HexColor("#FEF3C7"),
        borderPadding=4,
        spaceAfter=6,
    )

    readiness = project_dict.get("readiness_data", {})
    verdict = readiness.get("verdict", "AMBER")
    score = readiness.get("overall_score", 0)
    today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    story: List[Any] = [
        Paragraph(_esc(f"{project_dict['name']} — Scope Sign-Off Summary"), title_style),
        Paragraph(
            _esc(
                f"Scope summary for sign-off, not a legal contract. | "
                f"Version v{latest_version} | Date: {today_str} | "
                f"Readiness: {score}/100 ({verdict})"
            ),
            subtitle_style,
        ),
    ]

    if verdict == "AMBER":
        story.append(
            Paragraph(
                "<b>OPEN ITEMS REMAIN:</b> Some non-critical items or clarifications remain open. Review open assumptions below before signing.",
                amber_style,
            )
        )

    reqs = project_dict.get("requirements", [])
    confirmed = [r for r in reqs if r.get("status") == "confirmed"]
    exclusions = [
        r
        for r in reqs
        if any(
            kw in (r.get("statement", "") + " " + r.get("title", "")).lower()
            for kw in ("don't need", "do not need", "no online", "excluded", "cash on delivery only")
        )
    ]

    budget_reqs = [r for r in confirmed if r.get("category") == "Budget"]
    deadline_reqs = [r for r in confirmed if r.get("category") in ("Deadline", "Milestones")]

    story.append(Paragraph("Confirmed Scope & Deliverables (with Client Quotes)", h2_style))
    scope_items = [
        r
        for r in confirmed
        if r.get("category") not in ("Budget", "Deadline", "Milestones") and r not in exclusions
    ]
    if not scope_items:
        story.append(Paragraph("&bull; No confirmed scope items recorded.", body_style))
    for r in scope_items[:7]:
        quote_str = f' — <i>"{_esc(r["evidence_quote"])}"</i>' if r.get("evidence_quote") else ""
        story.append(
            Paragraph(
                f"&bull; <b>{_esc(r['title'])}</b> ({_esc(r['category'])}): {_esc(r['statement'])}{quote_str}",
                body_style,
            )
        )

    story.append(Paragraph("Confirmed Budget & Deadline", h2_style))
    budget_line = (
        "; ".join(f"{r['statement']} (\"{r.get('evidence_quote', '')}\")" for r in budget_reqs)
        or "Not confirmed"
    )
    deadline_line = (
        "; ".join(f"{r['statement']} (\"{r.get('evidence_quote', '')}\")" for r in deadline_reqs)
        or "Not confirmed"
    )
    story.append(Paragraph(f"&bull; <b>Budget:</b> {_esc(budget_line)}", body_style))
    story.append(Paragraph(f"&bull; <b>Deadline:</b> {_esc(deadline_line)}", body_style))

    story.append(Paragraph("Explicit Exclusions", h2_style))
    if exclusions:
        for ex in exclusions[:4]:
            story.append(
                Paragraph(
                    f"&bull; <b>{_esc(ex['title'])}:</b> {_esc(ex['statement'])} "
                    f"(Quote: \"{_esc(ex.get('evidence_quote', ''))}\")",
                    body_style,
                )
            )
    else:
        story.append(Paragraph("&bull; None explicitly stated by client.", body_style))

    story.append(Paragraph("Open Assumptions & Unresolved Items", h2_style))
    open_items = [r for r in reqs if r.get("status") != "confirmed"]
    sugs = [s for s in project_dict.get("ai_suggestions", []) if s.get("status") != "rejected"]
    for item in open_items[:4]:
        story.append(
            Paragraph(
                f"&bull; [{_esc(item.get('status', 'open').upper())}] {_esc(item['title'])}: {_esc(item['statement'])}",
                body_style,
            )
        )
    for sug in sugs[:3]:
        tag = "Approved suggestion" if sug.get("status") == "approved" else "Unapproved suggestion"
        story.append(
            Paragraph(f"&bull; [{tag}] {_esc(sug['title'])}: {_esc(sug['statement'])}", body_style)
        )
    if not open_items and not sugs:
        story.append(Paragraph("&bull; None.", body_style))

    story.append(Spacer(1, 14))
    sig_table = Table(
        [
            ["Client Signature: ___________________________", "Team / Developer Signature: ___________________________"],
            ["Name & Date: _______________________________", "Name & Date: ________________________________________"],
        ],
        colWidths=[3.5 * inch, 3.8 * inch],
    )
    sig_table.setStyle(
        TableStyle(
            [
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("TEXTCOLOR", (0, 0), (-1, -1), colors.HexColor("#1E293B")),
            ]
        )
    )
    story.append(sig_table)

    doc.build(story)
    return buffer.getvalue()


_HTML_TAG_RE = re.compile(r"<[^>]+>")
_CTRL_CHAR_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def sanitize_plain_text(value: Any) -> str:
    """Strip HTML tags and control characters so exports contain clean plain text only."""
    text = str(value or "")
    text = _HTML_TAG_RE.sub("", text)
    text = _CTRL_CHAR_RE.sub("", text)
    return text.strip()


def build_export_document_data(
    snapshot_dict: Dict[str, Any],
    version_number: int,
    options: Dict[str, Any],
    versions_history: Optional[List[Dict[str, Any]]] = None,
    approval_info: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Compile structured, sanitized brief data for /project/:id/export and /share/:token.
    Strictly prevents AI suggestions or unapproved items from entering Confirmed Scope.
    """
    template = options.get("template", "full_brief")
    if template not in ("short_summary", "full_brief"):
        template = "full_brief"

    project_title = sanitize_plain_text(options.get("project_title") or snapshot_dict.get("name") or "Project Brief")
    client_name = sanitize_plain_text(options.get("client_name") or snapshot_dict.get("client_name") or "Client")

    include_confirmed = bool(options.get("include_confirmed_scope", True))
    include_pending = bool(options.get("include_pending_requirements", True))
    include_approved_sugs = bool(options.get("include_assumptions_approved", True))
    include_open_decisions = bool(options.get("include_open_decisions", True))
    include_quotes = bool(options.get("include_evidence_quotes", True))
    include_readiness = bool(options.get("include_readiness_summary", True))
    include_version_history = bool(options.get("include_version_history", False))

    readiness = snapshot_dict.get("readiness_data") or {}
    reqs = snapshot_dict.get("requirements") or []
    sugs = snapshot_dict.get("ai_suggestions") or []
    debt_items = snapshot_dict.get("debt_items") or []

    # 1. Confirmed Scope (NEVER includes approved_suggestion or to_be_confirmed)
    confirmed_scope: List[Dict[str, Any]] = []
    if include_confirmed:
        for r in reqs:
            prov = r.get("provenance", "to_be_confirmed")
            if r.get("status") == "confirmed" and prov not in ("approved_suggestion", "to_be_confirmed"):
                prov_label = _provenance_label(prov)
                if prov_label not in ("Client said", "Client reply", "You added"):
                    prov_label = "Client said"
                confirmed_scope.append(
                    {
                        "id": sanitize_plain_text(r.get("requirement_id")),
                        "title": sanitize_plain_text(r.get("title")),
                        "category": sanitize_plain_text(r.get("category")),
                        "statement": sanitize_plain_text(r.get("statement")),
                        "provenance_label": prov_label,
                        "evidence_quote": sanitize_plain_text(r.get("evidence_quote")) if include_quotes else "",
                        "source_message_id": sanitize_plain_text(r.get("source_message_id") or "MSG-001"),
                        "source_sender": sanitize_plain_text(r.get("source_sender") or ""),
                        "source_timestamp": sanitize_plain_text(r.get("source_timestamp") or ""),
                    }
                )
        if template == "short_summary":
            confirmed_scope = confirmed_scope[:6]

    # 2. Approved Suggestions (always explicitly labelled "Added by builder, approved")
    approved_suggestions: List[Dict[str, Any]] = []
    if include_approved_sugs:
        seen_titles = set()
        for r in reqs:
            if r.get("provenance") == "approved_suggestion":
                t = sanitize_plain_text(r.get("title"))
                seen_titles.add(t.lower())
                approved_suggestions.append(
                    {
                        "id": sanitize_plain_text(r.get("requirement_id")),
                        "title": t,
                        "category": sanitize_plain_text(r.get("category")),
                        "statement": sanitize_plain_text(r.get("statement")),
                        "label": "Added by builder, approved",
                    }
                )
        for s in sugs:
            if s.get("status") == "approved":
                t = sanitize_plain_text(s.get("title"))
                if t.lower() in seen_titles:
                    continue
                approved_suggestions.append(
                    {
                        "id": sanitize_plain_text(s.get("id")),
                        "title": t,
                        "category": sanitize_plain_text(s.get("category")),
                        "statement": sanitize_plain_text(s.get("statement")),
                        "label": "Added by builder, approved",
                    }
                )

    # 3. Pending / To Be Confirmed (with priority)
    pending_items: List[Dict[str, Any]] = []
    if include_pending:
        for r in reqs:
            prov = r.get("provenance", "to_be_confirmed")
            if r.get("status") != "confirmed" and prov != "approved_suggestion":
                pending_items.append(
                    {
                        "id": sanitize_plain_text(r.get("requirement_id")),
                        "title": sanitize_plain_text(r.get("title")),
                        "category": sanitize_plain_text(r.get("category")),
                        "status": sanitize_plain_text(r.get("status", "missing")),
                        "priority": sanitize_plain_text(r.get("priority", "important")),
                        "statement": sanitize_plain_text(r.get("statement")),
                        "label": "To be confirmed (UNAPPROVED)",
                    }
                )
        if template == "short_summary":
            pending_items = pending_items[:5]

    # 4. Open Decisions that block work
    open_decisions: List[Dict[str, Any]] = []
    if include_open_decisions:
        for d in debt_items:
            if d.get("status", "open") == "open":
                open_decisions.append(
                    {
                        "id": sanitize_plain_text(d.get("id")),
                        "decision": sanitize_plain_text(d.get("decision") or d.get("category") or "Open decision"),
                        "priority": sanitize_plain_text(d.get("priority", "important")),
                        "blocks": [sanitize_plain_text(b) for b in (d.get("blocks") or [])],
                        "description": sanitize_plain_text(d.get("description")),
                    }
                )
        if template == "short_summary":
            open_decisions = open_decisions[:5]

    # 5. Readiness Summary
    readiness_summary = None
    if include_readiness:
        readiness_summary = {
            "overall_score": float(readiness.get("overall_score", snapshot_dict.get("readiness_score", 0.0))),
            "verdict": sanitize_plain_text(readiness.get("verdict") or snapshot_dict.get("readiness_verdict") or "RED"),
            "verdict_headline": sanitize_plain_text(readiness.get("verdict_headline") or ""),
            "pillars": [
                {
                    "label": sanitize_plain_text(p.get("label")),
                    "weight": p.get("weight", 0),
                    "value": p.get("value", 0),
                    "weighted_score": p.get("weighted_score", 0),
                }
                for p in (readiness.get("pillars") or [])
            ],
        }

    # 6. Version History
    history_rows: List[Dict[str, Any]] = []
    if include_version_history and versions_history:
        for v in versions_history:
            history_rows.append(
                {
                    "version_number": v.get("version_number"),
                    "change_summary": sanitize_plain_text(v.get("change_summary")),
                    "score": v.get("score"),
                    "verdict": sanitize_plain_text(v.get("verdict")),
                    "created_at": sanitize_plain_text(v.get("created_at")),
                }
            )

    approval = approval_info or {"status": "not_sent"}
    raw_status = str(approval.get("status") or "not_sent")
    status_display_map = {
        "not_sent": "Not sent",
        "awaiting": "Awaiting",
        "confirmed": "Confirmed",
        "change_requested": "Change requested",
    }

    return {
        "header": {
            "project_title": project_title,
            "client_name": client_name,
            "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "version_number": version_number,
            "readiness_score": float(readiness.get("overall_score", snapshot_dict.get("readiness_score", 0.0))),
            "readiness_verdict": sanitize_plain_text(readiness.get("verdict") or snapshot_dict.get("readiness_verdict") or "RED"),
            "template": template,
        },
        "confirmed_scope": confirmed_scope,
        "approved_suggestions": approved_suggestions,
        "pending_items": pending_items,
        "open_decisions": open_decisions,
        "readiness_summary": readiness_summary,
        "version_history": history_rows,
        "client_approval": {
            "status": raw_status,
            "status_label": status_display_map.get(raw_status, "Not sent"),
            "client_name": sanitize_plain_text(approval.get("client_name") or client_name),
            "responded_at": sanitize_plain_text(approval.get("responded_at") or ""),
            "comment": sanitize_plain_text(approval.get("comment") or ""),
            "share_path": sanitize_plain_text(approval.get("share_path") or ""),
        },
    }


def export_custom_markdown(doc_data: Dict[str, Any]) -> str:
    """Render sanitized plain-text Markdown from compiled export data."""
    hdr = doc_data["header"]
    lines: List[str] = [
        f"# {hdr['project_title']}",
        "",
        f"- **Client:** {hdr['client_name']}",
        f"- **Date:** {hdr['date']}",
        f"- **Version:** v{hdr['version_number']}",
        f"- **Readiness Score & Verdict:** {hdr['readiness_score']}/100 ({hdr['readiness_verdict']})",
        f"- **Template:** {'Short summary' if hdr['template'] == 'short_summary' else 'Full brief'}",
        "",
    ]

    lines.append("## 1. Confirmed Scope")
    if not doc_data["confirmed_scope"]:
        lines.append("- No client-confirmed scope items yet.")
    else:
        for item in doc_data["confirmed_scope"]:
            quote_part = f' | Quote ({_format_speaker_attr(item)}): "{item["evidence_quote"]}"' if item.get("evidence_quote") else ""
            lines.append(f"- **[{item['provenance_label']}] {item['title']}** ({item['category']}): {item['statement']}{quote_part}")
    lines.append("")

    if doc_data["approved_suggestions"]:
        lines.append("## 2. Approved Suggestions (Added by builder, approved)")
        for s in doc_data["approved_suggestions"]:
            lines.append(f"- **[{s['label']}] {s['title']}**: {s['statement']}")
        lines.append("")

    if doc_data["pending_items"]:
        lines.append("## 3. Pending / To Be Confirmed")
        for p in doc_data["pending_items"]:
            lines.append(f"- **[{p['priority'].upper()} | {p['status'].upper()}] {p['title']}**: {p['statement']} ({p['label']})")
        lines.append("")

    if doc_data["open_decisions"]:
        lines.append("## 4. Open Decisions Blocking Work")
        for d in doc_data["open_decisions"]:
            blks = ", ".join(d["blocks"]) if d["blocks"] else "Scope lock"
            lines.append(f"- **[{d['priority'].upper()}] {d['decision']}** — Blocks: {blks}")
        lines.append("")

    if doc_data.get("readiness_summary"):
        rs = doc_data["readiness_summary"]
        lines.append("## Readiness Summary")
        lines.append(f"- Score: {rs['overall_score']}/100 ({rs['verdict']}) — {rs['verdict_headline']}")
        for p in rs.get("pillars", []):
            lines.append(f"  - {p['label']}: {p['value']} = {p['weighted_score']}/{p['weight']}")
        lines.append("")

    if doc_data.get("version_history"):
        lines.append("## Version History")
        for vh in doc_data["version_history"]:
            lines.append(f"- **v{vh['version_number']}** ({vh['score']}/100 {vh['verdict']}): {vh['change_summary']}")
        lines.append("")

    ca = doc_data["client_approval"]
    lines.extend([
        "## Client Approval Status",
        f"- **Status:** {ca['status_label']}",
        f"- **Signer Name:** {ca['client_name'] or '________________________'}",
        f"- **Date:** {ca['responded_at'][:10] if ca.get('responded_at') else '________________________'}",
    ])
    if ca.get("comment"):
        lines.append(f"- **Client Note:** {ca['comment']}")
    return "\n".join(lines)


def export_custom_pdf(doc_data: Dict[str, Any]) -> bytes:
    """Render sanitized plain-text brief into clean A4-style ReportLab PDF."""
    from reportlab.lib.pagesizes import A4

    buffer = io.BytesIO()
    hdr = doc_data["header"]
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=0.7 * inch,
        rightMargin=0.7 * inch,
        topMargin=0.65 * inch,
        bottomMargin=0.65 * inch,
        title=f"{hdr['project_title']} - BriefReady Export v{hdr['version_number']}",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "ExpTitle",
        parent=styles["Heading1"],
        fontSize=17,
        spaceAfter=4,
        textColor=colors.HexColor("#0F172A"),
    )
    h2_style = ParagraphStyle(
        "ExpH2",
        parent=styles["Heading2"],
        fontSize=12,
        spaceBefore=11,
        spaceAfter=4,
        textColor=colors.HexColor("#1E3A8A"),
    )
    body_style = ParagraphStyle(
        "ExpBody",
        parent=styles["Normal"],
        fontSize=9.5,
        leading=13,
        spaceAfter=4,
        textColor=colors.HexColor("#1E293B"),
    )

    story = [
        Paragraph(_esc(hdr["project_title"]), title_style),
        Paragraph(
            f"<b>Client:</b> {_esc(hdr['client_name'])} &nbsp;|&nbsp; "
            f"<b>Date:</b> {_esc(hdr['date'])} &nbsp;|&nbsp; "
            f"<b>Version:</b> v{hdr['version_number']} &nbsp;|&nbsp; "
            f"<b>Readiness:</b> {hdr['readiness_score']}/100 ({_esc(hdr['readiness_verdict'])})",
            body_style,
        ),
        Spacer(1, 8),
        Paragraph("1. Confirmed Scope", h2_style),
    ]

    if not doc_data["confirmed_scope"]:
        story.append(Paragraph("&bull; No client-confirmed scope items yet.", body_style))
    for item in doc_data["confirmed_scope"]:
        quote_str = f' — <i>"{_esc(item["evidence_quote"])}" ({_esc(_format_speaker_attr(item))})</i>' if item.get("evidence_quote") else ""
        story.append(
            Paragraph(
                f"&bull; <b>[{_esc(item['provenance_label'])}] {_esc(item['title'])}</b> "
                f"({_esc(item['category'])}): {_esc(item['statement'])}{quote_str}",
                body_style,
            )
        )

    if doc_data["approved_suggestions"]:
        story.append(Paragraph("2. Approved Suggestions (Added by builder, approved)", h2_style))
        for s in doc_data["approved_suggestions"]:
            story.append(
                Paragraph(
                    f"&bull; <b>[{_esc(s['label'])}] {_esc(s['title'])}:</b> {_esc(s['statement'])}",
                    body_style,
                )
            )

    if doc_data["pending_items"]:
        story.append(Paragraph("3. Pending / To Be Confirmed", h2_style))
        for p in doc_data["pending_items"]:
            story.append(
                Paragraph(
                    f"&bull; <b>[{_esc(p['priority'].upper())} | {_esc(p['status'].upper())}] {_esc(p['title'])}:</b> "
                    f"{_esc(p['statement'])} (<i>{_esc(p['label'])}</i>)",
                    body_style,
                )
            )

    if doc_data["open_decisions"]:
        story.append(Paragraph("4. Open Decisions Blocking Work", h2_style))
        for d in doc_data["open_decisions"]:
            blks = ", ".join(d["blocks"]) if d["blocks"] else "Scope lock"
            story.append(
                Paragraph(
                    f"&bull; <b>[{_esc(d['priority'].upper())}] {_esc(d['decision'])}</b> — Blocks: {_esc(blks)}",
                    body_style,
                )
            )

    if doc_data.get("readiness_summary"):
        rs = doc_data["readiness_summary"]
        story.append(Paragraph("Readiness Summary", h2_style))
        story.append(
            Paragraph(
                f"Score: <b>{rs['overall_score']}/100 ({_esc(rs['verdict'])})</b> — {_esc(rs['verdict_headline'])}",
                body_style,
            )
        )

    if doc_data.get("version_history"):
        story.append(Paragraph("Version History", h2_style))
        for vh in doc_data["version_history"]:
            story.append(
                Paragraph(
                    f"&bull; <b>v{vh['version_number']}</b> ({vh['score']}/100 {_esc(vh['verdict'])}): {_esc(vh['change_summary'])}",
                    body_style,
                )
            )

    ca = doc_data["client_approval"]
    story.append(Spacer(1, 10))
    story.append(Paragraph("Client Approval Status", h2_style))
    story.append(
        Paragraph(
            f"<b>Status:</b> {_esc(ca['status_label'])}<br/>"
            f"<b>Client Name:</b> {_esc(ca['client_name'] or '________________________')}<br/>"
            f"<b>Date / Timestamp:</b> {_esc(ca['responded_at'] or '________________________')}",
            body_style,
        )
    )
    if ca.get("comment"):
        story.append(Paragraph(f"<b>Client Note:</b> {_esc(ca['comment'])}", body_style))

    doc.build(story)
    return buffer.getvalue()
