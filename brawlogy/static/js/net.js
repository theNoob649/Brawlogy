/* Brawlogy room connection. Uses a WebSocket when the server allows one and
   falls back to HTTP polling (same messages) when it doesn't, so rooms work
   on any host. Reconnects with backoff and keeps a server clock offset so
   every player's timer agrees. */
(function () {
  "use strict";

  function RoomLink(o) {
    this.o = o;             // {base, code, pid, token, onState, onMsg, onStatus}
    this.ws = null;
    this.mode = "ws";
    this.v = -1;
    this.alive = true;
    this.fails = 0;
    this.backoff = 600;
    this.pollTimer = null;
    this.samples = [];
    this.offset = 0;
    this.phase = "lobby";
    this.status = "connecting";
    this.onVis = () => {
      if (!document.hidden && this.alive && this.mode === "ws" && !this.ws) this.openWS();
      if (!document.hidden && this.alive && this.mode === "poll") this.pollNow();
    };
    document.addEventListener("visibilitychange", this.onVis);
  }

  RoomLink.prototype.url = function (path) {
    return this.o.base + "/api/rooms/" + encodeURIComponent(this.o.code) + path;
  };
  RoomLink.prototype.setStatus = function (s) {
    if (s === this.status) return;
    this.status = s;
    if (this.o.onStatus) this.o.onStatus(s, this.mode);
  };

  RoomLink.prototype.start = function () {
    let forcePoll = false;
    try { forcePoll = new URLSearchParams(location.search).get("poll") === "1"; } catch (_) { /* ignore */ }
    if (!("WebSocket" in window) || forcePoll) this.startPolling();
    else this.openWS();
  };

  RoomLink.prototype.openWS = function () {
    if (!this.alive || this.ws) return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const q = "code=" + encodeURIComponent(this.o.code) + "&pid=" + encodeURIComponent(this.o.pid) + "&token=" + encodeURIComponent(this.o.token);
    let opened = false;
    let ws;
    try { ws = new WebSocket(proto + "//" + location.host + this.o.base + "/ws?" + q); } catch (_) { this.startPolling(); return; }
    this.ws = ws;
    ws.onopen = () => { opened = true; this.fails = 0; this.backoff = 600; this.setStatus("ok"); };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (_) { return; }
      this.receive(m);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (!this.alive) return;
      if (!opened) this.fails++;
      if (this.fails >= 2) { this.startPolling(); return; }
      this.setStatus("reconnecting");
      // Catch up over HTTP while the socket comes back.
      this.fetchState();
      setTimeout(() => { if (this.alive && this.mode === "ws") this.openWS(); }, this.backoff);
      this.backoff = Math.min(8000, this.backoff * 2);
    };
    ws.onerror = () => { /* onclose follows */ };
  };

  RoomLink.prototype.receive = function (m) {
    if (!m || !this.alive) return;
    if (m.now) this.clock(m.now);
    if (m.t === "state") {
      this.v = m.v;
      this.phase = m.phase;
      this.o.onState(m);
    } else if (m.t === "same") {
      /* nothing new */
    } else if (m.t === "kicked" || m.t === "gone" || m.t === "left") {
      this.stop();
      this.o.onMsg(m);
    } else {
      this.o.onMsg(m);
    }
  };

  // Server time = Date.now() + offset. A sample is (server now - local now
  // at arrival), which undershoots by the network delay, so keep the largest
  // of the recent samples.
  RoomLink.prototype.clock = function (serverNow) {
    this.samples.push(serverNow - Date.now());
    if (this.samples.length > 10) this.samples.shift();
    this.offset = Math.max.apply(null, this.samples);
  };
  RoomLink.prototype.now = function () { return Date.now() + this.offset; };

  RoomLink.prototype.send = function (msg) {
    if (!this.alive) return;
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    fetch(this.url("/act"), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pid: this.o.pid, token: this.o.token, msg }),
    }).then((r) => r.json().then((j) => ({ status: r.status, j })))
      .then(({ j }) => { this.receive(j); this.pollNow(); })
      .catch(() => { this.setStatus("reconnecting"); });
  };

  RoomLink.prototype.fetchState = function () {
    const q = "?pid=" + encodeURIComponent(this.o.pid) + "&token=" + encodeURIComponent(this.o.token) + "&v=" + this.v;
    return fetch(this.url("/state") + q, { cache: "no-store" })
      .then((r) => r.json().then((j) => {
        if (r.status === 404) j = { t: "gone" };
        if (r.status === 403) j = { t: "kicked" };
        return j;
      }))
      .then((j) => { if (this.mode === "poll") this.setStatus("ok"); this.receive(j); return true; })
      .catch(() => { this.setStatus("reconnecting"); return false; });
  };

  RoomLink.prototype.startPolling = function () {
    if (this.ws) { try { this.ws.close(); } catch (_) { /* ignore */ } this.ws = null; }
    this.mode = "poll";
    this.pollNow();
  };
  RoomLink.prototype.pollNow = function () {
    if (!this.alive || this.mode !== "poll") return;
    clearTimeout(this.pollTimer);
    this.fetchState().then((ok) => {
      if (!this.alive) return;
      const busy = this.phase === "round" || this.phase === "brawl";
      const wait = !ok ? 2000 : document.hidden ? 3000 : busy ? 450 : this.phase === "lobby" || this.phase === "final" ? 1000 : 600;
      clearTimeout(this.pollTimer);
      this.pollTimer = setTimeout(() => this.pollNow(), wait);
    });
  };

  // graceful: let the server answer (it closes the socket after "leave").
  RoomLink.prototype.stop = function (graceful) {
    this.alive = false;
    clearTimeout(this.pollTimer);
    document.removeEventListener("visibilitychange", this.onVis);
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onmessage = null;
    ws.onclose = null;
    if (graceful && ws.readyState === 1) setTimeout(() => { try { ws.close(); } catch (_) { /* ignore */ } }, 1500);
    else { try { ws.close(); } catch (_) { /* ignore */ } }
  };

  // Plain JSON helpers for the solo API and joining rooms.
  // A random id for this browser. The server's spam limits count per
  // browser, so a whole school on one Wi-Fi address isn't one player.
  function clientId() {
    const make = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
    for (const store of ["localStorage", "sessionStorage"]) {
      try {
        let id = window[store].getItem("bl-client");
        if (!/^[a-f0-9]{24}$/.test(id || "")) { id = make(); window[store].setItem("bl-client", id); }
        return id;
      } catch (_) { /* blocked: try the next store */ }
    }
    return (window.__blClient = window.__blClient || make());
  }

  function api(base, path, body) {
    const headers = { "X-BL-Client": clientId() };
    const opts = body === undefined ? { cache: "no-store", headers } : { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers), body: JSON.stringify(body) };
    return fetch(base + path, opts).then((r) => r.json().catch(() => ({ ok: false, error: "The server sent something odd. Try again." })).then((j) => {
      j.status = r.status;
      return j;
    })).catch(() => ({ ok: false, error: "Can't reach the server. Check your connection.", status: 0 }));
  }

  window.Net = { RoomLink, api };
})();
