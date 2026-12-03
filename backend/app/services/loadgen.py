"""Relay between the dashboard and the load agent of the demo power test (deploy/loadgen/agent.py, internal network only)."""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from urllib.parse import urlsplit


def agent_url() -> str:
    """LOAD_AGENT_URL, or the load generator next to the stream controller (same DNS zone, port 8090)."""
    url = os.environ.get("LOAD_AGENT_URL", "").rstrip("/")
    if url:
        return url
    host = urlsplit(os.environ.get("STREAM_CONTROL_URL", "")).hostname or ""
    return f"http://{host.replace('sfumato-kafka-1', 'sfumato-lg', 1)}:8090" if host.startswith("sfumato-kafka-1") else ""


def call(path: str, body: dict | None = None) -> tuple[int, dict]:
    url, token = agent_url(), os.environ.get("STREAM_CONTROL_TOKEN", "")
    if not url or not token:
        return 503, {"detail": "the load agent is not configured on this deployment"}
    req = urllib.request.Request(url + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"X-Control-Token": token, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=6) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read())
        except ValueError:
            return e.code, {"detail": f"load agent error {e.code}"}
    except Exception as e:
        return 503, {"detail": f"load generator not reachable ({type(e).__name__}): start it with scripts/gcp_loadgen.ps1 start"}
