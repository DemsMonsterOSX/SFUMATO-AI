"""Live data of the Meraki MV cameras, read from the SFUMATO MQTT broker.

The cameras publish to /merakimv/<serial>/<kind>. A background thread runs `mosquitto_sub` (local listener, no extra Python
dependency) and keeps the latest values per camera in memory. When a camera counts at least one person, a SFUMATO incident is
raised (at most one per camera every COOLDOWN seconds). Active only if MQTT_SUB_PASSWORD is set."""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import threading
import time

log = logging.getLogger(__name__)
COOLDOWN = 600
STATE: dict[str, dict] = {}
_META = {"connected": False, "messages": 0}
_last_alert: dict[str, float] = {}
_started = False


def parse(topic: str, payload: str) -> tuple[str, dict] | None:
    """Return (serial, update) for one camera message, or None if it is not one we use."""
    parts = topic.strip("/").split("/")
    if len(parts) < 3 or parts[0] != "merakimv":
        return None
    serial, kind = parts[1], parts[2]
    try:
        d = json.loads(payload)
    except ValueError:
        return None
    if not isinstance(d, dict):
        return None
    if kind == "light" and "lux" in d:
        return serial, {"lux": d["lux"]}
    if kind == "audio_analytics" and "audioLevel" in d:
        return serial, {"audio_db": d["audioLevel"]}
    if kind == "raw_detections":
        return serial, {"objects": len(d.get("objects") or [])}
    if kind == "0" and isinstance(d.get("counts"), dict):  # zone 0 = whole image
        return serial, {"persons": int(d["counts"].get("person", 0))}
    return None


def should_alert(serial: str, update: dict, now: float) -> bool:
    if update.get("persons", 0) < 1 or now - _last_alert.get(serial, 0) < COOLDOWN:
        return False
    _last_alert[serial] = now
    return True


def handle(topic: str, payload: str) -> None:
    got = parse(topic, payload)
    if not got:
        return
    serial, update = got
    now = time.time()
    s = STATE.setdefault(serial, {})
    s.update(update, at=now)
    _META["messages"] += 1
    if os.environ.get("PHYSICAL_AUTO_INCIDENT", "1") == "1" and should_alert(serial, update, now):
        try:
            from app.services import physical
            r = physical.ingest_event(serial, "person", f"{update['persons']} person(s) counted by camera {serial} (MQTT).")
            s["last_incident"] = r["incident_id"]
        except KeyError:
            pass  # camera that is not in the registry
        except Exception:
            log.exception("could not raise the camera incident")


def snapshot_of(serial: str) -> dict | None:
    s = STATE.get(serial)
    return None if not s else {**{k: v for k, v in s.items() if k != "at"}, "age_s": round(time.time() - s["at"], 1)}


def meta() -> dict:
    return dict(_META)


def _run(password: str) -> None:
    cmd = ["mosquitto_sub", "-h", "127.0.0.1", "-p", "1883", "-u", "sfumato", "-P", password, "-t", "/merakimv/#", "-F", "%j"]
    while True:
        try:
            with subprocess.Popen(cmd, stdout=subprocess.PIPE, text=True, encoding="utf-8", errors="replace") as p:
                _META["connected"] = True
                for line in p.stdout:  # one JSON object per message
                    try:
                        m = json.loads(line)
                        body = m.get("payload")
                        handle(m.get("topic", ""), body if isinstance(body, str) else json.dumps(body))
                    except Exception:
                        log.debug("unreadable MQTT message", exc_info=True)
        except Exception:
            log.exception("MQTT subscriber failed")
        _META["connected"] = False
        time.sleep(10)


def start() -> None:
    global _started
    password = os.environ.get("MQTT_SUB_PASSWORD", "").strip()
    if _started or not password or not shutil.which("mosquitto_sub"):
        return
    _started = True
    threading.Thread(target=_run, args=(password,), daemon=True, name="mqtt-feed").start()
