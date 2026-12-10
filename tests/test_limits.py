"""Spam limits count per browser, so a whole school on one IP address can
still play, while one IP can't get past a much looser cap."""
import pytest

from brawlogy import web


@pytest.fixture()
def client(base_url):  # base_url builds the app and fakes the judge first
    from brawlogy.site import create_app
    web._hits.clear()
    yield create_app().test_client()
    web._hits.clear()


def new_round(client, cid=None, ip="10.0.0.1"):
    headers = {"X-BL-Client": cid} if cid else {}
    r = client.post("/api/solo/round", json={"pack": "classics"}, headers=headers,
                    environ_base={"REMOTE_ADDR": ip})
    return r.status_code


def test_one_browser_is_limited(client):
    assert all(new_round(client, "browserAAAA0001") == 200 for _ in range(60))
    assert new_round(client, "browserAAAA0001") == 429


def test_a_school_on_one_ip_can_all_play(client):
    # 30 students on the same Wi-Fi, each playing a 7-round game twice.
    for kid in range(30):
        for _ in range(14):
            assert new_round(client, f"student{kid:04d}xx") == 200
    # A different school isn't affected by this one.
    assert new_round(client, "elsewhere000001", ip="10.9.9.9") == 200


def test_rotating_ids_still_hit_the_ip_cap(client):
    cap = 60 * web.IP_FACTOR
    for i in range(cap):
        assert new_round(client, f"spam{i:08d}") == 200
    assert new_round(client, "spamFRESH00001") == 429


def test_no_id_falls_back_to_ip_limit(client):
    assert all(new_round(client) == 200 for _ in range(60))
    assert new_round(client) == 429
    assert new_round(client, "browserBBBB0001") == 200  # pages that send an id still work


def test_browser_sends_its_id(browser, base_url):
    ctx = browser.new_context()
    pg = ctx.new_page()
    pg.goto(base_url + "/play")
    ids = pg.evaluate("""async () => {
        const a = await Net.api('', '/api/rooms/ZZZZ');
        return localStorage.getItem('bl-client');
    }""")
    assert ids and len(ids) == 24
    with pg.expect_request(lambda r: "/api/" in r.url) as req:
        pg.evaluate("Net.api('', '/api/rooms/ZZZZ')")
    assert req.value.headers.get("x-bl-client") == ids
    ctx.close()
