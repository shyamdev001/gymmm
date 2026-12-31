# Setting up a new gym

Every gym gets its own copy of the app: its own database, its own server and its own website.
Nothing is shared between gyms. Plan on about an hour for the first gym, then 30 minutes each.

You need: the code in a GitHub repository, and accounts on MongoDB Atlas, Render, Netlify
(or Vercel), Cloudinary (photos) and a Gmail address for the gym's emails.

Write each value into a password manager as you go. Never paste them into chats or commit them.

---

## 0. Pick the names first

Choose these before you start, because each service needs the others' addresses:

| What | Example |
| --- | --- |
| Short name | `ironside` |
| Website address | `https://ironside.netlify.app` (later `https://www.ironsidefitness.in`) |
| Server name on Render | `gym-api-ironside` (the address becomes `https://gym-api-ironside.onrender.com`, or similar if the name is taken) |

## 1. Database (MongoDB Atlas)

1. Create a new **project** named after the gym, then a cluster in **Mumbai (ap-south-1)**.
2. Pick a tier **with backups** (Flex or above). The free M0 tier has no backups, so don't
   use it for a real gym.
3. Database Access → add a user with a long generated password, role *Read and write to any database*.
4. Network Access → allow `0.0.0.0/0`. Render's addresses change; the long password protects it.
5. Connect → Drivers → copy the connection string, put the password in, and add the database
   name before the `?`: `...mongodb.net/ironside?retryWrites=true&w=majority`.
   This is `MONGODB_URI`.

## 2. Photos and email

- **Cloudinary:** sign up, then copy the cloud name, API key and API secret from the dashboard.
- **Gmail:** use the gym's own Gmail. Turn on 2-step verification, then create an
  **App password** (Google Account → Security → App passwords). That 16-letter code is
  `EMAIL_PASSWORD`; the address is `EMAIL_USER`.

## 3. Server (Render)

Render makes the address from the service name, so pick the name from step 0 *when you create
the service*. Renaming it later does not change the address.

**Option A: Blueprint (quickest).** In the repository, change `name:` in `render.yaml` (at the
root) to this gym's server name, e.g. `gym-api-ironside`, and push. Render → **New → Blueprint** →
pick the repository. Render reads `render.yaml`, which already points at the server folder.

**Option B: by hand (any gym, no file edit).** Render → **New → Web Service** → the repository:

| Setting | Value |
| --- | --- |
| Name | `gym-api-ironside` |
| Region | Singapore |
| Root directory | `Gym-Backend-main/Gym-Backend-main` |
| Build command | `npm ci --omit=dev` |
| Start command | `node server.js` |
| Instance type | Starter (free instances sleep and skip the nightly expiry job) |
| Health check path | `/api/health` (Advanced) |
| Auto-deploy | Off (Advanced) |

Then add the settings listed in `render.yaml`. For each signing key (`JWT_SECRET`,
`RENEWAL_JWT_SECRET`, `RECEIPT_SIGNING_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `GYM_ATTENDANCE_SECRET`)
paste a fresh random value made on your own computer with:

```
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

**Both options**, fill in:
- `MONGODB_URI`: from step 1
- `FRONTEND_URL`: the website address from step 0
- Cloudinary and email values from step 2
- leave `BASE_URL`, WhatsApp and the optional extras empty for now

**Never change the signing keys after launch**: members would be signed out and emailed receipt
and renewal links would stop working. The "Verify this receipt" link printed on receipts also
carries a check code made from `JWT_SECRET`; receipts printed before this check code existed show
"This receipt link is out of date" online, and staff can still look them up under **Verify Receipt**.

Deploy, then copy the address shown at the top of the service page (it ends in `.onrender.com`).
That is the **server address** used below. Open `<server address>/api/health`: it should say
`success`. If the deploy fails, the log lists exactly which setting is missing.

## 4. The owner's account

Render → the service → **Shell**, then run:

```
npm run create-owner -- owner@ironsidefitness.in
```

The owner types their password at the hidden prompt: at least 8 characters, with letters and numbers. If they ever forget it:

```
npm run create-owner -- owner@ironsidefitness.in --reset
```

## 5. Website

### Netlify (recommended)

1. Netlify → **Add new site → Import from Git** → pick the repository.
   Base directory: `Gym-Frontend--main/Gym-Frontend--main`. Netlify picks up the build settings
   from `netlify.toml`.
2. Site name: `ironside` (so the address matches step 0).
3. Site configuration → **Environment variables**:

   | Name | Value |
   | --- | --- |
   | `API_PROXY_TARGET` | the server address from step 3 |
   | `VITE_GYM_NAME` | `Ironside Fitness` |
   | `VITE_GYM_CITY` | `Pune` |
   | `VITE_SITE_URL` | the website address |
   | `VITE_GYM_PHONE`, `VITE_GYM_EMAIL`, `VITE_GYM_STREET`, … | optional, used for search results |

   Leave `VITE_API_URL` empty: the site forwards `/api` to the server, so sign-in works on
   every phone, including iPhones.
4. Deploy, open the site, and sign in at `/admin` with the owner's account.
5. **Deploys → Lock to stop auto publishing.** New code is still built on every push, but each
   gym's site only changes when you publish it (see *Updating every gym*).

#### Signed forward (recommended): each visitor gets their own limits

Without this, the server sees Netlify's address instead of each visitor's, so visitors arriving
through the same Netlify edge share the per-address limits (for example 10 online joins per hour,
the sign-in lockouts). With it, Netlify signs every forwarded request and the server uses the
visitor's real address, but only when the signature checks out.

1. Make one random value on your own computer (never paste it into chat or email):
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. Netlify → Site configuration → **Environment variables** → add `NETLIFY_PROXY_SIGNATURE` with
   that value (scopes: all, so both the build and the forward can read it).
3. Render → the service → **Environment** → add `NETLIFY_PROXY_SIGNATURE` with **the same value**,
   and save (Render restarts the server).
4. Netlify → **Deploys → Trigger deploy** (the build writes the signed forward into
   `netlify.toml`), then publish that deploy if the site is locked.
5. Check: the site and sign-in at `/admin` work as before. Nothing breaks if the two values
   differ or one side is missing: the server then simply keeps using Netlify's address.

Leave the variable unset on both sides if the gym uses Vercel or calls the server directly. The
server never trusts Netlify's visitor-address header unless the request is signed with this value.

### Vercel (if the gym prefers it)

Same steps, with these differences:
- Root directory: `Gym-Frontend--main/Gym-Frontend--main`.
- Set `VITE_API_URL` to the server address instead of `API_PROXY_TARGET` (the forward only
  works on Netlify). Sign-in then relies on a cross-site cookie, which some iPhones block, so
  Netlify is the better choice.
- Vercel has no publishing lock: every push updates the site at once. If an update misbehaves,
  use **Instant Rollback** on the previous deployment.

## 6. The gym's own domain (optional)

1. Add the domain in Netlify (Domain management) and follow its DNS steps.
2. On Render, change `FRONTEND_URL` to `https://www.ironsidefitness.in`, add the bare domain
   to `ALLOWED_ORIGINS`, and set `WEBAUTHN_RP_ID=ironsidefitness.in`.
   **Do this before members set up fingerprint check-in.** Fingerprints are tied to the domain.
3. Update `VITE_SITE_URL` on Netlify and redeploy.

## 7. First settings (the owner, in Admin)

- **Settings → Gym details:** name, logo, colour, address, phone and opening hours, and
  *Where online payments go* (the UPI ID and payee name members pay to)
- **Settings → Plans and prices:** prices and lengths
- **Settings → Features:** turn check-in methods on or off, and set the gym's location
  (do this standing inside the gym)
- **Staff & Roles:** add receptionists. They can't see revenue, expenses or staff.
- Print the check-in and join posters from **Settings → Gym details → Printable posters**.

## 8. WhatsApp (optional)

Follow `Gym-Backend-main/Gym-Backend-main/WHATSAPP_SETUP.md`: Meta business account, permanent
token, the seven templates, then put the token and number ID on Render. Use **Settings →
WhatsApp → Send test** once Meta approves the templates.

---

## Before you hand it over

- [ ] `/api/health` says `success`
- [ ] The owner can sign in on a phone and on the desk computer
- [ ] Register a test member from the website, approve them, check the welcome email arrives
- [ ] Check in once with the wall QR, then delete the test member
- [ ] Atlas → Backup shows a snapshot
- [ ] The site address has the padlock (https)

## When something goes wrong

**A bad update.** Render → the service → Events → pick the last good deploy → **Rollback**.
Netlify → Deploys → pick the last good deploy → **Publish deploy**. Both take under a minute
and don't touch the database.

**Lost or damaged data.** Atlas → the cluster → Backup → **Restore** a snapshot, ideally into a new
cluster first so you can check it, then point `MONGODB_URI` at it. For an extra copy outside
Atlas, once a month run, from your own computer:

```
mongodump --uri "<MONGODB_URI>" --out "backups/ironside-2027-01-31"
```

**The server keeps restarting.** Open the Render logs. A missing setting is listed by name
at the top of the log.

**Signed out every few minutes on iPhone.** The site is calling the server directly. Make sure
`VITE_API_URL` is empty and `API_PROXY_TARGET` is set (Netlify).

## Updating every gym

Every gym builds from the same repository, so nothing goes live by itself: Render has
auto-deploy off and each Netlify site has publishing locked. To ship an update:

1. Merge it and run the tests.
2. Pick one gym. On Render, click **Manual Deploy → Deploy latest commit** and wait for
   `/api/health` to say `success`. Then, on Netlify, open **Deploys**, choose the newest
   deploy and click **Publish deploy**. Always update the server before the website.
3. Check that gym (sign in, open Members, one check-in), then repeat step 2 for the others.
