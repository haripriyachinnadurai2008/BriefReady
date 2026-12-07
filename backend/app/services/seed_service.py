"""Seed demonstration user, migrate unowned legacy projects, and seed sample apparel brief."""

import uuid
from typing import Optional, Tuple
from sqlalchemy.orm import Session

from app.core.auth import hash_password
from app.models.project import ActivityLog, ClientReply, Project, User
from app.schemas.reply import ReplyDiffItem
from app.services.activity_service import create_activity
from app.services.brief_builder import build_brief_document
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE, EXAMPLE_REPLY_1
from app.services.pipeline import run_analysis_pipeline
from app.services.reply_merger import finalize_reply_merge, preview_reply_merge
from app.services.version_manager import record_project_version

DEMO_USER_EMAIL = "demo@briefready.app"
DEMO_USER_PASSWORD = "Demo@1234"


def ensure_demo_user(db: Session) -> User:
    """Create or fetch the demonstration account (demo@briefready.app / Demo@1234)."""
    demo_user = db.query(User).filter(User.email == DEMO_USER_EMAIL).first()
    if not demo_user:
        demo_user = User(
            id=str(uuid.uuid4()),
            name="Demo User",
            email=DEMO_USER_EMAIL,
            password_hash=hash_password(DEMO_USER_PASSWORD),
            role="Freelancer",
        )
        db.add(demo_user)
        db.flush()

    # Migrate any legacy unowned projects & activity logs to demo user
    unowned_projects = db.query(Project).filter(Project.user_id.is_(None)).all()
    if unowned_projects:
        for p in unowned_projects:
            p.user_id = demo_user.id
        db.query(ActivityLog).filter(ActivityLog.user_id.is_(None)).update(
            {ActivityLog.user_id: demo_user.id}
        )
    db.commit()
    db.refresh(demo_user)
    return demo_user


def seed_sample_project_if_empty(db: Session, owner_user_id: Optional[str] = None) -> Optional[Project]:
    """Create the clothing-store sample project (v1 + Reply 1 -> v2) when the owner has no projects."""
    if owner_user_id:
        existing = (
            db.query(Project)
            .filter(Project.user_id == owner_user_id)
            .order_by(Project.updated_at.desc())
            .first()
        )
        if existing:
            return None
    elif db.query(Project).count() > 0:
        return None

    res = run_analysis_pipeline(
        raw_message=EXAMPLE_ECOMMERCE_MESSAGE,
        category="Website",
        allow_sample_mode_label=True,
    )
    project_id = str(uuid.uuid4())
    brief_v1 = build_brief_document(
        project_name="Clothing Brand Storefront",
        category="Website",
        requirements=res.requirements,
        suggestions=res.ai_suggestions,
        questions=res.questions,
    )
    project = Project(
        id=project_id,
        user_id=owner_user_id,
        name="Clothing Brand Storefront",
        client_name="Riya Kapoor",
        category="Website",
        raw_message=EXAMPLE_ECOMMERCE_MESSAGE,
        cleaned_messages=[m.model_dump(mode="json") for m in res.cleaned_messages],
        requirements=[r.model_dump(mode="json") for r in res.requirements],
        ai_suggestions=[s.model_dump(mode="json") for s in res.ai_suggestions],
        unverified_assumptions=[u.model_dump(mode="json") for u in res.unverified_assumptions],
        debt_items=[d.model_dump(mode="json") for d in res.debt_items],
        questions=[q.model_dump(mode="json") for q in res.questions],
        brief=brief_v1,
        readiness_score=res.readiness.overall_score,
        readiness_verdict=res.readiness.verdict,
        readiness_data=res.readiness.model_dump(mode="json"),
        analysis_mode=res.mode,
        mode_notice=res.mode_notice,
        pipeline_stats=res.pipeline_stats.model_dump(mode="json"),
    )
    db.add(project)
    db.flush()

    record_project_version(
        db=db,
        project=project,
        change_summary="Initial brief analysis (Sample Clothing Store)",
        change_reason="Auto-seeded sample project",
    )
    act1 = create_activity(
        db,
        event_type="project_created",
        message=f"Created brief '{project.name}' ({project.readiness_verdict}, {int(project.readiness_score)}/100)",
        project_id=project.id,
        project_name=project.name,
    )
    act1.user_id = owner_user_id

    # Merge Reply 1 as v2 so Timeline / Readiness sparkline (40 -> 77.5) / Debt & Questions show realistic progress
    preview = preview_reply_merge(
        existing_requirements=res.requirements,
        existing_debt_items=project.debt_items,
        reply_text=EXAMPLE_REPLY_1,
        reply_number=1,
        category="Website",
    )
    diff_items = [ReplyDiffItem(**d) for d in preview["diff_items"]]
    accepted = [d.diff_id for d in diff_items if not d.is_contradiction]
    choices = {d.diff_id: "apply" for d in diff_items}

    merged = finalize_reply_merge(
        project_name=project.name,
        category=project.category,
        existing_requirements=res.requirements,
        existing_suggestions=res.ai_suggestions,
        existing_questions=res.questions,
        existing_brief=project.brief or {},
        diff_items=diff_items,
        accepted_diff_ids=accepted,
        resolution_choices=choices,
        existing_debt_items=project.debt_items,
    )

    cleaned_msgs = list(project.cleaned_messages)
    cleaned_msgs.append(
        {
            "message_id": preview["source_message_id"],
            "sender": "Client Reply",
            "timestamp": None,
            "raw_text": EXAMPLE_REPLY_1,
            "cleaned_text": preview["cleaned_reply"],
        }
    )
    db.add(
        ClientReply(
            id=str(uuid.uuid4()),
            project_id=project.id,
            message_id=preview["source_message_id"],
            raw_text=EXAMPLE_REPLY_1,
            cleaned_text=preview["cleaned_reply"],
            applied=True,
            diff_summary={
                "accepted_diff_ids": accepted,
                "resolution_choices": choices,
                "diff_items": preview["diff_items"],
            },
        )
    )
    project.cleaned_messages = cleaned_msgs
    project.requirements = merged["requirements"]
    project.debt_items = merged["debt_items"]
    project.questions = merged["questions"]
    project.readiness_data = merged["readiness"]
    project.readiness_score = merged["readiness"]["overall_score"]
    project.readiness_verdict = merged["readiness"]["verdict"]
    project.brief = merged["brief"]

    record_project_version(
        db=db,
        project=project,
        change_summary=f"Reply 1 merged: +{len(accepted)} confirmed",
        change_reason="Sample Reply 1 merged on seed",
    )
    act2 = create_activity(
        db,
        event_type="reply_merged",
        message=f"Reply merged into {project.name} v2 (77.5/100 AMBER)",
        project_id=project.id,
        project_name=project.name,
    )
    act2.user_id = owner_user_id
    db.commit()
    db.refresh(project)
    return project


def seed_demo_user_and_sample_project(db: Session) -> Tuple[User, Project]:
    """Ensure demo user exists, legacy projects are migrated, and demo sample project exists."""
    demo_user = ensure_demo_user(db)
    sample = seed_sample_project_if_empty(db, owner_user_id=demo_user.id)
    if not sample:
        sample = (
            db.query(Project)
            .filter(Project.user_id == demo_user.id)
            .order_by(Project.updated_at.desc())
            .first()
        )
    return demo_user, sample
