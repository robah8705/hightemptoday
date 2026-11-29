// kalshi-index.js — Kalshi Weather Index: the minute-resolution metro-area
// temperature series Kalshi publishes and uses to settle its HOURLY index
// markets (series tickers ending "HS"). Public endpoint, no auth, no key.
//
//   GET /live_data/weather/{city}              — the index series
//   GET /live_data/weather/{city}/calibrations — member stations, weights, offsets
//   https://external-api.kalshi.com/trade-api/v2
//
// ── WHAT THIS IS NOT ────────────────────────────────────────────────────────
// This index does NOT settle the daily-high markets this site is built around.
// Those settle on a single named station's NWS Daily Climate Report (CLI)
// print — one thermometer, whole degrees. The index is a weighted blend of
// several airport stations, published to 0.01°F, and it settles a different
// product. Never label an index number as a daily settlement figure.
// Standing site label: "HighTempToday Index — not the settlement print."
//
// ── SOURCING ────────────────────────────────────────────────────────────────
// Documented by Kalshi (docs.kalshi.com/api-reference/live-data/get-weather-index
// and .../get-weather-index-calibrations), so treated as reliable here:
//   · response schema and field meanings
//   · status values: normal | degraded | incomplete ("incomplete" only with
//     detailed=true; v is absent on incomplete points)
//   · contributors = count of accepted member stations
//   · station disposition codes, source (hf_asos | metar), receipt times
//   · calibration records: weights (sum to 1.0), offset_c, city_reference_c
//
// NOT found in Kalshi's own documentation — taken from a third-party
// description of the rules (minutetemp.com/docs/kalshi-weather-index) and
// UNVERIFIED against Kalshi:
//   · a minute becomes official ~5 min after it ends and is never revised
//   · the hour settles on the last official minute at or before the top of the
//     hour, looking back at most 60 minutes
//   · degraded minutes still settle; incomplete minutes never do
// settlementAt() implements that unverified rule. last_hour.settle_value is an
// INTERNAL field: do not present it to users as a settlement value until the
// rule is confirmed against Kalshi's own market rules.
//
// Modes: ?city=miami                  → index, current, last_hour, calibration
//        ?city=miami&mode=day         → station-local day so far + day max
//        ?city=miami&detailed=1       → adds per-station dispositions
//        ?city=miami&last_sec=7200    → window (default 5400s = 90 min)
//        ?mode=calibration&city=miami → full calibration timeline
//        ?mode=cities                 → all regions + which are live now

const BASE = "https://external-api.kalshi.com/trade-api/v2";
const UA = { "User-Agent": "HighTempToday/1.0", "Accept": "application/json" };

// Hide any reading whose newest official minute is older than this.
const STALE_SEC = 15 * 60;

// Kalshi's 13 index regions. `city` is our display name; daily:false = index
// only, no daily-high market in our 24-city set.
const REGIONS = [
  { id: "miami",               city: "Miami",         tz: "America/New_York",    daily: true  },
  { id: "dfw",                 city: "Dallas",        tz: "America/Chicago",     daily: true  },
  { id: "houston",             city: "Houston",       tz: "America/Chicago",     daily: true  },
  { id: "phl-delaware-valley", city: "Philadelphia",  tz: "America/New_York",    daily: true  },
  { id: "puget-sound",         city: "Seattle",       tz: "America/Los_Angeles", daily: true  },
  { id: "sf-bay",              city: "San Francisco", tz: "America/Los_Angeles", daily: true  },
  { id: "greater-boston",      city: "Boston",        tz: "America/New_York",    daily: true  },
  { id: "southeast-michigan",  city: "Detroit",       tz: "America/Detroit",     daily: false },
  { id: "kansas-city",         city: "Kansas City",   tz: "America/Chicago",     daily: false },
  { id: "minneapolis-st-paul", city: "Minneapolis",   tz: "America/Chicago",     daily: true  },
  { id: "nyc",                 city: "New York",      tz: "America/New_York",    daily: true  },
  { id: "chicago",             city: "Chicago",       tz: "America/Chicago",     daily: true  },
  { id: "la-coastal",          city: "Los Angeles",   tz: "America/Los_Angeles", daily: true  },
];
const REGION_IDS = REGIONS.map(r => r.id);

const ok = (body, cache) => ({
  statusCode: 200,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": cache || "public, s-maxage=30, stale-while-revalidate=120",
    "Access-Control-Allow-Origin": "*"
  },
  body: JSON.stringify(body)
});
const bad = (code, msg) => ({
  statusCode: code,
  headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  body: JSON.stringify({ error: msg })
});

async function jget(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error("Kalshi " + r.status + " " + url.replace(BASE, ""));
  return r.json();
}

// ── time helpers ────────────────────────────────────────────────────────────
function tzOffsetMs(tz, atMs) {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  });
  const p = {};
  for (const x of dtf.formatToParts(new Date(atMs))) if (x.type !== "literal") p[x.type] = x.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - atMs;
}
// UTC ms of the most recent midnight in `tz`. Two passes so DST days resolve.
function localMidnightMs(tz, nowMs) {
  const dtf = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const [y, m, d] = dtf.format(new Date(nowMs)).split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let ms = wall;
  for (let i = 0; i < 2; i++) ms = wall - tzOffsetMs(tz, ms);
  return ms;
}
const localDate = (tz, ms) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(ms));

// ── index helpers ───────────────────────────────────────────────────────────
const hasValue = p => p && p.v != null && p.status !== "incomplete";

// Newest point carrying a published value.
function newestOfficial(points) {
  for (let i = points.length - 1; i >= 0; i--) if (hasValue(points[i])) return points[i];
  return null;
}

// Last official minute at or before `topMs`, 60-minute lookback.
// Implements the UNVERIFIED third-party rule described in the header.
function settlementAt(points, topMs) {
  const floorMs = topMs - 3600000;
  let best = null;
  for (const p of points) {
    if (!hasValue(p)) continue;
    if (p.t > topMs || p.t < floorMs) continue;
    if (!best || p.t > best.t) best = p;
  }
  return best;
}

function activeCalibration(records) {
  const now = Date.now();
  let active = null;
  for (const c of records || []) {
    if (c.effective_at_ms <= now && (!active || c.effective_at_ms > active.effective_at_ms)) active = c;
  }
  return active;
}

// Shape `current` / `pending` / `stale` the same way everywhere.
function liveState(points, nowMs) {
  const current = newestOfficial(points);
  const newest = points[points.length - 1];
  // A trailing in-progress minute: stations present, no value yet.
  const pending = (newest && !hasValue(newest) && (!current || newest.t > current.t))
    ? { t: newest.t, status: newest.status, stations: newest.stations || null }
    : null;
  const ageSec = current ? Math.round((nowMs - current.t) / 1000) : null;
  return {
    current: current ? {
      t: current.t,
      value: Number(current.v.toFixed(2)),
      status: current.status,
      contributors: current.contributors ?? null,
      age_sec: ageSec
    } : null,
    pending,
    stale: ageSec == null ? true : ageSec > STALE_SEC,
    stale_after_sec: STALE_SEC
  };
}

const notLive = (region, configVersion, reason) => ok({
  city: region.id, display: region.city, live: false, stale: true,
  reason: reason || "No index minutes in this window. Region is configured but not currently publishing.",
  config_version: configVersion || null,
  fetched_at: new Date().toISOString()
}, "public, s-maxage=60, stale-while-revalidate=300");

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const mode = q.mode || "index";

  try {
    // ── region list with liveliness probe ──
    // Some regions answer 200 with an empty series, so configured != live.
    if (mode === "cities") {
      const probes = await Promise.allSettled(
        REGIONS.map(async r => {
          const d = await jget(`${BASE}/live_data/weather/${r.id}?last_sec=1800`);
          const pts = (d.timeseries || []).slice().sort((a, b) => a.t - b.t);
          const cur = newestOfficial(pts);
          const age = cur ? Math.round((Date.now() - cur.t) / 1000) : null;
          return {
            ...r,
            live: !!cur,
            stale: age == null ? true : age > STALE_SEC,
            config_version: d.config_version || null,
            last_minute_ms: cur ? cur.t : null,
            age_sec: age
          };
        })
      );
      const cities = probes.map((p, i) =>
        p.status === "fulfilled" ? p.value : { ...REGIONS[i], live: false, stale: true, error: true });
      return ok({
        cities,
        live_count: cities.filter(c => c.live && !c.stale).length,
        stale_after_sec: STALE_SEC,
        fetched_at: new Date().toISOString()
      }, "public, s-maxage=120, stale-while-revalidate=600");
    }

    const city = (q.city || "").toLowerCase().trim();
    if (!REGION_IDS.includes(city)) {
      return bad(400, `city must be one of: ${REGION_IDS.join(", ")}`);
    }
    const region = REGIONS.find(r => r.id === city);

    // ── full calibration timeline ──
    if (mode === "calibration") {
      const cal = await jget(`${BASE}/live_data/weather/${city}/calibrations`);
      return ok({
        city, display: region.city,
        units: cal.units,
        active: activeCalibration(cal.calibrations),
        history: cal.calibrations || [],
        fetched_at: new Date().toISOString()
      }, "public, s-maxage=3600, stale-while-revalidate=21600");
    }

    const detailed = q.detailed === "1" || q.detailed === "true";
    const now = Date.now();

    // ── day mode: station-local midnight → now ──
    if (mode === "day") {
      const fromMs = localMidnightMs(region.tz, now);
      const url = `${BASE}/live_data/weather/${city}?from=${fromMs}&to=${now}${detailed ? "&detailed=true" : ""}`;
      const data = await jget(url);
      const points = (data.timeseries || []).slice().sort((a, b) => a.t - b.t);
      if (points.length === 0) return notLive(region, data.config_version);

      // Highest published index minute so far today. Incomplete minutes excluded.
      let dayMax = null;
      for (const p of points) {
        if (!hasValue(p)) continue;
        if (!dayMax || p.v > dayMax.v) dayMax = p;
      }

      const state = liveState(points, now);
      return ok({
        city, display: region.city, mode: "day",
        has_daily_market: region.daily,
        live: !!state.current,
        units: data.units || "fahrenheit",
        config_version: data.config_version || null,
        timezone: region.tz,
        local_date: localDate(region.tz, now),
        window: { from_ms: fromMs, to_ms: now },

        // Peak of the metro-wide INDEX blend today. This is not the daily-high
        // settlement figure — that comes from one station's CLI print.
        day_max: dayMax ? {
          value: Number(dayMax.v.toFixed(2)),
          t: dayMax.t,
          status: dayMax.status,
          contributors: dayMax.contributors ?? null
        } : null,

        current: state.current,
        pending: state.pending,
        stale: state.stale,
        stale_after_sec: state.stale_after_sec,

        point_count: points.length,
        source: "Kalshi Weather Index (official, via public Trade API v2)",
        note: "Index blend — not the daily-high settlement print.",
        fetched_at: new Date().toISOString()
      });
    }

    // ── index (default) ──
    const lastSec = Math.min(Math.max(parseInt(q.last_sec || "5400", 10) || 5400, 60), 86400);
    const url = `${BASE}/live_data/weather/${city}?last_sec=${lastSec}${detailed ? "&detailed=true" : ""}`;
    const [idx, calRes] = await Promise.allSettled([
      jget(url),
      jget(`${BASE}/live_data/weather/${city}/calibrations`)
    ]);

    if (idx.status !== "fulfilled") throw new Error(idx.reason.message);
    const data = idx.value;
    const points = (data.timeseries || []).slice().sort((a, b) => a.t - b.t);
    if (points.length === 0) return notLive(region, data.config_version);

    const state = liveState(points, now);
    const lastTopMs = Math.floor(now / 3600000) * 3600000;
    const settled = settlementAt(points, lastTopMs);
    const cal = calRes.status === "fulfilled" ? activeCalibration(calRes.value.calibrations) : null;

    // Per-station rows from the newest minute that carries them.
    let stations = null;
    if (detailed) {
      for (let i = points.length - 1; i >= 0; i--) {
        if (points[i].stations && points[i].stations.length) {
          stations = { minute_ms: points[i].t, status: points[i].status, rows: points[i].stations };
          break;
        }
      }
    }

    return ok({
      city,
      display: region.city,
      has_daily_market: region.daily,
      live: !!state.current,
      units: data.units || "fahrenheit",
      config_version: data.config_version || null,
      timezone: region.tz,

      current: state.current,
      pending: state.pending,
      stale: state.stale,
      stale_after_sec: state.stale_after_sec,

      // INTERNAL — implements an unverified third-party reading of the
      // settlement rule. Do not surface as "settled at" in page copy until
      // confirmed against Kalshi's own market rules.
      last_hour: settled ? {
        top_of_hour_ms: lastTopMs,
        settle_minute_ms: settled.t,
        settle_value: Number(settled.v.toFixed(2)),
        status: settled.status,
        contributors: settled.contributors ?? null,
        lookback_min: Math.round((lastTopMs - settled.t) / 60000),
        rule_source: "third-party description, unverified against Kalshi docs"
      } : {
        top_of_hour_ms: lastTopMs,
        settle_value: null,
        note: "No official minute in the 60-minute lookback.",
        rule_source: "third-party description, unverified against Kalshi docs"
      },

      next_top_of_hour_ms: lastTopMs + 3600000,

      calibration: cal ? {
        config_version: cal.config_version,
        effective_at_ms: cal.effective_at_ms,
        change_reason: cal.change_reason || null,
        city_reference_c: cal.city_reference_c,
        stations: cal.stations
      } : null,

      stations,

      series: points.map(p => ({
        t: p.t,
        v: p.v != null ? Number(p.v.toFixed(2)) : null,
        s: p.status,
        n: p.contributors ?? null
      })),

      point_count: points.length,
      window_sec: lastSec,
      source: "Kalshi Weather Index (official, via public Trade API v2)",
      note: "Index blend — not the daily-high settlement print.",
      fetched_at: new Date().toISOString()
    });

  } catch (err) {
    return bad(502, err.message);
  }
};
