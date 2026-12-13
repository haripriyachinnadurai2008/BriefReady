"""Stateless demo presets and exact-match checker."""

from typing import Dict, List, Optional

EXAMPLE_ECOMMERCE_MESSAGE = (
    "Hi, we need a modern e-commerce website for our clothing brand with online payment options "
    "and order tracking. Make it attractive and complete it quickly within a reasonable budget."
)

EXAMPLE_REPLY_1 = (
    "Launch by 15 January, budget Rs 60,000, about 80 products, we will send photos and descriptions, use Razorpay."
)

EXAMPLE_REPLY_2 = "We like these two reference sites for the design."

DEMO_PRESETS: List[Dict] = [
    {
        "id": "clothing-ecommerce",
        "label": "Clothing Brand E-Commerce (Default)",
        "category": "Website",
        "message": EXAMPLE_ECOMMERCE_MESSAGE,
        "simulated_replies": [
            {"id": "reply-1", "label": "Simulate Reply 1 (Timeline, Budget, Content, Razorpay)", "text": EXAMPLE_REPLY_1},
            {"id": "reply-2", "label": "Simulate Reply 2 (Design References)", "text": EXAMPLE_REPLY_2},
        ],
    },
    {
        "id": "clinic-booking-app",
        "label": "Dental Clinic Appointment Portal",
        "category": "Web app",
        "message": (
            "Hello, we run a dental clinic and need a user-friendly booking portal where patients can schedule appointments "
            "and receive WhatsApp notifications. We want it live asap with a flexible budget, and we don't need online payment."
        ),
        "simulated_replies": [
            {
                "id": "reply-1",
                "label": "Simulate Reply 1 (Concrete Schedule & Budget)",
                "text": "Launch by 20 February, budget Rs 45,000, about 12 pages and doctor profiles, we will send photos and descriptions, host on Vercel.",
            },
        ],
    },
    {
        "id": "saas-analytics-dashboard",
        "label": "B2B SaaS Analytics Web App",
        "category": "Web app",
        "message": (
            "We need a clean SaaS dashboard for logistics teams with user dashboard and role-based access. "
            "Deploy on AWS within 8 weeks, budget USD 8,000. We have Figma mockups ready."
        ),
        "simulated_replies": [
            {
                "id": "reply-1",
                "label": "Simulate Reply 1 (Content & Stripe)",
                "text": "About 15 screens, client will provide copy and brand assets, use Stripe for billing.",
            },
        ],
    },
    {
        "id": "bm10-budget-revision",
        "label": "Real Estate Portal — Budget Revision (BM-10)",
        "category": "Web app",
        "message": (
            "[12/06/26, 11:00 AM] Neha: Building a web portal for property listings with search and filters. "
            "Budget Rs 80,000.\n"
            "[12/06/26, 11:20 AM] Neha: Sorry, finance revised it — budget is Rs 45,000 max."
        ),
        "simulated_replies": [],
    },
    {
        "id": "wa-builder-unanswered",
        "label": "WhatsApp: Builder Proposes Login Page (Client Silent)",
        "category": "Website",
        "source_type": "whatsapp",
        "participant_roles": {"Aarav (Freelancer)": "builder", "Meera": "client"},
        "message": (
            "[14/06/26, 10:00 AM] Meera: Hi Aarav, we need an online store for handmade candles with about 30 products.\n"
            "[14/06/26, 10:02 AM] Aarav (Freelancer): Sounds good! Should we also add a login page and customer accounts?\n"
            "[14/06/26, 10:08 AM] Meera: Target launch is 20 February and our budget is Rs 40,000."
        ),
        "simulated_replies": [],
    },
    {
        "id": "wa-builder-affirmed",
        "label": "WhatsApp: Builder Proposes Login Page (Client Agrees Briefly)",
        "category": "Website",
        "source_type": "whatsapp",
        "participant_roles": {"Aarav (Freelancer)": "builder", "Meera": "client"},
        "message": (
            "[14/06/26, 10:00 AM] Meera: We need an online store for handmade candles with 30 products, launch 20 February, budget Rs 40,000.\n"
            "[14/06/26, 10:02 AM] Aarav (Freelancer): We can include a login page for repeat buyers.\n"
            "[14/06/26, 10:03 AM] Meera: yeah exactly"
        ),
        "simulated_replies": [],
    },
]


def is_exact_preset_text(message: str) -> Optional[Dict]:
    """Return the matching preset ONLY if the normalized whitespace text matches a preset exactly."""
    normalized = message.strip()
    for preset in DEMO_PRESETS:
        if normalized == preset["message"].strip():
            return preset
    return None
