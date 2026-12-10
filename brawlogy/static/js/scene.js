/* Brawlogy backdrop: a neon arcane arena at night, drawn in code as pixel art.
   You stand on the arena floor: a glowing duel ring on a perspective grid,
   a neon-lit barrier, tiers of stands packed with a crowd, floodlight pylons,
   and a cyberpunk skyline behind. The floor always reaches the bottom of the
   screen, so nothing floats.

   The sky, skyline, stands, wall and floor render once (again on resize or a
   tint change). Window lights, neon signs, crowd camera flashes, sweeping
   searchlights, the wall's rune ticker, the ring's pulse, drifting sparks,
   storm rain and lightning animate on top at about 24fps.

   Scene.start(canvas)   begin drawing
   Scene.tint(color)     tint the neon, the ring and the sparks (pack colour)
   Scene.mood(name)      "calm" | "storm" (Brawls) | "gold" (winners)
   Scene.flash()         one lightning flash */
(function () {
  "use strict";

  const reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const CYAN = "#2de2ff", PINK = "#ff3eb5", AMBER = "#ffb347";

  let cv = null, ctx = null, W = 0, H = 0, S = 3;
  let base = null;
  let L = {};               // layout: key y positions, set in paintBase
  let stars = [], windows = [], signs = [], beacons = [], crowd = [], motes = [], rain = [];
  let pylons = [];
  let bolt = null, nextBolt = 0, flashes = [];
  let tintCol = "#B23CFF", moodName = "calm", flashLevel = 0;
  let last = 0, lastT = 0, running = false, dirty = true;

  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const hex = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (a, b, k) => { const A = hex(a), B = hex(b); return A.map((v, i) => Math.round(v + (B[i] - v) * k)); };
  const css = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a == null ? 1 : a})`;
  const toHex = (rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
  // Neon in the mood's colours: the pack tint normally, hot during Brawls, gold for winners.
  const neonA = () => (moodName === "gold" ? "#ffd447" : moodName === "storm" ? PINK : tintCol);
  const neonB = () => (moodName === "gold" ? "#fff3b0" : moodName === "storm" ? "#ff7a2f" : CYAN);

  // ------------------------------------------------------------------
  // Static layer
  // ------------------------------------------------------------------
  function paintBase() {
    seed = 7;
    base = document.createElement("canvas");
    base.width = W;
    base.height = H;
    const g = base.getContext("2d");

    // Layout. The floor starts at `floor` and runs to the bottom edge; the
    // stands sit on the wall just above it; the skyline rises behind them.
    const floor = Math.round(H * (H > W * 1.3 ? 0.66 : 0.68));
    const wallH = Math.max(4, Math.round(H * 0.035));
    const wallTop = floor - wallH;
    const standsTop = Math.round(H * 0.46);
    const skyBase = standsTop + Math.round(H * 0.02);
    L = { floor, wallH, wallTop, standsTop, skyBase };

    // Sky: dithered bands from near-black to a smoggy tinted glow.
    const sky = ["#07040d", "#0c0716", "#120a20", "#1a0e2e", "#26123f", toHex(mix("#3a1a55", tintCol, 0.28))];
    dither(g, 0, 0, W, skyBase, sky.map(hex));

    // A few stars poke through the smog.
    stars = [];
    const n = Math.round((W * skyBase) / 2600);
    for (let i = 0; i < n; i++) {
      stars.push({ x: Math.round(rnd() * W), y: Math.round(rnd() * skyBase * 0.55), b: 0.2 + rnd() * 0.6, sp: 0.6 + rnd() * 2.2, ph: rnd() * 6.3 });
    }

    // Skyline: two rows of megatowers behind the arena.
    windows = []; signs = []; beacons = [];
    skyline(g, skyBase, H * 0.30, "#140b22", "#1e1031", 0.5);
    skyline(g, skyBase, H * 0.20, "#0e0718", "#190d29", 1);
    // Haze where the city meets the arena's glow.
    const haze = g.createLinearGradient(0, skyBase - H * 0.12, 0, skyBase);
    haze.addColorStop(0, css(hex(tintCol), 0));
    haze.addColorStop(1, css(hex(tintCol), 0.16));
    g.fillStyle = haze;
    g.fillRect(0, skyBase - H * 0.12, W, H * 0.12);

    // Stands: tiers that curve up at the sides, like the bowl around you.
    crowd = [];
    const tiers = 4;
    const rise = (x) => { const k = (x - W / 2) / (W / 2); return k * k * H * 0.07; };
    for (let t = 0; t < tiers; t++) {
      const y0 = standsTop + ((wallTop - standsTop) * t) / tiers;
      const y1 = standsTop + ((wallTop - standsTop) * (t + 1)) / tiers;
      const fill = t % 2 ? "#120a1f" : "#160c26";
      const rim = toHex(mix(t % 2 ? CYAN : tintCol, "#120a1f", 0.45));
      for (let x = 0; x < W; x++) {
        const r = rise(x) * (1 - t / tiers);
        const top = Math.round(y0 - r), bot = Math.round(y1 - rise(x) * (1 - (t + 1) / tiers));
        g.fillStyle = fill;
        g.fillRect(x, top, 1, Math.max(1, bot - top + 1));
        g.fillStyle = rim;
        g.fillRect(x, top, 1, 1);
        // The crowd: a dithered row of heads along each tier.
        if ((x + t) % 2 === 0 && rnd() < 0.8) {
          const hy = top + 2 + Math.round(rnd());
          if (hy < bot) {
            g.fillStyle = rnd() < 0.5 ? "#2e1c47" : "#251639";
            g.fillRect(x, hy, 1, 2);
            if (rnd() < 0.05) crowd.push({ x, y: hy, ph: rnd() * 6.3, sp: 0.4 + rnd() * 1.8 });
          }
        }
      }
    }

    // Floodlight pylons on both sides, standing on the stands.
    pylons = [];
    const pw = Math.max(5, Math.round(W * 0.018));
    [0.07, 0.93].forEach((fx, i) => {
      const x = Math.round(W * fx - pw / 2);
      const top = Math.round(H * 0.17);
      const foot = Math.round(standsTop - rise(x) + H * 0.02);
      pylon(g, x, top, pw, foot - top);
      pylons.push({ x: x + pw / 2, y: top - 2, side: i ? -1 : 1, ph: rnd() * 6.3, sp: 0.25 + rnd() * 0.15 });
    });

    // The barrier: a dark wall with an LED strip on top (the ticker animates).
    g.fillStyle = "#0b0614";
    g.fillRect(0, wallTop, W, wallH);
    g.fillStyle = "#1c1030";
    for (let x = 0; x < W; x += Math.max(12, Math.round(W / 14))) g.fillRect(x, wallTop + 1, 1, wallH - 1);

    // The floor: a perspective grid in the tint, glowing near the wall.
    const fh = H - floor;
    g.fillStyle = "#0a0612";
    g.fillRect(0, floor, W, fh);
    const glow = g.createLinearGradient(0, floor, 0, floor + fh * 0.5);
    glow.addColorStop(0, css(hex(tintCol), 0.22));
    glow.addColorStop(1, css(hex(tintCol), 0));
    g.fillStyle = glow;
    g.fillRect(0, floor, W, fh * 0.5);
    // Grid lines fade into the distance, so the floor stays quiet behind the game.
    const line = mix("#2a1245", tintCol, 0.3);
    const fade = (y) => 0.25 + 0.5 * ((y - floor) / fh);
    const rows = Math.max(6, Math.round(fh / 10));
    for (let i = 1; i <= rows; i++) {
      const y = floor + Math.round(fh * Math.pow(i / rows, 1.8));
      g.fillStyle = css(line, fade(y));
      g.fillRect(0, y, W, 1);
    }
    const vx = W / 2, vy = floor - fh * 0.9;
    const cols = Math.round(W / 22);
    for (let i = -cols; i <= cols; i++) {
      const bx = W / 2 + (i * W) / cols;
      for (let y = floor; y < H; y++) {
        const k = (y - vy) / (H - vy);
        g.fillStyle = css(line, fade(y));
        g.fillRect(Math.round(vx + (bx - vx) * k), y, 1, 1);
      }
    }
    // Neon reflections under the wall.
    for (let i = 0; i < W / 10; i++) {
      const x = Math.round(rnd() * W), len = Math.round(fh * (0.05 + rnd() * 0.12));
      const col = hex(rnd() < 0.5 ? tintCol : CYAN);
      for (let y = 0; y < len; y++) {
        if (BAYER[((floor + y) & 3) * 4 + (x & 3)] > 16 * (1 - y / len) * 0.5) continue;
        g.fillStyle = css(col, 0.35 * (1 - y / len));
        g.fillRect(x, floor + 1 + y, 1, 1);
      }
    }
    dirty = false;
  }

  function dither(g, x0, y0, w, h, rgb) {
    const img = g.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const k = Math.min(1, y / h) * (rgb.length - 1);
      const i = Math.min(rgb.length - 2, Math.floor(k)), f = k - i;
      for (let x = 0; x < w; x++) {
        const c = f * 16 > BAYER[(y & 3) * 4 + (x & 3)] ? rgb[i + 1] : rgb[i];
        const o = (y * w + x) * 4;
        d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      }
    }
    g.putImageData(img, x0, y0);
  }

  function skyline(g, ground, maxH, col, hi, near) {
    let x = Math.round(-6 + rnd() * 6);
    while (x < W) {
      const w = Math.round((6 + rnd() * 14) * (near ? 1 : 0.8));
      const h = Math.round(maxH * (0.35 + rnd() * 0.65));
      const top = ground - h;
      g.fillStyle = col;
      g.fillRect(x, top, w, h);
      g.fillStyle = hi;
      g.fillRect(x, top, 1, h);
      // Roof: setbacks, antennas or a flat top.
      const r = rnd();
      g.fillStyle = col;
      if (r < 0.35) {
        const sw = Math.max(2, Math.round(w * 0.5)), sh = Math.round(3 + rnd() * 6);
        g.fillRect(x + Math.round((w - sw) / 2), top - sh, sw, sh);
        const ah = Math.round(3 + rnd() * 8);
        g.fillRect(x + Math.round(w / 2), top - sh - ah, 1, ah);
        beacons.push({ x: x + Math.round(w / 2), y: top - sh - ah - 1, ph: rnd() * 6.3 });
      } else if (r < 0.55) {
        g.fillRect(x + 1, top - 2, w - 2, 2);
      }
      // Window strips: rows of lit windows.
      const wcol = rnd() < 0.4 ? CYAN : rnd() < 0.5 ? PINK : AMBER;
      for (let wy = top + 3; wy < ground - 2; wy += 3) {
        for (let wx = x + 2; wx < x + w - 1; wx += 2) {
          if (rnd() < 0.72) continue;
          windows.push({ x: wx, y: wy, col: wcol, ph: rnd() * 6.3, sp: 0.2 + rnd() * 1.2, near });
        }
      }
      // Now and then a vertical neon sign down the side.
      if (near && w > 8 && rnd() < 0.3) {
        signs.push({ x: x + w - 3, y: top + 4, h: Math.round(Math.min(h - 8, 10 + rnd() * 18)), col: rnd() < 0.5 ? PINK : CYAN, ph: rnd() * 6.3 });
      }
      x += w + Math.round(rnd() * 5);
    }
  }

  function pylon(g, x, top, w, h) {
    g.fillStyle = "#1c1030";
    g.fillRect(x, top, 1, h);
    g.fillRect(x + w - 1, top, 1, h);
    for (let y = top; y < top + h; y += w) { // lattice
      for (let i = 0; i < w; i++) {
        g.fillRect(x + i, y + i, 1, 1);
        g.fillRect(x + w - 1 - i, y + i, 1, 1);
      }
    }
    // The lamp bank.
    g.fillStyle = "#1a0f2b";
    g.fillRect(x - 2, top - 5, w + 4, 5);
    g.fillStyle = "#fff3d6";
    for (let i = 0; i < w + 2; i += 2) { g.fillRect(x - 1 + i, top - 4, 1, 1); g.fillRect(x - 1 + i, top - 2, 1, 1); }
  }

  function disc(g, cx, cy, r) {
    for (let y = -Math.ceil(r); y <= r; y++) {
      const w = Math.floor(Math.sqrt(Math.max(0, r * r - y * y)));
      g.fillRect(cx - w, cy + y, w * 2 + 1, 1);
    }
  }

  // ------------------------------------------------------------------
  // Animated layer
  // ------------------------------------------------------------------
  function spawnMote(anywhere) {
    const palette = moodName === "gold" ? ["#ffd447", "#fff3b0", "#ffb347"]
      : moodName === "storm" ? [PINK, "#ff7a2f", "#ffd1f0"]
      : [tintCol, CYAN, "#ff8fd2", "#ffd447"];
    return {
      x: rnd() * W, y: anywhere ? H * (0.3 + rnd() * 0.7) : H * (0.85 + rnd() * 0.15),
      vy: -(3 + rnd() * 7) * (moodName === "calm" ? 1 : 1.8), amp: 2 + rnd() * 6, ph: rnd() * 6.3,
      life: 0, max: 5 + rnd() * 8, col: palette[(rnd() * palette.length) | 0], big: rnd() < 0.2,
    };
  }

  function beam(p, s) {
    // A searchlight cone from a pylon's lamps, sweeping the sky.
    const speed = moodName === "calm" ? 1 : 2.2;
    const ang = -Math.PI / 2 + p.side * (0.15 + 0.75 * (0.5 + 0.5 * Math.sin(s * p.sp * speed + p.ph)));
    const len = Math.max(W, H) * 0.9, spread = 0.06;
    const col = hex(moodName === "calm" ? "#d9c6ff" : neonA());
    const grad = ctx.createLinearGradient(p.x, p.y, p.x + Math.cos(ang) * len, p.y + Math.sin(ang) * len);
    grad.addColorStop(0, css(col, moodName === "calm" ? 0.2 : 0.28));
    grad.addColorStop(1, css(col, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + Math.cos(ang - spread) * len, p.y + Math.sin(ang - spread) * len);
    ctx.lineTo(p.x + Math.cos(ang + spread) * len, p.y + Math.sin(ang + spread) * len);
    ctx.closePath();
    ctx.fill();
  }

  function draw(t) {
    if (dirty || !base) paintBase();
    const dt = Math.min(0.1, (t - lastT) / 1000 || 0);
    lastT = t;
    const s = t / 1000;
    ctx.drawImage(base, 0, 0);

    stars.forEach((st) => {
      ctx.fillStyle = `rgba(255,244,255,${(st.b * (0.55 + 0.45 * Math.sin(s * st.sp + st.ph))).toFixed(3)})`;
      ctx.fillRect(st.x, st.y, 1, 1);
    });

    // Searchlights behind everything but the sky.
    if (!reduced) pylons.forEach((p) => beam(p, s));

    windows.forEach((w) => {
      const on = Math.sin(s * w.sp + w.ph) > -0.7;
      ctx.fillStyle = w.col;
      ctx.globalAlpha = (on ? 0.75 : 0.2) * (w.near ? 1 : 0.55);
      ctx.fillRect(w.x, w.y, 1, 1);
    });
    ctx.globalAlpha = 1;

    signs.forEach((sg) => {
      const buzz = Math.sin(s * 23 + sg.ph) > 0.92 && Math.sin(s * 0.7 + sg.ph) > 0.4; // a flicker now and then
      ctx.globalAlpha = buzz ? 0.25 : 0.9;
      ctx.fillStyle = sg.col;
      ctx.fillRect(sg.x, sg.y, 2, sg.h);
      ctx.globalAlpha = buzz ? 0.05 : 0.2;
      ctx.fillRect(sg.x - 1, sg.y - 1, 4, sg.h + 2);
    });
    ctx.globalAlpha = 1;

    beacons.forEach((b) => {
      if (Math.sin(s * 2.2 + b.ph) > 0.6) { ctx.fillStyle = "#ff4d6d"; ctx.fillRect(b.x, b.y, 1, 1); }
    });

    // Crowd: phone lights and camera flashes. Busier during Brawls.
    const busy = moodName === "calm" ? 0.985 : 0.93;
    crowd.forEach((c) => {
      const v = Math.sin(s * c.sp + c.ph);
      if (v > busy) { ctx.fillStyle = "#ffffff"; ctx.fillRect(c.x, c.y - 1, 1, 1); }
      else if (v > 0.6) { ctx.fillStyle = "rgba(214,232,255,.55)"; ctx.fillRect(c.x, c.y - 1, 1, 1); }
    });

    // The wall's LED strip: runes scrolling past in two neon colours.
    const a = hex(neonA()), b = hex(neonB());
    const y0 = L.wallTop, off = Math.floor(s * 14) % 12;
    for (let x = -12; x < W + 12; x += 12) {
      ctx.fillStyle = css(a, 0.9);
      ctx.fillRect(x + off, y0, 7, 1);
      ctx.fillStyle = css(b, 0.85);
      ctx.fillRect(x + off + 8, y0, 3, 1);
    }
    ctx.fillStyle = css(a, 0.25);
    ctx.fillRect(0, y0 + 1, W, 1);
    ctx.fillStyle = css(b, 0.6);
    ctx.fillRect(0, L.floor - 1, W, 1);

    // The duel ring on the floor, pulsing.
    ring(s, a, b);

    // Rising sparks.
    const want = Math.round((W / 12) * (moodName === "calm" ? 1 : 1.6));
    while (motes.length < want) motes.push(spawnMote(motes.length < want / 2));
    for (let i = motes.length - 1; i >= 0; i--) {
      const m = motes[i];
      m.life += dt;
      m.y += m.vy * dt;
      const x = m.x + Math.sin(s * 1.3 + m.ph) * m.amp;
      const k = m.life / m.max;
      if (k >= 1 || m.y < -4) { motes.splice(i, 1); continue; }
      const al = Math.min(1, k * 4, (1 - k) * 3);
      ctx.globalAlpha = al;
      ctx.fillStyle = m.col;
      ctx.fillRect(Math.round(x), Math.round(m.y), 1, 1);
      if (m.big) {
        ctx.globalAlpha = al * 0.35;
        ctx.fillRect(Math.round(x) - 1, Math.round(m.y), 3, 1);
        ctx.fillRect(Math.round(x), Math.round(m.y) - 1, 1, 3);
      }
      ctx.globalAlpha = 1;
    }
    if (motes.length > want + 20) motes.length = want;

    // Storm: neon rain and lightning during Brawls and Combat.
    if (moodName === "storm") {
      const wantRain = Math.round(W / 4);
      while (rain.length < wantRain) rain.push({ x: rnd() * (W + 40), y: rnd() * H, v: 120 + rnd() * 80 });
      ctx.fillStyle = "rgba(150,220,255,.28)";
      rain.forEach((r) => {
        r.y += r.v * dt; r.x -= r.v * dt * 0.25;
        if (r.y > H) { r.y = -6; r.x = rnd() * (W + 40); }
        ctx.fillRect(Math.round(r.x), Math.round(r.y), 1, 3);
      });
      if (t > nextBolt) { nextBolt = t + 1800 + rnd() * 3500; flash(); }
    } else if (rain.length) rain = [];
    if (bolt && t - bolt.at < 180) {
      ctx.strokeStyle = "#ffe3f6";
      ctx.lineWidth = 1;
      ctx.beginPath();
      bolt.pts.forEach(([px, py], i) => (i ? ctx.lineTo(px + 0.5, py + 0.5) : ctx.moveTo(px + 0.5, py + 0.5)));
      ctx.stroke();
    }
    if (flashLevel > 0.01) {
      ctx.fillStyle = `rgba(255,205,245,${(flashLevel * 0.22).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
      flashLevel *= Math.pow(0.02, dt);
    }
  }

  function ring(s, a, b) {
    const fh = H - L.floor;
    const cx = W / 2, cy = L.floor + fh * 0.5;
    const rx = Math.min(W * 0.44, fh * 2.2), ry = fh * 0.3;
    const pulse = reduced ? 0.7 : 0.55 + 0.3 * Math.sin(s * 2.4);
    const steps = Math.round(rx * 4);
    const spin = reduced ? 0 : s * 0.35;
    for (let i = 0; i < steps; i++) {
      const th = (i / steps) * Math.PI * 2;
      const x = Math.round(cx + Math.cos(th) * rx), y = Math.round(cy + Math.sin(th) * ry);
      ctx.fillStyle = css(a, pulse);
      ctx.fillRect(x, y, 1, 1);
      const x2 = Math.round(cx + Math.cos(th) * rx * 0.78), y2 = Math.round(cy + Math.sin(th) * ry * 0.78);
      // Inner ring: rune dashes that turn slowly.
      if (Math.sin(th * 12 + spin * 6) > 0.2) { ctx.fillStyle = css(b, pulse * 0.75); ctx.fillRect(x2, y2, 1, 1); }
    }
    // Soft glow on the floor inside the ring.
    ctx.fillStyle = css(a, 0.05 + pulse * 0.04);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 0.95, ry * 0.95, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  function flash() {
    if (!ctx || reduced) return;
    flashLevel = 1;
    const pts = [];
    let x = W * (0.1 + rnd() * 0.8), y = 0;
    while (y < (L.skyBase || H * 0.45) * 0.9) { pts.push([Math.round(x), Math.round(y)]); x += (rnd() - 0.5) * 14; y += 4 + rnd() * 8; }
    bolt = { at: performance.now(), pts };
  }

  function size() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    S = w > 1500 ? 4 : w > 640 ? 3 : 2;
    const nw = Math.ceil(w / S), nh = Math.ceil(h / S);
    if (nw === W && nh === H) return;
    W = nw; H = nh;
    cv.width = W; cv.height = H;
    ctx = cv.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    motes = [];
    rain = [];
    dirty = true;
  }

  function loop(t) {
    if (!running) return;
    requestAnimationFrame(loop);
    if (document.hidden || t - last < 41) return;
    last = t;
    draw(t);
  }

  let resizeTimer = 0;
  function start(canvas) {
    if (!canvas || running) return;
    cv = canvas;
    size();
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { size(); if (reduced) draw(performance.now()); }, 120);
    });
    if (reduced) { draw(0); return; }
    running = true;
    requestAnimationFrame(loop);
  }

  window.Scene = {
    start,
    tint(color) {
      if (!color || color === tintCol || !/^#[0-9a-f]{6}$/i.test(color)) return;
      tintCol = color;
      dirty = true;
      if (reduced && ctx) draw(performance.now());
    },
    mood(name) {
      if (name === moodName) return;
      moodName = name || "calm";
      motes.forEach((m) => { m.max = Math.min(m.max, m.life + 1.5); });
      if (name === "storm") nextBolt = performance.now() + 400;
      if (reduced && ctx) draw(performance.now());
    },
    flash,
  };
})();
