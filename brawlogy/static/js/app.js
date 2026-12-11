/* Brawlogy: the game client. Screens, solo Cast or Recast, multiplayer
   rooms and Brawls, saves and achievements.

   Saves live in this browser only. Inside Game Galaxy they go through the
   game bridge (GG.save / GG.unlock) so the site's HUD, stats and
   achievements see them; on the standalone site they're in localStorage. */
(function () {
  "use strict";

  const CFG = JSON.parse(document.getElementById("bl-config").textContent || "{}");
  const BASE = CFG.base || "";
  const EMBED = CFG.embed === "gg" && !!window.GG;
  const TIERS = CFG.tiers || [];
  const PACKS = CFG.packs || [];
  const PACK = {};
  PACKS.forEach((p) => { PACK[p.key] = p; });
  const RANDOM_PACK = { key: "random", name: "Random", color: "#8478E6", icon: "star", blurb: "A different pack every round." };
  // SOLO_PAGES: spells that count per solo round. The round ends when they're
  // all filled, so a weak spell takes a page a rarer one could have had.
  const SOLO_ROUNDS = 7, DAILY_ROUNDS = 3, SOLO_SECS = 25, SOLO_PAGES = 3, WEAVE_MS = 2000, BRAWL_MS = 15000;
  const NAME_RE = /^[A-Za-z0-9 _.\-]{3,12}$/;
  const ELEMENTS = ["#8fe9ff", "#ff7a2f", "#fff275"]; // ice, fire, lightning
  const CONFETTI = ["#B23CFF", "#FF3EB5", "#FFD447", "#3D7BFF", "#6FCF4A", "#ffffff"];

  // ------------------------------------------------------------------
  // Small helpers
  // ------------------------------------------------------------------
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* full or blocked */ } },
    del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
  };
  function el(tag, cls, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function cnv(w, h, cls) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h || w;
    if (cls) c.className = cls;
    c.setAttribute("aria-hidden", "true");
    return c;
  }
  // A mage's portrait. `who` is a player ({avatar, look}) or a bare avatar index.
  function avatarCanvas(who, size, pose, cls) {
    const c = cnv(size, size, cls);
    if (who && typeof who === "object") Sprites.avatar(c, who.avatar | 0, pose || 0, who.look ? { look: who.look } : undefined);
    else Sprites.avatar(c, who, pose || 0);
    return c;
  }
  const lookOf = (node) => { try { return node.dataset.look ? JSON.parse(node.dataset.look) : null; } catch (_) { return null; } };
  const tierName = (t) => (TIERS[t] && TIERS[t].name) || "-";
  const tierColor = (t) => (t >= 5 ? "#ff6ad5" : (TIERS[t] && TIERS[t].color) || "#9AA0B4");
  // A room code as shown on screen: dots while "Hide room codes" is on.
  const shownCode = (code) => (prefs.hideCode ? "\u2022\u2022\u2022\u2022" : code);

  // ------------------------------------------------------------------
  // Preferences (this browser)
  // ------------------------------------------------------------------
  const prefs = Object.assign({
    music: true, sound: true, mana: 3, pack: "classics", name: "", avatar: (Math.random() * Sprites.COUNT) | 0, tutorial: false,
    room: { pack: "classics", rounds: 5, timer: 25, brawl: true, mode: "classic" },
    // Settings (the gear): volumes 0-100, screen flashes, calm mode, hidden
    // room codes for streams and projectors, other mages' quick chat.
    look: {},
    vol: { music: 100, sfx: 100 }, flashes: true, calm: false, hideCode: false, chat: true,
  }, store.get("brawlogy:prefs", {}));
  function savePrefs() { store.set("brawlogy:prefs", prefs); }
  if (!prefs.name) {
    // Start from the Game Galaxy player name, if there is one.
    const gp = store.get("gg:profile:v1", null);
    const n = gp && gp.name ? String(gp.name).replace(/[^A-Za-z0-9 _.\-]/g, "").trim().slice(0, 12) : "";
    if (n.length >= 3) prefs.name = n;
  }

  // ------------------------------------------------------------------
  // Save data + achievements
  // ------------------------------------------------------------------
  function blankSave() {
    return {
      v: 1, spells: 0, points: 0, topTier: -1, ones: 0,
      solo: { games: 0, rounds: 0, best: 0, bestRound: 0, pure: 0, up: 0, down: 0, mana: 0, byPack: {} },
      mp: { games: 0, wins: 0, podiums: 0, brawls: 0, brawlsWon: 0, brawlsLost: 0, streak: 0, bestStreak: 0, chain: 0, hosted: 0, maxRoom: 0, awards: 0, packsWon: [] },
      plays: {}, ach: {}, camp: { xp: 0, nodes: {} },
    };
  }
  function merge(base, extra) {
    Object.keys(extra || {}).forEach((k) => {
      const a = base[k], b = extra[k];
      if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) merge(a, b);
      else if (b !== undefined) base[k] = b;
    });
    return base;
  }
  function loadSave() {
    const raw = EMBED ? window.GG.load("brawlogy", null) : store.get("brawlogy:save", null);
    return merge(blankSave(), raw && typeof raw === "object" ? raw : {});
  }
  let save = loadSave();
  function persist() {
    if (EMBED) window.GG.save("brawlogy", save);
    else store.set("brawlogy:save", save);
  }

  const ACH = [
    { key: "apprentice", name: "Apprentice", desc: "Complete your first solo round.", rule: (s) => s.solo.rounds >= 1 },
    { key: "mana-master", name: "Mana Master", desc: "Recast 3 times in one round and trade up every time." },
    { key: "pure-cast", name: "Pure Cast", desc: "Finish a solo game without spending any mana.", rule: (s) => s.solo.pure >= 1 },
    { key: "enchanter", name: "Enchanter", desc: "Cast an Enchantment-tier spell.", rule: (s) => s.topTier >= 2 },
    { key: "archmage", name: "Archmage", desc: "Cast an Archmagic-tier spell.", rule: (s) => s.topTier >= 4 },
    { key: "one", name: "One in a Brawlogy", desc: "Cast a top-tier spell.", rule: (s) => s.topTier >= 5 },
    { key: "duelist", name: "Duelist", desc: "Win your first Brawl.", rule: (s) => s.mp.brawlsWon >= 1 },
    { key: "undefeated", name: "Undefeated", desc: "Win 5 Brawls in a row.", rule: (s) => s.mp.bestStreak >= 5 },
    { key: "jinxed", name: "Jinxed", desc: "Lose a Brawl. It happens to the best of us.", rule: (s) => s.mp.brawlsLost >= 1 },
    { key: "host", name: "Host with the Most", desc: "Host 10 games.", rule: (s) => s.mp.hosted >= 10 },
    { key: "coven", name: "Coven", desc: "Play in a room with 10 or more mages.", rule: (s) => s.mp.maxRoom >= 10 },
    { key: "polyglot", name: "Polyglot Mage", desc: "Win a room in every theme pack.", rule: (s) => PACKS.length > 0 && PACKS.every((p) => s.mp.packsWon.indexOf(p.key) >= 0) },
    { key: "grimoire", name: "Grimoire", desc: "Cast 1,000 valid spells.", rule: (s) => s.spells >= 1000 },
    { key: "alexandria", name: "Library of Alexandria", desc: "Cast 10,000 valid spells.", rule: (s) => s.spells >= 10000 },
    { key: "chain", name: "Chain Duelist", desc: "Win 3 Brawls in one game.", rule: (s) => s.mp.chain >= 3 },
    { key: "daily-3", name: "Ritual Habit", desc: "Play the Daily Spell 3 days in a row.", rule: (s) => !!s.daily && s.daily.best >= 3 },
    { key: "daily-7", name: "Weekly Incantation", desc: "Play the Daily Spell 7 days in a row.", rule: (s) => !!s.daily && s.daily.best >= 7 },
    { key: "decorated", name: "Decorated", desc: "Win an end-of-match award in a room.", rule: (s) => s.mp.awards >= 1 },
    { key: "hall-of-fame", name: "Hall of Fame", desc: "Win 10 end-of-match awards.", rule: (s) => s.mp.awards >= 10 },
    { key: "cp-wilds", name: "Wildwarden", desc: "Defeat Thornback in the Whispering Wilds." },
    { key: "cp-atlas", name: "Cartomancer", desc: "Defeat the Brass Oracle in the Sunken Atlas." },
    { key: "cp-stage", name: "Showstopper", desc: "Defeat Maestro Phantasm on the Starlight Stage." },
    { key: "cp-peaks", name: "Bug Squasher", desc: "Defeat the Glitchwyrm in the Pixel Peaks." },
    { key: "cp-colosseum", name: "Champion of Champions", desc: "Defeat the Iron Champion in the Colosseum of Legends." },
    { key: "cp-spire", name: "Spellbreaker", desc: "Defeat the Nullmancer at the top of the Hollow Spire." },
    { key: "cp-stars", name: "Starbound", desc: "Earn every star in the campaign.", rule: (s) => !!s.camp && ALL_REGIONS.every((_, i) => regionStars(i) === nodeCount(i) * 3) },
    { key: "secret", name: "Brews and Spells", desc: "Cast \"jinxed\" as a spell. A tip of the hat to the potion-makers.", secret: true },
  ];
  function unlock(key) {
    if (save.ach[key]) return;
    const a = ACH.find((x) => x.key === key);
    if (!a) return;
    save.ach[key] = Date.now();
    persist();
    if (EMBED) window.GG.unlock(key);
    else toast("ACHIEVEMENT", a.name);
    Sfx.play("achievement");
  }
  function checkAch() {
    ACH.forEach((a) => { if (a.rule && !save.ach[a.key] && a.rule(save)) unlock(a.key); });
  }

  // ------------------------------------------------------------------
  // Toasts, messages, modals
  // ------------------------------------------------------------------
  function toast(title, body, bad) {
    const t = el("div", "toast" + (bad ? " bad" : ""), `<b>${esc(title)}</b>${esc(body || "")}`);
    $("#toasts").appendChild(t);
    setTimeout(() => t.remove(), 4200);
  }
  function msg(px, text, cls) {
    const m = $("#" + px + "-msg");
    if (!m) return;
    m.textContent = text || "";
    m.className = "cast-msg" + (cls ? " " + cls : "");
  }
  // A small "checking" pill per answer the AI is still judging. The player
  // keeps casting; the pill goes when that answer's verdict comes back.
  function chkAdd(px, text) {
    let box = document.getElementById(px + "-chk");
    if (!box) {
      const m = document.getElementById(px + "-msg");
      if (!m) return null;
      box = el("div", "checking");
      box.id = px + "-chk";
      m.after(box);
    }
    const p = el("span", "chk", `<i aria-hidden="true"></i><span>${esc(text)}</span>`);
    p.title = `Checking "${text}"...`;
    box.appendChild(p);
    return p;
  }
  function chkDone(p) { if (p && p.parentNode) p.parentNode.removeChild(p); }
  function chkClear() { $$(".checking").forEach((b) => { b.innerHTML = ""; }); }
  function shakeCircle(px) {
    const c = $("#" + px + "-form");
    if (!c) return;
    c.classList.remove("shake");
    void c.offsetWidth;
    c.classList.add("shake");
  }
  function fizzle(px, text, why) {
    msg(px, why ? `Fizzled: ${why}` : `"${text}" fizzled. Not accepted.`, "bad");
    shakeCircle(px);
    Sfx.play("fizzle");
  }
  function openModal(id) {
    const m = $("#" + id);
    m.hidden = false;
    const b = $("[data-close]", m);
    if (b) b.focus({ preventScroll: true });
    const box = $(".modal-box", m);
    if (box) box.scrollTop = 0;
  }
  function closeModals() { $$(".modal").forEach((m) => { m.hidden = true; }); }
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || (e.target.classList && e.target.classList.contains("modal"))) closeModals();
  });

  // ------------------------------------------------------------------
  // Screens + music
  // ------------------------------------------------------------------
  const SCREENS = ["s-menu", "s-camp", "s-camp-end", "s-solo-setup", "s-solo", "s-solo-sum", "s-solo-end", "s-form", "s-lobby", "s-mp", "s-council", "s-combat", "s-reveal", "s-brawl", "s-scores", "s-final"];
  let screen = "s-menu";
  let acted = false;
  function show(id) {
    SCREENS.forEach((s) => { const e = document.getElementById(s); if (e) e.hidden = s !== id; });
    screen = id;
    // Boss fights dress the solo round: the boss panel, your health and its hexes.
    const fight = (id === "s-solo" || id === "s-solo-sum") && !!(solo && solo.boss);
    document.body.classList.toggle("bossfight", fight);
    if (!fight && solo && solo.boss && !mp.link) delete document.body.dataset.hex;
    updateMusic();
    sceneFor(id);
    paintLeave();
    paintQuickChat();
    if (!EMBED) window.scrollTo(0, 0);
  }
  // A LEAVE button in the top bar whenever you're in a room or a solo run.
  function paintLeave() {
    const inRoom = !!mp.link && screen !== "s-lobby" && screen !== "s-menu";
    const inSolo = screen === "s-solo" || screen === "s-solo-sum";
    $("#btn-leave").hidden = !(inRoom || inSolo);
  }
  $("#btn-leave").addEventListener("click", () => {
    Sfx.play("click");
    const room = !!mp.link;
    const camp = !room && !!(solo && solo.camp);
    $("#leave-title").textContent = room ? "LEAVE THE ROOM?" : camp ? (solo.boss ? "FLEE THE FIGHT?" : "LEAVE THIS STAGE?") : "QUIT THIS GAME?";
    $("#leave-text").textContent = room
      ? "You'll give up your seat and your score. You can join again with the room code."
      : camp ? "This attempt won't count. You can try again from the map any time."
      : "This round won't count, but finished rounds are saved. Resume from the menu any time.";
    $("#leave-yes").textContent = room ? "LEAVE ROOM" : "QUIT";
    openModal("m-leave");
  });
  $("#leave-yes").addEventListener("click", () => {
    closeModals();
    Sfx.play("click");
    if (mp.link) leaveRoom();
    else if (solo && solo.camp) { const ri = solo.camp.ri; openCamp(ri); }
    else go("menu");
  });
  // The backdrop follows the game: pack colour during rounds, a storm for
  // Brawls, gold for the crowning, calm violet everywhere else.
  function sceneFor(id) {
    if (!window.Scene) return;
    // The room lobby is a cozy lounge; everything else happens in the arena.
    if (Scene.place) Scene.place(id === "s-lobby" ? "lounge" : "arena");
    document.body.dataset.place = id === "s-lobby" ? "lounge" : "arena";
    const fight = (id === "s-solo" || id === "s-solo-sum") && solo && solo.boss;
    Scene.mood(id === "s-brawl" || id === "s-combat" || fight ? "storm" : id === "s-final" ? "gold" : "calm");
    let tint = "#B23CFF";
    if (fight) tint = solo.boss.key === "nullmancer" ? VOID_EYE[solo.boss.phase] : ALL_REGIONS[solo.camp.ri].color;
    else if (id === "s-camp") tint = ALL_REGIONS[campSel].color;
    else if (id === "s-solo" && cur && cur.pack) tint = cur.pack.color;
    else if ((id === "s-mp" || id === "s-council" || id === "s-combat" || id === "s-reveal") && mp.st && mp.st.prompt) tint = mp.st.prompt.color || tint;
    else if (id === "s-brawl") tint = "#FF3EB5";
    else if (id === "s-final") tint = "#FFD447";
    Scene.tint(tint);
  }
  function updateMusic() {
    const want = acted && prefs.music && ["s-menu", "s-camp", "s-solo-setup", "s-form", "s-lobby"].indexOf(screen) >= 0;
    Sfx.music(want && Sfx.musicAllowed());
  }
  function firstAct() {
    if (acted) return;
    acted = true;
    updateMusic();
  }
  window.addEventListener("pointerdown", firstAct, true);
  window.addEventListener("keydown", firstAct, true);
  window.addEventListener("storage", (e) => { if (e.key === "gg:settings:v1") updateMusic(); });

  // Top bar
  const musicBtn = $("#btn-music"), muteBtn = $("#btn-mute");
  function paintToggles() {
    musicBtn.setAttribute("aria-pressed", String(!!prefs.music));
    if (muteBtn) {
      muteBtn.setAttribute("aria-pressed", String(!!prefs.sound));
      muteBtn.innerHTML = prefs.sound ? "&#128266;" : "&#128263;";
    }
  }
  musicBtn.addEventListener("click", () => {
    prefs.music = !prefs.music;
    savePrefs();
    Sfx.setMusic(prefs.music);
    paintToggles();
    updateMusic();
  });
  if (muteBtn) {
    muteBtn.addEventListener("click", () => {
      prefs.sound = !prefs.sound;
      savePrefs();
      Sfx.setSound(prefs.sound);
      paintToggles();
      updateMusic();
    });
  }
  $("#btn-help").addEventListener("click", () => openModal("m-help"));
  $("#btn-ach").addEventListener("click", () => { renderAch(); openModal("m-ach"); });

  // ---------------- settings (the gear) ----------------
  function applySettings() {
    Sfx.setVolume("music", prefs.vol.music / 100);
    Sfx.setVolume("sfx", prefs.vol.sfx / 100);
    FX.setFlash(prefs.flashes);
    FX.setCalm(prefs.calm);
    if (window.Scene) { Scene.setFlash(prefs.flashes); Scene.setCalm(prefs.calm); }
    document.body.classList.toggle("calm", !!prefs.calm);
    document.body.classList.toggle("no-flash", !prefs.flashes);
  }
  function paintSettings() {
    ["music", "sfx"].forEach((k) => {
      $(`#opt-${k}`).value = prefs.vol[k];
      $(`#opt-${k}-v`).textContent = prefs.vol[k] + "%";
      $(`#opt-${k}`).style.setProperty("--fill", prefs.vol[k] + "%");
    });
    $("#opt-flash").checked = !!prefs.flashes;
    $("#opt-calm").checked = !!prefs.calm;
    $("#opt-hide").checked = !!prefs.hideCode;
    $("#opt-chat").checked = !!prefs.chat;
  }
  ["music", "sfx"].forEach((k) => {
    $(`#opt-${k}`).addEventListener("input", (e) => {
      prefs.vol[k] = clamp(Math.round(Number(e.target.value) || 0), 0, 100);
      savePrefs();
      applySettings();
      paintSettings();
    });
  });
  $("#opt-sfx").addEventListener("change", () => Sfx.play("click"));
  [["#opt-flash", "flashes"], ["#opt-calm", "calm"], ["#opt-hide", "hideCode"], ["#opt-chat", "chat"]].forEach(([sel, key]) => {
    $(sel).addEventListener("change", (e) => {
      prefs[key] = e.target.checked;
      savePrefs();
      applySettings();
      Sfx.play("click");
      if (key === "hideCode") { hideCodeInUrl(); if (mp.st) { renderPhase(mp.st); if (mp.st.phase === "lobby") renderLobby(mp.st); } renderMenu(); }
    });
  });
  $("#btn-settings").addEventListener("click", () => { paintSettings(); openModal("m-settings"); });
  // With codes hidden, a join link in the address bar would give it away.
  function hideCodeInUrl() {
    if (!prefs.hideCode || EMBED) return;
    if (/\/join\/|[?&]room=/.test(location.pathname + location.search)) {
      try { history.replaceState(null, "", (BASE || "") + "/play"); } catch (_) { /* ignore */ }
    }
  }

  function renderTierTable() {
    const t = $("#tier-table");
    t.innerHTML = "";
    TIERS.forEach((tier, i) => {
      const row = el("div", `card t${i}`);
      const c = cnv(22, 22);
      Sprites.sigil(c, i);
      row.appendChild(c);
      row.appendChild(el("span", "cn", esc(tier.name)));
      row.appendChild(el("span", "ct", `<b>${fmt(tier.points)}</b>`));
      t.appendChild(row);
    });
  }
  function renderAch() {
    const list = $("#ach-list");
    const got = ACH.filter((a) => save.ach[a.key]).length;
    $("#ach-title").textContent = `ACHIEVEMENTS ${got} / ${ACH.length}`;
    list.innerHTML = ACH.map((a) => {
      const on = !!save.ach[a.key];
      if (a.secret && !on) return `<li class="ach off"><b>???</b><span>A secret. Some words have power.</span></li>`;
      return `<li class="ach ${on ? "on" : "off"}"><b>${on ? "&#9733; " : ""}${esc(a.name)}</b><span>${esc(a.desc)}</span></li>`;
    }).join("");
  }

  // ------------------------------------------------------------------
  // Menu
  // ------------------------------------------------------------------
  function freshSeat() {
    const s = store.get("brawlogy:seat", null);
    return s && s.code && Date.now() - (s.at || 0) < 3 * 3600 * 1000 ? s : null;
  }
  // "38 mages playing now" on the menu, once there's a crowd worth showing.
  const LIVE_MIN = 5;
  let liveT = null;
  async function loadLive() {
    const r = await Net.api(BASE, "/api/public");
    if (!r || !r.ok) return;
    const n = r.playing || 0;
    const pill = $("#menu-live");
    pill.hidden = n < LIVE_MIN;
    $("span", pill).innerHTML = `<b>${fmt(n)}</b> mages playing right now`;
  }
  function watchLive() {
    loadLive();
    clearInterval(liveT);
    liveT = setInterval(() => { if (screen === "s-menu" && !document.hidden) loadLive(); else if (screen !== "s-menu") clearInterval(liveT); }, 20000);
  }
  function renderMenu() {
    watchLive();
    loadDaily();
    paintDaily();
    paintCampCard();
    const chips = [];
    if (save.solo.best) chips.push(["BEST SOLO", fmt(save.solo.best)]);
    if (save.spells) chips.push(["SPELLS CAST", fmt(save.spells)]);
    if (save.topTier >= 0) chips.push(["RAREST", tierName(save.topTier)]);
    if (save.mp.brawlsWon || save.mp.brawlsLost) chips.push(["BRAWLS", `${save.mp.brawlsWon}W ${save.mp.brawlsLost}L`]);
    if (save.mp.wins) chips.push(["ROOM WINS", fmt(save.mp.wins)]);
    $("#record").innerHTML = chips.map(([k, v]) => `<span class="chip">${esc(k)} <b>${esc(v)}</b></span>`).join("");

    const box = $("#resume");
    const seat = freshSeat();
    const draft = store.get("brawlogy:draft", null);
    const resumeBtn = $("[data-go=resume]", box), dropBtn = $("[data-go=discard]", box);
    if (seat) {
      box.dataset.kind = "seat";
      $("#resume-text").textContent = `You still have a seat in room ${shownCode(seat.code)}.`;
      resumeBtn.textContent = "REJOIN";
      dropBtn.textContent = "FORGET";
      box.hidden = false;
    } else if (draft && draft.round > 0 && draft.round < SOLO_ROUNDS) {
      const p = PACK[draft.packKey] || RANDOM_PACK;
      box.dataset.kind = "draft";
      $("#resume-text").textContent = `Unfinished solo game: ${p.name}, ${draft.round} of ${SOLO_ROUNDS} rounds done, ${fmt(draft.total)} points.`;
      resumeBtn.textContent = "RESUME";
      dropBtn.textContent = "DISCARD";
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    Sfx.play("click");
    go(b.dataset.go);
  });
  function go(where) {
    const kind = $("#resume").dataset.kind;
    switch (where) {
      case "menu": abandonSolo(); renderMenu(); show("s-menu"); break;
      case "solo": abandonSolo(); openSoloSetup(); break;
      case "camp": openCamp(); break;
      case "solo-again": startSolo(solo ? solo.packKey : prefs.pack); break;
      case "daily": abandonSolo(); startDaily(); break;
      case "create": openForm("create"); break;
      case "join": openForm("join"); break;
      case "public": openForm("public"); break;
      case "resume":
        if (kind === "seat") { const s = freshSeat(); if (s) rejoin(s); } else resumeDraft();
        break;
      case "discard":
        if (kind === "seat") store.del("brawlogy:seat"); else store.del("brawlogy:draft");
        renderMenu();
        break;
      default: break;
    }
  }

  // ------------------------------------------------------------------
  // Solo: setup
  // ------------------------------------------------------------------
  let soloPick = PACK[prefs.pack] || prefs.pack === "random" ? prefs.pack : "classics";
  function openSoloSetup() {
    const wrap = $("#solo-packs");
    wrap.innerHTML = "";
    PACKS.concat([RANDOM_PACK]).forEach((p) => {
      const b = el("button", "pack");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.pack = p.key;
      b.style.setProperty("--c", p.color);
      const c = cnv(28, 28);
      Sprites.packIcon(c, p.icon, p.color);
      b.appendChild(c);
      b.appendChild(el("span", "pn", esc(p.name.toUpperCase())));
      const rec = save.solo.byPack[p.key];
      b.appendChild(el("span", "pb", esc(rec && rec.best ? "Best " + fmt(rec.best) : p.blurb || "")));
      b.setAttribute("aria-checked", String(p.key === soloPick));
      b.addEventListener("click", () => {
        soloPick = p.key;
        $$(".pack", wrap).forEach((x) => x.setAttribute("aria-checked", String(x === b)));
      });
      b.addEventListener("dblclick", () => startSolo(p.key));
      wrap.appendChild(b);
    });
    $("#mana-pref").textContent = prefs.mana;
    show("s-solo-setup");
  }
  $$("[data-mana]").forEach((b) => b.addEventListener("click", () => {
    prefs.mana = clamp(prefs.mana + Number(b.dataset.mana), 0, 5);
    savePrefs();
    $("#mana-pref").textContent = prefs.mana;
    Sfx.play("click");
  }));
  $("#solo-start").addEventListener("click", () => { Sfx.play("click"); startSolo(soloPick); });

  // ------------------------------------------------------------------
  // Solo: the run
  // ------------------------------------------------------------------
  let solo = null; // the whole 7-round run
  let cur = null;  // the round being played
  let flip = null; // grimoire page turn: {at, color}

  const runRounds = () => (solo && solo.camp ? (solo.boss ? solo.boss.g.waves : CAMP_ROUNDS) : solo && solo.daily ? DAILY_ROUNDS : SOLO_ROUNDS);
  function newRun(packKey) {
    return { packKey, mana: prefs.mana, round: 0, total: 0, rounds: [], used: [], best: -1, up: 0, down: 0, spent: 0, spells: 0 };
  }
  function startSolo(packKey) {
    prefs.pack = packKey;
    savePrefs();
    store.del("brawlogy:draft");
    solo = newRun(packKey);
    nextSoloRound();
  }
  function resumeDraft() {
    const d = store.get("brawlogy:draft", null);
    if (!d) return;
    solo = Object.assign(newRun(d.packKey), d);
    nextSoloRound();
  }
  function saveDraft() {
    store.set(solo.daily ? "brawlogy:daily-draft" : "brawlogy:draft", Object.assign({ at: Date.now() }, solo));
  }
  function abandonSolo() {
    if (cur && !cur.ended) cur.ended = true;
    cur = null;
  }

  async function nextSoloRound() {
    // Prompts seen in earlier games too (oldest first), so they come round in
    // turn instead of repeating every few games.
    const seen = store.get("brawlogy:seen", []).filter((id) => solo.used.indexOf(id) < 0);
    // Each pack is a shuffled deck: every prompt comes up once before any repeats.
    const r = solo.daily
      ? await Net.api(BASE, "/api/daily/round", { i: solo.round, date: solo.daily.date })
      : await Net.api(BASE, "/api/solo/round", { pack: solo.camp ? campPack() : solo.packKey, exclude: seen.concat(solo.used).slice(-300), decks: store.get("brawlogy:decks", {}) });
    if (!r.ok) {
      if (solo.daily && r.stale) store.del("brawlogy:daily-draft");
      toast("Can't start the round", r.error || "Try again in a moment.", true);
      if (solo.camp) { openCamp(solo.camp.ri); return; }
      renderMenu();
      show("s-menu");
      return;
    }
    if (r.decks && typeof r.decks === "object") store.set("brawlogy:decks", r.decks);
    solo.round += 1;
    solo.used.push(r.prompt.id);
    if (solo.daily) solo.daily.tokens[solo.round - 1] = r.token;
    store.set("brawlogy:seen", store.get("brawlogy:seen", []).filter((id) => id !== r.prompt.id).concat(r.prompt.id).slice(-300));
    const round = cur = {
      token: r.token, prompt: r.prompt, pack: r.pack, spells: [], cards: [], keys: new Set(), mana: solo.mana,
      endsAt: 0, started: false, ended: false, weave: null, pending: null, trades: [], recasts: 0, ups: 0, downs: 0, flat: 0,
      filled: 0, casting: new Set(), checks: new Set(), queue: [], closed: false, lastSec: null,
    };
    const scr = $("#s-solo");
    scr.style.setProperty("--pack", r.pack.color);
    $("#so-round").textContent = solo.camp ? campLabel(false) : solo.daily ? `DAILY #${solo.daily.n} · ${solo.round} / ${runRounds()}` : `ROUND ${solo.round} / ${runRounds()}`;
    $("#so-pack").textContent = r.pack.name;
    $(".prompt-text", $("#so-prompt")).textContent = r.prompt.text;
    clearCards($("#so-cards"));
    $("#so-weave").hidden = true;
    msg("so", "");
    renderMana();
    $("#so-score").textContent = fmt(solo.total);
    $("#so-best").textContent = solo.best >= 0 ? tierName(solo.best) : "-";
    $("#so-time").textContent = SOLO_SECS;
    const inp = $("#so-input");
    inp.value = "";
    inp.disabled = true;
    setupBossUi();
    show("s-solo");
    const ready = () => soloReady(solo.camp ? campLabel(true) : solo.daily ? `DAILY SPELL · ${solo.round} OF ${runRounds()}` : `ROUND ${solo.round} OF ${runRounds()}`, r.prompt.text, () => {
      if (cur !== round || screen !== "s-solo") return;
      round.started = true;
      round.endsAt = performance.now() + SOLO_SECS * 1000;
      inp.disabled = false;
      inp.focus();
    });
    if (solo.boss && solo.round === 1) bossIntro(ready);
    else ready();
  }

  function soloReady(k, p, done) {
    const ov = $("#so-ready"), n = $("#so-ready-n");
    ov.hidden = false;
    $("#so-ready-k").textContent = k;
    $("#so-ready-p").textContent = p;
    n.textContent = "";
    Sfx.play("reveal");
    let i = 3;
    const step = () => {
      if (screen !== "s-solo") { ov.hidden = true; return; }
      if (i === 0) {
        n.textContent = "CAST!";
        Sfx.play("countdown", 0);
        setTimeout(() => { ov.hidden = true; done(); }, 420);
        return;
      }
      n.textContent = i;
      n.style.animation = "none";
      void n.offsetWidth;
      n.style.animation = "";
      Sfx.play("countdown", i);
      i -= 1;
      setTimeout(step, 700);
    };
    setTimeout(step, 700);
  }

  function renderMana(drained) {
    const w = $("#so-mana");
    w.innerHTML = "";
    for (let i = 0; i < solo.mana; i++) {
      const o = el("span", "orb" + (i >= cur.mana ? " empty" : "") + (i === drained ? " drain" : ""));
      w.appendChild(o);
    }
    w.setAttribute("aria-label", `Mana: ${cur.mana} of ${solo.mana}`);
    w.title = `Mana: ${cur.mana} of ${solo.mana}`;
  }

  function cardEl(c) {
    const cls = c.fizzle ? "card fizzle" : c.sealed ? "card sealed" : `card t${c.tier}` + (c.dispelled ? " dispelled" : "");
    const d = el("div", cls);
    const s = cnv(22, 22);
    if (c.fizzle || c.sealed) { Sprites.sigil(s, 0); s.style.opacity = ".35"; } else Sprites.sigil(s, c.tier);
    d.appendChild(s);
    d.appendChild(el("span", "cn", esc(c.name)));
    let right;
    if (c.fizzle) right = "NOT<br>ACCEPTED";
    else if (c.sealed) right = "SEALED";
    else if (c.dispelled) right = `DISPELLED<b>${esc(tierName(c.tier))}</b>`;
    else {
      const badge = c.dup ? `<span class="dup ${c.dup}">${c.dup === "brawl" ? "BRAWL" : c.dup === "coven" ? "COVEN" : "SHARED"}</span>` : "";
      right = `${esc(tierName(c.tier).toUpperCase())}${badge}<b>${c.dup === "brawl" ? "AT STAKE" : "+" + fmt(c.points)}</b>`;
    }
    d.appendChild(el("span", "ct", right));
    if (c.pct != null && !c.fizzle) d.title = `${c.name}: ${c.pct}% of mages cast this`;
    if (c.fizzle && c.why) d.title = c.why;
    return d;
  }
  function countCards(wrap) {
    const n = document.getElementById(wrap.id.replace("-cards", "-count"));
    if (!n) return;
    if (wrap.id === "so-cards") n.textContent = `${$$(".card:not(.fizzle):not(.dispelled)", wrap).length} / ${SOLO_PAGES}`;
    else n.textContent = $$(".card:not(.fizzle)", wrap).length;
  }
  function clearCards(wrap) {
    wrap.innerHTML = "";
    countCards(wrap);
  }
  function addCard(wrap, c, fromEl) {
    const d = cardEl(c);
    wrap.prepend(d);
    countCards(wrap);
    if (fromEl && !c.fizzle) {
      const a = FX.center(fromEl), b = FX.center(d);
      FX.projectile(a, b, c.sealed ? "#B23CFF" : tierColor(c.tier), { time: 0.3, lift: 40, size: 6 });
    }
    return d;
  }

  $("#so-form").addEventListener("submit", (e) => { e.preventDefault(); soloSubmit(); });
  async function soloSubmit() {
    const round = cur;
    if (!round || !round.started || round.ended || round.weave) return;
    const inp = $("#so-input");
    const text = inp.value.trim();
    if (!text) return;
    inp.value = "";
    if (/^jinxed$/i.test(text)) unlock("secret");
    // Unlisted answers go to the AI check, which can take a few seconds.
    // The player keeps casting meanwhile; the result lands when it's ready.
    let pill = null;
    const slow = setTimeout(() => { if (!round.closed) pill = chkAdd("so", text); }, 350);
    const job = Net.api(BASE, "/api/solo/check", { token: round.token, text });
    round.checks.add(job);
    const r = await job;
    round.checks.delete(job);
    clearTimeout(slow);
    chkDone(pill);
    if (round !== cur || round.closed) return;
    if (!r.ok) { msg("so", r.error || "Something went wrong.", "bad"); return; }
    if (round.filled >= SOLO_PAGES) return; // the grimoire filled up meanwhile
    if (!r.valid) {
      fizzle("so", text, r.why);
      const c = { name: text, fizzle: true, why: r.why };
      round.cards.push(c);
      addCard($("#so-cards"), c);
      return;
    }
    if (round.keys.has(r.key)) { msg("so", `You already used ${r.name} this round.`, "bad"); Sfx.play("already"); return; }
    round.keys.add(r.key);
    // One weave at a time: a spell that comes back during another waits its turn.
    if (round.weave || round.ended) round.queue.push(r);
    else openWeave(r);
  }

  const AURA = [
    "A faint <b>smoky gray</b> wisp. Probably a Cantrip.",
    "A <b>moss green</b> glow. Maybe a Minor Hex.",
    "A <b>sapphire</b> shimmer. Could be an Enchantment.",
    "A <b>royal purple</b> pulse. Feels like a Ritual.",
    "A <b>prismatic</b> blaze! Archmagic or higher?",
  ];
  function openWeave(r) {
    const round = cur;
    const hint = clamp(r.hint | 0, 0, 4);
    round.weave = { key: r.key, name: r.name, hint, ends: performance.now() + WEAVE_MS };
    const w = $("#so-weave");
    w.hidden = false;
    w.style.setProperty("--aura", hint >= 4 ? "#ff6ad5" : TIERS[hint].color);
    w.classList.toggle("prism", hint >= 4);
    $("#so-weave-name").textContent = r.name;
    const left = SOLO_PAGES - round.filled;
    $("#so-weave-aura").innerHTML = `${AURA[hint]}<small class="weave-pages">${left === 1 ? "Last page left!" : `${left} pages left`}</small>`;
    const rc = $("#so-recast");
    rc.disabled = round.mana <= 0;
    rc.innerHTML = round.mana > 0 ? "RECAST <kbd>R</kbd>" : "NO MANA";
    $("#so-input").disabled = true;
    if (r.corrected) msg("so", `Close enough: reading that as ${r.name}.`);
    else msg("so", "");
    Sfx.play("weave");
    $("#so-cast").focus({ preventScroll: true });
  }
  function reenable() {
    if (!cur || cur.ended || screen !== "s-solo") return;
    if (solo && solo.boss && solo.boss.done) return;
    if (cur.queue.length) { openWeave(cur.queue.shift()); return; }
    const inp = $("#so-input");
    inp.disabled = false;
    inp.focus({ preventScroll: true });
  }

  async function castWeave() {
    const round = cur;
    const w = round && round.weave;
    if (!w) return;
    round.weave = null;
    $("#so-weave").hidden = true;
    round.filled += 1; // the page is taken now, so nothing else can claim it meanwhile
    const job = Net.api(BASE, "/api/solo/cast", { token: round.token, key: w.key, name: w.name });
    round.casting.add(job);
    const r = await job;
    round.casting.delete(job);
    const sp = r.ok && r.spells && r.spells[0];
    if (!sp) { round.filled -= 1; msg("so", "That spell slipped away. Cast another.", "bad"); reenable(); return; }
    round.spells.push(sp);
    const card = { name: sp.name, tier: sp.tier, points: sp.points, pct: sp.pct };
    round.cards.push(card);
    if (round.pending) { resolveTrade(round, round.pending, sp.tier); round.pending = null; }
    solo.total += sp.points;
    solo.best = Math.max(solo.best, sp.tier);
    if (solo.boss && cur === round && screen === "s-solo") bossHit(sp.tier);
    if (cur === round && screen === "s-solo") {
      const d = addCard($("#so-cards"), card, $("#so-input"));
      setTimeout(() => {
        const c = FX.center(d);
        FX.burst(c.x, c.y, sp.tier >= 5 ? Sprites.PRISM : [tierColor(sp.tier), "#fff"], 8 + sp.tier * 6, { speed: 160 + sp.tier * 40 });
        FX.text(c.x, c.y - 10, "+" + fmt(sp.points), tierColor(sp.tier), 12 + sp.tier);
        if (sp.tier >= 4) FX.shake();
        if (sp.tier >= 5) FX.confetti(60, Sprites.PRISM);
      }, 280);
      Sfx.play("confirm");
      Sfx.play("cast", sp.tier);
      flip = { at: performance.now(), color: tierColor(sp.tier) };
      $("#so-score").textContent = fmt(solo.total);
      $("#so-best").textContent = tierName(solo.best);
    }
    if (round.filled >= SOLO_PAGES && !round.ended) { endSoloRound(); return; }
    reenable();
  }

  function recastWeave() {
    const round = cur;
    const w = round && round.weave;
    if (!w) return;
    if (round.mana <= 0) { msg("so", "No mana left this round. Cast it!", "bad"); Sfx.play("already"); return; }
    round.weave = null;
    $("#so-weave").hidden = true;
    round.mana -= 1;
    round.recasts += 1;
    solo.spent += 1;
    renderMana(round.mana);
    Sfx.play("recast");
    Sfx.play("mana");
    flip = { at: performance.now(), color: "#9AA0B4" };
    // Show what the dispelled spell really was.
    const pend = { key: w.key, name: w.name, tier: 0 };
    pend.ready = Net.api(BASE, "/api/solo/cast", { token: round.token, key: w.key, name: w.name }).then((r) => {
      const sp = r.ok && r.spells && r.spells[0];
      pend.tier = sp ? sp.tier : 0;
      const card = { name: w.name, tier: pend.tier, points: sp ? sp.points : 0, dispelled: true };
      round.cards.push(card);
      if (cur === round && screen === "s-solo") addCard($("#so-cards"), card);
    });
    round.trades.push(pend.ready);
    if (round.pending) {
      // Recasting twice in a row: the first recast is judged by this spell.
      const prev = round.pending;
      pend.ready.then(() => resolveTrade(round, prev, pend.tier));
    }
    round.pending = pend;
    msg("so", `${w.name} dispelled. Cast something rarer!`);
    reenable();
  }

  function resolveTrade(round, pend, newTier) {
    const p = pend.ready.then(() => {
      if (newTier > pend.tier) {
        round.ups += 1;
        solo.up += 1;
        Sfx.play("tradeUp");
        msg("so", `Traded up! ${tierName(pend.tier)} became ${tierName(newTier)}.`, "good");
      } else if (newTier < pend.tier) {
        round.downs += 1;
        solo.down += 1;
        Sfx.play("tradeDown");
        msg("so", `Traded down: ${tierName(pend.tier)} became ${tierName(newTier)}.`, "bad");
      } else {
        round.flat += 1;
        msg("so", `An even trade: still ${tierName(newTier)}.`);
      }
      if (round.ups >= 3 && !round.downs && !round.flat) unlock("mana-master");
    });
    round.trades.push(p);
  }

  async function endSoloRound() {
    const round = cur;
    if (!round || round.ended) return;
    round.ended = true;
    $("#so-input").disabled = true;
    if (round.weave) await castWeave(); // the open spell lands
    const full = () => round.filled >= SOLO_PAGES;
    const over = () => !!(solo && solo.boss && solo.boss.done);
    if (round.checks.size && !full() && !over()) {
      // Answers cast before time ran out still count: wait for their checks,
      // however long they take (the server ends a broken one by itself).
      msg("so", "Time! Finishing the spellbook check...");
      await Promise.all([...round.checks]);
    }
    round.closed = true;
    chkClear();
    while (round.queue.length && !full()) {
      const r = round.queue.shift();
      round.weave = { key: r.key, name: r.name };
      await castWeave();
    }
    round.queue = []; // spells that came back after the grimoire filled don't count
    if (round.casting.size) await Promise.all([...round.casting]);
    if (round.pending) {
      // Recast, then ran out of time: the mana bought nothing.
      round.downs += 1;
      solo.down += 1;
      round.pending = null;
    }
    await Promise.all(round.trades);
    $("#so-input").disabled = true;
    Sfx.play("gong");
    if (!over()) msg("so", full() ? "Your grimoire is full! The round is over." : "Time! The round is over.");
    Net.api(BASE, "/api/solo/finish", { token: round.token, keys: round.spells.map((s) => s.key) });
    const pts = round.spells.reduce((a, s) => a + s.points, 0);
    solo.rounds.push({ prompt: round.prompt.text, pack: round.pack.name, points: pts, spells: round.spells.length,
      tiers: round.spells.map((x) => x.tier) });
    solo.spells += round.spells.length;
    save.solo.rounds += 1;
    save.spells += round.spells.length;
    save.points += pts;
    save.solo.bestRound = Math.max(save.solo.bestRound, pts);
    round.spells.forEach((s) => {
      save.topTier = Math.max(save.topTier, s.tier);
      if (s.tier >= 5) save.ones += 1;
    });
    save.plays[round.pack.key] = (save.plays[round.pack.key] || 0) + 1;
    persist();
    checkAch();
    if (solo.round < runRounds() && !solo.camp) saveDraft();
    if (solo.boss && (over() || solo.round >= runRounds())) {
      // The fight is over: straight to the result once the last blow has landed.
      setTimeout(() => { if (cur === round) campEnd(); }, over() ? 1700 : 1100);
      return;
    }
    setTimeout(() => { if (cur === round) showSoloSummary(round, pts); }, 900);
  }

  function rollUp(node, from, to, ms) {
    const t0 = performance.now();
    const f = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      node.textContent = fmt(from + (to - from) * e);
      if (k < 1) requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }

  function showSoloSummary(round, pts) {
    $("#sum-title").textContent = solo.boss ? `WAVE ${solo.round} SURVIVED` : `ROUND ${solo.round} COMPLETE`;
    $("#sum-prompt").textContent = `"${round.prompt.text}"`;
    const list = $("#sum-list");
    list.innerHTML = "";
    const cards = round.cards.slice();
    if (!cards.length) list.appendChild(el("p", "empty-note", "No spells this round. The grimoire stays closed."));
    cards.forEach((c, i) => {
      const d = cardEl(c);
      d.style.animationDelay = (i * 0.09).toFixed(2) + "s";
      list.appendChild(d);
      if (!c.fizzle && !c.dispelled && i < 12) setTimeout(() => Sfx.play("caching", c.tier), 200 + i * 110);
    });
    $("#sum-points").textContent = "0";
    rollUp($("#sum-points"), 0, pts, 900 + Math.min(1200, cards.length * 90));
    const pages = `Pages filled: ${round.spells.length} of ${SOLO_PAGES}.`;
    const t = round.recasts
      ? `${pages} Recasts: ${round.recasts} (traded up ${round.ups}, down ${round.downs}). Mana left: ${round.mana}.`
      : `${pages} No recasts this round. Mana left: ${round.mana}.`;
    $("#sum-trades").textContent = solo.boss
      ? `${t} ${solo.boss.g.name}: ${solo.boss.hp} of ${solo.boss.max} health left. You: ${solo.boss.you} of ${solo.boss.youMax}.`
      : `${t} Total score: ${fmt(solo.total)}.`;
    if (solo.boss) $("#sum-next").innerHTML = "NEXT WAVE &#9654;";
    $("#sum-next").innerHTML = solo.round < runRounds() ? "NEXT ROUND &#9654;" : "SEE RESULTS &#9654;";
    show("s-solo-sum");
    $("#sum-next").focus({ preventScroll: true });
  }
  $("#sum-next").addEventListener("click", () => {
    Sfx.play("click");
    if (!solo) return;
    if (solo.round < runRounds()) nextSoloRound();
    else if (solo.camp) campEnd();
    else if (solo.daily) endDaily();
    else endSolo();
  });

  function endSolo() {
    const run = solo;
    cur = null;
    save.solo.games += 1;
    const newBest = run.total > save.solo.best && run.total > 0;
    save.solo.best = Math.max(save.solo.best, run.total);
    const rec = save.solo.byPack[run.packKey] || (save.solo.byPack[run.packKey] = { best: 0, games: 0 });
    rec.games += 1;
    rec.best = Math.max(rec.best, run.total);
    save.solo.up += run.up;
    save.solo.down += run.down;
    save.solo.mana += run.spent;
    if (run.spent === 0) save.solo.pure += 1;
    persist();
    checkAch();
    store.del("brawlogy:draft");

    $("#end-title").textContent = "SPELLBOOK CLOSED";
    $("#end-daily").hidden = true;
    $("#end-share").hidden = true;
    $("#end-again").hidden = $("#end-pack").hidden = false;
    $("#end-score").textContent = "0";
    rollUp($("#end-score"), 0, run.total, 1400);
    $("#end-best").textContent = newBest ? "NEW HIGH SCORE!" : `BEST ${fmt(save.solo.best)}`;
    const stats = [
      ["SPELLS CAST", fmt(run.spells)], ["RAREST", run.best >= 0 ? tierName(run.best) : "-"],
      ["TRADED UP", run.up], ["TRADED DOWN", run.down], ["MANA SPENT", run.spent],
    ];
    $("#end-stats").innerHTML = stats.map(([k, v]) => `<span class="chip">${esc(k)} <b>${esc(v)}</b></span>`).join("");
    $("#end-rounds").innerHTML = run.rounds.map((r, i) =>
      `<div class="end-round"><span>${i + 1}. ${esc(r.prompt)}</span><b>${fmt(r.points)}</b></div>`).join("");
    show("s-solo-end");
    Sfx.play(newBest ? "final" : "brawlWin");
    if (newBest) FX.confetti(140, CONFETTI);
  }

  // ------------------------------------------------------------------
  // Daily Spell: three prompts, the same for everyone, once a day
  // ------------------------------------------------------------------
  const DL_SQUARES = ["⬜", "\u{1F7E9}", "\u{1F7E6}", "\u{1F7EA}", "\u{1F7E7}", "\u{1F308}"];
  let dailyInfo = null;
  function dayBefore(iso) {
    const d = new Date(iso + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }
  function dailySave() {
    return save.daily || (save.daily = { last: "", streak: 0, best: 0, plays: 0, history: {} });
  }
  function dailyStreak() {
    // A streak lives while you played today or yesterday.
    const d = dailySave();
    if (!dailyInfo || !d.last) return 0;
    return d.last === dailyInfo.date || d.last === dayBefore(dailyInfo.date) ? d.streak : 0;
  }
  async function loadDaily() {
    const r = await Net.api(BASE, "/api/daily");
    if (!r || !r.ok) return;
    dailyInfo = r;
    const h = dailySave().history[r.date];
    if (h && r.played && r.pct != null) { h.pct = r.pct; h.others = Math.max(0, r.players - 1); persist(); }
    paintDaily();
  }
  function paintDaily() {
    const box = $("#daily");
    if (!dailyInfo) { box.hidden = true; return; }
    box.hidden = false;
    const mine = dailySave().history[dailyInfo.date];
    const draft = store.get("brawlogy:daily-draft", null);
    const going = draft && draft.daily && draft.daily.date === dailyInfo.date && draft.round > 0;
    $("#dl-n").textContent = "#" + dailyInfo.n;
    const streak = dailyStreak();
    $("#dl-streak").hidden = !streak;
    $("#dl-streak").innerHTML = `\u{1F525} <b>${streak}</b>`;
    $("#dl-streak").title = `${streak}-day streak`;
    box.classList.toggle("done", !!mine);
    if (mine) {
      const pct = mine.pct == null ? "" : mine.others ? ` Better than ${mine.pct}% of today's mages.` : " First to finish today!";
      $("#dl-sub").textContent = `Done: ${fmt(mine.score)} points.${pct}`;
    } else if (going) {
      $("#dl-sub").textContent = `${draft.round} of ${DAILY_ROUNDS} done, ${fmt(draft.total)} points so far.`;
    } else {
      $("#dl-sub").textContent = `${DAILY_ROUNDS} prompts. Same for everyone. ${dailyInfo.players ? fmt(dailyInfo.players) + " mages played today." : "Be the first today!"}`;
    }
    $("#dl-play").hidden = !!mine;
    $("#dl-play").textContent = going ? "CONTINUE" : "PLAY";
    $("#dl-share").hidden = !mine;
  }
  function startDaily() {
    if (!dailyInfo) { toast("Daily Spell", "Still loading. Try again in a second.", true); loadDaily(); return; }
    if (dailySave().history[dailyInfo.date]) { paintDaily(); return; }
    const draft = store.get("brawlogy:daily-draft", null);
    if (draft && draft.daily && draft.daily.date === dailyInfo.date && draft.round > 0) {
      solo = Object.assign(newRun("daily"), draft);
    } else {
      store.del("brawlogy:daily-draft");
      solo = newRun("daily");
      solo.mana = 3;
      solo.daily = { date: dailyInfo.date, n: dailyInfo.n, tokens: [] };
    }
    nextSoloRound();
  }
  function dailyGrid(rounds) {
    return rounds.map((r) => {
      const t = (r.tiers || []).slice().sort((a, b) => b - a);
      let row = "";
      for (let i = 0; i < SOLO_PAGES; i++) row += t[i] != null ? DL_SQUARES[t[i]] : "⬛";
      return row;
    });
  }
  function shareDaily(date) {
    const h = dailySave().history[date];
    if (!h) return;
    const lines = [`Brawlogy Daily Spell #${h.n}`, ...h.grid, `${fmt(h.score)} points` + (h.streak > 1 ? ` · \u{1F525}${h.streak}` : ""),
      location.origin + BASE + "/play"];
    const text = lines.join("\n");
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      navigator.share({ text }).catch(() => {});
      return;
    }
    const done = () => toast("Copied!", "Your Daily Spell card is ready to paste.");
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = el("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (_) { toast("Couldn't copy", text, true); }
    ta.remove();
  }
  $("#dl-share").addEventListener("click", () => { Sfx.play("click"); if (dailyInfo) shareDaily(dailyInfo.date); });
  $("#end-share").addEventListener("click", () => { Sfx.play("click"); shareDaily($("#end-share").dataset.date); });

  async function endDaily() {
    const run = solo;
    cur = null;
    const dl = run.daily;
    const d = dailySave();
    store.del("brawlogy:daily-draft");
    const first = !d.history[dl.date];
    if (first) {
      d.streak = d.last === dayBefore(dl.date) ? d.streak + 1 : d.last === dl.date ? d.streak : 1;
      d.last = dl.date;
      d.best = Math.max(d.best, d.streak);
      d.plays += 1;
      d.history[dl.date] = { n: dl.n, score: run.total, grid: dailyGrid(run.rounds), streak: d.streak, pct: null };
      const keys = Object.keys(d.history).sort();
      keys.slice(0, -30).forEach((k) => delete d.history[k]);
    }
    save.solo.up += run.up;
    save.solo.down += run.down;
    save.solo.mana += run.spent;
    persist();
    checkAch();
    const h = d.history[dl.date];
    $("#end-title").textContent = `DAILY SPELL #${dl.n}`;
    $("#end-score").textContent = "0";
    rollUp($("#end-score"), 0, run.total, 1400);
    $("#end-best").textContent = h.streak > 1 ? `\u{1F525} ${h.streak}-DAY STREAK` : "COME BACK TOMORROW FOR A NEW ONE";
    $("#end-stats").innerHTML = [["SPELLS CAST", fmt(run.spells)], ["RAREST", run.best >= 0 ? tierName(run.best) : "-"], ["MANA SPENT", run.spent]]
      .map(([k, v]) => `<span class="chip">${esc(k)} <b>${esc(v)}</b></span>`).join("");
    const grid = $("#end-grid");
    grid.innerHTML = "";
    run.rounds.forEach((r, i) => {
      const row = el("div", "dl-row");
      row.style.animationDelay = (0.3 + i * 0.25).toFixed(2) + "s";
      const t = (r.tiers || []).slice().sort((a, b) => b - a);
      for (let k = 0; k < SOLO_PAGES; k++) row.appendChild(el("i", "sq" + (t[k] != null ? " t" + t[k] : " empty"), ""));
      row.appendChild(el("span", "dl-p", esc(r.prompt)));
      row.appendChild(el("b", null, fmt(r.points)));
      grid.appendChild(row);
    });
    $("#end-rounds").innerHTML = "";
    $("#end-rank").textContent = "Comparing with today's mages...";
    $("#end-daily").hidden = false;
    $("#end-share").hidden = false;
    $("#end-share").dataset.date = dl.date;
    $("#end-again").hidden = $("#end-pack").hidden = true;
    show("s-solo-end");
    Sfx.play("final");
    FX.confetti(100, CONFETTI);
    const r = await Net.api(BASE, "/api/daily/finish", { date: dl.date, score: run.total, tokens: dl.tokens });
    if (r && r.ok && r.pct != null) {
      const others = Math.max(0, (r.players || 1) - 1);
      h.pct = r.pct;
      h.others = others;
      persist();
      $("#end-rank").innerHTML = others
        ? `Better than <b>${r.pct}%</b> of the ${fmt(others)} other mage${others > 1 ? "s" : ""} today.` + (r.score != null && r.score !== run.total ? ` Your first run (${fmt(r.score)}) is the one that counts.` : "")
        : "You're the first mage to finish today's Daily Spell!";
    } else {
      $("#end-rank").textContent = "Couldn't compare scores right now. Your result is saved.";
    }
  }

  // ------------------------------------------------------------------
  // Campaign: the Spellbook map. Five regions of two packs each: two stages
  // (scored in stars), then a guardian fight. Beat all five guardians and
  // the Hollow Spire opens, with the Nullmancer at the top.
  // Boss fights reuse the solo round: waves of the usual 25 seconds and 3
  // pages, where every spell you cast hits the boss and the boss hits back
  // on a timer.
  // ------------------------------------------------------------------
  const CAMP_ROUNDS = 3, CAMP_MANA = 3, STAGE_STARS = [600, 1800, 4000];
  // What each tier does to a boss (Minor Hex also heals you; One in a Brawlogy
  // takes a quarter of the boss's health).
  const BOSS_DMG = [6, 4, 14, 24, 30, 0], BOSS_HEAL = 12, BOSS_HIT_MS = [170, 200, 260, 520, 760, 1350];
  const REGIONS = [
    { key: "wilds", name: "Whispering Wilds", color: "#6FCF4A", packs: ["animals", "food"],
      blurb: "Mossy hollows where every creature and every crumb has a name.",
      g: { key: "thornback", name: "Thornback", title: "TOAD MONARCH OF THE WILDS", hp: 55, every: 9, dmg: 6, waves: 4, you: 100,
        quote: "Croak all you like, little mage. The Wilds answer only to me." },
      reward: { ach: "cp-wilds", slot: "orb", item: "moss" } },
    { key: "atlas", name: "Sunken Atlas", color: "#3DB7FF", packs: ["geography", "science"],
      blurb: "A drowned library of maps and formulas, still humming under the waves.",
      g: { key: "oracle", name: "The Brass Oracle", title: "KEEPER OF THE DROWNED ATLAS", hp: 70, every: 8.5, dmg: 7, waves: 4, you: 100,
        quote: "I have charted every answer. You will find nothing I have not foreseen." },
      reward: { ach: "cp-atlas", slot: "trim", item: "brass" } },
    { key: "stage", name: "Starlight Stage", color: "#FF5FD2", packs: ["movies-tv", "music"],
      blurb: "An empty theatre where the spotlight never goes out.",
      g: { key: "maestro", name: "Maestro Phantasm", title: "THE GHOST IN THE ORCHESTRA PIT", hp: 85, every: 8, dmg: 8, waves: 4, you: 100,
        quote: "Encore? No. This is your final bow." },
      reward: { ach: "cp-stage", slot: "aura", item: "encore" } },
    { key: "peaks", name: "Pixel Peaks", color: "#39FF88", packs: ["video-games", "minecraft"],
      blurb: "Blocky cliffs that flicker like a cartridge blown on one too many times.",
      g: { key: "glitchwyrm", name: "Glitchwyrm", title: "THE BUG IN THE MOUNTAIN", hp: 100, every: 7.5, dmg: 9, waves: 4, you: 100,
        quote: "ERR0R: M4GE N0T F0UND. D3L3TING..." },
      reward: { ach: "cp-peaks", slot: "orb", item: "glitch" } },
    { key: "colosseum", name: "Colosseum of Legends", color: "#FFB347", packs: ["sports", "classics"],
      blurb: "Roaring stands, ancient stories and the toughest crowd in the Spellbook.",
      g: { key: "champion", name: "The Iron Champion", title: "UNDEFEATED FOR TWELVE SEASONS", hp: 115, every: 7, dmg: 10, waves: 4, you: 100,
        quote: "Twelve seasons undefeated. You will not be the thirteenth." },
      reward: { ach: "cp-colosseum", slot: "trim", item: "laurel" } },
  ];
  const SPIRE = { key: "spire", name: "The Hollow Spire", color: "#2DE2FF", packs: ["random"],
    blurb: "A tower of erased words. Something at the top is eating the Spellbook, one answer at a time.",
    g: { key: "nullmancer", name: "The Nullmancer", title: "KEEPER OF THE HOLLOW SPIRE", hp: 170, waves: 6, you: 140, final: true,
      quote: "Every word you know, I have unspoken. Let us see what you have left.",
      phases: [
        { every: 7.5, dmg: 8 },
        { every: 6.5, dmg: 9, hex: "fog", name: "THE FOG RISES", sub: "From the next wave, the prompt hides in fog. It strikes faster!" },
        { every: 5.5, dmg: 10, hex: "mirror", name: "THE MIRROR CRACKS", sub: "From the next wave, your runes run backwards. It's desperate!" },
      ] },
    reward: { ach: "cp-spire", slot: "aura", item: "hollow" } };
  const ALL_REGIONS = REGIONS.concat([SPIRE]);
  const ROMAN = ["I", "II"];
  // Map positions in a 1000 x 300 box, left to right, the Spire last.
  const MAP_AT = [[50, 222], [230, 112], [410, 218], [590, 106], [770, 214], [930, 104]];

  function campSave() {
    const c = save.camp || (save.camp = {});
    if (typeof c.xp !== "number") c.xp = 0;
    if (!c.nodes || typeof c.nodes !== "object") c.nodes = {};
    return c;
  }
  const nodeId = (ri, n) => `${ALL_REGIONS[ri].key}:${n === 2 || ALL_REGIONS[ri] === SPIRE ? "g" : n}`;
  const nodeRec = (ri, n) => campSave().nodes[nodeId(ri, n)] || null;
  const cleared = (ri, n) => { const r = nodeRec(ri, n); return !!r && r.stars >= 1; };
  const beaten = (ri) => cleared(ri, ALL_REGIONS[ri] === SPIRE ? 0 : 2);
  function regionOpen(ri) {
    if (ri === 0) return true;
    if (ALL_REGIONS[ri] === SPIRE) return REGIONS.every((_, i) => beaten(i));
    return beaten(ri - 1);
  }
  function nodeOpen(ri, n) { return regionOpen(ri) && (n === 0 || cleared(ri, n - 1)); }
  const nodeCount = (ri) => (ALL_REGIONS[ri] === SPIRE ? 1 : 3);
  function regionStars(ri) {
    let s = 0;
    for (let n = 0; n < nodeCount(ri); n++) { const r = nodeRec(ri, n); s += r ? r.stars : 0; }
    return s;
  }
  const totalStars = () => ALL_REGIONS.reduce((a, _, i) => a + regionStars(i), 0);
  const MAX_STARS = REGIONS.length * 9 + 3;
  const stageGoals = (ri) => STAGE_STARS.map((v) => Math.round((v * (1 + 0.2 * ri)) / 50) * 50);
  function stageStars(ri, pts) { return stageGoals(ri).filter((g) => pts >= g).length; }
  // The furthest region you can play, which the map opens on.
  function frontier() {
    let ri = 0;
    ALL_REGIONS.forEach((_, i) => { if (regionOpen(i)) ri = i; });
    return ri;
  }
  // Mage level: every point scored in the campaign is XP.
  const xpNeed = (l) => 1000 + 500 * (l - 1);
  function lvInfo(xp) {
    let l = 1, rest = Math.max(0, xp | 0);
    while (rest >= xpNeed(l)) { rest -= xpNeed(l); l += 1; }
    return { l, rest, need: xpNeed(l) };
  }
  function nodeName(ri, n) {
    const R = ALL_REGIONS[ri];
    if (R === SPIRE) return R.g.name;
    return n === 2 ? R.g.name : `Stage ${ROMAN[n]}: ${(PACK[R.packs[n]] || {}).name || R.packs[n]}`;
  }

  // ---------------- the menu card ----------------
  function paintCampCard() {
    const c = campSave();
    const lv = lvInfo(c.xp);
    $("#mc-lv").textContent = `LV ${lv.l}`;
    $("#mc-pips").innerHTML = ALL_REGIONS.map((R, i) =>
      `<i class="${beaten(i) ? "on" : regionOpen(i) ? "open" : ""}${R === SPIRE ? " spire" : ""}" style="--c:${R.color}"></i>`).join("");
    const ri = frontier(), R = ALL_REGIONS[ri];
    let sub;
    if (beaten(REGIONS.length)) sub = `The Spire has fallen! ${totalStars()} of ${MAX_STARS} stars. Go back for the rest.`;
    else if (!c.xp && !Object.keys(c.nodes).length) sub = "Five regions, five guardians and a boss at the top of the Spire.";
    else {
      let n = 0;
      while (n < nodeCount(ri) - 1 && cleared(ri, n)) n += 1;
      sub = R === SPIRE ? "The Hollow Spire is open. The Nullmancer is waiting." : `Next: ${nodeName(ri, n)} in the ${R.name}.`;
    }
    $("#mc-sub").textContent = sub;
    $("#menu-camp").dataset.boss = R.g.key;
  }

  // ---------------- the map ----------------
  let campSel = 0;
  function openCamp(ri) {
    abandonSolo();
    solo = null;
    campSel = ri == null ? frontier() : ri;
    renderCamp();
    show("s-camp");
  }
  function segPath(a, b) {
    const mx = (a[0] + b[0]) / 2;
    return `M${a[0]} ${a[1]} C${mx} ${a[1]} ${mx} ${b[1]} ${b[0]} ${b[1]}`;
  }
  function renderCamp() {
    const c = campSave();
    const lv = lvInfo(c.xp);
    $("#cp-lv").textContent = `MAGE LV ${lv.l}`;
    $("#cp-xp").style.transform = `scaleX(${lv.rest / lv.need})`;
    $("#cp-xp-t").textContent = `${fmt(lv.rest)} / ${fmt(lv.need)} XP`;
    $("#cp-stars").innerHTML = `&#9733; <b>${totalStars()}</b> / ${MAX_STARS}`;
    Sprites.avatar($("#cp-me"), prefs.avatar, 2, { look: myLook() });

    // the trail: lit up to the furthest open region
    const svg = $("#cp-path");
    let paths = "";
    for (let i = 0; i < MAP_AT.length - 1; i++) {
      const d = segPath(MAP_AT[i], MAP_AT[i + 1]);
      const lit = regionOpen(i + 1);
      paths += `<path class="trail-bed" d="${d}" vector-effect="non-scaling-stroke"/>`;
      paths += `<path class="trail${lit ? " lit" : ""}" d="${d}" style="--c:${ALL_REGIONS[i + 1].color}" vector-effect="non-scaling-stroke"/>`;
    }
    svg.innerHTML = paths;

    const wrap = $("#cp-nodes");
    wrap.innerHTML = "";
    const here = frontier();
    ALL_REGIONS.forEach((R, i) => {
      const open = regionOpen(i), done = beaten(i);
      const b = el("button", "cp-node" + (open ? "" : " locked") + (done ? " done" : "") + (i === here && !done ? " here" : "") + (i === campSel ? " sel" : "") + (R === SPIRE ? " spire" : ""));
      b.type = "button";
      b.style.left = MAP_AT[i][0] / 10 + "%";
      b.style.top = MAP_AT[i][1] / 3 + "%";
      b.style.setProperty("--c", R.color);
      b.setAttribute("aria-pressed", String(i === campSel));
      b.setAttribute("aria-label", `${R.name}${open ? "" : " (locked)"}, ${regionStars(i)} of ${nodeCount(i) * 3} stars`);
      const disc = el("span", "cp-disc");
      const ic = cnv(R === SPIRE ? 64 : 40, R === SPIRE ? 64 : 40);
      if (R === SPIRE) { ic.dataset.boss = "nullmancer"; Sprites.boss(ic, "nullmancer", { t: 0 }); } else Sprites.packIcon(ic, (PACK[R.packs[0]] || {}).icon || "star", open ? R.color : "#5a4a6a");
      disc.appendChild(ic);
      if (!open) disc.appendChild(el("span", "cp-lock", "&#128274;"));
      b.appendChild(disc);
      b.appendChild(el("span", "cp-label", `<b>${esc(R.name)}</b><small>&#9733; ${regionStars(i)} / ${nodeCount(i) * 3}</small>`));
      if (i === here && !done) {
        const me = cnv(44, 44, "cp-me-mk");
        me.dataset.me = "1";
        b.appendChild(me);
      }
      b.addEventListener("click", () => { Sfx.play("click"); campSel = i; renderCamp(); });
      wrap.appendChild(b);
    });
    renderRegion(campSel);
    sceneFor("s-camp");
  }

  function renderRegion(ri) {
    const R = ALL_REGIONS[ri];
    const box = $("#cp-region");
    box.style.setProperty("--c", R.color);
    const open = regionOpen(ri);
    const packs = R === SPIRE ? "Prompts from every pack" : R.packs.map((k) => esc((PACK[k] || {}).name || k)).join(" + ");
    let html = `<div class="cr-head"><div><h3>${esc(R.name.toUpperCase())}</h3><p>${esc(R.blurb)}</p></div><span class="cr-packs">${packs}</span></div>`;
    if (!open) {
      const need = R === SPIRE ? "Defeat all five guardians to open the Spire." : `Defeat ${REGIONS[ri - 1].g.name} in the ${REGIONS[ri - 1].name} to open this region.`;
      html += `<p class="cr-locked">&#128274; ${esc(need)}</p>`;
    }
    box.innerHTML = html;
    const list = el("div", "cr-nodes");
    for (let n = 0; n < nodeCount(ri); n++) {
      const fight = n === 2 || R === SPIRE;
      const can = nodeOpen(ri, n), rec = nodeRec(ri, n);
      const row = el("div", "cr-node" + (fight ? " fight" : "") + (can ? "" : " locked") + (rec && rec.stars ? " cleared" : ""));
      const ic = el("span", "cr-ic");
      if (fight) {
        const bc = cnv(64, 64);
        bc.dataset.boss = R.g.key;
        Sprites.boss(bc, R.g.key, { t: 0 });
        ic.appendChild(bc);
      } else {
        const pc = cnv(30, 30);
        const P = PACK[R.packs[n]] || {};
        Sprites.packIcon(pc, P.icon || "star", can ? P.color || R.color : "#5a4a6a");
        ic.appendChild(pc);
      }
      row.appendChild(ic);
      let sub;
      if (fight) {
        const g = R.g;
        sub = `${g.title} · ${g.hp} HP · ${g.waves} waves` + (g.final ? " · 3 phases" : "");
      } else {
        const goals = stageGoals(ri);
        sub = `${CAMP_ROUNDS} rounds · &#9733; ${fmt(goals[0])} · &#9733;&#9733; ${fmt(goals[1])} · &#9733;&#9733;&#9733; ${fmt(goals[2])}`;
      }
      const kicker = fight ? (R === SPIRE ? "FINAL BOSS" : "GUARDIAN") : `STAGE ${ROMAN[n]}`;
      row.appendChild(el("span", "cr-main", `<small class="cr-k">${kicker}</small><b>${esc(fight ? R.g.name : (PACK[R.packs[n]] || {}).name || "")}</b><small>${sub}</small>`));
      const stars = rec ? rec.stars : 0;
      row.appendChild(el("span", "cr-stars", `<span>${[0, 1, 2].map((k) => `<i class="${k < stars ? "on" : ""}">&#9733;</i>`).join("")}</span>` +
        (rec && rec.best ? `<small>BEST ${fmt(rec.best)}</small>` : "")));
      const btn = el("button", "btn small" + (can ? (rec && rec.stars ? "" : " primary glow") : ""), can ? (rec && rec.stars ? "REPLAY" : fight ? "FIGHT!" : "PLAY") : "&#128274;");
      btn.type = "button";
      btn.disabled = !can;
      if (!can && open) btn.title = `Clear ${nodeName(ri, n - 1)} first.`;
      btn.addEventListener("click", () => { Sfx.play("click"); startCampNode(ri, n); });
      row.appendChild(btn);
      list.appendChild(row);
    }
    box.appendChild(list);
    if (open && R.reward && !beaten(ri)) {
      const it = (LOOKS[R.reward.slot] || []).find((x) => x.key === R.reward.item);
      if (it) box.appendChild(el("p", "cr-reward", `Defeat ${esc(R.g.name)} to win the <b style="color:${it.color || "#fff"}">${esc(it.name)}</b> for your wardrobe.`));
    }
  }

  // ---------------- playing a node ----------------
  function startCampNode(ri, n) {
    if (!nodeOpen(ri, n)) return;
    const R = ALL_REGIONS[ri];
    const fight = n === 2 || R === SPIRE;
    solo = newRun(fight ? R.packs[0] : R.packs[n]);
    solo.mana = CAMP_MANA;
    solo.camp = { ri, n, id: nodeId(ri, n), packs: fight ? R.packs : [R.packs[n]] };
    solo.boss = fight ? makeBoss(R.g) : null;
    nextSoloRound();
  }
  function makeBoss(g) {
    return { g, key: g.key, hp: g.hp, max: g.hp, you: g.you, youMax: g.you, phase: 0, charge: 0, last: 0, wound: false,
      shownHp: g.hp, done: false, dead: false, ko: false, pose: 0, intro: false };
  }
  const bossPhase = (b) => (b.g.phases ? b.g.phases[b.phase] : { every: b.g.every, dmg: b.g.dmg });
  const campPack = () => {
    const ps = solo.camp.packs;
    return ps[(solo.round) % ps.length];
  };
  function campLabel(long) {
    const R = ALL_REGIONS[solo.camp.ri];
    if (solo.boss) return long ? `${solo.boss.g.name.toUpperCase()} · WAVE ${solo.round} OF ${runRounds()}` : `WAVE ${solo.round} / ${runRounds()}`;
    return long ? `${R.name.toUpperCase()} · ROUND ${solo.round} OF ${runRounds()}` : `STAGE ${ROMAN[solo.camp.n]} · ${solo.round} / ${runRounds()}`;
  }

  // The boss panel: its name, health, attack charge and phase pips.
  function setupBossUi() {
    const b = solo && solo.boss;
    $("#so-boss").hidden = !b;
    $("#so-you").hidden = !b;
    document.body.classList.toggle("bossfight", !!b);
    if (!b) { if (!mp.link) delete document.body.dataset.hex; return; }
    $("#bs-name").textContent = b.g.name;
    $("#bs-title").textContent = b.g.title;
    $("#s-solo").style.setProperty("--boss", b.key === "nullmancer" ? VOID_EYE[b.phase] : ALL_REGIONS[solo.camp.ri].color);
    $("#bs-phase").innerHTML = b.g.phases ? b.g.phases.map((_, i) => `<i class="${i <= b.phase ? "on" : ""}"></i>`).join("") : "";
    const hex = bossPhase(b).hex;
    if (hex) document.body.dataset.hex = hex; else delete document.body.dataset.hex;
    paintBossHp();
    Sprites.avatar($("#so-you-c"), prefs.avatar, 0, { look: myLook() });
  }
  const VOID_EYE = ["#2de2ff", "#ff3eb5", "#ff4d4d"];
  function paintBar(node, v, max) {
    const frac = clamp(v / max, 0, 1);
    $(".cur", node).style.transform = `scaleX(${frac})`;
    $(".lag", node).style.transform = `scaleX(${frac})`;
    $("b", node).textContent = `${Math.max(0, Math.round(v))} / ${max}`;
    node.classList.toggle("low", frac <= 0.3);
  }
  function paintBossHp() {
    const b = solo && solo.boss;
    if (!b) return;
    paintBar($("#bs-hp"), b.shownHp, b.max);
    paintBar($("#so-you-hp"), b.you, b.youMax);
  }

  function bossIntro(done) {
    const b = solo.boss;
    const ov = $("#so-intro");
    ov.hidden = false;
    ov.style.setProperty("--boss", b.key === "nullmancer" ? VOID_EYE[0] : ALL_REGIONS[solo.camp.ri].color);
    $("#bi-k").textContent = b.g.title;
    $("#bi-n").textContent = b.g.name.toUpperCase();
    $("#bi-q").textContent = `"${b.g.quote}"`;
    ov.classList.remove("go");
    void ov.offsetWidth;
    ov.classList.add("go");
    b.intro = true;
    Sfx.play("roar");
    if (window.Scene) { Scene.mood("storm"); setTimeout(() => Scene.flash(), 500); }
    const close = () => {
      if (!b.intro) return;
      b.intro = false;
      ov.hidden = true;
      done();
    };
    ov.onclick = close;
    setTimeout(close, 3600);
  }

  // Your spell lands on the boss.
  function bossHit(tier) {
    const b = solo && solo.boss;
    if (!b || b.done) return;
    let dmg = tier >= 5 ? Math.ceil(b.max / 4) : BOSS_DMG[tier] || 0;
    let heal = tier === 1 ? BOSS_HEAL : 0;
    b.hp = Math.max(0, b.hp - dmg);
    if (heal) b.you = Math.min(b.youMax, b.you + heal);
    let nextPhase = b.phase;
    if (b.g.phases && b.hp > 0) {
      const f = b.hp / b.max;
      nextPhase = Math.max(b.phase, f <= 1 / 3 ? 2 : f <= 2 / 3 ? 1 : 0);
    }
    const killed = b.hp <= 0;
    if (killed) { b.done = true; b.dead = true; $("#so-input").disabled = true; }
    const delay = BOSS_HIT_MS[clamp(tier, 0, 5)];
    const from = FX.center($("#so-input")), to = FX.center($("#bs-c"));
    bossSpellFx(tier, from, to, () => {
      b.shownHp = Math.max(b.hp, b.shownHp - dmg);
      paintBossHp();
      retrigger($("#so-boss"), "hurt", 380);
      if (dmg) FX.text(to.x + (Math.random() - 0.5) * 40, to.y - 70, `-${dmg}`, tier >= 5 ? "#ff6ad5" : tier === 0 ? "#ffffff" : tierColor(tier), tier >= 4 ? 22 : 16);
      if (heal) {
        const y = FX.center($("#so-you-hp"));
        FX.burst(y.x, y.y, ["#6FCF4A", "#c8ffb0", "#ffffff"], 20, { speed: 120, up: 160, gravity: -60 });
        FX.text(y.x, y.y - 26, `+${heal}`, "#6FCF4A", 16);
        Sfx.play("heal");
      }
      if (killed) bossDown();
      else if (nextPhase > b.phase && !b.done) { b.phase = nextPhase; phaseFlash(b); }
    }, delay);
  }
  function retrigger(node, cls, ms) {
    if (!node) return;
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
    clearTimeout(node["_" + cls]);
    node["_" + cls] = setTimeout(() => node.classList.remove(cls), ms);
  }
  function bossSpellFx(k, a, b, land, delay) {
    const col = tierColor(k);
    if (k <= 1) {
      FX.projectile(a, b, k ? "#6FCF4A" : "#ffffff", { time: 0.2, lift: 30, size: 6 });
      setTimeout(() => { FX.burst(b.x, b.y, [col, "#fff"], 12, { speed: 180 }); Sfx.play(k ? "hit" : "melee"); land(); }, delay);
    } else if (k === 2) {
      FX.bolt(a, b, "#8fb6ff");
      setTimeout(() => FX.bolt(a, b, col), 90);
      FX.projectile(a, b, col, { time: 0.26, lift: 10, size: 7 });
      Sfx.play("zap", 3);
      setTimeout(() => { FX.ring(b.x, b.y, col, 50); FX.burst(b.x, b.y, [col, "#fff"], 18, { speed: 220 }); Sfx.play("hit"); land(); }, delay);
    } else if (k === 3) {
      FX.ring(a.x, a.y, col, 60);
      FX.projectile(a, b, col, { time: 0.52, lift: 130, size: 12 });
      Sfx.play("ritual");
      setTimeout(() => { FX.ring(b.x, b.y, col, 80); FX.burst(b.x, b.y, [col, "#2a0b3d", "#fff"], 30, { speed: 260 }); Sfx.play("hit"); land(); }, delay);
    } else if (k === 4) {
      FX.projectile({ x: b.x + 240, y: -60 }, b, col, { time: 0.76, lift: 0, size: 20 });
      Sfx.play("meteor");
      setTimeout(() => {
        FX.shake();
        if (window.Scene) Scene.flash();
        FX.ring(b.x, b.y, col, 130);
        FX.burst(b.x, b.y, [col, "#FFD447", "#ff4d1a", "#fff"], 55, { speed: 380, up: 120 });
        FX.smoke(b.x, b.y, 16);
        land();
      }, delay);
    } else {
      Sfx.play("brawlogy");
      FX.confetti(40, Sprites.PRISM);
      const P = Sprites.PRISM;
      for (let i = 0; i < 6; i++) setTimeout(() => FX.bolt(a, b, P[i % P.length]), 950 + i * 55);
      setTimeout(() => FX.projectile(a, b, "#ffffff", { time: 0.32, lift: 40, size: 22 }), 1020);
      setTimeout(() => {
        FX.shake();
        if (window.Scene) Scene.flash();
        FX.ring(b.x, b.y, "#ff6ad5", 160);
        FX.ring(b.x, b.y, "#fff275", 100);
        FX.burst(b.x, b.y, P, 90, { speed: 420, up: 160 });
        land();
      }, delay);
    }
  }
  function phaseFlash(b) {
    const ph = b.g.phases[b.phase];
    $("#ph-t").textContent = `PHASE ${b.phase + 1}: ${ph.name}`;
    $("#ph-s").textContent = ph.sub;
    const f = $("#so-phase");
    f.style.setProperty("--boss", VOID_EYE[b.phase]);
    f.hidden = false;
    retrigger(f, "go", 2600);
    clearTimeout(f._t);
    f._t = setTimeout(() => { f.hidden = true; }, 2600);
    $("#s-solo").style.setProperty("--boss", VOID_EYE[b.phase]);
    $("#bs-phase").innerHTML = b.g.phases.map((_, i) => `<i class="${i <= b.phase ? "on" : ""}"></i>`).join("");
    Sfx.play("phase");
    FX.shake();
    if (window.Scene) { Scene.flash(); Scene.tint(VOID_EYE[b.phase]); }
  }
  function bossDown() {
    const b = solo.boss;
    const c = FX.center($("#bs-c"));
    $("#so-boss").classList.add("down");
    FX.smoke(c.x, c.y, 24);
    FX.burst(c.x, c.y, [ALL_REGIONS[solo.camp.ri].color, "#FFD447", "#fff"], 70, { speed: 360, up: 140 });
    FX.text(c.x, c.y - 90, b.g.final ? "THE NULLMANCER FALLS!" : "DEFEATED!", "#FFD447", 20);
    FX.confetti(90, CONFETTI);
    Sfx.play("ko");
    msg("so", `${b.g.name} is defeated!`, "good");
    setTimeout(() => endSoloRound(), 700);
  }
  // The boss strikes back.
  function bossAttack() {
    const b = solo.boss, round = cur;
    const ph = bossPhase(b);
    b.pose = performance.now() + 600;
    const a = FX.center($("#bs-c")), t = FX.center($("#so-you-hp"));
    const col = b.key === "nullmancer" ? VOID_EYE[b.phase] : ALL_REGIONS[solo.camp.ri].color;
    FX.ring(a.x, a.y, col, 70);
    FX.projectile(a, t, col, { time: 0.42, lift: 90, size: 12 });
    Sfx.play("ritual");
    setTimeout(() => {
      if (cur !== round || round.ended || b.done) return;
      b.you = Math.max(0, b.you - ph.dmg);
      paintBossHp();
      FX.burst(t.x, t.y, [col, "#ff5a6a", "#fff"], 24, { speed: 220 });
      FX.text(t.x, t.y - 26, `-${ph.dmg}`, "#FF5A6A", 18);
      FX.shake();
      shakeCircle("so");
      retrigger($("#so-you"), "hurt", 420);
      Sfx.play("ouch");
      if (b.you <= 0) {
        b.done = true;
        b.ko = true;
        $("#so-input").disabled = true;
        msg("so", `${b.g.name} knocked you out!`, "bad");
        Sfx.play("brawlLose");
        endSoloRound();
      }
    }, 450);
  }
  function bossFrame(t, now) {
    const b = solo.boss;
    Sprites.boss($("#bs-c"), b.key, { t, pose: b.pose > now ? 1 : b.done && !b.dead ? 2 : 0, phase: b.phase });
    const live = cur.started && !cur.ended && !b.done;
    if (live && b.last) {
      const ph = bossPhase(b);
      b.charge += (now - b.last) / (ph.every * 1000);
      if (b.charge >= 0.8 && !b.wound) { b.wound = true; Sfx.play("windup"); }
      if (b.charge >= 1) { b.charge = 0; b.wound = false; bossAttack(); }
    }
    b.last = now;
    $("#bs-charge").style.transform = `scaleX(${clamp(b.charge, 0, 1)})`;
    $("#bs-charge-w").classList.toggle("hot", live && b.charge >= 0.8);
  }

  // ---------------- the result ----------------
  async function campEnd() {
    const run = solo;
    const cp = run.camp, R = ALL_REGIONS[cp.ri], b = run.boss;
    cur = null;
    const c = campSave();
    const before = lvInfo(c.xp);
    const wasBeaten = beaten(cp.ri);
    let stars, win;
    if (b) {
      win = b.dead;
      stars = win ? 1 + (b.you / b.youMax >= 0.5 ? 1 : 0) + (b.you / b.youMax >= 0.8 ? 1 : 0) : 0;
    } else {
      stars = stageStars(cp.ri, run.total);
      win = stars >= 1;
    }
    const bonus = b && win ? 500 * (cp.ri + 1) : 0;
    const gained = run.total + bonus;
    c.xp += gained;
    const rec = c.nodes[cp.id] || (c.nodes[cp.id] = { stars: 0, best: 0, plays: 0 });
    const newBest = run.total > rec.best && run.total > 0;
    rec.stars = Math.max(rec.stars, stars);
    rec.best = Math.max(rec.best, run.total);
    rec.plays += 1;
    save.solo.up += run.up;
    save.solo.down += run.down;
    save.solo.mana += run.spent;
    persist();
    const firstWin = b && win && !wasBeaten;
    if (firstWin && R.reward) unlock(R.reward.ach);
    checkAch();
    const after = lvInfo(c.xp);
    document.body.classList.remove("bossfight");
    if (!mp.link) delete document.body.dataset.hex;

    // titles
    let title, sub;
    if (b) {
      if (win) title = b.g.final ? "THE SPIRE FALLS" : "GUARDIAN DEFEATED";
      else title = b.ko ? "KNOCKED OUT" : `${b.g.name.toUpperCase()} ENDURES`;
      if (win && b.g.final) sub = "The Nullmancer's hold on the Spellbook is broken. Every word is free again.";
      else if (win) sub = `${b.g.name} is beaten with ${b.you} of ${b.youMax} health left.`;
      else sub = b.ko ? `${b.g.name} still had ${b.hp} of ${b.max} health. Rarer spells hit harder, and Minor Hexes heal you.`
        : `You survived every wave, but ${b.g.name} still had ${b.hp} health. Fill your pages faster to take fewer hits.`;
    } else {
      const goals = stageGoals(cp.ri);
      title = win ? "STAGE CLEARED" : "SO CLOSE";
      sub = win ? `${R.name} · ${(PACK[cp.packs[0]] || {}).name}` + (stars < 3 ? `. ${fmt(goals[stars])} points for the next star.` : ". A perfect page!")
        : `You need ${fmt(goals[0])} points to clear this stage. Rarer spells score far more.`;
    }
    const box = $("#ce-box");
    box.classList.toggle("win", win);
    box.style.setProperty("--c", b && b.key === "nullmancer" ? VOID_EYE[0] : R.color);
    $("#ce-title").textContent = title;
    $("#ce-title").classList.toggle("gold", win);
    $("#ce-sub").textContent = sub;
    $("#ce-boss-w").hidden = !b;
    $("#ce-boss-w").classList.toggle("down", !!(b && win));
    if (b) $("#ce-boss").dataset.boss = b.key; else delete $("#ce-boss").dataset.boss;
    $$("#ce-stars i").forEach((s) => s.classList.remove("on", "had"));
    $$("#ce-stars i").forEach((s, i) => { if (i < rec.stars && i >= stars) s.classList.add("had"); });
    $("#ce-score").textContent = "0";
    rollUp($("#ce-score"), 0, run.total, 1200);
    $("#ce-best").textContent = newBest && rec.plays > 1 ? "NEW BEST!" : rec.plays > 1 ? `BEST ${fmt(rec.best)}` : "";
    $("#ce-lv").textContent = `LV ${after.l}`;
    $("#ce-xp-t").textContent = `+${fmt(gained)} XP` + (bonus ? ` (includes +${fmt(bonus)} victory bonus)` : "");
    const bar = $("#ce-xpbar");
    bar.style.transition = "none";
    bar.style.transform = `scaleX(${after.l > before.l ? 0 : before.rest / before.need})`;
    void bar.offsetWidth;
    bar.style.transition = "";
    setTimeout(() => { bar.style.transform = `scaleX(${after.rest / after.need})`; }, 500);

    // rewards
    const rw = [];
    if (firstWin && R.reward) {
      const it = (LOOKS[R.reward.slot] || []).find((x) => x.key === R.reward.item);
      if (it) rw.push(`<div class="ce-rw" style="--c:${it.color}"><i class="sw"></i><span><small>NEW FOR YOUR WARDROBE</small><b>${esc(it.name)}</b></span></div>`);
      const next = ALL_REGIONS[cp.ri + 1];
      if (next && regionOpen(cp.ri + 1)) rw.push(`<div class="ce-rw" style="--c:${next.color}"><i class="sw map"></i><span><small>REGION UNLOCKED</small><b>${esc(next.name)}</b></span></div>`);
    }
    if (!b && win && !cleared(cp.ri, cp.n + 1) && nodeOpen(cp.ri, cp.n + 1) && rec.plays === 1) {
      rw.push(`<div class="ce-rw" style="--c:${R.color}"><i class="sw map"></i><span><small>NOW OPEN</small><b>${esc(nodeName(cp.ri, cp.n + 1))}</b></span></div>`);
    }
    $("#ce-rewards").innerHTML = rw.join("");

    // what CONTINUE does: the next node, else the map
    const nxt = nextNode(cp.ri, cp.n);
    const go = $("#ce-next");
    go.innerHTML = !(win && nxt) ? "MAP &#9654;" : nxt[0] !== cp.ri ? `ON TO ${esc(ALL_REGIONS[nxt[0]].name.toUpperCase())} &#9654;` : `NEXT: ${esc(nodeName(nxt[0], nxt[1]).toUpperCase())} &#9654;`;
    go.onclick = () => { Sfx.play("click"); if (win && nxt) { if (nxt[0] !== cp.ri) openCamp(nxt[0]); else startCampNode(nxt[0], nxt[1]); } else openCamp(cp.ri); };
    $("#ce-retry").textContent = win ? "REPLAY" : "TRY AGAIN";
    $("#ce-retry").onclick = () => { Sfx.play("click"); startCampNode(cp.ri, cp.n); };
    $("#ce-map").hidden = !(win && nxt);

    show("s-camp-end");
    if (window.Scene) Scene.mood(win ? "gold" : "calm");
    for (let i = 0; i < stars; i++) setTimeout(() => { const s = $$("#ce-stars i")[i]; if (s && screen === "s-camp-end") { s.classList.add("on"); Sfx.play("star", i); } }, 700 + i * 420);
    if (win) {
      Sfx.play(b && b.g.final ? "final" : "brawlWin");
      FX.confetti(b ? (b.g.final ? 220 : 140) : 60 + stars * 30, b && b.g.final ? Sprites.PRISM : CONFETTI);
      if (b && b.g.final) setTimeout(() => { if (screen === "s-camp-end") FX.confetti(160, CONFETTI); }, 1400);
    } else Sfx.play("brawlLose");
    if (after.l > before.l) setTimeout(() => levelUp(after.l), 1500 + stars * 420);
    solo = null;
  }
  function nextNode(ri, n) {
    if (ri < ALL_REGIONS.length && n + 1 < nodeCount(ri) && nodeOpen(ri, n + 1)) return [ri, n + 1];
    if (ri + 1 < ALL_REGIONS.length && regionOpen(ri + 1)) {
      let k = 0;
      while (k < nodeCount(ri + 1) - 1 && cleared(ri + 1, k)) k += 1;
      return [ri + 1, k];
    }
    return null;
  }
  function levelUp(l) {
    const ov = $("#lvup");
    $("#lvup-n").textContent = l;
    ov.hidden = false;
    retrigger(ov, "go", 2400);
    clearTimeout(ov._t);
    ov._t = setTimeout(() => { ov.hidden = true; }, 2400);
    Sfx.play("levelUp");
    FX.confetti(80, ["#FFD447", "#fff3b0", "#B23CFF", "#ffffff"]);
  }
  $("#lvup").addEventListener("click", () => { $("#lvup").hidden = true; });

  // Bosses, the map marker and the menu card breathe with the animation loop.
  function campFrame(t) {
    if (screen === "s-solo" && solo && solo.boss && solo.boss.intro) {
      Sprites.boss($("#bi-c"), solo.boss.key, { t, pose: Math.floor(t / 900) % 3 === 2 ? 1 : 0 });
    } else if (screen === "s-camp") {
      $$("#s-camp canvas[data-boss]").forEach((c, i) => Sprites.boss(c, c.dataset.boss, { t: t + i * 400 }));
      const me = $("#s-camp canvas[data-me]");
      if (me) Sprites.animatedAvatar(me, prefs.avatar, 0, t, myLook());
    } else if (screen === "s-camp-end") {
      const c = $("#ce-boss");
      if (c.dataset.boss && !$("#ce-boss-w").hidden) Sprites.boss(c, c.dataset.boss, { t, pose: $("#ce-box").classList.contains("win") ? 0 : 2 });
    } else if (screen === "s-menu") {
      const k = $("#menu-camp").dataset.boss;
      if (k) Sprites.boss($("#mc-boss"), k, { t });
    }
  }

  // ------------------------------------------------------------------
  // Multiplayer: create / join
  // ------------------------------------------------------------------
  let formMode = "join";
  let roomListT = 0;
  // PUBLIC ROOM: the open public rooms, refreshed every few seconds.
  const MODE_NAMES = { classic: "Classic", council: "Council", combat: "Combat", covens: "Covens" };
  async function loadRoomList() {
    const r = await Net.api(BASE, "/api/public");
    if (!r || !r.ok || screen !== "s-form" || formMode !== "public") return;
    renderRoomList(r.rooms || []);
  }
  function renderRoomList(rooms) {
    const ul = $("#f-rooms");
    const sig = JSON.stringify(rooms);
    if (ul.dataset.sig === sig) return;
    ul.dataset.sig = sig;
    $("#f-rooms-n").textContent = rooms.length ? String(rooms.length) : "";
    ul.innerHTML = "";
    if (!rooms.length) {
      ul.appendChild(el("li", "room-none", "No public rooms are open right now. <b>QUICK PLAY</b> starts one, and the next mages who tap PUBLIC ROOM land in it."));
      return;
    }
    rooms.forEach((rm) => {
      const li = el("li", "room-row" + (rm.players >= rm.max ? " full" : ""));
      li.style.setProperty("--c", rm.color || "#B23CFF");
      li.appendChild(avatarCanvas(rm.avatar, 64));
      const where = rm.phase === "lobby" ? "IN THE LOBBY" : `ROUND ${rm.round} OF ${rm.rounds}`;
      const bots = rm.bots ? ` · ${rm.bots} bot${rm.bots > 1 ? "s" : ""}` : "";
      li.appendChild(el("span", "rr-main", `<b>${esc(rm.host)}'s room</b><small>${esc(MODE_NAMES[rm.mode] || "Classic")} · ${esc(rm.pack)} · ${rm.players}/${rm.max} mages${bots}</small>`));
      li.appendChild(el("span", "rr-phase" + (rm.phase === "lobby" ? " open" : ""), where));
      const b = el("button", "btn small" + (rm.phase === "lobby" ? " primary" : ""), rm.players >= rm.max ? "FULL" : "JOIN");
      b.type = "button";
      b.disabled = rm.players >= rm.max;
      b.addEventListener("click", () => { Sfx.play("click"); joinListed(rm.code); });
      li.appendChild(b);
      ul.appendChild(li);
    });
  }
  async function joinListed(code) {
    const name = $("#f-name").value.trim().replace(/\s+/g, " ");
    if (!NAME_RE.test(name)) return formErr("Pick your mage name first: 3 to 12 letters or numbers.", "#f-name");
    const r = await Net.api(BASE, `/api/rooms/${code}/join`, Object.assign({ name, avatar: prefs.avatar }, lookBody()));
    if (!r.ok) { loadRoomList(); return formErr(r.error || "That room just closed. Try another.", r.field === "name" ? "#f-name" : null); }
    prefs.name = name;
    savePrefs();
    mp.created = null;
    Sfx.play("join");
    enterRoom({ code: r.code, pid: r.pid, token: r.token, name: r.name });
  }
  function openForm(mode, code) {
    formMode = mode;
    abandonSolo();
    $("#form-title").textContent = { create: "CREATE A ROOM", public: "PUBLIC ROOM" }[mode] || "JOIN A ROOM";
    $("#code-field").hidden = mode !== "join";
    $("#f-submit").textContent = { create: "CREATE ROOM", public: "QUICK PLAY" }[mode] || "JOIN";
    $("#f-rooms-wrap").hidden = mode !== "public";
    clearInterval(roomListT);
    if (mode === "public") { $("#f-rooms").innerHTML = ""; loadRoomList(); roomListT = setInterval(() => { if (screen === "s-form" && formMode === "public") loadRoomList(); else clearInterval(roomListT); }, 5000); }
    $("#f-code").value = code || (mode === "join" && CFG.room) || "";
    $("#f-name").value = prefs.name || "";
    $("#f-err").hidden = true;
    renderAvatarPicker();
    show("s-form");
    const first = mode === "join" && !$("#f-code").value ? $("#f-code") : $("#f-name");
    first.focus({ preventScroll: true });
  }
  // What the server needs to show this mage's wardrobe (see the wardrobe section).
  // ---------------- wardrobe (cosmetics earned through achievements) ----------------
  const LOOKS = CFG.looks || {};
  const SLOTS = [["hat", "HAT"], ["trim", "ROBE TRIM"], ["orb", "ORB"], ["aura", "AURA"]];
  Sprites.setLooks(LOOKS);
  const owns = (it) => !it.ach || !!save.ach[it.ach];
  function myLook() {
    // Only pieces this browser has earned (an achievement can't be lost, but a cleared save can).
    const out = {};
    SLOTS.forEach(([slot]) => {
      const it = (LOOKS[slot] || []).find((x) => x.key === prefs.look[slot]);
      if (it && owns(it)) out[slot] = it.key;
    });
    return out;
  }
  function lookBody() { return { look: myLook() }; }
  function ownedCount() {
    return SLOTS.reduce((n, [slot]) => n + (LOOKS[slot] || []).filter(owns).length, 0);
  }
  function paintWardrobeBtns() {
    const n = ownedCount();
    $("#f-wardrobe-n").textContent = n ? `(${n})` : "";
  }
  let wdT = 0;
  function openWardrobe() {
    renderWardrobe();
    openModal("m-wardrobe");
    cancelAnimationFrame(wdT);
    const c = $("#wd-mage");
    const loop = (t) => {
      if ($("#m-wardrobe").hidden) return;
      Sprites.animatedAvatar(c, prefs.avatar, 0, t, myLook());
      wdT = requestAnimationFrame(loop);
    };
    wdT = requestAnimationFrame(loop);
  }
  function renderWardrobe() {
    $("#wd-name").textContent = Sprites.AVATARS[prefs.avatar] || "";
    const wrap = $("#wd-slots");
    wrap.innerHTML = "";
    const look = myLook();
    SLOTS.forEach(([slot, label]) => {
      const items = LOOKS[slot] || [];
      const row = el("div", "wd-slot");
      const got = items.filter(owns).length;
      row.appendChild(el("div", "wd-head", `<b>${label}</b><span>${got} / ${items.length}</span>`));
      const opts = el("div", "wd-opts");
      const mk = (it) => {
        const on = it ? look[slot] === it.key : !look[slot];
        const locked = it && !owns(it);
        const b = el("button", "wd-opt" + (on ? " on" : "") + (locked ? " locked" : ""));
        b.type = "button";
        b.setAttribute("aria-pressed", String(on));
        const ach = it && it.ach ? ACH.find((a) => a.key === it.ach) : null;
        b.title = !it ? "Your mage's own" : locked ? `Locked: ${ach ? ach.name + " (" + ach.desc + ")" : "keep playing"}` : it.name;
        const sw = el("span", "sw");
        if (!it) sw.classList.add("none");
        else if (it.color) sw.style.setProperty("--c", it.color);
        else {
          const hc = cnv(40, 40);
          Sprites.avatar(hc, prefs.avatar, 0, { look: { hat: it.key } });
          sw.appendChild(hc);
          sw.classList.add("hat");
        }
        if (it && it.key === "prism") sw.classList.add("prism");
        b.appendChild(sw);
        b.appendChild(el("span", "nm", !it ? (slot === "aura" ? "NONE" : "OWN") : locked ? "&#128274;" : esc(it.name)));
        b.addEventListener("click", () => {
          if (locked) { toast("Locked", ach ? `Unlock "${ach.name}": ${ach.desc}` : "Keep playing to earn it.", true); return; }
          Sfx.play("click");
          if (it) prefs.look[slot] = it.key; else delete prefs.look[slot];
          savePrefs();
          renderWardrobe();
          paintAvatars();
          if (mp.link) send({ t: "look", look: myLook() });
        });
        opts.appendChild(b);
      };
      mk(null);
      items.forEach(mk);
      row.appendChild(opts);
      wrap.appendChild(row);
    });
  }
  $("#f-wardrobe").addEventListener("click", () => { Sfx.play("click"); openWardrobe(); });
  $("#ach-wardrobe").addEventListener("click", () => { Sfx.play("click"); $("#m-ach").hidden = true; openWardrobe(); });
  function renderAvatarPicker() {
    const wrap = $("#f-avatars");
    if (!wrap.childElementCount) {
      for (let i = 0; i < Sprites.COUNT; i++) {
        const b = el("button", "av");
        b.type = "button";
        b.setAttribute("role", "radio");
        b.setAttribute("aria-label", Sprites.AVATARS[i]);
        b.title = Sprites.AVATARS[i];
        const c = cnv(64, 64);
        b.appendChild(c);
        b.addEventListener("click", () => { prefs.avatar = i; savePrefs(); paintAvatars(); Sfx.play("click"); });
        b.addEventListener("mouseenter", () => { if (prefs.avatar !== i) Sprites.avatar(c, i, 1); });
        b.addEventListener("mouseleave", () => { Sprites.avatar(c, i, prefs.avatar === i ? 2 : 0, prefs.avatar === i ? { look: myLook() } : undefined); });
        wrap.appendChild(b);
      }
    }
    paintAvatars();
  }
  function paintAvatars() {
    $$(".av", $("#f-avatars")).forEach((b, i) => {
      b.setAttribute("aria-checked", String(i === prefs.avatar));
      Sprites.avatar($("canvas", b), i, i === prefs.avatar ? 2 : 0, i === prefs.avatar ? { look: myLook() } : undefined);
    });
    paintWardrobeBtns();
  }
  $("#f-code").addEventListener("input", (e) => {
    const v = e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
    if (v !== e.target.value) e.target.value = v;
    if (v.length === 4 && document.activeElement === e.target) $("#f-name").focus();
  });
  function formErr(text, focusSel) {
    const e = $("#f-err");
    e.textContent = text;
    e.hidden = false;
    Sfx.play("fizzle");
    if (focusSel) $(focusSel).focus();
  }
  $("#join-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#f-name").value.trim().replace(/\s+/g, " ");
    const code = $("#f-code").value.trim().toUpperCase();
    if (formMode === "join" && !/^[A-Z]{4}$/.test(code)) return formErr("Room codes are 4 letters.", "#f-code");
    if (!NAME_RE.test(name)) return formErr("Names are 3 to 12 letters or numbers (spaces, dots, dashes and underscores are fine too).", "#f-name");
    const btn = $("#f-submit");
    btn.disabled = true;
    const body = Object.assign({ name, avatar: prefs.avatar }, lookBody());
    const seat = freshSeat();
    if (formMode === "join" && seat && seat.code === code) Object.assign(body, { pid: seat.pid, token: seat.token });
    const path = { create: "/api/rooms", public: "/api/rooms/public" }[formMode] || `/api/rooms/${code}/join`;
    const r = await Net.api(BASE, path, body);
    btn.disabled = false;
    if (!r.ok) return formErr(r.error || "That didn't work. Try again.", r.field === "code" ? "#f-code" : r.field === "name" ? "#f-name" : null);
    prefs.name = name;
    savePrefs();
    mp.created = formMode === "create" || (formMode === "public" && r.created) ? r.code : null;
    if (formMode === "public") {
      if (r.created) toast("You're hosting", "No public rooms were open, so you made one. Other mages who tap PUBLIC ROOM will land here.");
      else toast("Found a room", `You're in room ${shownCode(r.code)}. Have fun!`);
    }
    Sfx.play("join");
    enterRoom({ code: r.code, pid: r.pid, token: r.token, name: r.name });
  });

  // ------------------------------------------------------------------
  // Multiplayer: the room connection
  // ------------------------------------------------------------------
  const mp = {
    link: null, seat: null, st: null, phaseKey: "", feedN: -1, created: null, applied: false, castId: 0,
    mineN: 0, brawlMineN: 0, streak: {}, castPose: {}, counts: {}, element: ELEMENTS[0], lastSec: null, lastBolt: 0,
    kickArm: null, gameWins: 0, chk: {}, chkT: {},
    done: new Set(JSON.parse(sessionStorage.getItem("brawlogy:done") || "[]")),
  };
  function once(key) {
    if (mp.done.has(key)) return false;
    mp.done.add(key);
    try { sessionStorage.setItem("brawlogy:done", JSON.stringify(Array.from(mp.done).slice(-200))); } catch (_) { /* ignore */ }
    return true;
  }
  function player(s, pid) { return (s.players || []).find((p) => p.id === pid) || { id: pid, name: "A mage who left", avatar: 0, score: 0, count: 0 }; }

  function enterRoom(seat) {
    if (mp.link) mp.link.stop();
    seat.at = Date.now();
    store.set("brawlogy:seat", seat);
    Object.assign(mp, { seat, st: null, phaseKey: "", feedN: -1, applied: false, mineN: 0, brawlMineN: 0, streak: {}, counts: {} });
    const pill = $("#room-pill");
    pill.hidden = false;
    pill.textContent = "ROOM " + shownCode(seat.code);
    $("#lb-code").textContent = shownCode(seat.code);
    hideCodeInUrl();
    $("#lb-players").innerHTML = "";
    $("#lb-players").dataset.sig = "";
    show("s-lobby");
    mp.link = new Net.RoomLink({ base: BASE, code: seat.code, pid: seat.pid, token: seat.token, onState, onMsg, onStatus });
    mp.link.start();
  }
  function exitRoom(note) {
    if (mp.link) mp.link.stop();
    mp.link = null;
    mp.st = null;
    store.del("brawlogy:seat");
    $("#room-pill").hidden = true;
    $("#conn").hidden = true;
    if (note) toast(note[0], note[1]);
    renderMenu();
    show("s-menu");
  }
  function leaveRoom() {
    if (mp.link) { mp.link.send({ t: "leave" }); mp.link.stop(true); }
    exitRoom();
  }
  async function rejoin(seat) {
    const r = await Net.api(BASE, `/api/rooms/${seat.code}/join`, { pid: seat.pid, token: seat.token });
    if (r.ok) { enterRoom({ code: r.code, pid: r.pid, token: r.token, name: r.name }); return; }
    store.del("brawlogy:seat");
    if (r.status === 404) { toast("Room closed", `Room ${seat.code} has closed.`); renderMenu(); show("s-menu"); }
    else openForm("join", seat.code);
  }
  function send(m) { if (mp.link) mp.link.send(m); }

  function onStatus(s) { $("#conn").hidden = s !== "reconnecting"; }

  function onMsg(m) {
    switch (m.t) {
      case "cast": onCastReply(m); break;
      case "error":
        if (!$("#m-custom").hidden) { $("#cu-err").textContent = m.error || ""; $("#cu-err").hidden = false; Sfx.play("fizzle"); }
        else toast("Hold on", m.error || "", true);
        break;
      case "custom-ok":
        $("#m-custom").hidden = true;
        toast("Custom prompts", m.n ? `${m.n} prompt${m.n > 1 ? "s" : ""} saved. They're played first.` : "Cleared. Prompts come from the theme pack.");
        break;
      case "kicked": exitRoom(["Removed", "The host removed you from the room."]); break;
      case "gone": exitRoom(["Room closed", "That room has closed."]); break;
      default: break;
    }
  }
  function castSent(text) {
    const id = ++mp.castId;
    send({ t: "cast", text, id });
    const px = !mp.st ? "mp" : mp.st.phase === "brawl" ? "br" : mp.st.phase === "c_cast" ? "cn" : mp.st.phase === "fight" ? "cb" : "mp";
    mp.chkT[id] = setTimeout(() => { delete mp.chkT[id]; mp.chk[id] = chkAdd(px, text); }, 350);
  }
  function onCastReply(m) {
    clearTimeout(mp.chkT[m.id]);
    delete mp.chkT[m.id];
    chkDone(mp.chk[m.id]);
    delete mp.chk[m.id];
    const px = m.brawl ? "br" : m.council ? "cn" : m.combat ? "cb" : "mp";
    if (m.combat && m.ok) { combatCharged(m); return; }
    if (m.council && m.ok) { msg(px, m.corrected ? `Close enough: ${m.name}!` : `Cast: ${m.name}`, "good"); Sfx.play("cast", 2); return; }
    if (m.council && m.reason === "already") { msg(px, `${m.by || "Someone"} already cast ${m.name} this round.`, "bad"); Sfx.play("already"); return; }
    if (m.ok) {
      msg(px, m.corrected ? `Close enough: ${m.name}!` : `Cast: ${m.name}`, "good");
      if (m.brawl) {
        mp.streak.me = (mp.streak.me || 0) + 1;
        Sfx.play("zap", mp.streak.me);
      } else {
        Sfx.play("cast", 1);
        flip = { at: performance.now(), color: "#B23CFF" };
      }
    } else if (m.reason === "not-accepted") fizzle(px, m.text || "That", m.why);
    else if (m.reason === "already") { msg(px, `You already cast ${m.name}.`, "bad"); Sfx.play("already"); }
    else if (m.reason === "slow down") msg(px, "Whoa, slow down a little!", "bad");
    else if (m.reason === "closed") msg(px, "Too late: time ran out.", "bad");
  }

  function onState(s) {
    const prev = mp.st;
    mp.st = s;
    const feed = s.feed || [];
    if (mp.feedN < 0) mp.feedN = feed.length ? feed[feed.length - 1].n : 0;
    else feed.forEach((ev) => { if (ev.n > mp.feedN) { mp.feedN = ev.n; onEvent(ev, s); } });
    const key = [s.games, s.phase, s.round, s.brawl ? s.brawl.i : "", s.council ? s.council.turn : ""].join(":");
    if (key !== mp.phaseKey) {
      mp.phaseKey = key;
      enterPhase(s, prev);
    }
    renderPhase(s);
  }

  function onEvent(ev, s) {
    const mine = ev.pid === s.you;
    if (ev.k === "join" && !mine && s.phase === "lobby") Sfx.play("join");
    else if ((ev.k === "leave" || ev.k === "kick") && !mine) Sfx.play("leave");
    else if (ev.k === "host" && mine) toast("You're the host now", "The host left, so the room is yours.");
    else if (ev.k === "duel") duelFx(ev, s);
    else if (ev.k === "hit") cbHitFx(ev, s);
    else if (ev.k === "heal") cbHealFx(ev, s);
    else if (ev.k === "ko") cbKoFx(ev, s);
    else if (ev.k === "emote") showEmote(ev, s);
  }

  // ------------------------------------------------------------------
  // Multiplayer: phases
  // ------------------------------------------------------------------
  function enterPhase(s) {
    const isHost = s.host === s.you;
    if (["round", "brawl", "c_cast", "fight"].indexOf(s.phase) < 0) chkClear(); // no casting now
    switch (s.phase) {
      case "lobby":
        show("s-lobby");
        if (isHost && mp.created === s.code && !mp.applied) {
          mp.applied = true;
          const r = prefs.room;
          send({ t: "settings", pack: r.pack, rounds: r.rounds, timer: r.timer, brawl: r.brawl, mode: r.mode || "classic", hexes: !!r.hexes });
        }
        break;
      case "countdown":
        if (s.council) {
          setupCouncil(s);
          show("s-council");
          $("#cn-ready").hidden = false;
          $("#cn-ready-k").textContent = `ROUND ${s.round} OF ${s.settings.rounds}`;
          $("#cn-ready-p").textContent = s.prompt ? s.prompt.text : "";
          $("#cn-ready-n").textContent = "";
          mp.lastSec = null;
          Sfx.play(s.round === 1 ? "start" : "reveal");
          if (s.round === 1) onGameStart(s);
          break;
        }
        if (s.combat) {
          setupCombat(s);
          show("s-combat");
          $("#cb-ready").hidden = false;
          $("#cb-ready-k").textContent = `WAVE ${s.round} OF ${s.settings.rounds}`;
          $("#cb-ready-p").textContent = s.prompt ? s.prompt.text : "";
          $("#cb-ready-n").textContent = "";
          const standing = s.combat.fighters.filter((f) => f.alive).length;
          $("#cb-ready-sub").textContent = s.round === 1
            ? "Every right answer charges a spell. The rarer the answer, the stronger the spells you can pick. Last mage standing wins."
            : `${standing} mages still standing. New prompt, same health.`;
          mp.lastSec = null;
          Sfx.play(s.round === 1 ? "start" : "reveal");
          if (s.round === 1) onGameStart(s);
          break;
        }
        setupRound(s);
        show("s-mp");
        $("#mp-ready").hidden = false;
        $("#mp-ready-k").textContent = `ROUND ${s.round} OF ${s.settings.rounds}`;
        $("#mp-ready-p").textContent = s.prompt ? s.prompt.text : "";
        $("#mp-ready-n").textContent = "";
        mp.lastSec = null;
        Sfx.play(s.round === 1 ? "start" : "reveal");
        if (s.round === 1) onGameStart(s);
        break;
      case "round":
        if (screen !== "s-mp") setupRound(s);
        show("s-mp");
        $("#mp-ready").hidden = true;
        Sfx.play("countdown", 0);
        $("#mp-input").disabled = false;
        $("#mp-input").focus({ preventScroll: true });
        mp.lastSec = null;
        break;
      case "fight":
        if (screen !== "s-combat") setupCombat(s);
        show("s-combat");
        $("#cb-ready").hidden = true;
        mp.lastSec = null;
        startWave(s);
        break;
      case "fight_end":
        if (screen !== "s-combat") setupCombat(s);
        show("s-combat");
        $("#cb-ready").hidden = true;
        endCombat(s);
        break;
      case "c_cast":
      case "c_vote":
      case "c_result":
        if (screen !== "s-council") setupCouncil(s);
        show("s-council");
        $("#cn-ready").hidden = true;
        mp.lastSec = null;
        enterCouncilPhase(s);
        break;
      case "reveal":
        $("#mp-input").disabled = true;
        show("s-reveal");
        renderReveal(s);
        Sfx.play("gong");
        recordRound(s);
        break;
      case "brawl_intro":
        show("s-brawl");
        setupBrawl(s);
        flashBrawl();
        break;
      case "brawl":
        if (screen !== "s-brawl" || !$("#br-fighters").childElementCount) setupBrawl(s);
        show("s-brawl");
        startBrawl(s);
        break;
      case "brawl_end":
        if (screen !== "s-brawl" || !$("#br-fighters").childElementCount) setupBrawl(s);
        show("s-brawl");
        endBrawl(s);
        break;
      case "scores":
        show("s-scores");
        renderScores(s);
        break;
      case "final":
        show("s-final");
        renderFinal(s);
        break;
      default:
        break;
    }
  }

  function judgeNote() {
    return CFG.judge
      ? "The AI spell checker decides which answers count. A spell only you thought of is a Ritual; a shared one is a Cantrip."
      : "Any friendly answer counts. A spell only you thought of is a Ritual; a shared one is a Cantrip. No Brawls on custom prompts.";
  }
  // Covens: the Sun and Moon totals.
  const TEAM_NAME = { sun: "SUN COVEN", moon: "MOON COVEN" };
  function paintTeams(box, s) {
    const t = s.teams;
    box.hidden = !t;
    if (!t) return;
    const me = (s.players || []).find((p) => p.id === s.you);
    const total = (t.sun || 0) + (t.moon || 0);
    const sunPct = total ? Math.round((100 * t.sun) / total) : 50;
    const sig = [t.sun, t.moon, me && me.team].join(":");
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.innerHTML = `<span class="tb-side sun${me && me.team === "sun" ? " mine" : ""}"><i>\u2600\uFE0F</i><b>${TEAM_NAME.sun}</b><em>${fmt(t.sun)}</em></span>`
      + `<span class="tb-meter"><span class="tb-fill" style="width:${sunPct}%"></span></span>`
      + `<span class="tb-side moon${me && me.team === "moon" ? " mine" : ""}"><em>${fmt(t.moon)}</em><b>${TEAM_NAME.moon}</b><i>\u{1F319}</i></span>`;
  }

  // Hexes: lose a Brawl and your next round is cursed.
  const HEX = {
    mirror: ["MIRROR RUNE", "Your typing shows up backwards."],
    fog: ["FOG OF WORDS", "The prompt is hidden in fog for a few seconds."],
    shaky: ["SHAKY CIRCLE", "Your casting circle won't sit still."],
    hourglass: ["HIDDEN HOURGLASS", "You can't see the timer this round."],
    tiny: ["TINY RUNES", "Your spells are written very, very small."],
  };
  function paintHex(s) {
    const me = (s.players || []).find((p) => p.id === s.you);
    const hex = me && !s.council && !s.combat && (s.phase === "countdown" || s.phase === "round") ? me.hex : null;
    if ((document.body.dataset.hex || "") !== (hex || "")) {
      if (hex) document.body.dataset.hex = hex; else delete document.body.dataset.hex;
    }
    const tag = $("#mp-hex");
    tag.hidden = !hex || !HEX[hex];
    if (hex && HEX[hex]) tag.innerHTML = `<b>HEXED: ${HEX[hex][0]}</b>${esc(HEX[hex][1])}`;
    const rh = $("#mp-ready-hex");
    rh.hidden = tag.hidden;
    if (!tag.hidden) rh.innerHTML = tag.innerHTML;
  }
  function renderPhase(s) {
    const isHost = s.host === s.you;
    paintHex(s);
    paintTeams($("#mp-teams"), s);
    if (s.phase === "lobby") renderLobby(s);
    if (s.phase === "countdown" || s.phase === "round") {
      renderPlayers(s, $("#mp-players"), true);
      renderMine(s);
      renderDone(s);
    }
    if (s.phase.indexOf("brawl") === 0 && s.brawl) renderBrawl(s);
    if (s.council && screen === "s-council") renderCouncil(s);
    if (s.combat && screen === "s-combat") renderCombat(s);
    $("#cb-skip").hidden = !isHost || s.phase !== "fight_end";
    $("#rv-skip").hidden = !isHost;
    $("#cn-skip").hidden = !isHost || s.phase !== "c_result";
    $("#sc-skip").hidden = !isHost;
    $("#br-skip").hidden = !isHost || s.phase !== "brawl_end";
    $("#fn-again").hidden = !isHost;
    $("#fn-hint").textContent = isHost ? "Play again keeps everyone in this room. You can change the pack first." : "Waiting for the host to start another game...";
    $("#room-pill").textContent = `ROOM ${shownCode(s.code)}` + (isHost ? " (HOST)" : "");
  }

  function onGameStart(s) {
    if (!once(`${s.code}:${s.games}:start`)) return;
    mp.gameWins = 0;
    if (s.host === s.you) save.mp.hosted += 1;
    save.mp.maxRoom = Math.max(save.mp.maxRoom, s.players.length);
    persist();
    checkAch();
  }

  // ---------------- quick chat: preset emotes and phrases ----------------
  // Presets only, so there's nothing to moderate. The server checks the key
  // and rate-limits each mage; everyone in the room sees a bubble over the
  // sender's mage (or in the feed at the bottom when the mage isn't on screen).
  const QC = CFG.emotes || [];
  const QC_BY = {};
  QC.forEach((q) => { QC_BY[q.k] = q; });
  const ROOM_SCREENS = ["s-lobby", "s-mp", "s-council", "s-combat", "s-reveal", "s-brawl", "s-scores", "s-final"];
  function buildQuickChat() {
    const tray = $("#qc-tray");
    tray.innerHTML = "";
    const emo = el("div", "qc-emo"), say = el("div", "qc-say");
    QC.forEach((q) => {
      const b = el("button", q.e ? "qc-e" : "qc-p", esc(q.e || q.t));
      b.type = "button";
      b.dataset.k = q.k;
      b.title = q.t;
      b.setAttribute("aria-label", q.t);
      (q.e ? emo : say).appendChild(b);
    });
    tray.appendChild(emo);
    tray.appendChild(say);
  }
  function paintQuickChat() {
    $("#qc").hidden = !mp.link || ROOM_SCREENS.indexOf(screen) < 0;
    if ($("#qc").hidden) $("#qc-tray").hidden = true;
  }
  $("#qc-btn").addEventListener("click", () => {
    const t = $("#qc-tray");
    t.hidden = !t.hidden;
    $("#qc-btn").setAttribute("aria-expanded", String(!t.hidden));
    Sfx.play("click");
  });
  $("#qc-tray").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-k]");
    if (!b || !mp.link) return;
    const now = Date.now();
    if (now - (mp.qcAt || 0) < 700) return;
    mp.qcAt = now;
    send({ t: "emote", e: b.dataset.k });
    $("#qc-tray").hidden = true;
    $("#qc-btn").setAttribute("aria-expanded", "false");
    $("#qc-btn").classList.add("cool");
    setTimeout(() => $("#qc-btn").classList.remove("cool"), 700);
  });
  document.addEventListener("pointerdown", (e) => {
    if (!$("#qc-tray").hidden && !e.target.closest("#qc")) { $("#qc-tray").hidden = true; $("#qc-btn").setAttribute("aria-expanded", "false"); }
  });
  function emoteAnchor(pid) {
    const scr = document.getElementById(screen);
    if (!scr) return null;
    const hits = $$(`[data-pid="${pid}"]`, scr).filter((x) => x.offsetParent !== null);
    const elx = hits[0];
    if (!elx) return null;
    return $("canvas", elx) || elx;
  }
  function showEmote(ev, s) {
    const q = QC_BY[ev.e];
    if (!q || (!prefs.chat && ev.pid !== s.you)) return;
    const p = player(s, ev.pid);
    const anchor = emoteAnchor(ev.pid);
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      const b = el("div", "qc-bubble" + (q.e ? " big" : ""), esc(q.e || q.t));
      b.style.left = Math.round(r.left + r.width / 2) + "px";
      b.style.top = Math.round(r.top) + "px";
      document.body.appendChild(b);
      setTimeout(() => b.remove(), 2300);
    } else {
      const feed = $("#qc-feed");
      const row = el("div", "qc-row");
      row.appendChild(avatarCanvas(p, 32));
      row.appendChild(el("span", "qc-who", esc(p.name)));
      row.appendChild(el("span", q.e ? "qc-what big" : "qc-what", esc(q.e || q.t)));
      feed.appendChild(row);
      while (feed.childElementCount > 4) feed.firstChild.remove();
      setTimeout(() => row.classList.add("out"), 3800);
      setTimeout(() => row.remove(), 4300);
    }
    if (ev.pid !== s.you) Sfx.play("pop");
  }

  // ---------------- lobby ----------------
  const PACK_OPTIONS = PACKS.concat([RANDOM_PACK]);
  function buildSettingsForm() {
    buildVoteGrid();
    const seg = (wrap, vals, fieldName, suffix) => {
      wrap.innerHTML = vals.map((v) => `<button type="button" data-v="${v}">${v}${suffix}</button>`).join("");
      wrap.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        pushSettings({ [fieldName]: Number(b.dataset.v) });
      });
    };
    seg($("#set-rounds"), CFG.rounds || [3, 5, 7, 10], "rounds", "");
    seg($("#set-timer"), CFG.timers || [15, 25, 40], "timer", "s");
    $("#set-brawl").addEventListener("change", (e) => pushSettings({ brawl: e.target.checked }));
    $("#set-hexes").addEventListener("change", (e) => pushSettings({ hexes: e.target.checked }));
    $("#set-custom").addEventListener("click", () => {
      Sfx.play("click");
      const have = (mp.st && mp.st.custom) || [];
      $("#cu-text").value = have.join("\n");
      $("#cu-err").hidden = true;
      $("#cu-note").textContent = judgeNote();
      openModal("m-custom");
      $("#cu-text").focus();
    });
    $("#cu-save").addEventListener("click", () => {
      const lines = $("#cu-text").value.split("\n").map((x) => x.trim()).filter(Boolean);
      if (lines.length > 20) { $("#cu-err").textContent = "Up to 20 prompts, please."; $("#cu-err").hidden = false; return; }
      $("#cu-err").hidden = true;
      send({ t: "custom", prompts: lines });
    });
    $("#cu-clear").addEventListener("click", () => { $("#cu-text").value = ""; $("#cu-text").focus(); });
    $("#set-public").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b) { Sfx.play("click"); send({ t: "settings", public: b.dataset.v === "1" }); }
    });
    $("#set-mode").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b) pushSettings({ mode: b.dataset.v });
    });
  }
  const MODE_NOTES = {
    classic: "Classic: everyone casts at once. Rarity comes from every mage who ever played.",
    council: "Council: mages take turns casting one spell, and the rest vote on whether they know it. The fewer who know it, the rarer it is.",
    covens: "Covens: two teams, the Sun and the Moon. Share a spell with your own coven and you split its points; cast the same spell as the other coven and you Brawl. The coven with the most points wins.",
    combat: "Combat: one big brawl with 100 health each. Every right answer charges a spell; the rarer the answer, the stronger the spells you can pick. Each round is a new wave. Last mage standing wins.",
  };
  function pushSettings(change) {
    Object.assign(prefs.room, change);
    savePrefs();
    Sfx.play("click");
    send(Object.assign({ t: "settings" }, change));
  }
  // Pack vote: every mage taps a pack; the room plays the most-voted one.
  function buildVoteGrid() {
    const wrap = $("#lb-packs");
    wrap.innerHTML = "";
    PACK_OPTIONS.forEach((p) => {
      const b = el("button", "pack");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", "false");
      b.dataset.pack = p.key;
      b.style.setProperty("--c", p.color);
      const c = cnv(28, 28);
      Sprites.packIcon(c, p.icon, p.color);
      b.appendChild(c);
      b.appendChild(el("span", "pn", esc(p.name.toUpperCase())));
      b.appendChild(el("span", "voters"));
      b.appendChild(el("span", "count"));
      b.addEventListener("click", () => {
        if (!mp.st || mp.st.phase !== "lobby") return;
        Sfx.play("click");
        if (mp.st.host === mp.st.you) { prefs.room.pack = p.key; savePrefs(); }
        send({ t: "vote", pack: p.key });
      });
      wrap.appendChild(b);
    });
  }
  function paintVotes(s) {
    const votes = s.votes || {};
    const wrap = $("#lb-packs");
    const sig = JSON.stringify([votes, s.settings.pack, s.players.map((p) => [p.id, p.avatar])]);
    if (wrap.dataset.sig === sig) return;
    wrap.dataset.sig = sig;
    const byPack = {};
    Object.keys(votes).forEach((pid) => { (byPack[votes[pid]] = byPack[votes[pid]] || []).push(pid); });
    $$(".pack", wrap).forEach((b) => {
      const k = b.dataset.pack;
      const who = byPack[k] || [];
      b.setAttribute("aria-checked", String(votes[s.you] === k));
      b.classList.toggle("winner", s.settings.pack === k);
      const v = $(".voters", b);
      v.innerHTML = "";
      who.slice(0, 4).forEach((pid) => v.appendChild(avatarCanvas(player(s, pid), 32)));
      if (who.length > 4) v.appendChild(el("span", "more", "+" + (who.length - 4)));
      $(".count", b).textContent = who.length ? String(who.length) : "";
      const pk = PACK[k] || RANDOM_PACK;
      b.title = `${pk.name}: ${pk.blurb || ""}` + (who.length ? `
Votes: ${who.map((pid) => player(s, pid).name).join(", ")}` : "");
    });
    const pk = PACK[s.settings.pack] || RANDOM_PACK;
    const total = Object.keys(votes).length;
    $("#vote-note").textContent = `${total ? "PLAYING" : "NO VOTES YET"}: ${pk.name.toUpperCase()}`;
  }
  function renderLobby(s) {
    const isHost = s.host === s.you;
    const peek = mp.peek && mp.peek > Date.now();
    const masked = prefs.hideCode && !peek;
    $("#lb-code").textContent = masked ? shownCode(s.code) : s.code;
    $(".code-card").classList.toggle("masked", masked);
    $("#lb-peek").hidden = !prefs.hideCode;
    $("#lb-peek").textContent = peek ? "HIDE" : "SHOW";
    const url = location.origin + (CFG.joinPath || "/join/{code}").replace("{code}", s.code);
    $("#lb-url").textContent = masked ? "Code hidden. Tap SHOW to see it." : "Join at " + url.replace(/^https?:\/\//, "");
    const qr = $("#lb-qr");
    qr.classList.toggle("masked", masked);
    if (qr.dataset.code !== s.code) {
      qr.dataset.code = s.code;
      qr.hidden = true;
      qr.onload = () => { qr.hidden = false; };
      qr.onerror = () => { qr.hidden = true; };
      qr.src = `${BASE}/qr/${s.code}.svg`;
    }
    $("#lb-wait").hidden = isHost;
    // Everyone sees the settings; only the host can change them.
    $("#lb-settings").classList.toggle("locked", !isHost);
    $$("#lb-settings button, #lb-settings input").forEach((x) => { x.disabled = !isHost; });
    $("#set-lock").hidden = isHost;
    $$("#set-rounds button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.v) === s.settings.rounds)));
    $$("#set-timer button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.v) === s.settings.timer)));
    $("#set-brawl").checked = !!s.settings.brawl;
    $("#set-hexes").checked = !!s.settings.hexes;
    const pub = !!s.settings.public;
    $$("#set-public button").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.v === "1") === pub)));
    $("#public-note").textContent = pub
      ? "Public: anyone who taps PUBLIC ROOM can be dropped in here."
      : "Private: only mages with the code can join.";
    const mode = MODE_NOTES[s.settings.mode] ? s.settings.mode : "classic";
    const council = mode === "council";
    $$("#set-mode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === mode)));
    const nCustom = s.settings.custom || 0;
    $("#set-custom-row").hidden = mode === "combat";
    $("#set-custom").hidden = !isHost;
    $("#set-custom").innerHTML = nCustom ? "&#9998; EDIT" : "&#9998; WRITE YOUR OWN";
    $("#set-custom-n").textContent = nCustom
      ? `${nCustom} custom prompt${nCustom > 1 ? "s" : ""}, played first.`
      : "Off: prompts come from the theme pack.";
    const classicish = mode === "classic" || mode === "covens";
    $("#set-brawl-row").hidden = !classicish;
    $("#set-hexes-row").hidden = !classicish || !s.settings.brawl;
    $("#mode-note").textContent = MODE_NOTES[mode];
    paintVotes(s);
    renderPlayers(s, $("#lb-players"), false);
    const online = s.players.filter((p) => p.online).length;
    $("#lb-count").textContent = `${s.players.length} / ${CFG.maxPlayers || 20}`;
    const start = $("#lb-start");
    start.hidden = !isHost;
    const need = council ? (CFG.councilMin || 3) : mode === "covens" ? (CFG.covensMin || 4) : 2;
    start.disabled = online < need;
    const bots = s.players.filter((p) => p.bot).length;
    const addBot = $("#lb-addbot");
    addBot.hidden = !isHost || bots >= (CFG.maxBots || 5) || s.players.length >= (CFG.maxPlayers || 20);
    const people = s.players.filter((p) => !p.bot && p.online).length;
    $("#lb-hint").textContent = isHost
      ? (online < need
        ? (pub && people === 1 && !bots ? "Waiting for mages to drop in. If nobody comes soon, bots will join you."
          : `Share the code or add a bot. ${council ? "The Council needs" : mode === "covens" ? "Covens needs" : "You need"} at least ${need} mages to start.`)
        : `${online} mages ready. Start when you like!`)
      : "The host starts the game.";
  }
  function renderPlayers(s, ul, compact) {
    const isHost = s.host === s.you;
    const sig = JSON.stringify(s.players.map((p) => [p.id, p.name, p.avatar, p.online, compact ? p.count : 0, compact && p.done, p.bot, p.look, p.team, compact && p.hex])) + s.host + (mp.kickArm || "") + (s.settings.mode === "covens");
    if (ul.dataset.sig === sig) return;
    ul.dataset.sig = sig;
    ul.innerHTML = "";
    s.players.forEach((p) => {
      const li = el("li", "mage" + (p.id === s.you ? " me" : "") + (p.online ? "" : " off") + (p.team ? " team-" + p.team : ""));
      li.dataset.pid = p.id;
      li.appendChild(avatarCanvas(p, 64));
      const hexed = compact && p.hex && (s.phase === "countdown" || s.phase === "round");
      li.appendChild(el("span", "nm", esc(p.name) + (p.bot ? ' <i class="bot-b">BOT</i>' : "") + (hexed ? ' <i class="hex-b" title="Hexed">HEX</i>' : "")));
      if (p.bot) li.classList.add("bot");
      if (compact) {
        li.appendChild(el("span", "num" + (p.done ? " done" : ""), p.done ? `${p.count}<i aria-label="done">&#10003;</i>` : String(p.count)));
      } else {
        const tags = [];
        if (p.id === s.host) tags.push("HOST");
        if (p.id === s.you) tags.push("YOU");
        if (!p.online) tags.push("AWAY");
        const right = el("span", "tag", tags.join(" "));
        if (isHost && p.id !== s.you) {
          const k = el("button", "kick", mp.kickArm === p.id ? "KICK?" : "&times;");
          k.type = "button";
          k.title = "Remove " + p.name;
          k.setAttribute("aria-label", "Remove " + p.name);
          k.addEventListener("click", () => {
            if (mp.kickArm === p.id || p.bot) { mp.kickArm = null; send({ t: "kick", pid: p.id }); return; }
            mp.kickArm = p.id;
            renderPlayers(mp.st, ul, false);
            setTimeout(() => { if (mp.kickArm === p.id) { mp.kickArm = null; if (mp.st) renderPlayers(mp.st, ul, false); } }, 3000);
          });
          right.appendChild(k);
        }
        li.appendChild(right);
      }
      ul.appendChild(li);
    });
  }
  $("#lb-start").addEventListener("click", () => { Sfx.play("click"); send({ t: "start" }); });
  $("#lb-addbot").addEventListener("click", () => { Sfx.play("click"); send({ t: "addbot" }); });
  $("#lb-peek").addEventListener("click", () => {
    Sfx.play("click");
    mp.peek = mp.peek && mp.peek > Date.now() ? 0 : Date.now() + 8000;
    if (mp.st) renderLobby(mp.st);
    clearTimeout(mp.peekT);
    if (mp.peek) mp.peekT = setTimeout(() => { mp.peek = 0; if (mp.st && mp.st.phase === "lobby") renderLobby(mp.st); }, 8000);
  });
  $("#lb-leave").addEventListener("click", () => { Sfx.play("click"); leaveRoom(); });

  // ---------------- round ----------------
  function setupRound(s) {
    $("#s-mp").style.setProperty("--pack", (s.prompt && s.prompt.color) || "#B23CFF");
    $("#mp-round").textContent = `ROUND ${s.round} / ${s.settings.rounds}`;
    $("#mp-pack").textContent = `${s.prompt ? s.prompt.packName : ""} · ROOM ${shownCode(s.code)}`;
    $(".prompt-text", $("#mp-prompt")).textContent = s.prompt ? s.prompt.text : "";
    clearCards($("#mp-cards"));
    $("#mp-input").value = "";
    $("#mp-input").disabled = s.phase !== "round";
    msg("mp", "");
    mp.mineN = 0;
  }
  function renderMine(s) {
    const mine = s.mine || [];
    if (mine.length < mp.mineN) { clearCards($("#mp-cards")); mp.mineN = 0; }
    for (let i = mp.mineN; i < mine.length; i++) {
      const x = mine[i];
      addCard($("#mp-cards"), x.ok ? { name: x.name, sealed: true } : { name: x.name, fizzle: true }, x.ok ? $("#mp-input") : null);
    }
    mp.mineN = mine.length;
  }
  // I'M DONE: when every mage taps it, the round ends early.
  function renderDone(s) {
    const btn = $("#mp-done");
    const me = s.players.find((p) => p.id === s.you);
    const people = s.players.filter((p) => p.online && !p.bot);
    const n = people.filter((p) => p.done).length;
    btn.hidden = s.phase !== "round";
    const done = !!(me && me.done);
    btn.setAttribute("aria-pressed", String(done));
    btn.innerHTML = done ? "&#10003; DONE" : "I'M DONE";
    btn.title = done ? "Tap to keep casting" : "End the round early once every mage is done";
    $("#mp-done-n").textContent = s.phase === "round" && n ? `${n} of ${people.length} done` : "";
  }
  $("#mp-done").addEventListener("click", () => {
    if (!mp.st || mp.st.phase !== "round") return;
    const me = mp.st.players.find((p) => p.id === mp.st.you);
    Sfx.play("click");
    send({ t: "done", done: !(me && me.done) });
  });
  $("#mp-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("#mp-input");
    const text = inp.value.trim();
    if (!text || !mp.st || mp.st.phase !== "round") return;
    inp.value = "";
    if (/^jinxed$/i.test(text)) unlock("secret");
    castSent(text);
  });

  // ---------------- council: one mage casts, the rest vote ----------------
  function setupCouncil(s) {
    $("#s-council").style.setProperty("--pack", (s.prompt && s.prompt.color) || "#B23CFF");
    $("#cn-round").textContent = `ROUND ${s.round} / ${s.settings.rounds}`;
    $("#cn-pack").textContent = `${s.prompt ? s.prompt.packName : ""} · ROOM ${shownCode(s.code)}`;
    $(".prompt-text", $("#cn-prompt")).textContent = s.prompt ? s.prompt.text : "";
    $("#cn-order").dataset.sig = "";
    msg("cn", "");
  }
  function enterCouncilPhase(s) {
    const c = s.council;
    const me = c.caster === s.you;
    const inp = $("#cn-input");
    $("#cn-form").hidden = !(s.phase === "c_cast" && me);
    inp.disabled = !(s.phase === "c_cast" && me);
    $("#cn-vote").hidden = true;
    $("#cn-spell").hidden = s.phase === "c_cast";
    $("#cn-result").hidden = s.phase !== "c_result";
    $("#cn-tally").hidden = s.phase !== "c_vote";
    mp.cnVoted = null;
    if (s.phase === "c_cast") {
      msg("cn", "");
      inp.value = "";
      if (me) { inp.focus({ preventScroll: true }); Sfx.play("countdown", 0); toastTurn(); }
      else Sfx.play("weave");
    } else if (s.phase === "c_vote") {
      msg("cn", "");
      const sp = $("#cn-spell");
      sp.textContent = c.spell || "";
      sp.style.animation = "none"; void sp.offsetWidth; sp.style.animation = "";
      Sfx.play("weave");
    } else if (s.phase === "c_result") {
      showVerdict(s);
    }
  }
  function toastTurn() {
    const f = $("#cn-stage");
    FX.burst(FX.center(f).x, FX.center(f).y - 60, ["#B23CFF", "#FF3EB5", "#fff"], 18, { speed: 160 });
  }
  function councilStatus(s) {
    const c = s.council;
    const me = c.caster === s.you;
    if (s.phase === "c_cast") return me ? "YOUR TURN! Cast ONE spell. Make it one they won't know." : "is casting a spell...";
    if (s.phase === "c_vote") {
      if (me) return "The council is voting on your spell...";
      if ((c.voters || []).indexOf(s.you) < 0) return `cast this. You're watching this vote.`;
      return "cast this spell.";
    }
    if (s.phase === "c_result") {
      const r = c.result || {};
      if (!r.spell) return c.caster ? `didn't cast a spell in time.` : "";
      return "cast";
    }
    return "";
  }
  function renderCouncil(s) {
    const c = s.council;
    if (!c) return;
    const caster = player(s, c.caster);
    $("#cn-who").textContent = c.caster ? (c.caster === s.you ? "YOU" : caster.name.toUpperCase()) : "";
    $("#cn-status").textContent = councilStatus(s);
    $("#cn-turn").textContent = c.turn >= 0 ? `TURN ${Math.min(c.turn + 1, c.order.length)} / ${c.order.length}` : "";
    // the turn order, with what each mage has scored this round
    const done = {};
    (c.done || []).forEach((r) => { done[r.caster] = r; });
    const ul = $("#cn-order");
    const sig = JSON.stringify([c.order, c.caster, s.phase, (c.done || []).length, s.players.map((p) => [p.id, p.online, p.avatar])]);
    if (ul.dataset.sig !== sig) {
      ul.dataset.sig = sig;
      ul.innerHTML = "";
      c.order.forEach((pid) => {
        const p = player(s, pid);
        const r = done[pid];
        const now = pid === c.caster && s.phase !== "c_result";
        const li = el("li", "mage" + (pid === s.you ? " me" : "") + (now ? " now" : "") + (r ? " done" : "") + (p.online === false ? " off" : ""));
        li.dataset.pid = pid;
        li.appendChild(avatarCanvas(p, 64));
        li.appendChild(el("span", "nm", esc(p.name)));
        let right = "";
        if (r && r.spell) right = `<span class="t${r.tier}">${esc(tierName(r.tier).toUpperCase())}</span><b>+${fmt(r.points)}</b>`;
        else if (r) right = `<span class="faint">NO SPELL</span>`;
        else if (now) right = `<span class="pink">${s.phase === "c_vote" ? "VOTING" : "CASTING"}</span>`;
        li.appendChild(el("span", "res", right));
        if (r && r.spell) li.title = `${p.name}: ${r.spell}`;
        ul.appendChild(li);
      });
    }
    if (s.phase === "c_vote") {
      const voters = c.voters || [];
      const iVote = voters.indexOf(s.you) >= 0;
      const mine = c.myVote != null ? c.myVote : mp.cnVoted;
      $("#cn-vote").hidden = !iVote;
      $("#cn-know").setAttribute("aria-pressed", String(mine === true));
      $("#cn-dunno").setAttribute("aria-pressed", String(mine === false));
      $("#cn-know").disabled = $("#cn-dunno").disabled = mine != null;
      const tally = $("#cn-tally");
      const voted = c.voted || [];
      const tsig = voted.join(",") + "/" + voters.length;
      if (tally.dataset.sig !== tsig) {
        tally.dataset.sig = tsig;
        tally.innerHTML = "";
        tally.appendChild(el("span", null, `${voted.length} of ${voters.length} voted`));
        voted.forEach((pid) => tally.appendChild(avatarCanvas(player(s, pid), 32)));
      }
    }
  }
  function showVerdict(s) {
    const r = s.council.result || {};
    const box = $("#cn-result");
    box.innerHTML = "";
    const sp = $("#cn-spell");
    sp.hidden = !r.spell;
    sp.textContent = r.spell || "";
    if (!r.spell) {
      box.appendChild(el("p", "cn-none", "No spell this turn."));
      Sfx.play("fizzle");
      return;
    }
    const tier = el("div", "cn-tier t" + r.tier, esc(tierName(r.tier).toUpperCase()));
    box.appendChild(tier);
    box.appendChild(el("div", "cn-pts", "+" + fmt(r.points)));
    let why;
    if (r.how === "spellbook") why = "Nobody voted, so the spellbook decided.";
    else if (!r.unknown) why = `Everyone on the council knew it (${r.voted} of ${r.voted}).`;
    else if (r.unknown === r.voted) why = `Nobody on the council had heard of it (${r.voted} of ${r.voted})!`;
    else why = `${r.unknown} of ${r.voted} had never heard of it.`;
    box.appendChild(el("p", "cn-why", esc(why)));
    const ul = el("ul", "cn-votes");
    (r.votes || []).forEach(([pid, knew]) => {
      const li = el("li", knew ? "knew" : "new");
      li.appendChild(avatarCanvas(player(s, pid), 64));
      li.appendChild(el("span", "vn", esc(player(s, pid).name)));
      li.appendChild(el("span", "vv", knew ? "KNEW IT" : "NEVER HEARD"));
      ul.appendChild(li);
    });
    box.appendChild(ul);
    setTimeout(() => {
      const c = FX.center(tier);
      FX.burst(c.x, c.y, r.tier >= 5 ? Sprites.PRISM : [tierColor(r.tier), "#fff"], 10 + r.tier * 8, { speed: 170 + r.tier * 40 });
      if (r.tier >= 4) FX.shake();
      if (r.tier >= 5) FX.confetti(90, Sprites.PRISM);
    }, 120);
    Sfx.play("cast", r.tier);
    flip = { at: performance.now(), color: tierColor(r.tier) };
    recordCouncilSpell(s, r);
  }
  function recordCouncilSpell(s, r) {
    if (r.caster !== s.you || !r.spell || !once(`${s.code}:${s.games}:${s.round}:${s.council.turn}:cn`)) return;
    save.spells += 1;
    save.topTier = Math.max(save.topTier, r.tier);
    if (r.tier >= 5) save.ones += 1;
    if (s.prompt) save.plays[s.prompt.pack] = (save.plays[s.prompt.pack] || 0) + 1;
    persist();
    checkAch();
  }
  $("#cn-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("#cn-input");
    const text = inp.value.trim();
    if (!text || !mp.st || mp.st.phase !== "c_cast" || !mp.st.council || mp.st.council.caster !== mp.st.you) return;
    inp.value = "";
    if (/^jinxed$/i.test(text)) unlock("secret");
    castSent(text);
  });
  function councilVote(know) {
    if (!mp.st || mp.st.phase !== "c_vote" || mp.cnVoted != null) return;
    mp.cnVoted = know;
    Sfx.play("click");
    send({ t: "cvote", know });
    renderCouncil(mp.st);
  }
  $("#cn-know").addEventListener("click", () => councilVote(true));
  $("#cn-dunno").addEventListener("click", () => councilVote(false));
  $("#cn-skip").addEventListener("click", () => { Sfx.play("click"); send({ t: "skip" }); });

  // ---------------- combat: one big brawl ----------------
  // Every right answer is a charge of its rarity. Its caster picks any spell
  // at or below that rarity (Cantrips only have the staff smack, so those
  // fire at once). The server fires an unspent charge on its own.
  const SPELLS = CFG.combatSpells || [];
  const CB_PICK_MS = 3000;
  const HIT_MS = [170, 0, 260, 520, 760, 1350]; // cast to impact, per spell
  const cbBest = (tier) => (tier <= 1 ? 0 : Math.min(tier, 5));
  const cbFighter = (s, pid) => (s.combat ? s.combat.fighters.find((f) => f.id === pid) : null);
  const cbCard = (pid) => $(`#cb-fighters .cb-f[data-pid="${pid}"]`);
  const cbCanvas = (pid) => { const c = cbCard(pid); return c ? $("canvas.mage-c", c) : null; };
  function retrigger(node, cls, ms) {
    if (!node) return;
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
    clearTimeout(node["_" + cls]);
    node["_" + cls] = setTimeout(() => node.classList.remove(cls), ms);
  }
  function setupCombat(s) {
    $("#s-combat").style.setProperty("--pack", (s.prompt && s.prompt.color) || "#B23CFF");
    $("#cb-round").textContent = `WAVE ${s.round} / ${s.settings.rounds}`;
    $("#cb-pack").textContent = `${s.prompt ? s.prompt.packName : ""} · ROOM ${shownCode(s.code)}`;
    $(".prompt-text", $("#cb-prompt")).textContent = s.prompt ? s.prompt.text : "";
    $("#cb-input").value = "";
    $("#cb-input").disabled = true;
    $("#cb-banner").hidden = true;
    $("#cb-picker").hidden = true;
    msg("cb", "");
    if (!mp.cb || mp.cb.game !== `${s.code}:${s.games}`) {
      mp.cb = { game: `${s.code}:${s.games}`, sent: new Set(), seen: {}, pose: {}, hold: {}, aim: null, open: null };
      $("#cb-fighters").dataset.sig = "";
    }
    mp.cb.open = null;
    buildFighters(s);
    renderCombat(s);
  }
  function buildFighters(s) {
    const wrap = $("#cb-fighters");
    const fs = s.combat.fighters;
    const sig = mp.cb.game + "/" + fs.map((f) => f.id).join(",");
    if (wrap.dataset.sig === sig) return;
    wrap.dataset.sig = sig;
    wrap.innerHTML = "";
    wrap.classList.toggle("many", fs.length > 6);
    fs.forEach((f) => {
      const p = player(s, f.id);
      const d = el("button", "cb-f" + (f.id === s.you ? " me" : ""));
      d.type = "button";
      d.dataset.pid = f.id;
      d.dataset.av = p.avatar;
      d.dataset.look = p.look ? JSON.stringify(p.look) : "";
      d.title = f.id === s.you ? "You" : `Aim at ${p.name}`;
      d.appendChild(cnv(24, 18, "crown"));
      d.appendChild(el("span", "cb-aim", "TARGET"));
      d.appendChild(cnv(128, 128, "mage-c"));
      d.appendChild(el("span", "fn", esc(p.name) + (f.id === s.you ? " <small>YOU</small>" : "")));
      d.appendChild(el("span", "cb-hp", '<i class="lag"></i><i class="cur"></i><b></b>'));
      d.appendChild(el("span", "cb-kos"));
      d.addEventListener("click", () => cbAim(f.id));
      wrap.appendChild(d);
    });
    $$(".crown", wrap).forEach((c) => Sprites.crown(c, 1));
  }
  function cbAimId(s) {
    const a = mp.cb && mp.cb.aim ? cbFighter(s, mp.cb.aim) : null;
    return a && a.alive && a.id !== s.you ? a.id : s.combat.target;
  }
  function cbAim(pid) {
    const s = mp.st;
    if (!s || !s.combat || pid === s.you) return;
    const me = cbFighter(s, s.you), f = cbFighter(s, pid);
    if (!me || !me.alive || !f || !f.alive) return;
    mp.cb.aim = pid;
    Sfx.play("click");
    send({ t: "target", pid });
    renderCombat(s);
  }
  function renderCombat(s) {
    const cb = s.combat;
    if (!cb || !mp.cb) return;
    buildFighters(s);
    const me = cbFighter(s, s.you);
    const live = me && me.alive && (s.phase === "fight" || s.phase === "countdown");
    const aim = live ? cbAimId(s) : null;
    cb.fighters.forEach((f) => {
      const d = cbCard(f.id);
      if (!d) return;
      d.classList.toggle("aim", f.id === aim);
      d.disabled = !live || f.id === s.you || !f.alive;
      const pts = player(s, f.id).score || 0;
      $(".cb-kos", d).textContent = [`${fmt(pts)} PTS`, f.kos ? `${f.kos} KO${f.kos > 1 ? "S" : ""}` : ""].filter(Boolean).join(" · ");
    });
    const out = $("#cb-out");
    if (s.phase === "fight" && !me) { out.hidden = false; out.textContent = "You joined mid-brawl. Watch the fight, and you're in the next game!"; }
    else if (s.phase === "fight" && !me.alive) { out.hidden = false; out.textContent = "You're knocked out. Watch the rest of the brawl!"; }
    else out.hidden = true;
    renderPicker(s);
  }
  function cbPending(s) {
    const cb = s.combat;
    return ((cb && cb.charges) || []).filter((c) => !mp.cb.sent.has(c.id));
  }
  function renderPicker(s) {
    const me = cbFighter(s, s.you);
    const can = s.phase === "fight" && !!me && me.alive;
    const pend = can ? cbPending(s) : [];
    const box = $("#cb-picker");
    const inp = $("#cb-input");
    const ch = pend[0];
    $("#cb-form").hidden = !can || !!ch; // the picker takes its place
    if (!ch) {
      box.hidden = true;
      mp.cb.open = null;
      if (inp.disabled && can) { inp.disabled = false; inp.focus({ preventScroll: true }); }
      else if (!can) inp.disabled = true;
      return;
    }
    $("#cb-pick-more").textContent = pend.length > 1 ? `+${pend.length - 1} MORE CHARGED` : "";
    $$(".cb-sp.k1", box).forEach((b) => { b.disabled = ch.tier < 1 || me.hp >= s.combat.max; });
    if (mp.cb.open === ch.id) return;
    mp.cb.open = ch.id;
    if (!mp.cb.seen[ch.id]) mp.cb.seen[ch.id] = performance.now();
    box.hidden = false;
    inp.disabled = true;
    $("#cb-pick-name").innerHTML = `${esc(ch.name)} <span class="t${ch.tier}">${esc(tierName(ch.tier).toUpperCase())}</span>`;
    const wrap = $("#cb-spells");
    wrap.innerHTML = "";
    const best = cbBest(ch.tier);
    SPELLS.forEach((sp, k) => {
      const locked = k > ch.tier;
      const b = el("button", `cb-sp k${k}` + (locked ? " locked" : "") + (k === best ? " best" : ""));
      b.type = "button";
      b.disabled = locked || (k === 1 && me.hp >= s.combat.max);
      b.title = locked ? `Needs a ${tierName(k)} answer` : sp.about;
      b.innerHTML = `<b>${k + 1}</b><span class="sn">${esc(sp.name.toUpperCase())}</span><span class="sd">${esc(locked ? "needs " + tierName(k) : sp.about)}</span>`;
      b.addEventListener("click", () => cbCast(k));
      wrap.appendChild(b);
    });
    Sfx.play("weave");
  }
  function cbCast(k) {
    const s = mp.st;
    if (!s || s.phase !== "fight" || !mp.cb) return;
    const ch = cbPending(s)[0];
    const me = cbFighter(s, s.you);
    if (!ch || !me || !me.alive || k < 0 || k > ch.tier) return;
    if (k === 1 && me.hp >= s.combat.max) return; // already at full health
    mp.cb.sent.add(ch.id);
    send({ t: "spell", charge: ch.id, kind: k, target: k === 1 ? null : cbAimId(s) });
    renderPicker(s);
  }
  function combatCharged(m) {
    const tn = tierName(m.tier);
    const name = m.corrected ? `Close enough: ${m.name}` : m.name;
    const pts = m.points ? ` +${fmt(m.points)}` : "";
    msg("cb", m.fired === 0 ? `${name} (${tn}${pts}): Staff Smack!` : `${name} (${tn}${pts}): pick a spell!`, "good");
    Sfx.play("cast", m.tier);
    const mine = cbCanvas(mp.st && mp.st.you);
    if (mine && m.points) {
      const c = FX.center(mine);
      FX.text(c.x, c.y - 70, `+${fmt(m.points)}`, m.tier >= 5 ? "#ff6ad5" : tierColor(m.tier), 13);
    }
    save.spells += 1;
    save.topTier = Math.max(save.topTier, m.tier);
    if (m.tier >= 5) save.ones += 1;
    persist();
    checkAch();
  }
  function startWave(s) {
    const me = cbFighter(s, s.you);
    Sfx.play("countdown", 0);
    msg("cb", me && me.alive ? (s.round === 1 ? "FIGHT! Answer to charge a spell." : "Next wave. FIGHT!") : "");
    renderCombat(s);
    if (me && me.alive) {
      const inp = $("#cb-input");
      if (!mp.cb.open) { inp.disabled = false; inp.focus({ preventScroll: true }); }
    }
    if (s.prompt && once(`${s.code}:${s.games}:${s.round}:cbplay`)) {
      save.plays[s.prompt.pack] = (save.plays[s.prompt.pack] || 0) + 1;
      persist();
    }
  }
  function endCombat(s) {
    const cb = s.combat;
    $("#cb-picker").hidden = true;
    $("#cb-input").disabled = true;
    $("#cb-form").hidden = true;
    msg("cb", "");
    // let the last spell land first
    const wait = Math.max(0, ...Object.values(mp.cb.hold).map((h) => h - performance.now())) + 250;
    setTimeout(() => {
      if (!mp.st || mp.st.phase !== "fight_end" || screen !== "s-combat") return;
      const w = cb.winner ? player(s, cb.winner) : null;
      const standing = cb.fighters.filter((f) => f.alive).length;
      const banner = $("#cb-banner");
      banner.hidden = false;
      const sub = !w ? "Nobody is left standing." : standing > 1 ? "The waves ran out. Most health left wins." : "The last mage standing.";
      banner.innerHTML = `${w ? (cb.winner === s.you ? "YOU WIN THE BRAWL!" : `${esc(w.name.toUpperCase())} WINS!`) : "NO WINNER"}<small>${esc(sub)}</small>`;
      const card = w ? cbCard(cb.winner) : null;
      if (card) {
        card.classList.add("win");
        const c = FX.center($("canvas.mage-c", card));
        FX.burst(c.x, c.y, CONFETTI, 70, { up: 220, speed: 320 });
        FX.ring(c.x, c.y, "#FFD447", 110);
      }
      const fighter = !!cbFighter(s, s.you);
      Sfx.play(fighter && cb.winner !== s.you ? "brawlLose" : "brawlWin");
    }, Math.min(2000, wait));
  }
  // ---- what each spell looks like ----
  function cbHitFx(ev, s) {
    if (screen !== "s-combat" || !mp.cb) return;
    const k = ev.sk | 0;
    const delay = ev.splash ? HIT_MS[4] + 120 : HIT_MS[k];
    mp.cb.hold[ev.to] = Math.max(mp.cb.hold[ev.to] || 0, performance.now() + delay + 40);
    const fromC = cbCanvas(ev.pid), toC = cbCanvas(ev.to);
    if (!toC) return;
    const b = FX.center(toC);
    const a = fromC ? FX.center(fromC) : { x: b.x, y: -40 };
    const col = tierColor(k);
    mp.cb.pose[ev.pid] = performance.now() + 450;
    const land = (big) => {
      retrigger(cbCard(ev.to), "hurt", 420);
      FX.text(b.x + (Math.random() - 0.5) * 30, b.y - 58, `-${ev.dmg}`, k >= 5 ? "#ff6ad5" : k === 0 ? "#ffffff" : col, big ? 22 : 15);
    };
    if (ev.splash) {
      setTimeout(() => { FX.burst(b.x, b.y, [col, "#FFD447"], 16, { speed: 200 }); FX.smoke(b.x, b.y, 6); land(false); }, delay);
      return;
    }
    if (k === 0) {
      const card = cbCard(ev.pid);
      if (card && fromC) {
        card.style.setProperty("--dx", `${clamp((b.x - a.x) * 0.3, -60, 60)}px`);
        card.style.setProperty("--dy", `${clamp((b.y - a.y) * 0.3, -40, 40) - 6}px`);
        retrigger(card, "lunge", 330);
      }
      setTimeout(() => { FX.burst(b.x, b.y, ["#ffffff", "#9AA0B4"], 12, { speed: 180 }); land(false); Sfx.play("melee"); }, delay);
    } else if (k === 2) {
      FX.bolt(a, b, "#8fb6ff");
      setTimeout(() => FX.bolt(a, b, col), 90);
      FX.projectile(a, b, col, { time: 0.26, lift: 10, size: 7 });
      Sfx.play("zap", 3);
      setTimeout(() => { FX.ring(b.x, b.y, col, 50); FX.burst(b.x, b.y, [col, "#fff"], 18, { speed: 220 }); land(false); Sfx.play("hit"); }, delay);
    } else if (k === 3) {
      FX.ring(a.x, a.y, col, 60);
      FX.projectile(a, b, col, { time: 0.52, lift: 130, size: 12 });
      Sfx.play("ritual");
      setTimeout(() => { FX.ring(b.x, b.y, col, 80); FX.burst(b.x, b.y, [col, "#2a0b3d", "#fff"], 30, { speed: 260 }); land(false); Sfx.play("hit"); }, delay);
    } else if (k === 4) {
      const sky = { x: b.x - 240, y: -60 };
      FX.projectile(sky, b, col, { time: 0.76, lift: 0, size: 20 });
      Sfx.play("meteor");
      setTimeout(() => {
        FX.shake();
        if (window.Scene) Scene.flash();
        FX.ring(b.x, b.y, col, 130);
        FX.burst(b.x, b.y, [col, "#FFD447", "#ff4d1a", "#fff"], 55, { speed: 380, up: 120 });
        FX.smoke(b.x, b.y, 16);
        land(true);
      }, delay);
    } else if (k >= 5) {
      cbBrawlogyFx(ev, s, a, b, land);
    }
  }
  function cbBrawlogyFx(ev, s, a, b, land) {
    const f = $("#cb-flash");
    const who = ev.pid === s.you ? "YOU" : player(s, ev.pid).name.toUpperCase();
    const at = ev.to === s.you ? "YOU" : player(s, ev.to).name.toUpperCase();
    $("#cb-flash-s").textContent = `${who} → ${at}: HALF THEIR HEALTH!`;
    f.hidden = false;
    f.style.animation = "none"; void f.offsetWidth; f.style.animation = "";
    clearTimeout(f._t);
    f._t = setTimeout(() => { f.hidden = true; }, 1650);
    Sfx.play("brawlogy");
    FX.confetti(40, Sprites.PRISM);
    const P = Sprites.PRISM;
    for (let i = 0; i < 6; i++) setTimeout(() => FX.bolt(a, b, P[i % P.length]), 950 + i * 55);
    setTimeout(() => FX.projectile(a, b, "#ffffff", { time: 0.32, lift: 40, size: 22 }), 1020);
    setTimeout(() => {
      FX.shake();
      if (window.Scene) Scene.flash();
      FX.ring(b.x, b.y, "#ff6ad5", 160);
      FX.ring(b.x, b.y, "#fff275", 100);
      FX.burst(b.x, b.y, P, 90, { speed: 420, up: 160 });
      FX.confetti(90, P);
      land(true);
    }, HIT_MS[5]);
  }
  function cbHealFx(ev, s) {
    if (screen !== "s-combat" || !mp.cb) return;
    const c = cbCanvas(ev.pid);
    if (!c) return;
    const p = FX.center(c);
    mp.cb.pose[ev.pid] = performance.now() + 600;
    retrigger(cbCard(ev.pid), "healed", 720);
    FX.burst(p.x, p.y + 20, ["#6FCF4A", "#c8ffb0", "#ffffff"], 26, { speed: 120, up: 200, gravity: -60 });
    FX.text(p.x, p.y - 58, `+${ev.amt}`, "#6FCF4A", 18);
    Sfx.play("heal");
  }
  function cbKoFx(ev, s) {
    if (screen !== "s-combat" || !mp.cb) return;
    const wait = Math.max(0, (mp.cb.hold[ev.pid] || 0) - performance.now());
    mp.cb.hold[ev.pid] = performance.now() + wait;
    const who = player(s, ev.pid);
    setTimeout(() => {
      const c = cbCanvas(ev.pid);
      if (c) {
        const p = FX.center(c);
        FX.smoke(p.x, p.y, 20);
        FX.text(p.x, p.y - 80, ev.by ? "KNOCKED OUT!" : "FLED!", "#FF5A6A", 16);
        retrigger(cbCard(ev.pid), "ko", 820);
      }
      Sfx.play("ko");
      if (ev.pid === s.you) msg("cb", ev.by ? `${player(s, ev.by).name} knocked you out!` : "", "bad");
      else if (ev.by === s.you) msg("cb", `You knocked out ${who.name}!`, "good");
    }, wait);
  }
  function cbPaint(s, t) {
    const cb = s.combat;
    const now = performance.now();
    cb.fighters.forEach((f, i) => {
      const d = cbCard(f.id);
      if (!d) return;
      if (now >= (mp.cb.hold[f.id] || 0)) {
        const key = f.hp + ":" + f.alive;
        if (d.dataset.hp !== key) {
          d.dataset.hp = key;
          const frac = clamp(f.hp / (cb.max || 100), 0, 1);
          $(".cb-hp .cur", d).style.transform = `scaleX(${frac})`;
          $(".cb-hp .lag", d).style.transform = `scaleX(${frac})`;
          $(".cb-hp b", d).textContent = f.alive ? `${f.hp} / ${cb.max || 100}` : "KO";
          d.classList.toggle("low", f.alive && frac <= 0.3);
          d.classList.toggle("out", !f.alive);
        }
      }
      if (!f.alive && d.dataset.drawn) return;
      d.dataset.drawn = "1";
      let pose = 0;
      if (s.phase === "fight_end" && cb.winner === f.id) pose = 2;
      else if ((mp.cb.pose[f.id] || 0) > now) pose = 1;
      Sprites.animatedAvatar($("canvas.mage-c", d), Number(d.dataset.av), pose, t + i * 333, lookOf(d));
    });
  }
  $("#cb-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("#cb-input");
    const text = inp.value.trim();
    const s = mp.st;
    if (!text || !s || s.phase !== "fight") return;
    const me = cbFighter(s, s.you);
    if (!me || !me.alive) return;
    inp.value = "";
    if (/^jinxed$/i.test(text)) unlock("secret");
    castSent(text);
  });
  $("#cb-skip").addEventListener("click", () => { Sfx.play("click"); send({ t: "skip" }); });

  // ---------------- reveal ----------------
  function renderReveal(s) {
    $("#rv-prompt").textContent = s.prompt ? `"${s.prompt.text}"` : "";
    const grid = $("#rv-grid");
    grid.innerHTML = "";
    const byId = {};
    (s.reveal || []).forEach((r) => { byId[r.id] = r.spells; });
    const order = s.players.slice().sort((a, b) => (a.id === s.you ? -1 : b.id === s.you ? 1 : 0));
    let myTop = -1;
    order.forEach((p, i) => {
      const spells = byId[p.id];
      if (!spells) return;
      const col = el("div", "rv-col" + (p.id === s.you ? " me" : "") + (p.team ? " team-" + p.team : ""));
      col.dataset.pid = p.id;
      col.style.animationDelay = (i * 0.07).toFixed(2) + "s";
      const pts = spells.filter((x) => x.ok && x.dup !== "brawl").reduce((a, x) => a + x.points, 0);
      const who = el("div", "rv-who");
      who.appendChild(avatarCanvas(p, 64));
      who.appendChild(el("span", "nm", esc(p.name)));
      who.appendChild(el("b", null, "+" + fmt(pts)));
      col.appendChild(who);
      const sorted = spells.slice().sort((a, b) => (b.ok ? b.tier : -1) - (a.ok ? a.tier : -1));
      if (!sorted.length) col.appendChild(el("p", "empty-note", "No spells cast."));
      sorted.forEach((x) => {
        col.appendChild(cardEl(x.ok ? { name: x.name, tier: x.tier, points: x.points, pct: x.pct, dup: x.dup } : { name: x.name, fizzle: true }));
        if (p.id === s.you && x.ok) myTop = Math.max(myTop, x.tier);
      });
      grid.appendChild(col);
    });
    renderTop(s);
    const n = s.brawlCount || 0;
    if (s.prompt && s.prompt.pack === "custom") $("#rv-note").textContent = "Custom prompt: no Brawls. A spell only you thought of scores as a Ritual.";
    else $("#rv-note").textContent = n ? `Duplicate spells found! ${n} BRAWL${n > 1 ? "S" : ""} incoming...` : (s.settings.brawl ? "No duplicate spells this round." : "Brawls are off in this room.");
    if (myTop >= 0) setTimeout(() => Sfx.play("cast", myTop), 700);
    if (myTop >= 5) setTimeout(() => FX.confetti(80, Sprites.PRISM), 700);
  }
  // Spells of the round: the rarest spells nobody else cast, #1 in the middle.
  function renderTop(s) {
    const top = s.top || [];
    const box = $("#rv-top"), row = $("#rv-top-row");
    row.innerHTML = "";
    box.hidden = !top.length;
    if (!top.length) return;
    const slots = top.length >= 3 ? [1, 0, 2] : top.length === 2 ? [1, 0] : [0];
    slots.forEach((idx, k) => {
      const x = top[idx];
      const p = player(s, x.id);
      if (!p) return;
      const d = el("div", `rv-spot r${idx + 1}` + (x.id === s.you ? " me" : "") + (x.bonus ? " bonus" : ""));
      d.dataset.pid = x.id;
      d.style.animationDelay = (0.25 + (idx === 0 ? 0.5 : k * 0.15)).toFixed(2) + "s";
      const who = el("div", "who");
      who.appendChild(avatarCanvas(p, 64));
      who.appendChild(el("span", "nm", esc(p.name)));
      who.appendChild(el("span", "rk", "#" + (idx + 1)));
      d.appendChild(who);
      d.appendChild(cardEl({ name: x.name, tier: x.tier, points: x.points, pct: x.pct }));
      if (x.bonus) d.appendChild(el("span", "tag", `+${fmt(x.bonus)} RAREST SPELL`));
      row.appendChild(d);
    });
    const mine = top.find((x) => x.id === s.you && x.bonus);
    if (mine) setTimeout(() => { Sfx.play("award"); FX.confetti(50, CONFETTI); }, 900);
  }
  $("#rv-skip").addEventListener("click", () => { Sfx.play("click"); send({ t: "skip" }); });

  function recordRound(s) {
    if (!once(`${s.code}:${s.games}:${s.round}:round`)) return;
    const mine = (s.reveal || []).find((r) => r.id === s.you);
    if (!mine) return;
    const ok = mine.spells.filter((x) => x.ok);
    save.spells += ok.length;
    ok.forEach((x) => { save.topTier = Math.max(save.topTier, x.tier); if (x.tier >= 5) save.ones += 1; });
    if (s.prompt) save.plays[s.prompt.pack] = (save.plays[s.prompt.pack] || 0) + 1;
    persist();
    checkAch();
  }

  // ---------------- brawl ----------------
  function fighterCanvas(pid) { return $(`#br-fighters .fighter[data-pid="${pid}"] canvas.mage-c`); }
  function setupBrawl(s) {
    const b = s.brawl;
    if (!b) return;
    const duelist = b.duelists.indexOf(s.you) >= 0;
    mp.element = ELEMENTS[(s.round + b.i) % ELEMENTS.length];
    mp.counts = {};
    mp.streak = {};
    mp.brawlMineN = 0;
    $("#br-title").textContent = b.of > 1 ? `BRAWL ${b.i + 1} OF ${b.of}` : "BRAWL!";
    $("#br-prompt").textContent = `${b.prompt} — 15s`;
    const ffa = b.duelists.length > 2 ? " FREE-FOR-ALL!" : "";
    $("#br-sub").textContent = `Same spell${b.spells.length > 1 ? "s" : ""}: ${b.spells.join(", ")}. Winner takes ${fmt(b.pot)} points.${ffa}`;
    const wrap = $("#br-fighters");
    wrap.innerHTML = "";
    b.duelists.forEach((pid, i) => {
      if (i > 0 && b.duelists.length === 2) wrap.appendChild(el("div", "vs", "VS"));
      const p = player(s, pid);
      const f = el("div", "fighter" + (pid === s.you ? " me" : ""));
      f.dataset.pid = pid;
      f.dataset.av = p.avatar;
      f.dataset.look = p.look ? JSON.stringify(p.look) : "";
      f.dataset.flip = i > 0 && b.duelists.length === 2 ? "1" : "";
      f.appendChild(cnv(24, 18, "crown"));
      f.appendChild(cnv(128, 128, "mage-c"));
      f.appendChild(el("span", "fn", esc(p.name)));
      f.appendChild(el("span", "fc", "0"));
      wrap.appendChild(f);
    });
    $$(".crown", wrap).forEach((c) => { c.style.visibility = "hidden"; });
    $("#br-controls").hidden = true;
    $("#br-watch").hidden = duelist;
    $("#br-mine").innerHTML = "";
    $("#br-answers").hidden = true;
    $("#br-answers").innerHTML = "";
    $("#br-input").value = "";
    msg("br", "");
  }
  function flashBrawl() {
    const f = $("#br-flash");
    const ffa = !!(mp.st && mp.st.brawl && mp.st.brawl.duelists.length > 2);
    f.textContent = ffa ? "FREE-FOR-ALL!" : "BRAWL!";
    f.classList.toggle("ffa", ffa);
    f.hidden = false;
    f.style.animation = "none";
    void f.offsetWidth;
    f.style.animation = "";
    setTimeout(() => { f.hidden = true; }, 1150);
    FX.shake();
    if (window.Scene) Scene.flash();
    Sfx.play("brawl");
  }
  function startBrawl(s) {
    const duelist = s.brawl && s.brawl.duelists.indexOf(s.you) >= 0;
    $("#br-controls").hidden = !duelist;
    $("#br-watch").hidden = duelist;
    Sfx.play("countdown", 0);
    if (duelist) {
      const inp = $("#br-input");
      inp.disabled = false;
      inp.focus({ preventScroll: true });
      msg("br", "Cast as many as you can!");
    }
  }
  function renderBrawl(s) {
    const b = s.brawl;
    b.duelists.forEach((pid) => {
      const f = $(`#br-fighters .fighter[data-pid="${pid}"]`);
      if (!f) return;
      const n = (b.counts && b.counts[pid]) || 0;
      if (n !== mp.counts[pid]) {
        const fc = $(".fc", f);
        fc.textContent = n;
        if (mp.counts[pid] != null) {
          fc.style.animation = "none";
          void fc.offsetWidth;
          fc.style.animation = "pop .35s ease-out";
        }
        mp.counts[pid] = n;
      }
    });
    if (Array.isArray(b.mine) && b.mine.length > mp.brawlMineN) {
      for (let i = mp.brawlMineN; i < b.mine.length; i++) $("#br-mine").appendChild(el("span", null, esc(b.mine[i])));
      mp.brawlMineN = b.mine.length;
    }
  }
  function duelFx(ev, s) {
    if (screen !== "s-brawl" || !s.brawl) return;
    const from = fighterCanvas(ev.pid);
    const others = s.brawl.duelists.filter((p) => p !== ev.pid);
    const to = fighterCanvas(others[(Math.random() * others.length) | 0]);
    if (!from || !to) return;
    mp.streak[ev.pid] = (mp.streak[ev.pid] || 0) + 1;
    mp.castPose[ev.pid] = performance.now() + 400;
    const a = FX.center(from), b = FX.center(to);
    FX.projectile(a, b, mp.element, { time: 0.45, lift: 60, onHit: () => { Sfx.play("hit"); FX.ring(b.x, b.y, mp.element, 40); } });
    // Quick casts would print on top of each other: step each one up and sideways.
    const k = mp.streak[ev.pid];
    FX.text(a.x + (k % 2 ? -36 : 36), a.y - 56 - (k % 3) * 24, ev.name, mp.element, 11);
    if (ev.pid !== s.you) Sfx.play("zap", mp.streak[ev.pid]);
  }
  function endBrawl(s) {
    const b = s.brawl;
    $("#br-controls").hidden = true;
    $("#br-input").disabled = true;
    const winners = b.winners || [];
    const single = winners.length === 1;
    const best = Math.max.apply(null, b.duelists.map((pid) => (b.counts && b.counts[pid]) || 0));
    $$("#br-fighters .fighter").forEach((f) => {
      const win = winners.indexOf(f.dataset.pid) >= 0;
      f.classList.toggle("win", win && single);
      f.classList.toggle("lose", single && !win);
      if (win && single) {
        const c = $(".crown", f);
        Sprites.crown(c, 1);
        c.style.visibility = "visible";
      }
    });
    if (single) {
      const w = player(s, winners[0]);
      $("#br-title").textContent = `${w.name.toUpperCase()} WINS!`;
      $("#br-sub").textContent = `Stole ${fmt(b.share)} points with ${best} spell${best === 1 ? "" : "s"}.`;
      const wc = fighterCanvas(winners[0]);
      b.duelists.filter((pid) => pid !== winners[0]).forEach((pid, i) => {
        const lc = fighterCanvas(pid);
        if (!wc || !lc) return;
        setTimeout(() => {
          const a = FX.center(wc), z = FX.center(lc);
          FX.bolt(a, z, mp.element);
          FX.projectile(a, z, mp.element, {
            time: 0.7, size: 16, lift: 110,
            onHit: () => { FX.smoke(z.x, z.y, 18); FX.shake(); if (window.Scene) Scene.flash(); Sfx.play("hit"); },
          });
        }, 250 + i * 180);
      });
      setTimeout(() => { if (wc) { const c = FX.center(wc); FX.burst(c.x, c.y, CONFETTI, 70, { up: 220, speed: 320 }); } }, 950);
    } else {
      $("#br-title").textContent = best > 0 ? "A DRAW!" : "BOTH FIZZLED!";
      $("#br-sub").textContent = `The pot is split: ${fmt(b.share)} points each.`;
    }
    showBrawlAnswers(s);
    const duelist = b.duelists.indexOf(s.you) >= 0;
    if (duelist && single) Sfx.play(winners[0] === s.you ? "brawlWin" : "brawlLose");
    else if (single) Sfx.play("brawlWin");
    else Sfx.play("tradeUp");
    recordBrawl(s);
  }
  // After a brawl: what every duelist cast, and some right answers nobody said.
  function showBrawlAnswers(s) {
    const b = s.brawl;
    const box = $("#br-answers");
    $("#br-watch").hidden = true;
    if (!b.answers) { box.hidden = true; return; }
    box.innerHTML = "";
    const winners = b.winners || [];
    const ordered = b.duelists.slice().sort((x, y) => ((b.counts || {})[y] || 0) - ((b.counts || {})[x] || 0));
    ordered.forEach((pid, i) => {
      const p = player(s, pid);
      const list = b.answers[pid] || [];
      const row = el("div", "bra-row" + (winners.length === 1 && winners[0] === pid ? " win" : "") + (pid === s.you ? " me" : ""));
      row.style.animationDelay = (0.15 + i * 0.12).toFixed(2) + "s";
      row.appendChild(avatarCanvas(p, 32));
      row.appendChild(el("span", "bra-name", esc(p.name) + `<b>${list.length}</b>`));
      const chips = el("span", "bra-chips");
      if (list.length) list.forEach((n) => chips.appendChild(el("span", "bra-chip", esc(n))));
      else chips.appendChild(el("span", "bra-none", "No spells"));
      row.appendChild(chips);
      box.appendChild(row);
    });
    if (b.missed && b.missed.length) {
      const row = el("div", "bra-row missed");
      row.style.animationDelay = (0.15 + ordered.length * 0.12).toFixed(2) + "s";
      row.appendChild(el("span", "bra-name", "NOBODY SAID"));
      const chips = el("span", "bra-chips");
      b.missed.forEach((n) => chips.appendChild(el("span", "bra-chip", esc(n))));
      row.appendChild(chips);
      box.appendChild(row);
    }
    box.hidden = false;
  }
  function recordBrawl(s) {
    const b = s.brawl;
    if (!b || b.duelists.indexOf(s.you) < 0 || !b.winners) return;
    if (!once(`${s.code}:${s.games}:${s.round}:${b.i}:brawl`)) return;
    save.mp.brawls += 1;
    if (b.winners.length === 1) {
      if (b.winners[0] === s.you) {
        save.mp.brawlsWon += 1;
        save.mp.streak += 1;
        save.mp.bestStreak = Math.max(save.mp.bestStreak, save.mp.streak);
        mp.gameWins += 1;
        save.mp.chain = Math.max(save.mp.chain, mp.gameWins);
      } else {
        save.mp.brawlsLost += 1;
        save.mp.streak = 0;
      }
    }
    persist();
    checkAch();
  }
  $("#br-skip").addEventListener("click", () => { Sfx.play("click"); send({ t: "skip" }); });
  $("#br-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const inp = $("#br-input");
    const text = inp.value.trim();
    if (!text || !mp.st || mp.st.phase !== "brawl") return;
    inp.value = "";
    if (/^jinxed$/i.test(text)) unlock("secret");
    castSent(text);
  });

  // ---------------- scores ----------------
  function renderScores(s) {
    const gains = s.gains || {};
    $("#sc-teams").dataset.sig = "";
    paintTeams($("#sc-teams"), s);
    const mvpBox = $("#sc-mvp");
    if (s.mvp) {
      const p = player(s, s.mvp);
      mvpBox.innerHTML = "";
      const cr = cnv(24, 18);
      Sprites.crown(cr, 1);
      mvpBox.appendChild(cr);
      mvpBox.appendChild(avatarCanvas(p, 64, 2));
      mvpBox.appendChild(el("span", null, `MAGE OF THE ROUND: ${esc(p.name)}`));
      mvpBox.hidden = false;
      Sfx.play("mvp");
    } else {
      mvpBox.hidden = true;
    }
    const ranked = s.players.slice().sort((a, b) => b.score - a.score);
    const board = $("#sc-board");
    board.innerHTML = "";
    let sounds = 0;
    ranked.forEach((p, i) => {
      const g = gains[p.id] || 0;
      const li = el("li", (p.id === s.you ? "me" : "") + (p.team ? " team-" + p.team : ""));
      li.dataset.pid = p.id;
      li.style.animationDelay = (i * 0.06).toFixed(2) + "s";
      li.appendChild(el("span", "pl", String(i + 1)));
      li.appendChild(avatarCanvas(p, 64, p.id === s.mvp ? 2 : 0));
      li.appendChild(el("span", "nm", esc(p.name) + (p.id === s.you ? " <small>you</small>" : "")));
      li.appendChild(el("span", "gain", g ? "+" + fmt(g) : ""));
      const sc = el("span", "sc", fmt(p.score - g));
      li.appendChild(sc);
      board.appendChild(li);
      if (g) {
        setTimeout(() => rollUp(sc, p.score - g, p.score, 900), 300 + i * 80);
        if (sounds < 6) { const n = sounds++; setTimeout(() => Sfx.play("caching", Math.min(5, n)), 350 + n * 140); }
      }
    });
  }
  $("#sc-skip").addEventListener("click", () => { Sfx.play("click"); send({ t: "skip" }); });

  // ---------------- final ----------------
  function renderFinal(s) {
    const fin = s.final || [];
    const combat = !!s.combat;
    const pod = $("#fn-podium");
    pod.innerHTML = "";
    [1, 0, 2].forEach((idx) => {
      const f = fin[idx];
      if (!f) return;
      const p = player(s, f.id);
      const d = el("div", `pod p${f.place}`);
      d.dataset.pid = f.id;
      const cr = cnv(24, 18, "crown");
      Sprites.crown(cr, f.place);
      d.appendChild(cr);
      d.appendChild(avatarCanvas(p, 128, f.place === 1 ? 2 : 0, "mage-big"));
      d.appendChild(el("span", "pn", esc(p.name)));
      d.appendChild(el("span", "pt", esc((f.title || "").toUpperCase())));
      d.appendChild(el("span", "ps", fmt(f.score)));
      d.appendChild(el("div", "block", String(f.place)));
      pod.appendChild(d);
    });
    const board = $("#fn-board");
    board.innerHTML = "";
    fin.forEach((f, i) => {
      const p = player(s, f.id);
      const li = el("li", (f.id === s.you ? "me" : "") + (p.team ? " team-" + p.team : ""));
      li.dataset.pid = f.id;
      li.style.animationDelay = (0.3 + i * 0.05).toFixed(2) + "s";
      li.appendChild(el("span", "pl", String(f.place)));
      li.appendChild(avatarCanvas(p, 64));
      const sub = (combat
        ? [f.title, f.alive ? `${f.hp} health left` : "Knocked out", `${f.dmg || 0} damage`, f.kos ? `${f.kos} KO${f.kos > 1 ? "s" : ""}` : ""]
        : [f.title, (f.won || f.lost) ? `Brawls ${f.won}W ${f.lost}L` : ""]).filter(Boolean).join(" · ");
      li.appendChild(el("span", "nm", esc(p.name) + (sub ? `<small>${esc(sub)}</small>` : "")));
      li.appendChild(el("span", "gain", ""));
      li.appendChild(el("span", "sc", fmt(f.score)));
      board.appendChild(li);
    });
    const me = fin.find((f) => f.id === s.you);
    $("#fn-title").textContent = combat
      ? (me && me.place === 1 ? "YOU WON THE BRAWL!" : "THE LAST MAGE STANDING")
      : (me && me.place === 1 ? "YOU ARE THE ARCHMAGE!" : "THE ARCHMAGE IS CROWNED");
    $("#fn-teams").dataset.sig = "";
    paintTeams($("#fn-teams"), s);
    if (s.teams) {
      const t = s.teams, mine = me && player(s, me.id).team;
      const win = t.sun === t.moon ? null : t.sun > t.moon ? "sun" : "moon";
      $("#fn-title").textContent = !win ? "THE COVENS TIE!" : win === mine ? `YOUR COVEN WINS!` : `THE ${TEAM_NAME[win]} WINS!`;
    }
    FX.confetti(160, CONFETTI);
    Sfx.play("final");
    renderAwards(s);
    recordFinal(s, me);
  }
  const AWARD_ICON = { rarest: "\u{1F48E}", "spell-slinger": "\u{1FA84}", "brawl-champion": "\u{1F94A}", rivals: "\u2694\uFE0F",
    "lone-mage": "\u{1F319}", "hive-mind": "\u{1F41D}", "heavy-hitter": "\u{1F4A5}", "ko-king": "\u{1F451}",
    "most-mysterious": "\u{1F52E}", "know-it-all": "\u{1F4DA}" };
  function renderAwards(s) {
    const box = $("#fn-awards");
    box.innerHTML = "";
    const aw = s.awards || [];
    box.hidden = !aw.length;
    aw.forEach((a, i) => {
      const mine = a.ids.indexOf(s.you) >= 0;
      const d = el("div", "award" + (mine ? " me" : ""));
      d.style.animationDelay = (1.2 + i * 0.35).toFixed(2) + "s";
      d.appendChild(el("span", "ic", AWARD_ICON[a.key] || "\u2728"));
      d.appendChild(el("b", "tt", esc(a.title)));
      const who = el("div", "aw-who");
      a.ids.forEach((pid) => {
        const p = player(s, pid);
        if (!p) return;
        const w = el("span", "aw-mage");
        w.appendChild(avatarCanvas(p, 48));
        w.appendChild(el("span", "nm", esc(p.name)));
        who.appendChild(w);
      });
      d.appendChild(who);
      const about = a.key === "rarest" ? `<span class="t${a.tier}">${esc(a.about)}</span>` : esc(a.about);
      d.appendChild(el("span", "ab", about));
      box.appendChild(d);
      setTimeout(() => { if (mp.st && mp.st.phase === "final") Sfx.play("award"); }, (1.2 + i * 0.35) * 1000);
    });
  }
  function recordFinal(s, me) {
    if (!me || !once(`${s.code}:${s.games}:final`)) return;
    save.mp.games += 1;
    save.points += me.score;
    if ((s.awards || []).some((a) => a.ids.indexOf(s.you) >= 0)) save.mp.awards += 1;
    if (me.place === 1 && s.players.length >= 2) {
      save.mp.wins += 1;
      if (PACK[s.settings.pack] && save.mp.packsWon.indexOf(s.settings.pack) < 0) save.mp.packsWon.push(s.settings.pack);
    }
    if (me.place <= 3) save.mp.podiums += 1;
    persist();
    checkAch();
  }
  $("#fn-again").addEventListener("click", () => { Sfx.play("click"); send({ t: "again" }); });
  $("#fn-new").addEventListener("click", () => { Sfx.play("click"); leaveRoom(); openForm("create"); });
  $("#fn-back").addEventListener("click", () => {
    Sfx.play("click");
    leaveRoom();
    if (EMBED && window.parent !== window) {
      try { window.parent.postMessage({ source: "gg", type: "nav", to: "/" }, location.origin); } catch (_) { /* ignore */ }
    }
  });
  if (EMBED) $("#fn-back").textContent = "BACK TO HUB";

  // ------------------------------------------------------------------
  // Keys and typing sparkle
  // ------------------------------------------------------------------
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if ($$(".modal").some((m) => !m.hidden)) { e.preventDefault(); closeModals(); }
      return;
    }
    if ($$(".modal").some((m) => !m.hidden)) return;
    if (screen === "s-solo" && cur && cur.weave) {
      if (e.key === "Enter") { e.preventDefault(); castWeave(); }
      else if (e.key === "r" || e.key === "R") { e.preventDefault(); recastWeave(); }
      return;
    }
    if (screen === "s-solo-sum" && e.key === "Enter") { e.preventDefault(); $("#sum-next").click(); }
    if (screen === "s-combat" && mp.cb && mp.cb.open && mp.st) {
      if (/^[1-6]$/.test(e.key)) { e.preventDefault(); cbCast(Number(e.key) - 1); }
      else if (e.key === "Enter") { e.preventDefault(); const ch = cbPending(mp.st)[0]; if (ch) cbCast(cbBest(ch.tier)); }
    }
  });
  $("#so-cast").addEventListener("click", () => castWeave());
  $("#so-recast").addEventListener("click", () => recastWeave());
  ["#so-input", "#mp-input", "#br-input", "#cn-input", "#cb-input"].forEach((sel) => {
    const inp = $(sel);
    inp.addEventListener("input", () => {
      Sfx.play("type");
      const r = inp.getBoundingClientRect();
      const x = r.left + r.width / 2 + Math.min(r.width / 2 - 20, inp.value.length * 7);
      FX.spark(x, r.top + r.height / 2, ["#B23CFF", "#FF3EB5", "#ffffff"], 90);
    });
  });

  // ------------------------------------------------------------------
  // The animation loop: mascot, hourglass, grimoire, timers, fighters
  // ------------------------------------------------------------------
  const mascotCv = $("#mascot"), lbMascot = $("#lb-mascot"), brandCv = $(".brand-orb");
  const braziers = $$("canvas[data-brazier]");
  $$("canvas[data-icon]").forEach((c) => Sprites.packIcon(c, c.dataset.icon, c.dataset.color));
  $$("canvas[data-sigil]").forEach((c) => Sprites.sigil(c, Number(c.dataset.sigil)));
  let lastDraw = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    if (t - lastDraw < 30) return;
    lastDraw = t;
    if (brandCv && Math.floor(t / 100) % 2 === 0) Sprites.brandOrb(brandCv, t);
    if (screen === "s-menu") {
      Sprites.mascot(mascotCv, t);
      braziers.forEach((c, i) => Sprites.brazier(c, t + i * 190, c.dataset.brazier));
    }
    if (screen === "s-lobby" && !$("#lb-wait").hidden) {
      Sprites.mascot(lbMascot, t);
      lbMascot.style.transform = `translateX(${Math.sin(t / 1400) * 60}px) scaleX(${Math.cos(t / 1400) >= 0 ? 1 : -1})`;
    }
    if (screen === "s-solo" && cur) soloFrame(t);
    campFrame(t);
    if (mp.st && mp.link) mpFrame(t);
  }

  function grimoireFlip(t) {
    if (!flip) return [null, null];
    const k = (performance.now() - flip.at) / 450;
    if (k >= 1.6) { const c = flip.color; flip = null; return [null, c]; }
    return [Math.min(1, k), flip.color];
  }
  let restColor = "#B23CFF";
  function soloFrame(t) {
    const now = performance.now();
    const left = cur.ended ? 0 : cur.started ? Math.max(0, cur.endsAt - now) : SOLO_SECS * 1000;
    const secs = Math.ceil(left / 1000);
    if (secs !== cur.lastSec) {
      cur.lastSec = secs;
      const te = $("#so-time");
      te.textContent = secs;
      te.classList.toggle("low", cur.started && !cur.ended && secs <= 5);
      if (cur.started && !cur.ended && secs > 0 && secs < SOLO_SECS) Sfx.play("tick", secs <= 5);
    }
    Sprites.hourglass($("#so-glass"), left / (SOLO_SECS * 1000), t, cur.pack.color);
    const [fk, fc] = grimoireFlip(t);
    if (fc) restColor = fc;
    Sprites.grimoire($("#so-grimoire"), t, fk, fc || restColor);
    if (cur.weave) {
      const wl = cur.weave.ends - now;
      $("#so-weave-bar").style.transform = `scaleX(${clamp(wl / WEAVE_MS, 0, 1)})`;
      if (wl <= 0) castWeave();
    }
    if (solo && solo.boss) bossFrame(t, now);
    if (cur.started && !cur.ended && left <= 0) endSoloRound();
  }

  function mpFrame(t) {
    const s = mp.st;
    const now = mp.link.now();
    const left = s.ends ? Math.max(0, s.ends - now) : 0;
    if (screen === "s-mp") {
      if (s.phase === "countdown") {
        const n = Math.ceil(left / 1000);
        if (n !== mp.lastSec && n > 0 && n <= 3) { mp.lastSec = n; const ne = $("#mp-ready-n"); ne.textContent = n; ne.style.animation = "none"; void ne.offsetWidth; ne.style.animation = ""; Sfx.play("countdown", n); }
      } else if (s.phase === "round") {
        const total = (s.settings.timer || 25) * 1000;
        const secs = Math.ceil(left / 1000);
        if (secs !== mp.lastSec) {
          mp.lastSec = secs;
          const te = $("#mp-time");
          te.textContent = secs;
          te.classList.toggle("low", secs <= 5);
          if (secs > 0 && secs < s.settings.timer) Sfx.play("tick", secs <= 5);
        }
        Sprites.hourglass($("#mp-glass"), left / total, t, s.prompt && s.prompt.color);
      }
      const [fk, fc] = grimoireFlip(t);
      if (fc) restColor = fc;
      Sprites.grimoire($("#mp-grimoire"), t, fk, fc || restColor);
    }
    if (screen === "s-council" && s.council) {
      if (s.phase === "countdown") {
        const n = Math.ceil(left / 1000);
        if (n !== mp.lastSec && n > 0 && n <= 3) { mp.lastSec = n; const ne = $("#cn-ready-n"); ne.textContent = n; ne.style.animation = "none"; void ne.offsetWidth; ne.style.animation = ""; Sfx.play("countdown", n); }
      } else {
        const total = (s.council.secs || 1) * 1000;
        const secs = s.phase === "c_result" ? 0 : Math.ceil(left / 1000);
        if (secs !== mp.lastSec) {
          mp.lastSec = secs;
          const te = $("#cn-time");
          te.textContent = s.phase === "c_result" ? "-" : secs;
          te.classList.toggle("low", s.phase !== "c_result" && secs <= 5);
          if (s.phase !== "c_result" && secs > 0 && secs <= 5) Sfx.play("tick", true);
        }
        Sprites.hourglass($("#cn-glass"), s.phase === "c_result" ? 0 : left / total, t, s.prompt && s.prompt.color);
      }
      const caster = s.council.caster ? player(s, s.council.caster) : null;
      const mc = $("#cn-mage");
      if (caster) {
        const pose = s.phase === "c_result" && s.council.result && s.council.result.tier >= 3 ? 2 : s.phase === "c_cast" ? 1 : 0;
        Sprites.animatedAvatar(mc, caster.avatar, pose, t, caster.look);
      }
      mc.style.visibility = caster ? "visible" : "hidden";
    }
    if (screen === "s-combat" && s.combat && mp.cb) {
      if (s.phase === "countdown") {
        const n = Math.ceil(left / 1000);
        if (n !== mp.lastSec && n > 0 && n <= 3) { mp.lastSec = n; const ne = $("#cb-ready-n"); ne.textContent = n; ne.style.animation = "none"; void ne.offsetWidth; ne.style.animation = ""; Sfx.play("countdown", n); }
      } else {
        const fight = s.phase === "fight";
        const total = (s.settings.timer || 25) * 1000;
        const secs = fight ? Math.ceil(left / 1000) : 0;
        if (secs !== mp.lastSec) {
          mp.lastSec = secs;
          const te = $("#cb-time");
          te.textContent = fight ? secs : "-";
          te.classList.toggle("low", fight && secs <= 5);
          if (fight && secs > 0 && secs < s.settings.timer) Sfx.play("tick", secs <= 5);
        }
        Sprites.hourglass($("#cb-glass"), fight ? left / total : 0, t, s.prompt && s.prompt.color);
      }
      if (mp.cb.open && s.phase === "fight") {
        const el2 = performance.now() - (mp.cb.seen[mp.cb.open] || performance.now());
        $("#cb-pick-bar").style.transform = `scaleX(${clamp(1 - el2 / CB_PICK_MS, 0, 1)})`;
        if (el2 >= CB_PICK_MS) {
          const ch = cbPending(s)[0];
          if (ch) cbCast(cbBest(ch.tier));
        }
      }
      cbPaint(s, t);
    }
    if (screen === "s-brawl" && s.brawl) {
      const bar = $("#br-bar");
      const frac = s.phase === "brawl" ? left / BRAWL_MS : s.phase === "brawl_intro" ? 1 : 0;
      bar.style.transform = `scaleX(${clamp(frac, 0, 1)})`;
      bar.parentElement.classList.toggle("low", s.phase === "brawl" && left < 4000);
      const winners = s.phase === "brawl_end" ? (s.brawl.winners || []) : [];
      $$("#br-fighters .fighter").forEach((f, i) => {
        const pid = f.dataset.pid;
        const c = $("canvas.mage-c", f);
        let pose = 0;
        if (winners.length === 1 && winners[0] === pid) pose = 2;
        else if ((mp.castPose[pid] || 0) > performance.now()) pose = 1;
        Sprites.animatedAvatar(c, Number(f.dataset.av), pose, t + i * 333, lookOf(f));
        c.style.transform = f.dataset.flip ? "scaleX(-1)" : "";
      });
      // ambient crackle between the duelists
      if (s.phase === "brawl" && t - mp.lastBolt > 700 && !FX.reduced) {
        mp.lastBolt = t;
        const cs = $$("#br-fighters canvas.mage-c");
        if (cs.length >= 2) {
          const i = (Math.random() * cs.length) | 0;
          let j = (Math.random() * (cs.length - 1)) | 0;
          if (j >= i) j += 1;
          FX.bolt(FX.center(cs[i]), FX.center(cs[j]), mp.element);
        }
      }
      if (s.phase === "brawl") {
        const secs = Math.ceil(left / 1000);
        if (secs !== mp.lastSec) { mp.lastSec = secs; if (secs > 0 && secs <= 5) Sfx.play("tick", true); }
      }
    }
  }

  // ------------------------------------------------------------------
  // Boot
  // ------------------------------------------------------------------
  applySettings();
  if (window.Scene) Scene.start($("#scene"));
  Sfx.init({ embed: EMBED, sound: prefs.sound, music: prefs.music });
  paintToggles();
  renderTierTable();
  buildSettingsForm();
  buildQuickChat();
  if (EMBED) Object.keys(save.ach).forEach((k) => window.GG.unlock(k));
  checkAch();
  renderMenu();
  show("s-menu");
  if (!EMBED && !prefs.tutorial) {
    prefs.tutorial = true;
    savePrefs();
    openModal("m-help");
  }
  if (CFG.room) {
    const seat = freshSeat();
    if (seat && seat.code === CFG.room) rejoin(seat);
    else openForm("join", CFG.room);
  } else if (CFG.action === "create") openForm("create");
  else if (CFG.action === "join") openForm("join");
  else if (CFG.action === "public") openForm("public");
  requestAnimationFrame(frame);

  // For testing in the browser console.
  window.Brawlogy = { get state() { return mp.st; }, get save() { return save; }, get screen() { return screen; }, get solo() { return solo; } };
})();
