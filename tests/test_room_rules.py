"""Room rules without a browser: Spells of the round, awards, bots, Covens,
Hexes, custom prompts and the Daily Spell. These drive Room objects (and the
Flask app for the Daily Spell) directly, so they're quick."""
import time

import pytest

from brawlogy import daily, rarity
from brawlogy import rooms as R
from conftest import base_url  # noqa: F401  (starts the app, which loads rarity)


def make(n, mode="classic", **settings):
    r = R.Room("T" + "".join(str(time.time_ns())[-3:]))
    ps = []
    for i in range(n):
        p, _ = r.add(f"Mage{i}", i)
        p.conns = 1
        ps.append(p)
    r.settings.update(mode=mode, rounds=settings.pop("rounds", 1), **settings)
    return r, ps


def to_round(r):
    r.start()
    if r.phase == "countdown":
        r.ends = R.now_ms()
        r.tick()
    assert r.phase in ("round", "c_cast", "fight")


def end_round(r):
    r.ends = R.now_ms()
    r.tick()


def by_line(prompt):
    return sorted(prompt.answers, key=lambda a: a.line)


def test_spells_of_the_round_bonus_and_awards(base_url):  # noqa: F811
    r, (a, b, c) = make(3, brawl=False)
    to_round(r)
    ans = by_line(r.prompt)
    r.cast(a, ans[-1].name)  # the most obscure answer on the list
    r.cast(a, ans[0].name)
    r.cast(b, ans[0].name)   # shared with a: never on the podium
    r.cast(b, ans[-2].name)
    r.cast(c, ans[1].name)
    end_round(r)
    assert r.phase == "reveal"
    top = r.top
    assert top and top[0]["id"] == a.id and top[0]["name"] == ans[-1].name
    assert top[0]["bonus"] == R.TOP_BONUS and all(x["bonus"] == 0 for x in top[1:])
    assert ans[0].name not in [x["name"] for x in top]
    gained = sum(x["points"] for x in r.reveal[a.id] if x["ok"])
    assert a.gain == gained + R.TOP_BONUS
    st = r.state_for(c.id)
    assert st["top"] == top
    # Through to the end: awards, each naming real mages.
    while r.phase != "final":
        end_round(r)
    s = r.state_for(a.id)
    assert s["awards"], "a finished game has awards"
    assert s["awards"][0]["key"] == "rarest" and s["awards"][0]["ids"] == [a.id]
    for aw in s["awards"]:
        assert aw["title"] and set(aw["ids"]) <= {a.id, b.id, c.id}


def test_bots_play_and_never_count(base_url):  # noqa: F811
    r, (h,) = make(1)
    bot = r.add_bot()
    assert bot.bot and bot.online() and r.state_for(h.id)["players"][1]["bot"] is True
    to_round(r)
    pid = r.prompt.id
    before = rarity.store.plays.get(pid, 0)
    r.bots_act(time.time())        # the bot plans its round...
    r.bots_act(time.time() + 120)  # ...and does all of it
    assert any(s["ok"] for s in bot.spells), "the bot cast something"
    r.cast(h, by_line(r.prompt)[0].name)
    end_round(r)
    assert rarity.store.plays.get(pid, 0) == before + 1  # the person, not the bot
    # A person leaving closes the room, bots or not.
    r.remove(h.id)
    assert r.closed


def test_lonely_public_lobby_gets_bots_then_drops_them(base_url):  # noqa: F811
    r, (h,) = make(1, public=True)
    r.tick()
    assert not any(p.bot for p in r.players.values())
    r.alone_since = time.time() - R.BOT_WAIT - 1
    r.tick()
    assert sum(1 for p in r.players.values() if p.bot) == R.BOT_AUTO
    assert r.host == h.id
    for name in ("Two", "Three"):
        p, _ = r.add(name, 0)
        p.conns = 1
    r.tick()
    assert not any(p.bot for p in r.players.values())


def test_covens_split_same_coven_and_brawl_across(base_url):  # noqa: F811
    r, (a, b, c, d) = make(4, mode="covens")
    to_round(r)
    teams = {p.team for p in (a, b, c, d)}
    assert teams == {"sun", "moon"}
    for p, t in zip((a, b, c, d), ("sun", "sun", "moon", "moon")):
        p.team = t
    x, y, z = [ans.name for ans in by_line(r.prompt)[:3]]
    r.cast(a, x); r.cast(b, x)   # one coven: split
    r.cast(a, y); r.cast(c, y)   # both covens: Brawl
    r.cast(d, z)
    end_round(r)
    rv = {p.id: {s["name"]: s for s in r.reveal[p.id]} for p in (a, b, c, d)}
    full = rv[d.id][z]["points"]
    assert rv[a.id][x]["dup"] == "coven" and rv[b.id][x]["dup"] == "coven"
    assert rv[a.id][y]["dup"] == "brawl" and rv[c.id][y]["dup"] == "brawl"
    assert [set(bb["duelists"]) for bb in r.brawls] == [{a.id, c.id}]
    assert rv[a.id][x]["points"] * 2 <= full + 1  # split in two
    assert set(r.state_for(a.id)["teams"]) == {"sun", "moon"}


def test_losing_a_brawl_hexes_your_next_round(base_url):  # noqa: F811
    r, (a, b) = make(2, hexes=True, rounds=3)
    to_round(r)
    x = by_line(r.prompt)[0].name
    r.cast(a, x); r.cast(b, x)
    end_round(r)  # reveal
    end_round(r)  # brawl intro
    end_round(r)  # brawl
    assert r.phase == "brawl"
    bp = r.brawl["prompt"]
    r.cast(a, by_line(bp)[0].name)
    end_round(r)  # brawl end
    assert b.hex_next in R.HEXES and a.hex_next is None
    while r.phase not in ("countdown", "round"):
        end_round(r)
    assert b.hex in R.HEXES and a.hex is None
    assert r.state_for(b.id)["players"][1]["hex"] == b.hex


def test_custom_prompts(base_url):  # noqa: F811
    r, (a, b) = make(2, rounds=1)
    rep = r.handle(a, {"t": "custom", "prompts": ["Name a teacher at our school", "hi"]})
    assert rep["t"] == "error" and "too short" in rep["error"]
    rep = r.handle(b, {"t": "custom", "prompts": ["Name a teacher at our school"]})
    assert rep is None and not r.custom  # only the host
    rep = r.handle(a, {"t": "custom", "prompts": ["Name a teacher at our school", "", "name a teacher at our school"]})
    assert rep == {"t": "custom-ok", "n": 1} and r.settings["custom"] == 1
    assert r.state_for(a.id)["custom"] == ["Name a teacher at our school"]
    assert "custom" not in r.state_for(b.id)
    to_round(r)
    assert r.prompt.text == "Name a teacher at our school" and r.prompt.pack == "custom"
    # The tests' fake judge accepts answers that start with "ok ".
    assert r.handle(a, {"t": "cast", "text": "ok Mr Smith", "id": 1})["ok"]
    assert r.handle(a, {"t": "cast", "text": "ok Ms Lopez", "id": 2})["ok"]
    assert r.handle(b, {"t": "cast", "text": "ok Mr Smith", "id": 3})["ok"]
    assert not r.handle(b, {"t": "cast", "text": "nope", "id": 4})["ok"]
    end_round(r)
    rv = {s["name"]: s for s in r.reveal[a.id] if s["ok"]}
    assert rv["Ms Lopez"]["tier"] == R.CUSTOM_UNIQUE_TIER and rv["Mr Smith"]["tier"] == 0
    assert not r.brawls  # custom prompts never Brawl
    assert r.prompt.id not in rarity.store.plays


def test_custom_prompts_without_the_judge(base_url, monkeypatch):  # noqa: F811
    monkeypatch.setattr(R.judge, "enabled", lambda: False)
    r, (a, b) = make(2)
    r.handle(a, {"t": "custom", "prompts": ["Name a snack from the vending machine"]})
    to_round(r)
    assert r.cast(a, "Hot Chips")["ok"]
    assert r.cast(b, "hot chips")["name"] == "Hot Chips"  # the same answer, matched


class Api:
    """A tiny JSON client with this browser's id (X-BL-Client)."""

    def __init__(self, base, client):
        self.base, self.client = base, client

    def _go(self, path, body=None):
        import json
        import urllib.request
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, headers={
            "X-BL-Client": self.client, "Content-Type": "application/json"})
        with urllib.request.urlopen(req) as f:
            return json.loads(f.read())

    def get(self, path):
        return self._go(path)

    def post(self, path, json):
        return self._go(path, json)


def test_daily_spell_api(base_url):  # noqa: F811
    s = Api(base_url, "dailytester01")
    info = s.get("/api/daily")
    assert info["ok"] and len(info["prompts"]) == daily.PROMPTS_PER_DAY and info["played"] is False
    tokens = []
    for i in range(daily.PROMPTS_PER_DAY):
        r = s.post("/api/daily/round", json={"i": i, "date": info["date"]})
        assert r["ok"] and r["prompt"]["text"] == info["prompts"][i]["text"]
        tokens.append(r["token"])
    bad = s.post("/api/daily/finish", json={"date": info["date"], "score": 999, "tokens": tokens[:1]})
    assert bad["counted"] is False
    ok = s.post("/api/daily/finish", json={"date": info["date"], "score": 4200, "tokens": tokens})
    assert ok["counted"] is True and ok["score"] == 4200
    again = s.post("/api/daily/finish", json={"date": info["date"], "score": 99999, "tokens": tokens})
    assert again["counted"] is False and again["score"] == 4200  # the first run counts
    assert s.get("/api/daily")["played"] is True


def test_daily_prompts_are_stable():
    import datetime
    d = datetime.date(2027, 1, 1)
    assert [p.id for p in daily.prompts_for(d)] == [p.id for p in daily.prompts_for(d)]
    assert len({p.pack for p in daily.prompts_for(d)}) == daily.PROMPTS_PER_DAY


def test_looks_are_checked():
    assert R.clean_look({"hat": "crown", "orb": "nope", "aura": 5, "x": "y"}) == {"hat": "crown"}
    assert R.clean_look("crown") == {}


@pytest.mark.parametrize("n", [2, 4])
def test_emotes_are_rate_limited(base_url, n):  # noqa: F811
    r, ps = make(n)
    a = ps[0]
    sent = sum(1 for _ in range(10) if r.handle(a, {"t": "emote", "e": "gg"}) is None and r.feed[-1]["k"] == "emote")
    emotes = [e for e in r.feed if e["k"] == "emote"]
    assert 1 <= len(emotes) <= 4 and sent >= 1
    assert r.handle(a, {"t": "emote", "e": "free text!"}) is None
