"""The rarity database: how often each answer has been given to each prompt,
and the spell tier that earns.

Rarity = the share of players who gave an answer when they played that
prompt. Each prompt starts from seeded shares (the tier lines in the pack
files) worth SEED_WEIGHT pretend plays, so real counts take over smoothly as
people play: after a few thousand plays the seed barely matters.

    share >= 50%      Cantrip
    25% to 50%        Minor Hex
    10% to 25%        Enchantment
    3% to 10%         Ritual
    0.5% to 3%        Archmagic
    under 0.5%        One in a Brawlogy

Counts live in memory and are written to the database in batches by a
background thread, so recording never blocks a request. Storage:
BRAWLOGY_DATABASE_URL, else DATABASE_URL (Postgres), else a SQLite file
(BRAWLOGY_DB_PATH, default brawlogy/brawlogy.db). If none of that works the
counts stay in memory only.
"""

import logging
import os
import threading
import time

log = logging.getLogger("brawlogy")

TIERS = [
    {"key": "cantrip", "name": "Cantrip", "points": 100, "color": "#9AA0B4"},
    {"key": "minor-hex", "name": "Minor Hex", "points": 300, "color": "#6FCF4A"},
    {"key": "enchantment", "name": "Enchantment", "points": 700, "color": "#3D7BFF"},
    {"key": "ritual", "name": "Ritual", "points": 1500, "color": "#A24DFF"},
    {"key": "archmagic", "name": "Archmagic", "points": 3000, "color": "#FF7A2F"},
    {"key": "one", "name": "One in a Brawlogy", "points": 6000, "color": "#FF3EB5"},
]
THRESHOLDS = [0.5, 0.25, 0.10, 0.03, 0.005]
SEED_WEIGHT = 300
FLUSH_EVERY = 5.0


def tier_for_share(share):
    for i, t in enumerate(THRESHOLDS):
        if share >= t:
            return i
    return len(THRESHOLDS)


def _db_url():
    url = os.environ.get("BRAWLOGY_DATABASE_URL", "").strip() or os.environ.get("DATABASE_URL", "").strip()
    if url:
        if url.startswith("postgres://"):
            url = "postgresql+psycopg://" + url[len("postgres://"):]
        elif url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://"):]
        return url
    path = os.environ.get("BRAWLOGY_DB_PATH", "").strip() or os.path.join(os.path.dirname(__file__), "brawlogy.db")
    return "sqlite:///" + path


class Store:
    def __init__(self):
        self.lock = threading.Lock()
        self.plays = {}         # prompt id -> real plays
        self.counts = {}        # prompt id -> {answer key: real count}
        self.pending_plays = {}
        self.pending_counts = {}
        self.engine = None
        self.tables = None
        self.thread = None
        self.ready = False

    # ---------------- storage ----------------
    def init(self):
        if self.ready:
            return
        self.ready = True
        try:
            from sqlalchemy import Column, Integer, MetaData, String, Table, create_engine, select

            url = _db_url()
            md = MetaData()
            plays = Table("bl_prompt_plays", md,
                          Column("prompt_id", String(120), primary_key=True),
                          Column("plays", Integer, nullable=False, default=0))
            counts = Table("bl_answer_counts", md,
                           Column("prompt_id", String(120), primary_key=True),
                           Column("answer", String(120), primary_key=True),
                           Column("count", Integer, nullable=False, default=0))
            kw = {"pool_pre_ping": True}
            if url.startswith("sqlite"):
                kw["connect_args"] = {"check_same_thread": False, "timeout": 15}
            engine = create_engine(url, **kw)
            md.create_all(engine)
            with engine.connect() as c:
                for pid, n in c.execute(select(plays.c.prompt_id, plays.c.plays)):
                    self.plays[pid] = n
                for pid, ans, n in c.execute(select(counts.c.prompt_id, counts.c.answer, counts.c["count"])):
                    self.counts.setdefault(pid, {})[ans] = n
            self.engine, self.tables = engine, (plays, counts)
            log.info("Brawlogy rarity counts: %s (%d prompts played)", engine.dialect.name, len(self.plays))
        except Exception as e:  # pragma: no cover - depends on the host
            log.warning("Brawlogy rarity counts are in memory only (%s)", e)
            self.engine = None

    def _ensure_thread(self):
        if self.engine is None or (self.thread and self.thread.is_alive()):
            return
        self.thread = threading.Thread(target=self._loop, name="brawlogy-flush", daemon=True)
        self.thread.start()

    def _loop(self):
        while True:
            time.sleep(FLUSH_EVERY)
            try:
                self.flush()
            except Exception as e:  # pragma: no cover
                log.warning("Brawlogy flush failed: %s", e)

    def flush(self):
        if self.engine is None:
            return
        with self.lock:
            plays, counts = self.pending_plays, self.pending_counts
            self.pending_plays, self.pending_counts = {}, {}
        if not plays and not counts:
            return
        t_plays, t_counts = self.tables
        if self.engine.dialect.name == "postgresql":
            from sqlalchemy.dialects.postgresql import insert
        else:
            from sqlalchemy.dialects.sqlite import insert
        try:
            with self.engine.begin() as c:
                if plays:
                    ins = insert(t_plays).values([{"prompt_id": k, "plays": v} for k, v in plays.items()])
                    c.execute(ins.on_conflict_do_update(index_elements=["prompt_id"],
                                                        set_={"plays": t_plays.c.plays + ins.excluded.plays}))
                rows = [{"prompt_id": p, "answer": a, "count": n} for (p, a), n in counts.items()]
                for i in range(0, len(rows), 500):
                    ins = insert(t_counts).values(rows[i:i + 500])
                    c.execute(ins.on_conflict_do_update(
                        index_elements=["prompt_id", "answer"],
                        set_={"count": t_counts.c["count"] + ins.excluded["count"]}))
        except Exception:
            # Put the batch back so it's retried next time.
            with self.lock:
                for k, v in plays.items():
                    self.pending_plays[k] = self.pending_plays.get(k, 0) + v
                for k, v in counts.items():
                    self.pending_counts[k] = self.pending_counts.get(k, 0) + v
            raise

    # ---------------- reading ----------------
    def share(self, prompt, answer):
        plays = self.plays.get(prompt.id, 0)
        n = self.counts.get(prompt.id, {}).get(answer.key, 0)
        return (answer.seed * SEED_WEIGHT + n) / (SEED_WEIGHT + plays)

    def tier(self, prompt, answer):
        return tier_for_share(self.share(prompt, answer))

    # ---------------- writing ----------------
    def record(self, prompt, keys):
        """One player's valid answers for one play of a prompt."""
        keys = {k for k in keys if k in prompt.by_key}
        if not keys:
            return
        with self.lock:
            self.plays[prompt.id] = self.plays.get(prompt.id, 0) + 1
            self.pending_plays[prompt.id] = self.pending_plays.get(prompt.id, 0) + 1
            row = self.counts.setdefault(prompt.id, {})
            for k in keys:
                row[k] = row.get(k, 0) + 1
                self.pending_counts[(prompt.id, k)] = self.pending_counts.get((prompt.id, k), 0) + 1
        self._ensure_thread()


store = Store()


def spell(prompt, answer):
    """The tier info for an answer right now."""
    t = store.tier(prompt, answer)
    return t, TIERS[t]["points"], store.share(prompt, answer)
