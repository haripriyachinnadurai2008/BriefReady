import os
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def resolve_database_url(database_url: str | None = None) -> str:
    url = database_url or get_settings().DATABASE_URL
    # Vercel serverless filesystem is read-only outside /tmp
    if os.environ.get("VERCEL") and url.startswith("sqlite:///./"):
        return "sqlite:////tmp/briefready.db"
    return url


def create_db_engine(database_url: str | None = None):
    url = resolve_database_url(database_url)
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
    return create_engine(url, connect_args=connect_args, future=True)


engine = create_db_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
