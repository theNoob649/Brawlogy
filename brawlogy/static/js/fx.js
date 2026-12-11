/* Brawlogy effects on one full-screen canvas: pixel sparks, rings, floating
   score text, confetti, smoke, spell projectiles and lightning arcs. */
(function () {
  "use strict";

  const cv = document.getElementById("fx");
  const ctx = cv.getContext("2d");
  // Calm mode (a player setting) works like the system's reduced motion; the
  // flash setting turns off screen shakes on its own.
  const mqReduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  let reduced = mqReduced, noFlash = false;
  let W = 0, H = 0, dpr = 1;
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth;
    H = window.innerHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  resize();
  window.addEventListener("resize", resize);

  const parts = [];
  let running = false, last = 0;
  const MAX = 900;

  function add(p) {
    if (parts.length >= MAX) parts.shift();
    parts.push(p);
    if (!running) { running = true; last = performance.now(); requestAnimationFrame(loop); }
    return p;
  }
  const pick = (c) => (Array.isArray(c) ? c[(Math.random() * c.length) | 0] : c);

  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.age += dt;
      if (p.age >= p.life) {
        if (p.onDone) { try { p.onDone(); } catch (e) { console.error(e); } }
        parts.splice(i, 1);
        continue;
      }
      const k = p.age / p.life;
      switch (p.kind) {
        case "spark":
        case "confetti":
          p.vy += p.g * dt;
          p.vx *= 1 - p.drag * dt;
          p.vy *= 1 - p.drag * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          ctx.globalAlpha = p.kind === "spark" ? 1 - k : Math.min(1, (1 - k) * 3);
          ctx.fillStyle = p.color;
          if (p.kind === "confetti") {
            p.rot += p.spin * dt;
            const w = p.size * Math.abs(Math.cos(p.rot));
            ctx.fillRect(Math.round(p.x - w / 2), Math.round(p.y), Math.max(1, Math.round(w)), p.size * 0.6);
          } else {
            const s = Math.max(1, Math.round(p.size * (1 - k * 0.5)));
            ctx.fillRect(Math.round(p.x), Math.round(p.y), s, s);
          }
          break;
        case "ring": {
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = Math.max(1, 4 * (1 - k));
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.max * Math.sqrt(k), 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
        case "smoke": {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          const r = p.size * (0.6 + k * 1.6);
          ctx.globalAlpha = 0.5 * (1 - k);
          ctx.fillStyle = p.color;
          ctx.fillRect(Math.round(p.x - r), Math.round(p.y - r), Math.round(r * 2), Math.round(r * 2));
          break;
        }
        case "text": {
          ctx.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
          ctx.font = `${p.size}px "BL Pixel", monospace`;
          ctx.textAlign = "center";
          ctx.fillStyle = "#1A1222";
          const y = p.y - 50 * Math.sqrt(k);
          ctx.fillText(p.text, p.x + 2, y + 2);
          ctx.fillStyle = p.color;
          ctx.fillText(p.text, p.x, y);
          break;
        }
        case "orb": {
          // quadratic arc from a to b through a lifted control point
          const t = Math.min(1, k * 1.0);
          const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
          const x = (1 - e) * (1 - e) * p.ax + 2 * (1 - e) * e * p.cx + e * e * p.bx;
          const y = (1 - e) * (1 - e) * p.ay + 2 * (1 - e) * e * p.cy + e * e * p.by;
          p.trail.push([x, y]);
          if (p.trail.length > 10) p.trail.shift();
          p.trail.forEach(([tx, ty], j) => {
            const a = (j + 1) / p.trail.length;
            ctx.globalAlpha = a * 0.6;
            ctx.fillStyle = p.color;
            const s = Math.max(2, Math.round(p.size * a));
            ctx.fillRect(Math.round(tx - s / 2), Math.round(ty - s / 2), s, s);
          });
          ctx.globalAlpha = 1;
          ctx.fillStyle = "#fff";
          ctx.fillRect(Math.round(x - p.size / 2), Math.round(y - p.size / 2), p.size, p.size);
          ctx.fillStyle = p.color;
          ctx.fillRect(Math.round(x - p.size / 2 - 2), Math.round(y - 2), p.size + 4, 4);
          if (Math.random() < 0.5) spark(x, y, p.color, 40);
          if (k >= 0.98 && !p.hit) {
            p.hit = true;
            burst(p.bx, p.by, [p.color, "#fff"], reduced ? 6 : 16, { speed: 220 });
            if (p.onHit) { try { p.onHit(); } catch (err) { console.error(err); } }
          }
          break;
        }
        case "bolt": {
          ctx.globalAlpha = 1 - k;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 3;
          ctx.shadowColor = p.color;
          ctx.shadowBlur = 12;
          ctx.beginPath();
          p.pts.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.stroke();
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.shadowBlur = 0;
          break;
        }
        default:
          break;
      }
    }
    ctx.globalAlpha = 1;
    if (parts.length) requestAnimationFrame(loop);
    else { running = false; ctx.clearRect(0, 0, W, H); }
  }

  function spark(x, y, color, speed) {
    const a = Math.random() * Math.PI * 2, v = (speed || 120) * (0.4 + Math.random());
    add({ kind: "spark", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 60, drag: 2, size: 3, color: pick(color), age: 0, life: 0.4 + Math.random() * 0.3 });
  }
  function burst(x, y, color, n, o) {
    o = o || {};
    n = reduced ? Math.min(6, n || 20) : (n || 20);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (o.speed || 260) * (0.3 + Math.random() * 0.9);
      add({ kind: "spark", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (o.up || 0), g: o.gravity == null ? 380 : o.gravity,
        drag: 1.4, size: o.size || (3 + Math.random() * 3) | 0, color: pick(color), age: 0, life: (o.life || 0.8) * (0.6 + Math.random() * 0.6) });
    }
  }
  function ring(x, y, color, max) {
    add({ kind: "ring", x, y, color, max: max || 80, age: 0, life: 0.55 });
  }
  function text(x, y, str, color, size) {
    add({ kind: "text", x, y, text: str, color: color || "#ffd447", size: size || 14, age: 0, life: 1.2 });
  }
  function confetti(n, colors) {
    n = reduced ? 20 : (n || 140);
    colors = colors || ["#B23CFF", "#FF3EB5", "#FFD447", "#3D7BFF", "#6FCF4A", "#FF7A2F", "#ffffff"];
    for (let i = 0; i < n; i++) {
      add({ kind: "confetti", x: Math.random() * W, y: -20 - Math.random() * H * 0.4, vx: (Math.random() - 0.5) * 80, vy: 60 + Math.random() * 120,
        g: 60, drag: 0.3, size: 6 + Math.random() * 6, rot: Math.random() * 6, spin: 4 + Math.random() * 8, color: pick(colors), age: 0, life: 3 + Math.random() * 2 });
    }
  }
  function smoke(x, y, n) {
    for (let i = 0; i < (n || 14); i++) {
      add({ kind: "smoke", x: x + (Math.random() - 0.5) * 40, y: y + (Math.random() - 0.5) * 30, vx: (Math.random() - 0.5) * 30, vy: -20 - Math.random() * 40,
        size: 6 + Math.random() * 8, color: i % 2 ? "#5a4a6a" : "#3a2b48", age: 0, life: 1 + Math.random() * 0.8 });
    }
  }
  function projectile(a, b, color, o) {
    o = o || {};
    const lift = o.lift == null ? 80 : o.lift;
    add({ kind: "orb", ax: a.x, ay: a.y, bx: b.x, by: b.y, cx: (a.x + b.x) / 2 + (Math.random() - 0.5) * 60, cy: Math.min(a.y, b.y) - lift,
      color: color || "#B23CFF", size: o.size || 8, trail: [], age: 0, life: o.time || 0.55, onHit: o.onHit });
  }
  function bolt(a, b, color) {
    const pts = [[a.x, a.y]];
    const n = 9;
    for (let i = 1; i < n; i++) {
      const t = i / n;
      pts.push([a.x + (b.x - a.x) * t + (Math.random() - 0.5) * 28, a.y + (b.y - a.y) * t + (Math.random() - 0.5) * 36]);
    }
    pts.push([b.x, b.y]);
    add({ kind: "bolt", pts, color: color || "#8fe9ff", age: 0, life: 0.25 });
  }
  function shake() {
    if (reduced || noFlash) return;
    document.body.classList.remove("quake");
    void document.body.offsetWidth;
    document.body.classList.add("quake");
    setTimeout(() => document.body.classList.remove("quake"), 520);
  }
  function center(el) {
    if (!el) return { x: W / 2, y: H / 2 };
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  window.FX = {
    burst, ring, text, confetti, smoke, projectile, bolt, shake, center, spark,
    get reduced() { return reduced; },
    setCalm(on) { reduced = mqReduced || !!on; },
    setFlash(on) { noFlash = !on; },
  };
})();
