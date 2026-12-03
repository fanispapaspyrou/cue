"""Load settings from the environment and a local .env file."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path


class ConfigError(Exception):
    """Missing or invalid configuration."""


@dataclass(frozen=True)
class Config:
    moodle_url: str
    moodle_token: str
    data_dir: Path
    anthropic_api_key: str = ""
    supabase_url: str = ""
    supabase_secret_key: str = ""

    def __repr__(self) -> str:  # never show tokens or keys
        return f"Config(moodle_url={self.moodle_url!r}, data_dir={self.data_dir!r})"


@dataclass(frozen=True)
class SupabaseConfig:
    url: str
    secret_key: str = ""
    publishable_key: str = ""

    def __repr__(self) -> str:  # never show keys
        return f"SupabaseConfig(url={self.url!r})"


def parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip().removeprefix("export ").strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    return values


def read_env_files(env_file: Path) -> dict[str, str]:
    """Read `env_file`. A `.env` inside `backend/` also inherits the repo root `.env` (where the
    README puts the keys), relative or absolute, so `cue check` under launchd finds them too."""
    path = env_file.resolve()
    if path.name == ".env" and path.parent.name == "backend":
        merged = parse_env_file(path.parent.parent / ".env")
        merged.update(parse_env_file(path))
        return merged
    return parse_env_file(path)


def _validate_supabase_url(raw: str) -> str:
    url = raw.strip().rstrip("/")
    if not url:
        return ""
    if not url.startswith(("https://", "http://")):
        raise ConfigError("SUPABASE_URL must start with https://")
    if url.endswith("/rest/v1") or "/rest/v1/" in url:
        raise ConfigError("SUPABASE_URL must be the bare project URL (no /rest/v1)")
    return url


def load_config(env_file: Path = Path(".env"), *, need_moodle_token: bool = True) -> Config:
    """Real environment variables win over values in the .env file.
    `cue extract` works offline on data/, so it does not need the Moodle token."""
    file_values = read_env_files(env_file)

    def get(key: str) -> str:
        return os.environ.get(key) or file_values.get(key, "")

    url = get("MOODLE_URL").rstrip("/")
    token = get("MOODLE_TOKEN")
    required = [("MOODLE_URL", url)] + ([("MOODLE_TOKEN", token)] if need_moodle_token else [])
    missing = [k for k, v in required if not v]
    if missing:
        raise ConfigError(
            f"Missing {', '.join(missing)}. Copy .env.example to .env and fill it in."
        )
    if not url.startswith(("https://", "http://")):
        raise ConfigError("MOODLE_URL must start with https://")
    data_dir = Path(get("CUE_DATA_DIR") or "data")
    return Config(
        moodle_url=url,
        moodle_token=token,
        data_dir=data_dir,
        anthropic_api_key=get("ANTHROPIC_API_KEY"),
        # Validated only by load_supabase_config: a bad value must not stop fetch or check.
        supabase_url=get("SUPABASE_URL").strip().rstrip("/"),
        supabase_secret_key=get("SUPABASE_SECRET_KEY"),
    )


def load_supabase_config(
    env_file: Path = Path(".env"),
    *,
    need_secret: bool = True,
    need_publishable: bool = False,
    env: Mapping[str, str] | None = None,
) -> SupabaseConfig:
    """Load Supabase URL and key from environment / .env without requiring Moodle settings."""
    source = env if env is not None else os.environ
    file_values = {} if env is not None else read_env_files(env_file)

    def get(key: str) -> str:
        return source.get(key) or file_values.get(key, "")

    raw_url = get("SUPABASE_URL").strip()
    secret = get("SUPABASE_SECRET_KEY").strip()
    publishable = get("SUPABASE_PUBLISHABLE_KEY").strip()
    required: list[tuple[str, str]] = [("SUPABASE_URL", raw_url)]
    if need_secret:
        required.append(("SUPABASE_SECRET_KEY", secret))
    if need_publishable:
        required.append(("SUPABASE_PUBLISHABLE_KEY", publishable))
    missing = [k for k, v in required if not v]
    if missing:
        raise ConfigError(
            f"Missing {', '.join(missing)}. Copy .env.example to .env and fill it in."
        )
    return SupabaseConfig(
        url=_validate_supabase_url(raw_url),
        secret_key=secret,
        publishable_key=publishable,
    )


def optional_moodle_token(env_file: Path = Path(".env")) -> str:
    """Best-effort MOODLE_TOKEN lookup so publish can scrub it without requiring it."""
    file_values = read_env_files(env_file)
    return os.environ.get("MOODLE_TOKEN") or file_values.get("MOODLE_TOKEN", "")
