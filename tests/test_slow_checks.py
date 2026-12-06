"""Slow AI checks: an answer is never fizzled just because its check is slow.
Only a real failure (API error, timeout, over budget) fizzles it, and the
reason says so."""
import threading
import time

from conftest import fake_ask, fast_forward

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
