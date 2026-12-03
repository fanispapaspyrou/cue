from __future__ import annotations

import plistlib
import subprocess
from collections.abc import Sequence
from pathlib import Path

import pytest

from cue.schedule import (
    AGENT_LABEL,
    ScheduleError,
    build_plist,
    install_schedule,
    schedule_status,
    uninstall_schedule,
)


def _ok(stdout: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=[], returncode=0, stdout=stdout, stderr="")


def _fail(stderr: str = "boom") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=[], returncode=1, stdout="", stderr=stderr)


def test_build_plist_has_interval_logs_and_no_secrets(tmp_path: Path) -> None:
    plist = build_plist(
        every_minutes=60,
        data_dir=tmp_path / "data",
        env_file=tmp_path / ".env",
        workdir=tmp_path,
        notify=True,
        max_cost=0.50,
        cmd=["/usr/local/bin/cue"],
    )
    assert plist["Label"] == AGENT_LABEL
    assert plist["StartInterval"] == 3600
    assert plist["RunAtLoad"] is True
    assert plist["StandardOutPath"].endswith("data/logs/check.log")
    assert plist["StandardErrorPath"].endswith("data/logs/check.log")
    assert "--notify" in plist["ProgramArguments"]
    assert "MOODLE_TOKEN" not in plist["EnvironmentVariables"]
    assert "ANTHROPIC_API_KEY" not in plist["EnvironmentVariables"]

    with pytest.raises(ScheduleError, match="at least 1"):
        build_plist(
            every_minutes=0, data_dir=tmp_path, env_file=tmp_path / ".env", workdir=tmp_path
        )


def test_install_status_and_uninstall_launchd_agent(tmp_path: Path) -> None:
    plist_path = tmp_path / "LaunchAgents" / f"{AGENT_LABEL}.plist"
    calls: list[list[str]] = []

    def runner(args: Sequence[str]) -> subprocess.CompletedProcess[str]:
        calls.append(list(args))
        if args[:2] == ["launchctl", "list"]:
            return _ok(f"-\t0\t{AGENT_LABEL}\n")
        return _ok()

    written, log_path = install_schedule(
        every_minutes=30,
        data_dir=tmp_path / "data",
        env_file=tmp_path / ".env",
        workdir=tmp_path,
        plist_path=plist_path,
        runner=runner,
        platform="darwin",
    )
    assert written == plist_path and plist_path.is_file()
    assert log_path.parent.is_dir()
    loaded = plistlib.loads(plist_path.read_bytes())
    assert loaded["StartInterval"] == 1800
    assert any(c[:2] == ["launchctl", "bootstrap"] for c in calls)

    st = schedule_status(plist_path=plist_path, runner=runner, platform="darwin")
    assert st.installed and st.loaded and st.interval_minutes == 30

    assert uninstall_schedule(plist_path=plist_path, runner=runner, platform="darwin") is True
    assert not plist_path.exists()
    assert any(c[:2] == ["launchctl", "bootout"] for c in calls)
    assert uninstall_schedule(plist_path=plist_path, runner=runner, platform="darwin") is False


def test_schedule_errors_on_non_macos_and_bootstrap_failure(tmp_path: Path) -> None:
    with pytest.raises(ScheduleError, match="macOS launchd"):
        install_schedule(
            every_minutes=60,
            data_dir=tmp_path / "data",
            env_file=tmp_path / ".env",
            plist_path=tmp_path / "a.plist",
            runner=lambda _a: _ok(),
            platform="linux",
        )

    def fail_bootstrap(args: Sequence[str]) -> subprocess.CompletedProcess[str]:
        return _fail("permission denied") if args[1] == "bootstrap" else _ok()

    with pytest.raises(ScheduleError, match="launchctl bootstrap failed"):
        install_schedule(
            every_minutes=60,
            data_dir=tmp_path / "data",
            env_file=tmp_path / ".env",
            plist_path=tmp_path / "a.plist",
            runner=fail_bootstrap,
            platform="darwin",
        )
