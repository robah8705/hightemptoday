// rain.js — Kalshi daily rain market (KXRAIN) + observed precipitation for
// the Pro command center's Precipitation panel.
//
// KXRAIN is one event per day holding one binary market per city: YES if
// the day's total precipitation at the city's named CLI station is
// strictly greater than 0.00" — a Trace counts as NO. The market day is
// the climate day, which runs on LOCAL STANDARD TIME (LST) year-round, so
// the event date and the observation window are computed in LST, not in
// civil local time.
//
// Sources: Kalshi public API (api.elections.kalshi.com, no key) for the
// market; IEM ASOS hourly reports (p01i) for observed accumulation so
// far. The accumulation sums ONLY the top-of-hour routine reports
// (minute >= 50): special reports carry precip since the previous report
// and would double-count. It is a live tell, not the settlement — the
// market settles on the official daily climate report.
//
// Phoenix (KPHX) has no KXRAIN market — Kalshi dropped it from the city
// list (verified Nov 24, 2026 and again in the Dec 6, 2026 event). It
// returns code: null and the panel says so plainly.

const RAIN_CODE = {
  KLAS: "LV", KDFW: "DAL", KHOU: "HOU", KMIA: "MIA", KATL: "ATL",
  KLAX: "LAX", KSFO: "SFO", KSAN: "SAN", KDEN: "DEN", KMDW: "CHI",
  KMSP: "MIN", KOKC: "OKC", KMSY: "NOLA", KSAT: "SATX", KAUS: "AUS",
  KSDF: "SDF", KNYC: "NYC", KEWR: "EWR", KTTN: "TTN", KPHL: "PHIL",
  KDCA: "DC", KBOS: "BOS", KSEA: "SEA",
};
const STATION_TZ = {
  KPHX: "America/Phoenix", KLAS: "America/Los_Angeles", KDFW: "America/Chicago",
  KHOU: "America/Chicago", KMIA: "America/New_York", KATL: "America/New_York",
  KLAX: "America/Los_Angeles", KSFO: "America/Los_Angeles", KSAN: "America/Los_Angeles",
  KDEN: "America/Denver", KMDW: "America/Chicago", KMSP: "America/Chicago",
  KOKC: "America/Chicago", KMSY: "America/Chicago", KSAT: "America/Chicago",
  KAUS: "America/Chicago", KSDF: "America/Kentucky/Louisville", KNYC: "America/New_York",
  KEWR: "America/New_York", KTTN: "America/New_York", KPHL: "America/New_York",
  KDCA: "America/New_York", KBOS: "America/New_York", KSEA: "America/Los_Angeles",
};

const UA = { "User-Agent": "HighTempToday-Pro/1.0 (+https://hightemptoday.com)" };
const headers = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

// Offset (minutes east of UTC) of a time zone at an instant, via Intl.
function tzOffsetMin(tz, date) {
  const parts = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(date).forEach(p => { parts[p.type] = p.value; });
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, (+parts.hour) % 24, +parts.minute, +parts.second);
  return Math.round((asUTC - date.getTime()) / 60000);
}
// Standard-time offset: sampled in mid-January, when every US zone is on
// standard time (Phoenix never leaves it).
function stdOffsetMin(tz) { return tzOffsetMin(tz, new Date(Date.UTC(2026, 0, 15, 12))); }

function eventTicker(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return `KXRAIN-${String(y).slice(2)}${MONTHS[m - 1]}${String(d).padStart(2, "0")}`;
}
function ymdOf(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
const num = v => (v == null || v === "" ? null : Number(v));

async function kalshiMarket(event, code) {
  const r = await fetch(`https://api.elections.kalshi.com/trade-api/v2/markets?event_ticker=${event}&limit=100`, { headers: UA });
  if (!r.ok) throw new Error(`kalshi ${r.status}`);
  const d = await r.json();
  const m = (d.markets || []).find(x => x.ticker === `${event}-${code}`);
  if (!m) return null;
  const cli = (m.rules_primary || "").match(/at (CLI[A-Z]+)/);
  return {
    event,
    yesBid: num(m.yes_bid_dollars), yesAsk: num(m.yes_ask_dollars),
    last: num(m.last_price_dollars),
    vol24: num(m.volume_24h_fp), status: m.status || null,
    cli: cli ? cli[1] : null,
  };
}

async function iemObs(stid3, dayStartMs) {
  const from = new Date(dayStartMs - 3600e3), to = new Date(dayStartMs + 25 * 3600e3);
  const p = new URLSearchParams({
    station: stid3, data: "p01i",
    year1: from.getUTCFullYear(), month1: from.getUTCMonth() + 1, day1: from.getUTCDate(),
    year2: to.getUTCFullYear(), month2: to.getUTCMonth() + 1, day2: to.getUTCDate(),
    tz: "Etc/UTC", format: "onlycomma", latlon: "no", elev: "no",
    missing: "empty", trace: "T", direct: "no",
  });
  p.append("report_type", "3"); p.append("report_type", "4");
  const url = `https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?${p}`;
  // IEM occasionally drops a request — one retry before giving up.
  let text = null, lastErr = null;
  for (let attempt = 0; attempt < 2 && text == null; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(`iem ${r.status}`);
      text = await r.text();
    } catch (e) { lastErr = e; if (attempt === 0) await new Promise(res => setTimeout(res, 2000)); }
  }
  if (text == null) throw lastErr || new Error("iem fetch failed");
  let accum = 0, trace = false, measurable = false, through = null;
  for (const line of text.split("\n")) {
    const f = line.split(",");
    if (f.length < 3 || f[0] !== stid3) continue;
    const t = Date.parse(f[1].replace(" ", "T") + ":00Z");
    if (isNaN(t) || t < dayStartMs || t >= dayStartMs + 24 * 3600e3) continue;
    if (!through || t > through) through = t;
    const raw = (f[2] || "").trim();
    if (raw === "T") { trace = true; continue; }
    const v = num(raw);
    if (v == null) continue;
    if (v >= 0.01) measurable = true;              // any report: rain fell
    if (new Date(t).getUTCMinutes() >= 50) accum += v; // hourly reports only in the sum
  }
  if (accum >= 0.01) measurable = true;
  return { accumIn: Math.round(accum * 100) / 100, trace, measurable, through: through ? new Date(through).toISOString() : null };
}

exports.handler = async (event) => {
  const stid = (event.queryStringParameters?.stid || "").toUpperCase();
  const tz = STATION_TZ[stid];
  if (!tz) return { statusCode: 400, headers, body: JSON.stringify({ error: "unknown stid" }) };
  const code = RAIN_CODE[stid] || null;
  if (!code) {
    return { statusCode: 200, headers, body: JSON.stringify({ stid, code: null, note: "Kalshi does not list a daily rain market for this city." }) };
  }
  try {
    const off = stdOffsetMin(tz);
    const lstNow = Date.now() + off * 60000;              // LST wall clock, as UTC fields
    const lstDate = ymdOf(lstNow);
    const dayStartMs = Date.UTC(...lstDate.split("-").map((v, i) => i === 1 ? v - 1 : v)) - off * 60000;
    const nextDate = ymdOf(Date.UTC(...lstDate.split("-").map((v, i) => i === 1 ? v - 1 : v)) + 24 * 3600e3);
    const [today, tomorrow, obs] = await Promise.all([
      kalshiMarket(eventTicker(lstDate), code),
      kalshiMarket(eventTicker(nextDate), code).catch(() => null),
      iemObs(stid.slice(1), dayStartMs).catch(() => null),
    ]);
    return {
      // CDN-cached 4 minutes: the panel refreshes on Pro's 5-minute cycle,
      // and the cache keeps IEM's per-IP rate limit (429s seen Dec 5, 2026)
      // from eating the obs feed when several visitors load the same city.
      statusCode: 200, headers: { ...headers, "Cache-Control": "public, max-age=60, s-maxage=240" },
      body: JSON.stringify({ stid, code, lstDate, market: { today, tomorrow }, obs }),
    };
  } catch (e) {
    return { statusCode: 200, headers, body: JSON.stringify({ stid, code, error: String(e.message || e) }) };
  }
};
