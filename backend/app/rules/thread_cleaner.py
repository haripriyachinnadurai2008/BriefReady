"""Thread cleaner for WhatsApp exports, emails, and chat pastes."""

from dataclasses import dataclass, field
import re
from typing import Dict, List, Optional, Tuple

from app.schemas.analysis import CleanedMessagePart

# WhatsApp formats:
# [12/06/26, 10:15:30 AM] Client Name: message
# 12/06/2026, 10:15 am - Client Name: message
_WA_PREFIX_RE = re.compile(
    r"^(?:\[\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?,?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM|am|pm)?\]\s*|"
    r"\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?,?\s+\d{1,2}:\d{2}(?:\s*(?:AM|PM|am|pm))?\s*[-–]\s*)"
    r"([^:\n]{1,60}):\s*(.*)$"
)

# Timestamp-only or sender-only prefix without bracket
_SIMPLE_SENDER_RE = re.compile(r"^(Client|Customer|Sender|From|User)\s*:\s*(.+)$", re.IGNORECASE)

# Email headers to strip
_EMAIL_HEADER_RE = re.compile(
    r"^(?:From|To|Cc|Bcc|Date|Sent|Subject)\s*:\s*.*$", re.IGNORECASE
)

_FORWARDED_RE = re.compile(
    r"^(?:[-_=]{2,}\s*Forwarded message\s*[-_=]{2,}|Begin forwarded message:?|Forwarded(?:\s+message)?:?)\s*$",
    re.IGNORECASE,
)

# Quoted email reply chain start ("On Mon, ... wrote:" or "-----Original Message-----")
_QUOTED_CHAIN_START_RE = re.compile(
    r"^(?:On\s+.+?wrote:\s*|-{3,}\s*Original Message\s*-{3,}|_{5,})$", re.IGNORECASE
)

# Common email signature openers
_SIGNATURE_START_RE = re.compile(
    r"^(?:--\s*|Best\s+regards,?|Warm\s+regards,?|Kind\s+regards,?|Regards,?|Thanks(?:\s*&\s*regards)?,?|Sincerely,?|Cheers,?|Sent\s+from\s+my\s+(?:iPhone|iPad|Android|Galaxy|Pixel).*)$",
    re.IGNORECASE,
)


@dataclass
class CleanThreadResult:
    cleaned_text: str
    messages: List[CleanedMessagePart]
    index_map: List[int]
    stats: Dict[str, int] = field(default_factory=dict)
    summary: str = ""


def _build_removal_summary(stats: Dict[str, int]) -> str:
    labels = [
        ("timestamps_removed", "timestamp", "timestamps"),
        ("signatures_removed", "signature", "signatures"),
        ("quoted_blocks_removed", "quoted block", "quoted blocks"),
        ("forwarded_removed", "forwarded marker", "forwarded markers"),
        ("email_headers_removed", "email header", "email headers"),
        ("blank_lines_removed", "blank line", "blank lines"),
    ]
    parts = []
    for key, sing, plur in labels:
        count = stats.get(key, 0)
        if count > 0:
            parts.append(f"{count} {sing if count == 1 else plur}")
    if not parts:
        return "No formatting noise removed."
    return "Removed " + ", ".join(parts)


def clean_thread_with_metadata(
    raw_text: str,
    id_prefix: str = "msg",
    keep_speaker_labels: bool = True,
) -> CleanThreadResult:
    """
    Rule-based thread cleaner preserving speaker labels, message boundaries (msg_01, msg_02...),
    an exact character index map from cleaned_text back to raw_text, and removal counts.
    """
    normalized_raw = raw_text.replace("\r\n", "\n").replace("\r", "\n")
    if not normalized_raw.strip():
        return CleanThreadResult(cleaned_text="", messages=[], index_map=[], stats={}, summary="No text provided.")

    stats: Dict[str, int] = {
        "timestamps_removed": 0,
        "forwarded_removed": 0,
        "signatures_removed": 0,
        "quoted_blocks_removed": 0,
        "email_headers_removed": 0,
        "blank_lines_removed": 0,
    }

    lines = normalized_raw.splitlines(keepends=True)
    messages: List[CleanedMessagePart] = []
    cleaned_chars: List[str] = []
    index_map: List[int] = []

    current_sender: Optional[str] = None
    current_body_chunks: List[str] = []
    current_raw_chunks: List[str] = []
    in_signature_or_quote = False
    offset = 0

    def append_segment(segment_text: str, orig_start: Optional[int]) -> None:
        for i, ch in enumerate(segment_text):
            cleaned_chars.append(ch)
            index_map.append((orig_start + i) if orig_start is not None else -1)

    def flush_part() -> None:
        nonlocal current_sender, current_body_chunks, current_raw_chunks
        body_joined = "\n".join(c for c in current_body_chunks if c.strip()).strip()
        raw_joined = "".join(current_raw_chunks).strip()
        if body_joined:
            sep = "_" if id_prefix.islower() else "-"
            msg_id = f"{id_prefix}{sep}{len(messages) + 1:02d}" if id_prefix.islower() else f"{id_prefix}-{len(messages) + 1:03d}"
            display_line = f"{current_sender}: {body_joined}" if (keep_speaker_labels and current_sender) else body_joined
            messages.append(
                CleanedMessagePart(
                    message_id=msg_id,
                    sender=current_sender,
                    raw_text=raw_joined or display_line,
                    cleaned_text=display_line,
                )
            )
        current_sender = None
        current_body_chunks = []
        current_raw_chunks = []

    def emit_line_with_map(sender: Optional[str], sender_orig_start: Optional[int], body_text: str, body_orig_start: int) -> None:
        if cleaned_chars:
            append_segment("\n", None)
        if keep_speaker_labels and sender:
            append_segment(sender, sender_orig_start)
            append_segment(": ", None)
        append_segment(body_text, body_orig_start)

    for raw_line in lines:
        line_len = len(raw_line)
        line_no_nl = raw_line.rstrip("\n")
        stripped = line_no_nl.strip()
        lead_ws = len(line_no_nl) - len(line_no_nl.lstrip())
        line_stripped_start = offset + lead_ws
        offset += line_len

        if not stripped:
            stats["blank_lines_removed"] += 1
            continue

        if _FORWARDED_RE.match(stripped):
            stats["forwarded_removed"] += 1
            continue

        if _QUOTED_CHAIN_START_RE.match(stripped) or stripped.startswith(">"):
            if not in_signature_or_quote:
                stats["quoted_blocks_removed"] += 1
            in_signature_or_quote = True
            continue

        if _SIGNATURE_START_RE.match(stripped):
            if not in_signature_or_quote:
                stats["signatures_removed"] += 1
            in_signature_or_quote = True
            continue

        wa_match = _WA_PREFIX_RE.match(stripped)
        if wa_match:
            in_signature_or_quote = False
            stats["timestamps_removed"] += 1
            flush_part()
            current_sender = wa_match.group(1).strip()
            sender_start = line_stripped_start + wa_match.start(1)
            body = wa_match.group(2).strip()
            body_start = line_stripped_start + wa_match.start(2)
            if _FORWARDED_RE.match(body):
                stats["forwarded_removed"] += 1
                current_sender = None
                continue
            current_raw_chunks.append(raw_line)
            if body:
                current_body_chunks.append(body)
                emit_line_with_map(current_sender, sender_start, body, body_start)
            continue

        if in_signature_or_quote:
            continue

        if _EMAIL_HEADER_RE.match(stripped):
            stats["email_headers_removed"] += 1
            continue

        simple_match = _SIMPLE_SENDER_RE.match(stripped)
        if simple_match and not current_body_chunks:
            current_sender = simple_match.group(1).strip()
            sender_start = line_stripped_start + simple_match.start(1)
            body = simple_match.group(2).strip()
            body_start = line_stripped_start + simple_match.start(2)
            current_raw_chunks.append(raw_line)
            if body:
                current_body_chunks.append(body)
                emit_line_with_map(current_sender, sender_start, body, body_start)
            continue

        current_raw_chunks.append(raw_line)
        current_body_chunks.append(stripped)
        emit_line_with_map(None, None, stripped, line_stripped_start)

    flush_part()

    cleaned_text = "".join(cleaned_chars)
    if not messages and normalized_raw.strip():
        fallback = normalized_raw.strip()
        sep = "_" if id_prefix.islower() else "-"
        mid = f"{id_prefix}{sep}01" if id_prefix.islower() else f"{id_prefix}-001"
        messages.append(
            CleanedMessagePart(
                message_id=mid,
                sender=None,
                raw_text=fallback,
                cleaned_text=fallback,
            )
        )
        cleaned_text = fallback
        start_idx = normalized_raw.find(fallback)
        index_map = list(range(start_idx, start_idx + len(fallback)))

    return CleanThreadResult(
        cleaned_text=cleaned_text,
        messages=messages,
        index_map=index_map,
        stats=stats,
        summary=_build_removal_summary(stats),
    )


def clean_message_thread(raw_text: str, id_prefix: str = "MSG") -> List[CleanedMessagePart]:
    """Clean WhatsApp timestamps, email signatures, and quoted reply chains while preserving message IDs."""
    text = raw_text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        return []

    lines = text.split("\n")
    parts: List[CleanedMessagePart] = []

    current_sender = None
    current_lines: List[str] = []
    current_raw_lines: List[str] = []
    in_signature_or_quote = False

    def flush_part():
        nonlocal current_lines, current_raw_lines, current_sender
        cleaned = "\n".join(line for line in current_lines if line.strip()).strip()
        raw_chunk = "\n".join(current_raw_lines).strip()
        if cleaned:
            msg_id = f"{id_prefix}-{len(parts) + 1:03d}"
            parts.append(
                CleanedMessagePart(
                    message_id=msg_id,
                    sender=current_sender,
                    raw_text=raw_chunk or cleaned,
                    cleaned_text=cleaned,
                )
            )
        current_lines = []
        current_raw_lines = []
        current_sender = None

    for line in lines:
        stripped = line.strip()

        if _FORWARDED_RE.match(stripped):
            continue

        # Stop processing quoted reply chain lines
        if _QUOTED_CHAIN_START_RE.match(stripped) or stripped.startswith(">"):
            in_signature_or_quote = True
            continue

        # Signature lines
        if _SIGNATURE_START_RE.match(stripped):
            in_signature_or_quote = True
            continue

        # If a new WhatsApp message header appears, it starts a fresh message even after a signature
        wa_match = _WA_PREFIX_RE.match(stripped)
        if wa_match:
            in_signature_or_quote = False
            flush_part()
            current_sender = wa_match.group(1).strip()
            body = wa_match.group(2).strip()
            if _FORWARDED_RE.match(body):
                current_sender = None
                continue
            current_raw_lines.append(line)
            if body:
                current_lines.append(body)
            continue

        if in_signature_or_quote:
            continue

        if _EMAIL_HEADER_RE.match(stripped):
            continue

        simple_match = _SIMPLE_SENDER_RE.match(stripped)
        if simple_match and not current_lines:
            current_sender = simple_match.group(1).strip()
            current_raw_lines.append(line)
            current_lines.append(simple_match.group(2).strip())
            continue

        current_raw_lines.append(line)
        current_lines.append(stripped)

    flush_part()

    # Fallback if everything was filtered out (e.g. user pasted only a greeting/signature)
    if not parts and text:
        parts.append(
            CleanedMessagePart(
                message_id=f"{id_prefix}-001",
                sender=None,
                raw_text=text,
                cleaned_text=text,
            )
        )

    return parts
