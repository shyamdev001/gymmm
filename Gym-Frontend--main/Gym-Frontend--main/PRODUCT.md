# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Owner** of a premium or boutique gym. Checks members, renewals and money mostly on their phone, a few times a day, often between other things.
- **Front-desk staff** (reception) running the desk on a laptop or desktop for whole shifts: checking people in, collecting renewals and payments, answering enquiries, sending WhatsApp follow-ups. Owner and reception use the product about equally (confirmed).
- **Trainers** with limited access: their PT members, sessions, diet and workout plans.
- **Members** on their phones (installable web app): see how many days their membership has left, check in at the gym (wall QR, fingerprint or PIN at the kiosk), sign in with a private 6-digit PIN, follow the diet and workout plans from their coach, renew, buy from the gym store.

## Product Purpose

Run a gym's whole membership business in one place: members and plans, renewals and payments (UPI, cash, Razorpay), attendance at the door, personal training, store and expenses, staff roles and permissions, and reminders and follow-ups on WhatsApp and email. Success: renewals are not missed, the desk moves fast at rush hour, the owner always knows the numbers, and members feel they belong to a premium club.

## Positioning

Sold to **premium and boutique gyms** (confirmed), white-label: one deployment per gym, carrying that gym's name, logo and colour. The product itself must feel as premium as the gyms that buy it. The member app is part of what the gym is selling to its own members.

## Operating Context

- India: rupees, Indian phone numbers, IST dates, UPI, WhatsApp as the main way gyms talk to members.
- Rush hours (early morning and evening) when the desk must be fastest.
- Entrance kiosk / attendance desk screen for check-ins, with member photo shown to staff.
- Thermal receipts and receipt verification links.

## Capabilities and Constraints

- Frontend: React 18, TypeScript, Vite, Tailwind, React Query, Zustand; installable PWA with a service worker. Backend: Node/Express/MongoDB.
- Per-gym branding comes from settings (name, logo, colour); the interface must work with any gym colour, light or dark.
- Roles: owner, receptionist, trainer, each with section permissions.
- Undecided: whether the owner side gets a dedicated phone layout or the responsive desktop layout is enough.

## Brand Commitments

- No fixed product brand yet; each gym's own brand leads. Leftover "Star Gym" naming in the code is legacy and will be removed.
- Owner rejected three earlier concepts (dark industrial, editorial newspaper, neon lime) as looking "AI-made and cheap"; asked for luxury, premium, "the best".

## Evidence on Hand

- No real gym photos or logo supplied yet (asked; not provided). Do not invent photos, testimonials, member counts or customer gyms. Demo data uses a fictional gym.
- Rejected concepts kept for reference in `../../design-directions/`.

## Product Principles

1. The gym's brand leads; the product frames it like a quiet, expensive setting.
2. Speed at the desk beats decoration: every frequent action is one step away.
3. Money and renewals are always visible and never ambiguous.
4. Members should feel like members of a club, not users of software.
5. Respect privacy: member data is shown only to the people who need it.
