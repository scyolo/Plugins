# Warm dashboard design system — extracted from `wb-proxy/dashboard.html`

Source: `D:\Develop\WorkBuddy\workbuddy2api-hub-v2.0.1\wb-proxy\dashboard.html`
(1,236,230 bytes / 21,838 lines, single inline-CSS + inline-JS file).

Everything below is copied verbatim from the file. Line references are given so
each value can be re-verified. Where the file has no such thing, it says
**ABSENT** instead of inventing a value.

---

## 0. Which token layer is actually live (read this first)

The file contains **four** token layers that stack. A reimplementation should copy
layer **B**, because B is the warm dashboard.

| Layer | Where | Selector | Status |
|---|---|---|---|
| **A** Shell base | L45–74, L75–99 | `:root` / `[data-theme="dark"]` | Overridden on `html` by layer C when `data-ui="next"` |
| **B** Analytics page (the warm dashboard) | L967–981, L982–994 | `#pageAnalytics` / `[data-theme="dark"] #pageAnalytics` | **Live, always.** Declared on the element itself, so it wins over C for its whole subtree |
| **C** "next" UI shell | L4630–4652, L4653–4673 | `html[data-ui="next"]` / `html[data-ui="next"][data-theme="dark"]` | Live by default (`next = true`, L27) — indigo/violet, **not** warm |
| **D** Theme presets | L1813–1816 (`claude`, `alibaba`, `material`, `miuix`) | JS `THEME_STYLES` object → inline vars | Only for classic UI; with `__NEXT_UI__` `applyStyle()` returns early (L1897) before touching vars |

Consequence worth knowing: under the shipped default (`data-ui="next"`), the
**shell** is indigo (`--accent:#4f46e5`) while the **analytics page** still renders
the warm Claude palette, because `#pageAnalytics{--bg:#efebe0; --accent:#a14427; …}`
is declared on the element and beats the inherited `html` values. That page-scoped
block is the design we want.

Two style blocks are shipped disabled with `media="not all"` and are switched to
`media="all"` only when `data-console-layout="on"` **and** `!__NEXT_UI__` (L1799–1803):
`#wb-alibaba-console` (L1380–1554), `#wb-console-v2` (L1555–1773). Their overrides
are recorded in §4.3 because they are the "single divided KPI strip" variant.

Colour notation: **all values are hex or `rgba()`**. There is **no `oklch`/`oklab`/
`hsl()` anywhere** in the file (grep confirms); the only non-hex colour function is
one `color-mix(in srgb, …)` at L1007.

---

## 1. Palette

### 1.1 Page, surfaces, borders, text — layer B (live warm dashboard)

Light (`#pageAnalytics`, L968–970):

| Token | Value | Role |
|---|---|---|
| `--bg` | `#efebe0` | page background (warm bone/paper) |
| `--panel` | `#ffffff` | card / panel surface |
| `--panel2` | `#e9e5d6` | inset surface: table head, chip track, bar track, hover row |
| `--panel3` | `#e0dbc9` | third elevation: ring/donut track, pressed surfaces |
| `--line` | `#d5cfbc` | 1px borders, gridlines, dashed separators |
| `--line2` | `#c5bfab` | hover border, tooltip border |
| `--fg` | `#1f1e1b` | primary text |
| `--fg2` | `#3d3d3a` | secondary strong text (values inside sub-rows) |
| `--dim` | `#625f57` | muted text, axis labels, labels |
| `--dim2` | `#87847a` | fainter text, tick labels, hints |

Dark (`[data-theme="dark"] #pageAnalytics`, L983–985):

| Token | Value |
|---|---|
| `--bg` | `#1f1e1b` |
| `--panel` | `#2d2c25` |
| `--panel2` | `#38362f` |
| `--panel3` | `#433f37` |
| `--line` | `#4f4b42` |
| `--line2` | `#5d584e` |
| `--fg` | `#edebe3` |
| `--fg2` | `#d6d3c9` |
| `--dim` | `#a5a29a` |
| `--dim2` | `#7c796f` |

Note that the dark ramp is the *same hue family rotated*: `#efebe0 → #1f1e1b`,
`#ffffff → #2d2c25`. Surfaces keep the warm cast (the dark greys are tinted
brown-olive, `#2d2c25`, not neutral grey).

### 1.2 Accent + semantic hues — layer B

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--accent` | `#a14427` | `#e88a68` | primary accent — terracotta/rust |
| `--accent-2` | `#c25f3d` | `#f0967a` | lighter accent, used for chart bars |
| `--accent-soft` | `rgba(161,68,39,.09)` | `rgba(232,138,104,.14)` | accent wash |
| `--green` | `#497035` | `#8fae78` | success |
| `--green-soft` | `rgba(73,112,53,.12)` | `rgba(143,174,120,.14)` | success wash |
| `--gold` | `#a0691c` | `#d9b25f` | warning |
| `--red` | `#b5473b` | `#d97b72` | danger |
| `--blue` | `#4f82b0` | `#8ab4d9` | info / cool partner |

Layer A (shell, same Claude preset) names these differently — same values, plus two
extra hues the analytics page does not redeclare:

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--accent` | `#a14427` | `#e88a68` | |
| `--accent-hover` | `#8a3a20` | `#f0967a` | |
| `--accent-soft` | `rgba(161,68,39,.09)` | `rgba(232,138,104,.14)` | |
| `--accent-selected-bg` | `rgba(161,68,39,.14)` | `rgba(232,138,104,.18)` | |
| `--bad-selected-bg` | `rgba(181,71,59,.12)` | `rgba(217,123,114,.16)` | |
| `--accent2` | `#497035` | `#8fae78` | success (same as `--green`) |
| `--accent2-soft` | `rgba(73,112,53,.12)` | `rgba(143,174,120,.15)` | |
| `--warn` | `#a0691c` | `#d9b25f` | warning (same as `--gold`) |
| `--warn-soft` | `rgba(183,121,31,.12)` | `rgba(217,178,95,.15)` | |
| `--think` | `#7d5c8a` | `#bfa3cc` | reasoning-token hue (muted violet) |
| `--think-soft` | `rgba(125,92,138,.10)` | `rgba(191,163,204,.15)` | |
| `--bad` | `#b5473b` | `#d97b72` | danger (same as `--red`) |
| `--bad-soft` | `rgba(181,71,59,.09)` | `rgba(217,123,114,.15)` | |
| `--on-accent` | `#fff` | `#fff` | text on accent fill |
| `--danger-bg` | `rgba(181,71,59,.14)` | `rgba(217,123,114,.15)` | |
| `--danger-border` | `rgba(181,71,59,.35)` | `rgba(217,123,114,.35)` | |

Alignment rule to copy: **`--accent2 === --green`, `--warn === --gold`, `--bad === --red`**
— it is the same three semantic colours under two naming schemes (the JS at L1905
does this mapping explicitly: `{'--green':'--accent2','--gold':'--warn','--red':'--bad'}`).
Pick one naming scheme.

### 1.3 Chart tokens

| Token | Light (painter) | Dark | Where defined |
|---|---|---|---|
| `--chart-bar` | `#c25f3d` | `#f0967a` | L974 / L989 (page layer) |
| `--chart-bar-soft` | `rgba(194,95,61,.55)` | `rgba(240,150,122,.5)` | L974 / L989 — **declared but never referenced** in JS or CSS |
| `--chart-line` | `#4f82b0` | `#8ab4d9` | L975 / L990 (page layer) |
| `--chart-axis` | `#1e293b` | `#cbd5e1` | L66 / L95 (shell layer only) |
| `--chart-text` | `#64748b` | `#94a3b8` | L66 / L95 (shell layer only) |
| `--chart-bar` (shell) | `#38bdf8` | `#38bdf8` | L66 / L95 — cool sky blue; **shadowed** on the dashboard page by `#c25f3d` |

Important: the chart code reads tokens off **`#pageAnalytics`**, not `document.documentElement`:

```js
const seriesColorHost = document.getElementById('pageAnalytics');
function seriesColor(i){
  return getComputedStyle(seriesColorHost || document.documentElement).getPropertyValue(i).trim();
}
```
(L20166–20169)

So on the warm dashboard the bars are `#c25f3d` (terracotta) and the line is
`#4f82b0` (steel blue) — **not** `#38bdf8`/`#a78bfa`. `renderUsageSeries` (L19297)
still reads `document.documentElement`, so that older canvas really does draw
`#38bdf8` bars unless the shell layer is overridden. Reimplementation: use the
page-layer values.

### 1.4 Elevation, overlay, terminal, misc (layer A/B)

```css
--shadow-sm:0 1px 2px 0 rgba(31,30,27,.05);
--shadow:0 1px 2px 0 rgba(31,30,27,.05),0 4px 14px rgba(31,30,27,.04);
--shadow-md:0 2px 6px 0 rgba(31,30,27,.06),0 12px 32px rgba(31,30,27,.09);
--header-bg:rgba(239,235,224,.92);
--overlay-mask:rgba(15,23,42,.45);
--terminal-bg:#16140f; --terminal-head:#1d1b15; --terminal-border:#2b2820;
--terminal-fg:#d6d3c9; --terminal-dim:#7c796f;
--terminal-error:#ef4444; --terminal-warn:#f59e0b; --terminal-ok:#10b981;
--summary-row-bg:rgba(37,99,235,.06);
--toast-bad-bg:rgba(254,242,242,.98); --toast-warn-bg:rgba(255,251,235,.98);
```
Dark: shadows become `rgba(0,0,0,.25) / .25 / .3+.4`, `--header-bg:rgba(31,30,27,.92)`,
`--overlay-mask:rgba(0,0,0,.65)`.

Page-layer shadows differ slightly (L977–978 / L992–993):

```css
/* light */ --shadow:0 1px 2px rgba(31,30,27,.04), 0 4px 14px rgba(31,30,27,.04);
            --shadow-lg:0 2px 6px rgba(31,30,27,.06), 0 12px 32px rgba(31,30,27,.10);
/* dark  */ --shadow:0 1px 2px rgba(0,0,0,.25), 0 4px 14px rgba(0,0,0,.25);
            --shadow-lg:0 2px 6px rgba(0,0,0,.3), 0 12px 32px rgba(0,0,0,.4);
```

### 1.5 Geometry + type tokens

| Token | Light default | Per style |
|---|---|---|
| `--radius-card` | `12px` (L72) | claude 12, alibaba 10, material 14, miuix 20 (L1819); `html[data-theme-style="claude"]{--radius-card:6px}` when console layout on (L1563), and next UI `14px` (L4649) |
| `--radius-control` | `8px` | `max(6, round(card*0.6))` → 7/6/8/12 |
| `--radius-pill` | `12px` | 12/10/14/16, next UI `999px` |
| `--page-pad` | `clamp(14px,1.4vw,28px)` (L70) | next UI `24px` |
| `--serif` | `ui-serif, Georgia, "Source Han Serif SC", "Noto Serif SC", "Songti SC", serif` (L71) | next UI replaces with sans (L4650) |
| `--sans` (page) | `ui-sans-serif, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif` (L980) | — |
| body font (shell) | `font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif` (L101) | — |
| page base | `#pageAnalytics{font-size:13.5px; line-height:1.55}` (L999) | — |

### 1.6 How dark/light are declared

- Attribute driven, not media driven at the CSS level:
  `:root{… color-scheme:light}` and `[data-theme="dark"]{… color-scheme:dark}` (L73, L97).
- `document.documentElement.setAttribute('data-theme', resolvedTheme)` plus
  `data-theme-pref` = `'light' | 'dark' | 'system'` (L1845–1847).
- Preference resolution is a one-liner over `prefers-color-scheme` (L1831–1838):
  ```js
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function resolve(pref){
    if(pref === 'dark' || pref === 'light') return pref;
    return (mq && mq.matches) ? 'dark' : 'light';
  }
  ```
- The warm page palette is duplicated as `[data-theme="dark"] #pageAnalytics{…}`, i.e.
  the page scope re-declares every token for dark instead of relying on `:root`.
  Reproduce this pattern: **one block per (scope × mode)**, both blocks complete.
- A runtime "tuner" can override any of them by writing `#tunerStyle` with the same
  custom properties (L20995–20999), and it regex-scrapes built-in defaults from the
  stylesheets (L20959–20976). Not needed for a reimplementation.

---

## 2. The warm-toned family

### 2.1 The primary warm ramp: `--hm0 … --hm4`

This is the dashboard's actual multi-colour warm system. It is declared twice with
**slightly different values** — the page block and the theme preset disagree, so
pick one deliberately.

Page layer (L976 / L991) — what the dashboard renders:

| Token | Light | Dark | Feel |
|---|---|---|---|
| `--hm0` | `#e4dfcf` | `#38362f` | empty / coldest — warm grey-bone |
| `--hm1` | `#f3d9cb` | `#4a382e` | peach |
| `--hm2` | `#e8b49c` | `#6b4936` | apricot / light terracotta |
| `--hm3` | `#c25f3d` | `#a05f41` | terracotta (== `--chart-bar` light) |
| `--hm4` | `#a14427` | `#e88a68` | rust (== `--accent` light) |

"claude" theme preset (L1813) — what a theme switch writes:

| Token | Light | Dark |
|---|---|---|
| `--hm0` | `#ece6db` | `#2b2924` |
| `--hm1` | `#f3d5c1` | `#3d352e` |
| `--hm2` | `#e8a98a` | `#5a3e30` |
| `--hm3` | `#d6846a` | `#8a5a45` |
| `--hm4` | `#b4533a` | `#c97250` |

The ramp's logic, stated as a rule: **lightness descends monotonically, hue stays in
the 12°–25° orange band, saturation climbs.** `#e4dfcf` (near-neutral warm grey) →
`#f3d9cb` (peach) → `#e8b49c` (apricot) → `#c25f3d` (terracotta) → `#a14427` (rust).
There is no blue, green or purple in it. In dark mode the ramp inverts its
*lightness* direction (dark brown `#38362f` → `#a05f41` → salmon `#e88a68`) while
keeping the same hue order.

Other presets prove the ramp is a per-theme slot group, not a fixed asset:

| Preset | hm0 | hm1 | hm2 | hm3 | hm4 |
|---|---|---|---|---|---|
| alibaba (light) | `#fff3e8` | `#ffd9bf` | `#ffb27a` | `#ff8a3d` | `#ff6a00` |
| miuix (light) | `#ffece0` | `#ffd0b8` | `#ffb085` | `#ff8c4a` | `#ff5c00` |
| material (light) | `#e8def8` | `#d3c2f1` | `#b8a1ec` | `#9a82e3` | `#6750a4` |
| next UI (light) | `#eef2ff` | `#e0e7ff` | `#c7d2fe` | `#a5b4fc` | `#4f46e5` |

So the *slot contract* is `hm0..hm4 = 5 ordered levels, low → high`; warmth is a
theme property, not a structural one.

### 2.2 What data each warm tone is bound to, and in what order

1. **Heatmap level → ramp index** (L20318, `buildHeatGrid`):
   ```js
   const lv = req === 0 ? 0 : req < maxReq*.08 ? 1 : req < maxReq*.25 ? 2 : req < maxReq*.6 ? 3 : 4;
   ```
   Bound to **requests per calendar day** over the trailing 365 days, relative to the
   max day in range. So `l0` = no activity, `l1` < 8 % of peak, `l2` < 25 %,
   `l3` < 60 %, `l4` ≥ 60 %. Cells: `.hm-cell.l0…l4` (L1200–1204).
2. **Token flow micro-bar → categorical warm+cool order** (L20081–20086):
   ```js
   ['输入', prompt_tokens - cached_tokens, 'var(--accent)'],
   ['缓存', cached_tokens,              'var(--blue)'],
   ['输出', completion_tokens,          'var(--green)'],
   ['思考', reasoning_tokens,           'var(--gold)'],
   ```
   Order is **terracotta → steel blue → olive green → amber**. This is the canonical
   categorical order; use it for any 4-way token breakdown.
3. **Categorical series order** for table mini-bars and donut/legend lists
   (L20497, L20586):
   ```js
   const colors = ['var(--accent)', 'var(--blue)', 'var(--green)', 'var(--gold)', 'var(--red)'];
   // extended 8-way:
   const colors = ['var(--accent)', 'var(--blue)', 'var(--green)', 'var(--gold)', 'var(--red)',
                   'var(--accent-2)', 'var(--dim)', 'var(--line2)'];
   ```
   Assigned **by row index** (`colors[ri % colors.length]`), not by value. Beyond 8
   items the tail is aggregated into "其他 N 项".
4. **Contribution bar fill in tables** (L226): `.bar-fill{background:var(--accent)}`,
   `.bar-fill.think{background:var(--think)}`; and value-tiered fills in JS (L12402,
   L12670): `pct >= 90 ? "var(--bad)" : pct >= 70 ? "var(--warn)" : "var(--accent)"`
   — accent is the *healthy/normal* colour, warn/bad only for saturation.

### 2.3 Cool tones and the pairing rule

Cool partners (light / dark):

| Token | Light | Dark | Paired with |
|---|---|---|---|
| `--blue` / `--chart-line` | `#4f82b0` | `#8ab4d9` | line series over warm bars |
| `--green` / `--accent2` | `#497035` | `#8fae78` | success, output tokens, ring gauge |
| `--think` | `#7d5c8a` | `#bfa3cc` | reasoning tokens (muted violet, deliberately desaturated) |
| `--chart-axis` | `#1e293b` | `#cbd5e1` | axis strokes |

The pairing rule the file actually follows:

- **Warm = area/quantity (fills, bars, cells); cool = dot/line/second series.**
  Bars are always warm (`--chart-bar` = `#c25f3d`); the overlaid line is always cool
  (`--chart-line` = `#4f82b0`). Never two warm fills in one chart.
- **Cool hues are desaturated to sit on the bone background** (`#4f82b0` is ~40 %
  saturation; `#7d5c8a` lower). Saturated blues (`#38bdf8`, `#2563eb`) survive only in
  leftovers (`--chart-bar` shell default, `--summary-row-bg`, `rgba(37,99,235,.1)` at
  L497) and look foreign against the warm surface.
- **Dark mode lightens both families** rather than hue-shifting them (`#a14427 →
  #e88a68`, `#4f82b0 → #8ab4d9`, `#a0691c → #d9b25f`, `#b5473b → #d97b72`).
- Semantic states are warm-neutral: warning is **amber** `#a0691c` (not yellow),
  danger is **brick** `#b5473b` (not pure red). Only the terminal palette uses
  Tailwind primaries (`#ef4444`, `#f59e0b`, `#10b981`).

### 2.4 Three-tier semantic text classes (the "three bands" that do exist)

`.ratio-ok / .ratio-gold / .ratio-bad` (L1137) map to `--green / --gold / --red`.
Applied by threshold:

- Cache hit rate (L20501): `>= 90 → ratio-ok`, `>= 60 → ratio-gold`, else `ratio-bad`.
- Request success rate (L20096): `>= 99 → ratio-ok`, `>= 95 → ratio-gold`, else `ratio-bad`.

This is the only *value-range → colour-band* mapping in the dashboard besides the
heatmap. There is **no three-tier coloured bar chart** (see §3.1).

---

## 3. Charts

All charts are **HTML5 `<canvas>` 2D** drawn by hand. There are **no SVG data
charts** in the file (the only `<svg>` elements are icons: sun/moon/monitor,
GitHub mark, nav glyphs). There is **no charting library**. Gradients: **one**
`linear-gradient` exists in the whole file (the panel header, §4.2) and **no**
`radial-gradient`; bars are flat single-colour fills with no gradient stops.

### 3.1 Per-day bars — what actually exists

The request asks for "per-day bars in three tiers/colour bands". **ABSENT**: no
chart in this file colours per-day bars by tier. Two per-bucket bar charts exist and
both use **one flat colour** (`--chart-bar`), with the tiering expressed *only* in the
heatmap (§3.4) and in text classes (§2.4). Reported honestly below.

#### (A) `#seriesCanvas` — "Token 时序" chart, the one to copy (L20171 `drawSeries`)

Canvas is `height="176"`, container `.chartbox` with `min-height:176px` (L1678/1683).

```
W  = box.clientWidth   (measured from parent, CSS px)
H  = 176
padL = 62, padR = 18, padT = 16, padB = 30
iw = W - padL - padR,  ih = H - padT - padB
```

- **Bar width / gap / radius**
  ```js
  const n = series.length;
  const bw  = Math.max(1, Math.min(iw / n - Math.min(6, iw / n * .35), 10));
  const gap = iw / n;
  const x   = padL + gap * i + (gap - bw) / 2;   // centred in slot
  const r   = Math.min(3, bw / 2);               // top corners only
  ```
  i.e. **max bar width 10px**, slot gap ≥ 35 % of slot (capped at 6px), **radius 3px,
  top corners only** (hand-built path with `quadraticCurveTo`). No bottom radius.
- **Empty / low-value styling** (L20219): `if (h >= 0.5) { … }` — bars under half a
  pixel are not drawn at all, so zero days leave a clean gap rather than a 1px stub.
- **Gridlines**: 4 divisions (`nGrid = 4`), horizontal only, `strokeStyle = --line`,
  **`globalAlpha = .7`**, 1px, from `padL` to `W - padR`. No vertical gridlines, no
  border box.
- **Y labels**: `ctx.font = '10.5px ' + getComputedStyle(document.body).fontFamily`,
  `fillStyle = --dim2`, `textBaseline='middle'`, drawn at `x = 8`, value
  `fmtCompact(maxV * g / nGrid, 0)`.
- **X labels**: max **6** ticks sampled evenly across the series
  (`idx = round(t*(n-1)/(ticks-1))`), `textAlign='center'`, `textBaseline='top'`,
  at `padT + ih + 8`, position clamped to `[padL+14, W-padR-14]`. Label text branches
  on bucket size:
  ```js
  const lbl = step >= 86400 ? fmtDate(b.at).slice(5)          // "MM-DD"  → day buckets
                             : `${String(new Date(b.at*1000).getHours()).padStart(2,'0')}:00`;  // "HH:00" → hour buckets
  ```
- **Bar colour**: `ctx.fillStyle = barC` (`--chart-bar` = `#c25f3d`). The source
  contains a vestigial branch `ctx.fillStyle = i === n - 1 ? barC : grd;` where
  `const grd = barC` — **both sides are identical**, so the "highlight the latest
  bar" intent is dead code. If you want the effect, it is worth implementing
  properly; nothing in the file specifies what colour it should have been.
- **Second series (line)**: `strokeStyle = --chart-line` (`#4f82b0`), `lineWidth = 1.6`,
  `globalAlpha = .9`, no markers, no area fill. It is scaled to **92 % of plot height**
  (`* ih * .92`) so the line never touches the top gridline. The line's *meaning*
  changes with the metric toggle: tokens → requests, requests → errors, throughput →
  no line (L20230–20233).
- **Legend** is HTML, not canvas (L20260–20263), injected into `#seriesLegend`:
  ```js
  legend.push(`<span><i style="background:${barC}"></i>Token 总量</span>`);
  if (lineVals) legend.push(`<span><i style="background:${lineC}"></i>请求数</span>`);
  ```
  Swatch CSS: `.legend i{width:9px;height:9px;border-radius:2px;margin-right:5px;vertical-align:middle}`
  with `.legend{display:flex;gap:16px;color:var(--dim);font-size:11px;margin-top:12px;flex-wrap:wrap}`
  (L354–355). Inside `#pageAnalytics` it is tightened to
  `gap:11px;align-items:center;font-size:10.5px` with `border-radius:2.5px` (L1173–1174).
- **Hover**: nearest-slot hit test, `idx = round((mx - padL)/gap - .5)` clamped;
  tooltip `position:fixed`, `opacity 0→1`, `transition:opacity .1s ease`.
  Tip follows the cursor at `+14 / -46` px, clamped to the viewport. Rows:
  `请求 / Token / 吞吐 / 失败 / 积分`.
- **Empty data guard**: `if (!series.length) { tip.style.opacity = 0; return; }`
  before any hit test.

#### (B) `#usageSeriesChart` — the older per-bucket chart (L19297 `renderUsageSeries`)

Kept for contrast; it is the "flat, hard-edged" variant.

```
cssH = 220, pad = {l:52, r:16, t:12, b:26}
slot  = plotW / series.length
barW  = Math.max(1, slot - 2)        // constant 2px gap, no max width
x     = pad.l + slot*i + 1
```
- Bars are `ctx.fillRect(...)` — **square corners, no radius**, colour
  `--chart-bar` (read from `document.documentElement`, so here it is the shell value
  `#38bdf8`).
- Axis: an **L-shaped stroke only** (`--chart-axis`), left + bottom, no gridlines.
- Y labels: `ctx.font = '10px monospace'`, `--chart-text`, only two labels
  (`fmt(maxTokens)` at top, `'0'` at bottom) at `x = 4`.
- X labels: only **first and last** timestamps, `toLocaleString()`, at `cssH - 6`.
- **Empty state** (L19314–19319): text `当前范围没有请求数据` in `--chart-text`,
  `12px sans-serif`, at `(12, 24)` — the canvas keeps its full 220px height.
- No hover interaction at all.

### 3.2 Hourly bars over a day

There is **no separate hourly chart implementation**. Hourly is the *same* canvases
with `bucket_seconds = 3600` (the server-supplied bucket size, `s.bucket_seconds`),
and everything that changes is the label format and the axis density:

| Bucket | `step` | X label | Tick count | Tooltip title |
|---|---|---|---|---|
| minutes | `< 3600` | `HH:00` (from `getHours()`) | min(6, n) | `fmtTime(b.at)` |
| hours | `3600` | `HH:00` | min(6, n) | `fmtTime(b.at)` |
| days | `>= 86400` | `fmtDate(b.at).slice(5)` = `MM-DD` | min(6, n) | `fmtDate(b.at)` |

Guard on the boundary is `step >= 86400` (not `>= 3600`), so hour and minute buckets
share the `HH:00` format. The unit is also spelled out in the panel subtitle
(L20154): ``const unit = s.bucket_seconds >= 86400 ? '天' : s.bucket_seconds >= 3600 ? '小时' : '分钟';``
rendered as `` `${fmtTime(s.since)}→${fmtTime(s.until)} · ${unit}粒度 · 总 …` ``.

Bar geometry, radius, gridline colour and low-value suppression are identical to
§3.1(A) — nothing is re-tuned for the hourly case.

### 3.3 Cache-hit-rate and token-volume charts

**Cache hit rate** has two visual forms, neither is a bar chart:

1. **Sparkline** `#sparkCache` (L19913): data
   `arr.map(b => b.prompt_tokens ? (b.cached_tokens||0)/b.prompt_tokens*100 : 0)`,
   drawn with `drawSpark(id, vals, '--chart-line')`.
2. **Ring gauge** for request success rate (`.ring`, L1090–1098), a conic gradient:
   ```css
   width:78px;height:78px;border-radius:50%;position:relative;
   background:conic-gradient(var(--green) calc(var(--p, 100) * 1%), var(--panel3) 0);
   ```
   with `.ring .hole{position:absolute;inset:10px;border-radius:50%;background:var(--panel);…}`
   `--p` written by JS as `p.toFixed(1)` percent (L20103). Track colour is `--panel3`.
3. Plus the 3-tier number colouring from §2.4.

`drawSpark` (L19883–19904) is the shared sparkline — worth copying verbatim:

```js
const W = cv.clientWidth || 120, H = 44;          // fixed 44px tall
const step = W / (vals.length - 1);
const X = i => i * step;
const Y = v => H - 3 - (v - min) / rng * (H - 8); // 3px bottom pad, 8px top pad
ctx.beginPath(); … ctx.strokeStyle = color; ctx.lineWidth = 1.4;
ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
ctx.globalAlpha = .14; ctx.fillStyle = color; ctx.fill();   // area wash at 14%
```
It is **min–max normalised** (`rng = (max - min) || 1`), so a flat series renders as
a straight line mid-band, not a zero line. Requires `vals.length >= 2` or it returns
without drawing.

**Token volume** appears three times:

- `#sparkTokens` sparkline → `--chart-bar` (L19910).
- `#seriesCanvas` bars → §3.1(A).
- `#consoleUsageChart` (L12972) — the compact "current page" bar chart, 168px tall:
  ```
  pad = {l:44, r:10, t:8, b:30};  H = 168
  bw = Math.max(2, Math.min(24, step * .62));   // 62% of slot, clamped 2–24px
  ```
  Bars are flat `fillRect` (no radius) in **`--think`** (not `--chart-bar`);
  **5 gridlines** (`i = 0..4`) in `--line` at `lineWidth 1`; y labels `11px body font`,
  `--dim`, at `x = 4`; x labels are **model names**, truncated to 10 chars + `…`,
  max 6 shown (`rows.length <= 12 || i % ceil(rows.length/6) === 0`); empty state is
  centred text `当前页暂无请求，等待真实调用数据` at `(W/2, H/2)`.

### 3.4 Heatmap (the only real value→colour-band chart)

L1192–1207 (CSS) + L20298 (JS).

- Cell **10×10 px**, `border-radius:2px`, grid `gap:2px`, 7 rows (Mon–Sun),
  `grid-auto-flow:column`, one column per ISO week.
- Level mapping: `req===0 → l0`, `<8 % → l1`, `<25 % → l2`, `<60 % → l3`, else `l4`
  of that year's peak day.
- Hover: `.hm-cell:hover{transform:scale(1.3);outline:1px solid var(--fg2)}` with
  `transition:transform .1s ease`.
- Footer legend: `少 ▢▢▢▢▢ 多` using 9×9px cells (`.hm-legend .hm-cell{width:9px;height:9px}`).
- Day/month labels: `8.5px`, `--dim2`; row height 10px, `gap:2px`.
- Tooltip rows: date title + `请求` + `Token`.

### 3.5 Chart container / card chrome (verbatim)

```css
#pageAnalytics .panel{
  background:var(--panel);border:1px solid var(--line);border-radius:12px;
  box-shadow:var(--shadow);margin-bottom:10px;overflow:hidden;
  transition:border-color .15s ease,box-shadow .15s ease;
}
#pageAnalytics .panel:hover{border-color:var(--line2);box-shadow:var(--shadow-md)}
#pageAnalytics .phead{
  display:flex;align-items:center;gap:10px;flex-wrap:wrap;
  padding:9px 14px 7px;border-bottom:1px solid var(--line);
  background:linear-gradient(to bottom,var(--panel),var(--panel2));
}
#pageAnalytics .phead h2{
  margin:0;font-size:12.5px;font-weight:650;letter-spacing:.01em;
  display:flex;align-items:baseline;gap:7px;min-width:0;
}
#pageAnalytics .phead .hint{font-size:10.5px;color:var(--dim2);font-weight:400;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#pageAnalytics .phead .spacer{flex:1}
#pageAnalytics .pbody{padding:0 14px 11px}
#pageAnalytics .chartbox{position:relative;min-height:176px}
#pageAnalytics canvas.series{width:100%;display:block}
```
(L1140–1157, L1678/1683)

Title row anatomy from the markup (L5995–6013): `h2` title → `.hint` subtitle →
`.spacer` → control cluster (`.chiprow` / `.seg` / `.dimtabs`) → metadata. The
`.phead` gradient (`--panel → --panel2`, top→bottom) is the *only* CSS gradient in
the file and is what gives the header its warm lip.

Tooltip chrome (L1179–1186):
```css
#pageAnalytics .tooltip{
  position:fixed;pointer-events:none;z-index:60;opacity:0;transition:opacity .1s ease;
  background:var(--panel);border:1px solid var(--line2);border-radius:10px;
  box-shadow:var(--shadow-lg);padding:9px 12px;font-size:12px;min-width:150px;
}
#pageAnalytics .tooltip .tt-t{font-weight:650;margin-bottom:5px;font-size:12px}
#pageAnalytics .tooltip .tt-r{display:flex;justify-content:space-between;gap:16px;color:var(--dim);line-height:1.7}
#pageAnalytics .tooltip .tt-r b{color:var(--fg);font-weight:600;font-variant-numeric:tabular-nums}
```

Empty-state / skeleton classes: `.empty{color:var(--dim);text-align:center;padding:28px 0;font-size:13px}`
(L323), `#pageAnalytics .skel{color:var(--dim2);font-size:12px;padding:22px 0;text-align:center}` (L1316).

---

## 4. Card composition

### 4.1 The base stat card (`.card`) — verbatim

```css
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(158px,1fr));gap:12px;margin-bottom:22px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 18px;box-shadow:var(--shadow);min-width:0}
.card .k{color:var(--dim);font-size:12px;margin-bottom:6px;font-weight:500}
.card .v{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.5px;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card .s{color:var(--dim);font-size:11px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.card.think .v{color:var(--think)}
.card.accent .v{color:var(--accent)}
.card.accent2 .v{color:var(--accent2)}
.card.err .v{color:var(--bad)}
```
(L125–133)

Grammar: **label 12px/500 `--dim` → value 24px/700 tabular `-0.5px` → sub 11px `--dim`**.
Padding `14px 18px`, radius 12px, 1px `--line` border, `--shadow`. Value colour is a
modifier class on the card, not inline. Markup helper (L10133):
```js
function card(k, v, sub, cls){
  return '<div class="card ' + (cls||'') + '"><div class="k">' + k + '</div>'
    + '<div class="v">' + v + '</div>' + (sub ? '<div class="s">' + sub + '</div>' : '') + '</div>';
}
```

### 4.2 Grouped stat strip with **left accent bar** — verbatim

```css
.gw-summary{background:var(--panel);border:1px solid var(--line);border-radius:14px;
  box-shadow:var(--shadow);margin-bottom:20px;overflow:hidden}
#cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;margin:0}
#cards .card{padding:13px 20px;min-width:0;border-radius:0;background:transparent;border:none;
  box-shadow:none;display:flex;flex-direction:column;justify-content:space-between;min-height:0}
#cards .card+.card{border-left:1px solid var(--line)}
#schedulerBar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;
  gap:8px;padding:8px 20px;border-top:1px solid var(--line);background:var(--panel2);font-size:12px}
#cards .card .k{font-size:12px;color:var(--dim);margin-bottom:8px;font-weight:600;letter-spacing:.2px}
#cards .card .v{font-size:22px;font-weight:700;letter-spacing:-.3px;color:var(--fg);display:flex;align-items:baseline}
#cards .card .v-split{display:flex;flex-direction:column;gap:5px;width:100%}
#cards .card .v-row{display:flex;align-items:baseline;justify-content:space-between;font-size:13px;line-height:1.2}
#cards .card .v-label{font-size:11px;font-weight:600;color:var(--dim);text-transform:uppercase;letter-spacing:.4px}
#cards .card .v-num{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--fg)}
#cards .card .v-unit{font-size:11px;font-weight:400;color:var(--dim);margin-left:3px}
```
(L137–151)

Key idea: **one bordered panel, dividers instead of per-card borders** (`#cards .card+.card{border-left}`),
and the group's footer row sits on `--panel2` with a top border.

The actual **left accent bar** lives on the KPI card (L1070):
```css
#pageAnalytics .kpi .accentbar{position:absolute;left:0;top:0;bottom:0;width:2.5px;
  background:var(--accent);opacity:.9;border-radius:0 3px 3px 0}
```
Markup (L5949): `<div class="kpi big"><div class="accentbar" style="background:var(--accent)"></div>…`
— 2.5px wide, full height, `0 3px 3px 0` radius, and its colour is set per card inline
(so a card can use `--green` / `--gold` instead). Note the accent bar is **hidden**
in the console-layout variant (`display:none`, L1668).

### 4.3 KPI card, both variants — verbatim

Variant 1, six-box grid with sparklines (L1050–1086):

```css
#pageAnalytics .kpis{display:grid;grid-template-columns:repeat(6, 1fr);gap:8px;margin-bottom:10px}
#pageAnalytics .kpi{
  background:var(--panel);border:1px solid var(--line);border-radius:11px;
  padding:9px 11px 8px;box-shadow:var(--shadow);position:relative;overflow:hidden;
  transition:border-color .18s ease, box-shadow .18s ease;
}
#pageAnalytics .kpi:hover{border-color:var(--line2);box-shadow:var(--shadow-lg)}
#pageAnalytics .kpi .k{font-size:10px;color:var(--dim);font-weight:600;letter-spacing:.05em;display:flex;align-items:center;gap:5px;white-space:nowrap;min-width:0}
#pageAnalytics .kpi .k .ic{font-size:10.5px;opacity:.85;flex-shrink:0}
#pageAnalytics .kpi .v{
  font-size:18.5px;font-weight:650;letter-spacing:-.015em;margin-top:3px;
  font-variant-numeric:tabular-nums;line-height:1.12;white-space:nowrap;
}
#pageAnalytics .kpi .v small{font-size:10.5px;font-weight:500;color:var(--dim);margin-left:2px;letter-spacing:0}
#pageAnalytics .kpi .s{font-size:10.5px;color:var(--dim);margin-top:2px;font-variant-numeric:tabular-nums;line-height:1.4}
#pageAnalytics .kpi .s b{color:var(--fg2);font-weight:600}
#pageAnalytics .kpi.big .spark{display:block;width:100%;height:44px;margin-top:8px}
#pageAnalytics .kpi .k .delta{
  font-size:9.5px;font-weight:650;color:var(--dim);
  background:var(--panel2);border-radius:5px;padding:0.5px 5px;
  font-variant-numeric:tabular-nums;letter-spacing:0;white-space:nowrap;
}
#pageAnalytics .kpi .k .delta:empty{display:none}
#pageAnalytics .kpi .k .delta.up{color:var(--accent);background:var(--accent-soft)}
#pageAnalytics .tokflow{display:flex;height:3px;border-radius:3px;overflow:hidden;margin-top:5px;gap:2px}
#pageAnalytics .tokflow i{display:block;height:100%;border-radius:2px}
```

Variant 2, "one divided strip" (console layout, L1660–1669):

```css
#pageAnalytics .kpis{grid-template-columns:repeat(6,minmax(0,1fr));gap:0;margin-bottom:16px;background:var(--panel);border:1px solid var(--line);border-radius:6px;overflow:hidden}
#pageAnalytics .kpi{padding:12px 14px;border:0;border-right:1px solid var(--line);border-radius:0;box-shadow:none;overflow:hidden}
#pageAnalytics .kpi:last-child{border-right:0}
#pageAnalytics .kpi .k{font-size:12px;font-weight:500;letter-spacing:0}
#pageAnalytics .kpi .v{font-size:23px;font-weight:600;margin-top:6px}
#pageAnalytics .kpi .s{font-size:11px;margin-top:5px}
```

Typography ladder across the whole file: card label **10–12px** / value **18.5–24px**,
weights **600–700**, `font-variant-numeric:tabular-nums` on every number, negative
tracking on large numbers only (`-.015em` … `-.5px`). Section headings are
`font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--dim)`
(L170–171) — uppercase belongs to shell sections only; the analytics panel head uses
`12.5px/650` sentence case (L1151–1153).

---

## 5. Motion / chrome (brief)

Copy-worthy states, all verbatim:

```css
/* primary button */
button{cursor:pointer;font:inherit;font-size:12px;font-weight:500;padding:6px 14px;border-radius:8px;
  border:1px solid var(--accent);background:var(--accent);color:#fff;box-shadow:var(--shadow-sm);transition:all .15s ease}
button:hover{background:var(--accent-hover);border-color:var(--accent-hover)}
button:disabled{opacity:.45;cursor:not-allowed}
button.sec{background:var(--panel);border-color:var(--line);color:var(--fg);box-shadow:var(--shadow-sm)}
button.sec:hover{background:var(--panel2);border-color:var(--line-hover)}
button.danger{border-color:rgba(220,38,38,.3);background:rgba(220,38,38,.06);color:var(--bad)}
button.danger:hover{background:var(--bad);color:#fff;border-color:var(--bad)}
button.mini{padding:3px 9px;font-size:11px}
```
(L363–371)

```css
/* focus ring used on custom controls */
.cs-trigger:focus-visible{outline:none;border-color:var(--accent);
  box-shadow:0 0 0 3px var(--accent-soft)}
.cs-wrap.cs-open .cs-trigger{border-color:var(--accent);box-shadow:0 0 0 3px var(--accent-soft)}
.cs-trigger{… transition:border-color .14s ease,background .14s ease,box-shadow .14s ease}
.cs-trigger:hover{border-color:var(--line-hover);background:var(--panel3)}
```
(L1330–1341)

```css
/* outline-style focus rings (no box-shadow) */
th.sortable:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.disclosure:focus-visible{outline:none;background:var(--accent-soft);box-shadow:0 0 0 1.5px var(--accent)}
.switch input:focus-visible+.switch-track{outline:2px solid var(--accent2);outline-offset:2px}
.main-page.page-nav-on section.page-nav-flash{outline:2px solid var(--accent);outline-offset:2px}
```
(L212, L285, L343, L721)

```css
/* switch */
.switch-track{position:relative;flex:0 0 auto;width:38px;height:20px;border-radius:999px;
  background:var(--panel2);border:1px solid var(--line);
  transition:background .18s ease,border-color .18s ease}
.switch-track::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;
  border-radius:50%;background:var(--dim);transition:transform .18s ease,background .18s ease}
.switch input:checked+.switch-track{background:var(--accent2);border-color:var(--accent2)}
.switch input:checked+.switch-track::after{transform:translateX(18px);background:#fff}
```
(L336–342)

```css
/* row hover: warm wash + 2px inset accent rail */
#pageAnalytics table.dim tbody tr{transition:background .12s ease}
#pageAnalytics table.dim tbody tr:hover{background:var(--panel2);box-shadow:inset 2px 0 0 var(--accent)}
```

```css
/* chevron rotation */
#pageAnalytics tr.dim-row .expander{display:inline-block;width:12px;color:var(--dim2);font-size:9px;
  transition:transform .15s ease;margin-right:2px;vertical-align:1px}
#pageAnalytics tr.dim-row.open .expander{transform:rotate(90deg);color:var(--accent)}
```

```css
/* selection + scrollbar */
input[type="checkbox"],input[type="radio"]{accent-color:var(--accent)}
::selection{background:var(--accent-soft)}
*{scrollbar-width:thin;scrollbar-color:var(--line-hover) transparent}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-thumb{background:var(--line-hover);border-radius:8px;border:2px solid transparent;background-clip:content-box}
::-webkit-scrollbar-thumb:hover{background-color:var(--dim-light);background-clip:content-box}
::-webkit-scrollbar-track{background:transparent}
```
(L118–124)

Durations in use: **`.14s`–`.18s ease`** for hover/colour, `.15s ease` for buttons and
panels, `.1s` for tooltips and heatmap scale. Everything is `ease`. The file contains
exactly **one** keyframe animation — the theme dropdown pop:

```css
.theme-dropdown.open{display:block;animation:themePop .12s cubic-bezier(0,0,.2,1)}
@keyframes themePop{from{opacity:0;transform:scale(.96) translateY(-4px)}to{opacity:1;transform:scale(1) translateY(0)}}
```
(L617–618)

Sticky chrome uses
`backdrop-filter:blur(10px)` (header, L108) / `blur(14px)` (analytics topbar, L1008)
over `--header-bg` / `color-mix(in srgb, var(--bg) 86%, transparent)`.

---

## 6. Points where the file is silent (do not invent)

1. **No three-tier per-day bar chart.** Per-day bars are single-colour. Tiering exists
   only in the heatmap (5 levels) and in `.ratio-ok/gold/bad` text (3 levels). If the
   target design needs three-band bars, that is a new decision, not an extraction.
2. **No chart gradients.** Bars are flat fills; the only `linear-gradient` is the
   panel header; no `radial-gradient` anywhere.
3. **No `oklch` / `oklab` / `hsl()`** — every colour is hex or `rgba()`.
4. **No SVG data visualisation** — canvases only.
5. `--chart-bar-soft` is declared for both modes but never used.
6. `drawSeries`'s "last bar highlighted" branch is a no-op (`grd === barC`).
7. No dark-mode chart handling beyond token swap: dark bars `#f0967a`, dark line
   `#8ab4d9`, gridlines stay `--line` (`#4f4b42`) at `.7` alpha.