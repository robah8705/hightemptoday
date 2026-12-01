#!/usr/bin/env node
// build-on-this-day-data.mjs — On This Day climatology explorer data builder.
//
// Reads the empirical CLI archive (~/workspace/kalshi-trading/empirical/cli/
// <STATION>.csv, format date,cli_high_f — official CLI daily highs via IEM)
// and emits one compact JSON per station for the On This Day page:
//
//   { station, city, first, last, days, rows: [[doy366, year, highF], ...] }
//
// doy366 is the day index in a 366-day leap template (Jan 1 = 0, Dec 31 = 365)
// so calendar windows wrap cleanly across year boundaries and Feb 29 has a
// home. The page does the counting client-side (window filter, stats,
// histogram, bracket hit-%) from these rows — counted, never modeled.
//
// Usage: node scripts/build-on-this-day-data.mjs [outDir]
// Default outDir: ./on-this-day-data

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const SRC = '/home/hatch/workspace/kalshi-trading/empirical/cli';
const OUT = process.argv[2] || join(process.cwd(), 'on-this-day-data');

const CITIES = {
  KNYC: 'New York', KEWR: 'Newark', KTTN: 'Trenton', KPHL: 'Philadelphia',
  KBOS: 'Boston', KDCA: 'Washington DC', KMIA: 'Miami', KATL: 'Atlanta',
  KSDF: 'Louisville', KMSY: 'New Orleans', KHOU: 'Houston', KDFW: 'Dallas',
  KSAT: 'San Antonio', KAUS: 'Austin', KOKC: 'Oklahoma City', KMDW: 'Chicago',
  KMSP: 'Minneapolis', KDEN: 'Denver', KPHX: 'Phoenix', KLAS: 'Las Vegas',
  KLAX: 'Los Angeles', KSAN: 'San Diego', KSFO: 'San Francisco', KSEA: 'Seattle',
};

// Cumulative days before each month in a leap year.
const CUM = [0, 31, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335];
const doy366 = (m, d) => CUM[m - 1] + (d - 1);

mkdirSync(OUT, { recursive: true });
let total = 0;
for (const [stid, city] of Object.entries(CITIES)) {
  const text = readFileSync(join(SRC, `${stid}.csv`), 'utf8').trim().split('\n');
  const rows = [];
  let first = null, last = null;
  for (const line of text.slice(1)) {
    const [date, val] = line.split(',');
    const high = Number(val);
    if (!date || !Number.isFinite(high)) continue;
    const [y, m, d] = date.split('-').map(Number);
    rows.push([doy366(m, d), y, high]);
    if (!first) first = date;
    last = date;
  }
  rows.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const payload = { station: stid, city, first, last, days: rows.length, rows };
  writeFileSync(join(OUT, `${stid}.json`), JSON.stringify(payload));
  total += rows.length;
  console.log(`${stid} ${city}: ${rows.length} days, ${first} -> ${last}`);
}
console.log(`TOTAL ${total} station-days across ${Object.keys(CITIES).length} stations -> ${OUT}`);
