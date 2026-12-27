# Design: Studio

One look for the website, staff app (/admin), member app (/member) and check-in kiosk.
The gym's own photo and name lead; everything else is quiet and exact. Styles live in
`src/styles/studio.css` (activated by `body[data-surface="studio"]` in `App.tsx`).

## Colour
- Ground `#fafaf9` (near-white), cards `#ffffff` with one hairline `rgb(231 231 228)`.
- Ink `#18191c`; secondary text uses the warm grey ramp (`--surface-500/600`).
- The gym's colour (`--brand-*`, from `utils/theme.ts`) is the only accent: primary buttons,
  the active nav item, the live pass panel, the recommended plan, one closing panel on the home page.
- Status colours (emerald/amber/rose) always ship with a word. Red is for errors only.
- No dark screens, gradients, glow or patterns.

## Type
- Headlines and big figures: **Anybody Variable** at a narrow width (`font-stretch` 72–78%,
  weight 560–640). Classes: `.font-display`, `.font-numeral`, `.headline`, staff `h1`.
- Everything else: **Instrument Sans Variable** (reading, labels, controls, tables).
- Sentence case. No small uppercase labels above headings, no 01/02 numbering.

## Shape and depth
- Radii: controls 10px, cards 14px, large panels and photos 18–22px.
- Cards get a breath of shadow (`--leaf-shadow`); only floating things (dialogs, toasts, the pass) get real depth.
- Buttons: solid gym colour or white with a hairline, 44px minimum height, a 1.5% press.

## Home page sections
Opening (framed photo + gym name + Join / See plans + city and hours), Plans (one row per plan,
priced at one scale, per-month price for longer plans), The floor, Joining takes two minutes,
Your pass lives on your phone (labelled sample), Hours and where, the gym's photos (when it has 3+),
and a closing coloured panel. All copy is generic until the gym fills in its own tagline, hours and photos.

## Member pass
A white card with the gym's colour panel on top (grey when ended or paused), the days left as the one
large figure, a ticking clock and a slow light across the panel so a screenshot can't pass for it.

## Motion
Short and purposeful: figures roll up when they change, the pass light moves, buttons press.
All of it switches off under reduced motion.

## Legacy hooks
Class names from the previous look (`.hangtag`, `.woven-tab`, `.knit`, `.dye`, `.stitch`,
`.reflective`) are still defined in studio.css so older markup keeps working, but they render as
plain cards and chips, and `.reflective` is hidden. New work should not use them.
