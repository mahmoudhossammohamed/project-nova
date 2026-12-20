import { strict as assert } from 'node:assert';
import { describe, test } from 'node:test';
import {
  appendQueryToPlaylist,
  buildLocalTokenQuery,
  signLocalToken,
  verifyLocalRequest,
  verifyLocalToken,
  type LocalTokenClaims,
} from '../local-signing';

const SECRET = 'unit-test-secret-0123456789abcdef';
const NOW = Date.UTC(2030, 0, 1, 12, 0, 0);
const EXP = Math.floor(NOW / 1000) + 600;

function query(claims: LocalTokenClaims): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(buildLocalTokenQuery(claims, SECRET)));
}

describe('signLocalToken / verifyLocalToken', () => {
  const claims: LocalTokenClaims = { method: 'GET', key: 'videos/a/thumb.jpg', exp: EXP };

  test('is deterministic hex HMAC and verifies in constant time', () => {
    const sig = signLocalToken(claims, SECRET);
    assert.match(sig, /^[0-9a-f]{64}$/);
    assert.equal(sig, signLocalToken({ ...claims }, SECRET));
    assert.equal(verifyLocalToken(claims, sig, SECRET), true);
  });

  test('rejects wrong secret, wrong key, wrong exp, truncated or non-hex signatures', () => {
    const sig = signLocalToken(claims, SECRET);
    assert.equal(verifyLocalToken(claims, sig, 'another-secret-another-secret'), false);
    assert.equal(verifyLocalToken({ ...claims, key: 'videos/b/thumb.jpg' }, sig, SECRET), false);
    assert.equal(verifyLocalToken({ ...claims, exp: EXP + 1 }, sig, SECRET), false);
    assert.equal(verifyLocalToken(claims, sig.slice(0, 62), SECRET), false);
    assert.equal(verifyLocalToken(claims, 'z'.repeat(64), SECRET), false);
    assert.equal(verifyLocalToken(claims, '', SECRET), false);
  });

  test('refuses to sign unsafe keys or prefixes', () => {
    assert.throws(() => signLocalToken({ method: 'GET', key: '../etc/passwd', exp: EXP }, SECRET));
    assert.throws(() => signLocalToken({ method: 'GET', prefix: 'videos/a', exp: EXP }, SECRET));
    assert.throws(() => signLocalToken({ method: 'GET', key: 'a/b', exp: EXP }, ''));
  });
});

describe('verifyLocalRequest – object reads', () => {
  const key = 'videos/abc/thumb.jpg';
  const q = query({ method: 'GET', key, exp: EXP });

  test('accepts a valid GET and HEAD', () => {
    for (const method of ['GET', 'get', 'HEAD']) {
      const r = verifyLocalRequest({ method, key, query: q, secret: SECRET, now: NOW });
      assert.deepEqual(r.ok && r.kind, 'object');
      assert.equal(r.ok && r.expiresAt.getTime(), EXP * 1000);
    }
  });

  test('rejects expired tokens (also exactly at expiry)', () => {
    const at = verifyLocalRequest({
      method: 'GET',
      key,
      query: q,
      secret: SECRET,
      now: EXP * 1000,
    });
    assert.deepEqual(at, { ok: false, reason: 'expired' });
    const after = verifyLocalRequest({
      method: 'GET',
      key,
      query: q,
      secret: SECRET,
      now: EXP * 1000 + 1,
    });
    assert.deepEqual(after, { ok: false, reason: 'expired' });
  });

  test('tampering with key, exp or signature fails', () => {
    const other = verifyLocalRequest({
      method: 'GET',
      key: 'videos/xyz/thumb.jpg',
      query: q,
      secret: SECRET,
      now: NOW,
    });
    assert.deepEqual(other, { ok: false, reason: 'bad-signature' });
    const longer = { ...q, exp: String(EXP + 86_400) };
    assert.deepEqual(
      verifyLocalRequest({ method: 'GET', key, query: longer, secret: SECRET, now: NOW }),
      { ok: false, reason: 'bad-signature' },
    );
    const flipped = { ...q, sig: (q.sig[0] === 'a' ? 'b' : 'a') + q.sig.slice(1) };
    assert.deepEqual(
      verifyLocalRequest({ method: 'GET', key, query: flipped, secret: SECRET, now: NOW }),
      { ok: false, reason: 'bad-signature' },
    );
  });

  test('missing / malformed / array parameters and unsafe keys', () => {
    const base = { method: 'GET', key, secret: SECRET, now: NOW };
    assert.deepEqual(verifyLocalRequest({ ...base, query: {} }), {
      ok: false,
      reason: 'missing-token',
    });
    assert.deepEqual(verifyLocalRequest({ ...base, query: { exp: 'abc', sig: q.sig } }), {
      ok: false,
      reason: 'malformed-token',
    });
    assert.deepEqual(verifyLocalRequest({ ...base, query: { ...q, sig: 'nothex' } }), {
      ok: false,
      reason: 'malformed-token',
    });
    assert.deepEqual(verifyLocalRequest({ ...base, query: { ...q, exp: [q.exp, q.exp] } }), {
      ok: false,
      reason: 'malformed-token',
    });
    assert.deepEqual(verifyLocalRequest({ ...base, key: '../secret', query: q }), {
      ok: false,
      reason: 'invalid-key',
    });
    assert.deepEqual(verifyLocalRequest({ ...base, key: 'a//b', query: q }), {
      ok: false,
      reason: 'invalid-key',
    });
  });

  test('methods other than GET/HEAD/PUT are not allowed', () => {
    for (const method of ['POST', 'DELETE', 'PATCH']) {
      assert.deepEqual(verifyLocalRequest({ method, key, query: q, secret: SECRET, now: NOW }), {
        ok: false,
        reason: 'method-not-allowed',
      });
    }
  });
});

describe('verifyLocalRequest – uploads', () => {
  const key = 'videos/abc/source.mp4';
  const claims: LocalTokenClaims = {
    method: 'PUT',
    key,
    exp: EXP,
    contentType: 'video/mp4',
    maxBytes: 1000,
  };
  const q = query(claims);

  test('binds method, content type and max size', () => {
    const ok = verifyLocalRequest({
      method: 'PUT',
      key,
      query: q,
      secret: SECRET,
      now: NOW,
      contentType: 'video/mp4',
    });
    assert.ok(ok.ok && ok.kind === 'upload');
    assert.equal(ok.maxBytes, 1000);
    assert.equal(ok.contentType, 'video/mp4');

    // header parameters / casing do not matter, the media type does
    assert.equal(
      verifyLocalRequest({
        method: 'PUT',
        key,
        query: q,
        secret: SECRET,
        now: NOW,
        contentType: 'Video/MP4; foo=bar',
      }).ok,
      true,
    );
    assert.deepEqual(
      verifyLocalRequest({
        method: 'PUT',
        key,
        query: q,
        secret: SECRET,
        now: NOW,
        contentType: 'image/png',
      }),
      { ok: false, reason: 'bad-signature' },
    );
    assert.deepEqual(
      verifyLocalRequest({ method: 'PUT', key, query: q, secret: SECRET, now: NOW }),
      { ok: false, reason: 'bad-signature' },
    );
  });

  test('the max size cannot be raised by editing the URL', () => {
    assert.deepEqual(
      verifyLocalRequest({
        method: 'PUT',
        key,
        query: { ...q, max: '999999999' },
        secret: SECRET,
        now: NOW,
        contentType: 'video/mp4',
      }),
      { ok: false, reason: 'bad-signature' },
    );
    assert.deepEqual(
      verifyLocalRequest({
        method: 'PUT',
        key,
        query: { exp: q.exp, sig: q.sig },
        secret: SECRET,
        now: NOW,
        contentType: 'video/mp4',
      }),
      { ok: false, reason: 'malformed-token' },
    );
  });

  test('method mismatch: read tokens do not authorise uploads and upload tokens do not read', () => {
    const readQuery = query({ method: 'GET', key, exp: EXP });
    assert.deepEqual(
      verifyLocalRequest({
        method: 'PUT',
        key,
        query: { ...readQuery, max: '1000' },
        secret: SECRET,
        now: NOW,
        contentType: 'video/mp4',
      }),
      { ok: false, reason: 'method-mismatch' },
    );
    assert.equal(
      verifyLocalRequest({ method: 'GET', key, query: q, secret: SECRET, now: NOW }).ok,
      false,
    );
    assert.equal(
      verifyLocalRequest({ method: 'DELETE', key, query: q, secret: SECRET, now: NOW }).ok,
      false,
    );
  });

  test('a signed upload token is not usable for another key and expires', () => {
    assert.equal(
      verifyLocalRequest({
        method: 'PUT',
        key: 'videos/other/source.mp4',
        query: q,
        secret: SECRET,
        now: NOW,
        contentType: 'video/mp4',
      }).ok,
      false,
    );
    assert.deepEqual(
      verifyLocalRequest({
        method: 'PUT',
        key,
        query: q,
        secret: SECRET,
        now: (EXP + 1) * 1000,
        contentType: 'video/mp4',
      }),
      { ok: false, reason: 'expired' },
    );
  });
});

describe('verifyLocalRequest – prefix tokens', () => {
  const prefix = 'videos/abc/';
  const q = query({ method: 'GET', prefix, exp: EXP });

  test('grants every object under the prefix (playlist + segments)', () => {
    for (const key of [
      'videos/abc/hls/master.m3u8',
      'videos/abc/hls/720p/seg_00001.ts',
      'videos/abc/thumb.jpg',
    ]) {
      const r = verifyLocalRequest({ method: 'GET', key, query: q, secret: SECRET, now: NOW });
      assert.deepEqual(r.ok && r.kind === 'prefix' && r.prefix, prefix, key);
    }
  });

  test('cannot escape the prefix: sibling ids, parents, traversal', () => {
    for (const key of [
      'videos/abcd/hls/master.m3u8',
      'videos/abc',
      'videos/other/x.ts',
      'avatars/u/a.jpg',
    ]) {
      const r = verifyLocalRequest({ method: 'GET', key, query: q, secret: SECRET, now: NOW });
      assert.deepEqual(r, { ok: false, reason: 'prefix-mismatch' }, key);
    }
    assert.deepEqual(
      verifyLocalRequest({
        method: 'GET',
        key: 'videos/abc/../xyz/a.ts',
        query: q,
        secret: SECRET,
        now: NOW,
      }),
      { ok: false, reason: 'invalid-key' },
    );
  });

  test('the prefix parameter is covered by the signature', () => {
    const widened = { ...q, prefix: 'videos/' };
    assert.deepEqual(
      verifyLocalRequest({
        method: 'GET',
        key: 'videos/other/hls/master.m3u8',
        query: widened,
        secret: SECRET,
        now: NOW,
      }),
      { ok: false, reason: 'bad-signature' },
    );
    const objectToken = query({ method: 'GET', key: 'videos/abc/hls/master.m3u8', exp: EXP });
    assert.equal(
      verifyLocalRequest({
        method: 'GET',
        key: 'videos/abc/x.ts',
        query: { ...objectToken, prefix: prefix },
        secret: SECRET,
        now: NOW,
      }).ok,
      false,
    );
    assert.deepEqual(
      verifyLocalRequest({
        method: 'GET',
        key: 'videos/abc/x.ts',
        query: { ...q, prefix: 'videos/abc' },
        secret: SECRET,
        now: NOW,
      }),
      { ok: false, reason: 'malformed-token' },
    );
  });

  test('expires and cannot be used to write', () => {
    assert.deepEqual(
      verifyLocalRequest({
        method: 'GET',
        key: 'videos/abc/thumb.jpg',
        query: q,
        secret: SECRET,
        now: (EXP + 5) * 1000,
      }),
      { ok: false, reason: 'expired' },
    );
    assert.equal(
      verifyLocalRequest({
        method: 'PUT',
        key: 'videos/abc/evil.ts',
        query: { ...q, max: '10' },
        secret: SECRET,
        now: NOW,
        contentType: 'video/mp2t',
      }).ok,
      false,
    );
  });
});

describe('appendQueryToPlaylist', () => {
  const q = 'exp=1&sig=ab&prefix=videos%2Fa%2F';

  test('rewrites relative segment and attribute URIs, leaves tags and absolute URLs alone', () => {
    const input = [
      '#EXTM3U',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXTINF:4.000,',
      'seg_0.ts',
      '#EXT-X-STREAM-INF:BANDWIDTH=1',
      '720p/index.m3u8?x=1',
      'https://cdn.example.com/a.ts',
      '#EXT-X-ENDLIST',
      '',
    ].join('\n');
    const out = appendQueryToPlaylist(input, `?${q}`).split('\n');
    assert.equal(out[1], `#EXT-X-MAP:URI="init.mp4?${q}"`);
    assert.equal(out[3], `seg_0.ts?${q}`);
    assert.equal(out[5], `720p/index.m3u8?x=1&${q}`);
    assert.equal(out[6], 'https://cdn.example.com/a.ts');
    assert.equal(out[2], '#EXTINF:4.000,');
    assert.equal(out.at(-1), '');
  });
});
