"""The new screens in a real browser: settings, quick chat, I'M DONE, the
round podium and awards, bots in the lobby, the wardrobe and the Daily Spell."""
from conftest import fast_forward, join_form, prompt_by_text, room, state, wait_phase


def test_settings_persist_and_hide_the_code(open_page):
    pg = open_page("/play")
    pg.click("#btn-settings")
    pg.wait_for_selector("#m-settings:not([hidden])")
    pg.fill("#opt-music", "40")
    pg.dispatch_event("#opt-music", "input")
    assert pg.inner_text("#opt-music-v").strip() == "40%"
    pg.check("#opt-hide", force=True)
    pg.check("#opt-calm", force=True)
    pg.click("#m-settings [data-close]")
    assert pg.evaluate("() => document.body.classList.contains('calm')")
    pg.reload()
    pg.wait_for_selector("#app")
    prefs = pg.evaluate("() => JSON.parse(localStorage.getItem('brawlogy:prefs'))")
    assert prefs["vol"]["music"] == 40 and prefs["hideCode"] and prefs["calm"]
    # With the code hidden, the lobby shows dots until SHOW is tapped.
    pg.click("[data-go=create]")
    join_form(pg, "Merlin", 0)
    pg.wait_for_function("() => window.Brawlogy.state && window.Brawlogy.state.code")
    code = state(pg)["code"]
    assert code not in pg.inner_text("#lb-code")
    pg.click("#lb-peek")
    pg.wait_for_function("(c) => document.querySelector('#lb-code').textContent.includes(c)", arg=code)


def test_done_chat_podium_and_awards(make_room):
    code, (A, B) = make_room(2)
    A.click("#lb-start")
    wait_phase(A, "round")
    A.wait_for_selector("#mp-input:enabled", timeout=10000)
    r = room(code)
    ans = sorted(r.prompt.answers, key=lambda a: a.line)
    for pg, names in ((A, [ans[-1].name, ans[0].name]), (B, [ans[0].name, ans[1].name])):
        for n in names:
            pg.fill("#mp-input", n)
            pg.press("#mp-input", "Enter")
            pg.wait_for_timeout(150)
    # Quick chat: a preset only, shown to the other mage.
    A.click("#qc-btn")
    A.click("#qc-tray button[data-k=gg]")
    B.wait_for_selector(".qc-bubble, .qc-row", timeout=4000)
    # Both tap I'M DONE: the round ends early.
    A.wait_for_function("() => window.Brawlogy.state.players.every((p) => p.count > 0)", timeout=6000)
    A.click("#mp-done")
    B.wait_for_function("() => /1 of 2/.test(document.querySelector('#mp-done-n').textContent)", timeout=6000)
    B.click("#mp-done")
    s = wait_phase(A, "reveal", timeout=8000)
    assert s["top"][0]["name"] == ans[-1].name and s["top"][0]["bonus"] > 0
    A.wait_for_selector("#rv-top:not([hidden]) .rv-spot.r1 .tag", timeout=4000)
    for _ in range(80):
        if state(A)["phase"] == "final":
            break
        fast_forward(code)
        A.wait_for_timeout(120)
    wait_phase(A, "final")
    A.wait_for_selector("#fn-awards:not([hidden]) .award", timeout=6000)
    assert "RAREST SPELL" in A.inner_text("#fn-awards")


def test_host_adds_and_removes_a_bot(open_page):
    A = open_page("/play?create=1")
    join_form(A, "Merlin", 0)
    A.wait_for_function("() => window.Brawlogy.state && window.Brawlogy.state.code")
    A.click("#lb-addbot")
    A.wait_for_selector("#lb-players li.bot .bot-b", timeout=6000)
    assert not A.is_disabled("#lb-start")  # a bot makes two
    A.click("#lb-players li.bot .kick")
    A.wait_for_function("() => window.Brawlogy.state.players.length === 1", timeout=6000)


def test_wardrobe_locks_and_dresses(open_page):
    pg = open_page("/play")
    pg.click("[data-go=create]")
    pg.click("#f-wardrobe")
    pg.wait_for_selector("#m-wardrobe:not([hidden])")
    assert pg.locator("#wd-slots .wd-opt.locked").count() > 10  # a new mage has earned nothing yet
    pg.click("#m-wardrobe [data-close]")
    pg.evaluate("() => { window.Brawlogy.save.ach.one = Date.now(); }")
    pg.click("#f-wardrobe")
    aura = pg.locator("#wd-slots .wd-slot").nth(3).locator(".wd-opt:not(.locked)").last
    aura.click()
    pg.click("#m-wardrobe [data-close]")
    join_form(pg, "Merlin", 0)
    pg.wait_for_function("() => window.Brawlogy.state && window.Brawlogy.state.players.length")
    assert state(pg)["players"][0]["look"] == {"aura": "prism"}


def test_daily_spell_banner_and_run(open_page):
    pg = open_page("/play")
    pg.wait_for_selector("#daily:not([hidden])", timeout=8000)
    assert "DAILY SPELL" in pg.inner_text("#daily")
    pg.click("#dl-play")
    for _ in range(3):
        pg.wait_for_selector("#so-input:enabled", timeout=15000)
        assert "DAILY" in pg.inner_text("#so-round")
        p = prompt_by_text(pg.text_content("#so-prompt .prompt-text").strip())
        for a in sorted(p.answers, key=lambda a: a.line)[:3]:  # three pages fill the grimoire
            pg.fill("#so-input", a.name)
            pg.press("#so-input", "Enter")
            pg.wait_for_timeout(2400)
        pg.wait_for_selector("#s-solo-sum:not([hidden])", timeout=40000)
        pg.wait_for_timeout(1200)
        pg.click("#sum-next")
    pg.wait_for_selector("#s-solo-end:not([hidden]) #end-share:not([hidden])", timeout=10000)
    pg.wait_for_function("() => !/Comparing/.test(document.querySelector('#end-rank').textContent)", timeout=8000)
    d = pg.evaluate("() => window.Brawlogy.save.daily")
    h = list(d["history"].values())[0]
    assert d["streak"] == 1 and len(h["grid"]) == 3 and h["score"] > 0
    pg.click("#s-solo-end [data-go=menu]")
    pg.wait_for_selector("#daily.done #dl-share:not([hidden])", timeout=6000)
