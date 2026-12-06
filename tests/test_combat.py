"""Combat room: 3 mages (one phone-sized on polling) cast answers as spells.
Checks aiming, damage, Staff Smack, Mend, auto-fire, a knock-out, and the
end of the fight."""
from brawlogy.rooms import COMBAT_HP, COMBAT_SPELLS
from conftest import FAKE_REASON, answers_by_tier, fast_forward, room, state, wait_phase


def test_combat_starts_with_two(make_room):
    code, (A, B) = make_room(2, "combat")
    assert B.is_hidden("#set-brawl-row")
    assert A.is_enabled("#lb-start")


def test_combat_game(make_room):
    code, (A, B, C) = make_room(3, "combat")
    A.click("#lb-start")
    for pg in (A, B, C):
        pg.wait_for_selector("#s-combat:not([hidden])", timeout=8000)
    wait_phase(A, "fight", timeout=10000)
    r = room(code)
    me = {n: state(pg)["you"] for n, pg in zip("ABC", (A, B, C))}
    pages = {"A": A, "B": B, "C": C}
    tiers = answers_by_tier(r.prompt)
    used = set()

    def hp(n):
        return r.combat["f"][me[n]]["hp"]

    def answer(lo, hi=5):
        """An unused answer of the highest tier in [lo, hi]."""
        for t in range(hi, lo - 1, -1):
            for a in tiers.get(t, []):
                if a not in used:
                    used.add(a)
                    return a, t
        raise AssertionError(f"no answer of tier {lo}..{hi} left on {r.prompt.text!r}")

    def cast(n, text):
        pg = pages[n]
        pg.wait_for_selector("#cb-input:enabled", timeout=8000)
        pg.fill("#cb-input", text)
        pg.press("#cb-input", "Enter")

    def wait_hp(n, want):
        A.wait_for_function("([pid, hp]) => window.Brawlogy.state.combat.fighters.find(f => f.id === pid).hp === hp",
                            arg=[me[n], want], timeout=6000)

    # A aims at B and casts an Arcane Bolt from a charge of tier 2 or more.
    A.click(f"#cb-fighters .cb-f[data-pid='{me['B']}']")
    A.wait_for_function("(t) => window.Brawlogy.state.combat.target === t", arg=me["B"], timeout=5000)
    a, t = answer(2)
    a_first = a
    cast("A", a)
    A.wait_for_selector("#cb-picker:not([hidden])", timeout=6000)
    assert A.locator("#cb-spells .cb-sp.locked").count() == 5 - t  # spells above the tier are locked
    A.keyboard.press("3")
    wait_hp("B", COMBAT_HP - COMBAT_SPELLS[2]["dmg"])
    assert hp("C") == COMBAT_HP and hp("A") == COMBAT_HP

    # B casts a Cantrip: a Staff Smack fires at once at the healthiest foe (C).
    a, _ = answer(0, 0)
    cast("B", a)
    B.wait_for_function("() => document.querySelector('#cb-msg').textContent.includes('Staff Smack')", timeout=6000)
    wait_hp("C", COMBAT_HP - COMBAT_SPELLS[0]["dmg"])

    # B mends.
    a, _ = answer(1)
    cast("B", a)
    B.wait_for_selector("#cb-picker:not([hidden])", timeout=6000)
    B.keyboard.press("2")
    wait_hp("B", COMBAT_HP - COMBAT_SPELLS[2]["dmg"] + COMBAT_SPELLS[1]["heal"])

    # C (phone, polling): an unlisted answer fizzles with the judge's reason.
    cast("C", "qwertyzz")
    C.wait_for_function("(r) => document.querySelector('#cb-msg').textContent.includes(r)",
                        arg=FAKE_REASON, timeout=12000)

    # C leaves a charge alone: it fires its strongest attack by itself.
    before = hp("A") + hp("B")
    a, _ = answer(2)
    cast("C", a)
    C.wait_for_selector("#cb-picker:not([hidden])", timeout=6000)
    C.wait_for_selector("#cb-picker", state="hidden", timeout=8000)
    A.wait_for_function("(b) => { const f = window.Brawlogy.state.combat.fighters; return f[0].hp + f[1].hp + f[2].hp < b; }",
                        arg=before + hp("C"), timeout=6000)

    # Knock B out: drop B to 5 HP (skipping a long fight), then A hits with Enter.
    with r.lock:
        r.combat["f"][me["B"]]["hp"] = 5
        r.bump()
    a, _ = answer(2)
    cast("A", a)
    A.wait_for_selector("#cb-picker:not([hidden])", timeout=6000)
    A.keyboard.press("Enter")
    B.wait_for_selector("#cb-out:not([hidden])", timeout=8000)
    assert B.is_hidden("#cb-form")
    assert not r.combat["f"][me["B"]]["alive"]
    assert r.phase == "fight"  # two mages are still standing

    # A repeat is refused.
    cast("A", a_first)
    A.wait_for_function("() => /already/i.test(document.querySelector('#cb-msg').textContent)", timeout=5000)

    # Run the waves out to the end of the fight.
    for _ in range(20):
        ph = state(A)["phase"]
        if ph in ("fight_end", "final"):
            break
        fast_forward(code)
        A.wait_for_function("(ph) => window.Brawlogy.state.phase !== ph", arg=ph, timeout=8000)
    wait_phase(A, "fight_end", timeout=10000)
    A.wait_for_selector("#cb-banner:not([hidden])", timeout=5000)
    assert A.is_visible("#cb-skip") and B.is_hidden("#cb-skip")
    A.click("#cb-skip")
    for pg in (A, B, C):
        pg.wait_for_selector("#s-final:not([hidden])", timeout=10000)
    board = A.locator("#fn-board li")
    assert board.count() == 3
    assert "Morgana" in board.nth(2).inner_text()  # out first, ranked last
    A.click("#fn-again")
    A.wait_for_selector("#s-lobby:not([hidden])", timeout=8000)
    assert state(A)["settings"]["mode"] == "combat"
