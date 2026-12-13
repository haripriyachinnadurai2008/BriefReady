"""Pytest fixtures using an isolated SQLite database per test session."""

import os
import tempfile
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.auth import clear_all_rate_limits
from app.core.config import get_settings
from app.database.session import Base, get_db
from app.main import create_app


@pytest.fixture(autouse=True)
def isolate_groq_env(monkeypatch):
    """Keep unit/regression tests deterministic and offline regardless of local .env GROQ_API_KEY."""
    clear_all_rate_limits()
    monkeypatch.setenv("GROQ_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("SIMULATE_PROVIDER_DOWN", "")
    get_settings.cache_clear()
    yield
    clear_all_rate_limits()
    get_settings.cache_clear()


@pytest.fixture()
def db_session():
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False}, future=True)
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
    Base.metadata.create_all(bind=engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        engine.dispose()
        if os.path.exists(path):
            os.remove(path)


@pytest.fixture()
def anon_client(db_session):
    app = create_app()

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def client(db_session):
    app = create_app()

    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        res = test_client.post(
            "/api/auth/signup",
            json={
                "name": "Test User",
                "email": "test@briefready.app",
                "password": "TestUser123!",
                "role": "Freelancer",
            },
        )
        assert res.status_code == 201, res.text
        data = res.json()
        test_client.headers["Authorization"] = f"Bearer {data['access_token']}"
        test_client.test_user = data["user"]
        yield test_client
