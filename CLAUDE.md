# BarHudking — notes for Claude

Bangalore bar/restaurant discovery PWA. React 19 + Vite + TypeScript +
Tailwind v4, deployed as a static site from `main` (Vercel/Netlify). Zero
budget: everything must stay on free tiers.

## Architecture

- **Places are static data**: `public/data/places.json` (~6k places, ~2k
  "complete" = Google rating + photo), built by the pipeline in
  `scripts/data/`. The app never calls a places API at runtime.
- **User data is local-first**: `src/lib/store.ts` (favorites, visits, notes,
  lists, spots, hidden, plans, superSuggest anchors) in localStorage, every
  record has `updatedAt` + soft delete, merged last-write-wins. Optional
  sync via Firebase (`src/lib/sync.ts` facade).
- **Social (Firebase, dormant until `VITE_FIREBASE_*` is set)**: `firebase.ts`
  (config, `firebaseEnabled`), `socialState.ts` (store + hooks, no SDK
  import), `social.ts` (lazy: Google auth, @handles, friendships, parties,
  sync to `users/{uid}/private/data`), `partyUtils.ts` (pure, tested).
  Rules in `firestore.rules` — keep them in step with social.ts writes.
  Pages: Parties (+Friends tab), PartyDetail (chat, edit), AddFriend
  (`/add/:handle`), FriendsPlaces (`/friends/places`, `/friend/:uid`).
  Friends' activity lives in `shared/{uid}` (favorites, visit summary, tips),
  readable only by accepted friends; `useFriends.ts` + `FriendHint` read it.
  After changing firestore.rules the owner must re-publish them in the console.
  Friend chat: `chats/{a_b}` + messages (FriendChat page, `/chat/:uid`), both
  chats use `ChatBox`. Admin (`/admin`, owner email in `admin.ts` + rules)
  reads `accounts/{uid}` (written on sign-in), all parties and friendships.
- **Sign-in**: Google (popup → redirect fallback) or email + password
  (`signInWithEmail` / `signUpWithEmail` / `resetPassword`). Email *links* are
  capped at 5/day on Spark, so they're no longer offered (old links still finish
  via `completeEmailLink`). Phone/SMS auth is Blaze-only — not used.
  `Onboarding.tsx`: on the home page a full-screen flow (sign in → name +
  @handle → install → notifications); when the visit *starts* on a shared link
  (`ARRIVED_BY_LINK`) the page shows first and a half-height `LinkSheet` (✕)
  offers sign-in + install. Steps snooze in localStorage (`barhudking:onboard:*`);
  e2e pre-snoozes them except in its own tests.
- **Offline**: `places.ts` saves its own copy of places.json to the
  `places-data` cache (first visits happen before the SW controls the page) and
  falls back to it when the network fails. `vite:preloadError` reloads once after
  a deploy. Security + immutable-asset headers live in vercel.json / netlify.toml.
- **Polls** (groups): `groups/{id}/polls/{p}` + a `kind: poll` message; `Polls.tsx`
  (CreatePollSheet, live PollCard via ChatBox `renderAttachment`). Members may
  only set `votes.<own uid>`; the creator can close.
- **Chat UI**: friend/group chats render in `ChatScreen` (portal, fixed, sized to
  `visualViewport` so the keyboard never pushes the page; body scroll locked;
  `isChatRoute` hides the nav). Viewport meta has `interactive-widget=resizes-content`. ChatBox groups messages, day
  separators, scrolls its own list (never the page).
- **Motion** (subtle, off under reduced motion): direction-aware page
  transitions in App (`navTabs.ts`), `Segmented` gliding tabs, nav icon pop,
  press feedback on chips/buttons/card links.
- **Chat messages are permanent** (party, friend and group): no delete in the
  UI, `allow delete: if false` in the rules.
- **Bills** live in top-level `bills/{id}` (16-char random id; `get` is public so
  `/bill/:id` (BillView) opens for anyone with the link; editors = owner or the
  group's members). Local bills also save there when signed in. Old
  `groups/{id}/bills` docs are migrated on open (`migrateGroupBill`).
- **Crew features** (`crew.ts` pure + tested; `GroupTools.tsx`, `PartyExtras.tsx`,
  `Community.tsx`, `UpiPay.tsx`, `Wrapped.tsx` + `wrappedCard.ts`):
  who's free (`groups/{id}/availability/{uid}`), where-to picks (taste of each
  member from shared activity), running tab (`groups/{id}/settlements` + group
  bills), arrivals (`parties/{id}.arrivals.{uid}`), repeat, rate the night
  (`parties/{id}/reviews/{uid}`, also logs a visit `party-<id>`), photo wall
  (`parties/{id}/photos` thumb + `photoFull` JPEG data URLs — no Storage on
  Spark), community `offers`/`events` (public read, Happy hour now filter),
  UPI id on `users/{uid}.upi`. useSocial selectors must return stable values
  (never `.filter()` inside a selector — infinite render loop).
- **Planning copy** follows the time of day: `occasion.ts` (brunch/lunch/
  evening/night) — never hard-code "night out".
- **Groups**: `groups/{id}` + messages (text / `kind: place|bill|poll`); GroupPage, GroupSheets, PlaceSheets (pick /
  send a place). `billSplit.ts` (pure: roles → per-kind split, taxes by
  consumption, fixed shares, largest-remainder rounding, settle-up) is
  unit-tested (bill photo scanning was tried and removed). SplitPage: `/split/me/:id` (localStorage,
  `bills.ts`) or `/split/:groupId/:id` (live via Firestore).
- **Push**: `push.ts` subscribes via the PWA service worker (`public/push-sw.js`
  is importScripts-ed by workbox) and stores subs in `users/{uid}/push`.
  `social.ts ping()` POSTs `/api/notify` → `server/notify.ts` (jose verifies the
  ID token, Firestore REST with a service-account token picks recipients,
  web-push 3 sends). NO firebase-admin: its jwks-rsa → jose require() crashes on
  Vercel. Keep server deps CommonJS-compatible (jose 5, web-push 3). Server code
  is typechecked by `tsconfig.server.json`; live check: GET `/api/notify`.
- Key libs: `discover.ts` (filters, search with typo tolerance + synonyms,
  scoring: `qualityScore` Bayesian, `recommendScore` with `momentBoost`
  time-of-day + taste boost, `diversify`, collections), `taste.ts` (For you),
  `hours.ts` (open now, `minutesUntilClose`), `superSuggest.ts` (places within
  range of ALL anchors: Bosch Adugodi, Bhoomika Layout RR Nagar, HSR),
  `theme.ts` (light/dark, applied pre-paint by an inline script in index.html).
- Pages: Discover, Map (Leaflet + supercluster, lazy), PlaceDetail, Saved
  (favorites/lists/plans/journal), Me, Collection, PlanPage + VotePage
  (link-based group voting, no backend), SharedList.
- **Link previews**: preview bots (WhatsApp, Telegram, iMessage, Google...) get
  page-specific og: tags. vercel.json rewrites /place, /collection, /bill, /add,
  /party, /shared, /vote to `api/og.ts` ONLY for bot user agents (`has` header;
  keep the list in step with `PREVIEW_BOTS` in `server/og.ts`), so people
  still get static index.html. `server/og.ts` swaps the block between
  `<!-- og:start -->`/`<!-- og:end -->` in index.html; data comes from
  `dist/og.json` (written by `scripts/og-data.ts` at the end of `npm run
  build`, not precached) and bills from Firestore REST (public get). Default
  card: `public/og.png`. Netlify: `netlify/functions/og.mts` (all requests).
- **Security** (SECURITY.md, docs/incident-response.md): full CSP in vercel.json +
  netlify.toml (same string; the inline theme script in index.html is allowed by
  sha256 hash — index.html is LF via .gitattributes, edit it → update the hash;
  `security.test.ts` checks). `vite preview` serves the same headers and e2e fails
  on any CSP violation. `/api/notify` rate-limits per IP/uid (in memory) and only
  pushes party/group invites to the caller's friends. Offers/events have a 30 s
  cooldown via `limits/{uid}` written in the same batch. Guests can leave a party.
  Me → Your data & privacy: download my data / delete account (`exportMyData`,
  `deleteMyAccount`); policy at `/privacy`. `accounts` logs last sign-in + method.
  CI: npm audit (prod high fails), TruffleHog secret scan, Dependabot.
- **Search in the URL**: Discover mirrors the search box to `?q=` (replace,
  debounced); a `q` in the URL wins on load, so reload/back/shared links keep it.

## Design language (keep it)

Editorial "bar menu": warm ink/paper themes, one brass accent (`--brand`),
Fraunces for headings (`font-display`), Geist for UI, hairline borders,
photo-led cards, typographic ratings ("★ 4.6 · 2.3K"). **No** neon gradients,
emoji in UI chrome, glowing pills or extra-bold type. Selected chips invert
(`chip-on`). Tokens live in `src/index.css` (`:root/.dark` and `.light`).
Animations are gentle and disabled under prefers-reduced-motion.

## Data pipeline (scripts/README.md has the detail)

`npm run data:osm` (free) → `data:enrich` (SearchApi, 1 credit/search, every
response cached in `data/raw/`, never re-spent) → `data:photos` (downloads
photos to `public/photos/g/*.webp`; Google photo links EXPIRE in weeks, so
never ship Google URLs) → `data:build`. `data:credits` shows key balance.
`--refresh-photos N` re-runs the N searches covering most photo-less places.
Open data: `data:overture` (Overture Maps, phones/websites/new venues `ov:<id>`)
and `data:crawl` (venues' OWN websites → `data/raw/sites.json` +
`public/photos/w/`, credited via `photoCredit`; parser + rules in
`scripts/lib/site.ts`, tested in `src/lib/site.test.ts`). Never crawl Zomato,
Swiggy, Google or social networks. Both only fill gaps in `data:build`.
`data:build` cleans names/phones/websites (`scripts/lib/clean.ts`) and merges
duplicates; ids that disappear in a merge go into `places.json` `aliases`
(old → current, carried forward from the previous file). The app resolves them
in `byId` and `setPlaceAliases` moves saved data (`remapPlaceIds`), so never
drop the aliases or build from scratch without the previous places.json.

## Checks before pushing

`npm run typecheck && npm run lint && npm test && npm run build`, then
`npx vite preview --port 4173` + `npm run e2e` (43 browser checks incl. no
broken images and no CSP violations). CI (.github/workflows/ci.yml) runs lint/typecheck/test/build.

## Gotchas on this machine (Windows, Git Bash)

- Working tree is CRLF (core.autocrlf). String-matching edit scripts must
  normalise `\r\n` first; prefer the Edit tool for small edits.
- Writing code through shell heredocs / JS template strings has corrupted
  regexes before (`\b` became a backspace, `\s` lost its backslash). After
  scripted edits, grep for `\x08` and check regexes.
- HTTP goes through a proxy (127.0.0.1:3128); `scripts/lib/env.ts` wires
  undici for Node fetch. Use `--noproxy '*'` for curl to localhost.
- No Python, no `gh` CLI. Headless Chrome is at
  `C:/Program Files/Google/Chrome/Application/chrome.exe` (used by e2e).
- Git author for this repo: jay-singh-01 <rjaysingh490@gmail.com> (set in
  repo config; the owner wants this personal identity here). No Co-Authored-By
  or Claude attribution lines in commits.
