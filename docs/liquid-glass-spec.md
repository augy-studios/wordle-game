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
| Pressed, it **flexes** and lights up from within | It swells on a spring, follows the finger a little, and brightens |
| Neighbouring glass **merges**: close together it joins by a curved neck, pulled apart the neck stretches, snaps and both spring back | The same, while something is opened, pressed or chosen. Section 5.4 |
| Small glass **flips between light and dark** with what is behind it | Not done. A page cannot read what is behind an element. The tint follows the site's light or dark mode, and is strong enough to read over either |
| Shadows deepen over text and fade over plain backgrounds | Not done, for the same reason. The shadow is soft throughout |
| A **slider** from ultra clear to fully tinted (iOS 27) | A High and Low setting. Section 6 |
| Reduce Transparency, Increase Contrast and Reduce Motion change it | Reduced transparency and forced colours turn it off. Reduced motion stops the flexing |

There are **no ripples**. iOS has none: its glass is still until it is touched
or moved. Nothing on a panel wobbles while it is being read, and a drop that
lands settles without a ring round it. The background
shapes in section 5.2 are this kit's own, and not something iOS has.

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
| `glass-blobs.js` | Buttons that join, stretch and snap, section 10. Copy it unchanged, next to `glass-page.js`, which starts it. |
| `liquid-glass.js` | The renderer for a full-screen canvas, section 11. Copy it unchanged, and only where there is such a canvas. |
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

**They turn slowly**, one turn in 45 to 69 seconds, each at its own pace and
every other one backwards. It is one CSS animation in about 20 small steps a
second, so no script runs and only the shapes' own corners of the page are
drawn again. Reduced motion holds them still. There is no circle among them,
as a turning circle looks still.

- No gradients, orbs or blobs. Flat fills and outlines in the theme's tint.
- Their colours come from the theme, so they follow it by themselves. They show
  only on High. To change them, set `color` and `--shape-fill` on
  `.glass-backdrop`.
- They sit after `body`, so a rule such as `.notice + .page` still holds.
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
- With both kinds of glass on one page, each sets the `liquid-glass` class on
  `<html>`. If the canvas glass can stop alone, put the class back in its
  `onChange`.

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

### 5.4 Drops that join, stretch and snap

`startGlass()` turns this on by itself. A page with only the canvas glass calls
`startBlobs()` from `glass-blobs.js` once. It finds its places in the page:

| Where | What happens |
| --- | --- |
| **An edge tray**: `.tray` with a `.tray-tab` and `.tray-buttons`, closed by the class `collapsed` | The buttons pour out of the tab joined together, the necks thin and snap, and each springs into place. Closing gathers them up again |
| **Small buttons side by side** in a tray, a header, a nav or a glass panel | A pressed one swells, follows the finger up to 11 px, and joins the neighbour it is pushed towards. Let go, it snaps back |
| **A row with one chosen button** (`.active`, `.selected`, `aria-pressed`, `aria-checked` or `aria-selected`) | The highlight leaves as a drop, and what it left behind follows and lands in it |

**How.** Every moving button is a rounded rectangle on springs. Their distances
are blended, so two close together share one outline with a curved neck, and
that outline becomes the `clip-path` of the container's `::before`, which wears
the glass while the buttons' own backgrounds are off. Over a canvas,
`liquid-glass.js` does the blending and this only moves the buttons.

- It runs only while something moves, and leaves no style behind. At rest the
  site's own CSS is in charge.
- It stays out of the way: a container that already uses `::before` or
  `::after`, or holds a menu that hangs from something further out, is left
  as it was.
- Colour swatches are left alone, as each has a colour of its own.
- On Low, and with reduced motion, the site's own transitions play instead.
- The labels stay real text and move with their drops.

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
does not for `--muted`, so labels on a bar use `--ink`. Large glass takes 86%,
which holds it for `--muted` too on most themes; measure, and raise it on a
dialog that falls short. More frost evens the
background out but does not change how light it is.

Tune with `--lens-tint`, `--lens-tint-large`, `--lens-light`, `--lens-edge` and
`--lens-drop`, on the root or on one element.

| When | What happens |
| --- | --- |
| Not Chromium | The lens gives frosted glass with lit edges |
| No WebGL2, or no `@property` | The canvas glass never starts |
| Graphics set to Low | Off, until it is set to High |
| `prefers-reduced-transparency`, or forced colours | Off, and back on if it changes |
| `prefers-reduced-motion` | The glass stays. No flexing, no drops, and the background shapes stand still |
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
  --lens-tint-large: color-mix(in srgb, var(--bg, #eef2f0) 86%, transparent);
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

/* A few flat shapes far apart behind the page, put there by glass-page.js.
   Opaque, so overlaps add up to nothing darker. Past 8% the muted text on the
   page itself drops under 4.5:1. */
.glass-backdrop {
  position: fixed;
  inset: 0;
  z-index: -1;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
  color: color-mix(in srgb, var(--brand-ink, #1f6b3d) 7%, var(--glass-page));
  --shape-fill: color-mix(in srgb, var(--brand-ink, #1f6b3d) 3.5%, var(--glass-page));
}
.glass-backdrop svg {
  position: absolute;
  width: 120px;
  height: 120px;
  margin: -60px 0 0 -60px;
  fill: var(--shape-fill);
  stroke: currentColor;
  stroke-width: 9;
  stroke-linejoin: round;
}
.liquid-glass .glass-backdrop { visibility: visible; }
/* About 20 small steps a second: smooth at this pace, and lighter than 60. */
.liquid-glass .glass-backdrop svg { animation: glass-turn 60s steps(1000) infinite; }
@keyframes glass-turn { to { rotate: 360deg; } }
@media (prefers-reduced-motion: reduce) {
  .liquid-glass .glass-backdrop svg { animation-play-state: paused; }
}

/* ---- drops: buttons that join, stretch and snap, by glass-blobs.js ---- */

/* The joined shape, on the container's ::before, stands in for the buttons'
   own backgrounds while they move. --drop-path is its outline. */
@property --drop-path {
  syntax: "*";
  inherits: false;
}
@property --drop-rim {
  syntax: "*";
  inherits: false;
}
.liquid-glass :is([data-drops="glass"], [data-drops="fill"])::before,
.liquid-glass [data-drops="glass"]::after {
  --drop-path: inherit;
  --drop-rim: inherit;
  content: "";
  position: absolute;
  inset: -28px;
  z-index: -1;
  margin: 0;
  pointer-events: none;
  background: var(--drop-fill);
  clip-path: var(--drop-path, inset(50%));
}
.liquid-glass [data-drops="glass"]::before {
  -webkit-backdrop-filter: blur(6px) saturate(1.5);
  backdrop-filter: blur(6px) saturate(1.5);
}
.liquid-glass [data-drops="glass"]::after {
  background: var(--lens-light-low);
  clip-path: var(--drop-rim, inset(50%));
}
.liquid-glass [data-drop][data-drop] { transition: none !important; }
.liquid-glass [data-drop][data-drop]:not([data-drop="keep"]) {
  border-color: transparent !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
}
.liquid-glass [data-drop=""][data-drop=""] { background: none !important; }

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
//   shapes    a few flat shapes far apart behind the page, slowly turning
//   quality   the High and Low graphics setting
//
// Buttons that join, stretch and snap like drops are in glass-blobs.js.
//
// While it is on, <html> has the class "liquid-glass" and each element it
// shapes has data-lens. For glass over a full-screen canvas, see
// liquid-glass.js.

import { startBlobs } from "./glass-blobs.js";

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

/* ---- the shapes: few, flat, slowly turning, in the theme's own tint ---- */

const SVG = "http://www.w3.org/2000/svg";
const TILE = 460; // CSS px between one shape and the next
// A hexagon, a square, a bar and a triangle. No circle: it would not seem to turn.
const SHAPES = [
  "M0-42 36-21V21L0 42-36 21V-21Z",
  "M-18-36H18A18 18 0 0 1 36-18V18A18 18 0 0 1 18 36H-18A18 18 0 0 1-36 18V-18A18 18 0 0 1-18-36Z",
  "M-36-18H36A18 18 0 0 1 36 18H-36A18 18 0 0 1-36-18Z",
  "M0-43 38 22H-38Z",
];

function createShapes() {
  const box = document.createElement("div");
  box.className = "glass-backdrop";
  box.setAttribute("aria-hidden", "true");
  document.documentElement.append(box); // after body, so its sibling rules still hold
  const made = new Set();

  // Adds what a larger window needs. The CSS colours and turns them.
  function fill() {
    for (let row = 0; (row - 0.5) * TILE < innerHeight; row++) {
      for (let column = 0; (column - 1) * TILE < innerWidth; column++) {
        if (made.has(`${row},${column}`)) continue;
        made.add(`${row},${column}`);
        // One to a tile, every other row half a tile along, none in line.
        const n = column * 7 + row * 13;
        const svg = document.createElementNS(SVG, "svg");
        svg.setAttribute("viewBox", "-60 -60 120 120");
        svg.style.left = `${(column + (row % 2 ? 0.05 : 0.55) + ((n * 5) % 9) / 40) * TILE}px`;
        svg.style.top = `${(row + 0.3 + ((n * 3) % 8) / 32) * TILE}px`;
        // Each at its own pace and angle, every other one backwards.
        svg.style.animationDuration = `${45 + (n % 4) * 8}s`;
        svg.style.animationDelay = `${-(n % 12) * 4}s`;
        if (n % 2) svg.style.animationDirection = "reverse";
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", SHAPES[(column + row * 3) % 4]);
        svg.append(path);
        box.append(svg);
      }
    }
  }
  addEventListener("resize", fill);
  fill();
}

/* ---- the lens ---- */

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
  startBlobs();
}
```

## 10. glass-blobs.js

```js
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
```

## 11. liquid-glass.js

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
        // glass-blobs.js asks for a longer reach while drops are moving.
        const reach = Math.max(opt.mergeDistance, Number(list[0].group.getAttribute("data-drop-reach")) || 0);
        gl.uniform1f(at.uMerge, list.length > 1 ? reach : 0);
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

## 12. What goes wrong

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
| A tray no longer slides or unrolls | The press animation replaces the `transition` of glass buttons and links. Give the control its own again, with `scale 0.35s` added |
| Two rims, one inside the other | Another rule with `!important` is still drawing a border or a shadow |

Software rendering, in a headless browser or a virtual machine, is slow enough
for the governor to turn the canvas glass off. Set `governor: false` in
automated screenshots.

## 13. Checklist

- [ ] Only bars, menus, trays, floating controls and dialogs are glass. Cards
      are plain.
- [ ] No glass inside glass, but for a menu that hangs from a bar.
- [ ] In Chrome, the page bends at the edge of every bar as it scrolls under.
- [ ] In Safari and Firefox, the same bars are frosted with a lit top edge.
- [ ] The background shapes are few and far apart, on a phone too, and turn
      slowly. With reduced motion they stand still.
- [ ] A pressed control flexes and springs back. Nothing ripples.
- [ ] A tray's buttons pour out joined, snap apart and bounce into place, and
      close again. Opened and closed quickly, it ends where it should.
- [ ] Choosing in a picker moves the highlight across as a drop.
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
