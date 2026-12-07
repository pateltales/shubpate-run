# run.pateltales.com

Personal running & riding portfolio built on Strava data. Static site hosted on GitHub Pages.

---

## Syncing Data from Strava

Data is fetched via the Strava API using `fetch-strava.mjs`, which writes everything to `strava-data.json`.

### Automatic sync (GitHub Actions)

`.github/workflows/sync-strava.yml` runs the script **every 6 hours** (and on demand from the Actions tab → *Sync Strava data* → *Run workflow*). If anything changed, it commits `strava-data.json` and GitHub Pages redeploys.

It needs three repository secrets (Settings → Secrets and variables → Actions):

| Secret | Where to get it |
|---|---|
| `STRAVA_CLIENT_ID` | strava.com/settings/api (optional — defaults to `215721`) |
| `STRAVA_CLIENT_SECRET` | strava.com/settings/api |
| `STRAVA_REFRESH_TOKEN` | Printed by the one-time local run below |

Safety checks: the script fails (and keeps the old data) on any Strava API error or rate limit, refuses to write if it fetched noticeably fewer activities than are already published (override with `FORCE_SYNC=1`), and leaves the file untouched when nothing changed. The site footer shows the real sync date from `synced_at`.

### Sync button (owner only)

The site has a **Sync** button in the top bar that runs the same workflow on demand, waits for it, and reloads the page with the new data. It is hidden from visitors and appears only in browsers where you've saved a GitHub key:

1. Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with access to **only** `pateltales/shubpate-run` and the permission **Actions → Read and write** (nothing else).
2. Open `https://run.pateltales.com/#sync-setup` and paste it. It is stored in that browser's local storage only — never in the repo or the page.
3. Repeat on each device you want the button on. To remove it, open `#sync-setup` again and click **Remove key**.

The key can only start and read this repo's workflows. When it expires, the button says so; make a new one and save it the same way.

### One-time setup / manual sync

Requires Node.js 18+.

```bash
STRAVA_CLIENT_SECRET=your_secret node fetch-strava.mjs
```

1. A local server starts on port 8080 and your browser opens the Strava authorization page automatically.
2. Click **Authorize** in Strava.
3. The script prints a **refresh token** — save it as the `STRAVA_REFRESH_TOKEN` secret.
4. It then fetches your athlete profile and every activity (100 per request) into `strava-data.json`.

To sync locally without the browser step, also set `STRAVA_REFRESH_TOKEN=...`. If a run warns that Strava issued a new refresh token, repeat the one-time setup to get a fresh one.

### What gets fetched

| Field | Description |
|---|---|
| `athlete` | Name, profile photo URL, city/state/country |
| `run_stats` | Total runs, total miles, total races, years active |
| `ride_stats` | Total rides, total miles, years active |
| `prs` | Strava best efforts for 5K, 10K, half marathon and marathon (see below) |
| `runs` | All runs — id, name, date, distance, pace, HR, elevation, race flag, etc. |
| `rides` | All rides — id, name, date, distance, speed, elevation, etc. |

**Activity type filtering:**
- Runs: `Run`, `TrailRun`, `VirtualRun`
- Rides: `Ride`, `VirtualRide`, `EBikeRide`, `MountainBikeRide`, `GravelRide`, `Handcycle`, `Velomobile`

**PR calculation:** PRs are Strava's own *best efforts* — the fastest 5K/10K/half/marathon stretch inside any run, by elapsed time — stored in `best-efforts.json`. It was seeded with Strava's all-time bests on Dec 7, 2026; each sync fetches the details of runs it hasn't checked yet (one API call per new run of 5 km or more, at most 60 per sync) and updates a record when a faster effort appears. To re-seed, edit `best-efforts.json` by hand.

**Dates** use each activity's local start time (`start_date_local`), so evening runs land on the right day.

---

## Project Structure

```
shubpate-run/
├── index.html          # Entire website (HTML + CSS + JS, single file)
├── strava-data.json    # Fetched Strava data — source of truth for the site
├── fetch-strava.mjs    # Node.js script to pull fresh data from Strava API
├── best-efforts.json   # Strava best efforts (PRs) + which runs have been checked
├── photos/             # Race photos served straight from this repo
├── .github/workflows/  # sync-strava.yml — scheduled Strava sync
├── CNAME               # run.pateltales.com — GitHub Pages custom domain
└── README.md           # This file
```

---

## Site Architecture (V2)

The site is a **single static HTML file** — no framework, no build tooling. It loads `strava-data.json` at runtime via `fetch()` and renders everything in the browser.

**Design:** dark fir background (`#0E1814`), light ink, moss green for runs, lake blue for rides, bib red reserved for races. Display type is *Big Shoulders Display*; text is *Libre Franklin*. Upcoming races are drawn as race bibs whose number is the day count.

### Dependencies (CDN only)

| Library | Version | Purpose |
|---|---|---|
| Chart.js | 4.4.0 | All charts |
| Google Fonts | — | Big Shoulders Display, Libre Franklin |

### Page Sections (top → bottom)

| Section | ID | Description |
|---|---|---|
| Nav | `.nav` | Name, section links, Runs / Rides toggle |
| Hero | — | Name, totals, latest activity, hero photo with the next race's bib pinned on it |
| 2027 season | `#season` | Timeline of the year plus one bib per race with a live countdown |
| Numbers | `#numbers` | Marathons' worth of miles, Seattle → NYC trips, Everest climbs, days moving |
| Records | `#records` | Personal bests (runs) or fastest rides, as a results table |
| Photos | `#photos` | Masonry gallery with captions and a full-screen viewer |
| Training | `#training` | Five charts (below); the volume chart has 60 days / 12 months / 10 years tabs |
| Calendar | `#calendar` | Heatmap of the last 52 weeks, runs and rides together, race days outlined |
| Log | `#log` | Every activity: search, year and distance filters, sortable columns, pages of 25 |

### Charts

All charts except heart-rate zones follow the **Runs / Rides toggle**.

| Chart | Type | What it shows |
|---|---|---|
| Volume | Bar + line | Miles as bars, elevation gain as a line (second axis) |
| Year against year | Multi-line | Running total of miles through each year; current year bold, lines labelled at their ends |
| Pace / speed over time | Scatter + line | Every activity over a mile, plus a 25-activity average. Pace axis inverted so faster is higher |
| Heart rate zones | Horizontal bar | Runs by average heart rate, five zones |
| How far, how often | Bar | Count of activities in each distance category |

### Race countdowns

Edit the `RACES` array at the top of the `<script>` in `index.html`:

```js
{ name:'Seattle Marathon', event:'Full marathon', start:'2027-11-28T07:00:00-08:00', startKnown:true,
  place:'Seattle, over Thanksgiving weekend', band:'#C62F2B', short:'Seattle', url:'…' }
```

- `start` needs the Pacific offset: `-08:00` in winter, `-07:00` from mid-March to early November.
- If the start time isn't announced, use `T00:00:00` and `startKnown:false` — the bib then shows the date only.
- `band` is the bib's header color; `short` is the label on the season timeline.
- `course` is the back of the bib, shown on hover (tap on phones, Tab on keyboards): `{ type, distance, distanceSub?, elevLabel, elev, note }`. Values are approximate, taken from published course data.
- Add `kind:'ride'` for bike events (e.g. STP) so the finished bib links to that day's ride instead of a run.
- The next upcoming race is pinned to the hero photo automatically. After a race, its bib shows a check mark and links to that day's run on Strava with its time.
- The season timeline spans Dec 2026 – Dec 2027; update `t0` / `t1` in `renderSeason()` for a new season.

### Photo Gallery

Photos come from two places, set per entry in `RUN_PHOTOS` / `BIKE_PHOTOS`:

- **In this repo** (simplest): put the image in `photos/` (resize to ~2000 px on the long side) and add `{ src: 'photos/your-photo.jpg', caption: 'Race name, year' }`.
- **On S3** (`pateltales-photography` bucket, `shubpate-run/` or `shubpate-bike/` prefix): add `{ file: 'your-photo.jpg', caption: '…' }`, URL-encoding spaces and parentheses (`%20`, `%28`, `%29`).

The grid is a masonry layout, so any number of photos and any mix of portrait and landscape works. `HERO_PHOTO` sets the large photo at the top for each mode.

---

## Hosting

- **Platform:** GitHub Pages (`pateltales/shubpate-run` repo, `main` branch)
- **Domain:** `run.pateltales.com` (CNAME → `pateltales.github.io`)
- **DNS:** Managed at Namecheap
- **Deploys** on every push to `main` (~30 seconds), including the automatic Strava sync commits
