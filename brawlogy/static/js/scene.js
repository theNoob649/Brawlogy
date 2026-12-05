/* Brawlogy backdrop: a pixel-art night over a wizard town, drawn in code.
   The sky, moon, mountains and towers render once (again on resize or a
   tint change). Stars, window lights, clouds, drifting sparks, shooting
   stars and storm lightning animate on top at about 24fps.

   Scene.start(canvas)   begin drawing
   Scene.tint(color)     tint the horizon glow and sparks (pack colour)
   Scene.mood(name)      "calm" | "storm" (Brawls) | "gold" (winners)
   Scene.flash()         one lightning flash */
(function () {
  "use strict";

  const reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  let cv = null, ctx = null, W = 0, H = 0, S = 3;
  let base = null;
  let stars = [], windows = [], motes = [], clouds = [];
  let shooting = null, nextShoot = 0, bolt = null, nextBolt = 0;
  let tintCol = "#B23CFF", moodName = "calm", flashLevel = 0;
  let last = 0, lastT = 0, running = false, dirty = true;

  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const hex = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const mix = (a, b, k) => { const A = hex(a), B = hex(b); return A.map((v, i) => Math.round(v + (B[i] - v) * k)); };
  const css = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a == null ? 1 : a})`;
  const toHex = (rgb) => "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");

  // ------------------------------------------------------------------
  // Static layer
  // ------------------------------------------------------------------
  function paintBase() {
    seed = 7;
    base = document.createElement("canvas");
    base.width = W;
    base.height = H;
    const g = base.getContext("2d");
    const horizon = Math.round(H * 0.8);

    // Sky: dithered bands from near-black to a tinted violet horizon.
    const sky = ["#0b0614", "#120a20", "#1a0e2e", "#24123d", "#30184c", toHex(mix("#3e1f5e", tintCol, 0.2))];
    const rgb = sky.map(hex);
    const img = g.createImageData(W, H);
    const d = img.data;
    for (let y = 0; y < H; y++) {
      const k = Math.min(1, y / horizon) * (rgb.length - 1);
      const i = Math.min(rgb.length - 2, Math.floor(k)), f = k - i;
      for (let x = 0; x < W; x++) {
        const c = f * 16 > BAYER[(y & 3) * 4 + (x & 3)] ? rgb[i + 1] : rgb[i];
        const o = (y * W + x) * 4;
        d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);

    // Moon: a crescent with a stepped halo.
    const mr = Math.max(7, Math.min(24, Math.round(H * 0.065)));
    const mx = Math.round(W * 0.82), my = Math.round(H * 0.17) + mr;
    [[2.6, 0.06], [2.0, 0.08], [1.5, 0.1]].forEach(([k, a]) => {
      g.fillStyle = css(mix("#b98cff", tintCol, 0.3), a);
      disc(g, mx, my, mr * k);
    });
    for (let y = -mr; y <= mr; y++) {
      for (let x = -mr; x <= mr; x++) {
        if (x * x + y * y > mr * mr) continue;
        const cx = x - mr * 0.45, cy = y + mr * 0.25;
        if (cx * cx + cy * cy < mr * mr * 0.8) continue; // bitten out: crescent
        g.fillStyle = (x + y) < -mr * 0.6 ? "#fffaf0" : (x * 3 + y * 5) % 7 === 0 ? "#d9c6f2" : "#f1e6ff";
        g.fillRect(mx + x, my + y, 1, 1);
      }
    }

    // Far mountains with a moonlit rim.
    const farCol = toHex(mix("#2a1545", tintCol, 0.1));
    ridge(g, horizon - H * 0.16, H * 0.07, [0.013, 0.031, 0.07], farCol, "#43266a");
    // Mist over the mountain feet.
    const fog = g.createLinearGradient(0, horizon - H * 0.1, 0, horizon + H * 0.04);
    fog.addColorStop(0, css(hex(tintCol), 0));
    fog.addColorStop(1, css(hex(tintCol), 0.11));
    g.fillStyle = fog;
    g.fillRect(0, horizon - H * 0.1, W, H * 0.14);

    // The wizard town: towers and walls along the horizon.
    windows = [];
    const town = "#190d29", townHi = "#2b1742";
    const ground = horizon + 2;
    let x = Math.round(-4 + rnd() * 6);
    while (x < W) {
      const w = 5 + Math.round(rnd() * 8);
      const tall = H * (0.07 + rnd() * 0.17) * (Math.abs(x + w / 2 - W / 2) < W * 0.18 ? 0.6 : 1);
      tower(g, x, ground, w, Math.round(tall), town, townHi);
      const gap = 4 + Math.round(rnd() * 22);
      if (rnd() < 0.7) wall(g, x + w, ground, gap, Math.round(4 + rnd() * 6), town);
      x += w + gap;
    }

    // Near hills, pines and the ground.
    ridge(g, H * 0.86, H * 0.025, [0.02, 0.05], "#120920", null);
    for (let i = 0; i < W / 9; i++) pine(g, Math.round(rnd() * W), Math.round(H * 0.87 + rnd() * H * 0.04), 3 + Math.round(rnd() * 5), "#0e0719");
    g.fillStyle = "#0b0614";
    g.fillRect(0, Math.round(H * 0.93), W, H);

    // Stars (animated, but placed here so they stay put).
    stars = [];
    const n = Math.round((W * H) / 900);
    for (let i = 0; i < n; i++) {
      const sx = Math.round(rnd() * W), sy = Math.round(rnd() * horizon * 0.8);
      if (Math.hypot(sx - mx, sy - my) < mr * 2.6) continue;
      stars.push({ x: sx, y: sy, b: 0.25 + rnd() * 0.75, sp: 0.6 + rnd() * 2.2, ph: rnd() * 6.3, big: rnd() < 0.08 });
    }

    // Clouds drifting across the moon's height.
    clouds = [];
    for (let i = 0; i < 4; i++) clouds.push(cloud(rnd() * W, H * (0.12 + rnd() * 0.35), 18 + rnd() * 30));
    dirty = false;
  }

  function disc(g, cx, cy, r) {
    for (let y = -Math.ceil(r); y <= r; y++) {
      const w = Math.floor(Math.sqrt(Math.max(0, r * r - y * y)));
      g.fillRect(cx - w, cy + y, w * 2 + 1, 1);
    }
  }
  function ridge(g, baseY, amp, freqs, col, rim) {
    const ph = freqs.map(() => rnd() * 6.3);
    let prev = null;
    for (let x = 0; x < W; x++) {
      let h = 0;
      freqs.forEach((f, i) => { h += Math.sin(x * f + ph[i]) / (i + 1); });
      const y = Math.round(baseY - amp * h);
      g.fillStyle = col;
      g.fillRect(x, y, 1, H - y);
      if (rim && prev != null && y <= prev) { g.fillStyle = rim; g.fillRect(x, y, 1, 1); }
      prev = y;
    }
  }
  function tower(g, x, ground, w, h, col, hi) {
    const top = ground - h;
    g.fillStyle = col;
    g.fillRect(x, top, w, h);
    g.fillStyle = hi;
    g.fillRect(x + w - 1, top, 1, h); // moonlit edge
    const style = rnd();
    if (style < 0.6) {
      // pointed roof with a spire
      const rh = Math.round(w * (1 + rnd() * 0.8));
      for (let i = 0; i < rh; i++) {
        const half = Math.max(0, Math.round(((rh - i) / rh) * (w / 2 + 1)));
        g.fillStyle = col;
        g.fillRect(Math.round(x + w / 2 - half), top - i, half * 2, 1);
      }
      g.fillRect(Math.round(x + w / 2) - 1, top - rh - 3, 1, 3);
      if (rnd() < 0.5) { g.fillStyle = "#ff3eb5"; g.fillRect(Math.round(x + w / 2), top - rh - 3, 2, 1); }
    } else {
      // battlements
      g.fillStyle = col;
      g.fillRect(x - 1, top - 1, w + 2, 2);
      for (let i = -1; i < w + 1; i += 2) g.fillRect(x + i, top - 3, 1, 2);
    }
    // windows
    const rows = Math.max(1, Math.floor(h / 7));
    for (let r = 0; r < rows; r++) {
      if (rnd() < 0.45) continue;
      const wx = x + 1 + Math.round(rnd() * Math.max(0, w - 3)), wy = top + 3 + r * 7;
      const magic = rnd() < 0.25;
      windows.push({ x: wx, y: wy, col: magic ? "#ff6ad5" : rnd() < 0.5 ? "#ffd447" : "#ffb347", ph: rnd() * 6.3, sp: 0.5 + rnd() * 2 });
    }
  }
  function wall(g, x, ground, w, h, col) {
    g.fillStyle = col;
    g.fillRect(x, ground - h, w, h);
    for (let i = 0; i < w; i += 2) g.fillRect(x + i, ground - h - 1, 1, 1);
  }
  function pine(g, x, y, h, col) {
    g.fillStyle = col;
    for (let i = 0; i < h; i++) {
      const half = Math.floor((i + 1) / 2) + (i % 3 === 2 ? 1 : 0);
      g.fillRect(x - half, y - h + i, half * 2 + 1, 1);
    }
    g.fillRect(x, y, 1, 2);
  }
  function cloud(x, y, w) {
    const c = document.createElement("canvas");
    const h = Math.round(w / 3.2);
    c.width = Math.round(w);
    c.height = h + 2;
    const g = c.getContext("2d");
    g.fillStyle = "#2c1844";
    const puffs = 3 + Math.round(rnd() * 3);
    for (let i = 0; i < puffs; i++) disc(g, Math.round(w * (0.15 + 0.7 * (i / (puffs - 1 || 1)))), Math.round(h * 0.6), h * (0.35 + rnd() * 0.3));
    g.fillRect(Math.round(w * 0.1), Math.round(h * 0.6), Math.round(w * 0.8), Math.round(h * 0.4));
    return { c, x, y, sp: 0.6 + rnd() * 1.4 };
  }

  // ------------------------------------------------------------------
  // Animated layer
  // ------------------------------------------------------------------
  function spawnMote(anywhere) {
    const palette = moodName === "gold" ? ["#ffd447", "#fff3b0", "#ffb347"]
      : moodName === "storm" ? ["#ff3eb5", "#ff7a2f", "#ffd1f0"]
      : [tintCol, "#b98cff", "#ff8fd2", "#ffd447"];
    return {
      x: rnd() * W, y: anywhere ? H * (0.3 + rnd() * 0.7) : H * (0.85 + rnd() * 0.15),
      vy: -(3 + rnd() * 7) * (moodName === "calm" ? 1 : 1.8), amp: 2 + rnd() * 6, ph: rnd() * 6.3,
      life: 0, max: 5 + rnd() * 8, col: palette[(rnd() * palette.length) | 0], big: rnd() < 0.2,
    };
  }

  function draw(t) {
    if (dirty || !base) paintBase();
    const dt = Math.min(0.1, (t - lastT) / 1000 || 0);
    lastT = t;
    const s = t / 1000;
    ctx.drawImage(base, 0, 0);

    stars.forEach((st) => {
      const a = st.b * (0.55 + 0.45 * Math.sin(s * st.sp + st.ph));
      ctx.fillStyle = `rgba(255,244,255,${a.toFixed(3)})`;
      ctx.fillRect(st.x, st.y, 1, 1);
      if (st.big && a > 0.5) {
        ctx.fillStyle = `rgba(214,180,255,${(a * 0.6).toFixed(3)})`;
        ctx.fillRect(st.x - 1, st.y, 1, 1); ctx.fillRect(st.x + 1, st.y, 1, 1);
        ctx.fillRect(st.x, st.y - 1, 1, 1); ctx.fillRect(st.x, st.y + 1, 1, 1);
      }
    });

    clouds.forEach((c) => {
      c.x += c.sp * dt * (moodName === "storm" ? 4 : 1);
      if (c.x > W + 10) c.x = -c.c.width - 10;
      ctx.globalAlpha = moodName === "storm" ? 0.85 : 0.6;
      ctx.drawImage(c.c, Math.round(c.x), Math.round(c.y));
      ctx.globalAlpha = 1;
    });

    windows.forEach((w) => {
      const on = Math.sin(s * w.sp + w.ph) > -0.85;
      ctx.fillStyle = w.col;
      ctx.globalAlpha = on ? 1 : 0.35;
      ctx.fillRect(w.x, w.y, 1, 2);
      ctx.globalAlpha = 0.18;
      ctx.fillRect(w.x - 1, w.y - 1, 3, 4);
      ctx.globalAlpha = 1;
    });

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
      const a = Math.min(1, k * 4, (1 - k) * 3);
      ctx.globalAlpha = a;
      ctx.fillStyle = m.col;
      ctx.fillRect(Math.round(x), Math.round(m.y), 1, 1);
      if (m.big) {
        ctx.globalAlpha = a * 0.35;
        ctx.fillRect(Math.round(x) - 1, Math.round(m.y), 3, 1);
        ctx.fillRect(Math.round(x), Math.round(m.y) - 1, 1, 3);
      }
      ctx.globalAlpha = 1;
    }
    if (motes.length > want + 20) motes.length = want;

    // Shooting stars.
    if (!shooting && t > nextShoot) {
      shooting = { x: W * (0.2 + rnd() * 0.7), y: H * (0.04 + rnd() * 0.2), vx: -(70 + rnd() * 60), vy: 28 + rnd() * 26, life: 0 };
      nextShoot = t + (moodName === "gold" ? 900 : 5000) + rnd() * (moodName === "gold" ? 1200 : 9000);
    }
    if (shooting) {
      shooting.life += dt;
      const sx = shooting.x + shooting.vx * shooting.life, sy = shooting.y + shooting.vy * shooting.life;
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = `rgba(255,240,255,${(1 - i / 10) * (1 - shooting.life / 0.9)})`;
        ctx.fillRect(Math.round(sx - (shooting.vx / 90) * i), Math.round(sy - (shooting.vy / 90) * i), 1, 1);
      }
      if (shooting.life > 0.9) shooting = null;
    }

    // Storm: lightning in the sky during Brawls.
    if (moodName === "storm" && t > nextBolt) {
      nextBolt = t + 1800 + rnd() * 3500;
      flash();
    }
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

  function flash() {
    if (!ctx || reduced) return;
    flashLevel = 1;
    const pts = [];
    let x = W * (0.1 + rnd() * 0.8), y = 0;
    while (y < H * 0.55) { pts.push([Math.round(x), Math.round(y)]); x += (rnd() - 0.5) * 14; y += 4 + rnd() * 8; }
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
    },
    flash,
  };
})();
