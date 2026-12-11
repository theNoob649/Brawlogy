"""Campaign: the Spellbook map, a stage scored in stars, guardian fights
(won and lost) and the Nullmancer's phases."""
import json

from conftest import prompt_by_text, answers_by_tier


def cast(pg, text):
    pg.fill("#so-input", text)
    pg.press("#so-input", "Enter")


def rarest(pg, used):
    """The rarest answers to the prompt on screen, skipping ones already cast."""
    p = prompt_by_text(pg.text_content("#so-prompt .prompt-text").strip(), narrow=False)
    tiers = answers_by_tier(p)
    out = []
    for t in sorted(tiers, reverse=True):
        out += [n for n in tiers[t] if n not in used]
    return out


def seed(pg, nodes, xp=0):
    """Give this browser a campaign save, then reload."""
    pg.evaluate("""([nodes, xp]) => {
        const s = JSON.parse(localStorage.getItem('brawlogy:save') || '{}');
        s.camp = { xp, nodes };
        localStorage.setItem('brawlogy:save', JSON.stringify(s));
    }""", [nodes, xp])
    pg.reload()
    pg.wait_for_selector("#s-menu:not([hidden])")


def cleared(*ids, stars=1):
    return {i: {"stars": stars, "best": 1000, "plays": 1} for i in ids}


GUARDIANS = ["wilds:g", "atlas:g", "stage:g", "peaks:g", "colosseum:g"]


def play_wave(pg, used, n=3):
    """Cast the n rarest answers this wave, one page each."""
    pg.wait_for_selector("#so-input:enabled", timeout=15000)
    for name in rarest(pg, used)[:n]:
        if pg.is_disabled("#so-input"):
            break
        used.add(name)
        cast(pg, name)
        pg.wait_for_selector("#so-weave:not([hidden])", timeout=5000)
        pg.keyboard.press("Enter")
        pg.wait_for_selector("#so-weave", state="hidden", timeout=3000)
        pg.wait_for_timeout(150)


def test_map_and_stage(open_page):
    pg = open_page("/play")
    assert pg.is_visible("#menu-camp")
    pg.click("#menu-camp")
    pg.wait_for_selector("#s-camp:not([hidden])")
    nodes = pg.locator("#cp-nodes .cp-node")
    assert nodes.count() == 6
    assert "locked" not in nodes.nth(0).get_attribute("class")
    assert all("locked" in nodes.nth(i).get_attribute("class") for i in range(1, 6))
    rows = pg.locator("#cp-region .cr-node")
    assert rows.count() == 3
    assert pg.locator("#cp-region .cr-node >> nth=1 >> button").is_disabled()
    assert pg.locator("#cp-region .cr-node >> nth=2 >> button").is_disabled()

    # A locked region says what opens it.
    nodes.nth(1).click()
    assert "Defeat Thornback" in pg.inner_text("#cp-region")
    nodes.nth(0).click()

    # Stage I: three rounds of Animals.
    pg.click("#cp-region .cr-node >> nth=0 >> button")
    used = set()
    for r in range(3):
        play_wave(pg, used)
        if r < 2:
            pg.wait_for_selector("#s-solo-sum:not([hidden])", timeout=12000)
            pg.click("#sum-next")
    pg.wait_for_selector("#s-solo-sum:not([hidden])", timeout=12000)
    assert "RESULTS" in pg.inner_text("#sum-next")
    pg.click("#sum-next")
    pg.wait_for_selector("#s-camp-end:not([hidden])", timeout=8000)
    assert pg.inner_text("#ce-title") == "STAGE CLEARED"
    pg.wait_for_function("() => document.querySelectorAll('#ce-stars i.on').length >= 1", timeout=5000)
    save = pg.evaluate("() => window.Brawlogy.save.camp")
    assert save["nodes"]["wilds:0"]["stars"] >= 1 and save["xp"] > 0
    assert "STAGE II" in pg.inner_text("#ce-next").upper()

    # Replaying works; fleeing goes back to the map, where Stage II is open
    # and the guardian still isn't.
    pg.click("#ce-retry")
    pg.wait_for_selector("#s-solo:not([hidden])")
    pg.click("#btn-leave")
    pg.click("#leave-yes")
    pg.wait_for_selector("#s-camp:not([hidden])")
    assert not pg.locator("#cp-region .cr-node >> nth=1 >> button").is_disabled()
    assert pg.locator("#cp-region .cr-node >> nth=2 >> button").is_disabled()
    assert not pg.evaluate("() => localStorage.getItem('brawlogy:draft')")  # campaign runs leave no solo draft


def test_guardian_win(open_page):
    pg = open_page("/play")
    seed(pg, cleared("wilds:0", "wilds:1"))
    pg.click("#menu-camp")
    pg.wait_for_selector("#s-camp:not([hidden])")
    fight = pg.locator("#cp-region .cr-node.fight button")
    assert not fight.is_disabled()
    fight.click()
    pg.wait_for_selector("#so-intro:not([hidden])")
    assert "THORNBACK" in pg.inner_text("#bi-n")
    pg.click("#so-intro")  # tap skips the intro
    assert pg.is_visible("#so-boss") and pg.is_visible("#so-you")
    assert pg.evaluate("() => document.body.classList.contains('bossfight')")
    used = set()
    for _ in range(4):
        play_wave(pg, used)
        pg.wait_for_function("() => !document.querySelector('#s-solo-sum').hidden || !document.querySelector('#s-camp-end').hidden", timeout=15000)
        if pg.is_visible("#s-camp-end"):
            break
        assert "WAVE" in pg.inner_text("#sum-title")
        pg.click("#sum-next")
    pg.wait_for_selector("#s-camp-end:not([hidden])", timeout=8000)
    assert pg.inner_text("#ce-title") == "GUARDIAN DEFEATED"
    assert "Moss Orb" in pg.inner_text("#ce-rewards")
    assert "Sunken Atlas" in pg.inner_text("#ce-rewards")
    s = pg.evaluate("() => window.Brawlogy.save")
    assert s["ach"].get("cp-wilds")
    assert not pg.evaluate("() => document.body.classList.contains('bossfight')")
    pg.click("#ce-next")
    pg.wait_for_selector("#s-camp:not([hidden])")
    assert "locked" not in pg.locator("#cp-nodes .cp-node >> nth=1").get_attribute("class")


def test_guardian_knocks_you_out(open_page):
    pg = open_page("/play")
    seed(pg, cleared("wilds:0", "wilds:1"))
    pg.click("#menu-camp")
    pg.click("#cp-region .cr-node.fight button")
    pg.click("#so-intro")
    pg.wait_for_selector("#so-input:enabled", timeout=10000)
    # One hit from the boss is all you have left, and it's about to strike.
    pg.evaluate("() => { const b = window.Brawlogy.solo.boss; b.you = 3; b.charge = 0.97; }")
    pg.wait_for_selector("#s-camp-end:not([hidden])", timeout=8000)
    assert pg.inner_text("#ce-title") == "KNOCKED OUT"
    assert pg.inner_text("#ce-retry") == "TRY AGAIN"
    assert not pg.evaluate("() => window.Brawlogy.save.camp.nodes['wilds:g'].stars")


def test_nullmancer_phases(open_page):
    pg = open_page("/play", 390, 844)
    nodes = cleared(*[f"{r}:{n}" for r in ("wilds", "atlas", "stage", "peaks", "colosseum") for n in (0, 1)])
    nodes.update(cleared(*GUARDIANS))
    seed(pg, nodes)
    pg.click("#menu-camp")
    pg.wait_for_selector("#s-camp:not([hidden])")
    spire = pg.locator("#cp-nodes .cp-node.spire")
    assert "locked" not in spire.get_attribute("class")
    assert "sel" in spire.get_attribute("class")  # the map opens on the furthest region
    pg.click("#cp-region .cr-node.fight button")
    pg.click("#so-intro")
    pg.wait_for_selector("#so-input:enabled", timeout=10000)
    # Hurt it to just above two thirds, so the next spell starts phase 2.
    pg.evaluate("() => { const b = window.Brawlogy.solo.boss; b.hp = b.shownHp = Math.ceil(b.max * 2 / 3) + 1; b.charge = 0; }")
    used = set()
    name = rarest(pg, used)[0]
    cast(pg, name)
    pg.wait_for_selector("#so-weave:not([hidden])", timeout=5000)
    pg.keyboard.press("Enter")
    pg.wait_for_selector("#so-phase:not([hidden])", timeout=6000)
    assert "PHASE 2" in pg.inner_text("#ph-t")
    assert pg.evaluate("() => window.Brawlogy.solo.boss.phase") == 1
    # Finish it off.
    pg.evaluate("() => { const b = window.Brawlogy.solo.boss; b.hp = b.shownHp = 1; b.you = b.youMax; b.charge = 0; }")
    used.add(name)
    for n in rarest(pg, used)[:2]:
        if pg.is_visible("#s-camp-end") or pg.is_disabled("#so-input"):
            break
        cast(pg, n)
        pg.wait_for_selector("#so-weave:not([hidden])", timeout=5000)
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(300)
    pg.wait_for_selector("#s-camp-end:not([hidden])", timeout=10000)
    assert pg.inner_text("#ce-title") == "THE SPIRE FALLS"
    s = pg.evaluate("() => window.Brawlogy.save")
    assert s["ach"].get("cp-spire")
    assert s["camp"]["nodes"]["spire:g"]["stars"] == 3
    # No sideways scrolling on a phone.
    assert pg.evaluate("() => document.documentElement.scrollWidth <= window.innerWidth")
