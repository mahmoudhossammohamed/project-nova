import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  ADMIN_ROLES,
  Permission,
  assertSafeKey,
  hasPermission,
  isPrivateKey,
  storageKeys,
} from '../index';

test('moderators cannot ban or change roles; super admins can', () => {
  assert.equal(hasPermission('MODERATOR', Permission.USERS_BAN), false);
  assert.equal(hasPermission('ADMIN', Permission.USERS_BAN), true);
  assert.equal(hasPermission('ADMIN', Permission.USERS_ROLE), false);
  assert.equal(hasPermission('SUPER_ADMIN', Permission.USERS_ROLE), true);
  assert.equal(hasPermission('USER', Permission.ANALYTICS_READ), false);
  assert.deepEqual([...ADMIN_ROLES], ['SUPPORT', 'MODERATOR', 'ADMIN', 'SUPER_ADMIN']);
});

test('storage keys are safe and private prefixes are detected', () => {
  assert.equal(storageKeys.videoSource('abc', '.MP4'), 'videos/abc/source.mp4');
  assert.throws(() => storageKeys.avatar('u', 'x', '../etc'));
  assert.equal(isPrivateKey(storageKeys.chatMedia('u', 'x', 'jpg')), true);
  assert.equal(isPrivateKey(storageKeys.videoThumbnail('v')), false);
  assert.throws(() => assertSafeKey('../secret'));
  assert.throws(() => assertSafeKey('/abs'));
  assert.doesNotThrow(() => assertSafeKey('videos/a/b.jpg'));
});
