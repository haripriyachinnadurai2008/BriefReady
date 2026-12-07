"""Canonical website/app checklist slots whose absent items become Missing."""

from dataclasses import dataclass
from typing import List

from app.schemas.requirement import PriorityLevel, RequirementCategory, RiskLevel


@dataclass(frozen=True)
class ChecklistSlot:
    slot_key: str
    category: RequirementCategory
    title: str
    default_missing_statement: str
    is_critical: bool
    priority: PriorityLevel
    risk_level: RiskLevel
    blocks: List[str]


WEBSITE_APP_CHECKLIST: List[ChecklistSlot] = [
    ChecklistSlot(
        slot_key="core_deliverable",
        category=RequirementCategory.DELIVERABLES,
        title="Core Deliverable Type",
        default_missing_statement="Target product/deliverable (website, web app, or mobile app) has not been specified.",
        is_critical=True,
        priority=PriorityLevel.BLOCKING,
        risk_level=RiskLevel.HIGH,
        blocks=["Quote", "Architecture", "Scope"],
    ),
    ChecklistSlot(
        slot_key="project_overview",
        category=RequirementCategory.PROJECT_OVERVIEW,
        title="Business & Brand Context",
        default_missing_statement="Business domain, target audience, or primary objective is missing.",
        is_critical=False,
        priority=PriorityLevel.IMPORTANT,
        risk_level=RiskLevel.MEDIUM,
        blocks=["Messaging", "Scope"],
    ),
    ChecklistSlot(
        slot_key="core_features",
        category=RequirementCategory.SCOPE_FEATURES,
        title="Core Functional Features",
        default_missing_statement="Core user flows and functional features have not been defined.",
        is_critical=False,
        priority=PriorityLevel.BLOCKING,
        risk_level=RiskLevel.HIGH,
        blocks=["Estimate", "Architecture"],
    ),
    ChecklistSlot(
        slot_key="design_direction",
        category=RequirementCategory.PAGES_SCREENS,
        title="Design Style & Pages/Screens",
        default_missing_statement="Visual design direction, reference sites, or required pages/screens are missing.",
        is_critical=False,
        priority=PriorityLevel.IMPORTANT,
        risk_level=RiskLevel.MEDIUM,
        blocks=["UI Design", "Wireframes"],
    ),
    ChecklistSlot(
        slot_key="target_deadline",
        category=RequirementCategory.DEADLINE,
        title="Launch Deadline & Schedule",
        default_missing_statement="Target launch date or delivery timeline has not been provided.",
        is_critical=True,
        priority=PriorityLevel.BLOCKING,
        risk_level=RiskLevel.HIGH,
        blocks=["Schedule", "Resource Plan"],
    ),
    ChecklistSlot(
        slot_key="content_assets",
        category=RequirementCategory.CONTENT_ASSETS,
        title="Content, Product Catalog & Assets",
        default_missing_statement="Product/page count, copywriting, images, and asset ownership are missing.",
        is_critical=False,
        priority=PriorityLevel.BLOCKING,
        risk_level=RiskLevel.HIGH,
        blocks=["Design Layout", "Data Entry", "Schedule"],
    ),
    ChecklistSlot(
        slot_key="technical_requirements",
        category=RequirementCategory.TECHNICAL_REQUIREMENTS,
        title="Technical & Payment/API Integrations",
        default_missing_statement="Required third-party integrations, APIs, or technical constraints are missing.",
        is_critical=False,
        priority=PriorityLevel.IMPORTANT,
        risk_level=RiskLevel.MEDIUM,
        blocks=["Checkout", "Integrations"],
    ),
    ChecklistSlot(
        slot_key="hosting_deployment",
        category=RequirementCategory.HOSTING_DEPLOYMENT,
        title="Hosting, Domain & Deployment",
        default_missing_statement="Hosting provider, domain ownership, and deployment environment are not specified.",
        is_critical=False,
        priority=PriorityLevel.IMPORTANT,
        risk_level=RiskLevel.LOW,
        blocks=["Deployment", "Go-Live"],
    ),
    ChecklistSlot(
        slot_key="budget",
        category=RequirementCategory.BUDGET,
        title="Project Budget & Commercials",
        default_missing_statement="Project budget range or commercial ceiling has not been stated.",
        is_critical=True,
        priority=PriorityLevel.BLOCKING,
        risk_level=RiskLevel.HIGH,
        blocks=["Quote", "Scope Tier"],
    ),
]
