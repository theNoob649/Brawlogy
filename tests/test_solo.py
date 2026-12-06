"""Solo: a full round of Cast or Recast (3 grimoire pages), then the summary, then quitting."""
from conftest import FAKE_REASON, prompt_by_text


def cast(pg, text):
    pg.fill("#so-input", text)
    pg.press("#so-input", "Enter")


KEPT = "#so-cards .card:not(.dispelled):not(.fizzle)"


def kept(pg, n):
    pg.wait_for_function(f"() => document.querySelectorAll('{KEPT}').length === {n}", timeout=6000)


def test_solo_round(open_page):
    pg = open_page("/play")
    pg.click("[data-go=solo]")
    pg.wait_for_selector("#s-solo-setup:not([hidden])")
    pg.click(".pack[data-pack=animals]")
    pg.click("#solo-start")
    pg.wait_for_selector("#so-input:enabled", timeout=10000)
    assert "1" in pg.inner_text("#so-round")
    p = prompt_by_text(pg.text_content("#so-prompt .prompt-text").strip(), narrow=False)
    assert p.pack == "animals"
    names = [a.name for a in p.answers]

    # A listed answer weaves a spell; R dispels it and spends mana.
    orbs = pg.locator("#so-mana .orb.empty").count()
    cast(pg, names[0])
    pg.wait_for_selector("#so-weave:not([hidden])", timeout=4000)
    assert pg.inner_text("#so-weave-name").strip()
    assert "3 pages left" in pg.inner_text("#so-weave-aura").lower()
    pg.keyboard.press("r")
    pg.wait_for_selector("#so-weave", state="hidden", timeout=3000)
    assert pg.locator("#so-mana .orb.empty").count() == orbs + 1
    assert pg.inner_text("#so-count").strip() == "0 / 3"  # a recast doesn't use a page

    # A dispelled answer can't be cast again.
    cast(pg, names[0])
    pg.wait_for_function("() => document.querySelector('#so-msg').textContent.includes('already used')", timeout=4000)
    assert pg.is_hidden("#so-weave")

    # Enter keeps the woven spell: it lands as a card.
    cast(pg, names[-1])
    pg.wait_for_selector("#so-weave:not([hidden])", timeout=4000)
    pg.keyboard.press("Enter")
    kept(pg, 1)

    # An unlisted answer goes to the (fake) AI judge and fizzles with its reason.
    cast(pg, "qwertyzz")
    pg.wait_for_function("(r) => document.querySelector('#so-msg').textContent.includes(r)",
                         arg=FAKE_REASON, timeout=12000)

    # One the judge accepts becomes a spell.
    cast(pg, "ok Moon Moth Test")
    pg.wait_for_selector("#so-weave:not([hidden])", timeout=12000)
    assert "moon moth test" in pg.inner_text("#so-weave-name").lower()
    assert "2 pages left" in pg.inner_text("#so-weave-aura").lower()
    pg.keyboard.press("Enter")
    kept(pg, 2)

    # Two pages filled so far (names[-1] and Moon Moth); the fizzle took none.
    assert pg.inner_text("#so-count").strip() == "2 / 3"

    # A weave left alone casts itself onto the last page, and a full grimoire
    # ends the round long before the 25-second timer.
    cast(pg, names[len(names) // 2])
    pg.wait_for_selector("#so-weave:not([hidden])", timeout=4000)
    assert "last page left" in pg.inner_text("#so-weave-aura").lower()
    pg.wait_for_selector("#so-weave", state="hidden", timeout=6000)
    kept(pg, 3)
    assert int("".join(c for c in pg.inner_text("#so-score") if c.isdigit()) or 0) > 0
    pg.wait_for_function("() => document.querySelector('#so-msg').textContent.includes('grimoire is full')", timeout=4000)
    assert pg.is_disabled("#so-input")

    # The summary follows; Enter starts round 2.
    pg.wait_for_selector("#s-solo-sum:not([hidden])", timeout=6000)
    assert "Pages filled: 3 of 3" in pg.inner_text("#sum-trades")
    pg.wait_for_function("() => /\\d/.test(document.querySelector('#sum-points').textContent)", timeout=6000)
    pg.wait_for_timeout(1500)
    pg.keyboard.press("Enter")
    pg.wait_for_selector("#so-ready:not([hidden])", timeout=6000)
    assert "2" in pg.inner_text("#so-round")

    # LEAVE asks first, then goes to the menu; coming back offers RESUME.
    pg.click("#btn-leave")
    pg.wait_for_selector("#m-leave:not([hidden])")
    pg.click("#leave-yes")
    pg.wait_for_selector("#s-menu:not([hidden])", timeout=4000)
    pg.reload()
    pg.wait_for_selector("#s-menu:not([hidden])")
    assert pg.is_visible("#resume")
    save = pg.evaluate("() => Brawlogy.save")
    assert save["spells"] >= 3 and save["points"] > 0
