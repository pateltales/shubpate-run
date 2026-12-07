import http from 'http';
import { exec } from 'child_process';
import https from 'https';
import fs from 'fs';

// Credentials come from the environment so no secret lives in this public repo.
//   STRAVA_CLIENT_ID      — defaults to this app's public client ID
//   STRAVA_CLIENT_SECRET  — required (Strava → Settings → My API Application)
//   STRAVA_REFRESH_TOKEN  — optional; when set the script runs non-interactively
//                           (this is how the GitHub Action syncs every day)
const CLIENT_ID = process.env.STRAVA_CLIENT_ID || '215721';
const CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET;
const REFRESH_TOKEN = process.env.STRAVA_REFRESH_TOKEN;
const OUTPUT_FILE = 'strava-data.json';
const REDIRECT_URI = 'http://localhost:8080/callback';
const AUTH_URL = `https://www.strava.com/oauth/authorize?client_id=${CLIENT_ID}&response_type=code&redirect_uri=${REDIRECT_URI}&approval_prompt=force&scope=activity:read_all`;

function httpsPost(url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname, path: u.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length }
    }, res => {
      let raw = '';
      res.on('data', d => raw += d);
      res.on('end', () => resolve(JSON.parse(raw)));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function httpsGet(url, token) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { Authorization: `Bearer ${token}` } }, res => {
      let raw = '';
      res.on('data', d => raw += d);
      res.on('end', () => {
        // Fail loudly on rate limits / auth errors instead of silently
        // treating an error body as "no more activities".
        if (res.statusCode !== 200) {
          reject(new Error(`GET ${url} → HTTP ${res.statusCode}: ${raw.slice(0, 300)}`));
          return;
        }
        resolve(JSON.parse(raw));
      });
    }).on('error', reject);
  });
}

async function fetchAllActivities(token) {
  let page = 1, all = [];
  while (true) {
    const batch = await httpsGet(
      `https://www.strava.com/api/v3/athlete/activities?per_page=100&page=${page}`,
      token
    );
    if (!Array.isArray(batch)) throw new Error(`Unexpected activities response: ${JSON.stringify(batch).slice(0, 300)}`);
    if (!batch.length) break;
    all = all.concat(batch);
    console.log(`  Fetched page ${page} (${batch.length} activities)...`);
    page++;
  }
  return all;
}

async function fetchAthlete(token) {
  return httpsGet('https://www.strava.com/api/v3/athlete', token);
}

function waitForCode() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost:8080');
      const code = url.searchParams.get('code');
      if (code) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h2>Authorization successful! You can close this tab.</h2>');
        server.close();
        resolve(code);
      } else {
        res.writeHead(400);
        res.end('Missing code');
      }
    });
    server.listen(8080, () => {
      console.log('\nOpening Strava authorization in your browser...');
      exec(`open "${AUTH_URL}"`);
      console.log('If the browser does not open, visit:\n' + AUTH_URL);
    });
  });
}

// ─── Helpers ───────────────────────────────────────────────────────────────
function metersToMiles(m) { return parseFloat((m / 1609.344).toFixed(2)); }

function secondsToPace(seconds, meters) {
  const secsPerMile = seconds / (meters / 1609.344);
  const m = Math.floor(secsPerMile / 60);
  const s = Math.round(secsPerMile % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function speedMph(seconds, meters) {
  const miles = meters / 1609.344;
  const hours = seconds / 3600;
  return parseFloat((miles / hours).toFixed(1));
}

function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = (seconds % 60).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function classifyRunDistance(meters) {
  const miles = meters / 1609.344;
  if (miles >= 25) return 'marathon';
  if (miles >= 12) return 'half_marathon';
  if (miles >= 9) return '15k';
  if (miles >= 5.5) return '10k';
  if (miles >= 2.8) return '5k';
  return 'other';
}

function classifyRideDistance(meters) {
  const miles = meters / 1609.344;
  if (miles >= 100) return 'century';
  if (miles >= 50) return 'gran_fondo';
  if (miles >= 25) return 'long';
  if (miles >= 10) return 'medium';
  return 'short';
}

function formatActivity(a, type) {
  const base = {
    id: a.id,
    name: a.name,
    type,
    date: (a.start_date_local || a.start_date).split('T')[0],
    distance_miles: metersToMiles(a.distance),
    distance_meters: a.distance,
    moving_time: a.moving_time,
    elapsed_time: a.elapsed_time,
    time_formatted: formatTime(a.moving_time),
    elevation_gain_ft: Math.round(a.total_elevation_gain * 3.28084),
    average_heartrate: a.average_heartrate || null,
    max_heartrate: a.max_heartrate || null,
    is_race: a.workout_type === 1,
    location: a.location_city ? `${a.location_city}, ${a.location_state || a.location_country}` : null,
    start_lat: a.start_latlng?.[0] || null,
    start_lng: a.start_latlng?.[1] || null,
    kudos: a.kudos_count,
    photos: a.total_photo_count,
    strava_url: `https://www.strava.com/activities/${a.id}`
  };

  if (type === 'run') {
    return {
      ...base,
      pace: secondsToPace(a.moving_time, a.distance),
      distance_category: classifyRunDistance(a.distance),
    };
  } else {
    return {
      ...base,
      speed_mph: speedMph(a.moving_time, a.distance),
      distance_category: classifyRideDistance(a.distance),
    };
  }
}

// ─── Best efforts (PRs) ────────────────────────────────────────────────────
const BEST_FILE = 'best-efforts.json';
const BEST_NAMES = { '5k': '5k', '10k': '10k', 'half-marathon': 'half_marathon', 'marathon': 'marathon' };
const MAX_DETAIL_CALLS = 60; // stay well under Strava's 100 requests / 15 min

async function updateBestEfforts(token, rawRuns) {
  let store = { checked_after: '1970-01-01T00:00:00Z', checked_ids: [], prs: {} };
  try { store = JSON.parse(fs.readFileSync(BEST_FILE, 'utf8')); } catch { /* first run */ }
  store.checked_ids ||= [];
  const checked = new Set(store.checked_ids);

  const toCheck = rawRuns
    .filter(r => r.start_date > store.checked_after && r.distance >= 5000 && !checked.has(r.id))
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (toCheck.length) console.log(`Checking ${toCheck.length} new run(s) for best efforts...`);

  let calls = 0;
  for (const run of toCheck) {
    if (calls >= MAX_DETAIL_CALLS) { console.log('  Reached the per-sync limit; the rest will be checked next sync.'); break; }
    let detail;
    try {
      detail = await httpsGet(`https://www.strava.com/api/v3/activities/${run.id}`, token);
      calls++;
    } catch (err) {
      console.log(`  Stopped checking best efforts: ${err.message.slice(0, 120)}`);
      break; // keep progress so far; try the rest next sync
    }
    for (const be of detail.best_efforts || []) {
      const key = BEST_NAMES[(be.name || '').toLowerCase()];
      if (!key) continue;
      const cur = store.prs[key];
      if (!cur || be.elapsed_time < cur.seconds) {
        store.prs[key] = {
          seconds: be.elapsed_time,
          date: run.start_date_local.split('T')[0],
          name: run.name,
          activity_id: run.id,
        };
        console.log(`  New ${key} best: ${formatTime(be.elapsed_time)} in "${run.name}"`);
      }
    }
    store.checked_ids.push(run.id);
  }

  fs.writeFileSync(BEST_FILE, JSON.stringify(store, null, 2) + '\n');

  const prs = {};
  for (const key of ['5k', '10k', 'half_marathon', 'marathon']) {
    const pr = store.prs[key];
    if (!pr) continue;
    prs[key] = {
      time: formatTime(pr.seconds), date: pr.date, name: pr.name,
      strava_url: `https://www.strava.com/activities/${pr.activity_id}`,
    };
  }
  return prs;
}

// ─── Main ──────────────────────────────────────────────────────────────────
async function getAccessToken() {
  if (!CLIENT_SECRET) {
    console.error('Missing STRAVA_CLIENT_SECRET. Run as:\n  STRAVA_CLIENT_SECRET=xxx node fetch-strava.mjs');
    process.exit(1);
  }

  let tokenRes;
  if (REFRESH_TOKEN) {
    console.log('Refreshing Strava access token...');
    tokenRes = await httpsPost('https://www.strava.com/oauth/token', {
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      refresh_token: REFRESH_TOKEN, grant_type: 'refresh_token'
    });
  } else {
    const code = await waitForCode();
    console.log('\nExchanging code for token...');
    tokenRes = await httpsPost('https://www.strava.com/oauth/token', {
      client_id: CLIENT_ID, client_secret: CLIENT_SECRET,
      code, grant_type: 'authorization_code'
    });
  }

  if (!tokenRes.access_token) {
    console.error('Token error:', tokenRes);
    process.exit(1);
  }

  if (!REFRESH_TOKEN) {
    console.log('\nRefresh token (save this as the STRAVA_REFRESH_TOKEN GitHub secret):');
    console.log(`  ${tokenRes.refresh_token}\n`);
  } else if (tokenRes.refresh_token && tokenRes.refresh_token !== REFRESH_TOKEN) {
    // Strava occasionally rotates refresh tokens; the old one stops working.
    // Never print the token in CI: Action logs on a public repo are public.
    console.log('::warning::Strava issued a new refresh token. If the next sync fails, run `node fetch-strava.mjs` locally and update the STRAVA_REFRESH_TOKEN secret.');
    if (!process.env.CI) console.log(`New refresh token: ${tokenRes.refresh_token}`);
  }

  return tokenRes.access_token;
}

(async () => {
  const token = await getAccessToken();
  console.log('Token obtained!\n');

  console.log('Fetching athlete profile...');
  const athlete = await fetchAthlete(token);

  console.log('Fetching all activities...');
  const activities = await fetchAllActivities(token);

  // Separate runs and rides by sport_type (authoritative), fall back to type
  const RUN_TYPES  = new Set(['Run', 'TrailRun', 'VirtualRun']);
  const RIDE_TYPES = new Set(['Ride', 'VirtualRide', 'EBikeRide', 'MountainBikeRide', 'GravelRide', 'Handcycle', 'Velomobile']);

  const rawRuns  = activities.filter(a => RUN_TYPES.has(a.sport_type  || a.type));
  const rawRides = activities.filter(a => RIDE_TYPES.has(a.sport_type || a.type));

  console.log(`\nTotal activities: ${activities.length}`);
  console.log(`  Runs:  ${rawRuns.length}`);
  console.log(`  Rides: ${rawRides.length}`);

  // Run PRs — Strava's own best efforts (the fastest 5K/10K/etc. segment
  // inside any run), kept in best-efforts.json. Each sync only checks runs
  // started after `checked_after` (the date it was seeded with Strava's
  // all-time bests) that it hasn't checked yet: one API call per new run.
  const prs = await updateBestEfforts(token, rawRuns);

  // Stats
  const runMiles  = rawRuns.reduce((s, r)  => s + r.distance, 0) / 1609.344;
  const rideMiles = rawRides.reduce((s, r) => s + r.distance, 0) / 1609.344;

  const output = {
    athlete: {
      name: `${athlete.firstname} ${athlete.lastname}`,
      username: athlete.username,
      profile_photo: athlete.profile,
      city: athlete.city,
      state: athlete.state,
      country: athlete.country,
    },
    run_stats: {
      total_runs: rawRuns.length,
      total_miles: parseFloat(runMiles.toFixed(1)),
      total_races: rawRuns.filter(r => r.workout_type === 1).length,
      years_active: [...new Set(rawRuns.map(r => (r.start_date_local || r.start_date).slice(0, 4)))].length,
    },
    ride_stats: {
      total_rides: rawRides.length,
      total_miles: parseFloat(rideMiles.toFixed(1)),
      years_active: [...new Set(rawRides.map(r => (r.start_date_local || r.start_date).slice(0, 4)))].length,
    },
    prs,
    runs:  rawRuns.map(a  => formatActivity(a, 'run')),
    rides: rawRides.map(a => formatActivity(a, 'ride')),
  };

  // Compare with what's already published.
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf8')); } catch { /* first run */ }

  // Safety net: a partial fetch must never wipe out the site's history.
  const prevCount = (previous?.runs?.length || 0) + (previous?.rides?.length || 0);
  const newCount = output.runs.length + output.rides.length;
  if (prevCount && newCount < prevCount * 0.9 && !process.env.FORCE_SYNC) {
    console.error(`Refusing to write: fetched ${newCount} activities but ${OUTPUT_FILE} has ${prevCount}. Set FORCE_SYNC=1 to override.`);
    process.exit(1);
  }

  if (previous) {
    const { synced_at: _ignored, ...prevData } = previous;
    if (JSON.stringify(prevData) === JSON.stringify(output)) {
      console.log('\nNo changes since last sync — leaving strava-data.json untouched.');
      return;
    }
  }

  fs.writeFileSync(OUTPUT_FILE, JSON.stringify({ synced_at: new Date().toISOString(), ...output }, null, 2));
  console.log('\nDone! Data saved to strava-data.json');
  console.log(`  Athlete:     ${output.athlete.name}`);
  console.log(`  Run miles:   ${output.run_stats.total_miles}`);
  console.log(`  Ride miles:  ${output.ride_stats.total_miles}`);
  console.log(`  Run PRs:     ${Object.keys(prs).map(k => `${k}: ${prs[k].time}`).join(', ')}`);
})();
