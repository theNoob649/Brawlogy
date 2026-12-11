/* Brawlogy sound: every effect is synthesized (8-bit style) with Web Audio,
   plus an optional lobby music loop at 20% volume.

   Inside Game Galaxy the site's settings decide: Mute and SFX silence the
   whole game (the GG bridge routes our AudioContext through its own volume),
   and Music turns the lobby loop on or off. On the standalone site the
   speaker and note buttons in the top bar do the same. */
(function () {
  "use strict";

  let ctx = null, master = null, sfxBus = null, musicBus = null, verb = null;
  const st = { embed: false, sound: true, music: true, vol: { music: 1, sfx: 1 } };
  const MUSIC_LEVEL = 0.2; // the lobby theme sits at 20% of full volume
  function applyVol() {
    if (sfxBus) sfxBus.gain.value = st.vol.sfx;
    if (musicBus) musicBus.gain.value = MUSIC_LEVEL * st.vol.music;
  }

  function ggSettings() {
    try { return JSON.parse(localStorage.getItem("gg:settings:v1") || "{}") || {}; } catch (_) { return {}; }
  }
  function sfxAllowed() {
    if (!st.sound) return false;
    if (st.embed) { const s = ggSettings(); if (s.muted || s.sfx === false) return false; }
    return true;
  }
  function musicAllowed() {
    if (!st.music || !st.sound) return false;
    if (st.embed) { const s = ggSettings(); if (s.muted || s.music === false) return false; }
    return true;
  }

  function ensure() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (_) { return null; }
    master = ctx.createGain();
    master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp);
    comp.connect(ctx.destination);
    sfxBus = ctx.createGain();
    sfxBus.connect(master);
    musicBus = ctx.createGain();
    musicBus.connect(master);
    applyVol();
    // A small generated reverb for gongs and bells.
    verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 2.4);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    verb.buffer = buf;
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    verb.connect(wet);
    wet.connect(master);
    return ctx;
  }

  const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function tone(freq, dur, o) {
    o = o || {};
    if (!ctx) return;
    const t0 = ctx.currentTime + (o.at || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type || "square";
    osc.frequency.setValueAtTime(freq, t0);
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slide), t0 + dur);
    if (o.vib) {
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = o.vib;
      lg.gain.value = freq * 0.012;
      lfo.connect(lg); lg.connect(osc.frequency);
      lfo.start(t0); lfo.stop(t0 + dur + 0.05);
    }
    const vol = o.vol == null ? 0.2 : o.vol;
    const atk = o.attack || 0.005;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let node = osc;
    if (o.lp) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = o.lp;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(o.bus || sfxBus);
    if (o.verb) g.connect(verb);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise(dur, o) {
    o = o || {};
    if (!ctx) return;
    const t0 = ctx.currentTime + (o.at || 0);
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = o.filter || "lowpass";
    f.frequency.setValueAtTime(o.freq || 1200, t0);
    if (o.sweep) f.frequency.exponentialRampToValueAtTime(o.sweep, t0 + dur);
    f.Q.value = o.q || 0.8;
    const g = ctx.createGain();
    const vol = o.vol == null ? 0.2 : o.vol;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(o.bus || sfxBus);
    if (o.verb) g.connect(verb);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  function arp(notes, step, o) {
    notes.forEach((m, i) => tone(midi(m), (o && o.len) || step * 2.2, Object.assign({}, o, { at: ((o && o.at) || 0) + i * step })));
  }
  function sparkle(at, n, vol) {
    for (let i = 0; i < (n || 6); i++) tone(2000 + Math.random() * 2400, 0.08, { type: "sine", vol: vol || 0.05, at: (at || 0) + i * 0.045 });
  }

  // ------------------------------------------------------------------
  // The effects
  // ------------------------------------------------------------------
  const FX = {
    click() { tone(880, 0.05, { type: "square", vol: 0.06 }); },
    pop() { tone(620, 0.07, { type: "sine", vol: 0.08, slide: 940 }); tone(1240, 0.06, { type: "triangle", vol: 0.03, at: 0.04 }); },
    award() { arp([72, 79, 84], 0.07, { type: "triangle", vol: 0.1, len: 0.35 }); sparkle(0.18, 6, 0.045); },
    type() { tone(1400 + Math.random() * 500, 0.025, { type: "triangle", vol: 0.025 }); },
    reveal() { arp([67, 72, 76], 0.09, { type: "triangle", vol: 0.14, len: 0.3 }); sparkle(0.25, 5, 0.04); },
    tick(urgent) {
      if (urgent) tone(330, 0.07, { type: "square", vol: 0.1, lp: 1800 });
      else tone(196, 0.05, { type: "triangle", vol: 0.07 });
    },
    countdown(n) { if (n > 0) tone(660, 0.12, { type: "square", vol: 0.1 }); else { tone(990, 0.3, { type: "square", vol: 0.12 }); tone(1320, 0.3, { type: "triangle", vol: 0.08, at: 0.02 }); } },
    cast(tier) {
      tier = tier | 0;
      if (tier <= 0) { noise(0.14, { freq: 900, vol: 0.12 }); tone(440, 0.12, { type: "sine", vol: 0.1, slide: 520 }); return; }
      if (tier === 1) { tone(988, 0.25, { type: "triangle", vol: 0.13 }); tone(1480, 0.3, { type: "sine", vol: 0.08, at: 0.05 }); return; }
      if (tier === 2) { arp([72, 76, 79, 84], 0.05, { type: "sine", vol: 0.14, len: 0.35 }); return; }
      if (tier === 3) {
        [55, 59, 62, 67].forEach((m) => tone(midi(m), 0.55, { type: "sawtooth", vol: 0.07, lp: 2200 }));
        noise(0.2, { freq: 3000, vol: 0.08 }); tone(midi(79), 0.5, { type: "triangle", vol: 0.1, at: 0.04 });
        return;
      }
      if (tier === 4) {
        [76, 80, 83].forEach((m, i) => tone(midi(m), 0.9, { type: "sine", vol: 0.09, vib: 5, attack: 0.04, at: i * 0.03, verb: true }));
        tone(midi(95), 0.6, { type: "sine", vol: 0.06, at: 0.1, verb: true }); sparkle(0.1, 6, 0.05);
        return;
      }
      // One in a Brawlogy: the full stinger
      arp([60, 64, 67, 72, 76, 79], 0.06, { type: "square", vol: 0.08, len: 0.3, lp: 3000 });
      [72, 76, 79, 84].forEach((m) => tone(midi(m), 1.3, { type: "sawtooth", vol: 0.05, lp: 2600, at: 0.36, verb: true }));
      tone(midi(48), 1.2, { type: "triangle", vol: 0.16, at: 0.36 });
      noise(0.5, { freq: 5000, filter: "highpass", vol: 0.05, at: 0.36 });
      sparkle(0.4, 12, 0.05);
    },
    fizzle() { tone(320, 0.28, { type: "square", vol: 0.09, slide: 70, lp: 1400 }); noise(0.18, { freq: 2400, vol: 0.06, at: 0.03 }); },
    already() { tone(330, 0.1, { type: "triangle", vol: 0.08 }); tone(262, 0.12, { type: "triangle", vol: 0.08, at: 0.08 }); },
    weave() { tone(midi(79), 0.4, { type: "sine", vol: 0.05, vib: 7, attack: 0.05 }); },
    confirm() { tone(110, 0.22, { type: "sine", vol: 0.22, slide: 90 }); tone(220, 0.16, { type: "triangle", vol: 0.08 }); },
    recast() {
      noise(0.45, { filter: "bandpass", freq: 2600, sweep: 260, q: 2, vol: 0.18 });
      noise(0.07, { filter: "highpass", freq: 3000, vol: 0.1, at: 0.32 });
      noise(0.06, { filter: "highpass", freq: 2500, vol: 0.08, at: 0.4 });
    },
    mana() { tone(523, 0.18, { type: "sine", vol: 0.12, slide: 180 }); },
    tradeUp() { [72, 76, 79].forEach((m) => tone(midi(m), 0.45, { type: "triangle", vol: 0.1 })); tone(midi(84), 0.5, { type: "square", vol: 0.05, at: 0.1, lp: 2500 }); },
    tradeDown() { arp([69, 65, 60], 0.11, { type: "square", vol: 0.07, len: 0.22, lp: 1600 }); },
    gong() {
      [55, 82.4, 110, 146.8, 196.5].forEach((f, i) => tone(f, 2.4 - i * 0.25, { type: "sine", vol: 0.16 / (i + 1), attack: 0.01, verb: true }));
      noise(0.3, { freq: 600, vol: 0.08, verb: true });
    },
    caching(tier) { tone(midi(84 + (tier | 0)), 0.08, { type: "square", vol: 0.06 }); tone(midi(91 + (tier | 0)), 0.18, { type: "triangle", vol: 0.08, at: 0.06 }); },
    brawl() {
      noise(1.4, { freq: 380, vol: 0.4, verb: true });
      noise(0.25, { freq: 3500, vol: 0.12 });
      [[50, 0.2], [50, 0.34], [57, 0.48], [62, 0.62]].forEach(([m, at]) => tone(midi(m), 0.16, { type: "square", vol: 0.13, at, lp: 2000 }));
      tone(midi(38), 0.9, { type: "sawtooth", vol: 0.12, at: 0.62, lp: 900 });
    },
    zap(streak) {
      const base = 600 + Math.min(12, streak | 0) * 70;
      tone(base, 0.12, { type: "square", vol: 0.08, slide: base * 2, lp: 4000 });
      noise(0.08, { freq: 4000, filter: "highpass", vol: 0.05 });
    },
    hit() { noise(0.12, { freq: 1500, vol: 0.12 }); tone(160, 0.1, { type: "square", vol: 0.06, slide: 70 }); },
    // Campaign: a boss's roar, its wind-up, a hit on you, a new phase, a level up
    roar() {
      tone(midi(38), 1.1, { type: "sawtooth", vol: 0.14, slide: midi(26), lp: 900, vib: 9 });
      tone(midi(45), 1.0, { type: "square", vol: 0.06, slide: midi(31), lp: 700, at: 0.05 });
      noise(1.0, { freq: 420, sweep: 140, vol: 0.3, verb: true });
    },
    windup() { tone(220, 0.5, { type: "sawtooth", vol: 0.05, slide: 660, lp: 1600 }); },
    ouch() { noise(0.22, { freq: 700, vol: 0.22 }); tone(140, 0.22, { type: "square", vol: 0.08, slide: 55, lp: 1200 }); },
    phase() {
      noise(1.4, { freq: 300, vol: 0.4, verb: true });
      [50, 53, 57, 62].forEach((m, i) => tone(midi(m), 0.5, { type: "sawtooth", vol: 0.08, lp: 1500, at: 0.1 + i * 0.16 }));
      tone(midi(26), 1.4, { type: "sine", vol: 0.25, at: 0.1 });
    },
    levelUp() { arp([67, 71, 74, 79, 83, 86], 0.06, { type: "square", vol: 0.07, len: 0.25, lp: 3600 }); [79, 83, 86].forEach((m) => tone(midi(m), 0.9, { type: "triangle", vol: 0.08, at: 0.4 })); sparkle(0.4, 10, 0.05); },
    star(n) { tone(midi(76 + (n | 0) * 4), 0.3, { type: "triangle", vol: 0.12 }); tone(midi(88 + (n | 0) * 4), 0.35, { type: "sine", vol: 0.06, at: 0.05 }); sparkle(0.05, 4, 0.04); },
    brawlWin() { arp([60, 64, 67, 72, 67, 72, 76], 0.08, { type: "square", vol: 0.08, len: 0.2, lp: 3200 }); [72, 76, 79].forEach((m) => tone(midi(m), 0.8, { type: "triangle", vol: 0.08, at: 0.56 })); sparkle(0.56, 10, 0.05); },
    brawlLose() { tone(392, 0.9, { type: "triangle", vol: 0.12, slide: 98, vib: 6 }); noise(0.5, { freq: 700, sweep: 200, vol: 0.12, at: 0.5 }); },
    // Combat mode spells
    melee() { noise(0.09, { freq: 900, vol: 0.2 }); tone(120, 0.12, { type: "square", vol: 0.09, slide: 60 }); },
    heal() { arp([72, 76, 79, 84], 0.06, { type: "sine", vol: 0.1, len: 0.3 }); sparkle(0.12, 6, 0.04); },
    ritual() { tone(midi(45), 0.55, { type: "sawtooth", vol: 0.08, slide: midi(33), lp: 1400 }); noise(0.4, { freq: 500, sweep: 2600, vol: 0.12 }); },
    meteor() {
      noise(0.75, { freq: 3000, sweep: 300, vol: 0.12 });
      noise(1.1, { freq: 240, vol: 0.45, at: 0.72, verb: true });
      tone(80, 0.9, { type: "sine", vol: 0.3, slide: 30, at: 0.72 });
    },
    brawlogy() {
      arp([60, 64, 67, 72, 76, 79, 84, 88], 0.07, { type: "square", vol: 0.07, len: 0.22, lp: 4200 });
      noise(1.8, { freq: 320, vol: 0.45, at: 1.25, verb: true });
      [48, 55, 60, 64, 67].forEach((m) => tone(midi(m), 1.8, { type: "sawtooth", vol: 0.05, at: 1.28, lp: 1800 }));
      tone(60, 1.2, { type: "sine", vol: 0.3, slide: 25, at: 1.28 });
      sparkle(1.35, 16, 0.05);
    },
    ko() { tone(330, 0.6, { type: "square", vol: 0.08, slide: 70, lp: 1800 }); noise(0.45, { freq: 700, sweep: 150, vol: 0.14, at: 0.1 }); },
    join() { tone(600, 0.1, { type: "sine", vol: 0.1, slide: 900 }); },
    leave() { tone(600, 0.12, { type: "sine", vol: 0.08, slide: 300 }); },
    start() { arp([62, 66, 69, 74], 0.07, { type: "square", vol: 0.08, len: 0.2, lp: 2800 }); },
    achievement() { arp([79, 83, 86, 91], 0.07, { type: "triangle", vol: 0.12, len: 0.3 }); sparkle(0.28, 6, 0.04); },
    mvp() { arp([72, 79, 84], 0.08, { type: "square", vol: 0.07, len: 0.25, lp: 3000 }); },
    final() {
      // A short heroic theme (about 7 seconds).
      const lead = [[74, 0, .3], [78, .3, .3], [81, .6, .6], [79, 1.2, .3], [78, 1.5, .3], [76, 1.8, .6], [74, 2.4, .3], [76, 2.7, .3], [78, 3.0, .6],
        [81, 3.6, .3], [83, 3.9, .3], [86, 4.2, 1.2], [85, 5.4, .3], [86, 5.7, 1.4]];
      lead.forEach(([m, at, d]) => tone(midi(m), d + 0.05, { type: "square", vol: 0.07, at, lp: 3200 }));
      const chords = [[50, 0], [55, 1.2], [57, 2.4], [55, 3.6], [57, 4.8], [50, 5.7]];
      chords.forEach(([m, at]) => {
        tone(midi(m - 12), 1.15, { type: "triangle", vol: 0.14, at });
        [0, 4, 7].forEach((iv) => tone(midi(m + 12 + iv + (m === 57 ? -0 : 0)), 1.1, { type: "sine", vol: 0.035, at, attack: 0.05 }));
      });
      for (let i = 0; i < 24; i++) noise(0.05, { freq: 6000, filter: "highpass", vol: i % 4 === 0 ? 0.05 : 0.025, at: i * 0.3 });
      sparkle(5.7, 14, 0.04);
    },
  };

  // ------------------------------------------------------------------
  // Lobby music: mysterious minor-key arpeggios with bell overtones.
  // ------------------------------------------------------------------
  const CHORDS = [[62, 65, 69, 74], [58, 62, 65, 70], [55, 58, 62, 67], [57, 61, 64, 69]];
  const PATTERN = [0, 1, 2, 3, 2, 1, 2, 1];
  const STEP = 60 / 96 / 2; // eighth notes at 96 bpm
  let musicWanted = false, timer = null, nextAt = 0, step = 0;
  function schedule() {
    if (!ctx || !musicWanted) return;
    if (document.hidden || !musicAllowed()) { nextAt = ctx.currentTime + 0.1; return; }
    while (nextAt < ctx.currentTime + 0.25) {
      const chord = CHORDS[Math.floor(step / 8) % 4];
      const i = step % 8;
      const at = Math.max(0, nextAt - ctx.currentTime);
      tone(midi(chord[PATTERN[i]]), STEP * 1.6, { type: "triangle", vol: 0.5, at, bus: musicBus });
      if (i === 0 || i === 4) tone(midi(chord[0] - 24), STEP * 3.6, { type: "square", vol: 0.32, at, lp: 600, bus: musicBus });
      if (i === 0) tone(midi(chord[0] + 24), 1.6, { type: "sine", vol: 0.22, at, bus: musicBus, attack: 0.01 });
      if (i === 6 && step % 16 === 14) tone(midi(chord[2] + 24), 1.2, { type: "sine", vol: 0.16, at, bus: musicBus });
      nextAt += STEP;
      step++;
    }
  }
  function music(on) {
    musicWanted = !!on;
    if (!musicWanted) {
      if (timer) { clearInterval(timer); timer = null; }
      return;
    }
    if (!ensure()) return;
    if (!timer) {
      nextAt = ctx.currentTime + 0.1;
      step = 0;
      timer = setInterval(schedule, 90);
    }
  }

  function play(name, arg) {
    if (!sfxAllowed()) return;
    if (!ensure()) return;
    const fn = FX[name];
    if (fn) { try { fn(arg); } catch (_) { /* ignore */ } }
  }

  // Unlock audio on the first gesture (browsers require one).
  function unlock() {
    ensure();
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  }
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);

  window.Sfx = {
    init(o) { st.embed = !!(o && o.embed); if (o && "sound" in o) st.sound = !!o.sound; if (o && "music" in o) st.music = !!o.music; },
    play, music,
    setSound(on) { st.sound = !!on; },
    setMusic(on) { st.music = !!on; },
    // 0 to 1 each, from the settings sliders.
    setVolume(kind, v) { if (kind in st.vol) { st.vol[kind] = Math.max(0, Math.min(1, Number(v) || 0)); applyVol(); } },
    musicAllowed, sfxAllowed,
    get ready() { return !!ctx; },
  };
})();
