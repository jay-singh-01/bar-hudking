# BarHudking

Bangalore bar & restaurant discovery PWA: ~4,800 bars, pubs, breweries, cafés,
clubs and restaurants with ratings, approximate cost for two, opening hours,
a map, personal lists and a visit journal.

**v2 works with no backend at all.** The place catalogue ships with the app
(`public/data/places.json`) and each person's favorites, visits, notes and
lists live on their own device. Firebase is *optional* — it only adds
Google sign-in, friends, parties and cross-device sync. If it disappears again,
nothing breaks.

## What changed in v2 (and why)

v1 kept *everything* in one Supabase project — the places table and every
user's data — and refused to start without it (`supabase.ts` threw at import
time, and the app was gated on an anonymous sign-in). Losing the project
meant a blank screen and losing all seeded places.

v2:

- Places are a static, versioned JSON file built by `scripts/data/*`, from
  free OpenStreetMap data plus optional cached Google enrichment.
- User data is local-first (`src/lib/store.ts`), with record-level
  last-write-wins merging so devices can sync in any order.
- Accounts are optional (Firebase since v2.1, see below). The app never
  needs them to start.

## Features

- **Discover**: search that tolerates typos and everyday words ("koramangla",
  "beer", "coffee"), Super Suggest, Tonight (open now and for at least two more
  hours), a filter sheet with a ₹ budget slider, and seven sort orders.
- **For you**: suggestions based on what you save and rate highly, each with
  the place it resembles ("Like Toit").
- **Collections** with photo covers, **Surprise me**, and a clustered **map**.
- **Place page**: rating, cost for two, hours, book a table, directions,
  call, ride, a link to the full Google reviews, and a **share card** image.
- **Your data**: favourites (swipe a card left to save), lists, visit
  journal with ratings and spend, private notes, stats and badges.
- **Plans**: shortlist 2–5 places, send the link, friends vote and send a
  reply link back — the tally updates on your phone, no backend needed.
- **Something wrong?** hides a place for you (closed, wrong info, not for
  me); undo from Me → Hidden places.
- **Search suggestions** (recent searches and quick ideas), a **Recently
  viewed** row, and tap a place's area to explore that neighbourhood.
- **Light and dark** themes (follows the phone by default), and an offline
  notice when the connection drops.
- **Parties** (with Firebase): friends by @handle or invite link, plan a
  night at a place, a 2-week calendar strip, live RSVPs, party chat, host
  edits, .ics export and a WhatsApp share. "Tonight with friends" on Discover.
- **Friends' places**: where friends have been (with their rating), what they
  saved and their tips ("order the ghee roast", "service is slow on
  weekends") — on place pages, cards, a Discover row, a filter, a page and
  each friend's profile. Opt-out toggle; notes and spend never leave the device.
- **Groups**: group chats with friends; share places as cards (also to a
  single friend, from any place page), plan a night with the whole group,
  admins add/remove people.
- **Bill splitter** (`/split`, also from a party or a group): tag each person
  veg / non-veg / drinks / soft drinks in any mix; each part of the bill is
  split only among those who had it, taxes and service charge spread by
  consumption, lock anyone to a fixed amount, record who paid and get who-owes-
  whom. Scan a bill photo (Tesseract.js, on the device) to fill items with
  guessed kinds. Group bills are shared and update live; others stay on the
  device.
- **Alerts**: in-app toasts and a dot on the Parties tab for invites, chat and
  friend requests, plus browser notifications while the app is open.
- **Surprise me** picks from the categories, rating, budget and distance you
  choose; filters for alcohol, pure veg and open late.
- Installable, works offline.

## Setup

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests
```

That's it — no env vars are required. Optional features are switched on in
`.env.local` (see `.env.example`).

## Place data

The catalogue is built in two independent layers, both cached so you never
pay twice:

```bash
npm run data:osm       # free: all named venues in Bangalore from OpenStreetMap
npm run data:enrich    # paid: Google ratings/prices/photos via SearchApi (cached per query)
npm run data:build     # free, offline: merges both into public/data/places.json
```

Then commit `public/data/places.json` (and `data/raw/searchapi/`, so the
credits you spent are never lost).

See `scripts/README.md` for the SearchApi budget plan (it's tuned for 100
credits) and other free/cheap data options.

## Optional: accounts, friends & parties (Firebase, free Spark plan)

Without this the app works fully on one device; the Parties tab just says it
isn’t switched on. With it, people sign in with Google, pick an @handle, add
friends (by handle or an invite link `/add/<handle>`), plan parties at a place
with a date and time, invite friends (or show it to all of them), RSVP live,
add it to their calendar (.ics), and their saved data syncs across devices.

1. console.firebase.google.com → Add project (Analytics not needed).
2. Build → Authentication → Get started → Sign-in method → enable **Google**.
   Settings → Authorized domains → add your deployed domain.
3. Build → Firestore Database → Create database (production mode, region
   `asia-south1`). Rules tab → paste `firestore.rules` → Publish.
4. Project settings → General → Your apps → Web app (</>) → copy the config
   into `.env.local` and your host’s env vars as `VITE_FIREBASE_API_KEY`,
   `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`,
   `VITE_FIREBASE_APP_ID` (and optionally `VITE_FIREBASE_MESSAGING_SENDER_ID`,
   `VITE_FIREBASE_STORAGE_BUCKET`). Redeploy.

The web config isn’t secret; `firestore.rules` is what protects the data
(profiles are visible to signed-in users; parties only to their audience;
synced data only to its owner). Spark limits (50k reads / 20k writes a day)
are far above what a friend group uses. No Cloud Functions or Storage needed.

## Optional: push notifications (free, works with the app closed)

Installed apps (Android "Install"/"Create shortcut", desktop, and iPhone after
"Add to Home Screen" on iOS 16.4+) get notifications for invites, plan changes,
cancellations, RSVPs to your party, party chat, friend chat and friend
requests. Standard Web Push, sent by `/api/notify` — a serverless function on
Vercel (`api/notify.ts`) or Netlify (`netlify/functions/notify.mts`), both
free tiers. The server verifies the caller and works out recipients itself
(`server/notify.ts`).

Set these in the host’s environment variables (they are in `.env.local`
after setup; never commit them) and redeploy:

- `VITE_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — generate
  with `npx web-push generate-vapid-keys` (subject: `mailto:you@example.com`).
- `FIREBASE_SERVICE_ACCOUNT` — Firebase console → Project settings → Service
  accounts → Generate new private key; paste the whole JSON as one line.

## Admin

The owner (`ADMIN_EMAIL` in `src/lib/admin.ts`, and `isAdmin()` in
`firestore.rules` — change both together) gets Me → Admin: everyone who has
signed in (email, joined, last active, installed, notifications, friends,
plans) and every plan.

## Optional: map style

The default map uses keyless OpenStreetMap tiles, darkened in CSS. For a
purpose-built dark style set `VITE_MAP_TILE_URL` (and
`VITE_MAP_TILE_ATTRIBUTION`), e.g. Stadia Maps `alidade_smooth_dark` (free
tier; register your domain). CARTO basemaps now require an API key.

## Deploying

Static build, no server: `npm run build`, then deploy `dist/`.
`vercel.json` / `netlify.toml` already handle SPA routing. Add any optional
env vars in the host's settings.
