from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field

from app.schemas.requirement import (
    DebtItem,
    PriorityLevel,
    ProvenanceType,
    QuestionItem,
    RequirementCategory,
    RequirementRecord,
    RiskLevel,
    SemanticStatus,
    SuggestionRecord,
    UnverifiedAssumptionRecord,
)


class CleanedMessagePart(BaseModel):
    message_id: str
    sender: Optional[str] = None
    timestamp: Optional[str] = None
    raw_timestamp: Optional[str] = None
    timestamp_note: Optional[str] = None
    order_index: int = 0
    reply_to: Optional[str] = None
    source_type: str = "plain"
    is_system: bool = False
    sender_role: Optional[str] = None  # client | builder | other | ignore | None
    attachments: List[str] = Field(default_factory=list)
    raw_text: str
    cleaned_text: str


class PillarScore(BaseModel):
    key: str
    label: str
    weight: float
    value: float
    weighted_score: float
    confirmed_count: int
    unclear_count: int
    missing_count: int
    pending_count: int
    item_ids: List[str] = Field(default_factory=list)


class ReadinessResult(BaseModel):
    overall_score: float
    verdict: str  # RED | AMBER | GREEN
    verdict_headline: str
    pillars: List[PillarScore]
    missing_critical_items: List[str] = Field(default_factory=list)
    open_contradictions: List[str] = Field(default_factory=list)
    reasons: List[str] = Field(default_factory=list)
    next_actions: List[str] = Field(default_factory=list)


class AnalyzeRequest(BaseModel):
    message: str = Field(..., min_length=1)
    category: str = "Website"
    project_id: Optional[str] = None


class VerifyClaimRequest(BaseModel):
    claim_title: str = Field(..., min_length=1)
    claim_statement: str = Field(..., min_length=1)
    evidence_quote: str = ""
    source_text: str = Field(..., min_length=1)
    category: RequirementCategory = RequirementCategory.SCOPE_FEATURES


class VerifyClaimResponse(BaseModel):
    substring_verified: bool
    char_span: Optional[List[int]] = None
    normalized_quote: str = ""
    semantic_verified: SemanticStatus
    verification_reason: str
    allowed_status: str  # confirmed | pending_review | unclear | demoted_to_suggestion
    demote_to_suggestion: bool = False


class QuestionsRequest(BaseModel):
    project_id: Optional[str] = None
    requirements: List[RequirementRecord] = Field(default_factory=list)
    debt_items: List[DebtItem] = Field(default_factory=list)
    existing_questions: List[QuestionItem] = Field(default_factory=list)


class AnalysisModeInfo(BaseModel):
    mode: str  # ai | rule_based | sample_data
    notice: str
    groq_configured: bool
    model_name: str
    mode_badge: Optional[str] = None
    simulate_provider_down: str = ""
    require_dual_for_confirmed: bool = False
    providers: List[Dict[str, Any]] = Field(default_factory=list)
    demo_auth_enabled: bool = True
    ephemeral_sqlite: bool = False
    storage_warning: Optional[str] = None


class DemoAnalyzeRequest(BaseModel):
    message: str = Field(..., min_length=1)
    category: str = "Website"
    preset_id: Optional[str] = None
    participant_roles: Optional[Dict[str, str]] = None


class DemoReplyRequest(BaseModel):
    base_message: str = Field(..., min_length=1)
    replies: List[str] = Field(default_factory=list)
    category: str = "Website"
    preset_id: Optional[str] = None


class RejectedClaimInfo(BaseModel):
    title: str
    statement: str
    category: str
    reason: str
    stage_failed: str  # quote_check | meaning_check | vague_wording | non_client_speaker
    evidence_quote: str = ""
    source_sender: Optional[str] = None
    source_timestamp: Optional[str] = None
    previous_value: Optional[str] = None
    previous_quote: Optional[str] = None


class PipelineStats(BaseModel):
    claims_proposed_by_ai: int = 0
    passed_quote_check: int = 0
    supported_by_meaning_check: int = 0
    sent_to_review: int = 0
    demoted_to_suggestion: int = 0
    builder_proposed_count: int = 0
    disagreements: int = 0
    single_model_checks: int = 0
    chunked: bool = False
    chunk_count: int = 1
    chunk_notice: str = ""
    rejected_claims: List[RejectedClaimInfo] = Field(default_factory=list)


class CriticalItemStatus(BaseModel):
    key: str
    label: str
    confirmed: bool
    status: str


class PathToGreenStep(BaseModel):
    requirement_id: str
    question_id: Optional[str] = None
    category: str
    title: str
    question: str
    current_status: str
    priority: str
    points_gain: float
    unlocks_critical: Optional[str] = None
    blocks: List[str] = Field(default_factory=list)


class PathToGreenResult(BaseModel):
    current_score: float
    current_verdict: str
    target_score: float = 80.0
    points_needed_for_80: float = 0.0
    critical_checklist: List[CriticalItemStatus] = Field(default_factory=list)
    steps: List[PathToGreenStep] = Field(default_factory=list)


class DemoResponse(BaseModel):
    mode: str
    mode_notice: str
    cleaned_messages: List[CleanedMessagePart]
    requirements: List[RequirementRecord]
    ai_suggestions: List[SuggestionRecord]
    unverified_assumptions: List[UnverifiedAssumptionRecord]
    debt_items: List[DebtItem]
    questions: List[QuestionItem]
    readiness: ReadinessResult
    previous_readiness: Optional[ReadinessResult] = None
    diff_items: List[Dict] = Field(default_factory=list)
    sources: Dict[str, str] = Field(default_factory=dict)
    pipeline_stats: Optional[PipelineStats] = None
    path_to_green: Optional[PathToGreenResult] = None
