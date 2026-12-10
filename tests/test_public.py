"""Public rooms: PUBLIC ROOM drops you into a random public room (or makes
one), hosts switch between private and public, and kicked mages stay out."""
from brawlogy import rooms as R
from conftest import join_form, room, state


def code_of(pg):
    pg.wait_for_function("() => window.Brawlogy.state && window.Brawlogy.state.code", timeout=8000)
    return state(pg)["code"]


def make_all_private():
    for r in list(R.rooms.rooms.values()):
        r.settings["public"] = False


def test_public_room_matching(open_page):
    make_all_private()
    A = open_page("/play?public=1", name="A")
    join_form(A, "Merlin", 0)
    A.wait_for_selector(".toast >> text=You're hosting", timeout=4000)
    code = code_of(A)
    assert room(code).settings["public"] is True
    assert A.get_attribute("#set-public button[data-v='1']", "aria-pressed") == "true"

    # B taps PUBLIC ROOM on the menu and lands in A's room.
    B = open_page("/play", name="B")
    B.click("[data-go=public]")
    join_form(B, "Morgana", 3)
    B.wait_for_function("(c) => window.Brawlogy.state && window.Brawlogy.state.code === c", arg=code, timeout=8000)
    assert B.is_disabled("#set-public button[data-v='0']")  # only the host can switch

    # The host makes it private: the next public player gets a new room.
    A.click("#set-public button[data-v='0']")
    B.wait_for_function("() => window.Brawlogy.state.settings.public === false", timeout=8000)
    C = open_page("/play?public=1", name="C")
    join_form(C, "Gandalf", 6)
    assert code_of(C) != code
    assert len(room(code).players) == 2


def test_new_rooms_are_private(make_room):
    code, (A, B) = make_room(2)
    assert room(code).settings["public"] is False
    assert "only mages with the code" in A.text_content("#public-note")


def test_kicked_mage_stays_out(make_room, open_page):
    make_all_private()
    open_page.expect.append("status of 409")  # the refused join below
    code, (A, B) = make_room(2)
    b_id = state(B)["you"]
    with room(code).lock:
        room(code).remove(b_id, kicked=True)
    B.wait_for_selector("#s-menu:not([hidden])", timeout=10000)

    # Same browser, new name: still out.
    B.goto(B.url.split("/join")[0].split("/play")[0] + f"/play?room={code}")
    B.wait_for_selector("#s-form:not([hidden])")
    B.fill("#f-name", "Sneaky")
    B.click("#f-submit")
    B.wait_for_selector("#f-err:not([hidden])")
    assert "removed you" in B.text_content("#f-err")

    # Public matching skips that room for them too.
    room(code).settings["public"] = True
    B.goto(B.url.split("/play")[0] + "/play?public=1")
    join_form(B, "Sneaky", 2)
    assert code_of(B) != code

    # A different browser can still join.
    D = open_page(f"/play?room={code}", name="D")
    join_form(D, "Circe", 4)
    room(code).settings["public"] = False
