"""Browser tests for Brawlogy (Playwright for Python, Microsoft Edge).

The game server runs inside the test process on a free port, with:
- a throwaway SQLite database, so test plays never touch real answer counts;
- a fake AI judge, so no test ever calls the API. It accepts answers that
  start with "ok " (as "ok Moon Moth" -> "Moon Moth") and rejects the rest
  with the reason FAKE_REASON.

Because the server is in-process, tests can read the same prompts and
rarity tables the server uses, and fast-forward a room's clock instead of
sitting through timers.

Run:  python -m pytest            (from the repo root)
Env:  BRAWLOGY_TEST_BROWSER=chromium to use Playwright's own Chromium
      BRAWLOGY_TEST_HEADED=1 to watch the browsers
"""
import os
import sys
import tempfile
import threading

# Must happen before brawlogy is imported: rarity and judge read these.
_TMP = tempfile.mkdtemp(prefix="brawlogy-tests-")
os.environ["BRAWLOGY_DB_PATH"] = os.path.join(_TMP, "test.db")
for _k in ("DATABASE_URL", "BRAWLOGY_DATABASE_URL", "ANTHROPIC_API_KEY", "SENTRY_DSN"):
    os.environ.pop(_k, None)
os.environ["BRAWLOGY_JUDGE"] = "off"  # belt and braces; the fake below re-enables checks

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402
from werkzeug.serving import make_server  # noqa: E402

from brawlogy import content, judge, rarity  # noqa: E402
from brawlogy import rooms as R  # noqa: E402

FAKE_REASON = "The fake test judge says no."


def fake_ask(prompt, text):
    if text.lower().startswith("ok ") and len(text) > 4:
        return (True, text[3:].strip().title(), "")
    return (False, "", FAKE_REASON)


judge.enabled = lambda: True
REAL_ASK = judge.ask  # the real one, for tests that fake the API client instead
judge.ask = fake_ask

from brawlogy.site import create_app  # noqa: E402  (after the judge is faked)


# ---------------------------------------------------------------- server
@pytest.fixture(scope="session")
def base_url():
    app = create_app()
    srv = make_server("127.0.0.1", 0, app, threaded=True)
    threading.Thread(target=srv.serve_forever, daemon=True, name="brawlogy-test-server").start()
    yield f"http://127.0.0.1:{srv.server_port}"
    srv.shutdown()


# ---------------------------------------------------------------- browser
@pytest.fixture(scope="session")
def browser():
    channel = os.environ.get("BRAWLOGY_TEST_BROWSER", "msedge")
    headed = os.environ.get("BRAWLOGY_TEST_HEADED") == "1"
    with sync_playwright() as pw:
        kw = {"headless": not headed}
        if channel != "chromium":
            kw["channel"] = channel
        br = pw.chromium.launch(**kw)
        yield br
        br.close()


@pytest.fixture
def open_page(browser, base_url):
    """open_page(path, w=1280, h=860) -> a fresh page (its own storage) at
    base_url + path, with the first-visit help closed. Any page error or
    console error fails the test."""
    errors, contexts = [], []

    def opener(path, w=1280, h=860, name=None):
        ctx = browser.new_context(viewport={"width": w, "height": h})
        contexts.append(ctx)
        pg = ctx.new_page()
        tag = name or f"page{len(contexts)}"
        pg.on("pageerror", lambda e: errors.append(f"{tag} pageerror: {e}"))
        pg.on("console", lambda m: errors.append(f"{tag} console: {m.text}") if m.type == "error" else None)
        pg.goto(base_url + path)
        pg.wait_for_selector("#app")
        if pg.is_visible("#m-help"):
            pg.click("#m-help [data-close]")
            pg.wait_for_selector("#m-help", state="hidden")
        return pg

    opener.expect = []  # substrings of console errors a test expects (like a refused join)
    yield opener
    for ctx in contexts:
        ctx.close()
    errors = [e for e in errors if not any(x in e for x in opener.expect)]
    assert not errors, "browser errors:\n" + "\n".join(errors)


# ---------------------------------------------------------------- helpers
def prompt_by_text(text, narrow=None):
    for p in content.PROMPTS.values():
        if p.text == text and (narrow is None or p.narrow == narrow):
            return p
    raise AssertionError(f"prompt not found: {text!r}")


def answers_by_tier(prompt):
    """{tier: [answer names]} as the server scores them right now."""
    out = {}
    for a in prompt.answers:
        out.setdefault(rarity.spell(prompt, a)[0], []).append(a.name)
    return out


def state(pg):
    return pg.evaluate("() => window.Brawlogy.state")


def wait_phase(pg, *phases, timeout=15000):
    pg.wait_for_function("(ph) => { const s = window.Brawlogy.state; return !!s && ph.includes(s.phase); }",
                         arg=list(phases), timeout=timeout)
    return state(pg)


def room(code):
    r = R.rooms.get(code)
    assert r, f"room {code} is gone"
    return r


def fast_forward(code):
    """End the room's current timed phase now, as if its clock ran out."""
    r = room(code)
    with r.lock:
        if r.ends:
            r.ends = R.now_ms()
        r.tick()


def join_form(pg, name, avatar=0):
    pg.wait_for_selector("#s-form:not([hidden])")
    pg.fill("#f-name", name)
    pg.click(f"#f-avatars .av >> nth={avatar}")
    pg.click("#f-submit")
    pg.wait_for_selector("#s-lobby:not([hidden])", timeout=8000)


@pytest.fixture
def make_room(open_page):
    """make_room(n, mode) -> (code, [pages]) with n mages in the lobby.
    The host (pages[0]) is on WebSocket; the last mage is phone-sized and on
    HTTP polling, so both links get used."""

    def maker(n, mode="classic", names=("Merlin", "Morgana", "Gandalf", "Circe")):
        host = open_page("/play?create=1", name=names[0])
        join_form(host, names[0], 0)
        host.wait_for_function("() => document.querySelector('#lb-code').textContent.trim().length === 4")
        code = host.text_content("#lb-code").strip()
        pages = [host]
        for i in range(1, n):
            last = i == n - 1 and n > 2
            path = f"/play?room={code}&poll=1" if last else f"/join/{code}"
            pg = open_page(path, *((390, 820) if last else (1280, 860)), name=names[i])
            join_form(pg, names[i], 3 * i)
            pages.append(pg)
        host.wait_for_function(f"() => document.querySelectorAll('#lb-players li').length === {n}", timeout=8000)
        if mode != "classic":
            host.click(f"#set-mode button[data-v={mode}]")
        host.click("#lb-packs .pack[data-pack=animals]")
        host.click("#set-rounds button[data-v='3']")
        host.click("#set-timer button[data-v='25']")
        for pg in pages:
            pg.wait_for_function(
                """(m) => { const s = window.Brawlogy.state;
                    return s && s.settings.mode === m && s.settings.rounds === 3 && s.settings.timer === 25
                        && s.settings.pack === 'animals'; }""", arg=mode, timeout=8000)
        return code, pages

    return maker
