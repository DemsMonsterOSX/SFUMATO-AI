from app.services import mqtt_feed as m


def test_parse_camera_messages():
    assert m.parse("/merakimv/Q2/light", '{"lux": 0.3}') == ("Q2", {"lux": 0.3})
    assert m.parse("/merakimv/Q2/audio_analytics", '{"audioLevel": -50}') == ("Q2", {"audio_db": -50})
    assert m.parse("/merakimv/Q2/raw_detections", '{"objects": []}') == ("Q2", {"objects": 0})
    assert m.parse("/merakimv/Q2/0", '{"counts": {"person": 2}}') == ("Q2", {"persons": 2})
    assert m.parse("/other/Q2/light", "{}") is None
    assert m.parse("/merakimv/Q2/light", "not json") is None


def test_alert_needs_a_person_and_respects_the_cooldown():
    m._last_alert.clear()
    assert not m.should_alert("Q9", {"persons": 0}, 10_000)
    assert m.should_alert("Q9", {"persons": 1}, 10_000)
    assert not m.should_alert("Q9", {"persons": 3}, 10_000 + m.COOLDOWN - 1)
    assert m.should_alert("Q9", {"persons": 1}, 10_000 + m.COOLDOWN + 1)
