// Liquid glass for an ordinary page: its bars, menus, trays, floating buttons
// and dialogs bend the real page behind them, as they do on iOS. Content
// cards stay plain. The same file in every app; what differs is in glass.js.
//
//   lens      each glass element gets an SVG displacement filter shaped to
//             it, used as its backdrop-filter. Only Chromium draws that;
//             elsewhere the CSS gives frosted glass with the same lit edges
//   shapes    a few flat shapes far apart behind the page
//   quality   the High and Low graphics setting
//
// While it is on, <html> has the class "liquid-glass" and each element it
// shapes has data-lens. For glass over a full-screen canvas, see
// liquid-glass.js.

/* ---- graphics quality: high is liquid, low is the plain CSS glass ---- */

const QUALITY_KEY = "uwu_quality";
const listeners = new Set();
let quality = null;

export function getQuality() {
  if (quality) return quality;
  try {
    quality = localStorage.getItem(QUALITY_KEY) === "low" ? "low" : "high";
  } catch {
    quality = "high";
  }
  return quality;
}

export function setQuality(value) {
  quality = value === "low" ? "low" : "high";
  try {
    localStorage.setItem(QUALITY_KEY, quality);
  } catch { /* kept for this visit */ }
  renderQuality();
  listeners.forEach((fn) => fn(quality));
}

export function onQuality(fn) {
  listeners.add(fn);
}

// Marks the chosen button. Call it again after drawing the picker in script.
export function renderQuality() {
  document.querySelectorAll("[data-glass-quality]").forEach((el) => {
    const on = el.dataset.glassQuality === getQuality();
    el.classList.toggle("active", on);
    el.setAttribute("aria-pressed", String(on));
  });
}

export function bindQuality() {
  document.addEventListener("click", (e) => {
    const pick = e.target.closest?.("[data-glass-quality]");
    if (pick) setQuality(pick.dataset.glassQuality);
  });
  addEventListener("storage", (e) => {
    if (e.key !== QUALITY_KEY) return;
    quality = null;
    renderQuality();
    listeners.forEach((fn) => fn(getQuality()));
  });
  renderQuality();
}

/* ---- the shapes: few, flat, and in the theme's own tint ---- */

const TILE = 460; // CSS px between one shape and the next

function shape(ctx, kind, line, fill) {
  ctx.lineWidth = 9;
  ctx.strokeStyle = line;
  ctx.fillStyle = fill;
  ctx.beginPath();
  if (kind === 0) ctx.arc(0, 0, 40, 0, Math.PI * 2);
  else if (kind === 1) ctx.roundRect(-36, -36, 72, 72, 18);
  else if (kind === 2) ctx.roundRect(-54, -18, 108, 36, 18);
  else {
    ctx.moveTo(0, -38);
    ctx.lineTo(38, 27);
    ctx.lineTo(-38, 27);
    ctx.closePath();
  }
  ctx.fill();
  ctx.stroke();
}

function createShapes() {
  const canvas = document.createElement("canvas");
  canvas.className = "glass-backdrop";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");
  let last = "";
  let queued = 0;

  function paint() {
    queued = 0;
    const css = getComputedStyle(canvas);
    const box = canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round((box.width || innerWidth) * ratio);
    const h = Math.round((box.height || innerHeight) * ratio);
    const look = [w, h, css.backgroundColor, css.color, css.outlineColor].join();
    if (look === last) return;
    last = look;
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = css.backgroundColor;
    ctx.fillRect(0, 0, w, h);
    ctx.lineJoin = "round";
    for (let row = 0; (row - 0.5) * TILE * ratio < h; row++) {
      for (let column = 0; (column - 1) * TILE * ratio < w; column++) {
        // One to a tile, every other row half a tile along, none in line.
        const n = column * 7 + row * 13;
        const x = (column + (row % 2 ? 0.05 : 0.55) + ((n * 5) % 9) / 40) * TILE;
        const y = (row + 0.3 + ((n * 3) % 8) / 32) * TILE;
        ctx.setTransform(ratio, 0, 0, ratio, x * ratio, y * ratio);
        ctx.rotate(((n % 12) * Math.PI) / 6);
        shape(ctx, (column + row * 3) % 4, css.color, css.outlineColor);
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  // The theme is attributes on the root or the body. Read again a little
  // later, in case the page fades its colours across.
  const queue = () => { queued ||= requestAnimationFrame(paint); };
  const themed = () => { queue(); setTimeout(queue, 350); };
  const watch = new MutationObserver(themed);
  watch.observe(document.documentElement, { attributes: true });
  watch.observe(document.body, { attributes: true });
  new ResizeObserver(queue).observe(canvas);
  paint();
}

/* ---- the lens ---- */

const SVG = "http://www.w3.org/2000/svg";
// The others accept an SVG filter behind an element and then draw nothing.
const BENDS = /Chrome\/\d/.test(navigator.userAgent);
const LARGE = 150; // px; glass this deep and wide counts as large

let sheet = null; // the <svg> the filters live in
const filters = new Map(); // size and shape to { id, node }
let count = 0;

// Red and green say how far each pixel's light is bent across and down: not
// at all in the middle, steeply at the rim, by the slope of a squircle.
function bendMap(w, h, r, bezel, flush) {
  const scale = Math.min(1, Math.sqrt(160000 / (w * h)));
  const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
  const canvas = Object.assign(document.createElement("canvas"), { width: cw, height: ch });
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(cw, ch);
  // A bar flush with the screen's sides only bends along its free edge.
  const wide = flush ? 200 : 0;
  const up = flush === "top" ? 200 : 0, down = flush === "bottom" ? 200 : 0;
  const hx = w / 2 + wide, hy = (h + up + down) / 2;
  for (let j = 0; j < ch; j++) {
    for (let i = 0; i < cw; i++) {
      const px = (i + 0.5) / scale - w / 2, py = (j + 0.5) / scale + up - hy;
      const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
      const mx = Math.max(qx, 0), my = Math.max(qy, 0), out = Math.hypot(mx, my);
      const x = Math.min(1, Math.max(0, -(Math.min(Math.max(qx, qy), 0) + out - r) / bezel));
      let nx = 0, ny = 0;
      if (out > 0) { nx = (mx / out) * Math.sign(px); ny = (my / out) * Math.sign(py); }
      else if (qx > qy) nx = Math.sign(px);
      else ny = Math.sign(py);
      const q = 1 - x;
      const bend = Math.min(1, (q * q * q) / Math.max(1 - q ** 4, 1e-3) ** 0.75 / 2.2);
      const at = (j * cw + i) * 4;
      image.data[at] = 128 - nx * bend * 127;
      image.data[at + 1] = 128 - ny * bend * 127;
      image.data[at + 2] = 128;
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function filterFor(w, h, r, flush) {
  const key = [w, h, r, flush].join();
  const had = filters.get(key);
  if (had) return had.id;
  const thick = Math.min(1, Math.max(0, (Math.min(w, h) - 40) / 200));
  const bezel = Math.max(4, Math.min(Math.min(w, h) / 2, 12 + 14 * thick));
  if (!sheet) {
    sheet = document.createElementNS(SVG, "svg");
    sheet.setAttribute("aria-hidden", "true");
    sheet.setAttribute("width", "0");
    sheet.setAttribute("height", "0");
    sheet.style.position = "absolute";
    document.body.append(sheet);
  }
  const node = document.createElementNS(SVG, "filter");
  const id = `lens-${++count}`;
  const set = (el, all) => { for (const [k, v] of Object.entries(all)) el.setAttribute(k, v); return el; };
  const box = { x: 0, y: 0, width: w, height: h };
  set(node, { id, ...box, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" });
  node.append(
    set(document.createElementNS(SVG, "feImage"), { href: bendMap(w, h, r, bezel, flush), ...box, preserveAspectRatio: "none", result: "bend" }),
    set(document.createElementNS(SVG, "feDisplacementMap"), {
      in: "SourceGraphic", in2: "bend", scale: 34 + 40 * thick, xChannelSelector: "R", yChannelSelector: "G",
    }),
  );
  sheet.append(node);
  filters.set(key, { id, node });
  return id;
}

function createLens(list) {
  const items = new Map(); // element to { under, id }
  const waiting = new Set();
  let queued = 0, rescan = true, on = false;

  const queue = () => { queued ||= requestAnimationFrame(work); };
  const sizes = new ResizeObserver((seen) => { seen.forEach((s) => waiting.add(s.target)); queue(); });

  function fit(el) {
    const it = items.get(el);
    const w = el.offsetWidth, h = el.offsetHeight;
    if (!it || !w || !h) return;
    const large = w >= LARGE && h >= LARGE;
    el.setAttribute("data-lens", ["on", large && "large", it.under && "under"].filter(Boolean).join(" "));
    if (!BENDS) return;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    const box = el.getBoundingClientRect();
    const flush = r === 0 && w >= innerWidth - 20 ? (box.top + h / 2 > innerHeight / 2 ? "bottom" : "top") : "";
    it.id = filterFor(w, h, Math.round(r), flush);
    el.style.setProperty("--lens-bend", `url(#${it.id})`);
  }

  function drop(el) {
    el.removeAttribute("data-lens");
    el.style.removeProperty("--lens-bend");
  }

  function work() {
    queued = 0;
    if (!on) return;
    if (rescan) {
      rescan = false;
      const found = new Map();
      for (const spec of list) {
        const { select, under = false } = typeof spec === "string" ? { select: spec } : spec;
        document.querySelectorAll(select).forEach((el) => found.set(el, under));
      }
      for (const el of items.keys()) {
        if (found.has(el)) continue;
        items.delete(el);
        sizes.unobserve(el);
        drop(el);
      }
      for (const [el, under] of found) {
        if (items.has(el)) continue;
        items.set(el, { under, id: "" });
        sizes.observe(el); // calls back at once, which fits it
      }
    }
    waiting.forEach(fit);
    waiting.clear();
    if (filters.size > 80) {
      const used = new Set([...items.values()].map((it) => it.id));
      for (const [key, f] of filters) if (!used.has(f.id)) { f.node.remove(); filters.delete(key); }
    }
  }

  new MutationObserver((changes) => {
    if (changes.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1))) { rescan = true; queue(); }
  }).observe(document.body, { childList: true, subtree: true });

  return (want) => {
    on = want;
    if (on) items.forEach((_, el) => waiting.add(el));
    else items.forEach((_, el) => drop(el));
    rescan = true;
    queue();
  };
}

/* ---- starting it ---- */

const match = (query) => matchMedia(query);

// lens    selectors of what is glass, or { select, under: true } for a bar
//         that has menus inside it
// shapes  false for a page with a background of its own
// chosen  for an app with a quality setting of its own: { get, on }
export function startGlass({ lens, shapes = true, chosen = null }) {
  const clearer = [match("(prefers-reduced-transparency: reduce)"), match("(forced-colors: active)")];
  const setLens = createLens(lens);
  const get = chosen?.get ?? getQuality;
  let drawn = false, slowed = false;

  function follow() {
    const on = get() !== "low" && !slowed && !clearer.some((q) => q.matches);
    if (on && shapes && !drawn) {
      drawn = true;
      createShapes();
    }
    document.documentElement.classList.toggle("liquid-glass", on);
    setLens(on);
  }

  // Two seconds of scrolling under about 25 frames a second: plain glass for
  // the rest of the visit. Choosing High again tries again.
  let last = 0, slow = 0, slowFor = 0, until = 0, timing = 0;
  function time(now) {
    const gap = last ? now - last : 16;
    last = now;
    if (gap < 1000) {
      slow += (gap - slow) * 0.05;
      slowFor = slow > 40 ? slowFor + gap : 0;
    }
    if (slowFor > 2000) {
      slowed = true;
      follow();
    }
    timing = now < until && !slowed ? requestAnimationFrame(time) : 0;
  }
  addEventListener("scroll", () => {
    if (slowed || !document.documentElement.classList.contains("liquid-glass")) return;
    until = performance.now() + 200;
    if (!timing) { last = 0; timing = requestAnimationFrame(time); }
  }, { passive: true, capture: true });

  const changed = () => { slowed = false; slow = slowFor = 0; follow(); };
  if (chosen) chosen.on(changed);
  else {
    bindQuality();
    onQuality(changed);
  }
  clearer.forEach((q) => q.addEventListener("change", follow));
  follow();
}
