import os
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def resolve_database_url(database_url: str | None = None) -> str:
    url = (database_url or get_settings().DATABASE_URL or "").strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://") :]
    # Vercel serverless filesystem is read-only outside /tmp
    if os.environ.get("VERCEL") and url.startswith("sqlite:///./"):
        return "sqlite:////tmp/briefready.db"
    return url


def get_storage_warning(database_url: str | None = None) -> str | None:
    resolved = resolve_database_url(database_url)
    if os.environ.get("VERCEL") and resolved.startswith("sqlite"):
        return (
            "SQLite on Vercel uses ephemeral /tmp storage (/tmp/briefready.db): "
            "all users, projects, and versions will be lost on cold starts or redeployments. "
            "Set a managed PostgreSQL DATABASE_URL for persistent storage."
        )
    return None


def create_db_engine(database_url: str | None = None):
    url = resolve_database_url(database_url)
    is_sqlite = url.startswith("sqlite")
    connect_args = {"check_same_thread": False} if is_sqlite else {}
    kwargs = {"connect_args": connect_args, "future": True}
    if not is_sqlite:
        kwargs["pool_pre_ping"] = True
    return create_engine(url, **kwargs)


engine = create_db_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
