# Liquid glass (portable)

Glass that behaves the way it does on iOS: bars, menus, trays, floating
buttons and dialogs that bend what is behind them through a rounded edge, are
lit from above, grow thicker as they grow larger, and flex when pressed. The
content under them stays plain. It follows Apple's published rules for Liquid
Glass and the look of iOS 27, as closely as a web page can.

No dependencies and no build step. The CSS glass a site has now becomes the
fallback.

## 1. What iOS does, and what this does

Apple's own rules, from the Human Interface Guidelines and the WWDC25 session
"Meet Liquid Glass", with what changed in iOS 27:

| On iOS | Here |
| --- | --- |
| Glass is a layer for **controls and navigation** that floats over the content. "Don't use Liquid Glass in the content layer." | The same. Cards, tables, lists and page sections are plain surfaces. Section 3 |
| **Lensing**: the edges bend the real content behind them | The same in Chromium, by an SVG displacement filter. Over a full-screen canvas, in every browser with WebGL2 |
| Never **glass on glass**: things on a panel use fills | The same. Buttons and fields in a panel keep ordinary fills |
| Larger glass is **thicker**: more bend, softer scattering, a deeper shadow | The same, by the element's size |
| Light from **straight above**, highlights on the top and bottom edges, a **darkened edge** round the glass (iOS 27) | The same |
| Complex content is **diffused more** than in iOS 26 (iOS 27) | More frost and tint than a clear lens would have |
| Pressed, it **flexes** and lights up from within | It swells on a spring and brightens |
| Neighbouring glass **merges** | Over a canvas only. An SVG filter shapes one element at a time |
| Small glass **flips between light and dark** with what is behind it | Not done. A page cannot read what is behind an element. The tint follows the site's light or dark mode, and is strong enough to read over either |
| Shadows deepen over text and fade over plain backgrounds | Not done, for the same reason. The shadow is soft throughout |
| A **slider** from ultra clear to fully tinted (iOS 27) | A High and Low setting. Section 6 |
| Reduce Transparency, Increase Contrast and Reduce Motion change it | Reduced transparency and forced colours turn it off. Reduced motion stops the flexing |

There are **no ripples**. iOS has none: its glass is still until it is touched
or moved. Nothing on a panel wobbles while it is being read.

Sources: Apple's [Materials](https://developer.apple.com/design/human-interface-guidelines/materials)
and [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/);
for iOS 27, [MacRumors](https://www.macrumors.com/2026/06/10/how-liquid-glass-is-changing-in-ios-27/)
and [liquidglassdesign.com](https://liquidglassdesign.com/blog/ios-27-liquid-glass-changes).

## 2. Two ways to draw it

| | The lens, `glass-page.js` | The canvas, `liquid-glass.js` |
| --- | --- | --- |
| For | Ordinary pages, maps included | A game or scene drawn on one full-screen canvas |
| Bends | The real page: text, pictures, map tiles, anything | That canvas, and nothing else |
| How | An SVG filter shaped to each element, as its `backdrop-filter` | A WebGL2 shader over a copy of the canvas |
| Works in | Chrome, Edge and other Chromium browsers, Android apps that run in them included | Every browser with WebGL2 |
| Elsewhere | Frosted glass with the same lit edges | The page's own CSS glass |

Safari and Firefox accept an SVG filter in `backdrop-filter` and then draw
nothing for it, and `@supports` cannot tell. Every browser on an iPhone is
Safari underneath, so an iPhone gets frosted glass from the lens.

**Text on the glass never bends.** Only what is behind it does.

## 3. What is glass and what is not

1. **List the glass a site has.** Search the CSS for `backdrop-filter`, and for
   the shared class (`.glass`) in the markup and scripts.
2. **Sort each one:**

| Glass | Plain |
| --- | --- |
| Sticky and fixed bars, sidebars that float over content | Cards, tiles, stat boxes, list rows, tables |
| Menus, dropdowns, search suggestions, tooltips, toasts | Page sections and forms |
| Edge trays, floating buttons, map and game controls | Search boxes and buttons that sit in the page |
| Dialogs, sheets and side panels | Anything inside another piece of glass |

3. **Plain means calm.** Content cards take the `--card` fill and
   `--card-shadow`, with no `backdrop-filter`, on High and Low alike:

```css
.card { background: var(--card); box-shadow: var(--card-shadow); backdrop-filter: none; -webkit-backdrop-filter: none; }
```

   Where cards and panels share a class, leave the class for the panels and
   override it for the cards.
4. **Tint only what matters.** One primary button may take the brand colour.
   When everything is tinted, nothing stands out.

## 4. The files

| File | What it is |
| --- | --- |
| `liquid-glass.css` | Section 8. Copy it unchanged. |
| `glass-page.js` | The lens, the background shapes and the High and Low setting, section 9. Copy it unchanged. |
| `liquid-glass.js` | The renderer for a full-screen canvas, section 10. Copy it unchanged, and only where there is such a canvas. |
| `glass.js` | A few lines of your own, below: what is glass here. |

Load `liquid-glass.css` before the site's own CSS, and `glass.js` as a module.
If the site has a service worker, **add every new file to its precache list**
and bump its version.

## 5. Wiring

### 5.1 An ordinary page

```js
import { startGlass } from "./glass-page.js";

startGlass({
  lens: [
    { select: ".site-header", under: true }, // a menu hangs inside it
    ".dropdown", ".tray-tab", ".tray .glass-btn", ".modal", ".toast",
  ],
});
```

- Elements that come and go are found by themselves. A new size gets a new
  filter.
- **`under: true`** is for glass that has other glass inside it, such as a bar
  with a dropdown. Its own glass moves to `::before`, so the bar needs a
  `position` and a `z-index`, and no `::before` of its own.
- `shapes: false` leaves out the background shapes, for a page with a map, a
  scene or a picture of its own.

**What an element can see.** A `backdrop-filter` only sees up to the nearest
ancestor that has a `backdrop-filter`, `filter`, `opacity` under 1, `mask`,
`clip-path` or blend mode. Under one of those the glass goes blank. The usual
culprit is a dialog's backdrop, so on High let it dim and nothing else:

```css
.liquid-glass .modal-backdrop {
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  transition: background-color 0.2s ease, visibility 0s linear 0s;
}
.liquid-glass .modal-backdrop.hidden {
  opacity: 1;
  background-color: transparent;
  transition: background-color 0.18s ease, visibility 0s linear 0.18s;
}
```

The dialog itself may still fade and slide. Its own `opacity` does no harm.

### 5.2 The shapes behind the page

Glass over one flat colour has nothing to bend, so `glass-page.js` puts a few
flat shapes behind the page: one every 460 px or so, which is about five on a
desktop screen and two on a phone. **Keep them few and far apart.** They are a
hint of texture and not a pattern.

- No gradients, orbs or blobs. Flat fills and outlines in the theme's tint.
- They are drawn again when the theme, the mode or the window changes, and
  show only on High.
- The page's colour has to be on `body`, with none on `html`, or `body` paints
  over them.
- The outline is 7% ink. Past 8%, muted text on the page drops under 4.5:1.

### 5.3 A full-screen canvas

```js
import { createLiquidGlass } from "./liquid-glass.js";

const glass = createLiquidGlass({
  source: () => sceneCanvas,
  layers: [
    { host: "body", z: 1, select: ".toolbar button, .score" },
    { host: "#settings-backdrop", z: -1, select: ".dialog", blocks: true },
  ],
  merge: [".toolbar"],
});

function frame(now) {
  drawScene();
  glass.frame(now); // straight after, in the same task
  requestAnimationFrame(frame);
}
```

- **`glass.frame()` must follow the drawing in the same task.** A WebGL
  canvas's picture is thrown away once the task ends. Called any later, the
  glass bends black.
- The canvas must cover the viewport. The source is stretched to it, top left
  to bottom right.
- **Everything glass must stack above the glass canvas** (`z`), or its label
  vanishes under its own glass.
- A dialog that opens over other glass needs a layer of its own, hosted by its
  full-screen backdrop, with `z: -1`: over the dimming and under the panel.
  The host must be a stacking context with no transform. `blocks: true` keeps
  touches off the glass beneath.
- The canvas cannot see DOM. Glass that slides over DOM content belongs to the
  lens, and stays out of `layers`.
- `merge` names containers whose glass melts together when closer than half of
  `mergeDistance`. One group holds up to 12 shapes.
- A page that draws only now and then sets `live: false`, calls `start()`, and
  calls `invalidate()` when its picture changes.
- An image or video from another origin needs CORS headers.

| Option | Default | What it does |
| --- | --- | --- |
| `source` | none | Returns the canvas, video or image behind the glass, or `null` to skip a frame |
| `layers` | one, on `body`, for `[data-glass]` | `{ host, z, select, blocks }`, bottom to top |
| `merge` | `[]` | Selectors of containers whose glass melts together |
| `mergeDistance` | `14` | How far apart shapes start to reach for each other, px |
| `maxDpr` | `2` | The sharpest the glass is drawn |
| `light` | `[0, -1]` | Towards the light, y down. The default is straight up |
| `shade` | `0.7` | How strong the shadow is |
| `live` | `true` | `false` draws only when something changes |
| `governor` | `true` | Steps down on a slow device, section 7 |
| `onChange` | none | Called with `true` or `false` as the liquid starts or stops |

| Method | What it does |
| --- | --- |
| `frame(now)` | Draws one frame |
| `start()` | Runs its own loop instead |
| `invalidate()` | With `live: false`, says the picture changed |
| `setEnabled(on)` | For the quality setting |
| `active` | Whether it is drawing now |
| `destroy()` | Removes everything it added |

Each element's tint and frost are two custom properties:

```css
.toolbar button { --lg-tint: color-mix(in srgb, var(--bg) 46%, transparent); }
.score { --lg-tint: color-mix(in srgb, var(--bg) 64%, transparent); --lg-frost: 6; }
.dialog { --lg-tint: color-mix(in srgb, var(--bg) 72%, transparent); --lg-frost: 14; }
```

**The optics.** The surface rises from the rim along `(1 - (1 - x)^4)^(1/4)`,
steep at the rim and level in the middle with no visible line. Light bends
through it by Snell's law. The lens uses the slope of the same curve.

## 6. The High and Low setting

Every site offers it, in its settings window, or in the theme window where
there is no settings window. High is liquid glass and the default. Low is the
plain frosted CSS glass, and no filter or shader is built.

```html
<p class="theme-section-label">Graphics</p>
<div class="mode-toggle" role="group" aria-label="Graphics quality">
  <button class="mode-btn" type="button" data-glass-quality="high" aria-pressed="true">High</button>
  <button class="mode-btn" type="button" data-glass-quality="low" aria-pressed="false">Low</button>
</div>
<p class="mode-note">High is liquid glass. Low is plain frosted glass, for a slower device.</p>
```

`glass-page.js` handles the buttons and keeps the choice in this browser, as
`uwu_quality`. A picker drawn by script needs `renderQuality()` once it is in
the page. Check that the site's own handler for `.mode-btn` ignores a button
with no `data-mode`.

A site that has a quality setting already uses that one: pass
`chosen: { get, on }` to `startGlass`, or call `setEnabled()`.

## 7. Reading, falling back and cost

**Reading comes first.** Anything can scroll under a bar, so measure text
against the brightest and the darkest thing that can: 4.5:1 for text, 3:1 for
icons. The default tint, 62% of the page colour, holds that for `--ink`. It
does not for `--muted`, so labels on a bar use `--ink`. More frost evens the
background out but does not change how light it is.

Tune with `--lens-tint`, `--lens-tint-large`, `--lens-light`, `--lens-edge` and
`--lens-drop`, on the root or on one element.

| When | What happens |
| --- | --- |
| Not Chromium | The lens gives frosted glass with lit edges |
| No WebGL2, or no `@property` | The canvas glass never starts |
| Graphics set to Low | Off, until it is set to High |
| `prefers-reduced-transparency`, or forced colours | Off, and back on if it changes |
| `prefers-reduced-motion` | The glass stays. No flexing |
| About 2 s under 25 frames a second | The canvas glass drops to fewer pixels, then off. The lens goes plain for the visit |
| The GPU drops the context, or a shader fails | The canvas glass turns off, with a warning in the console |

`<html>` has the class `liquid-glass` only while the glass is on. Everything
else is the CSS glass the site already had.

**Cost.** A lens costs one filter pass over its own area whenever what is
behind it changes, so a few bars and buttons are cheap and a screen full of
glass is not. That is one more reason for keeping cards plain.

## 8. liquid-glass.css

```css
/* Liquid glass, for glass-page.js and liquid-glass.js. Everything waits for
   the liquid-glass class on the root, so a page's plain CSS glass shows
   until then, on the Low setting, and wherever the liquid cannot run. */

/* ---- content cards: plain, calm surfaces, never glass ---- */
:root {
  --glass-page: color-mix(in srgb, var(--brand, #ccffcc) 10%, var(--bg, #eef2f0));
  --card: color-mix(in srgb, #ffffff 72%, var(--glass-page));
  --card-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
}
:root[data-mode="dark"] {
  --card: color-mix(in srgb, #ffffff 6%, var(--glass-page));
  --card-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
}

/* ---- the lens: glass over the real page, by glass-page.js ---- */

/* The bend, set by the script where the browser can do it. */
@property --lens-bend {
  syntax: "*";
  inherits: false;
}
:root {
  --lens-tint: color-mix(in srgb, var(--bg, #eef2f0) 62%, transparent);
  --lens-tint-large: color-mix(in srgb, var(--bg, #eef2f0) 78%, transparent);
  --lens-light: rgba(255, 255, 255, 0.9);
  --lens-light-low: rgba(255, 255, 255, 0.5);
  --lens-edge: rgba(0, 0, 0, 0.12);
  --lens-drop: rgba(0, 0, 0, 0.1);
}
:root[data-mode="dark"] {
  --lens-light: rgba(255, 255, 255, 0.42);
  --lens-light-low: rgba(255, 255, 255, 0.2);
  --lens-edge: rgba(0, 0, 0, 0.5);
  --lens-drop: rgba(0, 0, 0, 0.34);
}
/* Light from straight above: a bright line on the top edge, a fainter one
   on the bottom, a thin dark edge round both, and a soft shadow. */
.liquid-glass [data-lens] {
  --lens-lit: inset 0 1px 0.5px var(--lens-light), inset 0 -1px 0.5px var(--lens-light-low), 0 0 0 0.75px var(--lens-edge);
  background-color: var(--lens-tint) !important;
  border-color: transparent !important;
  -webkit-backdrop-filter: blur(7px) saturate(1.5) !important;
  backdrop-filter: blur(4px) var(--lens-bend,) blur(1.5px) saturate(1.5) !important;
  box-shadow: var(--lens-lit), 0 4px 14px var(--lens-drop) !important;
}
/* Larger glass is thicker: more frost and tint, and a deeper shadow. */
.liquid-glass [data-lens~="large"] {
  background-color: var(--lens-tint-large) !important;
  -webkit-backdrop-filter: blur(14px) saturate(1.5) !important;
  backdrop-filter: blur(9px) var(--lens-bend,) blur(2px) saturate(1.5) !important;
  box-shadow: var(--lens-lit), 0 14px 40px var(--lens-drop) !important;
}
/* A bar that holds menus wears its glass on ::before. On the bar itself, it
   would become the only thing the menus inside it could see and bend. */
.liquid-glass [data-lens~="under"] {
  background-color: transparent !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
}
.liquid-glass [data-lens~="under"]::before {
  --lens-bend: inherit;
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  pointer-events: none;
  background-color: var(--lens-tint);
  -webkit-backdrop-filter: blur(7px) saturate(1.5);
  backdrop-filter: blur(4px) var(--lens-bend,) blur(1.5px) saturate(1.5);
}
/* Pressed, a control flexes and lights up. */
.liquid-glass :is(button, a, [role="button"])[data-lens] {
  transition: scale 0.35s cubic-bezier(0.3, 1.9, 0.5, 1), background-color 0.2s ease;
}
.liquid-glass :is(button, a, [role="button"])[data-lens]:active {
  scale: 1.07;
  background-color: color-mix(in srgb, #ffffff 22%, var(--lens-tint)) !important;
}
@media (prefers-reduced-motion: reduce) {
  .liquid-glass :is(button, a, [role="button"])[data-lens]:active { scale: none; }
}

/* A few flat shapes far apart on the page, painted by glass-page.js in this
   element's own colours. */
.glass-backdrop {
  position: fixed;
  inset: 0;
  z-index: -1;
  width: 100%;
  height: 100%;
  pointer-events: none;
  visibility: hidden;
  transition: none;
  /* Opaque, so overlaps add up to nothing darker. Past 8% the muted text on
     the page itself drops under 4.5:1. */
  background-color: var(--glass-page);
  color: color-mix(in srgb, var(--brand-ink, #1f6b3d) 7%, var(--glass-page));
  outline-color: color-mix(in srgb, var(--brand-ink, #1f6b3d) 3.5%, var(--glass-page));
}
.liquid-glass .glass-backdrop { visibility: visible; }

/* ---- glass over a full-screen canvas, by liquid-glass.js ---- */

@property --lg-tint {
  syntax: "<color>";
  inherits: false;
  initial-value: transparent;
}
/* How frosted the middle is, in CSS px of blur. */
@property --lg-frost {
  syntax: "<number>";
  inherits: false;
  initial-value: 4;
}
.lg-canvas {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
/* The canvas draws all of this now. */
.liquid-glass [data-lg] {
  background: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
}
```

## 9. glass-page.js

```js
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
```

## 10. liquid-glass.js

```js
// Liquid glass: panels drawn as a real refracting liquid, in WebGL2, with no
// dependencies. The markup and the text stay ordinary DOM; this draws only
// the glass under them.
//
//   source     the picture behind the glass (a canvas, video or image that
//              covers the viewport) is copied in every frame
//   shapes     each glass element's box is read from the DOM and becomes a
//              signed distance field; neighbours in a merge group melt
//              together where they come close
//   optics     Snell refraction through a rounded bezel, colour fringing,
//              frost, a rim light and a soft shadow
//   touch      a pressed control swells and springs back, lit from inside
//
// While it draws, <html> has the class "liquid-glass" and each element it
// draws has data-lg. Without WebGL2, or when it is turned off, neither is
// true and the page's own CSS glass shows instead.

const MAX_SHAPES = 12; // in one merge group
const PAD = 44; // room round a shape for its shadow, CSS px

const DEFAULTS = {
  source: () => null,
  // Bottom to top: { host, select, z, blocks }. The first is the page's own
  // layer. blocks: true keeps pointers off the layers under it, for modals.
  layers: [{ host: "body", select: "[data-glass]", z: 1 }],
  merge: [], // containers whose glass melts together
  mergeDistance: 14, // CSS px; shapes closer than half of this join up
  maxDpr: 2,
  light: [0, -1], // towards the light, y down
  shade: 0.7, // how strong the shadow is
  live: true, // the source changes every frame
  governor: true, // step down, then off, on a slow device
  onChange: () => {},
};

/* ---- shaders ---- */

const VERT = `#version 300 es
uniform vec4 uBounds;
uniform vec2 uView;
uniform float uFlip;
out vec2 vP;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vP = mix(uBounds.xy, uBounds.zw, c);
  vec2 n = vP / uView * 2.0 - 1.0;
  gl_Position = vec4(n.x, n.y * uFlip, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 vP;
out vec4 o;
uniform vec2 uView;
`;

// Distance to a box with four corner radii: tl, tr, br, bl.
const SDF = `
float box(vec2 p, vec2 h, vec4 r4) {
  float r = p.x > 0.0 ? (p.y > 0.0 ? r4.z : r4.y) : (p.y > 0.0 ? r4.w : r4.x);
  vec2 q = abs(p) - h + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}`;

const COPY = `${HEAD}
uniform sampler2D uTex;
void main() { o = vec4(texture(uTex, vP / uView).rgb, 1.0); }`;

const GLASS = `${HEAD}${SDF}
uniform sampler2D uBack;
uniform float uPx;
uniform float uScale;
uniform int uN;
uniform vec4 uRect[${MAX_SHAPES}];
uniform vec4 uRad[${MAX_SHAPES}];
uniform vec4 uTint[${MAX_SHAPES}];
uniform vec4 uFx[${MAX_SHAPES}]; // alpha, bezel, frost, thickness
uniform float uMerge;
uniform vec2 uLight;
uniform vec3 uTouch;
uniform float uFringe;
uniform float uShade;

struct Mat { vec4 tint; vec4 fx; };

float map(vec2 p, out Mat m) {
  float d = 1e5;
  m = Mat(uTint[0], uFx[0]);
  for (int i = 0; i < uN; i++) {
    float e = box(p - uRect[i].xy, uRect[i].zw, uRad[i]);
    float k = max(uMerge, 0.001);
    float t = clamp(0.5 + 0.5 * (d - e) / k, 0.0, 1.0);
    m.tint = mix(m.tint, uTint[i], t);
    m.fx = mix(m.fx, uFx[i], t);
    d = mix(d, e, t) - k * t * (1.0 - t);
  }
  return d;
}
float dist(vec2 p) { Mat m; return map(p, m); }

// Four taps of a cubic B-spline: smooth where plain filtering shows a grid.
vec4 cubic(sampler2D s, vec2 uv, vec2 size, float lod) {
  vec2 x = uv * size - 0.5, f = fract(x);
  x -= f;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (x - 0.5 + w1 / g0) / size, b = (x + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(s, a, lod) + g1.x * textureLod(s, vec2(b.x, a.y), lod))
    + g1.y * (g0.x * textureLod(s, vec2(a.x, b.y), lod) + g1.x * textureLod(s, b, lod));
}
vec3 behind(vec2 p, float blur) {
  float lod = max(log2(max(blur * uScale, 1.0)), 0.0);
  vec2 uv = clamp(p / uView, 0.001, 0.999);
  if (lod < 0.05) return textureLod(uBack, uv, 0.0).rgb;
  // Whole levels, mixed: a grid sized between two of them would crawl.
  int lo = int(lod);
  vec3 a = cubic(uBack, uv, vec2(textureSize(uBack, lo)), float(lo)).rgb;
  vec3 b = cubic(uBack, uv, vec2(textureSize(uBack, lo + 1)), float(lo + 1)).rgb;
  return mix(a, b, fract(lod));
}

void main() {
  vec2 p = vP;
  Mat m;
  float d = map(p, m);
  float cover = clamp(0.5 - d * uPx, 0.0, 1.0) * m.fx.x;

  // The shadow it drops, outside its own edge only.
  float shadow = 0.0, shade = uShade * mix(0.7, 1.2, m.fx.w);
  if (cover < 1.0) {
    float s = dist(p - vec2(0.0, 7.0));
    shadow = (1.0 - smoothstep(-14.0, 26.0, s)) * shade;
    shadow += exp(-max(d, 0.0) * 0.9) * uShade * 0.55;
    shadow *= m.fx.x;
  }
  if (cover <= 0.0) { o = vec4(0.0, 0.0, 0.0, shadow); return; }

  // The bezel: a squircle's profile, steep at the rim and flat inside.
  float bezel = max(m.fx.y, 1.0);
  float x = clamp(-d / bezel, 0.0, 1.0);
  vec2 g = vec2(0.0);
  float slope = 0.0, rise = 1.0;
  if (x < 1.0) {
    g = vec2(dist(p + vec2(0.7, 0.0)) - dist(p - vec2(0.7, 0.0)),
             dist(p + vec2(0.0, 0.7)) - dist(p - vec2(0.0, 0.7)));
    g /= max(length(g), 1e-4);
    float q = 1.0 - x, q4 = max(1.0 - q * q * q * q, 1e-3);
    rise = sqrt(sqrt(q4));
    slope = min(q * q * q / (rise * rise * rise), 3.5);
  }

  // Snell's law through that surface, then down through the glass.
  vec3 n = normalize(vec3(g * slope, 1.0));
  vec3 ray = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / 1.5);
  vec2 bend = ray.xy / -ray.z * bezel * (1.1 + rise) * mix(0.85, 1.25, m.fx.w);
  float blur = m.fx.z * mix(0.12, 1.0, smoothstep(0.0, 0.9, x));
  vec3 col;
  float far = length(bend);
  if (uFringe > 0.0 && far > 0.6) {
    col = vec3(behind(p + bend * (1.0 - uFringe), blur).r, behind(p + bend, blur).g,
               behind(p + bend * (1.0 + uFringe), blur).b);
  } else {
    col = behind(p + bend, blur);
  }
  col = max(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.3), 0.0);

  // Tinted in the middle, where text sits, and clearer towards the rim.
  float tint = m.tint.a * mix(0.3, 1.0, smoothstep(0.0, 0.75, x));
  col = mix(col, m.tint.rgb, tint);

  // Light: a sheen on the bezel, and a thin bright rim on the sides facing
  // the light and away from it.
  float face = dot(g, uLight);
  float soft = 1.0 - 0.65 * m.tint.a;
  col += (1.0 - x) * (1.0 - x) * (max(face, 0.0) * 0.16 - max(-face, 0.0) * 0.07);
  // A thin dark line just inside the bright one sets the edge off.
  col -= exp(-pow((d + 3.0) / 1.2, 2.0)) * 0.09;
  float rim = exp(-pow((d + 0.9) / 0.85, 2.0));
  col += rim * (0.16 + 0.75 * face * face * (face > 0.0 ? 1.0 : 0.6));

  // Lit from inside where it is pressed.
  vec2 away = p - uTouch.xy;
  col += exp(-dot(away, away) / 2600.0) * uTouch.z * 0.24 * soft;

  col = clamp(col, 0.0, 1.0);
  o = vec4(col * cover, cover + shadow * (1.0 - cover));
}`;

/* ---- small helpers ---- */

function program(gl, frag) {
  const p = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`liquid glass shader: ${gl.getShaderInfoLog(s)}`);
    }
    gl.attachShader(p, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`liquid glass program: ${gl.getProgramInfoLog(p)}`);
  }
  const at = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) ?? 0;
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(p, i).name;
    at[name.replace("[0]", "")] = gl.getUniformLocation(p, name);
  }
  return { p, at };
}

function texture(gl, w, h, format, filter, levels = 1) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fbo, w, h };
}

function free(gl, t) {
  if (!t) return;
  gl.deleteTexture(t.tex);
  gl.deleteFramebuffer(t.fbo);
}

// A computed colour, as "rgba(...)" or "color(srgb ...)", to 0..1.
function colour(text) {
  const n = text.match(/-?[\d.]+(?:e-?\d+)?%?/g)?.map((v) => (v.endsWith("%") ? parseFloat(v) / 100 : parseFloat(v)));
  if (!n || n.length < 3) return [0, 0, 0, 0];
  const by = text.startsWith("rgb") ? 255 : 1;
  return [n[0] / by, n[1] / by, n[2] / by, n[3] ?? 1];
}

function corner(text, w, h) {
  const v = parseFloat(text) || 0;
  return Math.min(text.includes("%") ? (v / 100) * Math.min(w, h) : v, Math.min(w, h) / 2);
}

const match = (query) => (typeof matchMedia === "function" ? matchMedia(query) : { matches: false });

/* ---- the glass ---- */

export function createLiquidGlass(options = {}) {
  const opt = { ...DEFAULTS, ...options };
  const root = document.documentElement;
  const clearer = [match("(prefers-reduced-transparency: reduce)"), match("(forced-colors: active)")];
  const still = match("(prefers-reduced-motion: reduce)");

  const canvas = document.createElement("canvas");
  canvas.className = "lg-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", {
    alpha: true, antialias: false, depth: false, stencil: false, powerPreference: "high-performance",
  });

  let wanted = true; // what the page asked for
  let broken = !gl || !("CSSPropertyRule" in window);
  let active = false;
  let tools = null; // programs and textures
  let level = 0; // how far the governor has stepped down
  let W = 1, H = 1, dpr = 1;
  let last = 0, slow = 0, slowFor = 0, loop = 0;
  let rescan = true, dirty = true, stale = true, busyUntil = 0, sinceMeasure = 0;
  const touch = { x: 0, y: 0, power: 0, target: 0 };
  let pressed = null;

  const layers = opt.layers.map((spec, i) => ({
    ...spec,
    host: typeof spec.host === "string" ? document.querySelector(spec.host) : spec.host,
    canvas: i === 0 ? canvas : null,
    items: new Map(), // element to its shape
    shapes: [], // the ones showing
  })).filter((l) => l.host);

  /* -- reading the page -- */

  // Everything a shape's look depends on is read from live styles.
  function adopt(el, layer) {
    const chain = [];
    for (let e = el; e && e !== layer.host && e !== document.body; e = e.parentElement) chain.push(getComputedStyle(e));
    const box = opt.merge.map((q) => el.closest(q)).find(Boolean) ?? el;
    return {
      el, chain, css: chain[0], group: box, press: 0, pressV: 0, seen: false,
      control: el.matches("button, a, [role=button]"),
      x: 0, y: 0, w: 0, h: 0, alpha: 1, radii: [0, 0, 0, 0], tint: [0, 0, 0, 0], frost: 0,
    };
  }

  function scan() {
    rescan = false;
    for (const layer of layers) {
      const found = new Set(layer.host.querySelectorAll(layer.select));
      for (const el of layer.items.keys()) {
        if (found.has(el)) continue;
        layer.items.delete(el);
        sizes.unobserve(el);
        el.removeAttribute("data-lg");
      }
      for (const el of found) {
        if (layer.items.has(el)) continue;
        layer.items.set(el, adopt(el, layer));
        sizes.observe(el);
        if (active) el.setAttribute("data-lg", "");
      }
    }
  }

  function measure(dt) {
    let moved = false;
    for (const layer of layers) {
      layer.shapes = [];
      for (const s of layer.items.values()) {
        const r = s.el.getBoundingClientRect();
        // Off screen counts as gone, so a long page pays for what shows.
        const gone = r.width < 1 || r.height < 1 || s.css.visibility === "hidden"
          || r.bottom < -PAD || r.top > H + PAD || r.right < -PAD || r.left > W + PAD;
        let alpha = gone ? 0 : 1;
        for (const css of gone ? [] : s.chain) alpha *= Number(css.opacity);
        if (alpha < 0.01) {
          moved ||= s.seen;
          s.seen = false;
          continue;
        }
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (!s.seen || x !== s.x || y !== s.y || r.width !== s.w || r.height !== s.h || alpha !== s.alpha) moved = true;
        Object.assign(s, { x, y, w: r.width, h: r.height, alpha, seen: true });
        const c = s.css;
        s.radii = [c.borderTopLeftRadius, c.borderTopRightRadius, c.borderBottomRightRadius, c.borderBottomLeftRadius]
          .map((v) => corner(v, r.width, r.height));
        const look = c.getPropertyValue("--lg-tint");
        if (look !== s.look) {
          s.look = look;
          s.tint = colour(look);
          moved = true;
        }
        const frost = Number(c.getPropertyValue("--lg-frost")) || 0;
        if (frost !== s.frost) {
          s.frost = frost;
          moved = true;
        }
        layer.shapes.push(s);
      }
    }
    // A pressed control swells, and springs back past flat when let go.
    for (const layer of layers) {
      for (const s of layer.shapes) {
        if (!s.control) continue;
        const goal = s === pressed && !still.matches ? 3.5 : 0;
        if (!goal && Math.abs(s.press) < 0.02 && Math.abs(s.pressV) < 0.5) {
          s.press = s.pressV = 0;
          continue;
        }
        const t = Math.min(dt, 1 / 30);
        s.pressV += ((goal - s.press) * 420 - s.pressV * 15) * t;
        s.press += s.pressV * t;
        moved = true;
      }
    }
    return moved;
  }

  /* -- touch -- */

  function under(x, y) {
    for (let i = layers.length - 1; i >= 0; i--) {
      for (const s of layers[i].shapes) {
        if (Math.abs(x - s.x) <= s.w / 2 && Math.abs(y - s.y) <= s.h / 2) return s;
      }
      if (layers[i].blocks && layers[i].shapes.length) return null;
    }
    return null;
  }

  const onMove = (e) => {
    if (active && touch.target) Object.assign(touch, { x: e.clientX, y: e.clientY });
  };
  const onDown = (e) => {
    if (!active) return;
    const hit = under(e.clientX, e.clientY);
    if (!hit) return;
    Object.assign(touch, { x: e.clientX, y: e.clientY, target: 1 });
    if (hit.control) pressed = hit;
    stir();
  };
  const onUp = () => {
    touch.target = 0;
    pressed = null;
  };

  /* -- watching for change -- */

  // Boxes are read every frame while something may be moving, and now and
  // then otherwise.
  const stir = () => { busyUntil = performance.now() + 700; };
  const sizes = new ResizeObserver(stir);
  const mutations = new MutationObserver((list) => {
    if (list.some((m) => m.type === "childList" && [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1 && n !== canvas))) rescan = true;
    stir();
  });
  const events = [
    [window, "pointermove", onMove], [window, "pointerdown", onDown], [window, "pointerup", onUp],
    [window, "pointercancel", onUp], [window, "resize", stir], [window, "scroll", stir],
    [document, "transitionrun", stir], [document, "transitionend", stir], [document, "animationstart", stir],
    [document, "pointerover", stir], [document, "focusin", stir],
  ];
  // Captured, since a scroll inside the page does not bubble.
  const listen = { passive: true, capture: true };

  /* -- GPU resources -- */

  function build() {
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    tools = {
      copy: program(gl, COPY),
      glass: program(gl, GLASS),
      source: null, sourceW: 0, sourceH: 0,
      back: null,
      laid: false, // back holds the picture alone
    };
  }

  function size() {
    const box = canvas.getBoundingClientRect();
    const w = Math.max(1, box.width || innerWidth), h = Math.max(1, box.height || innerHeight);
    const cap = level > 0 ? 1 : opt.maxDpr;
    const ratio = Math.min(window.devicePixelRatio || 1, cap);
    if (w === W && h === H && ratio === dpr && tools.back) return;
    [W, H, dpr] = [w, h, ratio];
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    // The picture behind only needs to be this sharp.
    const scale = Math.min(dpr, 1.5);
    const bw = Math.round(W * scale), bh = Math.round(H * scale);
    free(gl, tools.back);
    tools.back = texture(gl, bw, bh, gl.RGBA8, gl.LINEAR, Math.floor(Math.log2(Math.max(bw, bh))) + 1);
    tools.laid = false;
    dirty = true;
  }

  function draw(tool, target, w, h, set, bounds = [0, 0, W, H]) {
    gl.useProgram(tool.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, w, h);
    gl.uniform2f(tool.at.uView, W, H);
    gl.uniform4fv(tool.at.uBounds, bounds);
    gl.uniform1f(tool.at.uFlip, target ? 1 : -1);
    set(tool.at);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function bind(unit, tex, at) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(at, unit);
  }

  const box4 = (s) => [s.x, s.y, s.w / 2 + s.press, s.h / 2 + s.press];

  /* -- drawing -- */

  function upload(picture) {
    const w = picture.videoWidth || picture.naturalWidth || picture.width;
    const h = picture.videoHeight || picture.naturalHeight || picture.height;
    if (!w || !h) return false;
    gl.activeTexture(gl.TEXTURE0);
    if (tools.sourceW !== w || tools.sourceH !== h) {
      free(gl, tools.source);
      tools.source = texture(gl, w, h, gl.RGBA8, gl.LINEAR);
      tools.sourceW = w;
      tools.sourceH = h;
    }
    gl.bindTexture(gl.TEXTURE_2D, tools.source.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    tools.laid = false;
    return true;
  }

  // The picture into the texture the glass bends.
  function lay() {
    if (tools.laid) return;
    gl.disable(gl.BLEND);
    draw(tools.copy, tools.back.fbo, tools.back.w, tools.back.h, (at) => bind(0, tools.source.tex, at.uTex));
    mips();
    tools.laid = true;
  }

  function mips() {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tools.back.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  function groups(layer) {
    const by = new Map();
    for (const s of layer.shapes) {
      const list = by.get(s.group) ?? [];
      if (list.length < MAX_SHAPES) by.set(s.group, [...list, s]);
    }
    return by.values();
  }

  function paint(layer, target, w, h) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const dark = getComputedStyle(root).colorScheme.includes("dark");
    const length = Math.hypot(...opt.light) || 1;
    const picture = target ? tools.under.tex : tools.back.tex;
    for (const list of groups(layer)) {
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (const s of list) {
        bounds[0] = Math.min(bounds[0], s.x - s.w / 2 - PAD);
        bounds[1] = Math.min(bounds[1], s.y - s.h / 2 - PAD);
        bounds[2] = Math.max(bounds[2], s.x + s.w / 2 + PAD);
        bounds[3] = Math.max(bounds[3], s.y + s.h / 2 + PAD);
      }
      draw(tools.glass, target, w, h, (at) => {
        bind(0, picture, at.uBack);
        gl.uniform1f(at.uPx, w / W);
        gl.uniform1f(at.uScale, tools.back.w / W);
        gl.uniform1i(at.uN, list.length);
        gl.uniform4fv(at.uRect, list.flatMap(box4));
        gl.uniform4fv(at.uRad, list.flatMap((s) => s.radii.map((r) => r + s.press)));
        gl.uniform4fv(at.uTint, list.flatMap((s) => s.tint));
        gl.uniform4fv(at.uFx, list.flatMap((s) => {
          const half = Math.min(s.w, s.h) / 2;
          return [s.alpha, Math.min(half, Math.max(10, Math.min(24, Math.max(...s.radii)))), s.frost, Math.min(1, Math.max(0, (half - 24) / 120))];
        }));
        gl.uniform1f(at.uMerge, list.length > 1 ? opt.mergeDistance : 0);
        gl.uniform2f(at.uLight, opt.light[0] / length, opt.light[1] / length);
        gl.uniform3f(at.uTouch, touch.x, touch.y, touch.power);
        gl.uniform1f(at.uFringe, level > 0 ? 0 : 0.035);
        gl.uniform1f(at.uShade, (dark ? 0.34 : 0.17) * opt.shade);
      }, bounds);
    }
  }

  // Lower layers are drawn into the picture behind, so upper glass bends
  // them too. A texture cannot be read and drawn at once: they read a copy.
  function bake(layer) {
    const { back } = tools;
    if (tools.under?.w !== back.w || tools.under?.h !== back.h) {
      free(gl, tools.under);
      tools.under = texture(gl, back.w, back.h, gl.RGBA8, gl.LINEAR, Math.floor(Math.log2(Math.max(back.w, back.h))) + 1);
    }
    gl.disable(gl.BLEND);
    draw(tools.copy, tools.under.fbo, back.w, back.h, (at) => bind(0, back.tex, at.uTex));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tools.under.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    paint(layer, back.fbo, back.w, back.h);
    mips();
    tools.laid = false;
  }

  function sheet(layer) {
    if (!layer.canvas) {
      layer.canvas = document.createElement("canvas");
      layer.canvas.className = "lg-canvas";
      layer.canvas.setAttribute("aria-hidden", "true");
      layer.canvas.style.zIndex = layer.z ?? -1;
      layer.host.prepend(layer.canvas);
      layer.ink = layer.canvas.getContext("2d");
    }
    if (layer.canvas.width !== canvas.width || layer.canvas.height !== canvas.height) {
      layer.canvas.width = canvas.width;
      layer.canvas.height = canvas.height;
    }
  }

  function clear() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  // Draws one frame. Call it straight after the source is drawn, in the
  // same task: a WebGL source's picture is gone once the task ends.
  function frame(now = performance.now()) {
    const should = wanted && !broken && level < 2 && !clearer.some((q) => q.matches) && !gl.isContextLost();
    if (!should) return void show(false);
    const gap = last ? now - last : 16;
    const dt = Math.min(0.05, gap / 1000);
    last = now;

    try {
      if (!tools) build();
      if (rescan) scan();
      size();
      let moved = false;
      if (now < busyUntil || dirty || pressed || ++sinceMeasure > 20) {
        sinceMeasure = 0;
        moved = measure(dt);
        if (moved) stir();
      }
      touch.power += (touch.target - touch.power) * Math.min(1, dt * 12);
      const lit = touch.power > 0.01;
      if (active && !opt.live && !moved && !lit && !dirty) return;

      const picture = opt.source();
      if (!picture) return;
      // A still picture is copied in once, not every time a panel moves.
      if (opt.live || stale || !tools.source) {
        if (!upload(picture)) return;
        stale = false;
      }
      lay();
      dirty = false;

      const above = layers.slice(1).filter((l) => l.shapes.length);
      if (above.length) {
        // The page's own layer goes last: it is the canvas the others borrow.
        bake(layers[0]);
        above.forEach((l, i) => {
          sheet(l);
          clear();
          paint(l, null, canvas.width, canvas.height);
          l.ink.clearRect(0, 0, l.canvas.width, l.canvas.height);
          l.ink.drawImage(canvas, 0, 0);
          if (i < above.length - 1) bake(l);
        });
        lay();
      }
      clear();
      paint(layers[0], null, canvas.width, canvas.height);

      // An emptied layer gives its memory back.
      for (const l of layers.slice(1)) {
        if (!l.shapes.length && l.canvas?.width) l.canvas.width = l.canvas.height = 0;
      }
      show(true);
      if (opt.governor) govern(gap);
    } catch (cause) {
      console.warn("liquid glass is off:", cause);
      broken = true;
      show(false);
    }
  }

  // Two seconds under about 25 frames a second: fewer pixels first, then
  // back to plain CSS glass.
  function govern(gap) {
    if (gap > 1000) return; // a tab coming back, not a slow frame
    slow += (gap - slow) * 0.05;
    slowFor = slow > 40 ? slowFor + gap : 0;
    if (slowFor < 2000) return;
    level++;
    slow = slowFor = 0;
    dirty = true;
  }

  function show(on) {
    if (on === active) return;
    active = on;
    root.classList.toggle("liquid-glass", on);
    for (const l of layers) {
      for (const el of l.items.keys()) el.toggleAttribute("data-lg", on);
      if (!on && l.canvas) l.canvas.width = l.canvas.height = 0;
    }
    if (!on) W = 0; // sized afresh if it comes back
    opt.onChange(on);
  }

  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    tools = null;
    show(false);
  });

  if (!broken) {
    canvas.style.zIndex = layers[0].z ?? 1;
    layers[0].host.prepend(canvas);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden"] });
    mutations.observe(root, { attributes: true });
    events.forEach(([on, type, fn]) => on.addEventListener(type, fn, listen));
  }

  return {
    frame,
    get active() { return active; },
    // For a page with no drawing loop of its own.
    start() {
      const tick = (now) => { frame(now); loop = requestAnimationFrame(tick); };
      loop ||= requestAnimationFrame(tick);
    },
    // The source changed, where live is false.
    invalidate() { dirty = stale = true; },
    setEnabled(on) { wanted = Boolean(on); },
    destroy() {
      cancelAnimationFrame(loop);
      events.forEach(([on, type, fn]) => on.removeEventListener(type, fn, listen));
      mutations.disconnect();
      sizes.disconnect();
      wanted = false;
      show(false);
      layers.forEach((l) => l.canvas?.remove());
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
```

## 11. What goes wrong

| What you see | Why |
| --- | --- |
| A bar is tinted but nothing behind it shows or bends | An ancestor hides the page from it. Section 5.1 |
| A menu inside a bar is flat | The bar needs `under: true` |
| It is frosted and does not bend | The browser is not Chromium, or Graphics is on Low |
| No shapes behind the page | `html` has a background colour, or `body` has a `z-index`, `transform` or `filter` |
| A sticky bar scrolls away with the page | `body` has `height: 100%`, so it ends there. Use `min-height` |
| The canvas glass is black | `frame()` ran in a later task than the drawing. Section 5.3 |
| Labels are missing over a canvas | The element stacks under the glass canvas. Section 5.3 |
| Content under the canvas glass has vanished | It is DOM. Use the lens there |
| Two rims, one inside the other | Another rule with `!important` is still drawing a border or a shadow |

Software rendering, in a headless browser or a virtual machine, is slow enough
for the governor to turn the canvas glass off. Set `governor: false` in
automated screenshots.

## 12. Checklist

- [ ] Only bars, menus, trays, floating controls and dialogs are glass. Cards
      are plain.
- [ ] No glass inside glass, but for a menu that hangs from a bar.
- [ ] In Chrome, the page bends at the edge of every bar as it scrolls under.
- [ ] In Safari and Firefox, the same bars are frosted with a lit top edge.
- [ ] The background shapes are few and far apart, on a phone too.
- [ ] A pressed control flexes and springs back. Nothing ripples.
- [ ] Every label is there, sharp, selectable where it was, and in tab order.
- [ ] Focus outlines still show.
- [ ] Text passes contrast over the brightest and the darkest content, in light
      and dark mode.
- [ ] Graphics Low brings the CSS glass back at once, High the liquid, and the
      choice is there after a reload.
- [ ] Reduced motion stops the flexing. Reduced transparency and forced colours
      bring the CSS glass back.
- [ ] Resizing and rotating keep the glass fitted to its elements.
- [ ] It has been tried on a mid-range phone, not on a desktop alone.
