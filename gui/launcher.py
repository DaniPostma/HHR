#!/usr/bin/env python3
"""Entry launcher for `hhr --gui` (pulls modular UI from `gui/`)."""

from __future__ import annotations

import argparse
import json
import os
import sys
import tkinter as tk
from pathlib import Path


def _ensure_repo_on_syspath(repo_root: Path) -> None:
    root_str = str(repo_root)
    if root_str not in sys.path:
        sys.path.insert(0, root_str)


def run_selftest(repo_root: Path) -> int:
    _ensure_repo_on_syspath(repo_root)
    from gui.theme import THEME  # noqa: WPS433

    bridge = repo_root / "src" / "gui-bridge.js"
    assert bridge.is_file(), f"gui-bridge.js missing at {bridge}"
    assert tk.TkVersion >= 8.5
    assert "deepthink_bg" in THEME and "think_accent" in THEME
    print(
        json.dumps(
            {
                "ok": True,
                "tkVersion": tk.TkVersion,
                "style": "deepseek-claude-zai",
                "guiDir": str(repo_root / "gui"),
                "bridge": str(bridge),
            }
        )
    )
    return 0


def launch_desktop(repo_root: Path, cwd: Path, model: str = "", thinking: str = "", compact: bool = False) -> int:
    _ensure_repo_on_syspath(repo_root)
    from gui.app import HhrDesktopApp  # noqa: WPS433

    if not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        sys.stderr.write("hhr --gui: no DISPLAY or WAYLAND_DISPLAY found; run inside a graphical desktop session.\n")
        return 1

    root = tk.Tk()
    HhrDesktopApp(
        root,
        repo_root=repo_root,
        cwd=cwd,
        model=model,
        thinking=thinking,
        compact=compact,
    )
    root.mainloop()
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="HHR AI Desktop GUI Launcher (`gui/` modules)")
    ap.add_argument("action", nargs="?", default="launcher", help="Optional gui module action (launcher|compact|selftest)")
    ap.add_argument("--repo-root", default=str(Path(__file__).resolve().parents[1]))
    ap.add_argument("--cwd", default=os.getcwd())
    ap.add_argument("--model", default="")
    ap.add_argument("--thinking", default="")
    ap.add_argument("--compact", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args(argv)

    repo_root = Path(args.repo_root).resolve()
    action = str(args.action or "launcher").lower()

    if args.selftest or action == "selftest":
        return run_selftest(repo_root)

    return launch_desktop(
        repo_root=repo_root,
        cwd=Path(args.cwd).resolve(),
        model=args.model,
        thinking=args.thinking,
        compact=bool(args.compact or action == "compact"),
    )


if __name__ == "__main__":
    raise SystemExit(main())
