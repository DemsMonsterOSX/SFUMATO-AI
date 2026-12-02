from app.cti.virustotal import VirusTotal, object_id

vt = VirusTotal({"virustotal_api_key": None})


def _raw(**stats):
    return {"data": {"attributes": {"last_analysis_stats": stats, "last_analysis_date": 1_700_000_000}}}


def test_verdict_follows_the_engine_counts():
    assert vt.parse("ipv4", "1.2.3.4", _raw(malicious=12, harmless=60))["verdict"] == "malicious"
    assert vt.parse("ipv4", "1.2.3.4", _raw(malicious=1, harmless=60))["verdict"] == "suspicious"
    assert vt.parse("ipv4", "1.2.3.4", _raw(harmless=70))["verdict"] == "unknown"


def test_unknown_indicator_and_url_identifier():
    assert vt.parse("domain", "x.test", {"error": {"code": "NotFoundError"}})["status"] == "no_results"
    assert "=" not in object_id("url", "http://x.test/a")
    assert not vt.configured()
