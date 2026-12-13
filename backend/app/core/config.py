from functools import lru_cache
import os
from pathlib import Path
from typing import List, Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[2]
ROOT_ENV = BASE_DIR.parent / ".env"
LOCAL_ENV = BASE_DIR / ".env"


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    APP_NAME: str = "BriefReady API"
    APP_VERSION: str = "1.0.0"

    LLM_PROVIDER: str = "groq"
    GROQ_API_KEY: str = ""
    GROQ_MODEL: str = "openai/gpt-oss-120b"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"
    LLM_PRIMARY: str = "groq"
    LLM_SECONDARY: str = "gemini"
    REQUIRE_DUAL_FOR_CONFIRMED: bool = False
    SIMULATE_PROVIDER_DOWN: str = ""  # "" | "groq" | "gemini"

    DATABASE_URL: str = "sqlite:///./briefready.db"
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173"
    MAX_MESSAGE_CHARS: int = 20000
    JWT_SECRET: str = "briefready-local-dev-secret-change-me"
    ENABLE_DEMO_AUTH: Optional[bool] = None

    model_config = SettingsConfigDict(
        env_file=[str(ROOT_ENV), str(LOCAL_ENV)],
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def is_vercel(self) -> bool:
        return bool((os.environ.get("VERCEL") or "").strip())

    @property
    def demo_auth_enabled(self) -> bool:
        # Never allow demo credentials/login on Vercel deployments
        if self.is_vercel:
            return False
        if self.ENABLE_DEMO_AUTH is not None:
            return bool(self.ENABLE_DEMO_AUTH)
        return True

    def require_jwt_secret_bytes(self) -> bytes:
        insecure_defaults = {
            "",
            "briefready-local-dev-secret-change-me",
            "change-me",
            "replace-with-a-long-random-secret",
        }
        raw = (self.JWT_SECRET or "").strip()
        if self.is_vercel:
            if raw in insecure_defaults or len(raw) < 32:
                raise RuntimeError(
                    "Security configuration error: JWT_SECRET must be set to a strong >=32-character secret on Vercel."
                )
        elif not raw:
            raw = "briefready-local-dev-secret-change-me"
        return raw.encode("utf-8")

    @property
    def cors_origins_list(self) -> List[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def is_groq_configured(self) -> bool:
        return bool(self.GROQ_API_KEY and self.GROQ_API_KEY.strip())

    @property
    def is_gemini_configured(self) -> bool:
        return bool(self.GEMINI_API_KEY and self.GEMINI_API_KEY.strip())


@lru_cache
def get_settings() -> Settings:
    return Settings()
