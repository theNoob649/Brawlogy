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

Answers on a tier line are comma separated, most common first. Aliases are
joined with "|" and the first one is shown: "usa|united states|america".

The tier lines only seed the rarity database (see rarity.py). Once people
play, real answer counts take over.
"""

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


_SMALL = {"of", "the", "and", "in", "on", "a", "an", "to", "for", "de", "di", "del", "da", "von", "van",
          "y", "o", "e", "n", "with", "at", "by", "from", "is", "it"}
_UPPER = {"usa", "uk", "uae", "drc", "nyc", "dc", "gta", "cod", "lol", "wow", "tf2", "cs", "fnaf", "edm", "rnb",
          "r&b", "ccr", "rem", "gnr", "rhcp", "ac/dc", "bts", "ii", "iii", "iv", "nes", "snes", "gba", "gbc",
          "psp", "atv", "rv", "bmx", "mma", "bjj", "afl", "psg", "bvb", "lafc", "rc", "ceo", "iss", "co2", "cfc",
          "vx", "mph", "btu", "f1", "okc", "rdj", "tnt", "xp", "dk", "ufo", "dna", "ai", "abba", "exo", "ucla",
          "kgbeast", "mcp", "hal", "jlo", "rmb", "ps", "nba", "nfl", "nhl", "mlb", "fc", "ac", "as", "rb", "psv",
          "hd", "hiv", "led", "lcd", "cd", "dvd", "pc", "tv", "j", "k", "m", "t", "e", "g", "r", "q", "jp", "dj"}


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
    __slots__ = ("name", "key", "keys", "seed", "line")

    def __init__(self, names, seed, line):
        self.name = pretty(names[0])
        self.keys = [k for k in (normalize(n) for n in names) if k]
        self.key = self.keys[0]
        self.seed = seed
        self.line = line


class Prompt:
    __slots__ = ("id", "pack", "text", "narrow", "answers", "index", "by_key")

    def __init__(self, pack, slug, text, narrow):
        self.id = f"{pack}/{slug}"
        self.pack = pack
        self.text = text
        self.narrow = narrow
        self.answers = []
        self.index = {}   # every alias key -> Answer
        self.by_key = {}  # canonical key -> Answer

    def add(self, answer):
        if answer.key in self.by_key:
            return
        self.answers.append(answer)
        self.by_key[answer.key] = answer
        for k in answer.keys:
            self.index.setdefault(k, answer)

    def match(self, text):
        """Return (Answer, corrected) or (None, False)."""
        key = normalize(text)
        if not key:
            return None, False
        for v in variants(key):
            a = self.index.get(v)
            if a:
                return a, False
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


def parse_pack(key, text):
    pack = Pack(key)
    prompt = None
    slugs = set()
    for ln, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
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
    pack.prompts = [p for p in pack.prompts if len(p.answers) >= 5]
    pack.narrow = [p for p in pack.narrow if len(p.answers) >= 5]
    return pack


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


def pick_prompt(pack_key, exclude=(), rng=random):
    if pack_key not in PACKS:
        pack_key = rng.choice(list(PACKS))
    pool = [p for p in PACKS[pack_key].prompts if p.id not in exclude] or PACKS[pack_key].prompts
    return rng.choice(pool)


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
