from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class BriefSectionItem(BaseModel):
    id: str
    text: str
    status: str  # confirmed | unresolved | suggested | developer_note
    provenance: str
    evidence_quote: str = ""
    source_message_id: Optional[str] = None
    source_sender: Optional[str] = None
    source_timestamp: Optional[str] = None


class BriefSection(BaseModel):
    key: str
    title: str
    summary: str = ""
    items: List[BriefSectionItem] = Field(default_factory=list)


class BriefDocument(BaseModel):
    project_overview: BriefSection
    objectives: BriefSection
    confirmed_scope: BriefSection
    deliverables: BriefSection
    features: BriefSection
    pages_screens: BriefSection
    technical_requirements: BriefSection
    deadline_and_milestones: BriefSection
    budget: BriefSection
    client_responsibilities: BriefSection
    developer_responsibilities: BriefSection
    missing_information: BriefSection
    assumptions: BriefSection
    acceptance_criteria: BriefSection
    open_questions: BriefSection


class ProjectCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    raw_message: str = Field(..., min_length=1)
    category: str = "Website"
    client_name: Optional[str] = Field(default=None, max_length=200)
    parsed_messages: Optional[List[Dict[str, Any]]] = None
    participant_roles: Optional[Dict[str, str]] = None
    date_preference: Optional[str] = None
    import_metadata: Optional[Dict[str, Any]] = None


class ParticipantRolesUpdateRequest(BaseModel):
    participant_roles: Dict[str, str] = Field(..., min_length=1)


class ProjectUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    client_name: Optional[str] = Field(default=None, max_length=200)
    category: Optional[str] = None
    requirements: Optional[List[Dict[str, Any]]] = None
    ai_suggestions: Optional[List[Dict[str, Any]]] = None
    unverified_assumptions: Optional[List[Dict[str, Any]]] = None
    debt_items: Optional[List[Dict[str, Any]]] = None
    questions: Optional[List[Dict[str, Any]]] = None
    brief: Optional[Dict[str, Any]] = None
    change_summary: Optional[str] = None
    change_reason: Optional[str] = None


class ProjectApproveRequest(BaseModel):
    action: str  # approve_requirement | reject_requirement | edit_requirement | add_requirement | add_to_debt | approve_suggestion | reject_suggestion | edit_suggestion | suggestion_to_question | resolve_assumption | reject_assumption
    target_id: Optional[str] = None
    payload: Dict[str, Any] = Field(default_factory=dict)
    reason: str = "Human review decision"


class ProjectSummary(BaseModel):
    id: str
    name: str
    client_name: str = "Local client"
    category: str
    readiness_score: float
    readiness_verdict: str
    unresolved_count: int
    open_blockers_count: int = 0
    analysis_mode: str
    mode_notice: str
    created_at: datetime
    updated_at: datetime


class ProjectVersionResponse(BaseModel):
    id: str
    version_number: int
    change_summary: str
    change_reason: str
    snapshot: Dict[str, Any]
    created_at: datetime


class ProjectDetail(BaseModel):
    id: str
    name: str
    client_name: Optional[str] = None
    category: str
    raw_message: str
    cleaned_messages: List[Dict[str, Any]]
    requirements: List[Dict[str, Any]]
    ai_suggestions: List[Dict[str, Any]]
    unverified_assumptions: List[Dict[str, Any]]
    debt_items: List[Dict[str, Any]]
    questions: List[Dict[str, Any]]
    brief: Dict[str, Any]
    readiness_score: float
    readiness_verdict: str
    readiness_data: Dict[str, Any]
    analysis_mode: str
    mode_notice: str
    pending_merge: Optional[Dict[str, Any]] = None
    pipeline_stats: Optional[Dict[str, Any]] = None
    path_to_green: Optional[Dict[str, Any]] = None
    firewall_history: List[Dict[str, Any]] = Field(default_factory=list)
    participant_roles: Dict[str, str] = Field(default_factory=dict)
    participants: List[Dict[str, Any]] = Field(default_factory=list)
    import_metadata: Dict[str, Any] = Field(default_factory=dict)
    acceptance_criteria: List[Dict[str, Any]] = Field(default_factory=list)
    signoff_packs: List[Dict[str, Any]] = Field(default_factory=list)
    pack_outdated: bool = False
    audit_log: List[Dict[str, Any]] = Field(default_factory=list)
    replies: List[Dict[str, Any]] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class ReadinessDistribution(BaseModel):
    RED: int = 0
    AMBER: int = 0
    GREEN: int = 0


class ActivityLogItem(BaseModel):
    id: str
    project_id: Optional[str] = None
    project_name: str = ""
    event_type: str
    message: str
    created_at: datetime


class DashboardSummaryResponse(BaseModel):
    total_projects: int = 0
    awaiting_clarification: int = 0
    ready_to_start: int = 0
    distribution: ReadinessDistribution = Field(default_factory=ReadinessDistribution)
    recent_activity: List[ActivityLogItem] = Field(default_factory=list)
