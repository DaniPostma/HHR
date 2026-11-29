"""Async stdio JSON-RPC client connecting `gui/` to Node `src/gui-bridge.js`."""

from __future__ import annotations

import json
import os
import queue
import subprocess
import threading
from pathlib import Path


class BridgeClient:
    """Spawns and communicates with `src/gui-bridge.js` over non-blocking NDJSON."""

    def __init__(self, repo_root: Path, cwd: Path, thinking_override: str = "") -> None:
        self.repo_root = repo_root
        self.cwd = cwd
        self.thinking_override = thinking_override
        self.msg_queue: queue.Queue[dict] = queue.Queue()
        self.pending_callbacks: dict[int, callable] = {}
        self.req_seq = 0
        self.proc: subprocess.Popen | None = None

    def start(self) -> None:
        bridge_path = self.repo_root / "src" / "gui-bridge.js"
        env = os.environ.copy()
        if self.thinking_override:
            env["HHR_THINKING_LEVEL"] = self.thinking_override
        self.proc = subprocess.Popen(
            ["node", str(bridge_path)],
            cwd=str(self.cwd),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
            env=env,
        )
        threading.Thread(target=self._read_stdout, daemon=True).start()

    def _read_stdout(self) -> None:
        assert self.proc is not None and self.proc.stdout is not None
        for line in self.proc.stdout:
            clean = line.strip()
            if not clean:
                continue
            try:
                msg = json.loads(clean)
            except json.JSONDecodeError:
                continue
            self.msg_queue.put(msg)

    def send(self, payload: dict, callback=None) -> int:
        self.req_seq += 1
        req_id = self.req_seq
        payload["id"] = req_id
        if callback is not None:
            self.pending_callbacks[req_id] = callback
        if self.proc is not None and self.proc.poll() is None and self.proc.stdin is not None:
            self.proc.stdin.write(json.dumps(payload) + "\n")
            self.proc.stdin.flush()
        return req_id

    def drain(self) -> list[dict]:
        items: list[dict] = []
        try:
            while True:
                items.append(self.msg_queue.get_nowait())
        except queue.Empty:
            pass
        return items

    def pop_callback(self, req_id: int | None):
        if req_id is not None and req_id in self.pending_callbacks:
            return self.pending_callbacks.pop(req_id)
        return None

    def stop(self) -> None:
        try:
            if self.proc is not None and self.proc.poll() is None:
                self.proc.terminate()
        except Exception:
            pass
