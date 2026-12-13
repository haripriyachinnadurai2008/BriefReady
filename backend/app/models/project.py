from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, JSON, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database.session import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(500), nullable=False)
    role: Mapped[str] = mapped_column(String(64), default="Freelancer")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    projects: Mapped[list["Project"]] = relationship(
        "Project", back_populates="owner", cascade="all, delete-orphan"
    )


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    client_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    category: Mapped[str] = mapped_column(String(64), default="Website")
    raw_message: Mapped[str] = mapped_column(Text, nullable=False)
    cleaned_messages: Mapped[list] = mapped_column(JSON, default=list)

    # Active structured project state
    requirements: Mapped[list] = mapped_column(JSON, default=list)
    ai_suggestions: Mapped[list] = mapped_column(JSON, default=list)
    unverified_assumptions: Mapped[list] = mapped_column(JSON, default=list)
    debt_items: Mapped[list] = mapped_column(JSON, default=list)
    questions: Mapped[list] = mapped_column(JSON, default=list)
    brief: Mapped[dict] = mapped_column(JSON, default=dict)

    # Readiness snapshot
    readiness_score: Mapped[float] = mapped_column(Float, default=0.0)
    readiness_verdict: Mapped[str] = mapped_column(String(16), default="RED")
    readiness_data: Mapped[dict] = mapped_column(JSON, default=dict)

    # Analysis mode metadata ("ai" | "rule_based" | "sample_data")
    analysis_mode: Mapped[str] = mapped_column(String(32), default="rule_based")
    mode_notice: Mapped[str] = mapped_column(String(255), default="AI unavailable, rule-based results only")

    # Pending reply merge preview (if any)
    pending_merge: Mapped[dict | None] = mapped_column(JSON, nullable=True)

    # Trust Layer pipeline stats
    pipeline_stats: Mapped[dict] = mapped_column(JSON, default=dict)

    # Assumption Firewall approval history (includes undo snapshots)
    firewall_history: Mapped[list] = mapped_column(JSON, default=list)

    # Speaker-aware import metadata & participant roles
    participant_roles: Mapped[dict] = mapped_column(JSON, default=dict)
    import_metadata: Mapped[dict] = mapped_column(JSON, default=dict)

    # Acceptance Criteria & Immutable Client Sign-Off Packs (Improvement 2)
    acceptance_criteria: Mapped[list] = mapped_column(JSON, default=list)
    signoff_packs: Mapped[list] = mapped_column(JSON, default=list)
    pack_outdated: Mapped[bool] = mapped_column(Boolean, default=False)

    # Persistent Cross-Model Verification & Human Review Audit Trail
    audit_log: Mapped[list] = mapped_column(JSON, default=list)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    owner: Mapped["User | None"] = relationship("User", back_populates="projects")

    versions: Mapped[list["ProjectVersion"]] = relationship(
        "ProjectVersion", back_populates="project", cascade="all, delete-orphan", order_by="ProjectVersion.version_number.asc()"
    )
    replies: Mapped[list["ClientReply"]] = relationship(
        "ClientReply", back_populates="project", cascade="all, delete-orphan", order_by="ClientReply.created_at.asc()"
    )
    client_links: Mapped[list["ClientLink"]] = relationship(
        "ClientLink", back_populates="project", cascade="all, delete-orphan", order_by="ClientLink.created_at.desc()"
    )


class ProjectVersion(Base):
    __tablename__ = "project_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    change_summary: Mapped[str] = mapped_column(String(500), nullable=False)
    change_reason: Mapped[str] = mapped_column(String(500), default="Project update")
    snapshot: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    project: Mapped["Project"] = relationship("Project", back_populates="versions")


class ClientReply(Base):
    __tablename__ = "client_replies"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[str] = mapped_column(String(64), nullable=False)
    raw_text: Mapped[str] = mapped_column(Text, nullable=False)
    cleaned_text: Mapped[str] = mapped_column(Text, nullable=False)
    applied: Mapped[bool] = mapped_column(Boolean, default=False)
    diff_summary: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    project: Mapped["Project"] = relationship("Project", back_populates="replies")


class ClientLink(Base):
    __tablename__ = "client_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    token: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    revoked: Mapped[bool] = mapped_column(Boolean, default=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    project: Mapped["Project"] = relationship("Project", back_populates="client_links")


class ActivityLog(Base):
    __tablename__ = "activity_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    project_id: Mapped[str | None] = mapped_column(String(36), index=True, nullable=True)
    project_name: Mapped[str] = mapped_column(String(200), default="")
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    message: Mapped[str] = mapped_column(String(500), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class BriefShareLink(Base):
    __tablename__ = "brief_share_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(36), ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    token: Mapped[str] = mapped_column(String(128), unique=True, index=True, nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, default=1)
    options_json: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(32), default="awaiting")  # awaiting | confirmed | change_requested
    client_name: Mapped[str] = mapped_column(String(200), default="")
    comment: Mapped[str] = mapped_column(Text, default="")
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AppSettings(Base):
    __tablename__ = "app_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default="default")
    profile_name: Mapped[str] = mapped_column(String(200), default="")
    profile_role: Mapped[str] = mapped_column(String(64), default="Freelancer")
    default_domain: Mapped[str] = mapped_column(String(32), default="Website")

    theme: Mapped[str] = mapped_column(String(32), default="dark")
    accent_color: Mapped[str] = mapped_column(String(32), default="blue")
    density: Mapped[str] = mapped_column(String(32), default="comfortable")

    analysis_mode_pref: Mapped[str] = mapped_column(String(32), default="ai")
    groq_model: Mapped[str] = mapped_column(String(120), default="openai/gpt-oss-120b")
    groq_api_key: Mapped[str] = mapped_column(Text, default="")

    larger_text: Mapped[bool] = mapped_column(Boolean, default=False)
    reduced_motion: Mapped[bool] = mapped_column(Boolean, default=False)
    high_contrast: Mapped[bool] = mapped_column(Boolean, default=False)
    always_show_status_text: Mapped[bool] = mapped_column(Boolean, default=True)

    auto_redact_pii: Mapped[bool] = mapped_column(Boolean, default=True)

    custom_weights_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    pillar_weights: Mapped[dict] = mapped_column(JSON, default=dict)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
