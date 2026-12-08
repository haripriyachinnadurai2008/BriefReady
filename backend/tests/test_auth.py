"""Authentication, password security, rate limiting, and per-user data isolation tests."""

import time
from app.core.auth import decode_access_token
from app.services.demo_presets import EXAMPLE_ECOMMERCE_MESSAGE


def test_signup_validation_and_duplicate_email(anon_client):
    # Weak password (missing digit) -> 422
    weak = anon_client.post(
        "/api/auth/signup",
        json={
            "name": "Alice Dev",
            "email": "alice@example.com",
            "password": "OnlyLettersPassword",
            "role": "Freelancer",
        },
    )
    assert weak.status_code == 422

    # Valid signup -> 201 and never exposes password_hash
    ok = anon_client.post(
        "/api/auth/signup",
        json={
            "name": "  Alice Dev  ",
            "email": "ALICE@Example.com",
            "password": "Password123",
            "role": "Agency",
        },
    )
    assert ok.status_code == 201, ok.text
    data = ok.json()
    assert data["token_type"] == "bearer"
    assert data["access_token"]
    assert data["user"]["email"] == "alice@example.com"
    assert data["user"]["name"] == "Alice Dev"
    assert data["user"]["role"] == "Agency"
    assert "password" not in data["user"]
    assert "password_hash" not in data["user"]

    # Duplicate email (case-insensitive) -> 409
    dup = anon_client.post(
        "/api/auth/signup",
        json={
            "name": "Alice Two",
            "email": "alice@example.com",
            "password": "Password123",
            "role": "Freelancer",
        },
    )
    assert dup.status_code == 409


def test_login_generic_error_remember_me_and_rate_limit(anon_client):
    anon_client.post(
        "/api/auth/signup",
        json={
            "name": "Bob",
            "email": "bob@example.com",
            "password": "BobPassword1",
            "role": "Student team",
        },
    )

    # Wrong password -> generic 401
    bad = anon_client.post(
        "/api/auth/login",
        json={"email": "bob@example.com", "password": "WrongPassword1"},
    )
    assert bad.status_code == 401
    assert bad.json()["detail"] == "Invalid email or password"

    # Non-existent email -> identical generic 401
    missing = anon_client.post(
        "/api/auth/login",
        json={"email": "nobody@example.com", "password": "WrongPassword1"},
    )
    assert missing.status_code == 401
    assert missing.json()["detail"] == "Invalid email or password"

    # Successful login (default 24h vs remember_me 7d)
    ok_short = anon_client.post(
        "/api/auth/login",
        json={"email": "bob@example.com", "password": "BobPassword1", "remember_me": False},
    )
    assert ok_short.status_code == 200
    assert ok_short.json()["expires_in_seconds"] == 24 * 3600

    ok_long = anon_client.post(
        "/api/auth/login",
        json={"email": "bob@example.com", "password": "BobPassword1", "remember_me": True},
    )
    assert ok_long.status_code == 200
    assert ok_long.json()["expires_in_seconds"] == 7 * 24 * 3600
    claims = decode_access_token(ok_long.json()["access_token"])
    assert claims["exp"] - int(time.time()) > 6 * 24 * 3600

    # Rate limit: 5 failed attempts in window -> 6th blocked with 429
    for _ in range(5):
        r = anon_client.post(
            "/api/auth/login",
            json={"email": "rate@example.com", "password": "BadPassword1"},
        )
        assert r.status_code == 401

    blocked = anon_client.post(
        "/api/auth/login",
        json={"email": "rate@example.com", "password": "BadPassword1"},
    )
    assert blocked.status_code == 429


def test_me_profile_password_update_and_demo_login(anon_client):
    # Unauthenticated /me and /projects must return 401
    assert anon_client.get("/api/auth/me").status_code == 401
    assert anon_client.get("/api/projects").status_code == 401
    assert anon_client.get("/api/dashboard/summary").status_code == 401

    reg = anon_client.post(
        "/api/auth/signup",
        json={
            "name": "Carol",
            "email": "carol@example.com",
            "password": "CarolPass1",
            "role": "Freelancer",
        },
    ).json()
    headers = {"Authorization": f"Bearer {reg['access_token']}"}

    me = anon_client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["email"] == "carol@example.com"

    # Profile update
    prof = anon_client.put(
        "/api/auth/profile",
        json={"name": "Carol Updated", "role": "Agency"},
        headers=headers,
    )
    assert prof.status_code == 200
    assert prof.json()["name"] == "Carol Updated"
    assert prof.json()["role"] == "Agency"

    # Change password: wrong current fails, right current succeeds
    bad_pw = anon_client.put(
        "/api/auth/password",
        json={"current_password": "Wrong123", "new_password": "NewCarolPass2"},
        headers=headers,
    )
    assert bad_pw.status_code == 400

    ok_pw = anon_client.put(
        "/api/auth/password",
        json={"current_password": "CarolPass1", "new_password": "NewCarolPass2"},
        headers=headers,
    )
    assert ok_pw.status_code == 200

    assert (
        anon_client.post(
            "/api/auth/login",
            json={"email": "carol@example.com", "password": "CarolPass1"},
        ).status_code
        == 401
    )
    assert (
        anon_client.post(
            "/api/auth/login",
            json={"email": "carol@example.com", "password": "NewCarolPass2"},
        ).status_code
        == 200
    )

    # Demo login provisions demo@briefready.app and seeded clothing-store project
    demo = anon_client.post("/api/auth/demo-login")
    assert demo.status_code == 200
    demo_data = demo.json()
    assert demo_data["user"]["email"] == "demo@briefready.app"
    assert demo_data["demo_project_id"]
    demo_headers = {"Authorization": f"Bearer {demo_data['access_token']}"}
    demo_projects = anon_client.get("/api/projects", headers=demo_headers).json()
    assert any(p["id"] == demo_data["demo_project_id"] for p in demo_projects)

    # Seeded demo user must also accept standard /api/auth/login with Demo@1234
    std_demo = anon_client.post(
        "/api/auth/login",
        json={"email": "demo@briefready.app", "password": "Demo@1234"},
    )
    assert std_demo.status_code == 200
    assert std_demo.json()["user"]["email"] == "demo@briefready.app"


def test_cross_user_project_and_data_isolation(anon_client):
    u1 = anon_client.post(
        "/api/auth/signup",
        json={"name": "User One", "email": "u1@example.com", "password": "Password1", "role": "Freelancer"},
    ).json()
    u2 = anon_client.post(
        "/api/auth/signup",
        json={"name": "User Two", "email": "u2@example.com", "password": "Password1", "role": "Freelancer"},
    ).json()
    h1 = {"Authorization": f"Bearer {u1['access_token']}"}
    h2 = {"Authorization": f"Bearer {u2['access_token']}"}

    created = anon_client.post(
        "/api/projects",
        json={
            "name": "User One Secret Brief",
            "category": "Website",
            "raw_message": EXAMPLE_ECOMMERCE_MESSAGE,
        },
        headers=h1,
    )
    assert created.status_code == 201
    pid = created.json()["id"]

    # User Two cannot list, view, mutate, score, export, or delete User One's project
    assert anon_client.get("/api/projects", headers=h2).json() == []
    assert anon_client.get("/api/briefs", headers=h2).json()["briefs"] == []
    assert anon_client.get("/api/dashboard/summary", headers=h2).json()["total_projects"] == 0

    assert anon_client.get(f"/api/projects/{pid}", headers=h2).status_code == 404
    assert anon_client.patch(f"/api/projects/{pid}", json={"name": "Hacked"}, headers=h2).status_code == 404
    assert anon_client.delete(f"/api/projects/{pid}", headers=h2).status_code == 404
    assert anon_client.get(f"/api/projects/{pid}/debt", headers=h2).status_code == 404
    assert anon_client.get(f"/api/projects/{pid}/questions", headers=h2).status_code == 404
    assert anon_client.get(f"/api/projects/{pid}/readiness", headers=h2).status_code == 404
    assert anon_client.post(f"/api/projects/{pid}/export/preview", json={}, headers=h2).status_code == 404


def test_vercel_serverless_db_url_and_entrypoint(monkeypatch):
    from pathlib import Path
    import importlib
    import sys
    from app.database.session import resolve_database_url

    monkeypatch.setenv("VERCEL", "1")
    assert resolve_database_url("sqlite:///./briefready.db") == "sqlite:////tmp/briefready.db"
    assert resolve_database_url("postgresql://user:pass@host/db") == "postgresql://user:pass@host/db"

    repo_root = str(Path(__file__).resolve().parents[2])
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)
    vercel_mod = importlib.import_module("api.index")
    assert hasattr(vercel_mod, "app")
