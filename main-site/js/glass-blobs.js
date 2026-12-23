// Buttons that behave like drops of liquid, as glass does on iOS: close
// together they join by a curved neck, and pulled apart the neck stretches,
// snaps, and both spring back. Only while something is opened, pressed or
// chosen: at rest every button is its own plain self, and nothing ripples.
//
//   trays     an edge tray's buttons pour out of its tab, and back in
//   presses   a pressed button swells, follows the finger a little, and
//             joins the neighbour it is pushed towards
//   pickers   the highlight leaves as a drop and lands on the new choice
//
// The joined shape is drawn by the container's ::before, clipped to the
// outline worked out here. See "drops" in liquid-glass.css.

const still = matchMedia("(prefers-reduced-motion: reduce)");
const root = document.documentElement;
const ready = () => root.classList.contains("liquid-glass") && !still.matches;

const PAD = 28; // px the drops may bulge past their container
const REACH = 30; // drops closer than half of this join
const PULL = 11; // the furthest a pressed button follows the finger

const BUTTON = "button, a[href], [role=button], [role=radio]";
const PICKER = ".mode-toggle, .segmented, [role=radiogroup]";
const CHOSEN = ".active, .selected, [aria-pressed=true], [aria-checked=true], [aria-selected=true]";

/* ---- the outline round a set of drops ---- */

function distance(d, x, y) {
  const r = Math.min(d.r, d.w / 2, d.h / 2);
  const qx = Math.abs(x - d.x) - d.w / 2 + r, qy = Math.abs(y - d.y) - d.h / 2 + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Each case of a grid cell's corners (1 top left, 2 top right, 4 bottom
// right, 8 bottom left inside) to the sides its outline enters and leaves by.
const CELL = [[], [3, 0], [0, 1], [3, 1], [1, 2], [3, 0, 1, 2], [0, 2], [3, 2], [2, 3], [2, 0], [0, 1, 2, 3], [2, 1], [1, 3], [1, 0], [0, 3], []];

function field(drops, reach, w, h, step) {
  const cols = Math.ceil(w / step) + 1, rows = Math.ceil(h / step) + 1;
  const at = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      let near = 1e3;
      for (const d of drops) {
        const next = distance(d, i * step, j * step);
        const mix = reach > 0.5 ? Math.max(reach - Math.abs(near - next), 0) / reach : 0;
        near = Math.min(near, next) - (mix * mix * reach) / 4;
      }
      // The outer ring stays outside, so every outline closes.
      at[j * cols + i] = i && j && i < cols - 1 && j < rows - 1 ? near : Math.max(near, 0.01);
    }
  }
  return { at, cols, rows, step };
}

function outline({ at, cols, rows, step }, level) {
  const next = new Map(), place = new Map();
  const cut = (a, b) => (level - a) / (b - a || 1e-6);
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const n = j * cols + i;
      const a = at[n], b = at[n + 1], c = at[n + cols + 1], d = at[n + cols];
      const sides = CELL[(a < level) | ((b < level) << 1) | ((c < level) << 2) | ((d < level) << 3)];
      if (!sides.length) continue;
      const id = [n * 2, (n + 1) * 2 + 1, (n + cols) * 2, n * 2 + 1];
      const spot = (s) => {
        if (place.has(id[s])) return;
        const x = s === 0 ? i + cut(a, b) : s === 1 ? i + 1 : s === 2 ? i + cut(d, c) : i;
        const y = s === 0 ? j : s === 1 ? j + cut(b, c) : s === 2 ? j + 1 : j + cut(a, d);
        place.set(id[s], `${(x * step).toFixed(1)} ${(y * step).toFixed(1)}`);
      };
      for (let k = 0; k < sides.length; k += 2) {
        spot(sides[k]);
        spot(sides[k + 1]);
        next.set(id[sides[k]], id[sides[k + 1]]);
      }
    }
  }
  let path = "";
  while (next.size) {
    const [start] = next.keys();
    let here = start, line = "";
    while (next.has(here)) {
      line += (line ? "L" : "M") + place.get(here);
      const then = next.get(here);
      next.delete(here);
      here = then;
    }
    path += `${line}Z`;
  }
  return path;
}

/* ---- springs ---- */

// A value on a spring. The further it has to go, the more it is held back,
// so that nothing overshoots by more than a few px.
function spring(value, stiff = 380) {
  return { v: value, to: value, speed: 0, stiff, damp: 0.5 };
}
function aim(s, to, over = 7) {
  const far = Math.abs(to - s.v);
  const ln = Math.log(Math.min(0.35, over / Math.max(far, 1)));
  s.to = to;
  s.damp = Math.min(0.9, -ln / Math.sqrt(Math.PI ** 2 + ln * ln));
}
function step(s, dt) {
  const times = Math.max(4, Math.ceil(dt / 0.008));
  for (let i = 0; i < times; i++) {
    const t = dt / times;
    s.speed += ((s.to - s.v) * s.stiff - s.speed * 2 * s.damp * Math.sqrt(s.stiff)) * t;
    s.v += s.speed * t;
  }
}
const resting = (s, near) => Math.abs(s.to - s.v) < near && Math.abs(s.speed) < near * 12;

/* ---- one container's drops, while they move ---- */

const busy = new Map(); // container to the scene playing in it
let ticking = 0, last = 0;

function tick(now) {
  const dt = Math.min(0.1, Math.max(0.004, (now - last) / 1000));
  last = now;
  for (const [box, scene] of busy) {
    if (!box.isConnected || !ready() || scene.frame(dt, now) === false) scene.end();
  }
  ticking = busy.size ? requestAnimationFrame(tick) : 0;
}

function play(box, scene) {
  busy.get(box)?.end();
  busy.set(box, scene);
  if (!ticking) {
    last = performance.now();
    ticking = requestAnimationFrame(tick);
  }
}

// Turns on the container's joined shape. kind: "glass" or "fill". A shape
// over a full-screen canvas is joined by liquid-glass.js, so "move" only.
function dress(box, kind, members, fill, plain) {
  const css = getComputedStyle(box);
  const before = { position: box.style.position, isolation: box.style.isolation };
  if (kind !== "move") {
    if (css.position === "static") box.style.position = "relative";
    box.style.isolation = "isolate";
    // One with a colour of its own keeps it, on top of the joined shape.
    const paints = members.map((el) => getComputedStyle(el).backgroundColor);
    box.style.setProperty("--drop-fill", fill || paints[0]);
    members.forEach((el, i) => el.setAttribute("data-drop", el === plain ? "keep" : kind === "glass" && paints[i] !== paints[0] ? "own" : ""));
  }
  box.setAttribute("data-drops", kind);
  return {
    draw(drops, reach, w, h) {
      if (kind === "move") return void box.setAttribute("data-drop-reach", reach.toFixed(1));
      const shifted = drops.map((d) => ({ ...d, x: d.x + PAD, y: d.y + PAD }));
      const map = field(shifted, reach, w + PAD * 2, h + PAD * 2, w * h > 60000 ? 4 : 3);
      const whole = outline(map, 0);
      box.style.setProperty("--drop-path", whole ? `path("${whole}")` : "inset(50%)");
      if (kind === "glass") box.style.setProperty("--drop-rim", whole ? `path(evenodd, "${whole}${outline(map, -1.3)}")` : "inset(50%)");
    },
    // Back to the buttons' own looks at once; only their shadows fade in.
    off() {
      members.forEach((el) => { el.style.transition = "none"; });
      void box.offsetWidth;
      members.forEach((el) => { el.style.transition = "box-shadow 0.25s"; });
      const quiet = members[0].style.transition; // as this browser writes it
      setTimeout(() => members.forEach((el) => {
        if (el.style.transition === quiet) el.style.transition = "";
      }), 280);
      box.removeAttribute("data-drops");
      box.removeAttribute("data-drop-reach");
      members.forEach((el) => el.removeAttribute("data-drop"));
      for (const p of ["--drop-path", "--drop-rim", "--drop-fill"]) box.style.removeProperty(p);
      Object.assign(box.style, before);
    },
  };
}

// Where an element sits in its container with nothing moving it.
function restOf(el, box) {
  const from = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  return {
    x: r.left - from.left - box.clientLeft + r.width / 2, y: r.top - from.top - box.clientTop + r.height / 2,
    w: r.width, h: r.height, r: parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0,
  };
}

const shown = (el) => el.offsetWidth > 0 && el.offsetHeight > 0;
const kindOf = (el) => (el.hasAttribute("data-lg") ? "move" : el.hasAttribute("data-lens") ? "glass" : "fill");
const clear = (color) => /^transparent$|, 0\)$|\/ 0\)$/.test(color);

// True where the joined shape would get in the way: the container already
// draws something with ::before or ::after, or making it positioned would
// move a menu that hangs from something further out.
function taken(box, kind) {
  if (kind === "move") return false;
  if (["::before", "::after"].some((p) => !/^(none|normal)$/.test(getComputedStyle(box, p).content))) return true;
  if (getComputedStyle(box).position !== "static") return false;
  const all = box.querySelectorAll("*");
  return all.length > 300 || [...all].some((el) => {
    if (getComputedStyle(el).position !== "absolute") return false;
    let up = el.parentElement;
    while (up !== box && getComputedStyle(up).position === "static") up = up.parentElement;
    return up === box;
  });
}

/* ---- trays ---- */

function pour(tray, open) {
  const tab = tray.querySelector(".tray-tab");
  const buttons = [...tray.querySelectorAll(".tray-buttons :is(button, a)")].filter(shown);
  if (!tab || !shown(tab) || !buttons.length || (!busy.has(tray) && taken(tray, kindOf(tab)))) return;
  // Measured open and still, whatever the tray's own CSS is halfway through.
  const members = [tab, ...buttons];
  const was = busy.get(tray)?.now?.();
  busy.get(tray)?.end();
  tray.style.transition = "none";
  tray.style.transform = "none";
  members.forEach((el) => Object.assign(el.style, { transition: "none", translate: "none", scale: "none", opacity: "1" }));
  const rests = members.map((el) => restOf(el, tray));
  const box = tray.getBoundingClientRect();
  const [home] = rests;
  const right = box.left + box.width / 2 > innerWidth / 2;
  const edge = right ? innerWidth - box.left : -box.left;
  // Tucked away, the tab stands at the screen's edge and the rest are in it.
  const tucked = { x: edge + (right ? -home.w / 2 : home.w / 2), y: home.y };
  const inside = { x: edge + (right ? 6 : -6), y: home.y };

  const kind = kindOf(tab);
  const look = dress(tray, kind, members);
  const drops = rests.map((rest, i) => {
    const shut = i ? inside : tucked;
    const from = was?.[i] ?? (open ? { ...shut, s: i ? 0.45 : 1 } : { x: rest.x, y: rest.y, s: 1 });
    const to = open ? { x: rest.x, y: rest.y, s: 1 } : { ...shut, s: i ? 0 : 1 };
    return {
      rest, el: members[i], x: spring(from.x, i ? 300 : 380), y: spring(from.y, 300), s: spring(from.s, 300), to,
      wait: i ? (open ? 0.03 + (i - 1) * 0.022 : (i - 1) * 0.012) : open ? 0 : 0.07,
    };
  });
  let age = 0, reach = REACH;

  function place() {
    for (const d of drops) {
      d.el.style.translate = `${(d.x.v - d.rest.x).toFixed(2)}px ${(d.y.v - d.rest.y).toFixed(2)}px`;
      d.el.style.scale = d.s.v.toFixed(3);
      if (d !== drops[0]) d.el.style.opacity = Math.max(0, Math.min(1, (d.s.v - 0.5) * 2.4)).toFixed(2);
    }
    look.draw(drops.filter((d) => d.s.v > 0.05).map((d) => {
      // Stretched along the way it is going.
      const along = Math.min(0.35, Math.abs(d.x.speed) / 2600), down = Math.min(0.35, Math.abs(d.y.speed) / 2600);
      return {
        x: d.x.v, y: d.y.v, r: d.rest.r * d.s.v,
        w: d.rest.w * d.s.v * (1 + along - down * 0.6), h: d.rest.h * d.s.v * (1 + down - along * 0.6),
      };
    }), reach, box.width, box.height);
  }

  play(tray, {
    now: () => drops.map((d) => ({ x: d.x.v, y: d.y.v, s: d.s.v })),
    frame(dt) {
      age += dt;
      let moving = false;
      for (const d of drops) {
        if (age < d.wait) { moving = true; continue; }
        if (!d.sent) {
          d.sent = true;
          aim(d.x, d.to.x, 5);
          aim(d.y, d.to.y, 7);
          aim(d.s, d.to.s, 0.08);
        }
        step(d.x, dt); step(d.y, dt); step(d.s, dt);
        if (!resting(d.x, 0.4) || !resting(d.y, 0.4) || !resting(d.s, 0.01)) moving = true;
      }
      // The necks thin out once they have had their stretch, and snap.
      const slack = Math.max(0, 1 - Math.max(0, age - (open ? 0.2 : 0.3)) / (open ? 0.42 : 0.2));
      reach = REACH * slack;
      place();
      return (moving || reach > 0.5) && age < 1.6;
    },
    end() {
      busy.delete(tray);
      look.off();
      tray.style.removeProperty("transform");
      members.forEach((el) => ["translate", "scale", "opacity"].forEach((p) => el.style.removeProperty(p)));
      void tray.offsetWidth; // lands on the tray's own CSS with no transition
      tray.style.removeProperty("transition");
    },
  });
  place();
}

function watchTrays() {
  document.querySelectorAll(".tray").forEach((tray) => {
    let shut = tray.classList.contains("collapsed");
    new MutationObserver(() => {
      const now = tray.classList.contains("collapsed");
      if (now === shut) return;
      shut = now;
      if (ready() && !root.classList.contains("tray-start-collapsed")) pour(tray, !now);
    }).observe(tray, { attributes: true, attributeFilter: ["class"] });
  });
}

/* ---- presses ---- */

// Small buttons side by side: in a tray, a bar, or floating as glass.
function groupOf(el) {
  if (el.closest(PICKER) || !el.closest(".tray, header, nav, .topbar, [data-lens], [data-lg]")) return null;
  if (el.closest("dialog, [role=dialog], .modal")) return null;
  const tray = el.closest(".tray");
  const box = tray ?? el.parentElement;
  const kind = kindOf(el);
  const paint = getComputedStyle(el).backgroundColor;
  if (kind === "fill" && clear(paint)) return null;
  const list = [...box.querySelectorAll(tray ? ".tray-tab, .tray-buttons :is(button, a)" : `:scope > :is(${BUTTON})`)].filter((b) => {
    if (!shown(b) || b.offsetHeight > 70 || b.offsetWidth > 260 || kindOf(b) !== kind) return false;
    const css = getComputedStyle(b);
    // Put on a layer of its own by the site: leave its stacking alone.
    return (css.zIndex === "auto" || css.position === "static") && (kind !== "fill" || css.backgroundColor === paint);
  });
  return list.length > 1 && list.includes(el) && !taken(box, kind) ? { box, kind, list, paint } : null;
}

function press(el, event) {
  const group = groupOf(el);
  if (!group || busy.has(group.box)) return;
  const { box, kind, list, paint } = group;
  const area = box.getBoundingClientRect();
  if (area.width * area.height > 260000) return;
  const rests = list.map((b) => restOf(b, box));
  const mine = list.indexOf(el);
  const look = dress(box, kind, list, kind === "fill" ? paint : "");
  const x = spring(0, 420), y = spring(0, 420), s = spring(1, 420);
  const own = { translate: el.style.translate, scale: el.style.scale };
  el.style.transition = "none";
  aim(s, kind === "move" ? 1.08 : 1.16, 0.05); // a canvas swells it as well
  let held = true, since = 0, reach = 0;

  const soft = (v) => PULL * Math.tanh(v / 42);
  const move = (e) => {
    if (e.pointerId !== event.pointerId) return;
    aim(x, soft(e.clientX - event.clientX), 4);
    aim(y, soft(e.clientY - event.clientY), 4);
  };
  const release = (e) => {
    if (e.pointerId !== event.pointerId || !held) return;
    held = false;
    since = 0;
    aim(x, 0, 4);
    aim(y, 0, 4);
    aim(s, 1, 0.06);
    stop();
  };
  const hold = (e) => e.preventDefault(); // a link would be picked up instead
  const stop = () => {
    removeEventListener("pointermove", move, true);
    removeEventListener("pointerup", release, true);
    removeEventListener("pointercancel", release, true);
    removeEventListener("dragstart", hold, true);
  };
  addEventListener("pointermove", move, true);
  addEventListener("pointerup", release, true);
  addEventListener("pointercancel", release, true);
  addEventListener("dragstart", hold, true);

  play(box, {
    frame(dt) {
      since += dt;
      step(x, dt); step(y, dt); step(s, dt);
      reach = held ? Math.min(REACH, reach + dt * 220) : reach * Math.exp(-dt * 7);
      el.style.translate = `${x.v.toFixed(2)}px ${y.v.toFixed(2)}px`;
      el.style.scale = s.v.toFixed(3);
      look.draw(rests.map((d, i) => (i === mine ? { ...d, x: d.x + x.v, y: d.y + y.v, w: d.w * s.v, h: d.h * s.v, r: d.r * s.v } : d)), reach, area.width, area.height);
      return el.isConnected && since < 12 && (held || reach > 0.5 || !resting(x, 0.3) || !resting(y, 0.3) || !resting(s, 0.008));
    },
    end() {
      busy.delete(box);
      stop();
      look.off();
      el.style.translate = own.translate;
      el.style.scale = own.scale;
    },
  });
}

/* ---- pickers ---- */

// Any row of buttons with exactly one chosen, whatever the site calls it.
function pickerOf(el) {
  const box = el.closest(PICKER) ?? el.parentElement;
  const all = [...box.querySelectorAll(BUTTON)].filter(shown);
  return all.length > 1 && all.length < 25 && all.filter((b) => b.matches(CHOSEN)).length === 1 ? box : null;
}
const chosenIn = (box) => [...box.querySelectorAll(BUTTON)].find((b) => b.matches(CHOSEN) && shown(b));

// The colour it is going to have, past the site's own fade.
function paintOf(el) {
  const held = el.style.transition;
  el.style.transition = "none";
  const { backgroundColor: fill, borderTopColor: line, borderTopWidth: width } = getComputedStyle(el);
  el.style.transition = held;
  return { fill, bare: clear(fill) && (clear(line) || width === "0px") };
}

function hop(box, from, to, before) {
  const { fill } = paintOf(to), left = paintOf(from);
  // Colour swatches keep their colour, so there is no highlight to move.
  if (clear(fill) || left.fill === before) return;
  busy.get(box)?.end();
  if (taken(box, "fill")) return;
  const area = box.getBoundingClientRect();
  if (!area.width || area.height > 420) return;
  const a = restOf(from, box), b = restOf(to, box);
  const look = dress(box, "fill", [from, to], fill, left.bare ? null : from);
  const lead = { x: spring(a.x, 330), y: spring(a.y, 330), w: spring(a.w, 330), h: spring(a.h, 330) };
  aim(lead.x, b.x, 6); aim(lead.y, b.y, 4); aim(lead.w, b.w, 6); aim(lead.h, b.h, 4);
  // What is left behind draws up into a small drop, then follows.
  const bead = Math.min(a.h, a.w) * 0.42;
  const tail = { x: spring(a.x, 240), y: spring(a.y, 240), w: spring(a.w * 0.8, 420), h: spring(a.h * 0.86, 420) };
  aim(tail.w, bead, 2); aim(tail.h, bead, 2);
  let age = 0, sent = false, joined = false;

  play(box, {
    frame(dt) {
      age += dt;
      if (age > 0.13 && !sent) { sent = true; aim(tail.x, b.x, 1); aim(tail.y, b.y, 1); }
      if (sent && !joined && Math.hypot(tail.x.v - lead.x.v, tail.y.v - lead.y.v) < Math.max(b.w, b.h) / 2) {
        joined = true; // it lands, and the drop wobbles
        lead.w.speed += 150; lead.h.speed -= 60;
        lead.w.damp = lead.h.damp = 0.32;
      }
      for (const s of [...Object.values(lead), ...Object.values(tail)]) step(s, dt);
      const rush = Math.min(0.22, Math.hypot(lead.x.speed, lead.y.speed) / 5000);
      const across = Math.abs(lead.x.speed) >= Math.abs(lead.y.speed);
      const drops = [{
        x: lead.x.v, y: lead.y.v, r: b.r,
        w: lead.w.v * (across ? 1 + rush : 1 - rush * 0.5), h: lead.h.v * (across ? 1 - rush : 1 + rush),
      }];
      if (!joined) drops.push({ x: tail.x.v, y: tail.y.v, w: tail.w.v, h: tail.h.v, r: 99 });
      look.draw(drops, joined ? 0 : 24, area.width, area.height);
      return age < 1.4 && !(joined && Object.values(lead).every((s) => resting(s, 0.4)));
    },
    end() {
      busy.delete(box);
      look.off();
    },
  });
}

/* ---- starting it ---- */

// Works out the rest from the page. On Low, or with reduced motion, the
// site's own CSS transitions play instead.
export function startBlobs() {
  watchTrays();
  addEventListener("pointerdown", (e) => {
    if (!ready() || e.button || !e.isPrimary) return;
    const el = e.target.closest?.(BUTTON);
    if (el && !el.disabled) press(el, e);
  }, true);
  addEventListener("click", (e) => {
    const el = ready() && e.target.closest?.(BUTTON), box = el && pickerOf(el);
    if (!box) return;
    const from = chosenIn(box), before = paintOf(from).fill;
    // Once the site's own click handlers have run.
    setTimeout(() => {
      const to = box.isConnected && chosenIn(box);
      if (from && to && from !== to && from.isConnected && ready()) hop(box, from, to, before);
    });
  }, true);
}
