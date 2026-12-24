# Data pipeline

Builds `public/data/places.json`, the app's entire place catalogue. Nothing
here runs in the app or the deploy. You run it by hand when you want fresher
data.

```
data:osm ─────► data/raw/osm.json ────────┐
data:enrich ──► data/raw/searchapi/*.json ┤
data:overture ► data/raw/overture.json ───┼──► data:build ──► public/data/places.json
data:crawl ───► data/raw/sites.json ──────┘
                public/photos/w/*.webp
```

## 1. OpenStreetMap base layer — free

```bash
npm run data:osm
```

Pulls every named bar, pub, restaurant, café, brewery, biergarten and
nightclub inside Greater Bangalore from the Overpass API. That's ~4,800
venues with location, cuisine, and often opening hours, phone, website and
features like outdoor seating, veg options, Wi-Fi and wheelchair access. No
key needed; re-run whenever you like. The raw dump is git-ignored.

OSM has **no ratings, review counts or prices**. That's what step 2 adds.

## 2. Google enrichment via SearchApi — 1 credit per call

```bash
npm run data:enrich -- --dry-run      # show the plan + credit cost, spends nothing
npm run data:enrich -- --test         # spends 1 credit; prints the raw result so you can check fields
npm run data:enrich -- --budget 40    # spend at most 40 credits (default 20)
```

Every search runs on **two SearchApi engines**, because neither has
everything:

| Engine | Gives | Cache folder |
| --- | --- | --- |
| `google_maps` | rating, exact review count, hours, photo, description, phone, website, booking link | `data/raw/searchapi/` |
| `google_local` | rating, review count, **per-person price range** (≈55% of places) | `data/raw/searchapi-local/` |

Both return the same Google `place_id`, so `data:build` merges them exactly.

Every response is cached. **Commit both folders.** Re-runs skip anything
already cached, so a credit is never spent twice, and you can rebuild the
catalogue from the cache forever. To check your balance, SearchApi's
`/api/v1/me` endpoint is free.

### What's been spent (Oct 2026, 300 credits over 3 keys)

Every search runs on both engines, so one search = 2 credits. The plan in
`plan()` is tiered and fully cached; `--dry-run` shows anything left.

| Tier | Searches | Credits |
| --- | --- | --- |
| done | Bars & best restaurants in 20 core areas, 4 city-wide specials, cafés in 4 areas | 96 |
| A | Cafés in the focus areas; Basavanagudi, UB City, Gandhi Bazaar, VV Puram | 28 |
| B | Page 2 of restaurants and bars in the 12 main focus areas | 48 |
| C | Banashankari, Bannerghatta Rd, BTM (Super Suggest zone) + 18 city-wide "best of" | 44 |
| D | Page 3 of restaurants, page 2 of cafés in the main areas | 48 |
| E | Page 3 of bars in the busiest areas, more Super Suggest zone, specials page 2 | 32 |

Focus areas: Indiranagar, Koramangala, Church Street/Lavelle Road, MG
Road/Brigade Road, UB City, Malleshwaram, Basavanagudi (Gandhi Bazaar, VV
Puram), Jayanagar, J. P. Nagar, HSR Layout, Whitefield, Bellandur, Sarjapur
Road.

Check a key's balance for free with `npm run data:credits`. To spend more
later, add queries (or a new tier) to `plan()` — cached ones never re-run.

### Photos are self-hosted

Google's photo links in search results are signed and **expire after a few
weeks** (they start returning 403). So photos are downloaded once and served
from the app itself:

```bash
npm run data:photos                          # free: downloads any still-valid links to public/photos/g/<place_id>.webp
npm run data:enrich -- --refresh-photos 98   # 98 credits: re-runs the searches covering the most places missing a photo
npm run data:photos                          # download the fresh links straight away
npm run data:build
```

`data:build` uses, in order: the downloaded 560px photo, else the small
inline thumbnail `google_local` returned (saved in
`data/raw/searchapi-local-images/`), else no photo. It never writes a Google
URL into the app. Commit `public/photos/`.

### How merging works (`data:build`)

- A Google result within 250 m of an OSM venue with a similar name (token
  overlap, ignoring words like "bar", "restaurant", "Bangalore") enriches that
  venue. The OSM id is kept, so user favorites survive rebuilds.
- Unmatched Google results become new places with a `g:<place_id>` id.
- **Cost for two** is approximate. It uses, in order: Google's per-person
  price range × 2 (from `google_local`), an explicit "₹X for two" in the review snippet, or the
  Google price level (₹–₹₹₹₹). The app labels it as approximate. Google's
  "₹1–200" (meaning "up to ₹200") is read as ₹100–200 a head.
- **Clean-up** (`scripts/lib/clean.ts`): names lose branch/tagline/city
  suffixes ("Mani's Dum Biryani - Indiranagar" → "Mani's Dum Biryani"; the area
  is shown anyway), all-lowercase names get title case, phones become
  "+91 98450 12345" / "+91 80 4123 4567", websites get `https://`, and unrated
  OSM placeholders ("Restaurant", "Canteen") are dropped. Names that differ only
  in spacing ("ToyBoy" / "Toy Boy") count as the same venue.
- **Ids stay valid**: when a rebuild merges a place into another, its old id
  goes into `aliases` in places.json (old → current). The app opens old links
  through it and moves people's favorites, visits and lists to the new id.
  Aliases are read from the previous places.json, so rebuild over it.

## 3. Overture Maps — free

```bash
npm run data:overture
```

Open data from Meta, Microsoft, Foursquare and others, released monthly. Gives
~21,000 food & drink places in Bangalore; we use the phones and websites, plus
new venues. Only the slices covering Bangalore are downloaded (~40 MB of an
800 MB file), and nothing if the release hasn't changed. Git-ignored, like OSM.
No ratings or prices.

## 4. Venues' own websites — free

```bash
npm run data:crawl                      # everything not read in the last 90 days
npm run data:crawl -- --limit 100       # a quick batch
npm run data:crawl -- --minutes 20      # stop after a while; the next run carries on
```

Reads the structured data (JSON-LD, Open Graph) sites publish for search engines
and link previews: photo, description, hours, cuisine, phone, "for two" prices.

- **Never crawled**: Zomato, Swiggy, Google, Instagram and other platforms
  (`ownSite` in `scripts/lib/site.ts`), and any private-network address.
- **Polite**: obeys robots.txt as `BarHudking`, one request at a time per site
  with a pause. Results are cached in `data/raw/sites.json`: commit it.
- **Photos** go to `public/photos/w/` after checks that drop logos, posters on
  flat backgrounds and small images. Each shows a credit linking to the venue.
- **data:build decides what's used**: the page must name the venue
  (`siteMatches`), hotel sites are ignored for photos and text, and a website
  only fills gaps. A venue only Overture knows is added (`ov:<id>`) when
  Overture is ≥80% confident and its live website names it, mentions Bangalore and has a photo.
  An image shared by more than 3 places is a brand image and isn't used.
- **Hijacked domains** (expired, now gambling pages) are never used and their
  links are removed; the build prints them.
- **Look at new photos before shipping them.** Add posters, logos and wrong
  subjects to `data/photo-reject.json` and build again.
- A site is left alone for the rest of a run after 3 failures in a row;
  `--retry-errors` tries failed pages again before the 90 days are up.
- `npm run data:build -- --prune-photos` deletes website photos no place uses.

## Other free / cheap ways to get ratings and reviews

| Option | Cost | What you get | Notes |
| --- | --- | --- | --- |
| **OpenStreetMap** (used) | Free | Names, location, cuisine, hours, features | No ratings or prices |
| **SearchApi** (used, cached) | ~1 credit per 20 places | Ratings, counts, price, photo, snippet | Best value per credit for bulk ratings |
| **SearchApi `google_maps_reviews` engine** | 1 credit per place per page | Full reviews for one place | Too expensive for bulk; fine for a handful of favourites |
| **Community stats** (built in, needs Supabase) | Free | Real ratings and actual spend for two from your own users | Grows as people log visits |

Zomato/Swiggy have no public API and their terms prohibit scraping, so
they're not used.
