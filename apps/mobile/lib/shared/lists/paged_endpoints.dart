import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/core/pagination/cursor_page.dart';
import 'package:nova_app/core/pagination/paged_notifier.dart';
import 'package:nova_app/core/pagination/paged_state.dart';
import 'package:nova_app/shared/models/project_models.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

/// A cursor-paginated GET endpoint: identity of a list.
@immutable
class PagedEndpoint {
  /// Creates the endpoint description.
  const PagedEndpoint(this.path, {this.query = const {}});

  /// Path below the API root, e.g. `/hashtags/flutter/videos`.
  final String path;

  /// Extra query parameters (besides `cursor`/`limit`).
  final Map<String, String> query;

  @override
  bool operator ==(Object other) =>
      other is PagedEndpoint &&
      other.path == path &&
      mapEquals(other.query, query);

  @override
  int get hashCode => Object.hash(
    path,
    Object.hashAllUnordered(
      query.entries.map((e) => Object.hash(e.key, e.value)),
    ),
  );
}

/// Fetches one page of videos of [endpoint].
Future<CursorPage<VideoView>> fetchVideoPage(
  ApiClient api,
  PagedEndpoint endpoint,
  String? cursor,
) async {
  final body = await api.get(
    endpoint.path,
    query: {...endpoint.query, 'limit': 20, 'cursor': cursor},
  );
  return CursorPage.fromJson(body, VideoView.fromJson);
}

/// Paged list of `VideoView`s behind any [PagedEndpoint]
/// (category/hashtag/trending/profile/saved/liked/drafts grids).
class PagedVideosNotifier
    extends Notifier<PagedState<VideoView>>
    with PagedLoaderMixin<VideoView> {
  PagedVideosNotifier(this.arg);
  final PagedEndpoint arg;

  @override
  PagedState<VideoView> build() => initPaging(ref);

  @override
  Future<CursorPage<VideoView>> fetchPage(String? cursor) =>
      fetchVideoPage(ref.read(apiClientProvider), arg, cursor);

  @override
  String idOf(VideoView item) => item.id;
}

/// Paged videos for an endpoint.
final pagedVideosProvider = NotifierProvider.autoDispose
    .family<PagedVideosNotifier, PagedState<VideoView>, PagedEndpoint>(
      PagedVideosNotifier.new,
    );

/// Paged list of `UserSummary`s behind any [PagedEndpoint]
/// (followers, following, popular creators, suggested users, blocks).
class PagedUsersNotifier
    extends Notifier<PagedState<UserSummary>>
    with PagedLoaderMixin<UserSummary> {
  PagedUsersNotifier(this.arg);
  final PagedEndpoint arg;

  @override
  PagedState<UserSummary> build() => initPaging(ref);

  @override
  Future<CursorPage<UserSummary>> fetchPage(String? cursor) async {
    final body = await ref
        .read(apiClientProvider)
        .get(arg.path, query: {...arg.query, 'limit': 20, 'cursor': cursor});
    return CursorPage.fromJson(body, UserSummary.fromJson);
  }

  @override
  String idOf(UserSummary item) => item.id;

  /// Puts [user] back at [index] after a failed optimistic removal.
  void restoreUser(UserSummary user, int index) {
    final items = [...state.items];
    items.insert(index.clamp(0, items.length), user);
    state = state.copyWith(items: items);
  }
}

/// Paged users for an endpoint.
final pagedUsersProvider = NotifierProvider.autoDispose
    .family<PagedUsersNotifier, PagedState<UserSummary>, PagedEndpoint>(
      PagedUsersNotifier.new,
    );

/// Paged list of `ProjectView`s behind any [PagedEndpoint].
class PagedProjectsNotifier
    extends Notifier<PagedState<ProjectView>>
    with PagedLoaderMixin<ProjectView> {
  PagedProjectsNotifier(this.arg);
  final PagedEndpoint arg;

  @override
  PagedState<ProjectView> build() => initPaging(ref);

  @override
  Future<CursorPage<ProjectView>> fetchPage(String? cursor) async {
    final body = await ref
        .read(apiClientProvider)
        .get(arg.path, query: {...arg.query, 'limit': 20, 'cursor': cursor});
    return CursorPage.fromJson(body, ProjectView.fromJson);
  }

  @override
  String idOf(ProjectView item) => item.id;
}

/// Paged projects for an endpoint.
final pagedProjectsProvider = NotifierProvider.autoDispose
    .family<PagedProjectsNotifier, PagedState<ProjectView>, PagedEndpoint>(
      PagedProjectsNotifier.new,
    );

/// Parses a list-typed (non-paginated) JSON body.
List<T> parseList<T>(Object? body, T Function(Json json) parse) =>
    asJsonList(body).map(parse).toList(growable: false);
