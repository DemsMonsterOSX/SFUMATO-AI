"""What SFUMATO plugs into, with an honest status per item.

live        used by this deployment right now
key         the connector is built; it needs a key or a URL to be set
compatible  reachable through a standard interface of the platform (REST ingestion, OpenAI-compatible API), never tested with this product
roadmap     not built
"""
from __future__ import annotations

import os

from app.core.config import get_settings
from app.cti.engine import provider_catalog
from app.services import mqtt_feed


def catalog() -> list[dict]:
    settings = get_settings()
    cti = {p["key"]: p for p in provider_catalog()}

    def item(key, name, group, status, how):
        return {"key": key, "name": name, "group": group, "status": status, "how": how}

    def provider(key, name, how):
        p = cti.get(key, {})
        ready = p.get("configured") and settings.cti_mode == "live"
        note = "" if settings.cti_mode == "live" else " The platform currently runs threat intelligence on recorded demo fixtures."
        return item(key, name, "intel", "live" if ready else "key", how + note)

    return [
        item("gcp", "Google Cloud", "sources", "live", "The platform runs on it: Compute Engine, Cloud Storage, Dataproc, BigQuery, Cloud Run."),
        item("flows", "Network flows (Kafka)", "sources", "live", "Flows enter through Kafka and are scored by the consumer group; Flink applies the per-source rule."),
        item("meraki", "Cisco Meraki cameras", "sources", "live" if mqtt_feed.meta()["connected"] else "key",
             "MV cameras publish over MQTT on TLS; the Dashboard API gives their state and snapshots."),
        item("rest", "REST ingestion API", "sources", "live", "Any tool that can POST a JSON incident can feed the platform."),
        item("aws", "Amazon Web Services", "sources", "compatible", "GuardDuty or CloudTrail findings can be mapped to the REST ingestion API; the adapter is not written."),
        item("azure", "Microsoft Azure", "sources", "compatible", "Defender or Sentinel alerts can be mapped to the REST ingestion API; the adapter is not written."),
        item("qwen", "Qwen on your GPU", "ai", "live" if settings.ollama_url else "key", "Local model served by Ollama: alerts stay in your own cloud project."),
        item("gemini", "Google Gemini", "ai", "compatible", "Through the OpenAI-compatible setting; needs your key."),
        item("foundry", "Azure AI Foundry", "ai", "compatible", "Point the OpenAI-compatible base URL at a Foundry endpoint. Never tested here."),
        item("bedrock", "Amazon Bedrock", "ai", "compatible", "Through Bedrock's OpenAI-compatible endpoint. Never tested here."),
        provider("virustotal", "VirusTotal", "Lookups of IPs, domains, URLs and file hashes (nothing is uploaded). Set VIRUSTOTAL_API_KEY."),
        provider("cisa_kev", "CISA KEV", "Known exploited vulnerabilities catalogue, public."),
        provider("urlhaus", "abuse.ch URLhaus", "Malicious URLs; needs an abuse.ch key."),
        provider("threatfox", "abuse.ch ThreatFox", "Indicators of compromise; needs an abuse.ch key."),
        provider("otx", "AlienVault OTX", "Community threat pulses; needs a free key."),
        provider("opencti", "OpenCTI", "Your own threat intelligence platform; needs its URL and token."),
        item("shuffle", "Shuffle SOAR", "response", "live" if os.environ.get("SHUFFLE_WEBHOOK_URL") else "key", "Each finished investigation is sent to a Shuffle workflow."),
        item("elastic", "Elastic", "response", "live" if os.environ.get("LOGSTASH_URL") else "key", "Application and audit logs are indexed through Logstash."),
        item("easyvista", "EasyVista", "response", "roadmap", "Ticket creation could go through a Shuffle workflow or the EasyVista REST API; nothing is built."),
        item("itsm", "ServiceNow / Jira", "response", "roadmap", "Same path as EasyVista; nothing is built."),
    ]
