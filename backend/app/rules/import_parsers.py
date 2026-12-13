"""Deterministic speaker-aware parsers for WhatsApp, Email (.eml & pasted threads), Slack (.zip/.json/pasted), and plain text."""

from dataclasses import dataclass, field
from datetime import datetime, timezone
import email
from email import policy
from email.header import decode_header
from email.utils import parseaddr, parsedate_to_datetime
import html
import io
import json
import math
import re
from typing import Any, Dict, List, Optional, Sequence, Tuple
import zipfile

from app.core.errors import PayloadTooLargeError, ValidationAppError
from app.schemas.analysis import CleanedMessagePart

MAX_IMPORT_BYTES = 5 * 1024 * 1024  # 5 MB per import payload
MAX_ZIP_UNCOMPRESSED_BYTES = 12 * 1024 * 1024
MAX_IMPORT_MESSAGES = 600

# Invisible directional / zero-width chars common in WhatsApp & Outlook exports
_INVISIBLE_STRIP_RE = re.compile(r"[\u200e\u200f\u202a-\u202e\ufeff\u200b\u200c\u200d]")
_NBSP_RE = re.compile(r"[\u00a0\u202f]")

# WhatsApp headers:
# iOS: [12/06/26, 9:42:15 AM] Name: msg   or [12/06/26, 14:30] Name: msg
# Android: 12/06/2026, 9:42 am - Name: msg or 12/06/2026, 14:30 - Name: msg
_WA_HEADER_RE = re.compile(
    r"^(?:\[(?P<ios_date>\d{1,4}[/-]\d{1,2}[/-]\d{2,4}),?\s+(?P<ios_time>\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\]\s+|"
    r"(?P<and_date>\d{1,4}[/-]\d{1,2}[/-]\d{2,4}),?\s+(?P<and_time>\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APap][Mm])?)\s*[-–]\s+)"
    r"(?P<rest>.*)$"
)

_WA_SYSTEM_PHRASES = (
    "messages and calls are end-to-end encrypted",
    "<media omitted>",
    "image omitted",
    "video omitted",
    "audio omitted",
    "sticker omitted",
    "document omitted",
    "gif omitted",
    "contact card omitted",
    "this message was deleted",
    "you deleted this message",
    "joined using this group's invite link",
    "security code changed",
    "waiting for this message",
)

# Pasted Slack headers: "Akash K  9:42 AM" or "Akash K [9:42 AM]" or "Akash K  14:30"
_SLACK_PASTED_HEADER_RE = re.compile(
    r"^(?P<sender>[A-Za-z0-9_.\- ]{1,60}?)(?:\s+\[(?P<btime>\d{1,2}:\d{2}(?:\s*[APap][Mm])?)\]|\s{2,}(?P<stime>\d{1,2}:\d{2}(?:\s*[APap][Mm])?))(?:\s+(?P<inline>.+))?$"
)

_QUOTED_BREAK_RE = re.compile(
    r"^(?:On\s+.+?wrote:\s*|-{3,}\s*Original Message\s*-{3,}|_{5,}|From:\s+.+|Begin forwarded message:)\s*$",
    re.IGNORECASE,
)
_SIGNATURE_START_RE = re.compile(
    r"^(?:--\s*|Best\s+regards,?|Warm\s+regards,?|Kind\s+regards,?|Regards,?|Thanks(?:\s*&\s*regards)?,?|Sincerely,?|Cheers,?|Sent\s+from\s+my\s+(?:iPhone|iPad|Android|Galaxy|Pixel).*)$",
    re.IGNORECASE,
)

_OUTLOOK_BLOCK_SPLIT_RE = re.compile(
    r"(?=^From:\s*.+(?:\r?\n(?:To|Cc|Bcc|Subject|Reply-To|Importance|Sensitivity):.*){0,6}\r?\n(?:Sent|Date):\s*.+$)",
    re.IGNORECASE | re.MULTILINE,
)

_HTML_BLOCK_BREAK_RE = re.compile(r"<(?:br\s*/?|/p|/div|/li|/tr|/h[1-6])>", re.IGNORECASE)
_HTML_IGNORE_RE = re.compile(r"<(?:script|style)[^>]*>.*?</(?:script|style)>", re.IGNORECASE | re.DOTALL)
_HTML_TAG_RE = re.compile(r"<[^>]+>")


@dataclass
class ParseImportResult:
    source_type: str  # whatsapp | email | slack | plain
    messages: List[CleanedMessagePart]
    participants: List[Dict[str, Any]]
    is_multi_speaker: bool
    date_format_ambiguous: bool = False
    detected_date_format: Optional[str] = None  # dmy | mdy | ymd | None
    attachments: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)


def normalize_invisible(text: str) -> str:
    cleaned = _NBSP_RE.sub(" ", text or "")
    cleaned = _INVISIBLE_STRIP_RE.sub("", cleaned)
    return cleaned.replace("\r\n", "\n").replace("\r", "\n")


def _sanitize_sender(raw_sender: Optional[str]) -> str:
    s = normalize_invisible(str(raw_sender or "")).strip()
    s = re.sub(r"[\r\n\t]+", " ", s)
    return s[:100] or "Unknown"


def _detect_wa_date_order(date_tokens: Sequence[str], date_preference: Optional[str] = None) -> Tuple[str, bool]:
    """Infer DD/MM vs MM/DD across the full export; flag ambiguous when all tokens have A<=12 and B<=12 and A!=B."""
    if date_preference in ("dmy", "mdy"):
        return date_preference, False

    has_dmy_only = False
    has_mdy_only = False
    has_diff_le_12 = False
    saw_ymd = False

    for token in date_tokens:
        parts = re.split(r"[/-]", token.strip())
        if len(parts) != 3:
            continue
        if len(parts[0]) == 4:
            saw_ymd = True
            continue
        try:
            a, b = int(parts[0]), int(parts[1])
        except ValueError:
            continue
        if a > 12 and b <= 12:
            has_dmy_only = True
        elif b > 12 and a <= 12:
            has_mdy_only = True
        elif a <= 12 and b <= 12 and a != b:
            has_diff_le_12 = True

    if saw_ymd and not has_dmy_only and not has_mdy_only and not has_diff_le_12:
        return "ymd", False
    if has_dmy_only and not has_mdy_only:
        return "dmy", False
    if has_mdy_only and not has_dmy_only:
        return "mdy", False
    if has_diff_le_12 or (has_dmy_only and has_mdy_only):
        return "dmy", True
    return "dmy", False


def _parse_wa_datetime(date_str: str, time_str: str, order: str) -> Optional[str]:
    parts = re.split(r"[/-]", date_str.strip())
    if len(parts) != 3:
        return None
    try:
        if len(parts[0]) == 4:
            year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
        else:
            p1, p2, yr = int(parts[0]), int(parts[1]), int(parts[2])
            year = 2000 + yr if yr < 100 else yr
            if order == "mdy":
                month, day = p1, p2
            else:
                day, month = p1, p2

        t_clean = re.sub(r"\s+", " ", time_str.strip()).upper()
        for fmt in ("%I:%M:%S %p", "%I:%M %p", "%H:%M:%S", "%H:%M"):
            try:
                parsed_t = datetime.strptime(t_clean, fmt).time()
                dt = datetime(year, month, day, parsed_t.hour, parsed_t.minute, parsed_t.second)
                return dt.isoformat()
            except ValueError:
                continue
    except ValueError:
        return None
    return None


def _is_wa_system_line(body: str, has_sender: bool) -> bool:
    if not has_sender:
        return True
    low = body.strip().lower()
    if not low:
        return True
    return any(phrase in low for phrase in _WA_SYSTEM_PHRASES)


def parse_whatsapp_export(
    raw_text: str,
    date_preference: Optional[str] = None,
) -> ParseImportResult:
    if len(raw_text.encode("utf-8", errors="ignore")) > MAX_IMPORT_BYTES:
        raise PayloadTooLargeError("Imported WhatsApp file exceeds the 5 MB safety limit.")

    normalized = normalize_invisible(raw_text)
    if not normalized.strip():
        raise ValidationAppError("WhatsApp export is empty.")

    raw_entries: List[Dict[str, Any]] = []
    date_tokens: List[str] = []

    for line in normalized.splitlines():
        m = _WA_HEADER_RE.match(line.strip())
        if m:
            date_tok = m.group("ios_date") or m.group("and_date") or ""
            time_tok = m.group("ios_time") or m.group("and_time") or ""
            rest = m.group("rest") or ""
            date_tokens.append(date_tok)

            if ": " in rest:
                sender_raw, body_raw = rest.split(": ", 1)
                has_sender = True
                sender = _sanitize_sender(sender_raw)
            else:
                sender = "System"
                body_raw = rest
                has_sender = False

            raw_entries.append(
                {
                    "date_tok": date_tok,
                    "time_tok": time_tok,
                    "raw_ts": f"{date_tok}, {time_tok}".strip(", "),
                    "sender": sender,
                    "has_sender": has_sender,
                    "lines": [body_raw],
                    "raw_lines": [line],
                }
            )
            if len(raw_entries) > MAX_IMPORT_MESSAGES:
                raise PayloadTooLargeError(f"WhatsApp export exceeds {MAX_IMPORT_MESSAGES} messages limit.")
        elif raw_entries:
            raw_entries[-1]["lines"].append(line)
            raw_entries[-1]["raw_lines"].append(line)

    if not raw_entries:
        return parse_plain_text(raw_text)

    order, ambiguous = _detect_wa_date_order(date_tokens, date_preference=date_preference)
    messages: List[CleanedMessagePart] = []

    for idx, entry in enumerate(raw_entries):
        body = "\n".join(entry["lines"]).strip()
        is_sys = _is_wa_system_line(body, entry["has_sender"])
        iso_ts = _parse_wa_datetime(entry["date_tok"], entry["time_tok"], order)
        msg_id = f"MSG-{idx + 1:03d}"
        messages.append(
            CleanedMessagePart(
                message_id=msg_id,
                sender=entry["sender"],
                timestamp=iso_ts,
                raw_timestamp=f"{entry['raw_ts']} (as exported)",
                timestamp_note="as exported",
                order_index=idx,
                reply_to=None,
                source_type="whatsapp",
                is_system=is_sys,
                sender_role="ignore" if is_sys else None,
                raw_text="\n".join(entry["raw_lines"]).strip(),
                cleaned_text=body,
            )
        )

    participants = build_participants_summary(messages)
    warnings: List[str] = []
    if ambiguous:
        warnings.append("Date format in WhatsApp export is ambiguous (DD/MM vs MM/DD). Please confirm preference.")
    if any(m.is_system for m in messages):
        warnings.append("System and omitted media lines were flagged so they cannot be used as client evidence.")

    return ParseImportResult(
        source_type="whatsapp",
        messages=messages,
        participants=participants,
        is_multi_speaker=len(participants) > 1 or any(m.source_type == "whatsapp" for m in messages),
        date_format_ambiguous=ambiguous,
        detected_date_format=order,
        warnings=warnings,
    )


def _decode_mime_header(value: Optional[str]) -> str:
    if not value:
        return ""
    parts = []
    for chunk, charset in decode_header(value):
        if isinstance(chunk, bytes):
            parts.append(chunk.decode(charset or "utf-8", errors="replace"))
        else:
            parts.append(str(chunk))
    return "".join(parts).strip()


def _html_to_text_safe(raw_html: str) -> str:
    no_scripts = _HTML_IGNORE_RE.sub("", raw_html or "")
    with_breaks = _HTML_BLOCK_BREAK_RE.sub("\n", no_scripts)
    no_tags = _HTML_TAG_RE.sub(" ", with_breaks)
    unescaped = html.unescape(no_tags)
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in unescaped.splitlines()]
    return "\n".join(ln for ln in lines if ln).strip()


def strip_email_quotes_and_signature(body: str) -> str:
    """Keep only this message's own authored text; drop quoted reply chains and signatures."""
    normalized = normalize_invisible(body)
    kept: List[str] = []
    for line in normalized.splitlines():
        s = line.strip()
        if s.startswith(">"):
            continue
        if _QUOTED_BREAK_RE.match(s) or _SIGNATURE_START_RE.match(s):
            break
        kept.append(line)
    return "\n".join(kept).strip()


def _parse_single_eml(raw_bytes: bytes, fallback_idx: int) -> Dict[str, Any]:
    if len(raw_bytes) > MAX_IMPORT_BYTES:
        raise PayloadTooLargeError("Email file exceeds 5 MB safety limit.")
    msg = email.message_from_bytes(raw_bytes, policy=policy.default)
    from_raw = _decode_mime_header(msg.get("From", ""))
    disp_name, addr = parseaddr(from_raw)
    sender = _sanitize_sender(disp_name or addr or from_raw or f"Participant {fallback_idx + 1}")
    date_raw = _decode_mime_header(msg.get("Date", ""))
    subject = _decode_mime_header(msg.get("Subject", ""))
    msg_rfc_id = (_decode_mime_header(msg.get("Message-ID", "")) or "").strip("<> ")
    in_reply_to = (_decode_mime_header(msg.get("In-Reply-To", "")) or "").strip("<> ")

    iso_ts: Optional[str] = None
    sort_dt = datetime.max.replace(tzinfo=timezone.utc)
    if date_raw:
        try:
            dt = parsedate_to_datetime(date_raw)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            iso_ts = dt.astimezone(timezone.utc).isoformat()
            sort_dt = dt.astimezone(timezone.utc)
        except Exception:
            iso_ts = None

    plain_parts: List[str] = []
    html_parts: List[str] = []
    attachments: List[str] = []

    if msg.is_multipart():
        for part in msg.walk():
            if part.is_multipart():
                continue
            disp = (part.get_content_disposition() or "").lower()
            filename = _decode_mime_header(part.get_filename())
            ctype = (part.get_content_type() or "").lower()
            if filename or disp == "attachment":
                if filename:
                    attachments.append(filename[:120])
                continue
            try:
                content = part.get_content()
            except Exception:
                payload = part.get_payload(decode=True) or b""
                content = payload.decode(part.get_content_charset() or "utf-8", errors="replace")
            if not isinstance(content, str):
                continue
            if ctype == "text/plain":
                plain_parts.append(content)
            elif ctype == "text/html":
                html_parts.append(content)
    else:
        ctype = (msg.get_content_type() or "text/plain").lower()
        try:
            content = msg.get_content()
        except Exception:
            payload = msg.get_payload(decode=True) or b""
            content = payload.decode(msg.get_content_charset() or "utf-8", errors="replace")
        if isinstance(content, str):
            if ctype == "text/html":
                html_parts.append(content)
            else:
                plain_parts.append(content)

    raw_body = "\n".join(plain_parts).strip() if plain_parts else _html_to_text_safe("\n".join(html_parts))
    if not raw_body and not subject:
        raise ValidationAppError("Could not extract readable text from .eml file.")

    own_body = strip_email_quotes_and_signature(raw_body) or raw_body.strip()
    return {
        "sender": sender,
        "timestamp": iso_ts,
        "raw_timestamp": date_raw or None,
        "sort_dt": sort_dt,
        "fallback_idx": fallback_idx,
        "rfc_id": msg_rfc_id,
        "in_reply_to": in_reply_to,
        "subject": subject,
        "attachments": attachments,
        "raw_text": raw_body,
        "cleaned_text": own_body,
    }


def parse_eml_files(eml_items: Sequence[Tuple[str, bytes]]) -> ParseImportResult:
    if not eml_items:
        raise ValidationAppError("No .eml files supplied.")
    if len(eml_items) > MAX_IMPORT_MESSAGES:
        raise PayloadTooLargeError(f"Email batch exceeds {MAX_IMPORT_MESSAGES} files limit.")

    parsed = [_parse_single_eml(raw_bytes, idx) for idx, (_fname, raw_bytes) in enumerate(eml_items)]
    parsed.sort(key=lambda item: (item["sort_dt"], item["fallback_idx"]))

    rfc_to_msg_id: Dict[str, str] = {}
    for idx, item in enumerate(parsed):
        msg_id = f"MSG-{idx + 1:03d}"
        item["msg_id"] = msg_id
        if item["rfc_id"]:
            rfc_to_msg_id[item["rfc_id"]] = msg_id

    all_attachments: List[str] = []
    messages: List[CleanedMessagePart] = []
    for idx, item in enumerate(parsed):
        all_attachments.extend(item["attachments"])
        reply_to = rfc_to_msg_id.get(item["in_reply_to"]) if item["in_reply_to"] else None
        messages.append(
            CleanedMessagePart(
                message_id=item["msg_id"],
                sender=item["sender"],
                timestamp=item["timestamp"],
                raw_timestamp=item["raw_timestamp"],
                timestamp_note="email header",
                order_index=idx,
                reply_to=reply_to,
                source_type="email",
                is_system=False,
                sender_role=None,
                attachments=item["attachments"],
                raw_text=item["raw_text"],
                cleaned_text=item["cleaned_text"],
            )
        )

    participants = build_participants_summary(messages)
    warnings: List[str] = []
    if all_attachments:
        warnings.append(f"Ignored {len(all_attachments)} attachment(s): {', '.join(all_attachments[:5])}")

    return ParseImportResult(
        source_type="email",
        messages=messages,
        participants=participants,
        is_multi_speaker=True,
        attachments=all_attachments,
        warnings=warnings,
    )


def parse_email_thread_text(raw_text: str) -> ParseImportResult:
    """Parse pasted email/Outlook threads separated by From:/Sent:/Date: header blocks."""
    if len(raw_text.encode("utf-8", errors="ignore")) > MAX_IMPORT_BYTES:
        raise PayloadTooLargeError("Pasted email thread exceeds the 5 MB safety limit.")

    normalized = normalize_invisible(raw_text)
    cleaned_input = re.sub(
        r"(?im)^(?:-{3,}\s*Original Message\s*-{3,}|_{5,})\s*$",
        "",
        normalized,
    )
    blocks = [b.strip() for b in _OUTLOOK_BLOCK_SPLIT_RE.split(cleaned_input) if b.strip()]
    if len(blocks) <= 1 and not re.search(r"(?im)^From:\s*.+$", normalized):
        return parse_plain_text(raw_text)

    parsed_blocks: List[Dict[str, Any]] = []
    for idx, blk in enumerate(blocks):
        lines = blk.splitlines()
        sender = None
        raw_ts = None
        body_start = 0
        in_headers = False
        for i, line in enumerate(lines):
            low = line.lower().strip()
            if low.startswith("from:"):
                raw_from = line.split(":", 1)[1].strip()
                disp, addr = parseaddr(raw_from)
                sender = _sanitize_sender(disp or addr or raw_from)
                in_headers = True
                body_start = i + 1
            elif low.startswith("sent:") or low.startswith("date:"):
                raw_ts = line.split(":", 1)[1].strip()
                in_headers = True
                body_start = i + 1
            elif low.startswith(("to:", "cc:", "bcc:", "subject:", "reply-to:", "importance:", "sensitivity:")):
                in_headers = True
                body_start = i + 1
            elif line.strip() == "":
                if in_headers or sender is not None:
                    body_start = i + 1
                    break
            else:
                if in_headers or sender is not None:
                    break

        body_raw = "\n".join(lines[body_start:]).strip()
        own_body = strip_email_quotes_and_signature(body_raw) or body_raw
        if not own_body:
            continue

        iso_ts = None
        sort_dt = datetime.max.replace(tzinfo=timezone.utc)
        if raw_ts:
            normalized_ts = re.sub(r"\s+at\s+", " ", raw_ts.strip(), flags=re.IGNORECASE)
            for parser_fn in (
                lambda s: parsedate_to_datetime(s),
                lambda s: datetime.strptime(s, "%A, %B %d, %Y %I:%M %p"),
                lambda s: datetime.strptime(s, "%A, %B %d, %Y %I:%M:%S %p"),
                lambda s: datetime.strptime(s, "%B %d, %Y %I:%M %p"),
                lambda s: datetime.strptime(s, "%d %b %Y %H:%M"),
                lambda s: datetime.strptime(s, "%d %B %Y %H:%M"),
                lambda s: datetime.strptime(s, "%Y-%m-%d %H:%M"),
                lambda s: datetime.strptime(s, "%m/%d/%Y %I:%M %p"),
                lambda s: datetime.strptime(s, "%d/%m/%Y %H:%M"),
            ):
                try:
                    dt = parser_fn(normalized_ts)
                    if dt.tzinfo is None:
                        dt = dt.replace(tzinfo=timezone.utc)
                    iso_ts = dt.astimezone(timezone.utc).isoformat()
                    sort_dt = dt.astimezone(timezone.utc)
                    break
                except Exception:
                    continue

        parsed_blocks.append(
            {
                "sender": sender or f"Unknown Sender {idx + 1}",
                "timestamp": iso_ts,
                "raw_timestamp": raw_ts,
                "sort_dt": sort_dt,
                "idx": idx,
                "raw_text": blk,
                "cleaned_text": own_body,
            }
        )

    if not parsed_blocks:
        return parse_plain_text(raw_text)

    # Order chronologically when timestamps parse, keeping original order otherwise
    if any(b["timestamp"] for b in parsed_blocks):
        parsed_blocks.sort(key=lambda b: (b["sort_dt"], b["idx"]))

    messages: List[CleanedMessagePart] = []
    for order_idx, item in enumerate(parsed_blocks):
        messages.append(
            CleanedMessagePart(
                message_id=f"MSG-{order_idx + 1:03d}",
                sender=item["sender"],
                timestamp=item["timestamp"],
                raw_timestamp=item["raw_timestamp"],
                timestamp_note="email header" if item["raw_timestamp"] else None,
                order_index=order_idx,
                reply_to=f"MSG-{order_idx:03d}" if order_idx > 0 else None,
                source_type="email",
                is_system=False,
                sender_role=None,
                raw_text=item["raw_text"],
                cleaned_text=item["cleaned_text"],
            )
        )

    return ParseImportResult(
        source_type="email",
        messages=messages,
        participants=build_participants_summary(messages),
        is_multi_speaker=True,
    )


_SLACK_SYSTEM_SUBTYPES = {
    "channel_join",
    "channel_leave",
    "channel_topic",
    "channel_purpose",
    "channel_name",
    "channel_archive",
    "channel_unarchive",
    "bot_add",
    "bot_remove",
    "tombstone",
}
_SLACK_MENTION_RE = re.compile(r"<@([A-Za-z0-9]+)(?:\|([^>]+))?>")
_SLACK_LINK_RE = re.compile(r"<(https?://[^|>]+)(?:\|([^>]+))?>")


def _resolve_slack_text(text: str, user_map: Dict[str, str]) -> str:
    def _rep_mention(m: re.Match) -> str:
        uid = m.group(1)
        fallback = m.group(2)
        name = user_map.get(uid) or fallback or uid
        return f"@{name}"

    def _rep_link(m: re.Match) -> str:
        url, label = m.group(1), m.group(2)
        return f"{label} ({url})" if label else url

    out = _SLACK_MENTION_RE.sub(_rep_mention, text or "")
    out = _SLACK_LINK_RE.sub(_rep_link, out)
    return html.unescape(out).strip()


def _parse_slack_users(users_data: Any) -> Dict[str, str]:
    mapping: Dict[str, str] = {}
    if not isinstance(users_data, list):
        return mapping
    for u in users_data:
        if not isinstance(u, dict) or not u.get("id"):
            continue
        prof = u.get("profile") if isinstance(u.get("profile"), dict) else {}
        name = (
            prof.get("real_name")
            or prof.get("display_name")
            or u.get("real_name")
            or u.get("name")
            or u["id"]
        )
        mapping[str(u["id"])] = _sanitize_sender(str(name))
    return mapping


def _safe_slack_ts_float(ts_val: Any) -> Tuple[Optional[float], bool]:
    """Parse Slack epoch string safely without raising on invalid numbers, NaN/Inf, or extreme years."""
    if ts_val is None or ts_val == "":
        return None, False
    try:
        epoch = float(str(ts_val).strip())
    except (ValueError, TypeError):
        return None, True
    if not math.isfinite(epoch) or epoch < 0 or epoch > 4102444800:  # up to year 2100
        return None, True
    return epoch, False


def _slack_ts_to_iso(ts_val: Any) -> Optional[str]:
    epoch, invalid = _safe_slack_ts_float(ts_val)
    if invalid or epoch is None:
        return None
    try:
        return datetime.fromtimestamp(epoch, tz=timezone.utc).isoformat()
    except (ValueError, OSError, OverflowError):
        return None


def parse_slack_channel_json(
    channel_json_bytes: bytes,
    users_json_bytes: Optional[bytes] = None,
) -> ParseImportResult:
    if len(channel_json_bytes) > MAX_IMPORT_BYTES:
        raise PayloadTooLargeError("Slack JSON export exceeds 5 MB safety limit.")
    try:
        raw_msgs = json.loads(channel_json_bytes.decode("utf-8"))
    except Exception as exc:
        raise ValidationAppError("Invalid Slack channel JSON file.") from exc
    if not isinstance(raw_msgs, list):
        raise ValidationAppError("Slack channel JSON must be a list of message objects.")

    user_map: Dict[str, str] = {}
    if users_json_bytes:
        try:
            user_map = _parse_slack_users(json.loads(users_json_bytes.decode("utf-8")))
        except Exception as exc:
            raise ValidationAppError("Invalid Slack users.json file.") from exc

    return _build_slack_messages(raw_msgs, user_map)


def parse_slack_zip(zip_bytes: bytes) -> ParseImportResult:
    if len(zip_bytes) > MAX_IMPORT_BYTES:
        raise PayloadTooLargeError("Slack .zip export exceeds 5 MB safety limit.")
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    except Exception as exc:
        raise ValidationAppError("Invalid Slack .zip archive.") from exc

    total_uncompressed = 0
    user_map: Dict[str, str] = {}
    day_items: List[Dict[str, Any]] = []

    with zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            if ".." in info.filename or info.filename.startswith(("/", "\\")):
                raise ValidationAppError("Unsafe file path inside Slack .zip archive.")
            total_uncompressed += info.file_size
            if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES:
                raise PayloadTooLargeError("Slack .zip uncompressed size exceeds safety limit.")

        for info in sorted(zf.infolist(), key=lambda x: x.filename):
            if info.is_dir() or not info.filename.lower().endswith(".json"):
                continue
            fname_low = info.filename.lower().replace("\\", "/")
            if fname_low == "users.json" or fname_low.endswith("/users.json"):
                try:
                    user_map.update(_parse_slack_users(json.loads(zf.read(info).decode("utf-8"))))
                except Exception:
                    pass
                continue
            # Channel day files live inside channel folders (or top-level YYYY-MM-DD.json)
            if re.search(r"(?:^|/)\d{4}-\d{2}-\d{2}\.json$", fname_low):
                try:
                    loaded = json.loads(zf.read(info).decode("utf-8"))
                    if isinstance(loaded, list):
                        day_items.extend(loaded)
                except Exception:
                    continue

    if not day_items:
        raise ValidationAppError("No Slack channel day JSON messages found inside .zip archive.")

    return _build_slack_messages(day_items, user_map)


def _build_slack_messages(raw_items: List[Dict[str, Any]], user_map: Dict[str, str]) -> ParseImportResult:
    # Sort chronologically by float ts
    valid_items = [
        item
        for item in raw_items
        if isinstance(item, dict) and item.get("subtype") not in _SLACK_SYSTEM_SUBTYPES
    ]
    bad_ts_count = 0
    indexed_items = []
    for orig_idx, item in enumerate(valid_items):
        epoch, is_bad = _safe_slack_ts_float(item.get("ts"))
        if is_bad:
            bad_ts_count += 1
        sort_epoch = epoch if epoch is not None else float(orig_idx) * 1e-6
        indexed_items.append((sort_epoch, orig_idx, item))
    indexed_items.sort(key=lambda tpl: (tpl[0], tpl[1]))
    valid_items = [tpl[2] for tpl in indexed_items]
    if len(valid_items) > MAX_IMPORT_MESSAGES:
        raise PayloadTooLargeError(f"Slack export exceeds {MAX_IMPORT_MESSAGES} messages limit.")

    ts_to_msg_id: Dict[str, str] = {}
    prepared: List[Dict[str, Any]] = []
    for item in valid_items:
        raw_txt = str(item.get("text") or "").strip()
        if not raw_txt:
            continue
        ts_str = str(item.get("ts") or "")
        msg_id = f"MSG-{len(prepared) + 1:03d}"
        if ts_str:
            ts_to_msg_id[ts_str] = msg_id
        uid = str(item.get("user") or "")
        prof = item.get("user_profile") if isinstance(item.get("user_profile"), dict) else {}
        sender = (
            user_map.get(uid)
            or prof.get("real_name")
            or prof.get("display_name")
            or item.get("username")
            or uid
            or "Unknown"
        )
        cleaned = _resolve_slack_text(raw_txt, user_map)
        prepared.append(
            {
                "msg_id": msg_id,
                "sender": _sanitize_sender(sender),
                "ts_str": ts_str,
                "thread_ts": str(item.get("thread_ts") or ""),
                "raw_text": raw_txt,
                "cleaned_text": cleaned,
            }
        )

    messages: List[CleanedMessagePart] = []
    for idx, p in enumerate(prepared):
        reply_to = None
        if p["thread_ts"] and p["thread_ts"] != p["ts_str"]:
            reply_to = ts_to_msg_id.get(p["thread_ts"])
        messages.append(
            CleanedMessagePart(
                message_id=p["msg_id"],
                sender=p["sender"],
                timestamp=_slack_ts_to_iso(p["ts_str"]),
                raw_timestamp=p["ts_str"] or None,
                timestamp_note="UTC",
                order_index=idx,
                reply_to=reply_to,
                source_type="slack",
                is_system=False,
                sender_role=None,
                raw_text=p["raw_text"],
                cleaned_text=p["cleaned_text"],
            )
        )

    if not messages:
        raise ValidationAppError("No non-system Slack messages found in export.")

    warnings: List[str] = []
    if bad_ts_count > 0:
        warnings.append(
            f"{bad_ts_count} Slack message(s) had invalid timestamps; timestamp set to unknown while preserving order."
        )

    return ParseImportResult(
        source_type="slack",
        messages=messages,
        participants=build_participants_summary(messages),
        is_multi_speaker=True,
        warnings=warnings,
    )


def parse_slack_pasted(raw_text: str) -> ParseImportResult:
    if len(raw_text.encode("utf-8", errors="ignore")) > MAX_IMPORT_BYTES:
        raise PayloadTooLargeError("Slack paste exceeds 5 MB safety limit.")

    normalized = normalize_invisible(raw_text)
    entries: List[Dict[str, Any]] = []
    for line in normalized.splitlines():
        m = _SLACK_PASTED_HEADER_RE.match(line.rstrip())
        if m:
            sender = _sanitize_sender(m.group("sender"))
            t_str = (m.group("btime") or m.group("stime") or "").strip()
            inline = (m.group("inline") or "").strip()
            entries.append(
                {
                    "sender": sender,
                    "raw_ts": t_str,
                    "lines": [inline] if inline else [],
                    "raw_lines": [line],
                }
            )
        elif entries:
            entries[-1]["lines"].append(line)
            entries[-1]["raw_lines"].append(line)

    if not entries:
        return parse_plain_text(raw_text)

    messages: List[CleanedMessagePart] = []
    for idx, entry in enumerate(entries):
        body = "\n".join(ln for ln in entry["lines"] if ln is not None).strip()
        if not body:
            continue
        messages.append(
            CleanedMessagePart(
                message_id=f"MSG-{len(messages) + 1:03d}",
                sender=entry["sender"],
                timestamp=entry["raw_ts"] or None,
                raw_timestamp=entry["raw_ts"] or None,
                timestamp_note="as pasted",
                order_index=len(messages),
                reply_to=None,
                source_type="slack",
                is_system=False,
                sender_role=None,
                raw_text="\n".join(entry["raw_lines"]).strip(),
                cleaned_text=body,
            )
        )

    if not messages:
        return parse_plain_text(raw_text)

    return ParseImportResult(
        source_type="slack",
        messages=messages,
        participants=build_participants_summary(messages),
        is_multi_speaker=True,
    )


def parse_plain_text(raw_text: str) -> ParseImportResult:
    """Single-speaker plain paste declared by user as the client's message."""
    normalized = normalize_invisible(raw_text).strip()
    if not normalized:
        raise ValidationAppError("Message cannot be empty.")

    msg = CleanedMessagePart(
        message_id="MSG-001",
        sender="Client",
        timestamp=None,
        raw_timestamp=None,
        timestamp_note="plain paste",
        order_index=0,
        reply_to=None,
        source_type="plain",
        is_system=False,
        sender_role="client",
        raw_text=raw_text.strip(),
        cleaned_text=normalized,
    )
    participants = [
        {
            "sender": "Client",
            "message_count": 1,
            "first_timestamp": None,
            "last_timestamp": None,
            "role": "client",
        }
    ]
    return ParseImportResult(
        source_type="plain",
        messages=[msg],
        participants=participants,
        is_multi_speaker=False,
    )


def auto_detect_and_parse_text(
    raw_text: str,
    filename: str = "",
    date_preference: Optional[str] = None,
) -> ParseImportResult:
    """Detect WhatsApp, pasted Outlook/Email, pasted Slack, Slack day JSON, or plain paste cleanly."""
    fname = (filename or "").lower()
    normalized = normalize_invisible(raw_text)

    if fname.endswith(".eml"):
        return parse_eml_files([(filename, raw_text.encode("utf-8", errors="replace"))])
    if fname.endswith(".json"):
        return parse_slack_channel_json(raw_text.encode("utf-8", errors="replace"))

    if any(_WA_HEADER_RE.match(ln.strip()) for ln in normalized.splitlines()[:15]):
        return parse_whatsapp_export(normalized, date_preference=date_preference)
    if re.search(r"(?im)^From:\s*.+$", normalized) and re.search(r"(?im)^(?:Sent|Date):\s*.+$", normalized):
        return parse_email_thread_text(normalized)
    if any(_SLACK_PASTED_HEADER_RE.match(ln.rstrip()) for ln in normalized.splitlines()[:15]):
        return parse_slack_pasted(normalized)

    return parse_plain_text(raw_text)


def build_participants_summary(
    messages: Sequence[CleanedMessagePart],
    participant_roles: Optional[Dict[str, str]] = None,
) -> List[Dict[str, Any]]:
    """Aggregate unique non-system speakers without guessing default roles from name text."""
    role_map = participant_roles or {}
    buckets: Dict[str, Dict[str, Any]] = {}
    for m in messages:
        if m.is_system or not m.sender:
            continue
        ts_val = m.timestamp or m.raw_timestamp
        if m.sender not in buckets:
            buckets[m.sender] = {
                "sender": m.sender,
                "message_count": 0,
                "first_timestamp": ts_val,
                "last_timestamp": ts_val,
                "role": role_map.get(m.sender) or m.sender_role,
            }
        b = buckets[m.sender]
        b["message_count"] += 1
        if ts_val:
            if not b["first_timestamp"]:
                b["first_timestamp"] = ts_val
            b["last_timestamp"] = ts_val
    return list(buckets.values())


def apply_participant_roles(
    messages: Sequence[CleanedMessagePart],
    participant_roles: Optional[Dict[str, str]],
    default_plain_to_client: bool = False,
) -> List[CleanedMessagePart]:
    """Assign sender_role strictly from user-selected participant_roles; unknown senders never default to client."""
    roles = participant_roles or {}
    updated: List[CleanedMessagePart] = []
    for idx, msg in enumerate(messages):
        copy_msg = msg.model_copy(deep=True)
        copy_msg.order_index = idx if copy_msg.order_index is None else copy_msg.order_index
        if copy_msg.is_system:
            copy_msg.sender_role = "ignore"
        elif copy_msg.sender and copy_msg.sender in roles and roles[copy_msg.sender]:
            copy_msg.sender_role = roles[copy_msg.sender]
        elif default_plain_to_client and copy_msg.source_type == "plain" and not roles:
            copy_msg.sender_role = "client"
        elif participant_roles is not None:
            # Explicit role map given but this sender was omitted/unassigned -> stay unverified unknown
            copy_msg.sender_role = "unknown"
        elif not copy_msg.sender_role:
            copy_msg.sender_role = "unknown"
        updated.append(copy_msg)
    return updated
