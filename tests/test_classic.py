"""Classic room: 3 mages (one phone-sized on polling), a shared spell starts a
Brawl, everyone sees the brawl answers, then the game runs to the final board."""
from conftest import FAKE_REASON, fast_forward, prompt_by_text, state, wait_phase


def cast(pg, text, box="#mp-input"):
    pg.fill(box, text)
    pg.press(box, "Enter")
    pg.wait_for_timeout(150)


def test_classic_room_with_brawl(make_room):
    code, (A, B, C) = make_room(3, "classic")
    me = {n: None for n in "ABC"}

    # Lobby: only the host can change settings.
    assert C.is_disabled("#set-rounds button[data-v='5']")
    assert A.is_enabled("#set-rounds button[data-v='5']")

    A.click("#lb-start")
    for pg in (A, B, C):
        pg.wait_for_selector("#s-mp:not([hidden])", timeout=8000)
        pg.wait_for_selector("#mp-input:enabled", timeout=10000)
    for n, pg in zip("ABC", (A, B, C)):
        me[n] = state(pg)["you"]
    p = prompt_by_text(A.text_content("#mp-prompt .prompt-text").strip())
    ans = [a.name for a in p.answers]

    # A and B both cast ans[0] -> a Brawl between them. C casts something
    # nobody else does, and an unlisted answer the fake judge rejects.
    cast(A, ans[0]); cast(B, ans[0])
    cast(A, ans[1]); cast(C, ans[-1])
    cast(C, "notananimalxyz")
    C.wait_for_function("(r) => document.querySelector('#mp-msg').textContent.includes(r)",
                        arg=FAKE_REASON, timeout=12000)
    A.wait_for_function("() => document.querySelectorAll('#mp-cards .card').length >= 2", timeout=6000)
    cast(A, ans[0])  # a repeat
    A.wait_for_function("() => /already/i.test(document.querySelector('#mp-msg').textContent)", timeout=4000)

    # End the round; the reveal shows, then the Brawl.
    fast_forward(code)
    for pg in (A, B, C):
        pg.wait_for_selector("#s-reveal:not([hidden])", timeout=15000)
    A.wait_for_selector("#rv-skip:not([hidden])", timeout=5000)
    assert C.is_hidden("#rv-skip")  # only the host can skip
    A.click("#rv-skip")
    s = wait_phase(A, "brawl_intro", "brawl")
    b = s["brawl"]
    assert sorted(b["duelists"]) == sorted([me["A"], me["B"]])
    for pg in (A, B, C):
        pg.wait_for_selector("#s-brawl:not([hidden])", timeout=8000)
    wait_phase(A, "brawl", timeout=10000)
    A.wait_for_selector("#br-controls:not([hidden])", timeout=8000)
    assert C.is_hidden("#br-controls")  # spectators only watch

    bp = prompt_by_text(b["prompt"])
    bans = [a.name for a in bp.answers]
    cast(A, bans[0], "#br-input"); cast(A, bans[1], "#br-input")
    cast(B, bans[2], "#br-input")
    A.wait_for_function("(n) => (window.Brawlogy.state.brawl.counts || {})[n] === 2", arg=me["A"], timeout=8000)

    # Brawl over: everyone, spectator included, sees both duelists' spells
    # and the answers nobody said.
    fast_forward(code)
    for pg in (A, B, C):
        wait_phase(pg, "brawl_end")
        pg.wait_for_selector("#br-answers:not([hidden])", timeout=6000)
    rows = C.locator("#br-answers .bra-row")
    text = C.inner_text("#br-answers").lower()
    for name in (bans[0], bans[1], bans[2]):
        assert name.lower() in text
    assert "nobody said" in text
    assert rows.count() == 3
    assert A.locator("#br-answers .bra-row.win").count() == 1
    assert state(A)["brawl"]["winners"] == [me["A"]]

    # Through the scores and the last two rounds to the final board.
    for _ in range(40):
        ph = state(A)["phase"]
        if ph == "final":
            break
        fast_forward(code)
        A.wait_for_function("(ph) => window.Brawlogy.state.phase !== ph", arg=ph, timeout=8000)
    for pg in (A, B, C):
        pg.wait_for_selector("#s-final:not([hidden])", timeout=10000)
    assert A.locator("#fn-board li").count() == 3
    assert state(A)["round"] == 3
    save = A.evaluate("() => Brawlogy.save")
    assert save["mp"]["games"] == 1 and save["mp"]["brawlsWon"] == 1

    # Play again: back to the lobby, then the host kicks C and B leaves.
    assert B.is_hidden("#fn-again")
    A.click("#fn-again")
    for pg in (A, B, C):
        pg.wait_for_selector("#s-lobby:not([hidden])", timeout=8000)
    A.click("#lb-players li:nth-child(3) .kick")
    A.click("#lb-players li:nth-child(3) .kick")  # second click confirms
    C.wait_for_selector("#s-menu:not([hidden])", timeout=8000)
    B.click("#lb-leave")
    B.wait_for_selector("#s-menu:not([hidden])", timeout=5000)
    A.wait_for_function("() => document.querySelectorAll('#lb-players li').length === 1", timeout=8000)
    assert A.is_disabled("#lb-start")
