#!/usr/bin/env node
/**
 * Concurrent load generator for the seeded demo dataset (see docs/architecture/BENCHMARKS.md).
 *
 *   API_BASE=http://localhost:3400 LOAD_SCENARIO=mixed LOAD_CONCURRENCY=50 LOAD_DURATION_S=60 \
 *   node scripts/load-test.mjs
 *
 * Scenarios (LOAD_SCENARIO):
 *   mixed – weighted mix of the main read/write paths across the latest videos.
 *   hot   – same mix, but every video-scoped action targets ONE video (viral content: like-counter
 *           contention, hot cache key, comment list of a single video).
 *   spike – mixed workload whose concurrency jumps ×LOAD_SPIKE_FACTOR during the middle third.
 *
 * Virtual users log in as user0..user{N-1}@demo.nova.test (LOAD_USERS). Run the API with relaxed
 * throttling (e.g. THROTTLE_LIMIT=1000000 THROTTLE_AUTH_LIMIT=1000) or 429s dominate; 429s are
 * reported separately from errors. Set LOAD_JSON=path to also write the raw summary as JSON.
 * Never point this at production: it creates likes, comments, follows and view events.
 */
import { writeFileSync } from 'node:fs';

const base = process.env.API_BASE ?? 'http://localhost:3300';
const password = process.env.PROBE_PASSWORD ?? 'Str0ng!Passw0rd';
const scenario = process.env.LOAD_SCENARIO ?? 'mixed';
const concurrency = Number(process.env.LOAD_CONCURRENCY ?? 25);
const durationMs = Number(process.env.LOAD_DURATION_S ?? 30) * 1000;
const userCount = Number(process.env.LOAD_USERS ?? 20);
const spikeFactor = Number(process.env.LOAD_SPIKE_FACTOR ?? 4);
const timeoutMs = Number(process.env.LOAD_TIMEOUT_MS ?? 10_000);

if (!['mixed', 'hot', 'spike'].includes(scenario)) {
  throw new Error(`unknown LOAD_SCENARIO ${scenario}`);
}

const api = (path) => `${base}/api/v1${path}`;

async function request(method, path, token, body) {
  const res = await fetch(api(path), {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  return { status: res.status, body: text };
}

async function login(identifier) {
  const res = await request('POST', '/auth/login', null, { identifier, password });
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`login ${identifier} failed: ${res.status} ${res.body.slice(0, 200)}`);
  }
  const json = JSON.parse(res.body);
  return { token: json.tokens.accessToken, id: json.user.id };
}

const users = [];
for (let i = 0; i < userCount; i++) users.push(await login(`user${i}@demo.nova.test`));

const latest = JSON.parse((await request('GET', '/feed/latest?limit=50', users[0].token)).body);
const videos = latest.items.map((v) => ({ id: v.id, authorId: v.author.id }));
if (videos.length === 0) throw new Error('no videos – run `npm run seed:demo` first');
const hot = videos[0];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const targetVideo = () => (scenario === 'hot' ? hot : pick(videos));

/** Per-virtual-user state so toggles (like / follow) stay valid. */
function newVuState(user) {
  return {
    user,
    liked: new Set(),
    following: new Set(),
    forYouCursor: null,
    sessionId: crypto.randomUUID(),
  };
}

const actions = [
  // [name, weight, fn(vu) => Promise<{status}>]
  [
    'GET /feed/for-you',
    30,
    async (vu) => {
      const q = vu.forYouCursor ? `&cursor=${encodeURIComponent(vu.forYouCursor)}` : '';
      const res = await request('GET', `/feed/for-you?limit=10${q}`, vu.user.token);
      if (res.status === 200) {
        const next = JSON.parse(res.body).nextCursor ?? null;
        // Scroll a few pages, then "pull to refresh".
        vu.forYouCursor = next && Math.random() < 0.7 ? next : null;
      }
      return res;
    },
  ],
  ['GET /feed/latest', 8, (vu) => request('GET', '/feed/latest?limit=10', vu.user.token)],
  ['GET /feed/for-you (anon)', 5, () => request('GET', '/feed/for-you?limit=10', null)],
  ['GET /videos/:id', 10, (vu) => request('GET', `/videos/${targetVideo().id}`, vu.user.token)],
  [
    'GET /videos/:id/comments',
    8,
    (vu) => request('GET', `/videos/${targetVideo().id}/comments?limit=20`, vu.user.token),
  ],
  [
    'POST /videos/:id/views',
    12,
    (vu) =>
      request('POST', `/videos/${targetVideo().id}/views`, vu.user.token, {
        watchedMs: 1000 + Math.floor(Math.random() * 20_000),
        completed: Math.random() < 0.4,
      }),
  ],
  [
    'POST /events (batch)',
    6,
    (vu) =>
      request('POST', '/events', vu.user.token, {
        platform: 'android',
        appVersion: 'load-test',
        events: Array.from({ length: 10 }, () => ({
          eventId: crypto.randomUUID(),
          type: 'video_impression',
          schemaVersion: 1,
          occurredAt: new Date().toISOString(),
          sessionId: vu.sessionId,
          videoId: targetVideo().id,
          properties: { surface: 'for_you' },
        })),
      }),
  ],
  [
    'like/unlike video',
    8,
    async (vu) => {
      const v = targetVideo();
      const liked = vu.liked.has(v.id);
      const res = await request(liked ? 'DELETE' : 'POST', `/videos/${v.id}/like`, vu.user.token);
      if (res.status < 300) liked ? vu.liked.delete(v.id) : vu.liked.add(v.id);
      return res;
    },
  ],
  [
    'POST comment',
    3,
    (vu) =>
      request('POST', `/videos/${targetVideo().id}/comments`, vu.user.token, {
        body: `load test ${Math.random().toString(36).slice(2, 10)}`,
      }),
  ],
  [
    'follow/unfollow',
    4,
    async (vu) => {
      const author = pick(videos).authorId;
      if (author === vu.user.id) return { status: 204 };
      const following = vu.following.has(author);
      const res = await request(
        following ? 'DELETE' : 'POST',
        `/users/${author}/follow`,
        vu.user.token,
      );
      if (res.status < 300) following ? vu.following.delete(author) : vu.following.add(author);
      return res;
    },
  ],
  [
    'GET /notifications/unread-count',
    6,
    (vu) => request('GET', '/notifications/unread-count', vu.user.token),
  ],
];
const totalWeight = actions.reduce((s, a) => s + a[1], 0);
function chooseAction() {
  let r = Math.random() * totalWeight;
  for (const a of actions) {
    r -= a[1];
    if (r <= 0) return a;
  }
  return actions[0];
}

/** name -> { times: number[], ok, rateLimited, errors, statuses: Record<status, n> } */
const stats = new Map();
function record(name, ms, status) {
  let s = stats.get(name);
  if (!s) {
    s = { times: [], ok: 0, rateLimited: 0, errors: 0, statuses: {} };
    stats.set(name, s);
  }
  s.times.push(ms);
  s.statuses[status] = (s.statuses[status] ?? 0) + 1;
  if (status === 429) s.rateLimited++;
  else if (status >= 200 && status < 400) s.ok++;
  else s.errors++;
}

const startedAt = performance.now();
const deadline = startedAt + durationMs;
const third = durationMs / 3;
const activeLimit = () => {
  if (scenario !== 'spike') return concurrency;
  const elapsed = performance.now() - startedAt;
  return elapsed > third && elapsed < 2 * third ? concurrency * spikeFactor : concurrency;
};

async function virtualUser(slot) {
  const vu = newVuState(users[slot % users.length]);
  while (performance.now() < deadline) {
    if (slot >= activeLimit()) {
      await new Promise((r) => setTimeout(r, 100));
      continue;
    }
    const [name, , fn] = chooseAction();
    const t0 = performance.now();
    let status;
    try {
      status = (await fn(vu)).status;
    } catch {
      status = 0; // timeout / connection error
    }
    record(name, performance.now() - t0, status);
  }
}

const maxSlots = scenario === 'spike' ? concurrency * spikeFactor : concurrency;
await Promise.all(Array.from({ length: maxSlots }, (_, i) => virtualUser(i)));
const elapsedS = (performance.now() - startedAt) / 1000;

const pct = (sorted, p) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0;
const f = (n) => n.toFixed(1);
const rows = [];
const all = [];
let okTotal = 0;
let errTotal = 0;
let limitedTotal = 0;
for (const [name, s] of [...stats.entries()].sort()) {
  s.times.sort((a, b) => a - b);
  all.push(...s.times);
  okTotal += s.ok;
  errTotal += s.errors;
  limitedTotal += s.rateLimited;
  rows.push({
    name,
    count: s.times.length,
    rps: s.times.length / elapsedS,
    p50: pct(s.times, 50),
    p95: pct(s.times, 95),
    p99: pct(s.times, 99),
    max: s.times.at(-1) ?? 0,
    errors: s.errors,
    rateLimited: s.rateLimited,
    statuses: s.statuses,
  });
}
all.sort((a, b) => a - b);
const summary = {
  scenario,
  concurrency,
  spikeFactor: scenario === 'spike' ? spikeFactor : undefined,
  durationS: elapsedS,
  requests: all.length,
  rps: all.length / elapsedS,
  ok: okTotal,
  errors: errTotal,
  rateLimited: limitedTotal,
  p50: pct(all, 50),
  p95: pct(all, 95),
  p99: pct(all, 99),
  max: all.at(-1) ?? 0,
  hotVideoId: scenario === 'hot' ? hot.id : undefined,
  rows,
};

console.log(
  `\n### ${scenario} – ${concurrency} VUs${scenario === 'spike' ? ` (×${spikeFactor} spike)` : ''}, ` +
    `${f(elapsedS)} s, ${all.length} requests, ${f(summary.rps)} req/s, ` +
    `errors ${errTotal}, 429 ${limitedTotal}\n`,
);
console.log('| Operation | n | req/s | p50 ms | p95 ms | p99 ms | max ms | errors |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const r of rows) {
  const bad = Object.entries(r.statuses)
    .filter(([code]) => Number(code) >= 400 || Number(code) === 0)
    .map(([code, n]) => `${code}×${n}`)
    .join(' ');
  console.log(
    `| ${r.name} | ${r.count} | ${f(r.rps)} | ${f(r.p50)} | ${f(r.p95)} | ${f(r.p99)} | ${f(r.max)} | ${bad || 0} |`,
  );
}
console.log(
  `| **all** | ${all.length} | ${f(summary.rps)} | ${f(summary.p50)} | ${f(summary.p95)} | ${f(summary.p99)} | ${f(summary.max)} | ${errTotal} |`,
);
if (process.env.LOAD_JSON) writeFileSync(process.env.LOAD_JSON, JSON.stringify(summary, null, 2));
