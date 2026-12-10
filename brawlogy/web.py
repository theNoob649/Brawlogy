"""Brawlogy's Flask blueprint: the game client, the solo API, multiplayer
rooms (WebSocket with an HTTP polling fallback) and room QR codes.

Mounted by Game Galaxy at /brawlogy (embed="gg": saves and achievements go
through Game Galaxy's game bridge) and by the standalone site at / (see
site.py).
"""

import hashlib
import hmac
import io
import json
import logging
import os
import queue
import random
import re
import secrets
import socket
import threading
import time
from collections import deque

from flask import Blueprint, Response, current_app, jsonify, render_template, request, url_for
from itsdangerous import BadSignature, URLSafeTimedSerializer

from . import content, judge, rarity, rooms as R

log = logging.getLogger("brawlogy")
HERE = os.path.dirname(__file__)

bp = Blueprint("brawlogy", __name__, template_folder="templates", static_folder="static",
               static_url_path="/assets")

WS_MAX = int(os.environ.get("BRAWLOGY_WS_MAX", "40"))
_ws_lock = threading.Lock()
_ws_active = 0


def asset_version():
    """Changes whenever a client file changes, for cache busting."""
    newest = 0
    for root, _dirs, files in os.walk(os.path.join(HERE, "static")):
        for f in files:
            newest = max(newest, int(os.path.getmtime(os.path.join(root, f))))
    return str(newest)


def stable_secret():
    """A signing key that stays the same across restarts and deploys, so a
    round started just before one isn't "expired" just after it. Set
    BRAWLOGY_SECRET; without it the key is derived from the AI key, which
    every instance of the server shares. None if neither is set."""
    env = os.environ.get("BRAWLOGY_SECRET") or os.environ.get("SECRET_KEY")
    if env:
        return env
    api = os.environ.get("ANTHROPIC_API_KEY")
    if api:
        return hmac.new(api.encode(), b"brawlogy-round-tokens", hashlib.sha256).hexdigest()
    return None


def init_app(app, url_prefix="", embed=None, join_path="/join/{code}"):
    """Mount Brawlogy on a Flask app."""
    app.extensions["brawlogy"] = {
        "prefix": url_prefix.rstrip("/"), "embed": embed, "join_path": join_path,
        "secret": stable_secret() or app.secret_key or secrets.token_hex(32),
        "version": asset_version(),
    }
    rarity.store.init()
    judge.init()
    app.register_blueprint(bp, url_prefix=url_prefix or None)


def cfg():
    return current_app.extensions["brawlogy"]


def ok(**kw):
    return jsonify(dict(ok=True, **kw))


def err(message, status=400, **kw):
    return jsonify(dict(ok=False, error=message, **kw)), status


def body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


# ------------------------------------------------------------------
# Rate limiting (per browser and per IP, in memory)
# ------------------------------------------------------------------
# A whole school shares one IP address, so limiting by IP alone locks out a
# class after a few players. Each browser sends a random id (X-BL-Client,
# made by net.js); its own limit is the tight one. The IP gets a much looser
# cap (IP_FACTOR times as much) so rotating ids can't spam without bound.
IP_FACTOR = int(os.environ.get("BRAWLOGY_IP_FACTOR", "25") or 25)
_CLIENT_RE = re.compile(r"^[A-Za-z0-9]{8,40}$")
_hits = {}
_hits_lock = threading.Lock()


def _client_id():
    cid = request.headers.get("X-BL-Client", "")
    return cid if _CLIENT_RE.match(cid) else ""


def _over(key, limit, window, t):
    q = _hits.setdefault(key, deque())
    while q and t - q[0] > window:
        q.popleft()
    return len(q) >= limit


def limited(bucket, limit, window):
    ip = request.remote_addr or "?"
    keys = [((bucket, "ip", ip), limit * IP_FACTOR)]
    cid = _client_id()
    # No id (old page, storage blocked): fall back to the tight limit per IP.
    keys.append(((bucket, "c", cid), limit) if cid else ((bucket, "ip1", ip), limit))
    t = time.time()
    with _hits_lock:
        if len(_hits) > 50000:
            _hits.clear()
        if any(_over(k, n, window, t) for k, n in keys):
            return True
        for k, _n in keys:
            _hits[k].append(t)
    return False


# ------------------------------------------------------------------
# The game client
# ------------------------------------------------------------------
def client_config(room=None, action=None):
    c = cfg()
    return {
        "base": c["prefix"], "embed": c["embed"], "joinPath": c["join_path"], "version": c["version"],
        "room": room, "action": action, "tiers": rarity.TIERS, "avatars": R.AVATARS,
        "packs": [p.public() for p in content.PACKS.values()],
        "rounds": list(R.ROUND_CHOICES), "timers": list(R.TIMER_CHOICES), "maxPlayers": R.MAX_PLAYERS,
        "councilMin": R.COUNCIL_MIN, "combatSpells": R.COMBAT_SPELLS, "combatHp": R.COMBAT_HP,
    }


@bp.route("/play")
def play():
    room = (request.args.get("room") or "").strip().upper()[:4] or None
    action = next((a for a in ("create", "join", "public") if request.args.get(a)), None)
    return render_template("brawlogy/play.html", config=client_config(room, action), c=cfg())


@bp.route("/join/<code>")
def join_link(code):
    return render_template("brawlogy/play.html", config=client_config(code.strip().upper()[:4]), c=cfg())


@bp.route("/api/packs")
def packs():
    return ok(packs=[p.public() for p in content.PACKS.values()], tiers=rarity.TIERS)


# ------------------------------------------------------------------
# Solo: answers are checked here so the answer lists never reach the browser.
# ------------------------------------------------------------------
def _signer():
    return URLSafeTimedSerializer(cfg()["secret"], salt="brawlogy-solo-round")


def _round_from(token, max_age=1800):
    try:
        data = _signer().loads(token or "", max_age=max_age)
        return content.PROMPTS.get(data.get("p"))
    except (BadSignature, AttributeError):
        return None


@bp.post("/api/solo/round")
def solo_round():
    b = body()
    if limited("solo-round", 60, 600):
        return err("Too many rounds at once. Take a breather.", 429)
    exclude = b.get("exclude") if isinstance(b.get("exclude"), list) else []
    decks = b.get("decks") if isinstance(b.get("decks"), dict) else {}
    decks = {k: v for k, v in decks.items() if k in content.PACKS or k == content.RANDOM_DECK}
    prompt = content.deal(b.get("pack"), decks, exclude[-300:])
    pack = content.PACKS[prompt.pack]
    token = _signer().dumps({"p": prompt.id, "n": secrets.token_hex(4)})
    return ok(token=token, prompt=prompt.public(), pack=pack.public(), decks=decks)


def _hint(token, key, tier):
    """A deliberately fuzzy read of a spell's power: right 60% of the time,
    one tier off otherwise. 4 = 'Archmagic or higher'."""
    rnd = random.Random(f"{token}:{key}")
    r = rnd.random()
    if r >= 0.6:
        tier += -1 if r < 0.8 else 1
    return max(0, min(4, tier))


@bp.get("/api/judge")
def judge_status():
    """How the AI answer check is doing (times and outcomes, no answers)."""
    return ok(**judge.status())


@bp.post("/api/solo/check")
def solo_check():
    b = body()
    prompt = _round_from(b.get("token"))
    if not prompt:
        return err("This round has expired.", 410)
    if limited("solo-check", 240, 60):
        return err("Slow down a little.", 429)
    text = str(b.get("text") or "")[:48]
    a, corrected = prompt.match(text)
    if not a and judge.would_ask(prompt, text) and limited("solo-judge", 80, 600):
        return ok(valid=False, text=text, why=judge.FAIL_BUSY)
    if not a:
        a, corrected = judge.check(prompt, text)  # waits for the verdict, however long
    if not a:
        return ok(valid=False, text=text, why=judge.reason(prompt, text))
    t, _pts, _share = rarity.spell(prompt, a)
    return ok(valid=True, key=a.key, name=a.name, corrected=corrected, hint=_hint(b.get("token"), a.key, t))


@bp.post("/api/solo/cast")
def solo_cast():
    b = body()
    prompt = _round_from(b.get("token"))
    if not prompt:
        return err("This round has expired.", 410)
    keys = b.get("keys") if isinstance(b.get("keys"), list) else [b.get("key")]
    names = b.get("names") if isinstance(b.get("names"), list) else [b.get("name")]
    out = []
    for i, k in enumerate(keys[:4]):
        a = prompt.by_key.get(k)
        name = str(names[i] or "")[:48] if i < len(names) else ""
        if not a and name:
            # An answer the AI check accepted lives in this server's memory
            # (and the database, if it lasts). After a restart or deploy it
            # can be gone: match or check it again rather than lose it.
            a = prompt.match(name)[0] or judge.check(prompt, name)[0]
        if not a:
            out.append(None)
            continue
        t, pts, share = rarity.spell(prompt, a)
        out.append({"key": a.key, "name": a.name, "tier": t, "points": pts, "pct": round(share * 100, 1)})
    return ok(spells=out)


_finished = {}
_finished_lock = threading.Lock()


@bp.post("/api/solo/finish")
def solo_finish():
    """Count a finished solo round toward rarity (once per round)."""
    b = body()
    token = b.get("token") or ""
    prompt = _round_from(token)
    if not prompt:
        return ok(recorded=False)
    t = time.time()
    with _finished_lock:
        for k in [k for k, v in _finished.items() if t - v > 3600]:
            del _finished[k]
        if token in _finished:
            return ok(recorded=False)
        _finished[token] = t
    if limited("solo-finish", 40, 600):
        return ok(recorded=False)
    keys = [k for k in (b.get("keys") or [])[:80] if isinstance(k, str)]
    rarity.store.record(prompt, keys)
    return ok(recorded=True)


# ------------------------------------------------------------------
# Multiplayer rooms
# ------------------------------------------------------------------
def _avatar(b):
    try:
        return int(b.get("avatar", 0)) % R.AVATARS
    except (TypeError, ValueError):
        return 0


@bp.post("/api/rooms")
def room_create():
    b = body()
    if limited("room-create", 12, 600):
        return err("You've made a lot of rooms. Try again in a few minutes.", 429)
    name, problem = R.check_name(b.get("name"))
    if problem:
        return err(problem, field="name")
    room, p, problem = R.rooms.create(name, _avatar(b), _client_id())
    if problem:
        return err(problem, 503)
    return ok(code=room.code, pid=p.id, token=p.token, name=p.name)


@bp.post("/api/rooms/public")
def room_public():
    """PUBLIC ROOM: join a random public room, or host a new one if none is open."""
    b = body()
    if limited("room-join", 40, 600):
        return err("Too many tries. Wait a minute and try again.", 429)
    name, problem = R.check_name(b.get("name"))
    if problem:
        return err(problem, field="name")
    cid = _client_id()
    for _ in range(3):  # a room can fill or close between finding and joining it
        room = R.rooms.find_public(cid)
        if not room:
            break
        p, problem = room.add(name, _avatar(b), cid)
        if p:
            return ok(code=room.code, pid=p.id, token=p.token, name=p.name, created=False)
    if limited("room-create", 12, 600):
        return err("No public rooms are open right now. Try again in a minute.", 429)
    room, p, problem = R.rooms.create_public(name, _avatar(b), cid)
    if problem:
        return err(problem, 503)
    return ok(code=room.code, pid=p.id, token=p.token, name=p.name, created=True)


@bp.get("/api/rooms/<code>")
def room_peek(code):
    room = R.rooms.get(code)
    if not room:
        return ok(exists=False)
    return ok(exists=True, players=len(room.players), full=len(room.players) >= R.MAX_PLAYERS, phase=room.phase)


@bp.post("/api/rooms/<code>/join")
def room_join(code):
    b = body()
    if limited("room-join", 40, 600):
        return err("Too many tries. Wait a minute and try again.", 429)
    room = R.rooms.get(code)
    if not room:
        return err("No room with that code. Check the letters and try again.", 404, field="code")
    # Rejoining with a saved seat keeps your score.
    p = room.auth(b.get("pid"), b.get("token"))
    if p:
        return ok(code=room.code, pid=p.id, token=p.token, name=p.name)
    name, problem = R.check_name(b.get("name"))
    if problem:
        return err(problem, field="name")
    p, problem = room.add(name, _avatar(b), _client_id())
    if problem:
        return err(problem, 409)
    return ok(code=room.code, pid=p.id, token=p.token, name=p.name)


def _seat():
    """(room, player) from code/pid/token in the query string or JSON body."""
    src = request.args if request.method == "GET" else body()
    code = request.view_args.get("code") if request.view_args else None
    room = R.rooms.get(code or src.get("code"))
    if not room:
        return None, None
    return room, room.auth(src.get("pid"), src.get("token"))


@bp.get("/api/rooms/<code>/state")
def room_state(code):
    room, p = _seat()
    # Pollers read these as messages and stop; a 4xx would only add a red
    # line to the browser console.
    if not room:
        return jsonify({"t": "gone"})
    if not p:
        return jsonify({"t": "kicked"})
    p.seen = time.time()
    room.tick()
    try:
        v = int(request.args.get("v", -1))
    except ValueError:
        v = -1
    if v == room.version:
        return jsonify({"t": "same", "v": v, "now": R.now_ms()})
    return jsonify(room.state_for(p.id))


@bp.post("/api/rooms/<code>/act")
def room_act(code):
    room, p = _seat()
    if not room:
        return jsonify({"t": "gone"}), 404
    if not p:
        return jsonify({"t": "kicked"}), 403
    p.seen = time.time()
    msg = body().get("msg")
    reply = room.handle(p, msg if isinstance(msg, dict) else {}) or {"t": "ok"}
    return jsonify(reply)


# ------------------------------------------------------------------
# WebSocket: pushes room state as it changes. Needs a threaded server
# (gunicorn --threads, or the Flask dev server); otherwise it answers 503
# and the client polls instead.
# ------------------------------------------------------------------
class _WSResponse(Response):
    def __call__(self, *args, **kwargs):
        mode = getattr(self, "ws_mode", None)
        if mode == "gunicorn":
            raise StopIteration()
        if mode == "werkzeug":
            return super().__call__(*args, **kwargs)
        return []


@bp.route("/ws", websocket=True)
def ws():
    global _ws_active
    env = request.environ
    if not env.get("wsgi.multithread") or _ws_active >= WS_MAX:
        return Response("Polling instead.", status=503)
    room = R.rooms.get(request.args.get("code"))
    p = room.auth(request.args.get("pid"), request.args.get("token")) if room else None
    if not p:
        return Response("No seat.", status=403)
    try:
        from simple_websocket import ConnectionClosed, Server
    except ImportError:  # pragma: no cover
        return Response("Polling instead.", status=503)

    sock = Server(env, ping_interval=25, max_message_size=4096)
    with _ws_lock:
        _ws_active += 1
    with room.lock:
        p.conns += 1
        p.seen = time.time()
        room.bump()
    last_v, last_phase, last_send = -1, None, 0.0
    later = queue.SimpleQueue()  # replies from casts waiting on the AI check

    def checked(m):
        try:
            later.put(room.handle(p, m))
        except Exception as e:  # noqa: BLE001
            log.warning("Brawlogy cast error: %s", e)

    try:
        while True:
            raw = sock.receive(timeout=0.1)
            if raw is not None:
                try:
                    msg = json.loads(raw)
                except ValueError:
                    msg = None
                if isinstance(msg, dict) and room.check_prompt(p, msg):
                    # Don't hold up this player's other casts while it's checked.
                    threading.Thread(target=checked, args=(msg,), daemon=True, name="brawlogy-cast").start()
                elif isinstance(msg, dict):
                    reply = room.handle(p, msg)
                    if reply:
                        sock.send(json.dumps(reply))
                    if reply and reply.get("t") == "left":
                        break
            while not later.empty():
                reply = later.get()
                if reply:
                    sock.send(json.dumps(reply))
            room.tick()
            if room.closed or p.id not in room.players:
                sock.send(json.dumps({"t": "kicked" if not room.closed else "gone"}))
                break
            t = time.time()
            if room.version != last_v and (room.phase != last_phase or t - last_send >= 0.25):
                state = room.state_for(p.id)
                sock.send(json.dumps(state, separators=(",", ":")))
                last_v, last_phase, last_send = state["v"], state["phase"], t
    except ConnectionClosed:
        pass
    except Exception as e:  # pragma: no cover
        log.warning("Brawlogy socket error: %s", e)
    finally:
        with _ws_lock:
            _ws_active -= 1
        with room.lock:
            p.conns = max(0, p.conns - 1)
            p.seen = time.time()
            room.bump()
        try:
            sock.close()
        except Exception:  # noqa: BLE001
            pass
        if sock.mode == "werkzeug":
            # The dev server writes an HTTP response after this view returns;
            # on an upgraded socket the browser reads that as a broken frame.
            # Wait for the browser's close reply, then end the stream so
            # those bytes never go out.
            sock.thread.join(timeout=1.5)
            try:
                sock.sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
    resp = _WSResponse()
    resp.ws_mode = sock.mode
    return resp


# ------------------------------------------------------------------
# QR code for the lobby (points at the join link for this site)
# ------------------------------------------------------------------
@bp.route("/qr/<code>.svg")
def qr(code):
    code = "".join(ch for ch in code.upper() if ch in R.CODE_LETTERS)[:4]
    if len(code) != 4:
        return Response("Bad code.", status=404)
    url = request.host_url.rstrip("/") + cfg()["join_path"].format(code=code)
    try:
        import segno
    except ImportError:  # pragma: no cover
        return Response("No QR library.", status=404)
    buf = io.BytesIO()
    segno.make(url, error="m").save(buf, kind="svg", scale=6, border=2, dark="#1A1222", light="#FFFFFF",
                                    xmldecl=False, svgclass="qr")
    resp = Response(buf.getvalue(), mimetype="image/svg+xml")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp
