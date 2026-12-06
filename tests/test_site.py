"""The standalone site's pages load without errors, at desktop and phone width,
and never scroll sideways."""
import pytest

PAGES = ["/", "/how-to-play", "/packs", "/privacy", "/play"]
NO_SIDEWAYS = "() => document.documentElement.scrollWidth <= window.innerWidth"


@pytest.mark.parametrize("width", [1280, 390])
def test_pages(browser, base_url, width):
    errors = []
    ctx = browser.new_context(viewport={"width": width, "height": 860})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    pg.on("console", lambda m: errors.append(f"console: {m.text}") if m.type == "error" else None)
    for path in PAGES:
        resp = pg.goto(base_url + path)
        assert resp.status == 200, path
        pg.wait_for_load_state("load")
        assert pg.evaluate(NO_SIDEWAYS), f"{path} scrolls sideways at {width}px"
    assert not errors, "\n".join(errors)
    assert pg.goto(base_url + "/no-such-page").status == 404  # (its console 404 is expected)
    ctx.close()
