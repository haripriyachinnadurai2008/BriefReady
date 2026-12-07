"""Single source of truth for Safe-to-Start Gate pillars, weights, critical items, and thresholds."""

from dataclasses import dataclass
from typing import Dict, List


@dataclass(frozen=True)
class PillarDefinition:
    key: str
    label: str
    weight: float
    categories: List[str]


PILLARS: List[PillarDefinition] = [
    PillarDefinition(
        key="scope_deliverables",
        label="Scope and Deliverables",
        weight=30.0,
        categories=[
            "Project Overview",
            "Deliverables",
            "Scope and Features",
            "Pages/Screens",
        ],
    ),
    PillarDefinition(
        key="deadline_milestones",
        label="Deadline and Milestones",
        weight=25.0,
        categories=["Deadline", "Milestones"],
    ),
    PillarDefinition(
        key="content_assets",
        label="Content and Assets",
        weight=20.0,
        categories=["Content and Assets"],
    ),
    PillarDefinition(
        key="technical_hosting",
        label="Technical and Hosting",
        weight=15.0,
        categories=["Technical Requirements", "Hosting and Deployment"],
    ),
    PillarDefinition(
        key="budget_commercials",
        label="Budget and Commercials",
        weight=10.0,
        categories=["Budget"],
    ),
]

CATEGORY_TO_PILLAR: Dict[str, str] = {
    category: pillar.key
    for pillar in PILLARS
    for category in pillar.categories
}

CRITICAL_SLOTS: Dict[str, str] = {
    "core_deliverable": "Core Deliverable",
    "target_deadline": "Deadline",
    "budget": "Budget",
}

RED_SCORE_THRESHOLD: float = 45.0
GREEN_SCORE_THRESHOLD: float = 80.0

VERDICT_HEADLINES: Dict[str, str] = {
    "RED": "Do not quote or build; send Blocking questions",
    "AMBER": "Clarify before locking scope",
    "GREEN": "Proceed to scope sign-off",
}
