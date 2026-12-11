/* Brawlogy pixel art, all drawn in code: 24 mage avatars (idle / cast /
   celebrate), the brawler-witch mascot, tier sigils, pack icons, crowns, the
   grimoire and the hourglass. Sprites are drawn on a small grid, outlined,
   then scaled up with smoothing off. */
(function () {
  "use strict";

  const OUT = "#0d0613";

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------
  function hex(c) {
    const n = parseInt(c.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function shade(c, amt) {
    const [r, g, b] = hex(c);
    const f = (v) => Math.round(amt >= 0 ? v + (255 - v) * amt : v * (1 + amt));
    return "#" + [f(r), f(g), f(b)].map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  function rgba(c, a) {
    const [r, g, b] = hex(c);
    return `rgba(${r},${g},${b},${a})`;
  }
  function grid(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    return {
      c, g, w, h, glows: [],
      px(x, y, ww, hh, col) { g.fillStyle = col; g.fillRect(x, y, ww || 1, hh || 1); },
    };
  }
  function outline(G, col) {
    const { g, w, h } = G;
    const d = g.getImageData(0, 0, w, h).data;
    const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 0;
    g.fillStyle = col || OUT;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!solid(x, y) && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) g.fillRect(x, y, 1, 1);
      }
    }
  }
  function map(G, rows, pal, ox, oy) {
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === ".") continue;
        const col = typeof pal === "function" ? pal(ch, x, y) : pal[ch];
        if (col) G.px((ox || 0) + x, (oy || 0) + y, 1, 1, col);
      }
    });
  }
  function ctxOf(canvas) {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    return ctx;
  }
  // Draw a grid sprite onto a canvas, scaled to fit, plus soft orb glows.
  function blit(canvas, G, opts) {
    opts = opts || {};
    const ctx = ctxOf(canvas);
    if (!opts.keep) ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = Math.min(canvas.width / G.w, canvas.height / G.h);
    const ox = Math.round((canvas.width - G.w * s) / 2), oy = Math.round((canvas.height - G.h * s) / 2);
    if (opts.glow !== false && G.glows.length) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      G.glows.forEach(([x, y, r, col, a]) => {
        const cx = ox + x * s, cy = oy + y * s;
        // Fade out before the canvas edge, or the glow shows as a hard square.
        const rr = Math.min(r * s * (opts.glowSize || 1.6), cx, cy, canvas.width - cx, canvas.height - cy);
        if (rr <= 1) return;
        const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
        grd.addColorStop(0, rgba(col, (a == null ? 0.55 : a)));
        grd.addColorStop(1, rgba(col, 0));
        ctx.fillStyle = grd;
        ctx.fillRect(cx - rr, cy - rr, rr * 2, rr * 2);
      });
      ctx.restore();
    }
    ctx.drawImage(G.c, ox, oy, G.w * s, G.h * s);
  }

  // ------------------------------------------------------------------
  // Orbs
  // ------------------------------------------------------------------
  function orb(G, x, y, size, col) {
    const L = shade(col, 0.55), D = shade(col, -0.35);
    if (size <= 3) {
      G.px(x, y, 3, 3, col); G.px(x, y, 1, 1, "#fff"); G.px(x + 2, y + 2, 1, 1, D);
    } else if (size === 4) {
      G.px(x + 1, y, 2, 1, col); G.px(x, y + 1, 4, 2, col); G.px(x + 1, y + 3, 2, 1, D);
      G.px(x + 3, y + 2, 1, 1, D); G.px(x + 1, y + 1, 1, 1, "#fff"); G.px(x + 2, y + 1, 1, 1, L);
    } else {
      G.px(x + 1, y, 3, 1, col); G.px(x, y + 1, 5, 3, col); G.px(x + 1, y + 4, 3, 1, D);
      G.px(x + 3, y + 3, 2, 1, D); G.px(x + 1, y + 1, 1, 1, "#fff"); G.px(x + 2, y + 1, 1, 1, L); G.px(x + 1, y + 2, 1, 1, L);
    }
    G.glows.push([x + size / 2, y + size / 2, size, col]);
  }

  // ------------------------------------------------------------------
  // The 24 mages
  // body: human | ghost | slime | robot | cat | frog | dragon | skull
  // hat: point | witch | hood | crown | horns | band | shroom | top | none
  // ------------------------------------------------------------------
  const AV = [
    { n: "Violet Witch", body: "human", hat: "witch", hatC: "#6a2bbf", robe: "#4a2380", skin: "#f6d1b1", hair: "#ff3eb5", hs: 1, orb: "#b23cff", acc: "#ff3eb5" },
    { n: "Storm Wizard", body: "human", hat: "point", hatC: "#2a3a8f", robe: "#2a3a8f", skin: "#e8b48a", hair: "#f3f3f3", hs: 3, orb: "#3ec7ff", acc: "#ffd447" },
    { n: "Fire Mage", body: "human", hat: "point", hatC: "#a8243f", robe: "#7a1c30", skin: "#c98b5e", hair: "#3b2a20", hs: 0, orb: "#ff7a2f", acc: "#ffd447" },
    { n: "Forest Druid", body: "human", hat: "hood", hatC: "#2f7a3d", robe: "#2f5a2d", skin: "#9c6440", hair: "#8b5a2b", hs: 0, orb: "#6fcf4a", acc: "#c9e66b" },
    { n: "Dark Sorcerer", body: "human", hat: "hood", hatC: "#231a2e", robe: "#1c1626", skin: "#3a2c48", hair: "#000", hs: 2, orb: "#ff3eb5", acc: "#6b4d8c", eyes: "#ff3eb5" },
    { n: "Ghost Mage", body: "ghost", hat: "point", hatC: "#3b2a5c", robe: "#e9e4ff", skin: "#e9e4ff", hair: "#e9e4ff", hs: 2, orb: "#8fe9ff", acc: "#8fe9ff", eyes: "#2a1d38" },
    { n: "Slime Shaman", body: "slime", hat: "band", hatC: "#ffd447", robe: "#5fe08a", skin: "#5fe08a", hair: "#5fe08a", hs: 2, orb: "#ffd447", acc: "#ff7a2f", eyes: "#14321e" },
    { n: "Arcane Robot", body: "robot", hat: "none", hatC: "#9aa0b4", robe: "#5b6378", skin: "#aab3c8", hair: "#aab3c8", hs: 2, orb: "#3ec7ff", acc: "#3ec7ff", eyes: "#3ec7ff" },
    { n: "Mushroom Witch", body: "human", hat: "shroom", hatC: "#d9343f", robe: "#8b6a4a", skin: "#f6d1b1", hair: "#8b5a2b", hs: 1, orb: "#ff9be0", acc: "#ffffff" },
    { n: "Wand Cat", body: "cat", hat: "point", hatC: "#3d7bff", robe: "#2a3a8f", skin: "#f0a040", hair: "#f0a040", hs: 2, orb: "#fff275", acc: "#fff275" },
    { n: "Pointy Frog", body: "frog", hat: "point", hatC: "#6a2bbf", robe: "#3b6b2a", skin: "#6fcf4a", hair: "#6fcf4a", hs: 2, orb: "#b23cff", acc: "#ffd447" },
    { n: "Baby Dragon", body: "dragon", hat: "none", hatC: "#ff7a2f", robe: "#a8243f", skin: "#e0574a", hair: "#ffd447", hs: 2, orb: "#ff7a2f", acc: "#ffd447" },
    { n: "Sun Queen", body: "human", hat: "crown", hatC: "#ffd447", robe: "#c8641e", skin: "#9c6440", hair: "#1e1410", hs: 1, orb: "#ffd447", acc: "#ffd447" },
    { n: "Frost Sage", body: "human", hat: "hood", hatC: "#8fb6ff", robe: "#3a5ba8", skin: "#f3dccb", hair: "#dff3ff", hs: 1, orb: "#8fe9ff", acc: "#ffffff" },
    { n: "Little Imp", body: "human", hat: "horns", hatC: "#a8243f", robe: "#3b1f2c", skin: "#e0645a", hair: "#1a0f24", hs: 0, orb: "#ff7a2f", acc: "#ffd447" },
    { n: "Brawler Monk", body: "human", hat: "band", hatC: "#ff3eb5", robe: "#c8641e", skin: "#c98b5e", hair: "#1a0f24", hs: 0, orb: "#ffd447", acc: "#ff3eb5" },
    { n: "Illusionist", body: "human", hat: "top", hatC: "#1c1626", robe: "#a8243f", skin: "#f3dccb", hair: "#c0472f", hs: 0, orb: "#b23cff", acc: "#a8243f" },
    { n: "Star Seer", body: "human", hat: "point", hatC: "#1f8a8a", robe: "#155e5e", skin: "#6e4128", hair: "#f3f3f3", hs: 1, orb: "#ffd447", acc: "#ffd447" },
    { n: "Bubblegum Witch", body: "human", hat: "witch", hatC: "#ff3eb5", robe: "#c2348f", skin: "#f6d1b1", hair: "#3ec7ff", hs: 1, orb: "#ff9be0", acc: "#3ec7ff" },
    { n: "Old Archmage", body: "human", hat: "point", hatC: "#6b4d8c", robe: "#4a3560", skin: "#e8b48a", hair: "#f3f3f3", hs: 3, orb: "#b23cff", acc: "#ffd447" },
    { n: "Bone Lich", body: "skull", hat: "crown", hatC: "#8fe9ff", robe: "#241830", skin: "#ece6d6", hair: "#ece6d6", hs: 2, orb: "#6fffb0", acc: "#6fffb0", eyes: "#6fffb0" },
    { n: "Pumpkin Witch", body: "human", hat: "witch", hatC: "#e07a1f", robe: "#2a2133", skin: "#f3dccb", hair: "#6fcf4a", hs: 1, orb: "#ff7a2f", acc: "#6fcf4a" },
    { n: "Thunder Brawler", body: "human", hat: "band", hatC: "#3ec7ff", robe: "#2a3a8f", skin: "#f6d1b1", hair: "#ffd447", hs: 0, orb: "#3ec7ff", acc: "#3ec7ff" },
    { n: "Void Walker", body: "human", hat: "hood", hatC: "#120a1a", robe: "#241830", skin: "#120a1a", hair: "#000", hs: 2, orb: "#8478e6", acc: "#8478e6", eyes: "#b9b0ff" },
  ];

  // The mascot: a hooded brawler-witch with an orb in each fist.
  const MASCOT = { n: "Brawlogy", body: "human", hat: "hood", hatC: "#6a2bbf", robe: "#3b1f5c", skin: "#f6d1b1", hair: "#ff3eb5", hs: 1,
    orb: "#b23cff", orb2: "#ff3eb5", acc: "#ff3eb5", wraps: "#f3ecff" };

  function drawBody(G, P, b) {
    const robeD = shade(P.robe, -0.3), robeL = shade(P.robe, 0.18);
    if (P.body === "ghost") {
      for (let i = 0; i < 10; i++) {
        const hw = 6 + (i >> 2), y = 21 + i;
        G.px(16 - hw, y, hw * 2, 1, P.robe);
      }
      G.px(10, 21, 1, 9, shade(P.robe, -0.12));
      // wavy tail
      G.g.clearRect(9, 30, 2, 2); G.g.clearRect(13, 30, 2, 2); G.g.clearRect(17, 30, 2, 2); G.g.clearRect(21, 30, 2, 2);
      return;
    }
    if (P.body === "slime") {
      G.px(8, 22, 16, 9, P.robe); G.px(7, 25, 18, 6, P.robe); G.px(9, 21, 14, 1, P.robe);
      G.px(9, 24, 2, 2, shade(P.robe, 0.4)); G.px(20, 27, 2, 2, shade(P.robe, -0.2));
      G.px(6, 30, 20, 1, shade(P.robe, -0.25));
      return;
    }
    for (let i = 0; i < 10; i++) {
      const hw = 5 + (i >> 1), y = 21 + i;
      G.px(16 - hw, y, hw * 2, 1, P.robe);
      G.px(16 - hw, y, 1, 1, robeD);
    }
    G.px(15, 23, 2, 7, robeL);
    G.px(10, 24, 12, 1, P.acc);
    G.px(7, 30, 18, 1, P.acc);
    if (P.body === "robot") { G.px(13, 26, 6, 3, "#3a4152"); G.px(14, 27, 1, 1, P.orb); G.px(17, 27, 1, 1, "#ff5a6a"); }
    if (P.body === "dragon") {
      // little wings behind the shoulders and a tail
      G.px(5, 20, 4, 2, shade(P.skin, -0.2)); G.px(4, 18, 2, 2, shade(P.skin, -0.2));
      G.px(23, 20, 4, 2, shade(P.skin, -0.2)); G.px(26, 18, 2, 2, shade(P.skin, -0.2));
      G.px(24, 29, 4, 1, P.skin); G.px(27, 28, 2, 1, P.skin);
    }
    if (b !== undefined) { /* feet */ }
    G.px(11, 31, 3, 1, "#1a0f24"); G.px(18, 31, 3, 1, "#1a0f24");
  }

  function drawHead(G, P, pose, b, o) {
    const skinD = shade(P.skin, -0.18);
    const eye = P.eyes || "#1a0f24";
    const y0 = 12 + b;
    if (P.body === "slime") {
      // the face sits in the blob itself
      G.px(9, 14 + b, 14, 8, P.skin); G.px(10, 13 + b, 12, 1, P.skin); G.px(11, 12 + b, 10, 1, P.skin);
      G.px(11, 13 + b, 2, 2, shade(P.skin, 0.45));
    } else if (P.body === "ghost") {
      G.px(10, 11 + b, 12, 11, P.skin); G.px(11, 10 + b, 10, 1, P.skin);
    } else if (P.body === "robot") {
      G.px(10, y0, 12, 9, P.skin); G.px(10, y0, 12, 1, shade(P.skin, 0.3)); G.px(21, y0, 1, 9, skinD);
      G.px(11, y0 + 2, 10, 4, "#1a1f2e");
      // antennas
      G.px(12, y0 - 4, 1, 4, "#6b7388"); G.px(19, y0 - 4, 1, 4, "#6b7388");
      G.px(11, y0 - 6, 3, 2, P.orb); G.px(18, y0 - 6, 3, 2, P.acc === P.orb ? "#ff3eb5" : P.acc);
      G.glows.push([12.5, y0 - 5, 2, P.orb, 0.5]);
    } else if (P.body === "frog") {
      G.px(9, y0 + 1, 14, 8, P.skin); G.px(10, y0 + 9, 12, 1, P.skin);
      G.px(9, y0 + 6, 14, 3, shade(P.skin, 0.35));
      // eye bumps
      G.px(9, y0 - 1, 5, 4, P.skin); G.px(18, y0 - 1, 5, 4, P.skin);
      G.px(10, y0, 3, 2, "#fff"); G.px(19, y0, 3, 2, "#fff");
    } else if (P.body === "skull") {
      G.px(11, y0, 10, 7, P.skin); G.px(12, y0 + 7, 8, 2, P.skin);
      G.px(12, y0 + 3, 3, 2, "#1a0f24"); G.px(17, y0 + 3, 3, 2, "#1a0f24");
      G.px(13, y0 + 7, 1, 2, "#7a7262"); G.px(15, y0 + 7, 1, 2, "#7a7262"); G.px(17, y0 + 7, 1, 2, "#7a7262");
    } else {
      G.px(11, y0, 10, 8, P.skin); G.px(12, y0 + 8, 8, 1, P.skin); G.px(20, y0 + 1, 1, 7, skinD);
      if (P.body === "cat") {
        G.px(11, y0 - 2, 2, 2, P.skin); G.px(19, y0 - 2, 2, 2, P.skin);
        G.px(12, y0 - 1, 1, 1, "#ff9bb0"); G.px(19, y0 - 1, 1, 1, "#ff9bb0");
        G.px(12, y0 + 5, 8, 3, shade(P.skin, 0.55));
      }
      if (P.body === "dragon") {
        G.px(12, y0 + 5, 8, 3, shade(P.skin, 0.25));
        G.px(11, y0 - 2, 1, 2, P.hair); G.px(20, y0 - 2, 1, 2, P.hair);
        G.px(14, y0 + 6, 1, 1, shade(P.skin, -0.4)); G.px(17, y0 + 6, 1, 1, shade(P.skin, -0.4));
      }
    }

    // hair (humans)
    if (P.body === "human") {
      const H = P.hair;
      if (P.hs === 0) { G.px(11, y0, 10, 2, H); G.px(11, y0 + 2, 1, 2, H); G.px(20, y0 + 2, 1, 2, H); }
      if (P.hs === 1) { G.px(10, y0, 12, 2, H); G.px(10, y0 + 2, 2, 8, H); G.px(20, y0 + 2, 2, 8, H); }
      if (P.hs === 3) { G.px(11, y0, 10, 2, H); G.px(11, y0 + 5, 10, 3, H); G.px(12, y0 + 8, 8, 2, H); G.px(13, y0 + 10, 6, 1, H); G.px(14, y0 + 11, 4, 1, H); }
    }

    // face
    if (P.body === "skull") {
      if (P.eyes) { G.px(13, y0 + 3, 1, 1, P.eyes); G.px(18, y0 + 3, 1, 1, P.eyes); G.glows.push([13.5, y0 + 3.5, 1.5, P.eyes, 0.5], [18.5, y0 + 3.5, 1.5, P.eyes, 0.5]); }
      return;
    }
    if (P.body === "robot") {
      if (pose === 2) { G.px(12, y0 + 3, 1, 1, eye); G.px(13, y0 + 2, 1, 1, eye); G.px(14, y0 + 3, 1, 1, eye); G.px(17, y0 + 3, 1, 1, eye); G.px(18, y0 + 2, 1, 1, eye); G.px(19, y0 + 3, 1, 1, eye); }
      else if (o.blink) { G.px(12, y0 + 3, 3, 1, eye); G.px(17, y0 + 3, 3, 1, eye); }
      else { G.px(12, y0 + 2, 3, 2, eye); G.px(17, y0 + 2, 3, 2, eye); }
      G.px(14, y0 + 7, 4, 1, "#3a4152");
      return;
    }
    const ex1 = P.body === "frog" ? 11 : 13, ex2 = P.body === "frog" ? 20 : 18;
    const ey = P.body === "frog" ? y0 : P.body === "ghost" ? y0 + 2 : y0 + 3;
    if (pose === 2) {
      G.px(ex1 - 1, ey + 1, 1, 1, eye); G.px(ex1, ey, 1, 1, eye); G.px(ex1 + 1, ey + 1, 1, 1, eye);
      G.px(ex2 - 1, ey + 1, 1, 1, eye); G.px(ex2, ey, 1, 1, eye); G.px(ex2 + 1, ey + 1, 1, 1, eye);
    } else if (o.blink) {
      G.px(ex1 - (P.body === "frog" ? 0 : 0), ey + 1, P.body === "frog" ? 2 : 1, 1, eye);
      G.px(ex2, ey + 1, P.body === "frog" ? 2 : 1, 1, eye);
    } else if (P.body === "ghost") {
      G.px(ex1, ey, 2, 3, eye); G.px(ex2 - 1, ey, 2, 3, eye);
    } else {
      G.px(ex1, ey, P.body === "frog" ? 2 : 1, 2, eye); G.px(ex2, ey, P.body === "frog" ? 2 : 1, 2, eye);
      if (P.eyes && P.eyes !== "#1a0f24") G.glows.push([ex1 + 0.5, ey + 1, 1.4, P.eyes, 0.45], [ex2 + 0.5, ey + 1, 1.4, P.eyes, 0.45]);
    }
    // cheeks + mouth
    const my = P.body === "frog" ? y0 + 5 : P.body === "ghost" ? y0 + 6 : y0 + 6;
    if (P.body !== "frog" && P.skin !== "#120a1a" && P.skin !== "#3a2c48") {
      G.px(ex1 - 1, ey + 2, 1, 1, "#ff8fa3"); G.px(ex2 + 1, ey + 2, 1, 1, "#ff8fa3");
    }
    if (P.skin === "#120a1a" || P.skin === "#3a2c48") return; // shadowed faces: just the eyes
    if (P.body === "frog") {
      if (pose === 2) { G.px(12, my, 8, 2, "#5a1a2a"); G.px(14, my + 1, 4, 1, "#ff6b8a"); } else G.px(11, my, 10, 1, shade(P.skin, -0.45));
      return;
    }
    if (P.body === "cat") {
      G.px(15, my - 1, 2, 1, "#ff6b8a");
      if (pose === 2) { G.px(14, my, 4, 2, "#5a1a2a"); } else { G.px(14, my, 1, 1, "#5a2a2a"); G.px(17, my, 1, 1, "#5a2a2a"); G.px(15, my + 1, 2, 1, "#5a2a2a"); }
      G.px(9, my - 1, 2, 1, "#fff"); G.px(21, my - 1, 2, 1, "#fff");
      return;
    }
    if (pose === 2) { G.px(15, my, 2, 2, "#5a1a2a"); G.px(15, my + 1, 2, 1, "#ff6b8a"); }
    else if (pose === 1) G.px(14, my, 4, 1, "#7a3346");
    else G.px(15, my, 2, 1, "#7a3346");
  }

  function drawHat(G, P, b) {
    const C = P.hatC, D = shade(C, -0.3), L = shade(C, 0.25);
    const y = b;
    switch (P.hat) {
      case "point": {
        G.px(7, 11 + y, 18, 1, C); G.px(9, 12 + y, 14, 1, D);
        const rows = [[10, 10, 21], [9, 11, 20], [8, 11, 19], [7, 12, 19], [6, 13, 18], [5, 13, 17], [4, 14, 17], [3, 15, 18], [2, 17, 19], [1, 19, 20]];
        rows.forEach(([ry, a, z]) => { G.px(a, ry + y, z - a + 1, 1, C); G.px(a, ry + y, 1, 1, L); });
        G.px(10, 10 + y, 12, 1, P.acc);
        G.px(15, 7 + y, 1, 1, P.acc); G.px(14, 6 + y, 1, 1, shade(P.acc, 0.4));
        break;
      }
      case "witch": {
        G.px(4, 11 + y, 24, 1, C); G.px(6, 12 + y, 20, 1, D);
        const rows = [[10, 11, 20], [9, 11, 19], [8, 12, 19], [7, 12, 18], [6, 13, 17], [5, 13, 16], [4, 12, 15], [3, 11, 13], [2, 9, 11]];
        rows.forEach(([ry, a, z]) => { G.px(a, ry + y, z - a + 1, 1, C); G.px(z, ry + y, 1, 1, D); });
        G.px(11, 10 + y, 10, 1, P.acc); G.px(15, 10 + y, 2, 1, "#ffd447");
        break;
      }
      case "hood": {
        G.px(12, 8 + y, 8, 1, C); G.px(10, 9 + y, 12, 2, C); G.px(9, 11 + y, 14, 2, C);
        G.px(9, 13 + y, 3, 9, C); G.px(20, 13 + y, 3, 9, C);
        G.px(11, 12 + y, 10, 1, D);
        G.px(10, 9 + y, 1, 4, L); G.px(9, 13 + y, 1, 8, L);
        G.px(22, 13 + y, 1, 8, D);
        break;
      }
      case "crown": {
        const g1 = C, g2 = shade(C, -0.25);
        G.px(11, 9 + y, 10, 3, g1); G.px(11, 11 + y, 10, 1, g2);
        G.px(11, 7 + y, 1, 2, g1); G.px(15, 6 + y, 2, 3, g1); G.px(20, 7 + y, 1, 2, g1);
        G.px(13, 10 + y, 1, 1, "#ff3b5c"); G.px(18, 10 + y, 1, 1, "#3d7bff"); G.px(15, 9 + y, 2, 1, "#fff");
        break;
      }
      case "horns": {
        G.px(10, 10 + y, 12, 3, C); G.px(10, 10 + y, 12, 1, L);
        const iv = "#efe6d0";
        G.px(9, 9 + y, 1, 2, iv); G.px(8, 7 + y, 1, 3, iv); G.px(9, 6 + y, 1, 1, iv);
        G.px(22, 9 + y, 1, 2, iv); G.px(23, 7 + y, 1, 3, iv); G.px(22, 6 + y, 1, 1, iv);
        break;
      }
      case "band": {
        if (P.body === "human") {
          G.px(11, 9 + y, 10, 3, P.hair); G.px(12, 8 + y, 1, 1, P.hair); G.px(15, 7 + y, 1, 2, P.hair); G.px(18, 8 + y, 1, 1, P.hair);
          G.px(11, 12 + y, 10, 2, P.hair);
        }
        const by = P.body === "slime" ? 15 + y : 13 + y;
        G.px(P.body === "slime" ? 9 : 11, by, P.body === "slime" ? 14 : 10, 1, C);
        G.px(21, by, 3, 1, C); G.px(23, by + 1, 2, 1, C); G.px(24, by + 2, 1, 1, C);
        break;
      }
      case "shroom": {
        G.px(11, 6 + y, 10, 1, C); G.px(9, 7 + y, 14, 2, C); G.px(8, 9 + y, 16, 3, C);
        G.px(9, 12 + y, 14, 1, "#f3e3c8");
        G.px(11, 8 + y, 2, 1, "#fff"); G.px(16, 7 + y, 2, 2, "#fff"); G.px(20, 10 + y, 2, 1, "#fff"); G.px(10, 10 + y, 1, 1, "#fff");
        break;
      }
      case "top": {
        G.px(8, 11 + y, 16, 1, C); G.px(11, 3 + y, 10, 8, C); G.px(11, 9 + y, 10, 1, P.acc);
        G.px(12, 4 + y, 1, 5, L);
        break;
      }
      default:
        break;
    }
  }

  function drawArms(G, P, pose, o) {
    const sleeve = P.body === "ghost" || P.body === "slime" ? P.robe : shade(P.robe, -0.3);
    const hand = P.wraps || (P.body === "robot" ? "#8a93a8" : P.skin);
    const orbB = o.orbBob || 0;
    if (pose === 3) { // guard: two fists up, an orb in each
      G.px(7, 20, 4, 3, sleeve); G.px(21, 20, 4, 3, sleeve);
      G.px(5, 18, 3, 3, hand); G.px(24, 18, 3, 3, hand);
      orb(G, 2, 13 + orbB, o.orbSize || 5, P.orb);
      orb(G, 25, 13 - orbB, o.orbSize || 5, P.orb2 || P.orb);
      return;
    }
    if (P.body === "slime") {
      if (pose === 2) { orb(G, 3, 7, 4, P.orb); orb(G, 25, 7, 4, P.orb); G.px(6, 16, 2, 6, P.robe); G.px(24, 16, 2, 6, P.robe); }
      else if (pose === 1) { G.px(23, 20, 3, 2, P.robe); orb(G, 25, 13, 5, P.orb); }
      else orb(G, 24, 23 + orbB, 4, P.orb);
      return;
    }
    if (pose === 0) {
      G.px(8, 22, 2, 5, sleeve); G.px(22, 22, 2, 5, sleeve);
      G.px(8, 27, 2, 1, hand); G.px(22, 27, 2, 1, hand);
      if (P.body === "cat") { G.px(24, 21, 1, 6, "#7a4a1f"); G.px(24, 20, 1, 1, "#fff275"); G.glows.push([24.5, 20.5, 2.2, "#fff275", 0.7]); }
      else orb(G, 24, 22 + orbB, 4, P.orb);
    } else if (pose === 1) {
      G.px(8, 22, 2, 5, sleeve); G.px(8, 27, 2, 1, hand);
      G.px(21, 20, 3, 2, sleeve); G.px(23, 18, 2, 2, sleeve); G.px(25, 17, 2, 2, hand);
      orb(G, 25, 11, 5, P.orb);
      G.px(24, 9, 1, 1, "#fff"); G.px(30, 12, 1, 1, "#fff"); G.px(28, 9, 1, 1, shade(P.orb, 0.5)); G.px(31, 15, 1, 1, shade(P.orb, 0.5));
    } else {
      G.px(7, 20, 3, 2, sleeve); G.px(22, 20, 3, 2, sleeve);
      G.px(5, 15, 2, 6, sleeve); G.px(25, 15, 2, 6, sleeve);
      G.px(5, 13, 2, 2, hand); G.px(25, 13, 2, 2, hand);
      orb(G, 4, 7, 4, P.orb); orb(G, 24, 7, 4, P.orb2 || P.orb);
      G.px(2, 5, 1, 1, "#fff"); G.px(29, 4, 1, 1, "#fff"); G.px(9, 4, 1, 1, shade(P.orb, 0.5));
    }
  }

  // Cosmetics: { hat, trim, orb, aura } keys from the catalog (setLooks).
  let LOOKS = {};
  function setLooks(cat) {
    LOOKS = {};
    Object.keys(cat || {}).forEach((slot) => { LOOKS[slot] = {}; cat[slot].forEach((it) => { LOOKS[slot][it.key] = it; }); });
    cache.clear();
  }
  function lookItem(look, slot) { return look && look[slot] && LOOKS[slot] ? LOOKS[slot][look[slot]] : null; }
  function dressed(P, look) {
    if (!look) return P;
    const Q = Object.assign({}, P);
    const hat = lookItem(look, "hat"), trim = lookItem(look, "trim"), orbL = lookItem(look, "orb");
    if (hat && hat.key !== P.hat) {
      Q.hat = hat.key;
      if (hat.key === "crown") Q.hatC = "#ffd447";
      else if (P.hat === "crown" || P.hat === "none") Q.hatC = shade(P.robe, 0.1);
      if (hat.key === "band" && P.hat !== "band") Q.hatC = P.acc;
    }
    if (trim) Q.acc = trim.color;
    if (orbL) { Q.orb = orbL.color; Q.orb2 = orbL.color; }
    return Q;
  }
  function drawAura(G, look, o) {
    const a = lookItem(look, "aura");
    if (!a) return;
    const col = a.color;
    G.glows.unshift([16, 19, 12, col, 0.5]);
    // a few sparkles that twinkle with the idle bob
    const L = shade(col, 0.5), ph = (o.bob || 0) + (o.orbBob || 0);
    const pts = ph % 2 ? [[3, 9], [28, 14], [5, 27], [27, 26], [1, 18]] : [[4, 12], [29, 10], [3, 24], [28, 22], [30, 18]];
    pts.forEach(([x, y], i) => {
      const c = a.key === "prism" ? PRISM[i % PRISM.length] : i % 2 ? col : L;
      G.px(x, y, 1, 1, c);
      if (i < 2) { G.px(x - 1, y, 1, 1, rgba(c, 0.5)); G.px(x + 1, y, 1, 1, rgba(c, 0.5)); G.px(x, y - 1, 1, 1, rgba(c, 0.5)); G.px(x, y + 1, 1, 1, rgba(c, 0.5)); }
    });
  }

  function drawMage(P, pose, o) {
    o = o || {};
    P = dressed(P, o.look);
    const G = grid(32, 32);
    const b = o.bob || 0;
    if (P.body === "dragon" || P.body === "cat") { /* tails etc. live in drawBody */ }
    drawBody(G, P, b);
    if (P.hat === "hood") drawHat(G, P, b); // hood goes behind the face
    drawHead(G, P, pose, b, o);
    if (P.hat !== "hood") drawHat(G, P, b);
    else {
      // redraw the hood's brow over the hair
      G.px(11, 12 + b, 10, 1, shade(P.hatC, -0.3));
    }
    drawArms(G, P, pose, o);
    outline(G);
    drawAura(G, o.look, o);
    return G;
  }

  const cache = new Map();
  function avatarGrid(idx, pose, o) {
    idx = ((idx | 0) % AV.length + AV.length) % AV.length;
    const key = idx + ":" + pose + ":" + (o ? JSON.stringify(o) : "");
    if (!cache.has(key)) cache.set(key, drawMage(AV[idx], pose, o));
    return cache.get(key);
  }
  function avatar(canvas, idx, pose, o) {
    blit(canvas, avatarGrid(idx, pose || 0, o), { glow: !(o && o.noGlow) });
  }

  // Idle animation helper: bob, blink and orb float for any avatar canvas.
  function animatedAvatar(canvas, idx, pose, t, look) {
    const bob = Math.floor(t / 600) % 2;
    const blink = (t % 3700) < 140;
    const orbBob = Math.floor(t / 400) % 2;
    const o = { bob: pose === 0 ? bob : 0, blink, orbBob: pose === 0 ? orbBob : 0 };
    if (look && Object.keys(look).length) o.look = look;
    avatar(canvas, idx, pose, o);
  }

  function mascot(canvas, t, opts) {
    t = t || 0;
    opts = opts || {};
    const bob = Math.floor(t / 700) % 2;
    const blink = (t % 4200) < 150;
    const pulse = Math.floor(t / 350) % 2;
    const key = "m:" + bob + blink + pulse + (opts.pose || 3);
    let G = cache.get(key);
    if (!G) {
      G = drawMage(MASCOT, opts.pose || 3, { bob, blink, orbBob: pulse, orbSize: pulse ? 5 : 4 });
      cache.set(key, G);
    }
    const ctx = ctxOf(canvas);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sway = Math.sin(t / 900) * canvas.width * 0.015;
    ctx.save();
    ctx.translate(sway, 0);
    blit(canvas, G, { keep: true, glowSize: 1.8 + 0.3 * Math.sin(t / 300) });
    ctx.restore();
  }

  // ------------------------------------------------------------------
  // Tier sigils (9x9)
  // ------------------------------------------------------------------
  const SIGILS = [
    ["....#....", "....#....", "...###...", "..##w##..", "###www###", "..##w##..", "...###...", "....#....", "....#...."],
    ["..#####..", ".##...##.", "##..#..##", "#..###..#", "#.##w##.#", "#..###..#", "##..#..##", ".##...##.", "..#####.."],
    ["....#....", "...###...", "..#w###..", ".#ww####.", "#ww######", ".#######.", "..#####..", "...###...", "....#...."],
    ["....#....", "....#....", "...###...", "#########", ".##w#w##.", "..#####..", "..##.##..", ".##...##.", "##.....##"],
    ["....#....", "...##....", "...###.#.", "..####.#.", ".##w####.", ".#www###.", "##wwww###", ".#wwww##.", "..#####.."],
    ["#...#...#", ".#..#..#.", "..#####..", ".##www##.", "##wwkww##", ".##www##.", "..#####..", ".#..#..#.", "#...#...#"],
  ];
  const PRISM = ["#ff4d6d", "#ffb347", "#fff275", "#6fffb0", "#4dc3ff", "#b98cff"];
  const TIER_COLORS = ["#9AA0B4", "#6FCF4A", "#3D7BFF", "#A24DFF", "#FF7A2F", "#FF3EB5"];
  function sigilGrid(tier, t) {
    tier = Math.max(0, Math.min(5, tier | 0));
    const G = grid(11, 11);
    const col = TIER_COLORS[tier];
    const shift = Math.floor((t || 0) / 120);
    map(G, SIGILS[tier], (ch, x, y) => {
      if (ch === "w") return "#ffffff";
      if (ch === "k") return "#1a0f24";
      return tier === 5 ? PRISM[(x + y + shift) % PRISM.length] : col;
    }, 1, 1);
    outline(G);
    G.glows.push([5.5, 5.5, 4, tier === 5 ? "#ff6ad5" : col, 0.35]);
    return G;
  }
  function sigil(canvas, tier, t) {
    const key = "s:" + tier + (tier === 5 ? ":" + (Math.floor((t || 0) / 120) % 6) : "");
    let G = cache.get(key);
    if (!G) { G = sigilGrid(tier, t); cache.set(key, G); }
    blit(canvas, G);
  }

  // ------------------------------------------------------------------
  // Pack icons (12x12)
  // ------------------------------------------------------------------
  const ICONS = {
    star: [".....##.....", ".....##.....", "....####....", "############", ".##########.", "..########..", "...######...", "..########..", "..###..###..", ".###....###.", ".##......##.", "............"],
    paw: ["..##....##..", ".####..####.", ".####..####.", "..##....##..", "##........##", "##..####..##", "...######...", "..########..", "..########..", "..########..", "...##..##...", "............"],
    cake: [".....y......", ".....w......", "..wwwwwwww..", ".wwwwwwwwww.", ".w#ww#ww#ww.", ".##########.", ".dddddddddd.", ".##########.", ".##########.", ".dddddddddd.", ".##########.", "............"],
    film: ["############", "#.##.##.##.#", "############", "#dddd##dddd#", "#dddd##dddd#", "#dwdd##dwdd#", "#dddd##dddd#", "#dddd##dddd#", "############", "#.##.##.##.#", "############", "............"],
    note: ["....########", "....########", "....#......#", "....#......#", "....#......#", "....#......#", "....#......#", ".####...####", "#####..#####", "#####..#####", ".###....###.", "............"],
    trophy: ["..########..", "#.#w######.#", "#.#w######.#", "#.#w######.#", ".#.######.#.", "...######...", "....####....", ".....##.....", ".....##.....", "...dddddd...", "..dddddddd..", "............"],
    globe: ["....bbbb....", "..bb##bbbb..", ".b####bb##b.", ".b###bbb###.", "bb##bbbbb##b", "bbb#bbbb###b", "bbbbbb#bb##b", "bbbbb###bbbb", ".bbbb####bb.", ".bbbbb##bbb.", "..bbbbbbbb..", "....bbbb...."],
    joystick: ["............", "............", "..########..", ".##########.", "##w#####y###", "#www###y#y##", "##w#####y###", "############", "####....####", ".##......##.", "............", "............"],
    cube: ["............", ".##########.", ".##########.", ".#n##n###n#.", ".nnn#nnnnnn.", ".nmnnnnnmnn.", ".nnnnmnnnnn.", ".nnnnnnnmnn.", ".nmnnnnnnnn.", ".nnnnnmnnnn.", ".nnnnnnnnnn.", "............"],
    flask: ["....wwww....", ".....ww.....", ".....ww.....", ".....ww.....", "....wwww....", "...w####w...", "..w######w..", "..w#y####w..", ".w####y###w.", ".w########w.", "..wwwwwwww..", "............"],
    book: ["............", ".####..####.", "#wwww##wwww#", "#w##w##w##w#", "#wwww##wwww#", "#w##w##w#ww#", "#wwww##wwww#", "#w#ww##w##w#", "#wwww##wwww#", ".####dd####.", ".....dd.....", "............"],
    wands: ["y..........y", "yy........yy", "..#......#..", "...#....#...", "....#..#....", ".....##.....", ".....##.....", "....d..d....", "...d....d...", "..d......d..", ".d........d.", "d..........d"],
    key: ["...######...", "..##wwww##..", "..#w#..#w#..", "..#w#..#w#..", "..##wwww##..", "...######...", ".....##.....", ".....####...", ".....##.....", ".....###....", ".....##.....", "............"],
  };
  function packIcon(canvas, icon, color) {
    const key = "p:" + icon + color;
    let G = cache.get(key);
    if (!G) {
      G = grid(14, 14);
      const rows = ICONS[icon] || ICONS.star;
      map(G, rows, {
        "#": color, d: shade(color, -0.35), w: icon === "flask" ? "#dfe6ff" : "#ffffff", y: "#ffd447",
        b: "#3d7bff", n: "#8b5a2b", m: "#6b4220",
      }, 1, 1);
      outline(G);
      cache.set(key, G);
    }
    blit(canvas, G);
  }

  // ------------------------------------------------------------------
  // Crowns (gold / silver / bronze)
  // ------------------------------------------------------------------
  const CROWN = [".#...##...#.", ".#...##...#.", ".##..##..##.", ".###.##.###.", ".##########.", ".#r##b##r##.", ".##########.", ".dddddddddd.", "............"];
  const METALS = [["#ffd447", "#c99a1a"], ["#dfe6f2", "#9aa3b8"], ["#e0965a", "#a3602c"]];
  function crown(canvas, place) {
    const key = "c:" + place;
    let G = cache.get(key);
    if (!G) {
      G = grid(14, 11);
      const [m, d] = METALS[Math.max(0, Math.min(2, (place || 1) - 1))];
      map(G, CROWN, { "#": m, d, r: "#ff3b5c", b: "#3d7bff" }, 1, 1);
      outline(G);
      G.glows.push([7, 5, 5, m, 0.3]);
      cache.set(key, G);
    }
    blit(canvas, G);
  }

  // ------------------------------------------------------------------
  // Grimoire: an open spellbook that flips a page when you cast.
  // flip: 0..1 progress of a page turn (or null), col: rune color
  // ------------------------------------------------------------------
  function grimoire(canvas, t, flip, col) {
    col = col || "#B23CFF";
    const G = grid(32, 24);
    const hover = Math.round(Math.sin(t / 500));
    const yb = 1 + hover;
    const paper = "#efe3c8", paperD = "#cdbb98", ink = "#7d6a9a";
    G.px(1, 10 + yb, 30, 11, "#5b2390"); G.px(1, 20 + yb, 30, 1, "#3a1460");
    G.px(1, 10 + yb, 2, 2, "#ffd447"); G.px(29, 10 + yb, 2, 2, "#ffd447"); G.px(1, 19 + yb, 2, 2, "#ffd447"); G.px(29, 19 + yb, 2, 2, "#ffd447");
    G.px(3, 8 + yb, 12, 12, paper); G.px(4, 7 + yb, 10, 1, paper); G.px(3, 19 + yb, 12, 1, paperD);
    G.px(17, 8 + yb, 12, 12, paper); G.px(18, 7 + yb, 10, 1, paper); G.px(17, 19 + yb, 12, 1, paperD);
    G.px(15, 8 + yb, 2, 13, "#a8936a");
    for (let i = 0; i < 4; i++) { G.px(5, 10 + i * 2 + yb, 8 - (i % 2) * 2, 1, ink); }
    // right page: a rune in the current color
    G.px(21, 10 + yb, 4, 1, col); G.px(22, 11 + yb, 2, 4, col); G.px(20, 13 + yb, 6, 1, col); G.px(21, 15 + yb, 4, 1, col);
    G.px(19, 17 + yb, 8, 1, ink);
    if (flip != null && flip >= 0 && flip < 1) {
      // a page swinging from right to left
      const w = Math.round(Math.abs(Math.cos(Math.PI * flip)) * 12);
      const lift = Math.round(Math.sin(Math.PI * flip) * 5);
      if (flip < 0.5) G.px(17, 8 + yb - lift, Math.max(1, w), 12, "#fff7e6");
      else G.px(15 - w, 8 + yb - lift, Math.max(1, w), 12, "#fff7e6");
    }
    // floating rune spark above the book
    const sy = 2 + Math.round(Math.sin(t / 300) * 1.5);
    G.px(15, sy, 2, 2, col); G.px(14, sy + 1, 1, 1, shade(col, 0.4)); G.px(17, sy, 1, 1, "#fff");
    outline(G);
    G.glows.push([16, sy + 1, 4, col, flip != null && flip < 1 ? 0.9 : 0.45]);
    if (flip != null && flip < 1) G.glows.push([22.5, 13 + yb, 8 * (1 - flip) + 2, col, 0.6 * (1 - flip)]);
    blit(canvas, G, { glowSize: 1.4 });
  }

  // ------------------------------------------------------------------
  // Hourglass: frac = time left (1 -> 0)
  // ------------------------------------------------------------------
  function hourglass(canvas, frac, t, sand) {
    frac = Math.max(0, Math.min(1, frac));
    const G = grid(10, 14);
    const wood = "#8a5a2b", woodD = "#5e3a18", glass = "#2b2140", glassL = "#4a3a66";
    sand = frac < 0.25 ? "#ff5a6a" : (sand || "#ffd447");
    G.px(0, 0, 10, 2, wood); G.px(0, 12, 10, 2, wood); G.px(0, 1, 10, 1, woodD); G.px(0, 13, 10, 1, woodD);
    G.px(0, 2, 1, 10, woodD); G.px(9, 2, 1, 10, woodD);
    const rows = [[2, 2, 7], [3, 2, 7], [4, 3, 6], [5, 4, 5], [6, 4, 5], [7, 4, 5], [8, 3, 6], [9, 2, 7], [10, 2, 7], [11, 2, 7]];
    rows.forEach(([y, a, z]) => G.px(a, y, z - a + 1, 1, glass));
    G.px(2, 2, 1, 2, glassL); G.px(2, 9, 1, 2, glassL);
    // top sand: fills from the neck upward; bottom sand piles up
    const top = [[5, 4, 5], [4, 3, 6], [3, 2, 7], [2, 2, 7]]; // bottom-most first
    const topCells = Math.round(frac * 4);
    for (let i = 0; i < topCells; i++) { const [y, a, z] = top[4 - topCells + i] || top[i]; G.px(a, y, z - a + 1, 1, sand); }
    const bot = [[11, 2, 7], [10, 2, 7], [9, 2, 7], [8, 3, 6]];
    const botCells = Math.round((1 - frac) * 4);
    for (let i = 0; i < botCells; i++) { const [y, a, z] = bot[i]; G.px(a, y, z - a + 1, 1, sand); }
    if (frac > 0 && frac < 1 && Math.floor((t || 0) / 150) % 2 === 0) G.px(4, 6, 1, 3, sand);
    else if (frac > 0 && frac < 1) G.px(5, 7, 1, 2, sand);
    blit(canvas, G, { glow: false });
  }

  // Small brand orb for the site header.
  function brandOrb(canvas, t) {
    const G = grid(12, 12);
    const rows = ["...####...", ".########.", ".##w#####.", "###ww#####", "####w###p#", "#######pp#", "######ppp#", ".#####pp#.", ".####pp##.", "...####..."];
    map(G, rows, { "#": "#b23cff", w: "#ffffff", p: "#ff3eb5" }, 1, 1);
    outline(G);
    G.glows.push([6, 6, 5, "#b23cff", 0.35 + 0.15 * Math.sin((t || 0) / 400)]);
    blit(canvas, G);
  }

  // Brazier: a gold fire bowl on a stone post, three flame frames.
  const FLAMES = [
    ["....#.....", "....##....", "...###....", "...####.#.", "..#####...", "..##y###..", ".##yyy##..", ".##ywy##..", "..#yww#..."],
    [".....#....", "....##....", "....###...", ".#.####...", "..#####...", "..###y##..", "..##yyy##.", "..##ywy##.", "...#wwy#.."],
    ["...#......", "...##.....", "..####....", "..####....", ".######.#.", ".##y###...", ".#yyyy##..", ".##ywy##..", "..#yww#..."],
  ];
  const BRAZIER = ["gggggggggggg", ".gGGGGGGGGg.", "..gGGGGGGg..", "...GGGGGG...", ".....ss.....", ".....sS.....", ".....sS.....", "....ssSS....", "...sssSSS..."];
  function brazier(canvas, t, col) {
    col = col || "#ff7a2f";
    const f = Math.floor((t || 0) / 130) % 3;
    const key = "b:" + f + col;
    let G = cache.get(key);
    if (!G) {
      G = grid(14, 20);
      map(G, FLAMES[f], { "#": col, y: "#ffd447", w: "#ffffff" }, 2, 0);
      map(G, BRAZIER, { g: "#ffd447", G: "#c99a1a", s: "#6a5a7c", S: "#45385a" }, 1, 9);
      outline(G);
      G.glows.push([7, 5, 7, col, 0.55]);
      cache.set(key, G);
    }
    blit(canvas, G, { glowSize: 1.9 });
  }

  // ------------------------------------------------------------------
  // Campaign bosses. The five region guardians are mages in their own
  // colours; the Nullmancer at the top of the Hollow Spire is drawn by hand.
  // ------------------------------------------------------------------
  const GUARDIANS = {
    thornback: { n: "Thornback", body: "frog", hat: "crown", hatC: "#e8c25a", robe: "#2f5a2d", skin: "#4f9a3a", hair: "#4f9a3a", hs: 2, orb: "#a3e635", acc: "#e8c25a", eyes: "#14321e" },
    oracle: { n: "The Brass Oracle", body: "robot", hat: "top", hatC: "#3a2a14", robe: "#6b4a1f", skin: "#c9a26a", hair: "#c9a26a", hs: 2, orb: "#3ec7ff", acc: "#d9a441", eyes: "#ffd447" },
    maestro: { n: "Maestro Phantasm", body: "ghost", hat: "top", hatC: "#1c1626", robe: "#d8c8ff", skin: "#d8c8ff", hair: "#d8c8ff", hs: 2, orb: "#ff9be0", acc: "#ff3eb5", eyes: "#2a1d38" },
    glitchwyrm: { n: "Glitchwyrm", body: "dragon", hat: "horns", hatC: "#24123a", robe: "#1a3a5c", skin: "#2bd98a", hair: "#4dc3ff", hs: 2, orb: "#39ff88", acc: "#ff3eb5" },
    champion: { n: "The Iron Champion", body: "human", hat: "crown", hatC: "#dfe6f2", robe: "#8a1c2a", skin: "#c98b5e", hair: "#1e1410", hs: 0, orb: "#ffd447", acc: "#ffd447", wraps: "#f3ecff" },
  };
  const VOID_EYES = ["#2de2ff", "#ff3eb5", "#ff4d4d"];
  // The Nullmancer: a towering hooded void with a crown of floating shards and
  // two detached spectral hands. `phase` (0-2) shifts its glow from cyan to
  // pink to red; `f` is the idle frame; `cast` raises the hands.
  function nullmancerGrid(phase, f, cast) {
    const G = grid(44, 44);
    const E = VOID_EYES[phase] || VOID_EYES[0];
    const R1 = "#1c1030", R2 = "#2b1a46", R3 = "#120a1a", VOID = "#05020a";
    const b = f % 2; // body bob
    // robe: a tall bell that widens to the hem, tattered at the bottom
    for (let y = 16; y < 40; y++) {
      const half = 6 + Math.floor((y - 16) * 0.55);
      G.px(22 - half, y + b, half * 2, 1, y % 5 === 0 ? R2 : R1);
      G.px(22 - half, y + b, 2, 1, R2);
      G.px(22 + half - 2, y + b, 2, 1, R3);
    }
    for (let x = 9; x < 35; x += 3) G.px(x, 40 + b, 2, 1 + ((x * 7 + f) % 3), R1);
    // rune trim down the middle and along the hem
    for (let y = 20; y < 39; y += 3) G.px(21, y + b, 2, 1, E);
    for (let x = 10; x < 34; x += 4) G.px(x, 38 + b, 2, 1, shade(E, -0.25));
    // shoulders, with spikes
    G.px(11, 15 + b, 22, 4, R2);
    G.px(9, 14 + b, 3, 2, R2); G.px(8, 13 + b, 2, 1, R2); G.px(32, 14 + b, 3, 2, R2); G.px(34, 13 + b, 2, 1, R2);
    // hood
    G.px(16, 4 + b, 12, 1, R1); G.px(14, 5 + b, 16, 2, R1); G.px(13, 7 + b, 18, 9, R1); G.px(12, 10 + b, 20, 6, R1);
    G.px(14, 5 + b, 2, 9, R2); G.px(21, 2 + b, 2, 3, R1); G.px(22, 1 + b, 1, 1, R1);
    // the void under the hood, and its eyes
    G.px(16, 9 + b, 12, 7, VOID); G.px(17, 8 + b, 10, 1, VOID); G.px(17, 16 + b, 10, 1, VOID);
    const blink = f === 5;
    if (!blink) {
      G.px(18, 11 + b, 3, 2, E); G.px(23, 11 + b, 3, 2, E);
      G.px(18, 11 + b, 1, 1, "#ffffff"); G.px(23, 11 + b, 1, 1, "#ffffff");
      G.glows.push([19.5, 12 + b, 3, E, 0.8], [24.5, 12 + b, 3, E, 0.8]);
    }
    // crown of floating shards
    const sb = (f >> 1) % 2;
    [[13, 1], [17, 0], [22, -1], [27, 0], [31, 1]].forEach(([x, y], i) => {
      const yy = y + 1 + ((i + sb) % 2);
      G.px(x, yy, 1, 3, E); G.px(x, yy, 1, 1, "#ffffff");
    });
    G.glows.push([22, 2, 6, E, 0.35]);
    // spectral hands, each holding a void orb
    const hy = cast ? 9 : 22 + ((f + 1) % 2);
    const HAND = "#b9b0ff", HD = "#7a6fd0";
    [[2, 1], [37, -1]].forEach(([hx]) => {
      G.px(hx, hy, 5, 4, HAND); G.px(hx, hy + 3, 5, 1, HD);
      G.px(hx + 1, hy - 2, 1, 2, HAND); G.px(hx + 3, hy - 2, 1, 2, HAND);
      orb(G, hx, hy - 6, 5, E);
    });
    outline(G);
    G.glows.unshift([22, 24, 16, E, 0.22]);
    return G;
  }
  // A boss portrait. key: a guardian key or "nullmancer". o: {t, pose, phase}
  function boss(canvas, key, o) {
    o = o || {};
    const t = o.t || 0;
    if (key === "nullmancer") {
      const f = Math.floor(t / 260) % 6;
      const ck = `nm:${o.phase | 0}:${f}:${o.pose === 1 ? 1 : 0}`;
      let G = cache.get(ck);
      if (!G) { G = nullmancerGrid(o.phase | 0, f, o.pose === 1); cache.set(ck, G); }
      blit(canvas, G, { glowSize: 1.9 });
      return;
    }
    const P = GUARDIANS[key] || GUARDIANS.thornback;
    const bob = Math.floor(t / 520) % 2;
    const blink = (t % 3300) < 140;
    const orbBob = Math.floor(t / 380) % 2;
    const ck = `g:${key}:${o.pose | 0}:${bob}${blink ? 1 : 0}${orbBob}`;
    let G = cache.get(ck);
    if (!G) { G = drawMage(P, o.pose | 0, { bob, blink, orbBob, orbSize: 5 }); cache.set(ck, G); }
    blit(canvas, G, { glowSize: 1.9 });
  }

  window.Sprites = {
    COUNT: AV.length, AVATARS: AV.map((a) => a.n), TIER_COLORS, PRISM,
    avatar, animatedAvatar, mascot, setLooks, sigil, packIcon, crown, grimoire, hourglass, brandOrb, brazier, shade, boss,
  };
})();
