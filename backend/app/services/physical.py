"""Physical intrusion: the Meraki MV cameras of the lab and their link to SFUMATO incidents.

The camera list comes from ml/physical/cameras.json (serial numbers read on the devices). If MERAKI_API_KEY is set, the live
state (claimed or not, network, online status, last seen) is read from the Meraki Dashboard API; otherwise the page says so.
A motion/intrusion event (POST /physical/event) becomes a regular SFUMATO incident, so it goes through triage and SOAR."""
from __future__ import annotations

import json
import os
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from app.core.config import get_settings
from app.schemas.incident import IncidentIn
from app.services import ingestion, mqtt_feed

API = "https://api.meraki.com/api/v1"


def _registry() -> dict:
    p = Path(get_settings().repo_dir) / "ml" / "physical" / "cameras.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {"cameras": []}


def _get(path: str, key: str):
    req = urllib.request.Request(API + path, headers={"X-Cisco-Meraki-API-Key": key, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())


_OV: dict = {}


def overview() -> dict:
    if not _OV or time.time() - _OV["t"] >= 20:  # Meraki API answers are cached, MQTT values are always fresh
        _OV.update(t=time.time(), v=_overview())
    v = _OV["v"]
    return {**v, "mqtt": mqtt_feed.meta(), "cameras": [{**c, "sense": mqtt_feed.snapshot_of(c["serial"])} for c in v["cameras"]]}


def _overview() -> dict:
    reg = _registry()
    key = os.environ.get("MERAKI_API_KEY", "").strip()
    live: dict[str, dict] = {}
    live_note = "Live state not read: MERAKI_API_KEY is not set on the server, so 'claimed' and 'online' are unknown."
    if key:
        try:
            org = reg.get("dashboard_org_id")
            for d in _get(f"/organizations/{org}/devices?perPage=1000", key):
                live[d.get("serial", "")] = d
            st = {s["serial"]: s for s in _get(f"/organizations/{org}/devices/statuses?perPage=1000", key)}
            for s, v in st.items():
                live.setdefault(s, {})["status"] = v.get("status")
            live_note = "Live state read from the Meraki Dashboard API."
        except Exception as e:  # network, key or permission problem: keep the registry
            live_note = f"Meraki API not reachable: {type(e).__name__}"
    cams = []
    for c in reg.get("cameras", []):
        d = live.get(c["serial"])
        cams.append({**c, "claimed_in_org": (d is not None) if key and live else None,
                     "status": (d or {}).get("status"), "network_id": (d or {}).get("networkId"), "lan_ip": (d or {}).get("lanIp")})
    return {"site": reg.get("site"), "address": reg.get("address"), "uplink": reg.get("uplink"), "switch": reg.get("switch"),
            "cameras": cams, "live_note": live_note, "live": bool(live)}


def ingest_event(serial: str, kind: str, note: str | None = None) -> dict:
    cam = next((c for c in _registry().get("cameras", []) if c["serial"] == serial), None)
    if not cam:
        raise KeyError(serial)
    now = datetime.now(timezone.utc)
    inc = IncidentIn.model_validate({
        "incident_id": f"PHYS-{cam['serial']}-{now.strftime('%Y%m%d%H%M%S')}",
        "timestamp": now.isoformat(),
        "source": "meraki-mv",
        "severity": "high",
        "alert": {"name": f"Physical intrusion: {kind} on {cam['name']}", "category": "physical-intrusion",
                  "description": (note or f"{kind} detected by camera {cam['model']} {cam['serial']} ({cam.get('zone', '')}).")},
        "asset": {"hostname": cam["name"], "environment": "physical", "criticality": "high"},
        "metadata": {"tags": ["physical", "camera", cam["model"]], "detection_rule": f"camera-{kind}"},
    })
    row = ingestion.submit(inc, via="physical")
    return {"incident_id": inc.incident_id, "id": getattr(row, "id", None)}


def _post(path: str, key: str, body: dict | None = None):
    req = urllib.request.Request(API + path, data=json.dumps(body or {}).encode(), method="POST",
                                 headers={"X-Cisco-Meraki-API-Key": key, "Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())


_SNAP: dict[str, tuple[float, bytes]] = {}   # serial -> (time, jpeg)
_BUSY: set[str] = set()
_LOCK = threading.Lock()


def _fetch_snapshot(serial: str, key: str) -> bytes:
    url = _post(f"/devices/{serial}/camera/generateSnapshot", key)["url"]
    last: Exception | None = None
    for _ in range(20):  # the image shows up on the cloud storage after about 1 to 6 s: poll quickly
        time.sleep(0.6)
        try:
            with urllib.request.urlopen(url, timeout=10) as r:
                return r.read()
        except Exception as e:
            last = e
    raise RuntimeError(f"snapshot not ready: {last}")


def _refresh(serial: str, key: str) -> None:
    try:
        _SNAP[serial] = (time.time(), _fetch_snapshot(serial, key))
    except Exception:
        pass
    finally:
        with _LOCK:
            _BUSY.discard(serial)


def snapshot(serial: str) -> bytes:
    """Return the last snapshot at once and refresh it in the background (the Meraki cloud needs a few seconds per image).
    Only the very first call of a camera waits for the image. The API key stays on the server."""
    if not any(c["serial"] == serial for c in _registry().get("cameras", [])):
        raise KeyError(serial)
    key = os.environ.get("MERAKI_API_KEY", "").strip()
    if not key:
        raise RuntimeError("MERAKI_API_KEY is not set")
    cached = _SNAP.get(serial)
    if cached is None:
        _SNAP[serial] = (time.time(), _fetch_snapshot(serial, key))
        return _SNAP[serial][1]
    if time.time() - cached[0] > 8:
        with _LOCK:
            start = serial not in _BUSY
            _BUSY.add(serial)
        if start:
            threading.Thread(target=_refresh, args=(serial, key), daemon=True).start()
    return cached[1]


def video_link(serial: str) -> str:
    if not any(c["serial"] == serial for c in _registry().get("cameras", [])):
        raise KeyError(serial)
    key = os.environ.get("MERAKI_API_KEY", "").strip()
    if not key:
        raise RuntimeError("MERAKI_API_KEY is not set")
    return _get(f"/devices/{serial}/camera/videoLink", key)["url"]
