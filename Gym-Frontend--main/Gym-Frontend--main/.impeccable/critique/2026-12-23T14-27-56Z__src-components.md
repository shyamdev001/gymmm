---
target: staff app, member app, kiosk
total_score: 27
max_score: 40
na_heuristics: 
p0_count: 1
p1_count: 4
target_identity: "file:D:\\Final Gym\\GYM FINAL\\Gym-Frontend--main\\Gym-Frontend--main\\src\\components"
timestamp: 2026-12-23T14-27-56Z
slug: src-components
---
Method: dual-agent (A: design review · B: detector + browser)
Target: staff app, member app, kiosk (src/components). Staff app reviewed from source only (not signed in).

Score 27/40. Heuristics: status 3, real world 2, control 3, consistency 2, error prevention 3, recognition 3, efficiency 3, minimalism 3, recovery 3, help 2.

Specificity: Live Pass and staff login are authored Intaglio; most other screens are a consistent but generic dark ledger (re-inked old layouts). About 35% Intaglio.

Detector: 165 findings, mostly advisory font-size drift (15px x62 undocumented; Bodoni at ~14 sizes). False positives: gray-on-color (ink remap), thermal receipt colours, pass glow and frame (documented). Real: width transitions on progress bars and sidebar.

P0 White-label leak: "Star Gym" in manifest-member.json, index.html, seo.ts; theme_color mismatch.
P1 Dashboard DayStrip: glow card, gradient area chart, foil-filled money; the documented Day Note not built.
P1 Default brand colour is raw Tailwind amber #f59e0b, colliding with foil and "due today" amber; presets are Tailwind 500s.
P1 Two dialog systems: DialogHost (uiConfirm) and MemberPlansPanel still old SaaS style.
P1 Kiosk: lapsed member gets a "Checked in" success screen; name in Bodoni, days left in sans; Clear key in Inter 28px; no crest/frame.
P2 Fingerprint card, install banner, iOS guide still legacy styles; desk check-in panel closed by default; mixed date/time formats; nav labels vs page titles; Inter still loaded; amber overloaded; sky-500 off palette.
