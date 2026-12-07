"""Tests for thread cleaner, vague-term rules, and checklist."""

from app.rules.rule_extractor import extract_requirements_rule_based
from app.rules.thread_cleaner import clean_message_thread, clean_thread_with_metadata
from app.rules.vague_terms import find_vague_terms


def test_thread_cleaner_strips_whatsapp_and_email_noise():
    raw = """[12/06/26, 10:15 AM] Priya: Hi, we need a website for our bakery.
[12/06/26, 10:16 AM] Priya: Budget is Rs 40,000.
Best regards,
Priya Sharma
On Mon, Dec 6, 2026 at 9:00 AM Dev wrote:
> Please send requirements."""
    parts = clean_message_thread(raw, id_prefix="MSG")
    assert len(parts) == 2
    assert parts[0].message_id == "MSG-001"
    assert parts[0].sender == "Priya"
    assert parts[0].cleaned_text == "Hi, we need a website for our bakery."
    assert parts[1].message_id == "MSG-002"
    assert "Best regards" not in parts[1].cleaned_text
    assert "Please send requirements" not in parts[1].cleaned_text


def test_vague_terms_force_unclear_and_absent_items_missing():
    parts = clean_message_thread(
        "We need a simple, user-friendly website completed soon with a flexible budget."
    )
    reqs, _ = extract_requirements_rule_based(parts)
    by_slot = {r.slot_key: r for r in reqs}

    assert by_slot["core_deliverable"].status == "confirmed"
    assert by_slot["design_direction"].status == "unclear"
    assert by_slot["target_deadline"].status == "unclear"
    assert by_slot["budget"].status == "unclear"
    assert by_slot["content_assets"].status == "missing"
    assert by_slot["hosting_deployment"].status == "missing"
    assert "soon" in find_vague_terms("completed soon", "deadline")


def test_clean_thread_with_metadata_index_map_and_stats():
    raw = (
        "[12/03, 10:45] Priya: Forwarded\n"
        "[12/03, 10:46] Priya: Build a bakery website for custom cakes.\n\n\n"
        "[12/03, 10:48] Priya: Budget is Rs 40,000.\n"
        "Sent from my iPhone\n"
        "On Mon, Dev wrote:\n> Any updates?"
    )
    res = clean_thread_with_metadata(raw, id_prefix="msg", keep_speaker_labels=True)
    assert len(res.messages) == 2
    assert res.messages[0].message_id == "msg_01"
    assert res.messages[1].message_id == "msg_02"
    assert "Priya: Build a bakery website for custom cakes." in res.cleaned_text
    assert "Sent from my iPhone" not in res.cleaned_text
    assert "On Mon, Dev wrote" not in res.cleaned_text
    assert res.stats["timestamps_removed"] == 3
    assert res.stats["signatures_removed"] == 1
    assert res.stats["blank_lines_removed"] >= 2
    assert "Removed 3 timestamps" in res.summary

    # Verify index_map maps quote spans cleanly back to original text
    quote = "Build a bakery website for custom cakes."
    q_start = res.cleaned_text.index(quote)
    q_end = q_start + len(quote)
    orig_start = res.index_map[q_start]
    orig_end = res.index_map[q_end - 1] + 1
    assert raw[orig_start:orig_end] == quote

