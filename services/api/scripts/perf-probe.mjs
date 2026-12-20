#!/usr/bin/env node
/**
 * Latency probe for the demo dataset (see docs/architecture/PERFORMANCE.md).
 *
 *   API_BASE=http://localhost:3400 USER_EMAIL=user0@demo.nova.test ADMIN_EMAIL=perfadmin@demo.nova.test \
 *   PROBE_PASSWORD='Str0ng!Passw0rd' node scripts/perf-probe.mjs
 *
 * Prints a markdown table with p50/p95/max wall-clock latency per endpoint (sequential requests).
 */
const base = process.env.API_BASE ?? 'http://localhost:3300';
const password = process.env.PROBE_PASSWORD ?? 'Str0ng!Passw0rd';
const runs = Number(process.env.PROBE_RUNS ?? 30);

async function login(identifier) {
  const res = await fetch(`${base}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  if (!res.ok) throw new Error(`login ${identifier} failed: ${res.status}`);
  return (await res.json()).tokens.accessToken;
}

const user = await login(process.env.USER_EMAIL ?? 'user0@demo.nova.test');
const admin = await login(process.env.ADMIN_EMAIL ?? 'perfadmin@demo.nova.test');
const get = (path, token) =>
  fetch(`${base}/api/v1${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

const latest = await (await get('/feed/latest?limit=20', user)).json();
const videoId = latest.items[0].id;
const authorId = latest.items[0].author.id;
const commentedVideo = process.env.PROBE_VIDEO_ID ?? videoId;

const endpoints = [
  ['GET /feed/for-you', '/feed/for-you?limit=20', user],
  ['GET /feed/latest', '/feed/latest?limit=20', user],
  ['GET /feed/for-you (anonymous)', '/feed/for-you?limit=20', null],
  ['GET /videos/:id/comments', `/videos/${commentedVideo}/comments?limit=20`, user],
  ['GET /videos/:id', `/videos/${videoId}`, user],
  ['GET /users/:id/videos', `/users/${authorId}/videos?limit=20`, user],
  ['GET /search?q=demo', '/search?q=demo&limit=20', user],
  ['GET /search?q=user (users)', '/search?q=demo_user_12&type=users&limit=20', user],
  ['GET /search/suggestions', '/search/suggestions?q=demo', user],
  ['GET /notifications', '/notifications?limit=20', user],
  ['GET /notifications/unread-count', '/notifications/unread-count', user],
  ['GET /conversations', '/conversations?limit=20', user],
  ['GET /conversations/unread-count', '/conversations/unread-count', user],
  ['GET /discover/overview', '/discover/overview', user],
  ['GET /categories', '/categories', null],
  ['GET /hashtags/trending', '/hashtags/trending', null],
  ['GET /config', '/config', null],
  ['GET /admin/users', '/admin/users?page=1&pageSize=20', admin],
  ['GET /admin/users?q=', '/admin/users?q=demo_user_77&page=1&pageSize=20', admin],
  ['GET /admin/users (page 200)', '/admin/users?page=200&pageSize=20', admin],
  ['GET /admin/videos', '/admin/videos?page=1&pageSize=20', admin],
  ['GET /admin/videos?q=', '/admin/videos?q=topic%2042&page=1&pageSize=20', admin],
  ['GET /admin/comments', '/admin/comments?page=1&pageSize=20', admin],
  ['GET /admin/hashtags', '/admin/hashtags?page=1&pageSize=20', admin],
  ['GET /admin/moderation/cases', '/admin/moderation/cases?page=1&pageSize=20', admin],
  ['GET /admin/audit-logs', '/admin/audit-logs?page=1&pageSize=20', admin],
  ['GET /admin/dashboard/overview', '/admin/dashboard/overview', admin],
  ['GET /admin/analytics/content', '/admin/analytics/content', admin],
];

const pct = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
console.log('| Endpoint | status | p50 ms | p95 ms | max ms |');
console.log('| --- | --- | ---: | ---: | ---: |');
for (const [name, path, token] of endpoints) {
  const times = [];
  let status = 0;
  for (let i = 0; i < runs + 3; i++) {
    const t0 = performance.now();
    const res = await get(path, token);
    await res.arrayBuffer();
    status = res.status;
    if (i >= 3) times.push(performance.now() - t0); // 3 warm-up requests
  }
  times.sort((a, b) => a - b);
  const f = (n) => n.toFixed(1);
  console.log(
    `| ${name} | ${status} | ${f(pct(times, 50))} | ${f(pct(times, 95))} | ${f(times.at(-1))} |`,
  );
}
