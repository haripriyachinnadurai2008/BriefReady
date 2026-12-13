from enum import Enum
from typing import Any, Dict, List, Optional, Tuple
from pydantic import BaseModel, Field


class RequirementCategory(str, Enum):
    PROJECT_OVERVIEW = "Project Overview"
    DELIVERABLES = "Deliverables"
    SCOPE_FEATURES = "Scope and Features"
    PAGES_SCREENS = "Pages/Screens"
    DEADLINE = "Deadline"
    MILESTONES = "Milestones"
    BUDGET = "Budget"
    CONTENT_ASSETS = "Content and Assets"
    TECHNICAL_REQUIREMENTS = "Technical Requirements"
    HOSTING_DEPLOYMENT = "Hosting and Deployment"


class RequirementStatus(str, Enum):
    CONFIRMED = "confirmed"
    UNCLEAR = "unclear"
    MISSING = "missing"
    PENDING_REVIEW = "pending_review"


class ProvenanceType(str, Enum):
    CLIENT_SAID = "client_said"
    CLIENT_REPLY = "client_reply"
    CLIENT_AFFIRMED = "client_affirmed"
    YOU_ADDED = "you_added"
    APPROVED_SUGGESTION = "approved_suggestion"
    TO_BE_CONFIRMED = "to_be_confirmed"


class SemanticStatus(str, Enum):
    SUPPORTED = "supported"
    CONTRADICTED = "contradicted"
    UNCERTAIN = "uncertain"
    NOT_CHECKED = "not_checked"


class RiskLevel(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class PriorityLevel(str, Enum):
    BLOCKING = "blocking"
    IMPORTANT = "important"
    NICE_TO_KNOW = "nice_to_know"


class RequirementRecord(BaseModel):
    requirement_id: str
    category: RequirementCategory
    slot_key: Optional[str] = None
    title: str
    statement: str
    status: RequirementStatus
    provenance: ProvenanceType
    source_message_id: Optional[str] = None
    evidence_quote: str = ""
    char_span: Optional[Tuple[int, int]] = None
    substring_verified: bool = False
    semantic_verified: SemanticStatus = SemanticStatus.NOT_CHECKED
    verification_reason: str = ""
    risk_level: RiskLevel = RiskLevel.MEDIUM
    approved_by_human: bool = False
    priority: PriorityLevel = PriorityLevel.IMPORTANT
    blocks: List[str] = Field(default_factory=list)
    is_critical: bool = False
    previous_value: Optional[str] = None
    previous_quote: Optional[str] = None
    previous_message_id: Optional[str] = None
    revised_value: Optional[str] = None
    source_suggestion_id: Optional[str] = None
    source_sender: Optional[str] = None
    source_timestamp: Optional[str] = None
    source_timestamp_note: Optional[str] = None
    builder_quote: Optional[str] = None
    builder_sender: Optional[str] = None
    builder_timestamp: Optional[str] = None
    builder_message_id: Optional[str] = None
    checks: List[Dict[str, Any]] = Field(default_factory=list)
    agreement: Optional[str] = None  # both_agree | disagree | single_model | unavailable
    verification_mode: Optional[str] = None


class SuggestionRecord(BaseModel):
    id: str
    category: RequirementCategory
    title: str
    statement: str
    rationale: str = ""
    provenance: ProvenanceType = ProvenanceType.TO_BE_CONFIRMED
    status: str = "suggested"  # suggested | approved | rejected | asked_client
    priority: PriorityLevel = PriorityLevel.NICE_TO_KNOW
    blocks: List[str] = Field(default_factory=list)
    source_claim_rejected: bool = False
    rejection_reason: Optional[str] = None
    builder_proposed: bool = False
    source_message_id: Optional[str] = None
    source_sender: Optional[str] = None
    source_timestamp: Optional[str] = None
    evidence_quote: str = ""


class UnverifiedAssumptionRecord(BaseModel):
    id: str
    requirement_id: Optional[str] = None
    category: RequirementCategory
    title: str
    statement: str
    reason: str
    evidence_quote: str = ""
    source_message_id: Optional[str] = None
    source_sender: Optional[str] = None
    source_timestamp: Optional[str] = None
    builder_proposed: bool = False
    provenance: ProvenanceType = ProvenanceType.TO_BE_CONFIRMED
    semantic_verified: SemanticStatus = SemanticStatus.UNCERTAIN
    risk_level: RiskLevel = RiskLevel.MEDIUM


class DebtItem(BaseModel):
    id: str
    requirement_id: Optional[str] = None
    decision: str = ""
    description: str
    category: RequirementCategory
    risk_level: RiskLevel = RiskLevel.MEDIUM
    priority: PriorityLevel = PriorityLevel.IMPORTANT
    blocks: List[str] = Field(default_factory=list)
    source: str = "missing from message"
    is_critical: bool = False
    status: str = "open"  # open | resolved
    suggested_clarification: str = ""
    resolution_answer: Optional[str] = None


class QuestionItem(BaseModel):
    id: str
    requirement_id: Optional[str] = None
    debt_id: Optional[str] = None
    question: str
    category: RequirementCategory
    priority: PriorityLevel = PriorityLevel.IMPORTANT
    blocks: List[str] = Field(default_factory=list)
    reason: str = ""
    status: str = "open"  # open | sent | answered | removed
    client_response: Optional[str] = None
    order_index: Optional[int] = None
