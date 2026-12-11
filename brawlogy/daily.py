"""The Daily Spell: the same three prompts for everyone each day.

Prompts are picked by hashing the date with each prompt id, so adding new
prompts to a pack only rarely changes a day's set. Scores are kept per
browser (X-BL-Client) per day: the first finished run counts, and every
player sees how they did against everyone else that day.
"""
import datetime
import hashlib
import logging
import threading

from . import content, rarity

log = logging.getLogger(__name__)

PROMPTS_PER_DAY = 3
EPOCH = datetime.date(2026, 12, 10)   # Daily Spell #1
KEEP_DAYS = 3
MAX_SCORE = PROMPTS_PER_DAY * 3 * rarity.TIERS[-1]["points"]  # every page One in a Brawlogy

try:
    from zoneinfo import ZoneInfo
    _TZ = ZoneInfo("America/Los_Angeles")
except Exception:  # pragma: no cover - no tz database on this host
    _TZ = datetime.timezone(datetime.timedelta(hours=-8))

_lock = threading.Lock()
_scores = {}      # date str -> {client: score}
_loaded = set()   # dates read from the database
_table = None


def today():
    """The Daily Spell's date: a new one at midnight, Pacific time."""
    return datetime.datetime.now(_TZ).date()


def number(day):
    return (day - EPOCH).days + 1


def prompts_for(day):
    """The day's prompts: the lowest hashes, one per pack."""
    ranked = sorted(
        (p for p in content.PROMPTS.values() if not p.narrow and p.pack in content.PACKS and len(p.answers) >= 30),
        key=lambda p: hashlib.sha256(f"{day.isoformat()}:{p.id}".encode()).hexdigest())
    out, packs = [], set()
    for p in ranked:
        if p.pack in packs:
            continue
        out.append(p)
        packs.add(p.pack)
        if len(out) == PROMPTS_PER_DAY:
            break
    return out


def _db():
    global _table
    eng = rarity.store.engine
    if eng is None:
        return None
    if _table is None:
        try:
            from sqlalchemy import Column, Integer, MetaData, String, Table
            md = MetaData()
            t = Table("bl_daily_scores", md,
                      Column("day", String(10), primary_key=True),
                      Column("client", String(40), primary_key=True),
                      Column("score", Integer, nullable=False))
            md.create_all(eng)
            _table = t
        except Exception as e:  # pragma: no cover - depends on the host
            log.warning("Brawlogy daily scores are in memory only (%s)", e)
            return None
    return _table


def _day_scores(day):
    """{client: score} for a day, read from the database the first time."""
    key = day.isoformat()
    with _lock:
        if key in _loaded:
            return _scores.setdefault(key, {})
    rows = {}
    t = _db()
    if t is not None:
        try:
            from sqlalchemy import select
            with rarity.store.engine.connect() as c:
                rows = {cl: sc for cl, sc in c.execute(select(t.c.client, t.c.score).where(t.c.day == key))}
        except Exception as e:  # pragma: no cover
            log.warning("Brawlogy daily scores: read failed (%s)", e)
    with _lock:
        if key not in _loaded:
            _loaded.add(key)
            got = _scores.setdefault(key, {})
            for cl, sc in rows.items():
                got.setdefault(cl, sc)
            for old in sorted(_scores)[:-KEEP_DAYS]:
                _scores.pop(old, None)
                _loaded.discard(old)
        return _scores.setdefault(key, {})


def standing(day, client):
    """(your score or None, mages who played, % of the others you beat)."""
    scores = _day_scores(day)
    with _lock:
        mine = scores.get(client) if client else None
        n = len(scores)
        if mine is None:
            return None, n, None
        others = [s for c, s in scores.items() if c != client]
    if not others:
        return mine, n, 100
    beat = sum(1 for s in others if s < mine) + 0.5 * sum(1 for s in others if s == mine)
    return mine, n, round(100 * beat / len(others))


def submit(day, client, score):
    """Count a finished run. Only a browser's first run of the day counts."""
    score = max(0, min(MAX_SCORE, int(score)))
    scores = _day_scores(day)
    key = day.isoformat()
    with _lock:
        if client in scores:
            return False
        scores[client] = score
    t = _db()
    if t is not None:
        try:
            with rarity.store.engine.begin() as c:
                c.execute(t.insert().values(day=key, client=client, score=score))
        except Exception as e:  # pragma: no cover - a duplicate from another worker, or the DB is down
            log.info("Brawlogy daily score not saved (%s)", e)
    return True
