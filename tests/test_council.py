"""Council room: 3 mages take turns; one casts, the other two vote, and the
share who never heard of the spell sets its tier."""
from brawlogy.rooms import council_tier
from conftest import FAKE_REASON, fast_forward, prompt_by_text, state, wait_phase


def test_council_needs_three(make_room):
    code, (A, B) = make_room(2, "council")
    assert B.is_hidden("#set-brawl-row")  # no Brawls in Council
    assert A.is_disabled("#lb-start")


def test_council_game(make_room):
    code, pages = make_room(3, "council")
    A = pages[0]
    assert A.is_enabled("#lb-start")
    by_id = {state(pg)["you"]: pg for pg in pages}
    A.click("#lb-start")
    for pg in pages:
        pg.wait_for_selector("#s-council:not([hidden])", timeout=8000)

    # Every split of two votes: both know it, one each, nobody knows it.
    vote_plans = [(True, True), (True, False), (False, False)]
    turns = 0
    timed_out = False
    while True:
        s = wait_phase(A, "c_cast", "scores", "final", timeout=20000)
        if s["phase"] == "final":
            break
        if s["phase"] == "scores":
            A.click("#sc-skip")
            A.wait_for_function("() => window.Brawlogy.state.phase !== 'scores'", timeout=8000)
            continue
        caster = by_id[s["council"]["caster"]]
        watchers = [pg for pg in pages if pg is not caster]
        caster.wait_for_selector("#cn-input:enabled", timeout=6000)
        assert all(w.is_hidden("#cn-form") for w in watchers)

        if s["round"] == 2 and not timed_out:
            # This caster lets the clock run out: no spell, no vote.
            timed_out = True
            fast_forward(code)
            s = wait_phase(A, "c_result")
            res = s["council"]["result"]
            assert res["how"] == "none" and res["spell"] is None and res["points"] == 0
            A.click("#cn-skip")
            A.wait_for_function("() => window.Brawlogy.state.phase !== 'c_result'", timeout=8000)
            continue

        p = prompt_by_text(s["prompt"]["text"])
        # A fizzle (the fake judge's reason shows), a repeat, then a fresh spell.
        caster.fill("#cn-input", "qwertyzz")
        caster.press("#cn-input", "Enter")
        caster.wait_for_function("(r) => document.querySelector('#cn-msg').textContent.includes(r)",
                                 arg=FAKE_REASON, timeout=12000)
        used = [r["spell"] for r in s["council"]["done"] if r.get("spell")]
        if used:
            caster.fill("#cn-input", used[0])
            caster.press("#cn-input", "Enter")
            caster.wait_for_function("() => document.querySelector('#cn-msg').textContent.includes('already cast')",
                                     timeout=6000)
        caster.fill("#cn-input", p.answers[(turns * 3) % len(p.answers)].name)
        caster.press("#cn-input", "Enter")
        s = wait_phase(A, "c_vote", timeout=8000)
        voters = [by_id[v] for v in s["council"]["voters"]]
        assert len(voters) == 2 and caster not in voters
        assert caster.is_hidden("#cn-vote")
        plan = vote_plans[turns % 3]
        for pg, know in zip(voters, plan):
            pg.wait_for_selector("#cn-vote:not([hidden])", timeout=6000)
            pg.click("#cn-know" if know else "#cn-dunno")
            pg.wait_for_function("() => document.querySelector('#cn-know').disabled", timeout=4000)
        # The vote closes as soon as everyone has voted.
        s = wait_phase(A, "c_result", timeout=5000)
        res = s["council"]["result"]
        unknown = sum(1 for k in plan if not k)
        assert res["how"] == "council" and res["unknown"] == unknown
        assert res["tier"] == council_tier(unknown, 2)
        turns += 1
        A.click("#cn-skip")
        A.wait_for_function("() => window.Brawlogy.state.phase !== 'c_result'", timeout=8000)

    assert timed_out and turns == 8  # 3 rounds x 3 casters, one turn timed out
    for pg in pages:
        pg.wait_for_selector("#s-final:not([hidden])", timeout=10000)
    assert A.locator("#fn-board li").count() == 3
    A.click("#fn-again")
    A.wait_for_selector("#s-lobby:not([hidden])", timeout=8000)
    assert state(A)["settings"]["mode"] == "council"
