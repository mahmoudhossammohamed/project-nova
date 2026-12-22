import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show ProviderListenable;
import 'package:flutter_test/flutter_test.dart';
import 'package:nova_app/core/config/app_config.dart';
import 'package:nova_app/core/errors/api_error_codes.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/network/token_manager.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/realtime/realtime_event.dart';
import 'package:nova_app/core/storage/app_preferences.dart';
import 'package:nova_app/core/storage/token_store.dart';
import 'package:nova_app/features/analytics/data/analytics_repository.dart';
import 'package:nova_app/features/auth/auth_providers.dart';
import 'package:nova_app/features/auth/presentation/controllers/auth_controller.dart';
import 'package:nova_app/features/chat/chat_providers.dart';
import 'package:nova_app/features/comments/data/comments_repository.dart';
import 'package:nova_app/features/discover/data/discover_repository.dart';
import 'package:nova_app/features/discover/presentation/discover_providers.dart';
import 'package:nova_app/features/notifications/presentation/controllers/notifications_controller.dart';
import 'package:nova_app/features/profile/data/profile_repository.dart';
import 'package:nova_app/features/profile/presentation/profile_providers.dart';
import 'package:nova_app/features/projects/data/projects_repository.dart';
import 'package:nova_app/features/runtime_config/runtime_config_providers.dart';
import 'package:nova_app/features/search/data/search_repository.dart';
import 'package:nova_app/features/search/domain/search_models.dart';
import 'package:nova_app/features/settings/data/settings_repository.dart';
import 'package:nova_app/features/stories/stories_providers.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/me_view.dart';
import 'package:nova_app/shared/models/message_view.dart';
import 'package:nova_app/shared/share/share_service.dart';
import 'package:nova_app/shared/social/social_repository.dart';
import 'package:nova_app/shared/video/upload_manager.dart';
import 'package:nova_app/shared/video/video_repository.dart';
import 'package:nova_app/shared/video/video_uploader.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Optional end-to-end smoke check of the **real** data layer against a running
/// API (no fakes). Skipped unless `NOVA_SMOKE_API_URL` is defined:
///
/// ```bash
/// flutter test test/smoke --dart-define=NOVA_SMOKE_API_URL=http://localhost:3000
/// ```
///
/// It registers a throw-away account (unique e-mail/username per run) and
/// leaves it scheduled for deletion. Use a development database only.
const _apiUrl = String.fromEnvironment('NOVA_SMOKE_API_URL');

void main() {
  setUpAll(() {
    TestWidgetsFlutterBinding.ensureInitialized();
    // flutter_test blocks real sockets by default.
    HttpOverrides.global = null;
  });

  final stamp = DateTime.now().millisecondsSinceEpoch.toRadixString(36);
  final email = 'smoke.$stamp@example.com';
  final username = 'smoke_$stamp';
  const password = 'Smoke-test-pass-1';

  late ProviderContainer container;
  late TokenManager tokens;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        sharedPreferencesProvider.overrideWithValue(
          await SharedPreferences.getInstance(),
        ),
        tokenStoreProvider.overrideWithValue(InMemoryTokenStore()),
        appConfigProvider.overrideWithValue(
          const AppConfig(
            apiBaseUrl: _apiUrl,
            wsUrl: _apiUrl,
            appName: 'smoke',
            privacyPolicyUrl: 'https://example.com/privacy',
            termsOfServiceUrl: 'https://example.com/terms',
          ),
        ),
      ],
    );
    addTearDown(container.dispose);
    tokens = container.read(tokenManagerProvider);
  });

  test(
    'real API: config, registration, session, refresh, logout, deletion',
    () async {
      // GET /config (public)
      final config = await container
          .read(runtimeConfigRepositoryProvider)
          .fetch();
      expect(config.limits.maxVideoSeconds, greaterThan(0));

      final auth = container.read(authRepositoryProvider);

      // GET /auth/username-available
      expect((await auth.checkUsername(username)).available, isTrue);

      // Contract §1 validation envelope → per-field errors
      await expectLater(
        auth.register(
          email: 'not-an-email',
          username: username,
          password: password,
        ),
        throwsA(
          isA<ValidationFailure>().having(
            (f) => f.fieldErrors.keys,
            'fields',
            contains('email'),
          ),
        ),
      );

      // POST /auth/register → AuthResponse + stored tokens
      final registered = await auth.register(
        email: email,
        username: username,
        password: password,
        displayName: 'Smoke Test',
      );
      expect(registered.username, username);
      expect((await tokens.read())?.refreshToken, isNotEmpty);

      // Duplicate e-mail → EMAIL_TAKEN
      await expectLater(
        auth.register(
          email: email,
          username: '${username}_2',
          password: password,
        ),
        throwsA(
          isA<AppFailure>().having(
            (f) => f.code,
            'code',
            ApiErrorCode.emailTaken,
          ),
        ),
      );

      // GET /me → MeView
      final me = await auth.fetchMe();
      expect(me.id, registered.id);
      expect(me.counts.followers, 0);

      // A rejected access token triggers POST /auth/refresh (rotation) + retry
      final before = (await tokens.read())!;
      await tokens.save(
        TokenPair(accessToken: 'garbage', refreshToken: before.refreshToken),
      );
      expect((await auth.fetchMe()).id, me.id);
      final after = (await tokens.read())!;
      expect(after.refreshToken, isNot(before.refreshToken));

      // Wrong password → INVALID_CREDENTIALS; e-mail and username both log in
      await auth.logout();
      expect(await tokens.read(), isNull);
      await expectLater(
        auth.login(identifier: email, password: 'wrong-Password-1'),
        throwsA(
          isA<AppFailure>().having(
            (f) => f.code,
            'code',
            ApiErrorCode.invalidCredentials,
          ),
        ),
      );
      expect(
        (await auth.login(identifier: email, password: password)).id,
        me.id,
      );
      await auth.logout();
      expect(
        (await auth.login(identifier: username, password: password)).id,
        me.id,
      );

      // POST /auth/logout-all
      await auth.logoutAll();

      // POST /me/delete schedules deletion; logging in again cancels it
      await auth.login(identifier: username, password: password);
      final deletion = await auth.deleteAccount(password: password);
      expect(deletion.isAfter(DateTime.now()), isTrue);
      final back = await auth.login(identifier: username, password: password);
      expect(back.deletionScheduledAt, isNull);

      // The controller-level session restore works with the stored tokens
      final state = await container.read(authControllerProvider.future);
      expect(state.runtimeType.toString(), contains('Authenticated'));
      await auth.deleteAccount(password: password);
    },
    skip: _apiUrl.isEmpty
        ? 'set --dart-define=NOVA_SMOKE_API_URL=<api url> to run'
        : false,
  );

  test(
    'real API: creator journey (upload → process → publish → engage → chat)',
    () async {
      // A 2 s clip made with ffmpeg; the worker transcodes it for real.
      final dir = Directory('.smoke-media')..createSync();
      addTearDown(() => dir.deleteSync(recursive: true));
      final clip = File('${dir.path}/clip.mp4');
      final ffmpeg = await Process.run('ffmpeg', [
        '-y', '-loglevel', 'error', //
        '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x568:rate=24',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
        '-pix_fmt', 'yuv420p', '-shortest', clip.path,
      ]);
      expect(ffmpeg.exitCode, 0, reason: '${ffmpeg.stderr}');

      final creator = await _Session.start(stamp, 'c');
      final fan = await _Session.start(stamp, 'f');
      addTearDown(creator.dispose);
      addTearDown(fan.dispose);

      // Categories + draft + signed PUT upload + upload-complete + processing
      // (real video-worker) + auto-publish.
      final categories = await creator
          .read(videoRepositoryProvider)
          .categories();
      expect(categories, isNotEmpty);
      final tag = 'smoke$stamp';
      final video = await creator
          .read(videoUploaderProvider)
          .run(
            UploadJob(
              source: (await FileUploadSource.open(clip.path))!,
              request: NewVideoRequest(
                fileName: 'clip.mp4',
                mimeType: 'video/mp4',
                sizeBytes: clip.lengthSync(),
                caption: 'Smoke clip #$tag',
                hashtags: [tag],
                categoryId: categories.first.id,
                publish: true,
              ),
            ),
            cancelToken: CancelToken(),
            onProgress: (_) {},
          );
      expect(video.isPublished, isTrue);
      expect(video.playback.hlsUrl ?? video.playback.mp4Url, isNotNull);

      // Visible to another user: latest feed + single video + hashtag.
      final fanVideos = fan.read(videoRepositoryProvider);
      final latest = await fanVideos.feed(FeedKind.latest);
      expect(latest.items.map((v) => v.id), contains(video.id));
      final forYou = await fanVideos.feed(FeedKind.forYou);
      expect(forYou.items, isNotEmpty);
      expect((await fanVideos.video(video.id)).id, video.id);
      expect(
        (await fan.read(discoverRepositoryProvider).hashtag(tag)).tag,
        tag,
      );

      // Engagement: like / save / share / comment.
      expect((await fanVideos.setLiked(video.id, like: true)).liked, isTrue);
      expect((await fanVideos.setSaved(video.id, save: true)).saved, isTrue);
      for (final channel in ShareChannel.values) {
        await fanVideos.share(video.id, channel: channel);
      }
      final comments = fan.read(commentsRepositoryProvider);
      final comment = await comments.post(video.id, 'Nice one!');
      final listed = await comments.comments(video.id, sort: CommentSort.top);
      expect(listed.items.map((c) => c.id), contains(comment.id));
      await comments.setLiked(comment.id, like: true);

      // Follow flow.
      final follow = await fan
          .read(socialRepositoryProvider)
          .follow(creator.me.id);
      expect(follow.toString(), isNotEmpty);
      final profile = await fan
          .read(profileRepositoryProvider)
          .profile(creator.me.username);
      expect(profile.id, creator.me.id);
      expect(
        (await fanVideos.feed(FeedKind.following)).items.map((v) => v.id),
        contains(video.id),
      );

      // Chat over REST.
      final conversation = await fan
          .read(chatRepositoryProvider)
          .conversationWithUser(creator.me.id);
      final sent = await fan
          .read(chatRepositoryProvider)
          .sendMessage(
            SendMessagePayload(
              conversationId: conversation.id,
              clientMessageId: 'smoke-$stamp',
              type: MessageType.text,
              body: 'hello from the smoke test',
            ),
          );
      expect(sent.body, 'hello from the smoke test');
      final creatorChat = creator.read(chatRepositoryProvider);
      expect(
        (await creatorChat.conversations()).items.map((c) => c.id),
        contains(conversation.id),
      );
      expect(
        (await creatorChat.messages(conversation.id)).items.map((m) => m.id),
        contains(sent.id),
      );
      expect(await creatorChat.unreadMessageCount(), greaterThan(0));

      // Notifications of the creator (like / comment / follow).
      final notifications = creator.read(notificationsRepositoryProvider);
      final inbox = await notifications.list();
      expect(inbox.items, isNotEmpty);
      expect(await notifications.unreadCount(), greaterThan(0));
      await notifications.markAllRead();
      expect(await notifications.unreadCount(), 0);

      // Search: people, videos by caption and by hashtag.
      final search = fan.read(searchRepositoryProvider);
      final people = await search.page(
        creator.me.username,
        SearchType.users,
        const SearchFilters(),
      );
      expect(people.items, isNotEmpty);
      final overview = await search.overview(tag, const SearchFilters());
      expect(
        overview.hashtags.isNotEmpty || overview.videos.isNotEmpty,
        isTrue,
      );

      // Settings round trip.
      final settings = creator.read(settingsRepositoryProvider);
      expect((await settings.updateSettings({'theme': 'dark'})).theme, 'dark');
      expect((await settings.settings()).theme, 'dark');

      // Cleanup of the content.
      await creator.read(videoRepositoryProvider).delete(video.id);
    },
    timeout: const Timeout(Duration(minutes: 4)),
    skip: _apiUrl.isEmpty
        ? 'set --dart-define=NOVA_SMOKE_API_URL=<api url> to run'
        : false,
  );
  test(
    'real API: breadth (profile lists, discover, search, projects, '
    'settings, analytics, devices) parses real responses',
    () async {
      final u = await _Session.start(stamp, 'b');
      addTearDown(u.dispose);
      final api = u.read(apiClientProvider);

      // Every paged video list the app has.
      for (final endpoint in [
        ProfileEndpoints.saved,
        ProfileEndpoints.liked,
        ProfileEndpoints.videos(u.me.id),
        DiscoverEndpoints.trendingVideos,
        const PagedEndpoint('/me/drafts'),
      ]) {
        await fetchVideoPage(api, endpoint, null);
      }
      for (final path in [
        '/me/blocks',
        '/me/follow-requests',
        '/users/${u.me.id}/followers',
        '/users/${u.me.id}/following',
        '/discover/popular-creators',
        '/discover/suggested-users',
      ]) {
        final body = await api.get(path, query: {'limit': 20});
        expect(
          CursorPage<Object?>.fromJson(body, (j) => j).items,
          isA<List<Object?>>(),
        );
      }

      // Discover / search.
      final discover = u.read(discoverRepositoryProvider);
      await discover.overview();
      final search = u.read(searchRepositoryProvider);
      await search.trending();
      await search.suggestions('smo');
      await search.overview('smoke', const SearchFilters(), record: true);
      expect(await search.history(), isNotEmpty);
      await search.clearHistory();
      expect(await search.history(), isEmpty);

      // Projects + portfolio links.
      final projects = u.read(projectsRepositoryProvider);
      final project = await projects.create({
        'name': 'Smoke project',
        'description': 'Made by the smoke test',
        'skills': ['dart'],
        'visibility': 'PUBLIC',
      });
      expect((await projects.project(project.id)).id, project.id);
      expect((await projects.setLiked(project.id, liked: true)).liked, isTrue);
      final link = await projects.addLink({
        'title': 'Site',
        'url': 'https://example.com',
        'kind': 'WEBSITE',
      });
      expect(await projects.links(), isNotEmpty);
      expect(
        (await u.read(profileRepositoryProvider).portfolio(u.me.id)).links,
        isNotEmpty,
      );
      await projects.deleteLink(link.id);
      await projects.delete(project.id);

      // Settings, sessions, notification preferences, export, analytics.
      final settings = u.read(settingsRepositoryProvider);
      expect(
        (await settings.updateSettings({'language': 'ar'})).language,
        'ar',
      );
      expect(await settings.sessions(), isNotEmpty);
      final prefs = await settings.notificationPrefs();
      await settings.updateNotificationPrefs(prefs);
      expect(await settings.dataExport(), isNotNull);
      // The settings screen hides verification unless the flag is on.
      final flags = await u.read(runtimeConfigRepositoryProvider).fetch();
      if (flags.features.verification) {
        await settings.verification();
      } else {
        await expectLater(
          settings.verification(),
          throwsA(
            isA<AppFailure>().having((f) => f.code, 'code', 'FEATURE_DISABLED'),
          ),
        );
      }
      final analytics = u.read(analyticsRepositoryProvider);
      await analytics.overview('7d');
      await analytics.videos('views');

      // Stories feed + profile editing.
      expect(await u.read(storiesRepositoryProvider).feed(), isEmpty);
      final profiles = u.read(profileRepositoryProvider);
      await profiles.updateProfile({'displayName': 'Smoke B', 'bio': 'hi'});
      await profiles.setPrivate(isPrivate: true);
      await profiles.setPrivate(isPrivate: false);

      // Push device token register + unregister.
      await api.post(
        '/me/devices',
        data: {'token': 'smoke-token-$stamp-0123456789', 'platform': 'ANDROID'},
      );
      await api.delete('/me/devices/smoke-token-$stamp-0123456789');

      // Share metadata for every kind.
      final share = u.read(shareServiceProvider);
      await share.metadata(ShareKind.user, u.me.username);
      await share.metadata(ShareKind.project, project.id);
    },
    timeout: const Timeout(Duration(minutes: 2)),
    skip: _apiUrl.isEmpty
        ? 'set --dart-define=NOVA_SMOKE_API_URL=<api url> to run'
        : false,
  );
}

/// One signed-in user with its own container (tokens, caches).
class _Session {
  _Session(this._container, this.me);

  final ProviderContainer _container;
  final MeView me;

  static Future<_Session> start(String stamp, String tag) async {
    SharedPreferences.setMockInitialValues({});
    final container = ProviderContainer(
      retry: (_, _) => null,
      overrides: [
        sharedPreferencesProvider.overrideWithValue(
          await SharedPreferences.getInstance(),
        ),
        tokenStoreProvider.overrideWithValue(InMemoryTokenStore()),
        appConfigProvider.overrideWithValue(
          const AppConfig(
            apiBaseUrl: _apiUrl,
            wsUrl: _apiUrl,
            appName: 'smoke',
            privacyPolicyUrl: 'https://example.com/privacy',
            termsOfServiceUrl: 'https://example.com/terms',
          ),
        ),
      ],
    );
    final me = await container
        .read(authRepositoryProvider)
        .register(
          email: 'smoke.$tag.$stamp@example.com',
          username: 'smoke_${tag}_$stamp',
          password: 'Smoke-test-pass-1',
          displayName: 'Smoke $tag',
        );
    return _Session(container, me);
  }

  T read<T>(ProviderListenable<T> provider) => _container.read(provider);

  void dispose() => _container.dispose();
}
