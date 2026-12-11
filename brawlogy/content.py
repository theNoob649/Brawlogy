"""Theme packs: prompts and their accepted answers, loaded from packs/*.txt.

File format (one pack per file):

    name: Animals
    color: #4ADE80
    icon: paw
    blurb: Mammals, birds, reptiles and breeds.

    ? Name a mammal              <- a round prompt
    1: dog, cat, horse           <- tier lines: 1 = what everyone says first,
    2: ...                          6 = valid but absurdly rare
    ! Name a big cat             <- a narrow prompt, only used for Brawls
    + Name a snake               <- also accept every answer of another
                                    prompt in this pack, two tiers rarer
    = complete                   <- the list is every right answer: answers
                                    off the list aren't sent to the AI check

Answers on a tier line are comma separated, most common first. Aliases are
joined with "|" and the first one is shown: "usa|united states|america".
If an answer is listed twice, the first listing wins.

The tier lines only seed the rarity database (see rarity.py). Once people
play, real answer counts take over.

Matching (Prompt.match), in order:
  1. exact, ignoring case, accents, punctuation, spaces, a leading article
     and plural endings;
  2. on prompts about people, characters or teams: a title dropped
     ("Princess Jasmine"), or part of exactly one answer's name ("Freeman"
     for Gordon Freeman, "Golden State" for the Warriors);
  3. a typo of exactly one answer, unless what was typed is itself a known
     answer somewhere else (so "Charizard" never passes as "Charmander").
Anything still unmatched can go to the AI check in judge.py.
"""

import math
import os
import random
import re
import unicodedata

PACK_DIR = os.path.join(os.path.dirname(__file__), "packs")
PACK_ORDER = ["classics", "animals", "food", "movies-tv", "music", "sports", "geography",
              "video-games", "minecraft", "science"]

# Seed share of players giving an answer, per tier line: (first, last).
SEED_RANGES = [(0.80, 0.52), (0.48, 0.26), (0.24, 0.105), (0.095, 0.032), (0.028, 0.0055), (0.0045, 0.0008)]


def normalize(text):
    """Case, accents, punctuation, spacing and a leading article don't matter."""
    t = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode().lower()
    t = t.replace("&", " and ")
    t = re.sub(r"['`’]", "", t)
    t = re.sub(r"[^a-z0-9]+", " ", t).strip()
    t = re.sub(r"^(the|a|an) (?=.)", "", t)
    return t.replace(" ", "")


def variants(key):
    """Plural / singular spellings to try before calling something a typo."""
    out = [key]
    if len(key) > 4 and key.endswith("ies"):
        out.append(key[:-3] + "y")
    if len(key) > 4 and key.endswith("ves"):
        out += [key[:-3] + "f", key[:-3] + "fe"]
    if len(key) > 3 and key.endswith("es"):
        out.append(key[:-2])
    if len(key) > 2 and key.endswith("s"):
        out.append(key[:-1])
    if len(key) > 2:
        out += [key + "s", key + "es"]
        if key.endswith("y"):
            out.append(key[:-1] + "ies")
    return out


def osa(a, b, cap):
    """Optimal string alignment distance, giving up early past `cap`."""
    if abs(len(a) - len(b)) > cap:
        return cap + 1
    prev2 = None
    prev = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i] + [0] * len(b)
        best = cur[0]
        for j in range(1, len(b) + 1):
            cost = 0 if a[i - 1] == b[j - 1] else 1
            v = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
            if prev2 is not None and i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                v = min(v, prev2[j - 2] + 1)
            cur[j] = v
            best = min(best, v)
        if best > cap:
            return cap + 1
        prev2, prev = prev, cur
    return prev[-1]


def typo_allowance(n):
    return 2 if n >= 8 else 1 if n >= 5 else 0


def words(text):
    """Normalized words of a name: "Shaquille O'Neal" -> ["shaquille", "oneal"]."""
    t = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode().lower()
    t = re.sub(r"['`’.]", "", t.replace("&", " and "))
    return re.sub(r"[^a-z0-9]+", " ", t).split()


# Prompts about people, characters or teams get name-part matching.
PEOPLE = re.compile(r"\b(character|superhero|actor|actress|villain|princess|avenger|band|singer|rapper|"
                    r"scientist|athlete|player|driver|boxer|golfer|wrestler|composer|comedian|director|"
                    r"astronaut|youtuber|detective|hero|champion|fighter|producer|boss|group)s?\b", re.I)
TEAMS = re.compile(r"\b(team|club)s?\b", re.I)
# Dropped from the front of what was typed: "Princess Peach", "Dr Eggman".
TITLES = {"the", "princess", "prince", "king", "queen", "lord", "lady", "sir", "dame", "dr", "doctor",
          "professor", "prof", "captain", "mr", "mrs", "ms", "miss", "saint", "st", "general", "commander",
          "agent", "sergeant", "sgt", "president", "emperor", "empress", "count", "duke", "baron"}
# Too generic to stand for one answer on their own.
GENERIC = TITLES | {"and", "of", "a", "an", "in", "on", "de", "da", "di", "van", "von", "le", "la", "el",
                    "big", "little", "lil", "young", "old", "great", "man", "men", "woman", "women", "boy",
                    "boys", "girl", "girls", "kid", "kids", "baby", "dark", "evil", "super", "mega", "mini",
                    "junior", "jr", "senior", "sr", "brother", "brothers", "bros", "sister", "sisters", "team",
                    "club", "city", "united", "new", "san", "santa", "los", "las", "real", "fc", "black",
                    "white", "red", "blue", "green", "golden", "iron", "band", "street", "north", "south",
                    "east", "west", "royal", "sporting", "athletic", "inter", "union", "rovers", "wanderers"}


_SMALL = {"of", "the", "and", "in", "on", "a", "an", "to", "for", "de", "di", "del", "da", "von", "van",
          "y", "o", "e", "n", "with", "at", "by", "from", "is", "it"}
_UPPER = {"usa", "uk", "uae", "drc", "nyc", "dc", "gta", "cod", "lol", "wow", "tf2", "cs", "fnaf", "edm", "rnb",
          "r&b", "ccr", "rem", "gnr", "rhcp", "ac/dc", "bts", "ii", "iii", "iv", "nes", "snes", "gba", "gbc",
          "psp", "atv", "rv", "bmx", "mma", "bjj", "afl", "psg", "bvb", "lafc", "rc", "ceo", "iss", "co2", "cfc",
          "vx", "mph", "btu", "f1", "okc", "rdj", "tnt", "xp", "dk", "ufo", "dna", "ai", "abba", "exo", "ucla",
          "kgbeast", "mcp", "hal", "jlo", "rmb", "ps", "nba", "nfl", "nhl", "mlb", "fc", "ac", "as", "rb", "psv",
          "hd", "hiv", "lcd", "cd", "dvd", "pc", "tv", "j", "k", "m", "t", "e", "g", "r", "q", "jp", "dj"}


def pretty(name):
    """Display capitalization for answers written in lowercase."""
    if any(ch.isupper() for ch in name):
        return name

    def word(w, first):
        if w in _UPPER:
            return w.upper()
        if not first and w in _SMALL:
            return w
        def part(p):
            if p in ("-", "/", "."):
                return p
            if any(ch.isdigit() for ch in p) and len(p) <= 4:
                return p.upper()
            return p[:1].upper() + p[1:]

        return "".join(part(p) for p in re.split(r"([-/.])", w))

    words = name.split(" ")
    return " ".join(word(w, i == 0) for i, w in enumerate(words))


class Answer:
    __slots__ = ("names", "name", "key", "keys", "seed", "line")

    def __init__(self, names, seed, line):
        self.names = names
        self.name = pretty(names[0])
        self.keys = [k for k in (normalize(n) for n in names) if k]
        self.key = self.keys[0]
        self.seed = seed
        self.line = line


class Prompt:
    __slots__ = ("id", "pack", "text", "narrow", "answers", "index", "by_key", "named", "complete", "_parts")

    def __init__(self, pack, slug, text, narrow):
        self.id = f"{pack}/{slug}"
        self.pack = pack
        self.text = text
        self.narrow = narrow
        self.answers = []
        self.index = {}   # every alias key -> Answer
        self.by_key = {}  # canonical key -> Answer
        self.named = "people" if PEOPLE.search(text) else "teams" if TEAMS.search(text) else None
        self.complete = False  # "= complete": the list is every right answer, so no AI check
        self._parts = None

    def add(self, answer):
        # Already answered under this name (or as another answer's alias):
        # keep that answer, but learn any new spellings ("verstappen" from
        # an included F1 list for the athletes' "max verstappen").
        have = self.index.get(answer.key)
        if have is not None:
            for k in answer.keys:
                self.index.setdefault(k, have)
            return
        self.answers.append(answer)
        self.by_key[answer.key] = answer
        for k in answer.keys:
            self.index.setdefault(k, answer)
        self._parts = None

    def add_live(self, answer):
        """Add an answer while the game runs (an AI-accepted one). Copies the
        lookup tables instead of changing them, so a match running on another
        thread never sees them change mid-loop."""
        if answer.key in self.index:
            return
        index, by_key = dict(self.index), dict(self.by_key)
        by_key[answer.key] = answer
        for k in answer.keys:
            index.setdefault(k, answer)
            if self.pack != "custom":  # a room's own prompt isn't in PROMPTS
                ANSWER_PROMPTS.setdefault(k, []).append(self.id)
        self.answers = self.answers + [answer]
        self.index, self.by_key = index, by_key
        self._parts = None

    def lookup(self, key):
        for v in variants(key):
            a = self.index.get(v)
            if a:
                return a
        return None

    def parts(self):
        """Name part -> the answers it appears in. A part is the start or the
        end of a name, short of the whole thing: "Gordon" or "Freeman" for
        Gordon Freeman, "Golden State" for Golden State Warriors. On people
        and characters a single word that answers some other prompt doesn't
        count ("Gold" isn't Booster Gold); team prompts keep their cities."""
        if self._parts is None:
            parts = {}
            for a in self.answers:
                for name in a.names:
                    ws = words(name)
                    n = len(ws)
                    for i, j in [(0, j) for j in range(1, n)] + [(i, n) for i in range(1, n)]:
                        run = ws[i:j]
                        k = "".join(run)
                        if len(k) < 4 or k.isdigit() or all(w in GENERIC for w in run):
                            continue
                        if self.named == "people" and len(run) == 1 and k in ANSWER_PROMPTS:
                            continue
                        parts.setdefault(k, set()).add(a.key)
            self._parts = parts
        return self._parts

    def match(self, text):
        """Return (Answer, corrected) or (None, False)."""
        key = normalize(text)
        if not key:
            return None, False
        a = self.lookup(key)
        if a:
            return a, False
        if "(" in text:
            # "The Office (US)", "Dune (2021)"
            bare = normalize(re.sub(r"\([^)]*\)?", " ", text))
            a = bare and self.lookup(bare)
            if a:
                return a, True
        if self.named:
            ws = words(text)
            while len(ws) > 1 and ws[0] in TITLES:
                ws = ws[1:]
            short = "".join(ws)
            if short != key:
                a = self.lookup(short)
                if a:
                    return a, True
            for k in dict.fromkeys((short, key)):
                hits = self.parts().get(k)
                if hits and len(hits) == 1:
                    return self.by_key[next(iter(hits))], True
        # A real answer to some other prompt is a wrong answer, not a typo.
        if any(v in ANSWER_PROMPTS for v in variants(key)):
            return None, False
        cap = typo_allowance(len(key))
        if not cap:
            return None, False
        best, best_d, tie = None, cap + 1, False
        for k, a in self.index.items():
            allow = min(cap, typo_allowance(len(k)))
            if not allow:
                continue
            d = osa(key, k, allow)
            if d > allow:
                continue
            if d < best_d:
                best, best_d, tie = a, d, False
            elif d == best_d and a is not best:
                tie = True
        if best and not tie:
            return best, True
        return None, False

    def public(self):
        return {"id": self.id, "text": self.text, "pack": self.pack}


class Pack:
    def __init__(self, key):
        self.key = key
        self.name = key.title()
        self.color = "#B23CFF"
        self.icon = "star"
        self.blurb = ""
        self.prompts = []  # round prompts
        self.narrow = []   # brawl-only prompts

    def public(self):
        return {"key": self.key, "name": self.name, "color": self.color, "icon": self.icon,
                "blurb": self.blurb, "prompts": len(self.prompts), "narrow": len(self.narrow),
                "answers": sum(len(p.answers) for p in self.prompts + self.narrow)}


def _slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:60]


def _seed(line, i, n):
    hi, lo = SEED_RANGES[line - 1]
    if n <= 1:
        return (hi * lo) ** 0.5
    return hi * (lo / hi) ** (i / (n - 1))


def _reseed(seed, line, new_line):
    """The same spot along a rarer tier's seed range."""
    hi, lo = SEED_RANGES[line - 1]
    f = 0.5 if hi == lo else min(1.0, max(0.0, math.log(seed / hi) / math.log(lo / hi)))
    hi, lo = SEED_RANGES[new_line - 1]
    return hi * (lo / hi) ** f


INCLUDE_SHIFT = 2  # included answers are this many tiers rarer


def parse_pack(key, text):
    pack = Pack(key)
    prompt = None
    slugs = set()
    includes = []  # (prompt, included prompt text, line number)
    for ln, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line == "= complete" and prompt is not None:
            prompt.complete = True
            continue
        if line[:2] == "+ " and prompt is not None:
            includes.append((prompt, line[2:].strip(), ln))
            continue
        if line[:2] in ("? ", "! "):
            narrow = line[0] == "!"
            body = line[2:].strip()
            slug = _slug(body)
            base, n = slug, 2
            while slug in slugs:
                slug = f"{base}-{n}"
                n += 1
            slugs.add(slug)
            prompt = Prompt(key, slug, body, narrow)
            (pack.narrow if narrow else pack.prompts).append(prompt)
            continue
        m = re.match(r"^([1-6])\s*:\s*(.*)$", line)
        if m and prompt is not None:
            tier = int(m.group(1))
            items = [x.strip() for x in m.group(2).split(",") if x.strip()]
            for i, item in enumerate(items):
                names = [n.strip() for n in item.split("|") if n.strip()]
                if names and normalize(names[0]):
                    prompt.add(Answer(names, _seed(tier, i, len(items)), tier))
            continue
        m = re.match(r"^(name|color|icon|blurb)\s*:\s*(.*)$", line)
        if m and prompt is None:
            setattr(pack, m.group(1), m.group(2).strip())
            continue
        raise ValueError(f"{key}.txt line {ln}: can't read {raw!r}")
    _include(key, pack, includes)
    pack.prompts = [p for p in pack.prompts if len(p.answers) >= 5]
    pack.narrow = [p for p in pack.narrow if len(p.answers) >= 5]
    return pack


def _include(key, pack, includes):
    """Resolve "+ <prompt>" lines, after the prompt's own tier lines (so
    those win) and after the included prompt's own includes."""
    by_text = {normalize(p.text): p for p in pack.prompts + pack.narrow}
    todo = {}
    for p, text, ln in includes:
        src = by_text.get(normalize(text))
        if src is None:
            raise ValueError(f"{key}.txt line {ln}: no prompt {text!r} in this pack to include")
        todo.setdefault(p, []).append(src)

    def resolve(p, stack):
        if p in stack:
            raise ValueError(f"{key}.txt: prompts include each other: {p.text!r}")
        for src in todo.pop(p, []):
            resolve(src, stack | {p})
            for a in src.answers:
                line = min(6, a.line + INCLUDE_SHIFT)
                p.add(Answer(a.names, _reseed(a.seed, a.line, line), line))

    for p in list(todo):
        resolve(p, frozenset())


PACKS = {}
PROMPTS = {}
ANSWER_PROMPTS = {}  # canonical answer key -> [prompt ids that accept it]


def load():
    PACKS.clear()
    PROMPTS.clear()
    ANSWER_PROMPTS.clear()
    files = {f[:-4] for f in os.listdir(PACK_DIR) if f.endswith(".txt")}
    order = [k for k in PACK_ORDER if k in files] + sorted(files - set(PACK_ORDER))
    for key in order:
        with open(os.path.join(PACK_DIR, key + ".txt"), encoding="utf-8") as fh:
            pack = parse_pack(key, fh.read())
        if not pack.prompts:
            continue
        PACKS[key] = pack
        for p in pack.prompts + pack.narrow:
            PROMPTS[p.id] = p
            for a in p.answers:
                for k in a.keys:
                    ANSWER_PROMPTS.setdefault(k, []).append(p.id)


RANDOM_DECK = "*"  # decks key for the Random pack's order of packs


def _fresh_deck(ids, recent, rng):
    """A newly shuffled deck of prompt ids. Ones never played come first;
    the third played most recently go to the back, so a new shuffle never
    opens with a prompt from the end of the last one."""
    ids = list(ids)
    last = [x for x in reversed(recent) if x in ids]
    last = list(dict.fromkeys(last))
    newest = set(last[:max(1, len(ids) // 3)]) if last else set()
    seen = set(last)
    parts = [[x for x in ids if x not in seen],
             [x for x in ids if x in seen and x not in newest],
             [x for x in ids if x in newest]]
    for part in parts:
        rng.shuffle(part)
    return parts[0] + parts[1] + parts[2]


def deal(pack_key, decks=None, recent=(), rng=random):
    """The next prompt from a shuffled deck, like dealing cards: every prompt
    in the pack comes up once, in random order, before any comes up again;
    then the pack is shuffled again. `decks` maps pack key -> prompt ids
    still to come; it is updated in place (send it back next time). For the
    Random pack ("random" or any unknown key) the packs are dealt the same
    way, so each pack comes up once before any repeats. `recent` = prompt
    ids played lately, oldest first: it is only used to order a new shuffle."""
    decks = decks if isinstance(decks, dict) else {}
    recent = [x for x in (recent or ()) if isinstance(x, str)]
    if pack_key not in PACKS:
        order = [k for k in _ids(decks.get(RANDOM_DECK)) if k in PACKS]
        if not order:
            order = list(PACKS)
            rng.shuffle(order)
            last = PROMPTS[recent[-1]].pack if recent and recent[-1] in PROMPTS else None
            if len(order) > 1 and order[0] == last:
                order.append(order.pop(0))
        pack_key = order.pop(0)
        decks[RANDOM_DECK] = order
    ids = [p.id for p in PACKS[pack_key].prompts]
    known = set(ids)
    deck = [x for x in _ids(decks.get(pack_key)) if x in known]
    if not deck:
        deck = _fresh_deck(ids, recent, rng)
    pid = deck.pop(0)
    decks[pack_key] = deck
    return PROMPTS[pid]


def _ids(v):
    """A client-sent list of ids, cleaned: strings only, no repeats."""
    if not isinstance(v, list):
        return []
    return list(dict.fromkeys(x for x in v[:400] if isinstance(x, str)))


def brawl_prompt(prompt, keys, rng=random):
    """A narrower prompt related to a disputed spell, from the same pack
    (a shared "Pikachu" leads to "Name an Electric-type Pokemon"). `keys` =
    disputed answer keys, best first. Falls back to another prompt from the
    same pack, so an Animals game never turns into a Minecraft duel."""
    for k in keys:
        cands = [PROMPTS[pid] for pid in dict.fromkeys(ANSWER_PROMPTS.get(k, ()))
                 if pid != prompt.id and PROMPTS[pid].pack == prompt.pack and len(PROMPTS[pid].answers) >= 8]
        if cands:
            return rng.choice([c for c in cands if c.narrow] or cands)
    pack = PACKS.get(prompt.pack)
    pool = [p for p in pack.narrow if p.id != prompt.id] or [p for p in pack.prompts if p.id != prompt.id]
    return rng.choice(pool or [prompt])


load()
