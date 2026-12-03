"""Phase 3: macOS launchd agent for running `cue check` automatically."""

from __future__ import annotations

import os
import plistlib
import subprocess
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cue.check import DEFAULT_MAX_COST

AGENT_LABEL = "gr.aueb.cue.check"

Runner = Callable[[Sequence[str]], subprocess.CompletedProcess[str]]


class ScheduleError(Exception):
    """Installing, inspecting or removing the launchd agent failed."""


@dataclass(frozen=True)
class ScheduleStatus:
    installed: bool
    loaded: bool
    plist_path: Path
    interval_minutes: int | None = None
    log_path: Path | None = None


def default_plist_path() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{AGENT_LABEL}.plist"


def cue_command() -> list[str]:
    """Absolute command to run `cue` without relying on launchd's minimal PATH."""
    candidate = Path(sys.executable).parent / "cue"
    if candidate.is_file():
        return [str(candidate)]
    return [sys.executable, "-m", "cue.cli"]


def _default_run(args: Sequence[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(list(args), check=False, capture_output=True, text=True)


def _require_macos(platform: str) -> None:
    if platform != "darwin":
        raise ScheduleError(
            "cue schedule uses macOS launchd. On Linux/servers, run `cue check` from cron."
        )


def _gui_domain() -> str:
    return f"gui/{os.getuid()}"


def build_plist(
    *,
    every_minutes: int,
    data_dir: Path,
    env_file: Path,
    workdir: Path,
    notify: bool = False,
    publish: bool = False,
    max_cost: float = DEFAULT_MAX_COST,
    cmd: Sequence[str] | None = None,
) -> dict[str, Any]:
    """Build the launchd agent plist dict (contains no secrets; tokens stay in .env)."""
    if every_minutes < 1:
        raise ScheduleError("--every must be at least 1 minute.")
    abs_data = data_dir.resolve()
    abs_env = env_file.resolve()
    abs_work = workdir.resolve()
    log_file = abs_data / "logs" / "check.log"

    program_args = [
        *(list(cmd) if cmd is not None else cue_command()),
        "check",
        "--data-dir",
        str(abs_data),
        "--env-file",
        str(abs_env),
        "--max-cost",
        f"{max_cost:.2f}",
    ]
    if notify:
        program_args.append("--notify")
    if publish:
        program_args.append("--publish")

    return {
        "Label": AGENT_LABEL,
        "ProgramArguments": program_args,
        "WorkingDirectory": str(abs_work),
        "StartInterval": every_minutes * 60,
        "RunAtLoad": True,
        "StandardOutPath": str(log_file),
        "StandardErrorPath": str(log_file),
        "EnvironmentVariables": {
            "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            "HOME": str(Path.home()),
        },
    }


def install_schedule(
    *,
    every_minutes: int = 60,
    data_dir: Path,
    env_file: Path,
    workdir: Path | None = None,
    notify: bool = False,
    publish: bool = False,
    max_cost: float = DEFAULT_MAX_COST,
    plist_path: Path | None = None,
    runner: Runner = _default_run,
    platform: str | None = None,
) -> tuple[Path, Path]:
    """Write and load the launchd agent. Returns (plist_path, log_path)."""
    _require_macos(platform or sys.platform)
    target = plist_path or default_plist_path()
    abs_data = data_dir.resolve()
    logs_dir = abs_data / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)
    target.parent.mkdir(parents=True, exist_ok=True)

    plist = build_plist(
        every_minutes=every_minutes,
        data_dir=abs_data,
        env_file=env_file,
        workdir=workdir or Path.cwd(),
        notify=notify,
        publish=publish,
        max_cost=max_cost,
    )
    tmp = target.with_name(target.name + ".tmp")
    tmp.write_bytes(plistlib.dumps(plist, fmt=plistlib.FMT_XML))
    tmp.replace(target)

    domain = _gui_domain()
    # Unload first if already loaded so re-installing updates cleanly.
    runner(["launchctl", "bootout", f"{domain}/{AGENT_LABEL}"])
    res = runner(["launchctl", "bootstrap", domain, str(target)])
    if res.returncode != 0:
        detail = (res.stderr or res.stdout or "").strip()
        raise ScheduleError(f"launchctl bootstrap failed (exit {res.returncode}): {detail}")
    return target, logs_dir / "check.log"


def uninstall_schedule(
    *,
    plist_path: Path | None = None,
    runner: Runner = _default_run,
    platform: str | None = None,
) -> bool:
    """Unload and delete the launchd agent. Returns True if a plist was removed."""
    _require_macos(platform or sys.platform)
    target = plist_path or default_plist_path()
    domain = _gui_domain()
    runner(["launchctl", "bootout", f"{domain}/{AGENT_LABEL}"])
    existed = target.is_file()
    target.unlink(missing_ok=True)
    return existed


def schedule_status(
    *,
    plist_path: Path | None = None,
    runner: Runner = _default_run,
    platform: str | None = None,
) -> ScheduleStatus:
    """Inspect whether the launchd agent plist exists and is loaded in launchctl."""
    _require_macos(platform or sys.platform)
    target = plist_path or default_plist_path()
    installed = target.is_file()
    interval: int | None = None
    log_path: Path | None = None
    if installed:
        try:
            data = plistlib.loads(target.read_bytes())
            secs = data.get("StartInterval")
            if isinstance(secs, int):
                interval = secs // 60
            out = data.get("StandardOutPath")
            if isinstance(out, str):
                log_path = Path(out)
        except Exception:
            pass
    res = runner(["launchctl", "list"])
    loaded = res.returncode == 0 and any(
        line.split("\t")[-1].strip() == AGENT_LABEL for line in res.stdout.splitlines()
    )
    return ScheduleStatus(
        installed=installed,
        loaded=loaded,
        plist_path=target,
        interval_minutes=interval,
        log_path=log_path,
    )
