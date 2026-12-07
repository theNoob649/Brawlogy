"""Slow AI checks: an answer is never fizzled just because its check is slow.
Only a real failure (API error, timeout, over budget) fizzles it, and the
reason says so."""
import threading
import time

from conftest import REAL_ASK, fake_ask, fast_forward

from brawlogy import content, judge
from brawlogy import rooms as R


def slow_ask(secs):
    def ask(prompt, text):
        time.sleep(secs)
        return fake_ask(prompt, text)
    return ask


def failing_ask(why):
    def ask(prompt, text):
        raise judge.CheckFailed(why)
    return ask


def open_prompt():
    return next(p for p in content.PROMPTS.values() if not p.complete and not p.narrow)


def test_check_waits_for_a_slow_verdict(monkeypatch):
    monkeypatch.setattr(judge, "ask", slow_ask(2.5))
    p = open_prompt()
    t = time.time()
    a, _ = judge.check(p, "ok Slowcheck Wyvern")
    assert a and a.name == "Slowcheck Wyvern"
    assert time.time() - t >= 2.4
    assert judge.would_ask(p, "ok Slowcheck Wyvern") is False


def test_a_short_wait_leaves_the_check_running(monkeypatch):
    monkeypatch.setattr(judge, "ask", slow_ask(1.5))
    p = open_prompt()
    assert judge.check(p, "ok Patient Kraken", wait=0.1) == (None, False)
    assert judge.reason(p, "ok Patient Kraken").startswith("Still checking")
    a, _ = judge.check(p, "ok Patient Kraken")  # joins the same check
    assert a and a.name == "Patient Kraken"


def test_failures_fizzle_with_a_reason(monkeypatch):
    p = open_prompt()
    for why in (judge.FAIL_TIMEOUT, judge.FAIL_ERROR, judge.FAIL_LIMIT):
        monkeypatch.setattr(judge, "ask", failing_ask(why))
        text = f"ok Broken Spell {len(why)}"
        assert judge.check(p, text) == (None, False)
        assert judge.reason(p, text) == why
    # A crash inside the judge is a failure too, not a silent "wrong".
    monkeypatch.setattr(judge, "ask", lambda prompt, text: 1 / 0)
    assert judge.check(p, "ok Crashing Spell") == (None, False)
    assert judge.reason(p, "ok Crashing Spell") == judge.FAIL_ERROR
    # Casting it again asks again, and now it counts.
    monkeypatch.setattr(judge, "ask", fake_ask)
    a, _ = judge.check(p, "ok Crashing Spell")
    assert a and a.name == "Crashing Spell"


def test_room_holds_the_round_for_a_slow_check(monkeypatch):
    monkeypatch.setattr(judge, "ask", slow_ask(2))
    room, host, err = R.rooms.create("Merlin", 0)
    assert not err
    guest, err = room.add("Morgana", 3)
    assert not err
    for pl in (host, guest):
        pl.seen = time.time()
    with room.lock:
        room.start()
    fast_forward(room.code)  # countdown -> round
    assert room.phase == "round"
    text = "ok Lategrade Basilisk"
    assert room.check_prompt(host, {"t": "cast", "text": text}) is room.prompt

    out = {}
    th = threading.Thread(target=lambda: out.update(r=room.handle(host, {"t": "cast", "text": text, "id": 1})))
    th.start()
    time.sleep(0.3)
    fast_forward(room.code)  # time runs out while the check is still going
    assert room.phase == "round" and room.checking == 1
    th.join(10)
    assert out["r"]["ok"] and out["r"]["name"] == "Lategrade Basilisk"
    room.tick()
    assert room.phase != "round"  # the hold ends once the cast is scored
    room.closed = True


def test_grace_covers_the_longest_check():
    assert R.CHECK_GRACE_MS >= judge.LIMIT * 1000
    assert judge.LIMIT >= judge.TIMEOUT * (judge.RETRIES + 1)


def test_status_reports_recent_checks(base_url):
    import json
    import urllib.request
    t = time.time() - 1.5
    judge._note(t, "ok")
    judge._note(t, "timeout")
    with urllib.request.urlopen(base_url + "/api/judge") as r:
        s = json.load(r)
    assert s["ok"] and s["enabled"] and s["ipv4"]
    assert s["tries"] == judge.RETRIES + 1 and s["limit"] == judge.LIMIT
    assert [x["outcome"] for x in s["last"][-2:]] == ["ok", "timeout"]
    assert s["failed"] >= 1 and s["slowest"] >= 1.4


def test_client_settings():
    judge._client = None
    c = judge._get_client()
    assert c.max_retries == judge.RETRIES
    judge._client = None


def test_failed_check_never_reads_as_a_near_miss(monkeypatch):
    # A failed check must say it failed, even when the answer looks like a
    # slip for a listed one (it may be a real, unlisted answer).
    p = next(x for x in content.PROMPTS.values() if x.text == "Name a Minecraft block")
    text = "Waxed Exposed Cut Copper Stairs"
    assert judge.near(p, text)
    monkeypatch.setattr(judge, "ask", failing_ask(judge.FAIL_TIMEOUT))
    assert judge.check(p, text) == (None, False)
    assert judge.reason(p, text) == judge.FAIL_TIMEOUT


def test_lookup_reply_parsing():
    reply = 'Found his channel. Some text {not json}.\n{"valid": true, "name": "Bionic", "reason": ""}'
    assert judge._last_json(reply) == {"valid": True, "name": "Bionic", "reason": ""}
    assert judge._last_json("no verdict here") is None


def test_unsure_rejection_is_looked_up(monkeypatch):
    # The first check doesn't know the answer ("sure": false): a web lookup
    # gets the last word, and only it can turn the verdict around.
    import json as _json
    import types

    def fake_create(**kw):
        body = {"valid": False, "name": "", "reason": "No Minecraft YouTuber goes by that.", "sure": False}
        return types.SimpleNamespace(stop_reason="end_turn",
                                     content=[types.SimpleNamespace(type="text", text=_json.dumps(body))])

    client = types.SimpleNamespace(messages=types.SimpleNamespace(create=fake_create))
    monkeypatch.setattr(judge, "_get_client", lambda: client)
    monkeypatch.setattr(judge, "ask", REAL_ASK)
    p = next(x for x in content.PROMPTS.values() if x.text == "Name a Minecraft YouTuber")
    monkeypatch.setattr(judge, "lookup", lambda prompt, text: (True, "Newcreator", ""))
    assert judge.ask(p, "newcreator") == (True, "Newcreator", "")
    monkeypatch.setattr(judge, "lookup", lambda prompt, text: None)
    assert judge.ask(p, "newcreator") == (False, "", "No Minecraft YouTuber goes by that.")


def test_bionic_is_on_the_list():
    p = next(x for x in content.PROMPTS.values() if x.text == "Name a Minecraft YouTuber")
    assert p.match("Bionic")[0]


def test_solo_cast_survives_a_restart(base_url):
    # An answer the AI check accepted lives in the server's memory. After a
    # restart it is gone, so casting it must check it again, not lose it.
    import json
    import urllib.request

    def post(path, body):
        r = urllib.request.Request(base_url + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
        with urllib.request.urlopen(r) as f:
            return json.load(f)

    token = post("/api/solo/round", {"pack": "animals"})["token"]
    r = post("/api/solo/cast", {"token": token, "key": "restartedwyvern", "name": "ok Restarted Wyvern"})
    assert r["spells"][0]["name"] == "Restarted Wyvern"
    r = post("/api/solo/cast", {"token": token, "key": "nothinglikethis", "name": "Nothing Like This"})
    assert r["spells"] == [None]
