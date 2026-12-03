"""Load agent of the demo "power test", on the load-generator VM (sfumato-lg).

A tiny HTTP service reachable from the project's internal network only. The dashboard asks it to produce a constant rate of flows
into network-flows for a while; the agent runs streaming/scale_auto_test.py and keeps the timeline it prints every 5 seconds.
Every request must carry X-Control-Token. Environment: CONTROL_TOKEN, BOOTSTRAP, LG_DIR (folder with the scripts, venv and replay).
"""
from __future__ import annotations

import hmac
import json
import os
import signal
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ["CONTROL_TOKEN"]
BOOTSTRAP = os.environ["BOOTSTRAP"]
LG = os.environ.get("LG_DIR", os.path.expanduser("~/lg"))
MAX_RATE, MAX_SECONDS = 110_000, 300
LOCK = threading.Lock()
STATE: dict = {"status": "idle", "timeline": [], "rate": 0, "seconds": 0}
PROC: subprocess.Popen | None = None


def _follow(p: subprocess.Popen) -> None:
    last = ""
    for line in p.stdout:
        last = line.strip() or last
        try:
            row = json.loads(line)
        except ValueError:
            continue
        with LOCK:
            if "t" in row:
                STATE["timeline"].append(row)
            elif "sent" in row:
                STATE["summary"] = row
    code = p.wait()
    with LOCK:
        if STATE["status"] == "running":
            STATE["status"] = "done" if code == 0 else "failed"
            if code:
                STATE["error"] = last[-300:]
        STATE["finished_at"] = time.time()


def start(rate: int, seconds: int) -> tuple[int, dict]:
    global PROC
    with LOCK:
        if PROC and PROC.poll() is None:
            return 409, {"detail": "a power test is already running"}
        cmd = [f"{LG}/venv/bin/python", "-u", "scale_auto_test.py", "--bootstrap", BOOTSTRAP, "--parquet", "replay_known.parquet",
               "--rate", str(rate), "--seconds", str(seconds), "--producers", "48", "--drain-max", "60"]
        PROC = subprocess.Popen(cmd, cwd=LG, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, start_new_session=True)
        STATE.clear()
        STATE.update(status="running", timeline=[], rate=rate, seconds=seconds, started_at=time.time())
        threading.Thread(target=_follow, args=(PROC,), daemon=True).start()
    return 202, {"status": "running"}


def stop() -> tuple[int, dict]:
    with LOCK:
        if not PROC or PROC.poll() is not None:
            return 200, {"status": STATE["status"]}
        STATE["status"] = "stopped"
        os.killpg(PROC.pid, signal.SIGTERM)  # the producer processes belong to the same group
    return 200, {"status": "stopped"}


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _allowed(self) -> bool:
        if hmac.compare_digest(self.headers.get("X-Control-Token", ""), TOKEN):
            return True
        self._send(401, {"detail": "bad control token"})
        return False

    def do_GET(self):
        if self._allowed():
            with LOCK:
                body = json.loads(json.dumps(STATE))
            self._send(200, body)

    def do_POST(self):
        if not self._allowed():
            return
        try:
            n = min(int(self.headers.get("Content-Length") or 0), 4096)
            req = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return self._send(400, {"detail": "bad request"})
        if self.path == "/start":
            rate = max(1000, min(MAX_RATE, int(req.get("rate", 60000))))
            seconds = max(30, min(MAX_SECONDS, int(req.get("seconds", 120))))
            return self._send(*start(rate, seconds))
        if self.path == "/stop":
            return self._send(*stop())
        self._send(404, {"detail": "unknown path"})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()
