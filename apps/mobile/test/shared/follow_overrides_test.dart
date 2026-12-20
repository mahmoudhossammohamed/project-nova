import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/shared/social/follow_overrides.dart';
import 'package:nova_app/shared/social/social_repository.dart';

import '../support/fake_http_adapter.dart';
import '../support/harness.dart';

void main() {
  test('follow is optimistic and keeps the server status', () async {
    final h = await TestHarness.create();
    h.http.onJson('POST', '/users/u1/follow', 200, {'status': 'REQUESTED'});
    final c = h.container();
    final notifier = c.read(followOverridesProvider.notifier);

    final future = notifier.toggle(
      userId: 'u1',
      isPrivate: true,
      current: FollowStatus.none,
    );
    expect(c.read(followOverridesProvider)['u1'], FollowStatus.requested);
    await future;
    expect(c.read(followOverridesProvider)['u1'], FollowStatus.requested);
  });

  test('a failed follow rolls back and rethrows', () async {
    final h = await TestHarness.create();
    h.http.on(
      'POST',
      '/users/u1/follow',
      (_) => FakeResponse.apiError(500, 'INTERNAL'),
    );
    final c = h.container();
    final notifier = c.read(followOverridesProvider.notifier);

    await expectLater(
      notifier.toggle(
        userId: 'u1',
        isPrivate: false,
        current: FollowStatus.none,
      ),
      throwsA(isA<AppFailure>()),
    );
    expect(c.read(followOverridesProvider)['u1'], FollowStatus.none);
  });

  test('a failed unfollow restores the following status', () async {
    final h = await TestHarness.create();
    h.http.on('DELETE', '/users/u1/follow', (_) => FakeResponse.offline());
    final c = h.container();
    await expectLater(
      c
          .read(followOverridesProvider.notifier)
          .toggle(
            userId: 'u1',
            isPrivate: false,
            current: FollowStatus.following,
          ),
      throwsA(isA<AppFailure>()),
    );
    expect(c.read(followOverridesProvider)['u1'], FollowStatus.following);
  });
}
