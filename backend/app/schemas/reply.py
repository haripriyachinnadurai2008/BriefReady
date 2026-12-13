from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class ReplyDiffItem(BaseModel):
    diff_id: str
    change_type: str  # clarified | new_requirement | contradiction | confirmed_update
    requirement_id: Optional[str] = None
    slot_key: Optional[str] = None
    category: str
    title: str
    before_status: Optional[str] = None
    before_statement: Optional[str] = None
    before_quote: Optional[str] = None
    before_source_message_id: Optional[str] = None
    after_status: str
    after_statement: str
    evidence_quote: str = ""
    char_span: Optional[List[int]] = None
    source_message_id: str
    source_sender: Optional[str] = None
    source_timestamp: Optional[str] = None
    substring_verified: bool = False
    semantic_verified: str = "not_checked"
    verification_reason: str = ""
    checks: List[Dict[str, Any]] = Field(default_factory=list)
    agreement: Optional[str] = None
    verification_mode: Optional[str] = None
    is_contradiction: bool = False
    requires_human_review: bool = True
    selected: bool = True
    action: str = "apply"  # apply | keep_existing | review


class ReplyMergePreviewRequest(BaseModel):
    project_id: str
    reply_text: str = Field(..., min_length=1)


class ReplyMergeApplyRequest(BaseModel):
    project_id: str
    reply_text: str = Field(..., min_length=1)
    source_message_id: str
    accepted_diff_ids: List[str] = Field(default_factory=list)
    resolution_choices: Dict[str, str] = Field(default_factory=dict)  # diff_id -> apply | keep_existing | mark_contradiction
    reason: str = "Merged verified client reply"


class ReplyMergePreviewResponse(BaseModel):
    project_id: str
    source_message_id: str
    cleaned_reply: str
    mode: str
    mode_notice: str
    diff_items: List[ReplyDiffItem]
    contradictions_detected: int
    proposed_readiness: Dict[str, Any]
    current_readiness: Dict[str, Any]
