"""Version History manager: appends immutable snapshots on any requirement or brief change."""

import copy
import uuid
from sqlalchemy.orm import Session

from app.models.project import Project, ProjectVersion


def record_project_version(
    db: Session,
    project: Project,
    change_summary: str,
    change_reason: str = "Project update",
) -> ProjectVersion:
    """Create a new immutable version snapshot without ever overwriting prior versions."""
    next_number = (len(project.versions) + 1) if project.versions else 1
    # Query count directly in case relationship isn't loaded
    existing_count = (
        db.query(ProjectVersion)
        .filter(ProjectVersion.project_id == project.id)
        .count()
    )
    next_number = existing_count + 1

    snapshot = {
        "name": project.name,
        "category": project.category,
        "readiness_score": project.readiness_score,
        "readiness_verdict": project.readiness_verdict,
        "readiness_data": copy.deepcopy(project.readiness_data),
        "requirements": copy.deepcopy(project.requirements),
        "ai_suggestions": copy.deepcopy(project.ai_suggestions),
        "unverified_assumptions": copy.deepcopy(project.unverified_assumptions),
        "debt_items": copy.deepcopy(project.debt_items),
        "questions": copy.deepcopy(project.questions),
        "brief": copy.deepcopy(project.brief),
    }

    version = ProjectVersion(
        id=str(uuid.uuid4()),
        project_id=project.id,
        version_number=next_number,
        change_summary=change_summary[:500],
        change_reason=change_reason[:500],
        snapshot=snapshot,
    )
    db.add(version)
    return version
