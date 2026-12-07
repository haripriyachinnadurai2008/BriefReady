"""Dashboard summary endpoint (counts, readiness distribution, and recent activity)."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.database.session import get_db
from app.models.project import ActivityLog, Project, ProjectVersion, User
from app.schemas.project import ActivityLogItem, DashboardSummaryResponse, ReadinessDistribution

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])


@router.get("/summary", response_model=DashboardSummaryResponse)
def get_dashboard_summary(
    limit: int = Query(default=15, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return aggregate project counts, RED/AMBER/GREEN distribution, and recent activity feed for the current user."""
    projects = db.query(Project).filter(Project.user_id == current_user.id).all()
    total = len(projects)
    proj_ids = [p.id for p in projects]

    red_count = sum(1 for p in projects if (p.readiness_verdict or "RED") == "RED")
    amber_count = sum(1 for p in projects if p.readiness_verdict == "AMBER")
    green_count = sum(1 for p in projects if p.readiness_verdict == "GREEN")

    if proj_ids:
        activities = (
            db.query(ActivityLog)
            .filter(or_(ActivityLog.user_id == current_user.id, ActivityLog.project_id.in_(proj_ids)))
            .order_by(ActivityLog.created_at.desc())
            .limit(limit)
            .all()
        )
    else:
        activities = (
            db.query(ActivityLog)
            .filter(ActivityLog.user_id == current_user.id)
            .order_by(ActivityLog.created_at.desc())
            .limit(limit)
            .all()
        )

    recent_items = [
        ActivityLogItem(
            id=a.id,
            project_id=a.project_id,
            project_name=a.project_name,
            event_type=a.event_type,
            message=a.message,
            created_at=a.created_at,
        )
        for a in activities
    ]

    # Legacy fallback for databases populated before activity_logs existed
    if not recent_items and projects:
        proj_names = {p.id: p.name for p in projects}
        versions = (
            db.query(ProjectVersion)
            .filter(ProjectVersion.project_id.in_(proj_ids))
            .order_by(ProjectVersion.created_at.desc())
            .limit(limit)
            .all()
        )
        recent_items = [
            ActivityLogItem(
                id=v.id,
                project_id=v.project_id,
                project_name=proj_names.get(v.project_id, ""),
                event_type="version_recorded",
                message=f"{v.change_summary} — {proj_names.get(v.project_id, 'Project')} v{v.version_number}",
                created_at=v.created_at,
            )
            for v in versions
        ]

    return DashboardSummaryResponse(
        total_projects=total,
        awaiting_clarification=red_count + amber_count,
        ready_to_start=green_count,
        distribution=ReadinessDistribution(
            RED=red_count,
            AMBER=amber_count,
            GREEN=green_count,
        ),
        recent_activity=recent_items,
    )
