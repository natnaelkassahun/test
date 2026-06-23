const express = require('express');
const axios = require('axios');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');

const footballRouter = express.Router();

// ---- Middlewares (scoped to football endpoints only)
footballRouter.use(helmet());
footballRouter.use(compression());
footballRouter.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// ---- Config
const FD_BASE = 'https://api.football-data.org/v4';

// ---- Free-tier competition codes preset
const FREE_TIER_COMPETITIONS_DEFAULT = 'CL,PL,BL1,FL1,SA,PD,DED,PPL,ELC';

// ---- Cache
const cache = new Map();
const LIVE_TTL_MS = 15_000;
const OTHER_TTL_MS = 60_000;

function getToken() {
  return process.env.FOOTBALL_DATA_TOKEN;
}

function fdHeaders() {
  const TOKEN = getToken();
  if (!TOKEN) return null;
  return { 'X-Auth-Token': TOKEN };
}

function normalizeCompetitions(q) {
  const raw = String(q || '').trim();
  if (!raw) return '';
  return raw
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean)
    .slice(0, 20)
    .join(',');
}

function normalizeStatus(q) {
  const raw = String(q || '').trim();
  if (!raw) return 'IN_PLAY,PAUSED';

  const allowed = new Set([
    'SCHEDULED',
    'LIVE',
    'IN_PLAY',
    'PAUSED',
    'FINISHED',
    'POSTPONED',
    'SUSPENDED',
    'CANCELED',
  ]);

  const list = raw
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => allowed.has(s));

  return list.length ? list.join(',') : 'IN_PLAY,PAUSED';
}

function apiFail(res, err) {
  const code = err?.response?.status || 500;

  const data = err?.response?.data;
  const msg =
    (typeof data === 'string' ? data : data?.message || data?.error) ||
    err?.message ||
    'Unknown error';

  const h = err?.response?.headers || {};
  const forward = [
    'x-requests-available',
    'x-requestcounter-reset',
    'x-api-key',
    'retry-after',
  ];
  forward.forEach((k) => {
    if (h[k] != null) res.setHeader(k, String(h[k]));
  });

  return res.status(code).json({ error: msg });
}

async function getCached(key, ttlMs, fetcher) {
  const now = Date.now();
  const item = cache.get(key);

  if (item && now - item.ts < ttlMs) {
    return { data: item.data, cached: true };
  }

  const data = await fetcher();
  cache.set(key, { ts: now, data });
  return { data, cached: false };
}

function requireToken(res) {
  const headers = fdHeaders();
  if (!headers) {
    res.status(500).json({ error: 'Missing FOOTBALL_DATA_TOKEN env var' });
    return null;
  }
  return headers;
}

// ---- Health check
footballRouter.get('/health', (req, res) => {
  res.json({ ok: true, service: 'football-data-proxy', ts: Date.now() });
});

/**
 * GET /live
 * Query:
 *  - competitions: "PL,CL,BL1,PD,SA,FL1" (optional)
 *  - status: "IN_PLAY,PAUSED" (optional)
 *  - freeTierOnly: "1" (optional)
 */
footballRouter.get('/live', async (req, res) => {
  const headers = requireToken(res);
  if (!headers) return;

  try {
    const freeTierOnly = String(req.query.freeTierOnly || '') === '1';
    const competitions = freeTierOnly
      ? FREE_TIER_COMPETITIONS_DEFAULT
      : normalizeCompetitions(req.query.competitions);

    const status = normalizeStatus(req.query.status);

    const key = `live|competitions=${competitions}|status=${status}`;
    const ttl = LIVE_TTL_MS;

    const result = await getCached(key, ttl, async () => {
      const r = await axios.get(`${FD_BASE}/matches`, {
        headers,
        params: { ...(competitions ? { competitions } : {}), status },
        timeout: 10_000,
      });
      return r.data;
    });

    return res.json({
      ...result.data,
      _meta: {
        cached: result.cached,
        ttlMs: ttl,
        competitions: competitions || null,
        status,
      },
    });
  } catch (err) {
    return apiFail(res, err);
  }
});

/**
 * GET /today
 * Query:
 *  - competitions (optional)
 *  - freeTierOnly=1 (optional)
 */
footballRouter.get('/today', async (req, res) => {
  const headers = requireToken(res);
  if (!headers) return;

  try {
    const freeTierOnly = String(req.query.freeTierOnly || '') === '1';
    const competitions = freeTierOnly
      ? FREE_TIER_COMPETITIONS_DEFAULT
      : normalizeCompetitions(req.query.competitions);

    const key = `today|competitions=${competitions}`;
    const ttl = LIVE_TTL_MS;

    const result = await getCached(key, ttl, async () => {
      const r = await axios.get(`${FD_BASE}/matches`, {
        headers,
        params: { ...(competitions ? { competitions } : {}) },
        timeout: 10_000,
      });
      return r.data;
    });

    return res.json({
      ...result.data,
      _meta: { cached: result.cached, ttlMs: ttl, competitions: competitions || null },
    });
  } catch (err) {
    return apiFail(res, err);
  }
});

/**
 * GET /match/:id
 */
footballRouter.get('/match/:id', async (req, res) => {
  const headers = requireToken(res);
  if (!headers) return;

  try {
    const id = String(req.params.id || '').trim();
    if (!id || !/^\d+$/.test(id)) {
      return res.status(400).json({ error: 'Invalid match id' });
    }

    const key = `match|id=${id}`;
    const ttl = OTHER_TTL_MS;

    const result = await getCached(key, ttl, async () => {
      const r = await axios.get(`${FD_BASE}/matches/${id}`, {
        headers,
        timeout: 10_000,
      });
      return r.data;
    });

    return res.json({ ...result.data, _meta: { cached: result.cached, ttlMs: ttl } });
  } catch (err) {
    return apiFail(res, err);
  }
});

/**
 * GET /competitions
 */
footballRouter.get('/competitions', async (req, res) => {
  const headers = requireToken(res);
  if (!headers) return;

  try {
    const key = 'competitions';
    const ttl = 10 * 60_000;

    const result = await getCached(key, ttl, async () => {
      const r = await axios.get(`${FD_BASE}/competitions`, {
        headers,
        timeout: 10_000,
      });
      return r.data;
    });

    return res.json({ ...result.data, _meta: { cached: result.cached, ttlMs: ttl } });
  } catch (err) {
    return apiFail(res, err);
  }
});

module.exports = { footballRouter };
