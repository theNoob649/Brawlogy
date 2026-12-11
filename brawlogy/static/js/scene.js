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
   Scene.flash()         one lightning flash
   Scene.place(name)     "arena" (everywhere) | "lounge" (the room lobby: a cozy
                         backstage lounge with a fireplace and a rainy window) */
(function () {
  "use strict";

  const mqReduced = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  let reduced = mqReduced, noFlash = false; // calm mode and the flash setting (app.js)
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
  let place = "arena";
  let lounge = null;        // the lounge's static layer and what animates on it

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
    if (place === "lounge") { drawLounge(t); return; }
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

  // ------------------------------------------------------------------
  // The lounge: the room lobby's backdrop. A warm backstage room under the
  // arena: plum wallpaper, a stone fireplace, string lights, a reading lamp,
  // a rug on wooden boards, and a tall window onto the rainy neon city.
  // ------------------------------------------------------------------
  const WARM = ["#ffd447", "#ffb347", "#ff8fd2", "#fff3d6", "#8fe9ff"];
  function paintLounge() {
    seed = 11;
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d");
    const portrait = H > W * 1.3;
    const floorY = Math.round(H * (portrait ? 0.8 : 0.74));
    const fh = H - floorY;
    const Lg = { floorY, bulbs: [], cityLights: [], candles: [] };

    // Wallpaper: warm plum, darker up top, with a faint diamond print.
    dither(g, 0, 0, W, floorY, ["#1c0e20", "#27132c", "#331b37", "#40223f", "#4d2a45"].map(hex));
    for (let y = 4; y < floorY; y += 10) {
      for (let x = (y / 10) % 2 ? 4 : 0; x < W; x += 8) {
        g.fillStyle = "rgba(255,190,150,.07)";
        g.fillRect(x, y, 1, 1);
        g.fillStyle = "rgba(255,190,150,.035)";
        g.fillRect(x - 1, y + 1, 3, 1);
        g.fillRect(x, y + 2, 1, 1);
      }
    }
    // Wainscot: wooden panelling along the lower wall.
    const wainH = Math.max(8, Math.round(H * 0.11));
    const wainY = floorY - wainH;
    g.fillStyle = "#2c1912"; g.fillRect(0, wainY, W, wainH);
    g.fillStyle = "#5a3424"; g.fillRect(0, wainY, W, 2);
    g.fillStyle = "#7d4c33"; g.fillRect(0, wainY, W, 1);
    const panelW = Math.max(18, Math.round(W / 11));
    for (let x = 3; x < W - 6; x += panelW) {
      g.fillStyle = "#24140e"; g.fillRect(x, wainY + 4, panelW - 6, wainH - 7);
      g.fillStyle = "#3b2318"; g.fillRect(x, wainY + 4, panelW - 6, 1); g.fillRect(x, wainY + 4, 1, wainH - 7);
    }
    g.fillStyle = "#1a0d08"; g.fillRect(0, floorY - 2, W, 2);

    // Floor: warm boards, the seams closer together toward the wall.
    g.fillStyle = "#35200f"; g.fillRect(0, floorY, W, fh);
    const rows = Math.max(5, Math.round(fh / 7));
    let prev = floorY;
    for (let i = 1; i <= rows; i++) {
      const y = floorY + Math.round(fh * Math.pow(i / rows, 1.5));
      g.fillStyle = "#1c0f08"; g.fillRect(0, y, W, 1);
      g.fillStyle = "#3a2013"; g.fillRect(0, prev + 1, W, 1);
      // board ends, staggered
      const step = 26 + i * 6;
      for (let x = Math.round(rnd() * step); x < W; x += step + Math.round(rnd() * 14)) {
        g.fillStyle = "#1c0f08"; g.fillRect(x, prev + 1, 1, y - prev - 1);
      }
      prev = y;
    }
    // Light falling on the boards in front of the fireplace and the lamp.
    // (The flicker animates; this is the steady part.)

    // A round rug in the middle of the room.
    const rcx = Math.round(W / 2), rcy = Math.round(floorY + fh * 0.56);
    const rx = Math.round(Math.min(W * 0.34, fh * 3)), ry = Math.max(4, Math.round(fh * 0.3));
    const rings = [["#3a0f2a", 1], ["#c4902a", 0.95], ["#6a1f48", 0.9], ["#8a2c5c", 0.72], ["#c4902a", 0.66], ["#5a1a3e", 0.6], ["#7a2a52", 0.4]];
    rings.forEach(([col, k]) => { g.fillStyle = col; ellipse(g, rcx, rcy, rx * k, ry * k); });
    for (let i = 0; i < 28; i++) { // little gold diamonds round the border
      const th = (i / 28) * Math.PI * 2;
      const x = Math.round(rcx + Math.cos(th) * rx * 0.81), y = Math.round(rcy + Math.sin(th) * ry * 0.81);
      g.fillStyle = "#e8b84a"; g.fillRect(x, y, 1, 1);
    }

    // String lights swagged across the top of the wall.
    const swags = portrait ? 2 : 4;
    const top = Math.round(H * 0.06);
    for (let i = 0; i < swags; i++) {
      const x0 = (W * i) / swags, x1 = (W * (i + 1)) / swags, sag = H * 0.05;
      for (let x = Math.floor(x0); x < x1; x++) {
        const k = (x - x0) / (x1 - x0);
        const y = Math.round(top + Math.sin(k * Math.PI) * sag);
        g.fillStyle = "#120a10"; g.fillRect(x, y, 1, 1);
        if ((x - Math.floor(x0)) % 7 === 3) Lg.bulbs.push({ x, y: y + 1, col: WARM[(rnd() * WARM.length) | 0], ph: rnd() * 6.3, sp: 0.6 + rnd() * 1.4 });
      }
    }

    // The fireplace (left), stone with a wooden mantel.
    const fw = Math.max(30, Math.round(W * (portrait ? 0.34 : 0.17)));
    const fhh = Math.max(34, Math.round(H * (portrait ? 0.2 : 0.3)));
    const fx = Math.round(W * 0.03), fy = floorY - fhh;
    g.fillStyle = "#3e313a"; g.fillRect(fx, fy, fw, fhh);
    for (let y = fy, r = 0; y < floorY; y += 4, r++) { // stone courses
      g.fillStyle = "#2a2029"; g.fillRect(fx, y, fw, 1);
      for (let x = fx + (r % 2 ? 3 : 0); x < fx + fw; x += 7) {
        g.fillStyle = "#2a2029"; g.fillRect(x, y, 1, 4);
        g.fillStyle = rnd() < 0.5 ? "#4a3c46" : "#463842"; g.fillRect(x + 1, y + 1, 5, 2);
      }
    }
    // the firebox: an arched opening
    const bw = Math.round(fw * 0.58), bh = Math.round(fhh * 0.5);
    const bx = fx + Math.round((fw - bw) / 2), by = floorY - bh;
    g.fillStyle = "#0e0604";
    g.fillRect(bx, by + 3, bw, bh - 3);
    g.fillRect(bx + 2, by + 1, bw - 4, 2);
    g.fillRect(bx + 4, by, bw - 8, 1);
    g.fillStyle = "#1c0d08"; g.fillRect(bx, floorY - 3, bw, 3); // grate
    g.fillStyle = "#3a1d10";
    g.fillRect(bx + 3, floorY - 5, bw - 6, 2); // logs
    g.fillStyle = "#5a2e18"; g.fillRect(bx + 5, floorY - 6, bw - 12, 1);
    Lg.fire = { x: bx + 2, y: by + 2, w: bw - 4, h: bh - 7, cx: bx + bw / 2, cy: floorY - 6 };
    // the mantel and what's on it
    const my = fy - 3;
    g.fillStyle = "#5a3424"; g.fillRect(fx - 3, my, fw + 6, 3);
    g.fillStyle = "#7d4c33"; g.fillRect(fx - 3, my, fw + 6, 1);
    g.fillStyle = "#2c1912"; g.fillRect(fx - 3, my + 3, fw + 6, 1);
    // a gold trophy cup
    const tx = fx + Math.round(fw * 0.42);
    g.fillStyle = "#c4902a"; g.fillRect(tx - 1, my - 2, 5, 2); g.fillRect(tx, my - 4, 3, 2);
    g.fillStyle = "#ffd447"; g.fillRect(tx - 2, my - 9, 7, 5); g.fillRect(tx - 3, my - 9, 1, 3); g.fillRect(tx + 5, my - 9, 1, 3);
    g.fillStyle = "#fff3b0"; g.fillRect(tx - 1, my - 8, 1, 3);
    // two candles
    [fx + 4, fx + fw - 7].forEach((cx2, i) => {
      const ch = 5 + i * 2;
      g.fillStyle = "#efe2c8"; g.fillRect(cx2, my - ch, 2, ch);
      g.fillStyle = "#c9b898"; g.fillRect(cx2 + 1, my - ch, 1, ch);
      Lg.candles.push({ x: cx2, y: my - ch - 1, ph: rnd() * 6.3 });
    });
    // a little stack of spellbooks
    const sx = fx + Math.round(fw * 0.68);
    [["#6a2bbf", 6], ["#2f7a3d", 7], ["#a8243f", 5]].forEach(([col, w], i) => {
      g.fillStyle = col; g.fillRect(sx, my - 2 * (i + 1), w, 2);
      g.fillStyle = "#e8d9b0"; g.fillRect(sx + w - 1, my - 2 * (i + 1), 1, 2);
    });
    // a framed picture above: the arena's duel ring
    const pw2 = Math.round(fw * 0.5), ph2 = Math.round(pw2 * 0.62);
    const px2 = fx + Math.round((fw - pw2) / 2), py2 = my - 14 - ph2;
    if (py2 > top + 12) {
      g.fillStyle = "#c4902a"; g.fillRect(px2 - 2, py2 - 2, pw2 + 4, ph2 + 4);
      g.fillStyle = "#7a5410"; g.fillRect(px2 - 1, py2 - 1, pw2 + 2, ph2 + 2);
      dither(g, px2, py2, pw2, ph2, ["#0c0716", "#1a0e2e", "#3a1a55"].map(hex));
      g.fillStyle = "#ff3eb5";
      ellipse(g, px2 + pw2 / 2, py2 + ph2 * 0.72, pw2 * 0.36, ph2 * 0.16, true);
      g.fillStyle = "#2de2ff"; g.fillRect(px2 + 2, py2 + Math.round(ph2 * 0.5), pw2 - 4, 1);
    }

    // The window (right): rain on the glass, the neon city outside.
    const ww = Math.max(34, Math.round(W * (portrait ? 0.4 : 0.17)));
    const wh = Math.round((portrait ? H * 0.3 : H * 0.44));
    const wx = W - Math.round(W * 0.05) - ww, wy = Math.round(H * (portrait ? 0.14 : 0.13));
    dither(g, wx, wy, ww, wh, ["#07040d", "#120a20", "#26123f", toHex(mix("#3a1a55", tintCol, 0.35))].map(hex));
    // the city in the window
    let bxx = wx - 2;
    while (bxx < wx + ww) {
      const bw2 = 4 + Math.round(rnd() * 7), bh2 = Math.round(wh * (0.25 + rnd() * 0.5));
      const btop = wy + wh - bh2;
      g.fillStyle = rnd() < 0.5 ? "#140b22" : "#1b0f2c";
      g.fillRect(Math.max(wx, bxx), btop, Math.min(bw2, wx + ww - Math.max(wx, bxx)), bh2);
      const wcol = rnd() < 0.4 ? CYAN : rnd() < 0.5 ? PINK : AMBER;
      for (let yy = btop + 2; yy < wy + wh - 1; yy += 3) {
        for (let xx = bxx + 1; xx < bxx + bw2 - 1; xx += 2) {
          if (xx < wx || xx >= wx + ww || rnd() < 0.7) continue;
          Lg.cityLights.push({ x: xx, y: yy, col: wcol, ph: rnd() * 6.3, sp: 0.2 + rnd() });
        }
      }
      bxx += bw2 + Math.round(rnd() * 2);
    }
    Lg.win = { x: wx, y: wy, w: ww, h: wh };
    // frame, mullions and sill
    g.fillStyle = "#4a2a1c";
    g.fillRect(wx - 3, wy - 3, ww + 6, 3); g.fillRect(wx - 3, wy + wh, ww + 6, 3);
    g.fillRect(wx - 3, wy, 3, wh); g.fillRect(wx + ww, wy, 3, wh);
    g.fillRect(wx + Math.round(ww / 2) - 1, wy, 2, wh);
    g.fillRect(wx, wy + Math.round(wh * 0.45), ww, 2);
    g.fillStyle = "#6e4029"; g.fillRect(wx - 3, wy - 3, ww + 6, 1);
    g.fillStyle = "#7d4c33"; g.fillRect(wx - 6, wy + wh + 3, ww + 12, 2);
    g.fillStyle = "#2c1912"; g.fillRect(wx - 6, wy + wh + 5, ww + 12, 1);
    // curtains, tied back
    const cw = Math.max(5, Math.round(ww * 0.16));
    [[wx - 3 - cw, 1], [wx + ww + 3, -1]].forEach(([cx3, dir]) => {
      for (let y = wy - 6; y < wy + wh + 10; y++) {
        const tie = wy + wh * 0.62;
        const pinch = y > tie - 3 && y < tie + 3 ? 2 : 0;
        const w3 = cw - pinch + (y > tie ? Math.round((y - tie) / 6) : 0);
        const x3 = dir > 0 ? cx3 + cw - w3 : cx3;
        g.fillStyle = "#5a1530"; g.fillRect(x3, y, w3, 1);
        g.fillStyle = "#7a2244"; g.fillRect(x3 + (dir > 0 ? 1 : w3 - 2), y, 1, 1);
        g.fillStyle = "#3a0c20"; g.fillRect(x3 + Math.round(w3 / 2), y, 1, 1);
      }
      g.fillStyle = "#c4902a"; g.fillRect(cx3, Math.round(wy + wh * 0.62), cw, 1);
    });
    g.fillStyle = "#2c1912"; g.fillRect(wx - cw - 8, wy - 8, ww + cw * 2 + 16, 2); // rod
    g.fillStyle = "#c4902a"; g.fillRect(wx - cw - 9, wy - 9, 3, 4); g.fillRect(wx + ww + cw + 6, wy - 9, 3, 4);

    // A reading lamp and a potted plant on the floor by the window.
    const lx = Math.round(wx - (portrait ? -ww * 0.15 : W * 0.06));
    const lampTop = Math.round(floorY - fh * 0.1 - H * (portrait ? 0.16 : 0.27));
    if (!portrait) {
      g.fillStyle = "#2a1a12"; g.fillRect(lx, lampTop + 6, 1, floorY + 3 - lampTop - 6);
      g.fillStyle = "#1a0f0a"; g.fillRect(lx - 4, floorY + 2, 9, 2);
      for (let i = 0; i < 7; i++) { g.fillStyle = i < 2 ? "#f6c46a" : "#e0a040"; g.fillRect(lx - 3 - Math.floor(i / 2), lampTop + i, 7 + Math.floor(i / 2) * 2, 1); }
      g.fillStyle = "#fff3d6"; g.fillRect(lx - 5, lampTop + 6, 11, 1);
      Lg.lamp = { x: lx, y: lampTop + 7 };
    }
    const plx = portrait ? Math.round(W * 0.82) : Math.round(W * 0.965), ply = floorY + 3;
    g.fillStyle = "#a0522d"; g.fillRect(plx - 4, ply - 6, 9, 6); g.fillStyle = "#c46a3a"; g.fillRect(plx - 5, ply - 7, 11, 2);
    const leaves = [[0, -18], [-5, -15], [5, -14], [-8, -10], [8, -11], [-3, -12], [3, -16]];
    leaves.forEach(([dx, dy]) => {
      g.fillStyle = "#1f5a2a"; g.fillRect(plx, ply - 7 + Math.round(dy / 3), 1, -Math.round(dy / 3) + 1);
      g.fillStyle = "#2f7a3d"; g.fillRect(plx + dx - 1, ply + dy, 3, 2);
      g.fillStyle = "#4fa85a"; g.fillRect(plx + dx, ply + dy, 1, 1);
    });

    // A wingback armchair by the fire, angled toward it.
    if (!portrait) {
      const ax = fx + fw + Math.round(W * 0.03), ay = floorY + 2;
      const C1 = "#5c1f44", C2 = "#7a2e5a", C3 = "#3e1230", C4 = "#8e3c6a";
      // back, with rounded shoulders and wings
      g.fillStyle = C1; g.fillRect(ax + 3, ay - 30, 18, 20); g.fillRect(ax + 4, ay - 31, 16, 1); g.fillRect(ax + 6, ay - 32, 12, 1);
      g.fillStyle = C2; g.fillRect(ax + 5, ay - 30, 1, 18); g.fillRect(ax + 6, ay - 31, 12, 1);
      g.fillStyle = C3; g.fillRect(ax + 19, ay - 29, 1, 17);
      for (let i = 0; i < 6; i++) { g.fillStyle = C3; g.fillRect(ax + 9 + (i % 3) * 3, ay - 26 + Math.floor(i / 3) * 6, 1, 1); } // buttons
      g.fillStyle = C1; g.fillRect(ax, ay - 26, 4, 10); g.fillRect(ax + 20, ay - 26, 4, 10); // wings
      g.fillStyle = C2; g.fillRect(ax, ay - 26, 1, 10);
      // seat cushion and rolled arms
      g.fillStyle = C2; g.fillRect(ax + 3, ay - 13, 18, 4);
      g.fillStyle = C4; g.fillRect(ax + 3, ay - 13, 18, 1);
      g.fillStyle = C1; g.fillRect(ax - 1, ay - 16, 5, 10); g.fillRect(ax + 20, ay - 16, 5, 10);
      g.fillStyle = C4; g.fillRect(ax - 1, ay - 16, 5, 2); g.fillRect(ax + 20, ay - 16, 5, 2);
      g.fillStyle = C3; g.fillRect(ax - 1, ay - 9, 26, 3);
      // skirt and legs
      g.fillStyle = "#2a0c20"; g.fillRect(ax, ay - 6, 24, 2);
      g.fillStyle = "#1a0d08"; g.fillRect(ax + 1, ay - 4, 2, 4); g.fillRect(ax + 21, ay - 4, 2, 4);
      // a knitted throw over one arm
      g.fillStyle = "#c4902a"; g.fillRect(ax + 19, ay - 17, 6, 7);
      g.fillStyle = "#e8b84a"; for (let y = ay - 17; y < ay - 10; y += 2) g.fillRect(ax + 19, y, 6, 1);
    }

    // Warm vignette from the corners.
    const vg = g.createRadialGradient(W / 2, H * 0.55, Math.min(W, H) * 0.2, W / 2, H * 0.55, Math.max(W, H) * 0.75);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(8,3,6,.4)");
    g.fillStyle = vg;
    g.fillRect(0, 0, W, H);

    Lg.base = c;
    Lg.motes = [];
    Lg.drops = [];
    lounge = Lg;
  }

  function ellipse(g, cx, cy, rx, ry, outline) {
    for (let y = -Math.ceil(ry); y <= ry; y++) {
      const w = Math.floor(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry))));
      if (outline) { g.fillRect(Math.round(cx - w), Math.round(cy + y), 1, 1); g.fillRect(Math.round(cx + w), Math.round(cy + y), 1, 1); }
      else g.fillRect(Math.round(cx - w), Math.round(cy + y), w * 2 + 1, 1);
    }
  }

  function drawLounge(t) {
    if (dirty || !lounge) { paintLounge(); dirty = false; }
    const Lg = lounge;
    const dt = Math.min(0.1, (t - lastT) / 1000 || 0);
    lastT = t;
    const s = t / 1000;
    ctx.drawImage(Lg.base, 0, 0);
    const flick = reduced ? 0.8 : 0.72 + 0.18 * Math.sin(s * 9.1) * Math.sin(s * 3.7 + 1) + 0.1 * Math.sin(s * 17.3);

    // Firelight on the room.
    const F = Lg.fire;
    const glow = ctx.createRadialGradient(F.cx, F.cy, 2, F.cx, F.cy, Math.max(W, H) * 0.42);
    glow.addColorStop(0, `rgba(255,150,60,${(0.42 * flick).toFixed(3)})`);
    glow.addColorStop(0.4, `rgba(255,110,40,${(0.14 * flick).toFixed(3)})`);
    glow.addColorStop(1, "rgba(255,110,40,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    // The lamp's warm pool on the floor, and a halo round its shade.
    if (Lg.lamp) {
      ctx.globalCompositeOperation = "lighter";
      const fy = Lg.floorY + (H - Lg.floorY) * 0.22;
      const pool = ctx.createRadialGradient(Lg.lamp.x, fy, 2, Lg.lamp.x, fy, H * 0.28);
      pool.addColorStop(0, "rgba(120,70,20,.38)");
      pool.addColorStop(1, "rgba(120,70,20,0)");
      ctx.fillStyle = pool;
      ctx.fillRect(Lg.lamp.x - H * 0.3, Lg.floorY - H * 0.3, H * 0.6, H * 0.6);
      const halo = ctx.createRadialGradient(Lg.lamp.x, Lg.lamp.y - 3, 1, Lg.lamp.x, Lg.lamp.y - 3, H * 0.16);
      halo.addColorStop(0, "rgba(140,90,30,.45)");
      halo.addColorStop(1, "rgba(140,90,30,0)");
      ctx.fillStyle = halo;
      ctx.fillRect(Lg.lamp.x - H * 0.17, Lg.lamp.y - H * 0.17, H * 0.34, H * 0.34);
      ctx.globalCompositeOperation = "source-over";
    }

    // The fire itself: columns of flame that lick up and down.
    const cols = ["#7a1a08", "#c43a10", "#ff7a2f", "#ffb347", "#ffe08a"];
    for (let x = 0; x < F.w; x++) {
      const k = 1 - Math.abs(x - F.w / 2) / (F.w / 2);
      const n = reduced ? 0.6 : 0.5 + 0.5 * Math.sin(s * (6 + (x % 5)) + x * 1.7) * Math.sin(s * 2.3 + x);
      const h = Math.max(1, Math.round(F.h * (0.25 + 0.75 * k) * (0.55 + 0.45 * n)));
      for (let y = 0; y < h; y++) {
        const ci = Math.min(4, Math.floor(((h - y) / h) * 4 + k * 1.2));
        ctx.fillStyle = cols[ci];
        ctx.fillRect(F.x + x, F.y + F.h - y, 1, 1);
      }
    }
    // Candle flames.
    Lg.candles.forEach((c) => {
      const up = reduced ? 0 : Math.sin(s * 8 + c.ph) > 0.5 ? 1 : 0;
      ctx.fillStyle = "#ffb347"; ctx.fillRect(c.x, c.y - up, 2, 2);
      ctx.fillStyle = "#fff3b0"; ctx.fillRect(c.x, c.y - 1 - up, 1, 1);
      ctx.fillStyle = "rgba(255,200,120,.18)"; ctx.fillRect(c.x - 2, c.y - 4, 6, 6);
    });

    // String lights: each bulb glows and dims at its own pace.
    Lg.bulbs.forEach((b) => {
      const v = reduced ? 0.8 : 0.55 + 0.45 * Math.sin(s * b.sp + b.ph);
      ctx.globalAlpha = 0.25 * v;
      ctx.fillStyle = b.col;
      ctx.fillRect(b.x - 2, b.y - 1, 5, 4);
      ctx.globalAlpha = 0.6 + 0.4 * v;
      ctx.fillRect(b.x, b.y, 1, 2);
    });
    ctx.globalAlpha = 1;

    // The city through the window, and rain running down the glass.
    const Wn = Lg.win;
    Lg.cityLights.forEach((w) => {
      ctx.fillStyle = w.col;
      ctx.globalAlpha = Math.sin(s * w.sp + w.ph) > -0.6 ? 0.8 : 0.2;
      ctx.fillRect(w.x, w.y, 1, 1);
    });
    ctx.globalAlpha = 1;
    if (!reduced) {
      while (Lg.drops.length < Wn.w / 2) Lg.drops.push({ x: Wn.x + rnd() * Wn.w, y: Wn.y + rnd() * Wn.h, v: 10 + rnd() * 30, len: 2 + Math.round(rnd() * 3) });
      ctx.fillStyle = "rgba(190,220,255,.35)";
      Lg.drops.forEach((d) => {
        d.y += d.v * dt;
        if (d.y > Wn.y + Wn.h) { d.y = Wn.y - d.len; d.x = Wn.x + rnd() * Wn.w; }
        const y0 = Math.max(Wn.y, Math.round(d.y)), y1 = Math.min(Wn.y + Wn.h, Math.round(d.y) + d.len);
        if (y1 > y0) ctx.fillRect(Math.round(d.x), y0, 1, y1 - y0);
      });
    }

    // Embers and warm dust drifting in the air.
    const want = reduced ? 0 : Math.round(W / 16);
    while (Lg.motes.length < want) {
      const fromFire = rnd() < 0.4;
      Lg.motes.push({
        x: fromFire ? F.cx + (rnd() - 0.5) * F.w : rnd() * W, y: fromFire ? F.y + F.h * 0.4 : H * (0.2 + rnd() * 0.7),
        vy: fromFire ? -(6 + rnd() * 10) : -(1 + rnd() * 3), amp: 1 + rnd() * 4, ph: rnd() * 6.3,
        life: 0, max: fromFire ? 2 + rnd() * 3 : 6 + rnd() * 8, col: fromFire ? (rnd() < 0.5 ? "#ffb347" : "#ff7a2f") : "#ffe6c0",
      });
    }
    for (let i = Lg.motes.length - 1; i >= 0; i--) {
      const m = Lg.motes[i];
      m.life += dt;
      m.y += m.vy * dt;
      const k = m.life / m.max;
      if (k >= 1) { Lg.motes.splice(i, 1); continue; }
      ctx.globalAlpha = Math.min(1, k * 4, (1 - k) * 3) * 0.8;
      ctx.fillStyle = m.col;
      ctx.fillRect(Math.round(m.x + Math.sin(s + m.ph) * m.amp), Math.round(m.y), 1, 1);
    }
    ctx.globalAlpha = 1;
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
    if (!ctx || reduced || noFlash) return;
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
    // Calm: the backdrop holds still (one frame, redrawn on changes).
    setCalm(on) {
      reduced = mqReduced || !!on;
      if (!cv) return;
      if (reduced && running) { running = false; draw(performance.now()); }
      else if (!reduced && !running) { running = true; requestAnimationFrame(loop); }
    },
    setFlash(on) { noFlash = !on; },
    place(name) {
      const next = name === "lounge" ? "lounge" : "arena";
      if (next === place) return;
      place = next;
      dirty = true;
      if (ctx) draw(performance.now());
    },
  };
})();
