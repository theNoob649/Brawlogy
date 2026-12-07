"""Prompts are dealt like a shuffled deck: each comes up once before any repeats."""
import random

from brawlogy import content


def test_every_prompt_once_before_a_repeat():
    rng = random.Random(1)
    for key, pack in content.PACKS.items():
        n = len(pack.prompts)
        decks, played = {}, []
        for _ in range(n * 3):
            played.append(content.deal(key, decks, played, rng).id)
        for c in range(3):
            assert len(set(played[c * n:(c + 1) * n])) == n, key
        # a new shuffle never opens with a prompt from the end of the last one
        for c in (1, 2):
            tail = played[c * n - max(1, n // 3):c * n]
            assert played[c * n] not in tail


def test_order_changes_between_shuffles():
    rng = random.Random(2)
    decks, played = {}, []
    n = len(content.PACKS["animals"].prompts)
    for _ in range(n * 2):
        played.append(content.deal("animals", decks, played, rng).id)
    assert played[:n] != played[n:]


def test_unplayed_prompts_come_first():
    pack = content.PACKS["food"].prompts
    seen = [p.id for p in pack[:5]]
    decks = {}
    first = [content.deal("food", decks, seen).id for _ in range(len(pack) - 5)]
    assert not set(first) & set(seen)


def test_random_pack_deals_every_pack_before_a_repeat():
    rng = random.Random(3)
    decks, played, packs = {}, [], []
    for _ in range(len(content.PACKS) * 2):
        p = content.deal("random", decks, played, rng)
        played.append(p.id)
        packs.append(p.pack)
    k = len(content.PACKS)
    assert set(packs[:k]) == set(content.PACKS) == set(packs[k:])
    assert packs[k] != packs[k - 1]


def test_bad_decks_from_a_client_are_ignored():
    decks = {"animals": ["nope", 5, None], content.RANDOM_DECK: ["fake"]}
    assert content.deal("animals", decks).pack == "animals"
    assert content.deal("random", {"*": "x"}).pack in content.PACKS


def test_round_tokens_survive_a_restart(monkeypatch):
    """Two server processes (a restart, or old and new during a deploy) must
    accept each other's round tokens."""
    from brawlogy.site import create_app
    monkeypatch.delenv("BRAWLOGY_SECRET", raising=False)
    monkeypatch.delenv("SECRET_KEY", raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key-not-real")
    a, b = create_app().test_client(), create_app().test_client()
    r = a.post("/api/solo/round", json={"pack": "animals"}).get_json()
    out = b.post("/api/solo/check", json={"token": r["token"], "text": "zzzz"})
    assert out.status_code != 410
