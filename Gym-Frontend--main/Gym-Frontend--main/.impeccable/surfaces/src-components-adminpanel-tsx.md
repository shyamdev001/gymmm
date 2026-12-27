---
version: 1
slug: "src-components-adminpanel-tsx"
primary_target: "src/components/AdminPanel.tsx"
related_targets: ["src/components/Admin/DashboardSection.tsx"]
---

# Staff app (/admin)

Scope: the whole staff app (dashboard and every section), Operate mode. Member app and kiosk stay on Intaglio this round.
Audience and job: owner (phone, between other things) and front desk (laptop, whole shifts) running members, renewals, money and the door. Success: a bright, attractive, colourful app with real charts for money, attendance, members and renewals, still fast at rush hour.
Constraints: per-gym colour stays the gym's identity (crest, primary action); section hues are a fixed navigation code. Light ground (owner rejected the dark look: "too black"). No invented figures; charts drawn only from real data.

## Direction contract

THESIS: The staff app is a boxed-software reference manual lying open at a tabbed section: every section owns a divider hue, the open section's board fills the page edge, and the work sits on milk-acetate leaves above it. Refuses the white-card SaaS dashboard and the dark neon gym app.

OWN-WORLD: Board hues: chrome yellow, oxide orange, grass, teal, ultramarine, violet, sienna; vermilion held out for errors only. Ground is warm milk paper (#F7F5EF family), leaves are near-white acetate with 1px ink rules (#16181A ink, never pure black), 4px corners, a short hard shadow on the cut edge. Archivo (width axis): condensed caps heads, regular UI; Red Hat Mono tracked caps for labels and every figure. Primary button = gym colour fill, squared; secondary = 1px ink outline; selected = punched hole.

STORY: The desk opens the manual at Dashboard (chrome yellow), sees today's numbers and four chart plates, and jumps by tab to Members, Money, Attendance. The tab rail's height per section reads as the app's extent; colour tells them where they are without reading.

FIRST VIEWPORT: Left: stepped tab rail, each section a coloured tab with mono label, current tab extended into the board strip that runs down the page edge. Top: gym crest + "DASHBOARD" in condensed caps 40px, date and live headcount in mono at right, primary action (Add member) top right. Below: a 4-up row of figure leaves (takings today, inside now, active members, renewals due) with mono sparkbars; then a 2x2 grid of chart leaves: Money (30-day takings bars + method split), Attendance (today by hour vs usual, week-day strength), Members (status split + joins per month), Renewals (due next 7 days + renewed vs lapsed).

FORM: Challenger "rw-manual-acetate-tab-board" (Tabbed Manual), chosen by the user over the assigned direction (my list position 5, The Members' Register). Seed key 26eb441f. Translation: section hues are fixed navigation; the gym's own colour carries identity and the primary action.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
