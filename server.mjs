#!/usr/bin/env node
// Car Sale Browser — local server
// Zero dependencies. Serves the web page and proxies car inventory searches
// to the Auto.dev Vehicle Listings API (or to built-in demo data when no key is set).

import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PUBLIC_DIR = join(ROOT, 'public');

// --- Load .env (simple KEY=VALUE parser; real env vars win) -----------------
const envPath = join(ROOT, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let val = m[2];
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const API_KEY = (process.env.AUTO_DEV_KEY || process.env.AUTODEV_API_KEY || '').trim();
const API_BASE = 'https://api.auto.dev/listings';
const PAGE_LIMIT = 20; // Auto.dev Free plan caps ?limit= at 20
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes — saves free API calls
const CACHE_MAX = 60;

const SORT_MAP = {
  newest: 'updatedAt.desc',
  price_asc: 'price.asc',
  price_desc: 'price.desc',
  miles_asc: 'miles.asc',
  year_desc: 'year.desc',
};

const BODY_STYLES = ['SUV', 'Car', 'Truck', 'Minivan', 'Van'];
const FUEL_TYPES = ['Gasoline', 'Hybrid', 'Electric', 'Plug-In Hybrid', 'Diesel'];
const CONDITIONS = ['new', 'used', 'cpo'];

// --- Helpers ---------------------------------------------------------------
function cleanStr(v, max = 40) {
  return String(v ?? '').trim().slice(0, max);
}

function toInt(v, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number.parseInt(String(v).replace(/[^\d-]/g, ''), 10);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function parseFilters(searchParams) {
  const zip = cleanStr(searchParams.get('zip'), 5);
  const condition = cleanStr(searchParams.get('condition'), 10).toLowerCase();
  const body = cleanStr(searchParams.get('body'), 20);
  const fuel = cleanStr(searchParams.get('fuel'), 30);
  const sort = cleanStr(searchParams.get('sort'), 20);
  return {
    zip: /^\d{5}$/.test(zip) ? zip : '',
    radius: toInt(searchParams.get('radius'), 5, 300) ?? 50,
    make: cleanStr(searchParams.get('make')),
    model: cleanStr(searchParams.get('model')),
    yearMin: toInt(searchParams.get('yearMin'), 1980, 2030),
    priceMin: toInt(searchParams.get('priceMin'), 0, 5_000_000),
    priceMax: toInt(searchParams.get('priceMax'), 0, 5_000_000),
    milesMax: toInt(searchParams.get('milesMax'), 0, 1_000_000),
    condition: CONDITIONS.includes(condition) ? condition : '',
    body: BODY_STYLES.includes(body) ? body : '',
    fuel: FUEL_TYPES.includes(fuel) ? fuel : '',
    sort: SORT_MAP[sort] ? sort : 'newest',
    page: toInt(searchParams.get('page'), 1, 1000) ?? 1,
    limit: PAGE_LIMIT,
  };
}

// --- Live source: Auto.dev --------------------------------------------------
function buildUpstreamUrl(f) {
  const u = new URL(API_BASE);
  u.searchParams.set('zip', f.zip);
  u.searchParams.set('distance', String(f.radius));
  u.searchParams.set('page', String(f.page));
  u.searchParams.set('limit', String(f.limit));
  u.searchParams.set('sort', SORT_MAP[f.sort]);
  u.searchParams.set('includes', 'total');
  if (f.make) u.searchParams.set('vehicle.make', f.make);
  if (f.model) u.searchParams.set('vehicle.model', f.model);
  if (f.yearMin != null) u.searchParams.set('vehicle.year', `${f.yearMin}-`);
  if (f.priceMin != null || f.priceMax != null) {
    const min = f.priceMin ?? 0;
    const max = f.priceMax != null ? String(f.priceMax) : '';
    u.searchParams.set('retailListing.price', `${min}-${max}`);
  }
  if (f.milesMax != null) u.searchParams.set('retailListing.miles', `0-${f.milesMax}`);
  if (f.condition === 'new') u.searchParams.set('retailListing.used', 'false');
  if (f.condition === 'used') u.searchParams.set('retailListing.used', 'true');
  if (f.condition === 'cpo') u.searchParams.set('retailListing.cpo', 'true');
  if (f.body) u.searchParams.set('vehicle.bodyStyle', f.body);
  if (f.fuel) u.searchParams.set('vehicle.fuel', f.fuel);
  return u;
}

function normalizeListing(item) {
  const v = item.vehicle || {};
  const r = item.retailListing || {};
  let condition = 'used';
  if (r.cpo) condition = 'cpo';
  else if (r.used === false) condition = 'new';
  const price = typeof r.price === 'number' && r.price > 0 ? r.price : null;
  const miles =
    typeof r.miles === 'number'
      ? r.miles
      : typeof v.miles === 'number'
        ? v.miles
        : null;
  return {
    vin: item.vin || v.vin || '',
    year: typeof v.year === 'number' ? v.year : null,
    make: cleanStr(v.make, 40),
    model: cleanStr(v.model, 60),
    trim: cleanStr(v.trim, 60),
    bodyStyle: cleanStr(v.bodyStyle || v.type, 30),
    fuel: cleanStr(v.fuel, 30),
    engine: cleanStr(v.engine, 80),
    transmission: cleanStr(v.transmission, 40),
    drivetrain: cleanStr(v.drivetrain, 20),
    price,
    miles,
    condition,
    dealer: cleanStr(r.dealer, 90) || 'Dealer',
    city: cleanStr(r.city, 60),
    state: cleanStr(r.state, 10),
    zip: cleanStr(r.zip, 10),
    image: typeof r.primaryImage === 'string' && r.primaryImage ? r.primaryImage : null,
    photoCount: Number.isFinite(r.photoCount) ? r.photoCount : 0,
    vdp: typeof r.vdp === 'string' && r.vdp ? r.vdp : null,
    carfax: typeof r.carfaxUrl === 'string' && r.carfaxUrl ? r.carfaxUrl : null,
  };
}

const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

class UpstreamError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function fetchLive(f) {
  const url = buildUpstreamUrl(f);
  const key = url.toString();
  const cached = cacheGet(key);
  if (cached) return { ...cached, cached: true };

  let res;
  try {
    res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new UpstreamError(502, 'Could not reach Auto.dev. Check your internet connection and try again.');
  }

  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const detail =
      body && typeof body.error === 'string'
        ? body.error
        : body && body.error && typeof body.error.message === 'string'
          ? body.error.message
          : '';
    let message;
    if (res.status === 401 || res.status === 403) {
      message = 'Auto.dev rejected the API key. Check AUTO_DEV_KEY in your .env file.';
    } else if (res.status === 402) {
      message = `Your Auto.dev plan does not include this request.${detail ? ` ${detail}` : ''}`;
    } else if (res.status === 429) {
      message = 'Auto.dev rate limit reached. Wait a moment and try again.';
    } else if (res.status === 400) {
      message = detail || 'The search filters are not valid.';
    } else {
      message = `Auto.dev returned an error (${res.status}).${detail ? ` ${detail}` : ''}`;
    }
    throw new UpstreamError(res.status === 400 ? 400 : 502, message);
  }

  const rows = Array.isArray(body?.data) ? body.data : [];
  const total = typeof body?.total === 'number' ? body.total : null;
  const value = {
    source: 'live',
    total,
    page: f.page,
    limit: f.limit,
    listings: rows.map(normalizeListing),
    cached: false,
  };
  cacheSet(key, value);
  return value;
}

// --- Demo source: built-in sample data (no key needed) ----------------------
const DEMO_CATALOG = [
  { make: 'Toyota', model: 'Camry', body: 'Car', fuel: 'Gasoline', trims: [['LE', 27000], ['SE', 29500], ['XSE', 34000]] },
  { make: 'Toyota', model: 'RAV4', body: 'SUV', fuel: 'Hybrid', trims: [['LE', 31000], ['XLE', 34500], ['Limited', 39500]] },
  { make: 'Toyota', model: 'Sienna', body: 'Minivan', fuel: 'Hybrid', trims: [['LE', 39500], ['XLE', 45500], ['Limited', 53500]] },
  { make: 'Honda', model: 'Civic', body: 'Car', fuel: 'Gasoline', trims: [['LX', 24500], ['Sport', 27500], ['Touring', 32500]] },
  { make: 'Honda', model: 'CR-V', body: 'SUV', fuel: 'Gasoline', trims: [['LX', 30500], ['EX', 34500], ['Touring', 41500]] },
  { make: 'Ford', model: 'F-150', body: 'Truck', fuel: 'Gasoline', trims: [['XL', 39000], ['XLT', 46000], ['Lariat', 56500]] },
  { make: 'Ford', model: 'Transit', body: 'Van', fuel: 'Gasoline', trims: [['Cargo', 48500], ['Passenger', 54500]] },
  { make: 'Chevrolet', model: 'Silverado 1500', body: 'Truck', fuel: 'Gasoline', trims: [['WT', 38500], ['LT', 46500], ['RST', 54500]] },
  { make: 'Tesla', model: 'Model 3', body: 'Car', fuel: 'Electric', trims: [['RWD', 40500], ['Long Range', 47500]] },
  { make: 'Tesla', model: 'Model Y', body: 'SUV', fuel: 'Electric', trims: [['RWD', 44500], ['Long Range', 50500]] },
  { make: 'Hyundai', model: 'Elantra', body: 'Car', fuel: 'Gasoline', trims: [['SE', 22500], ['SEL', 24500], ['Limited', 28500]] },
  { make: 'Hyundai', model: 'Tucson', body: 'SUV', fuel: 'Hybrid', trims: [['SE', 28500], ['SEL', 31500], ['Limited', 38500]] },
  { make: 'Kia', model: 'Telluride', body: 'SUV', fuel: 'Gasoline', trims: [['LX', 38500], ['EX', 43500], ['SX', 50500]] },
  { make: 'Subaru', model: 'Outback', body: 'SUV', fuel: 'Gasoline', trims: [['Base', 30500], ['Premium', 34500], ['Limited', 39500]] },
  { make: 'Mazda', model: 'CX-5', body: 'SUV', fuel: 'Gasoline', trims: [['S', 29500], ['Select', 32500], ['Preferred', 35500]] },
  { make: 'BMW', model: '330i', body: 'Car', fuel: 'Gasoline', trims: [['Sedan', 48500], ['xDrive', 50500]] },
];

const DEMO_DEALERS = [
  { name: 'Summit Auto Group', city: 'Springfield', state: 'IL', zip: '62704' },
  { name: 'Lakeside Motors', city: 'Riverton', state: 'OH', zip: '43055' },
  { name: 'Northgate Auto Sales', city: 'Fairview', state: 'TX', zip: '75069' },
  { name: 'Harborview Motors', city: 'Georgetown', state: 'CT', zip: '06829' },
  { name: 'Cedar Park Auto', city: 'Madison', state: 'WI', zip: '53703' },
  { name: 'Metro Car Center', city: 'Clinton', state: 'OR', zip: '97016' },
];

function mulberry32(seed) {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_LISTINGS = (() => {
  const rnd = mulberry32(20261225);
  const out = [];
  for (let i = 0; i < 72; i++) {
    const cat = DEMO_CATALOG[i % DEMO_CATALOG.length];
    const [trim, msrp] = cat.trims[Math.floor(rnd() * cat.trims.length)];
    const used = rnd() < 0.72;
    const age = used ? 1 + Math.floor(rnd() * 10) : 0;
    const year = 2026 - age;
    const miles = used
      ? Math.round(((6000 + rnd() * 11000) * age) / 500) * 500
      : Math.round(rnd() * 40);
    const price = Math.round((msrp * Math.pow(0.88, age) * (0.9 + rnd() * 0.22)) / 50) * 50;
    const cpo = used && age <= 4 && rnd() < 0.35;
    const dealer = DEMO_DEALERS[Math.floor(rnd() * DEMO_DEALERS.length)];
    out.push({
      vin: `DEMO${String(i + 1).padStart(13, '0')}`,
      year,
      make: cat.make,
      model: cat.model,
      trim,
      bodyStyle: cat.body,
      fuel: cat.fuel,
      engine: '',
      transmission: 'Automatic',
      drivetrain: cat.body === 'SUV' || cat.body === 'Truck' ? 'AWD' : 'FWD',
      price,
      miles,
      condition: cpo ? 'cpo' : used ? 'used' : 'new',
      dealer: dealer.name,
      city: dealer.city,
      state: dealer.state,
      zip: dealer.zip,
      image: null,
      photoCount: 0,
      vdp: null,
      carfax: null,
      listedDays: Math.floor(rnd() * 60),
    });
  }
  return out;
})();

function searchDemo(f) {
  let rows = DEMO_LISTINGS.slice();
  if (f.make) {
    const q = f.make.toLowerCase();
    rows = rows.filter((r) => r.make.toLowerCase().includes(q));
  }
  if (f.model) {
    const q = f.model.toLowerCase();
    rows = rows.filter((r) => r.model.toLowerCase().includes(q));
  }
  if (f.yearMin != null) rows = rows.filter((r) => r.year >= f.yearMin);
  if (f.priceMin != null) rows = rows.filter((r) => r.price >= f.priceMin);
  if (f.priceMax != null) rows = rows.filter((r) => r.price <= f.priceMax);
  if (f.milesMax != null) rows = rows.filter((r) => r.miles <= f.milesMax);
  if (f.condition) rows = rows.filter((r) => r.condition === f.condition);
  if (f.body) rows = rows.filter((r) => r.bodyStyle === f.body);
  if (f.fuel) rows = rows.filter((r) => r.fuel === f.fuel);

  const cmp = {
    newest: (a, b) => a.listedDays - b.listedDays,
    price_asc: (a, b) => a.price - b.price,
    price_desc: (a, b) => b.price - a.price,
    miles_asc: (a, b) => a.miles - b.miles,
    year_desc: (a, b) => b.year - a.year,
  }[f.sort];
  rows.sort(cmp);

  const total = rows.length;
  const start = (f.page - 1) * f.limit;
  const pageRows = rows.slice(start, start + f.limit).map((r) => {
    const { listedDays, ...rest } = r;
    return rest;
  });
  return {
    source: 'demo',
    total,
    page: f.page,
    limit: f.limit,
    listings: pageRows,
    cached: false,
  };
}

// --- HTTP ------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function serveStatic(res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }
  const target = resolve(join(PUBLIC_DIR, rel));
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + sep)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const data = await readFile(target);
    res.writeHead(200, {
      'Content-Type': MIME[extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (pathname === '/api/inventory') {
      if (req.method !== 'GET') {
        return sendJson(res, 405, { error: 'Method not allowed.' });
      }
      const f = parseFilters(url.searchParams);
      if (!f.zip) {
        return sendJson(res, 400, { error: 'Enter a 5-digit ZIP code.' });
      }
      if (f.priceMin != null && f.priceMax != null && f.priceMin > f.priceMax) {
        return sendJson(res, 400, { error: 'Minimum price must be lower than maximum price.' });
      }
      try {
        const result = API_KEY ? await fetchLive(f) : searchDemo(f);
        return sendJson(res, 200, result);
      } catch (err) {
        if (err instanceof UpstreamError) {
          return sendJson(res, err.status, { error: err.message });
        }
        console.error('Unexpected inventory error:', err);
        return sendJson(res, 500, { error: 'Unexpected server error. Check the server log.' });
      }
    }

    if (pathname === '/api/status') {
      return sendJson(res, 200, { mode: API_KEY ? 'live' : 'demo' });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'Method not allowed.' });
    }
    await serveStatic(res, pathname);
  } catch (err) {
    console.error('Request error:', err);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Server error');
  }
});

server.listen(PORT, HOST, () => {
  const mode = API_KEY
    ? 'LIVE data from Auto.dev'
    : 'DEMO data (no AUTO_DEV_KEY set — copy .env.example to .env to go live)';
  console.log(`Car Sale Browser: http://${HOST}:${PORT}`);
  console.log(`Mode: ${mode}`);
});
