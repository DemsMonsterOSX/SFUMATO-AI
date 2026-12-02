"""VirusTotal adapter — public API v3 object lookups (IP address, domain, URL, file hash).

API: GET https://www.virustotal.com/api/v3/{ip_addresses|domains|urls|files}/{id}
Header: x-apikey (personal key; the free tier is rate limited and not meant for commercial use).
Only lookups are done: nothing is ever submitted or uploaded to VirusTotal.
"""
from __future__ import annotations

import base64
from datetime import datetime, timezone
from typing import Any

import httpx

from app.cti.base import CTIProvider, ProviderError, freshness

VT_BASE = "https://www.virustotal.com/api/v3"
KIND = {"ipv4": "ip_addresses", "ipv6": "ip_addresses", "domain": "domains", "url": "urls",
        "md5": "files", "sha1": "files", "sha256": "files"}
GUI = {"ip_addresses": "ip-address", "domains": "domain", "urls": "url", "files": "file"}


def object_id(itype: str, value: str) -> str:
    if itype == "url":  # VirusTotal identifies a URL by its unpadded url-safe base64
        return base64.urlsafe_b64encode(value.encode()).decode().rstrip("=")
    return value


class VirusTotal(CTIProvider):
    key = "virustotal"
    name = "VirusTotal"
    homepage = "https://www.virustotal.com"
    supports = set(KIND)
    credential_names = ("virustotal_api_key",)

    def config_hint(self) -> str:
        return "Set VIRUSTOTAL_API_KEY (personal key from your VirusTotal account)."

    async def fetch_raw(self, client: httpx.AsyncClient, itype: str, value: str) -> tuple[Any, int]:
        url = f"{VT_BASE}/{KIND[itype]}/{object_id(itype, value)}"
        resp = await client.get(url, headers={"x-apikey": self.credentials["virustotal_api_key"]})
        if resp.status_code == 404:
            return {"error": {"code": "NotFoundError"}}, 404
        self.check_http(resp)
        return resp.json(), resp.status_code

    def parse(self, itype: str, value: str, raw: Any) -> dict:
        if not isinstance(raw, dict):
            raise ProviderError("error", "Unexpected VirusTotal response")
        if (raw.get("error") or {}).get("code") == "NotFoundError":
            return {"status": "no_results", "verdict": "not_found", "summary": "VirusTotal does not know this indicator"}
        attr = (raw.get("data") or {}).get("attributes")
        if not isinstance(attr, dict):
            raise ProviderError("error", "Unexpected VirusTotal response")
        stats = attr.get("last_analysis_stats") or {}
        bad, doubt = int(stats.get("malicious") or 0), int(stats.get("suspicious") or 0)
        total = sum(int(v or 0) for v in stats.values())
        verdict = "malicious" if bad >= 3 else "suspicious" if bad + doubt >= 1 else "unknown"
        label = ((attr.get("popular_threat_classification") or {}).get("suggested_threat_label"))
        seen = attr.get("last_analysis_date")
        last = datetime.fromtimestamp(seen, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S") if isinstance(seen, (int, float)) else None
        return {
            "status": "ok", "verdict": verdict, "threat_type": "multi_engine_scan", "malware": [label] if label else [],
            "tags": [t for t in attr.get("tags") or [] if t][:25],
            "confidence": min(95, 40 + 5 * bad) if bad else None,
            "references": [f"https://www.virustotal.com/gui/{GUI[KIND[itype]]}/{object_id(itype, value)}"],
            "last_seen": last, "freshness_days": freshness(last),
            "summary": f"{bad} engine(s) flag it as malicious and {doubt} as suspicious, out of {total}",
        }
