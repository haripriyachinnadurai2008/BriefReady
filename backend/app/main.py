
"""BriefReady FastAPI application entrypoint."""

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text

from app.api.routes_analysis import router as analysis_router
from app.api.routes_auth import router as auth_router
from app.api.routes_client_links import router as client_links_router
from app.api.routes_dashboard import router as dashboard_router
from app.api.routes_debt import router as debt_router
from app.api.routes_demo import router as demo_router
from app.api.routes_evidence import router as evidence_router
from app.api.routes_export import router as export_router
from app.api.routes_projects import router as projects_router
from app.api.routes_questions import router as questions_router
from app.api.routes_readiness import router as readiness_router
from app.api.routes_settings import router as settings_router
from app.api.routes_signoff_pack import router as signoff_pack_router
from app.api.routes_suggestions import router as suggestions_router

from app.core.config import get_settings
from app.core.errors import logger, register_exception_handlers
from app.database.session import Base, SessionLocal, engine

import app.models.project  # noqa: F401
from app.services.seed_service import seed_demo_user_and_sample_project


_db_initialized = False


def ensure_db_initialized() -> None:
    """Create tables, run lightweight column upgrades, and seed demo account once."""
    global _db_initialized

    if _db_initialized:
        return

    Base.metadata.create_all(bind=engine)

    if engine.url.get_backend_name() == "sqlite":
        with engine.begin() as conn:
            cols = [
                row[1]
                for row in conn.execute(
                    text("PRAGMA table_info(projects)")
                ).fetchall()
            ]

            if "pipeline_stats" not in cols:
                conn.execute(
                    text(
                        "ALTER TABLE projects "
                        "ADD COLUMN pipeline_stats JSON DEFAULT '{}'"
                    )
                )

            if "client_name" not in cols:
                conn.execute(
                    text(
                        "ALTER TABLE projects "
                        "ADD COLUMN client_name VARCHAR(200)"
                    )
                )

            if "firewall_history" not in cols:
                conn.execute(
                    text(
                        "ALTER TABLE projects "
                        "ADD COLUMN firewall_history JSON DEFAULT '[]'"
                    )
                )

            if "user_id" not in cols:
                conn.execute(
                    text(
                        "ALTER TABLE projects "
                        "ADD COLUMN user_id VARCHAR(36)"
                    )
                )

            if "participant_roles" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN participant_roles JSON DEFAULT '{}'"))

            if "import_metadata" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN import_metadata JSON DEFAULT '{}'"))

            if "acceptance_criteria" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN acceptance_criteria JSON DEFAULT '[]'"))

            if "signoff_packs" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN signoff_packs JSON DEFAULT '[]'"))

            if "pack_outdated" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN pack_outdated BOOLEAN DEFAULT 0"))

            if "audit_log" not in cols:
                conn.execute(text("ALTER TABLE projects ADD COLUMN audit_log JSON DEFAULT '[]'"))

            act_cols = [
                row[1]
                for row in conn.execute(
                    text("PRAGMA table_info(activity_logs)")
                ).fetchall()
            ]

            if "user_id" not in act_cols:
                conn.execute(
                    text(
                        "ALTER TABLE activity_logs "
                        "ADD COLUMN user_id VARCHAR(36)"
                    )
                )
    elif engine.url.get_backend_name() == "postgresql":
        with engine.begin() as conn:
            for ddl in (
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS pipeline_stats JSON DEFAULT '{}'::json",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_name VARCHAR(200)",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS firewall_history JSON DEFAULT '[]'::json",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS user_id VARCHAR(36)",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS participant_roles JSON DEFAULT '{}'::json",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS import_metadata JSON DEFAULT '{}'::json",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS acceptance_criteria JSON DEFAULT '[]'::json",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS signoff_packs JSON DEFAULT '[]'::json",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS pack_outdated BOOLEAN DEFAULT FALSE",
                "ALTER TABLE projects ADD COLUMN IF NOT EXISTS audit_log JSON DEFAULT '[]'::json",
                "ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS user_id VARCHAR(36)",
            ):
                conn.execute(text(ddl))

    settings = get_settings()
    if "PYTEST_CURRENT_TEST" not in os.environ and settings.demo_auth_enabled:
        seed_db = SessionLocal()
        try:
            seed_demo_user_and_sample_project(seed_db)
        finally:
            seed_db.close()

    _db_initialized = True


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_db_initialized()

    settings = get_settings()
    from app.database.session import get_storage_warning

    storage_warn = get_storage_warning()
    if storage_warn:
        logger.warning(storage_warn)

    if settings.is_vercel:
        settings.require_jwt_secret_bytes()

    if settings.is_groq_configured:
        logger.info(
            "Startup check: GROQ_API_KEY found (model=%s, AI mode enabled).",
            settings.GROQ_MODEL,
        )
    else:
        logger.info(
            "Startup check: GROQ_API_KEY not found "
            "(running in rule-based mode)."
        )

    yield


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title=settings.APP_NAME,
        version=settings.APP_VERSION,
        description=(
            "Turn vague project requests into clear, verified project briefs."
        ),
        lifespan=lifespan,
    )

    # Strict CORS whitelist (no wildcard subdomains with credentials)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def ensure_serverless_db_ready(request, call_next):
        if (
            os.environ.get("VERCEL")
            and "PYTEST_CURRENT_TEST" not in os.environ
        ):
            ensure_db_initialized()

        return await call_next(request)

    register_exception_handlers(app)

    app.include_router(auth_router)
    app.include_router(demo_router)
    app.include_router(analysis_router)
    app.include_router(projects_router)
    app.include_router(debt_router)
    app.include_router(questions_router)
    app.include_router(readiness_router)
    app.include_router(suggestions_router)
    app.include_router(dashboard_router)
    app.include_router(client_links_router)
    app.include_router(evidence_router)
    app.include_router(export_router)
    app.include_router(signoff_pack_router)
    app.include_router(settings_router)

    @app.get("/api/health", tags=["health"])
    def health_check():
        from app.database.session import get_storage_warning

        warn = get_storage_warning()
        return {
            "status": "ok",
            "service": "briefready-api",
            "version": settings.APP_VERSION,
            "ephemeral_sqlite": bool(warn),
            "storage_warning": warn,
        }

    return app


app = create_app()
