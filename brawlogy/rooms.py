"""Multiplayer rooms: codes, lobby, rounds, Brawls and the final leaderboard.

Rooms live in memory (one server process). Every phase has a deadline;
`Room.tick()` moves the game along and is called by every connected
client's socket loop or poll, so no background thread is needed.

Phases:
    lobby -> countdown -> round -> reveal -> [brawl_intro -> brawl -> brawl_end]* -> scores
          -> countdown (next round) ... -> final -> (host: play again) -> lobby

The Brawl: when 2+ players cast the same spell, they duel on a narrower
prompt for 15 seconds. The most valid spells wins the whole pot (every
duelist's share of the shared spells); a tie splits it. Spells shared by the
same group of players are fought over in one Brawl, and at most
MAX_BRAWLS happen per round (biggest pots first); any other shared spells
score normally.
"""

import logging
import random
import secrets
import threading
import time
from collections import deque

from . import content, judge, moderation, rarity

log = logging.getLogger(__name__)

CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ"  # no vowels: codes can't spell words
MAX_PLAYERS = 20
MAX_ROOMS = 300
MAX_BRAWLS = 3
AVATARS = 24
ROUND_CHOICES = (3, 5, 7, 10)
TIMER_CHOICES = (15, 25, 40)
BRAWL_SECS = 15
BRAWL_MISSED = 8  # right answers nobody said, shown after a brawl
# Answers cast in time still count, however slow their AI check: a round,
# Brawl, Council turn or Combat wave holds past its end until those checks
# are done. A check gives up by itself after judge.LIMIT seconds, so this
# cap is only a backstop that keeps a room from ever hanging.
CHECK_GRACE_MS = int((judge.LIMIT + 5) * 1000)
PHASE_SECS = {"countdown": 3.5, "reveal": 9, "brawl_intro": 3.2, "brawl_end": 8, "scores": 6.5}
# Phases where answers are being cast (and may wait on an AI check).
CASTING = ("round", "brawl", "c_cast", "fight")

# Council mode: one mage casts, the others vote on whether they know it.
MODES = ("classic", "council", "combat")
COUNCIL_MIN = 3
COUNCIL_VOTE_SECS = 12
COUNCIL_RESULT_SECS = 6


# Combat mode: one big brawl. Every answer charges a spell of its tier; the
# caster picks any spell at or below that tier. Index = the tier that unlocks it.
COMBAT_HP = 100
COMBAT_CHARGE_SECS = 6    # an unspent charge fires its strongest attack by itself
COMBAT_END_SECS = 6
COMBAT_SPELLS = [
    {"key": "melee", "name": "Staff Smack", "dmg": 6, "about": "melee, 6 damage"},
    {"key": "heal", "name": "Mend", "heal": 12, "about": "heal yourself 12"},
    {"key": "bolt", "name": "Arcane Bolt", "dmg": 14, "about": "a bolt, 14 damage"},
    {"key": "ritual", "name": "Dark Ritual", "dmg": 24, "about": "24 damage"},
    {"key": "meteor", "name": "Meteor", "dmg": 30, "splash": 10, "about": "30 damage, 10 to everyone else"},
    {"key": "brawlogy", "name": "One in a Brawlogy", "pct": 0.5, "about": "half their health"},
]


def best_attack(tier):
    """The strongest attack a charge of this tier can cast (Mend isn't one)."""
    return 0 if tier <= 1 else min(tier, len(COMBAT_SPELLS) - 1)


def council_tier(unknown, voters):
    """Tier from the share of voters who had never heard of the spell:
    nobody -> Cantrip, up to 25% -> Minor Hex, up to 50% -> Enchantment,
    up to 75% -> Ritual, more -> Archmagic, everyone -> One in a Brawlogy."""
    share = unknown / voters
    if share >= 1:
        return 5
    for tier, cap in ((0, 0), (1, .25), (2, .5), (3, .75)):
        if share <= cap:
            return tier
    return 4
TITLES = ["Archmage", "Mage", "Apprentice"]


def now_ms():
    return int(time.time() * 1000)


class Player:
    def __init__(self, name, avatar, client=""):
        self.id = secrets.token_hex(4)
        self.client = client      # the browser's id (X-BL-Client), to keep kicked players out
        self.token = secrets.token_urlsafe(18)
        self.name = name
        self.avatar = avatar
        self.joined = time.time()
        self.seen = time.time()
        self.conns = 0
        self.score = 0
        self.spells = []          # this round: {"key", "name", "ok", "corrected"}
        self.keys = set()
        self.gain = 0             # points earned this round (shown at "scores")
        self.brawl_won = 0
        self.brawl_lost = 0
        self.best_tier = -1
        self.cast_times = deque(maxlen=12)

    def online(self):
        return self.conns > 0 or time.time() - self.seen < 8

    def public(self):
        return {"id": self.id, "name": self.name, "avatar": self.avatar, "score": self.score,
                "online": self.online(), "count": sum(1 for s in self.spells if s["ok"])}


class Room:
    def __init__(self, code):
        self.code = code
        self.lock = threading.RLock()
        self.players = {}
        self.host = None
        self.settings = {"pack": "classics", "rounds": 5, "timer": 25, "brawl": True, "mode": "classic",
                         "public": False}  # public: PUBLIC ROOM can drop strangers in
        self.banned = set()       # browser ids the host kicked: they can't come back
        self.votes = {}  # pid -> pack key the player wants ("random" allowed)
        self.phase = "lobby"
        self.ends = 0
        self.checking = 0         # AI checks running for answers cast before the deadline
        self.round = 0
        self.prompt = None
        self.used = []            # prompts played in this room, oldest first (kept across games)
        self.decks = {}           # shuffled prompts still to come, per pack (see content.deal)
        self.reveal = None
        self.brawls = []
        self.brawl_i = -1
        self.council = None       # Council mode: this round's turns (see next_turn)
        self.combat = None        # Combat mode: every fighter's health and charges
        self.gains = {}
        self.mvp = None
        self.final = None
        self.games = 0
        self.version = 1
        self.created = time.time()
        self.touched = time.time()
        self.closed = False
        self.feed = deque(maxlen=24)
        self.seq = 0
        self.rng = random.Random()

    # ---------------- helpers ----------------
    def bump(self):
        self.version += 1
        self.touched = time.time()

    def event(self, kind, **kw):
        self.seq += 1
        self.feed.append(dict(kw, n=self.seq, k=kind))

    def online_players(self):
        return [p for p in self.players.values() if p.online()]

    def set_phase(self, phase, secs=None):
        self.phase = phase
        self.ends = now_ms() + int(secs * 1000) if secs else 0
        self.bump()

    # ---------------- membership ----------------
    def unique_name(self, name):
        taken = {p.name.lower() for p in self.players.values()}
        if name.lower() not in taken:
            return name
        for n in range(2, 99):
            cand = f"{name[:10]}{n}"
            if cand.lower() not in taken:
                return cand
        return name

    def add(self, name, avatar, client=""):
        with self.lock:
            if client and client in self.banned:
                return None, "The host removed you from this room."
            if len(self.players) >= MAX_PLAYERS:
                return None, "This room is full (20 mages)."
            p = Player(self.unique_name(name), avatar % AVATARS, client)
            self.players[p.id] = p
            if not self.host:
                self.host = p.id
            self.event("join", pid=p.id, name=p.name)
            self.bump()
            return p, None

    def remove(self, pid, kicked=False):
        with self.lock:
            p = self.players.pop(pid, None)
            if not p:
                return
            self.event("kick" if kicked else "leave", pid=pid, name=p.name)
            if kicked and p.client:
                self.banned.add(p.client)
            if self.host == pid:
                self.pick_host()
            if self.votes.pop(pid, None) and self.phase == "lobby":
                self.tally_pack()
            if self.brawl and pid in self.brawl["duelists"]:
                pass  # they just stop casting; the duel still resolves
            if (self.combat and self.phase in ("countdown", "fight") and pid in self.combat["f"]
                    and self.combat["f"][pid]["alive"]):
                self.knock_out(pid, None)  # leaving the fight counts as a knock-out
            if not self.players:
                self.closed = True
            elif self.phase not in ("lobby", "final") and len(self.players) < 2:
                self.finish()
            elif self.phase in ("countdown", "fight") and self.combat and self.fighters_left() <= 1:
                self.end_combat()
            elif self.phase == "c_cast" and self.council["caster"] == pid:
                self.end_cast()  # the caster left: their turn is over
            elif self.phase == "c_vote":
                self.votes_in()
            self.bump()

    def tally_pack(self):
        """The room plays the pack with the most votes. The host's vote breaks
        a tie, then the current pick, then pack order."""
        counts = {}
        for pid, key in self.votes.items():
            if pid in self.players:
                counts[key] = counts.get(key, 0) + 1
        if not counts:
            return
        top = max(counts.values())
        tied = [k for k, n in counts.items() if n == top]
        order = list(content.PACKS) + ["random"]
        host_vote = self.votes.get(self.host)
        if host_vote in tied:
            pick = host_vote
        elif self.settings["pack"] in tied:
            pick = self.settings["pack"]
        else:
            pick = min(tied, key=lambda k: order.index(k) if k in order else len(order))
        self.settings["pack"] = pick

    def pick_host(self):
        cands = sorted(self.online_players(), key=lambda p: p.joined) or sorted(self.players.values(), key=lambda p: p.joined)
        self.host = cands[0].id if cands else None

    def auth(self, pid, token):
        p = self.players.get(pid)
        return p if p and secrets.compare_digest(p.token, token or "") else None

    # ---------------- clock ----------------
    def tick(self):
        with self.lock:
            t = time.time()
            # Host hand-off and lobby clean-up.
            host = self.players.get(self.host)
            if host and not host.online() and t - host.seen > 30:
                others = [p for p in self.online_players() if p.id != host.id]
                if others:
                    self.host = sorted(others, key=lambda p: p.joined)[0].id
                    self.event("host", pid=self.host)
                    self.bump()
            if self.phase == "lobby":
                gone = [p.id for p in self.players.values() if not p.online() and t - p.seen > 120]
                for pid in gone:
                    self.remove(pid)
            if self.phase == "fight" and self.combat:
                for pid, f in list(self.combat["f"].items()):
                    while f["alive"] and f["charges"] and t - f["charges"][0]["at"] >= COMBAT_CHARGE_SECS:
                        ch = f["charges"].pop(0)
                        self.combat_fire(pid, ch, best_attack(ch["tier"]), None)
                if self.phase != "fight":
                    return
            if self.ends and now_ms() >= self.ends:
                if self.checking and self.phase in CASTING and now_ms() < self.ends + CHECK_GRACE_MS:
                    return  # answers cast in time are still being checked
                self.advance()

    def advance(self):
        ph = self.phase
        if ph == "countdown":
            if self.council:
                self.next_turn()
            elif self.combat:
                self.set_phase("fight", self.settings["timer"])
            else:
                self.set_phase("round", self.settings["timer"])
        elif ph == "fight":
            self.end_wave()
        elif ph == "fight_end":
            self.finish()
        elif ph == "c_cast":
            self.end_cast()  # time ran out with nothing cast
        elif ph == "c_vote":
            self.resolve_vote()
        elif ph == "c_result":
            self.next_turn()
        elif ph == "round":
            self.resolve_round()
            self.set_phase("reveal", PHASE_SECS["reveal"] + min(6, 0.25 * len(self.players)))
        elif ph == "reveal":
            self.next_brawl()
        elif ph == "brawl_intro":
            self.set_phase("brawl", BRAWL_SECS)
        elif ph == "brawl":
            self.resolve_brawl()
            self.set_phase("brawl_end", PHASE_SECS["brawl_end"])
        elif ph == "brawl_end":
            self.next_brawl()
        elif ph == "scores":
            if self.round >= self.settings["rounds"]:
                self.finish()
            else:
                self.next_round()

    # ---------------- game flow ----------------
    def start(self):
        for p in self.players.values():
            p.score = 0
            p.brawl_won = p.brawl_lost = 0
            p.best_tier = -1
        self.round = 0
        self.final = None
        self.games += 1
        self.combat = None
        if self.settings["mode"] == "combat":
            self.combat = {"f": {p.id: {"hp": COMBAT_HP, "alive": True, "kos": 0, "dmg": 0, "target": None,
                                        "charges": [], "out": 0}
                                 for p in self.online_players()},
                           "seq": 0, "outs": 0, "winner": None}
        self.event("start")
        self.next_round()

    def next_round(self):
        self.round += 1
        self.prompt = content.deal(self.settings["pack"], self.decks, self.used, self.rng)
        self.used.append(self.prompt.id)
        del self.used[:-300]
        self.reveal, self.brawls, self.brawl_i, self.gains, self.mvp = None, [], -1, {}, None
        for p in self.players.values():
            p.spells, p.keys, p.gain = [], set(), 0
        self.council = None
        if self.settings["mode"] == "council":
            # Everyone casts once per round; who goes first rotates.
            order = [p.id for p in sorted(self.players.values(), key=lambda p: p.joined)]
            k = (self.round - 1) % len(order)
            self.council = {"order": order[k:] + order[:k], "i": -1, "caster": None, "spell": None,
                            "voters": [], "votes": {}, "result": None, "done": [], "used": {}}
        self.set_phase("countdown", PHASE_SECS["countdown"])

    # ---------------- Council mode ----------------
    def next_turn(self):
        """The next mage in the order casts; after the last one, scores."""
        c = self.council
        while True:
            c["i"] += 1
            if c["i"] >= len(c["order"]):
                self.scores()
                return
            p = self.players.get(c["order"][c["i"]])
            if p and p.online():
                break
        c.update(caster=p.id, spell=None, voters=[], votes={}, result=None)
        self.set_phase("c_cast", self.settings["timer"])
        self.event("turn", pid=p.id)

    def end_cast(self):
        """The caster's time ran out (or they left) without a spell."""
        c = self.council
        c["result"] = {"caster": c["caster"], "spell": None, "tier": None, "points": 0,
                       "votes": [], "unknown": 0, "voted": 0, "how": "none"}
        c["done"].append(c["result"])
        self.set_phase("c_result", COUNCIL_RESULT_SECS)

    def votes_in(self):
        """Once every voter still here has voted, close the vote right away
        (after a beat, so the last vote shows)."""
        c = self.council
        waiting = [pid for pid in c["voters"] if pid in self.players and self.players[pid].online()
                   and pid not in c["votes"]]
        if not waiting and self.phase == "c_vote":
            self.ends = min(self.ends, now_ms() + 700)
            self.bump()

    def resolve_vote(self):
        c = self.council
        spell = c["spell"]
        votes = dict(c["votes"])
        unknown = sum(1 for knew in votes.values() if not knew)
        a = self.prompt.by_key.get(spell["key"])
        if votes:
            tier, how = council_tier(unknown, len(votes)), "council"
        else:  # nobody voted: the spellbook's rarity decides
            tier, how = (rarity.spell(self.prompt, a)[0] if a else 0), "spellbook"
        points = rarity.TIERS[tier]["points"]
        caster = self.players.get(c["caster"])
        if caster:
            caster.gain += points
            caster.best_tier = max(caster.best_tier, tier)
        if a:
            rarity.store.record(self.prompt, [a.key])
        c["result"] = {"caster": c["caster"], "spell": spell["name"], "tier": tier, "points": points,
                       "votes": [[pid, knew] for pid, knew in votes.items()], "unknown": unknown,
                       "voted": len(votes), "how": how}
        c["done"].append(c["result"])
        self.set_phase("c_result", COUNCIL_RESULT_SECS)
        self.event("verdict", pid=c["caster"], tier=tier)

    # ---------------- Combat mode ----------------
    def fighters_left(self):
        return sum(1 for f in self.combat["f"].values() if f["alive"])

    def default_target(self, pid):
        """The fighter's chosen target if still standing, else the healthiest
        other fighter."""
        fs = self.combat["f"]
        tid = fs[pid]["target"] if pid in fs else None
        if tid in fs and fs[tid]["alive"] and tid != pid:
            return tid
        foes = [(f["hp"], -f["dmg"], fid) for fid, f in fs.items() if f["alive"] and fid != pid]
        return max(foes)[2] if foes else None

    def combat_cast(self, p, text):
        f = self.combat["f"].get(p.id)
        if not f or not f["alive"]:
            return {"ok": False, "reason": "closed", "combat": True}
        a, corrected = self.prompt.match(text)
        if not a:
            return {"ok": False, "reason": "not-accepted", "text": text, "combat": True,
                    "why": judge.reason(self.prompt, text)}
        if a.key in p.keys:
            return {"ok": False, "reason": "already", "name": a.name, "combat": True}
        p.keys.add(a.key)
        p.spells.append({"text": text, "key": a.key, "name": a.name, "ok": True, "corrected": corrected})
        tier, points, _ = rarity.spell(self.prompt, a)
        p.best_tier = max(p.best_tier, tier)
        p.score += points  # answers are still graded: rarity points, as in Classic
        self.combat["seq"] += 1
        ch = {"id": self.combat["seq"], "name": a.name, "tier": tier, "at": time.time()}
        reply = {"ok": True, "name": a.name, "corrected": corrected, "tier": tier, "points": points, "combat": True}
        if tier == 0:  # a Cantrip only has melee: no choice to make
            self.combat_fire(p.id, ch, 0, None)
            reply["fired"] = 0
        else:
            f["charges"].append(ch)
            reply["charge"] = {"id": ch["id"], "name": a.name, "tier": tier,
                               "ends": int((ch["at"] + COMBAT_CHARGE_SECS) * 1000)}
        self.bump()
        return reply

    def combat_spell(self, p, msg):
        """Spend a charge on a spell type at or below its tier."""
        f = self.combat["f"].get(p.id)
        if not f or not f["alive"]:
            return {"t": "spell", "ok": False}
        ch = next((c for c in f["charges"] if c["id"] == msg.get("charge")), None)
        kind = msg.get("kind")
        if not ch or not isinstance(kind, int) or not 0 <= kind <= ch["tier"]:
            return {"t": "spell", "ok": False, "charge": msg.get("charge")}
        f["charges"].remove(ch)
        target = msg.get("target")
        self.combat_fire(p.id, ch, kind, target if isinstance(target, str) else None)
        return {"t": "spell", "ok": True, "charge": ch["id"], "kind": kind}

    def combat_fire(self, pid, ch, kind, target):
        fs = self.combat["f"]
        me = fs[pid]
        sp = COMBAT_SPELLS[kind]
        if kind == 1:
            amt = min(sp["heal"], COMBAT_HP - me["hp"])
            me["hp"] += amt
            self.event("heal", pid=pid, amt=amt, hp=me["hp"], spell=ch["name"])
            self.bump()
            return
        if not (target in fs and fs[target]["alive"] and target != pid):
            target = self.default_target(pid)
        if not target:
            return
        dmg = sp["dmg"] if "dmg" in sp else int(round(COMBAT_HP * sp["pct"]))
        self.hurt(pid, target, dmg, kind, ch["name"])
        if sp.get("splash"):
            for fid, f in fs.items():
                if f["alive"] and fid not in (pid, target):
                    self.hurt(pid, fid, sp["splash"], kind, ch["name"], splash=True)
        self.bump()
        if self.phase == "fight" and self.fighters_left() <= 1:
            self.end_combat()

    def hurt(self, src, dst, dmg, kind, spell, splash=False):
        fs = self.combat["f"]
        d = fs[dst]
        dealt = min(dmg, d["hp"])
        d["hp"] -= dealt
        fs[src]["dmg"] += dealt
        self.event("hit", pid=src, to=dst, sk=kind, dmg=dealt, hp=d["hp"], spell=spell, splash=splash)
        if d["hp"] <= 0:
            self.knock_out(dst, src)

    def knock_out(self, pid, by):
        cb = self.combat
        f = cb["f"][pid]
        f["alive"], f["hp"], f["charges"] = False, 0, []
        cb["outs"] += 1
        f["out"] = cb["outs"]
        if by and by in cb["f"]:
            cb["f"][by]["kos"] += 1
        self.event("ko", pid=pid, by=by)

    def end_wave(self):
        """Time's up on this prompt: unspent charges fire, then the next wave
        (or the end)."""
        for pid, f in list(self.combat["f"].items()):
            while f["alive"] and f["charges"] and self.phase == "fight":
                ch = f["charges"].pop(0)
                self.combat_fire(pid, ch, best_attack(ch["tier"]), None)
        for p in self.players.values():
            rarity.store.record(self.prompt, [s["key"] for s in p.spells if s["ok"]])
            p.spells = []
        if self.phase != "fight":
            return  # the last knock-out already ended it
        if self.fighters_left() >= 2 and self.round < self.settings["rounds"]:
            self.next_round()
        else:
            self.end_combat()

    def end_combat(self):
        fs = self.combat["f"]
        standing = sorted(((f["hp"], f["dmg"], fid) for fid, f in fs.items() if f["alive"]), reverse=True)
        self.combat["winner"] = standing[0][2] if standing else None
        for f in fs.values():
            f["charges"] = []
        self.set_phase("fight_end", COMBAT_END_SECS)
        self.event("victory", pid=self.combat["winner"])

    def combat_finish(self):
        """Final standings: survivors by health, then the knocked out, last
        out first. The score is the points their answers earned."""
        fs = self.combat["f"]
        order = sorted(fs.items(), key=lambda kv: (not kv[1]["alive"], -kv[1]["hp"], -kv[1]["out"], -kv[1]["dmg"]))
        if self.combat["winner"] in fs:
            order.sort(key=lambda kv: kv[0] != self.combat["winner"])
        self.final = []
        for i, (pid, f) in enumerate(order):
            if pid not in self.players:
                continue
            place = len(self.final) + 1
            self.final.append({"id": pid, "place": place, "score": self.players[pid].score,
                               "title": TITLES[place - 1] if place <= len(TITLES) else "",
                               "won": 0, "lost": 0, "kos": f["kos"], "hp": f["hp"], "alive": f["alive"], "dmg": f["dmg"]})
        self.set_phase("final")
        self.event("final")

    def council_cast(self, p, text):
        c = self.council
        if p.id != c["caster"] or c["spell"]:
            return {"ok": False, "reason": "closed", "council": True}
        a, corrected = self.prompt.match(text)
        if not a:
            return {"ok": False, "reason": "not-accepted", "text": text, "council": True,
                    "why": judge.reason(self.prompt, text)}
        if a.key in c["used"]:
            who = self.players.get(c["used"][a.key])
            return {"ok": False, "reason": "already", "name": a.name, "council": True,
                    "by": who.name if who else "a mage who left"}
        c["used"][a.key] = p.id
        c["spell"] = {"key": a.key, "name": a.name}
        c["voters"] = [q.id for q in self.online_players() if q.id != p.id]
        c["votes"] = {}
        self.event("ccast", pid=p.id, name=a.name)
        if c["voters"]:
            self.set_phase("c_vote", COUNCIL_VOTE_SECS)
        else:
            self.resolve_vote()
        return {"ok": True, "name": a.name, "corrected": corrected, "council": True}

    def resolve_round(self):
        prompt = self.prompt
        owners = {}
        tiers = {}
        for p in self.players.values():
            keys = [s["key"] for s in p.spells if s["ok"]]
            for k in keys:
                owners.setdefault(k, []).append(p.id)
                if k not in tiers:
                    a = prompt.by_key[k]
                    t, pts, share = rarity.spell(prompt, a)
                    tiers[k] = {"tier": t, "points": pts, "pct": round(share * 100, 1)}
        # Count this round only after scoring it, once per player.
        for p in self.players.values():
            rarity.store.record(prompt, [s["key"] for s in p.spells if s["ok"]])

        disputes = {k: tuple(sorted(v)) for k, v in owners.items() if len(v) >= 2}
        brawled = set()
        self.brawls = []
        if self.settings["brawl"] and disputes:
            groups = {}
            for k, pids in disputes.items():
                groups.setdefault(pids, []).append(k)
            ranked = sorted(groups.items(), key=lambda kv: -sum(tiers[k]["points"] * len(kv[0]) for k in kv[1]))
            for pids, keys in ranked[:MAX_BRAWLS]:
                keys.sort(key=lambda k: -tiers[k]["tier"])
                pot = sum(tiers[k]["points"] * len(pids) for k in keys)
                bp = content.brawl_prompt(prompt, keys, self.rng)
                self.brawls.append({
                    "id": len(self.brawls) + 1, "duelists": list(pids), "keys": keys,
                    "spells": [prompt.by_key[k].name for k in keys], "pot": pot, "prompt": bp,
                    "counts": {pid: 0 for pid in pids}, "cast": {pid: set() for pid in pids},
                    "mine": {pid: [] for pid in pids}, "winners": None, "share": 0,
                })
                brawled.update((k, pid) for k in keys for pid in pids)

        self.reveal = {}
        for p in self.players.values():
            out, gain = [], 0
            for s in p.spells:
                if not s["ok"]:
                    out.append({"name": s["text"], "ok": False})
                    continue
                info = tiers[s["key"]]
                dup = ("brawl" if (s["key"], p.id) in brawled else "shared") if s["key"] in disputes else None
                out.append({"name": s["name"], "ok": True, "tier": info["tier"], "points": info["points"],
                            "pct": info["pct"], "dup": dup, "corrected": s["corrected"]})
                if dup != "brawl":
                    gain += info["points"]
                p.best_tier = max(p.best_tier, info["tier"])
            p.gain = gain
            self.reveal[p.id] = out

    def next_brawl(self):
        self.brawl_i += 1
        if self.brawl_i < len(self.brawls):
            self.set_phase("brawl_intro", PHASE_SECS["brawl_intro"])
            self.event("brawl", i=self.brawl_i)
        else:
            self.scores()

    @property
    def brawl(self):
        if 0 <= self.brawl_i < len(self.brawls) and self.phase.startswith("brawl"):
            return self.brawls[self.brawl_i]
        return None

    def resolve_brawl(self):
        b = self.brawl
        if not b:
            return
        duelists = [pid for pid in b["duelists"]]
        best = max(b["counts"].values()) if b["counts"] else 0
        winners = [pid for pid in duelists if b["counts"].get(pid, 0) == best] if best > 0 else list(duelists)
        share = b["pot"] // max(1, len(winners))
        b["winners"], b["share"] = winners, share
        for pid in winners:
            if pid in self.players:
                self.players[pid].gain += share
        if len(winners) == 1:
            for pid in duelists:
                p = self.players.get(pid)
                if not p:
                    continue
                if pid == winners[0]:
                    p.brawl_won += 1
                else:
                    p.brawl_lost += 1
        for pid in duelists:
            rarity.store.record(b["prompt"], b["cast"].get(pid, ()))
        self.event("brawl-end", i=self.brawl_i, winners=winners)

    def scores(self):
        self.gains = {p.id: p.gain for p in self.players.values()}
        for p in self.players.values():
            p.score += p.gain
        top = max(self.gains.values()) if self.gains else 0
        self.mvp = next((pid for pid, g in self.gains.items() if g == top), None) if top > 0 else None
        self.set_phase("scores", PHASE_SECS["scores"])

    def finish(self):
        if self.combat:
            self.combat_finish()
            return
        ranked = sorted(self.players.values(), key=lambda p: (-p.score, p.joined))
        self.final = []
        for i, p in enumerate(ranked):
            self.final.append({"id": p.id, "place": i + 1, "score": p.score,
                               "title": TITLES[i] if i < len(TITLES) else "",
                               "won": p.brawl_won, "lost": p.brawl_lost})
        self.set_phase("final")
        self.event("final")

    def back_to_lobby(self):
        for p in self.players.values():
            p.score, p.spells, p.keys, p.gain = 0, [], set(), 0
        self.round, self.prompt, self.reveal, self.brawls, self.final = 0, None, None, [], None
        self.council = None
        self.combat = None
        self.set_phase("lobby")

    # ---------------- player actions ----------------
    def cast(self, p, text, at=None):
        """`at`: when the cast arrived (ms); one that came after the deadline
        doesn't count, even while the round waits on other players' checks."""
        text = str(text or "").strip()[:48]
        if not text:
            return {"ok": False, "reason": "empty"}
        if at and self.ends and at > self.ends and self.phase in CASTING:
            return {"ok": False, "reason": "closed", "brawl": self.phase == "brawl",
                    "council": self.phase == "c_cast", "combat": self.phase == "fight"}
        t = time.time()
        if len(p.cast_times) >= 10 and t - p.cast_times[0] < 2:
            return {"ok": False, "reason": "slow down"}
        p.cast_times.append(t)
        if self.phase == "c_cast":
            return self.council_cast(p, text)
        if self.phase == "fight":
            return self.combat_cast(p, text)
        if self.phase == "round":
            a, corrected = self.prompt.match(text)
            if not a:
                p.spells.append({"text": text, "key": None, "name": text, "ok": False, "corrected": False})
                self.bump()
                return {"ok": False, "reason": "not-accepted", "text": text, "why": judge.reason(self.prompt, text)}
            if a.key in p.keys:
                return {"ok": False, "reason": "already", "name": a.name}
            p.keys.add(a.key)
            p.spells.append({"text": text, "key": a.key, "name": a.name, "ok": True, "corrected": corrected})
            self.bump()
            return {"ok": True, "name": a.name, "corrected": corrected}
        b = self.brawl
        if self.phase == "brawl" and b and p.id in b["duelists"]:
            a, corrected = b["prompt"].match(text)
            if not a:
                return {"ok": False, "reason": "not-accepted", "text": text, "brawl": True,
                        "why": judge.reason(b["prompt"], text)}
            if a.key in b["cast"][p.id]:
                return {"ok": False, "reason": "already", "name": a.name, "brawl": True}
            b["cast"][p.id].add(a.key)
            b["mine"][p.id].append(a.name)
            b["counts"][p.id] += 1
            self.event("duel", pid=p.id, name=a.name)
            self.bump()
            return {"ok": True, "name": a.name, "corrected": corrected, "brawl": True}
        return {"ok": False, "reason": "closed"}

    def check_prompt(self, p, msg):
        """The prompt a cast must be checked against by the AI judge before
        it can be scored, or None (not a cast, on the list, or already
        judged). Callers can run such casts off their own thread."""
        if not isinstance(msg, dict) or msg.get("t") != "cast":
            return None
        text = str(msg.get("text") or "").strip()[:48]
        b = self.brawl
        c = self.council
        mine = self.phase == "c_cast" and c and c["caster"] == p.id and not c["spell"]
        cb = self.combat
        fighting = self.phase == "fight" and cb and p.id in cb["f"] and cb["f"][p.id]["alive"]
        prompt = (self.prompt if self.phase == "round" or mine or fighting
                  else b["prompt"] if self.phase == "brawl" and b and p.id in b["duelists"] else None)
        spam = len(p.cast_times) >= 10 and time.time() - p.cast_times[0] < 2
        if not prompt or not text or spam or prompt.match(text)[0] or not judge.would_ask(prompt, text):
            return None
        return prompt

    def handle(self, p, msg):
        """Apply one client message. Returns a reply dict or None."""
        t = msg.get("t")
        at = now_ms()
        if t == "cast":
            # An answer off the list is checked by the AI judge first, outside
            # the room lock so the room never waits on it. Once accepted it is
            # on the prompt's list, and cast() below matches it like any other.
            # While it's checked, the round can't end until this cast has
            # been scored, however long the check takes.
            prompt = self.check_prompt(p, msg)
            if prompt:
                with self.lock:
                    counted = bool(self.phase in CASTING and self.ends and at < self.ends)
                    self.checking += counted
                try:
                    judge.check(prompt, str(msg.get("text") or "").strip()[:48])
                except Exception as e:  # noqa: BLE001 - score it as unchecked
                    log.warning("Brawlogy judge error: %s", e)
                with self.lock:
                    try:
                        self.tick()
                        r = self.cast(p, msg.get("text"), at)
                    finally:
                        self.checking -= counted
                    r.update(t="cast", id=msg.get("id"))
                    return r
        with self.lock:
            self.tick()
            is_host = p.id == self.host
            if t == "cast":
                r = self.cast(p, msg.get("text"), at)
                r.update(t="cast", id=msg.get("id"))
                return r
            if t == "vote" and self.phase == "lobby":
                if msg.get("pack") in content.PACKS or msg.get("pack") == "random":
                    self.votes[p.id] = msg["pack"]
                    self.tally_pack()
                    self.bump()
                return None
            if t == "settings" and is_host and self.phase == "lobby":
                s = self.settings
                if msg.get("pack") in content.PACKS or msg.get("pack") == "random":
                    self.votes[p.id] = msg["pack"]  # the host's pick is the host's vote
                    self.tally_pack()
                if msg.get("rounds") in ROUND_CHOICES:
                    s["rounds"] = msg["rounds"]
                if msg.get("timer") in TIMER_CHOICES:
                    s["timer"] = msg["timer"]
                if isinstance(msg.get("brawl"), bool):
                    s["brawl"] = msg["brawl"]
                if isinstance(msg.get("public"), bool):
                    s["public"] = msg["public"]
                if msg.get("mode") in MODES:
                    s["mode"] = msg["mode"]
                self.bump()
                return None
            if t == "start" and is_host and self.phase == "lobby":
                if len(self.online_players()) < 2:
                    return {"t": "error", "error": "You need at least 2 mages to start."}
                if self.settings["mode"] == "council" and len(self.online_players()) < COUNCIL_MIN:
                    return {"t": "error", "error": f"The Council needs at least {COUNCIL_MIN} mages."}
                self.start()
                return None
            if t == "spell" and self.phase == "fight" and self.combat:
                return self.combat_spell(p, msg)
            if t == "target" and self.combat and p.id in self.combat["f"]:
                tid = msg.get("pid")
                if tid in self.combat["f"] and tid != p.id:
                    self.combat["f"][p.id]["target"] = tid
                    self.bump()
                return None
            if t == "cvote" and self.phase == "c_vote":
                c = self.council
                if p.id in c["voters"] and p.id not in c["votes"]:
                    c["votes"][p.id] = bool(msg.get("know"))
                    self.bump()
                    self.votes_in()
                return None
            if t == "skip" and is_host and self.phase in ("countdown", "reveal", "brawl_intro", "brawl_end",
                                                          "scores", "c_result", "fight_end"):
                self.advance()
                return None
            if t == "again" and is_host and self.phase == "final":
                self.back_to_lobby()
                return None
            if t == "end" and is_host and self.phase not in ("lobby", "final"):
                self.finish()
                return None
            if t == "kick" and is_host and msg.get("pid") in self.players and msg.get("pid") != p.id:
                self.remove(msg["pid"], kicked=True)
                return None
            if t == "avatar" and isinstance(msg.get("avatar"), int):
                p.avatar = msg["avatar"] % AVATARS
                self.bump()
                return None
            if t == "leave":
                self.remove(p.id)
                return {"t": "left"}
            if t == "ping":
                return {"t": "pong", "now": now_ms(), "id": msg.get("id")}
        return None

    # ---------------- what each player sees ----------------
    def state_for(self, pid):
        with self.lock:
            s = {
                "t": "state", "v": self.version, "now": now_ms(), "code": self.code, "you": pid,
                "host": self.host, "phase": self.phase, "ends": self.ends, "round": self.round,
                "settings": dict(self.settings), "games": self.games,
                "votes": {who: k for who, k in self.votes.items() if who in self.players},
                "players": [p.public() for p in sorted(self.players.values(), key=lambda p: p.joined)],
                "feed": list(self.feed)[-12:],
            }
            me = self.players.get(pid)
            if self.prompt and self.phase != "lobby":
                pack = content.PACKS.get(self.prompt.pack)
                s["prompt"] = {"text": self.prompt.text, "pack": self.prompt.pack,
                               "packName": pack.name if pack else "", "color": pack.color if pack else ""}
            if me and self.phase in ("countdown", "round"):
                s["mine"] = [{"name": x["name"], "ok": x["ok"], "corrected": x["corrected"]} for x in me.spells]
            if self.reveal is not None and self.phase in ("reveal", "brawl_intro", "brawl", "brawl_end", "scores"):
                s["reveal"] = [{"id": who, "spells": [x for x in spells if x["ok"] or who == pid]}
                               for who, spells in self.reveal.items() if who in self.players]
                s["brawlCount"] = len(self.brawls)
            b = self.brawl
            if b:
                s["brawl"] = {
                    "i": self.brawl_i, "of": len(self.brawls), "duelists": b["duelists"],
                    "spells": b["spells"], "pot": b["pot"], "prompt": b["prompt"].text,
                    "counts": b["counts"], "winners": b["winners"], "share": b["share"],
                    "mine": b["mine"].get(pid, []) if pid in b["duelists"] else None,
                }
                if self.phase == "brawl_end":
                    # Everyone's answers, and some right ones nobody said.
                    said = set().union(*b["cast"].values()) if b["cast"] else set()
                    s["brawl"]["answers"] = {d: b["mine"].get(d, []) for d in b["duelists"]}
                    s["brawl"]["missed"] = [a.name for a in sorted(b["prompt"].answers, key=lambda a: a.line)
                                            if a.key not in said][:BRAWL_MISSED]
            c = self.council
            if c and self.phase in ("countdown", "c_cast", "c_vote", "c_result", "scores"):
                cs = {"order": c["order"], "turn": c["i"], "caster": c["caster"], "done": c["done"],
                      "secs": {"c_cast": self.settings["timer"], "c_vote": COUNCIL_VOTE_SECS,
                               "c_result": COUNCIL_RESULT_SECS}.get(self.phase, 0)}
                if c["spell"] and self.phase in ("c_vote", "c_result"):
                    cs["spell"] = c["spell"]["name"]
                if self.phase == "c_vote":
                    cs["voters"] = c["voters"]
                    cs["voted"] = list(c["votes"])
                    cs["myVote"] = c["votes"].get(pid)
                if self.phase == "c_result":
                    cs["result"] = c["result"]
                s["council"] = cs
            cb = self.combat
            if cb and self.phase in ("countdown", "fight", "fight_end", "final"):
                fs = cb["f"]
                out = {"fighters": [{"id": fid, "hp": f["hp"], "alive": f["alive"], "kos": f["kos"], "dmg": f["dmg"]}
                                    for fid, f in fs.items()],
                       "max": COMBAT_HP, "winner": cb["winner"], "secs": self.settings["timer"]}
                if pid in fs:
                    out["target"] = self.default_target(pid) if fs[pid]["alive"] else None
                    out["charges"] = [{"id": ch["id"], "name": ch["name"], "tier": ch["tier"],
                                       "ends": int((ch["at"] + COMBAT_CHARGE_SECS) * 1000)} for ch in fs[pid]["charges"]]
                s["combat"] = out
            if self.phase == "scores":
                s["gains"], s["mvp"] = self.gains, self.mvp
            if self.phase == "final":
                s["final"] = self.final
            if me:
                s["me"] = {"bestTier": me.best_tier, "won": me.brawl_won, "lost": me.brawl_lost}
            return s


class Rooms:
    def __init__(self):
        self.lock = threading.Lock()
        self.rooms = {}
        self.swept = time.time()

    def sweep(self, force=False):
        t = time.time()
        if not force and t - self.swept < 30:
            return
        self.swept = t
        with self.lock:
            for code, r in list(self.rooms.items()):
                idle = t - r.touched
                nobody = not any(p.online() for p in r.players.values())
                if r.closed or (nobody and idle > 600) or idle > 3 * 3600:
                    r.closed = True
                    del self.rooms[code]

    def create(self, name, avatar, client=""):
        self.sweep()
        with self.lock:
            if len(self.rooms) >= MAX_ROOMS:
                return None, None, "The server is full of rooms right now. Try again in a few minutes."
            for _ in range(200):
                code = "".join(random.choice(CODE_LETTERS) for _ in range(4))
                if code not in self.rooms:
                    break
            room = Room(code)
            self.rooms[code] = room
        p, err = room.add(name, avatar, client)
        return room, p, err

    def find_public(self, client=""):
        """A random public room with space that this browser wasn't kicked
        from. Rooms still in the lobby come first, then games in progress."""
        self.sweep()
        with self.lock:
            open_rooms = [r for r in self.rooms.values()
                          if not r.closed and r.settings.get("public") and len(r.players) < MAX_PLAYERS
                          and r.online_players() and not (client and client in r.banned)]
        for phases in (("lobby",), None):
            cands = [r for r in open_rooms if phases is None or r.phase in phases]
            if cands:
                return random.choice(cands)
        return None

    def create_public(self, name, avatar, client=""):
        room, p, err = self.create(name, avatar, client)
        if room:
            room.settings["public"] = True
        return room, p, err

    def get(self, code):
        self.sweep()
        r = self.rooms.get(str(code or "").upper())
        return r if r and not r.closed else None


rooms = Rooms()


def check_name(name):
    return moderation.clean_name(name)
