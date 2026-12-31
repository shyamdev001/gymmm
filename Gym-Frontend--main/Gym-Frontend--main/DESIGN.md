# Design: Studio (real-product look)

One look for the website, staff app (/admin), member app (/member) and check-in kiosk.
Approved by the owner from `prototypes/real/real-website.html` and `prototypes/real/real-app.html`
(open them in a browser: they are the reference for every screen). The goal is a product that looks
like Cult.fit, a good local gym site, Stripe or Shopify admin: real photos, plain well-made parts,
practical information first. Never "AI website" tricks: no cinematic intros, giant animated
headlines, marquees, glows, gradients on surfaces, fake shine, decorative numbering or eyebrow labels.

Styles live in `src/styles/studio.css` (activated by `body[data-surface="studio"]` in `App.tsx`).
Tokens are CSS variables so each gym's colour applies at runtime (`utils/theme.ts`).

## Colour
- Ground `#f6f7f9`, cards `#ffffff` with one hairline `#e6e8ec` (`--surface-200`). Ink `#16181d`.
- Secondary text: `--surface-500/600` (cool grey). Table heads and zebra: `--surface-50`.
- The gym's colour (`--brand-*`) is the only accent: primary buttons, the active nav item,
  the recommended plan border, links, chart highlight (latest bar), focus rings.
- Status chips (`.chip-ok/-warn/-bad/-info/-mute/-brand`) always carry a word. Red is for errors.
- Dark is allowed only where real products use it: the photo scrim on top of the gym's own photos,
  the website footer and top info bar, tooltips and toasts. No dark screens.

## Type
- **Inter Variable** for everything (bundled, `@fontsource-variable/inter`).
- Website h1 36–52px/700, section h2 26–34px/700, card titles 15–17px/600, body 15–16px.
- App page title 22–26px/700. Labels 12–13px/600 sentence case. Money and counts: `.font-numeral`
  (700, tabular). Never uppercase small labels, never letter-spaced captions.

## Shape and depth
- Radii: controls 10px, cards 12px, large cards/photos/sheets 16–18px.
- Cards: hairline + `--leaf-shadow`. Floating things (menus, dialogs, toasts) get `--sh-lg/2xl`.
- Buttons 44px min (46px on the website), primary = solid gym colour, secondary = white + hairline.

## Photos
- The gym's own uploaded photos lead every public screen and the member pass (`.photo-scrim`
  for text on a photo). When a gym has no photos yet, show a calm neutral block with an upload
  hint for staff, never a fake or invented photo. Images fade in once loaded (`img.img-fade`).

## Motion (small and quick, always off under reduced motion)
- Loading = skeletons in the shape of the real content (`.skeleton`), never a page spinner.
  A button that is working shows `.btn-spinner` and keeps its width.
- Content enters with `.enter` / `.enter-stagger` (6px rise, 350ms). Cards that click lift 2px
  (`.lift`), buttons press to 98% (`.press`). Thin `.top-progress` bar for route changes.
- Live things show a `.live-dot`. Toasts confirm every action ("Reminder sent to Rohan").

## Website sections (Home)
Top info bar (address, open now, hours) · sticky nav with Join now · hero: the gym's photo with
headline + See plans / Get directions, beside a "Book a free trial" form · facts bar (hours,
women coaches, parking, lockers: only what the gym filled in) · plans (cards, "Most popular",
per-month price, "Save ₹X", GST/payment note) · inside the gym (photo grid with captions) ·
classes/timetable when the gym has them · trainers when added · visit us (map link, hours with
today highlighted, call/WhatsApp) · questions · footer. Phone: sticky Call / Join now bar.

## Staff app
Sidebar (gym logo, grouped nav with icons, counts as small brand pills, signed-in person at the
bottom) · top line with member search (Ctrl K) and the main actions · page title + date ·
KPI cards (label, big figure, small delta chip, one line of context) · charts with a hover
tooltip and the latest bar in the gym colour · tables: avatar + name + phone, quiet head, status
chips, row actions on the right, hover row tint · live check-in feed with a live dot.

## Member app (phone)
Greeting + avatar · pass card on the gym's photo (plan, big days-left figure, progress bar,
end date and renewal price) · Check in (primary) + Renew · this week's visits as day tiles ·
next class / PT · payments with receipts · bottom tab bar. Check-in screen: large QR in a white
card, countdown ring until it refreshes, last visit confirmation.

## Kiosk
Big, calm, readable from 2 m: gym logo and name, the time, one clear instruction, the QR or
PIN pad, and a full-screen green/red result with the member's name and photo.
