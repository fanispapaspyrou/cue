"""Load settings from the environment and a local .env file."""

from __future__ import annotations

import os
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

    def __repr__(self) -> str:  # never show the token
        return f"Config(moodle_url={self.moodle_url!r}, data_dir={self.data_dir!r})"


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


def load_config(env_file: Path = Path(".env"), *, need_moodle_token: bool = True) -> Config:
    """Real environment variables win over values in the .env file.
    `cue extract` works offline on data/, so it does not need the Moodle token."""
    file_values = parse_env_file(env_file)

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
    )
