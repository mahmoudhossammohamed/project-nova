import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/widgets/follow_button.dart';
import 'package:nova_app/shared/widgets/user_tile.dart';

/// Builds the trailing action of a row in [UserListScreen].
typedef UserTrailingBuilder = Widget? Function(
  BuildContext context,
  WidgetRef ref,
  UserSummary user,
);

/// A titled, paginated list of people behind a [PagedEndpoint]
/// (popular creators, suggested users, followers, following, blocked).
///
/// By default every row shows a `FollowButton`.
class UserListScreen extends ConsumerWidget {
  /// Creates the screen.
  const UserListScreen({
    required this.title,
    required this.endpoint,
    required this.emptyTitle,
    super.key,
    this.emptyMessage,
    this.trailingBuilder,
  });

  /// App-bar title.
  final String title;

  /// Where the people come from.
  final PagedEndpoint endpoint;

  /// Title of the empty state.
  final String emptyTitle;

  /// Optional body of the empty state.
  final String? emptyMessage;

  /// Custom trailing action; `FollowButton` when null.
  final UserTrailingBuilder? trailingBuilder;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(pagedUsersProvider(endpoint));
    final notifier = ref.read(pagedUsersProvider(endpoint).notifier);
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: SafeArea(
        child: MaxContentWidth(
          child: PagedListView<UserSummary>(
            state: state,
            onRefresh: notifier.refresh,
            onLoadMore: notifier.loadMore,
            onRetry: notifier.retry,
            skeleton: const NovaSkeletonList(),
            empty: EmptyState(
              icon: Icons.people_outline_rounded,
              title: emptyTitle,
              message: emptyMessage,
            ),
            itemBuilder: (context, user, _) => UserTile(
              user: user,
              trailing: trailingBuilder != null
                  ? trailingBuilder!(context, ref, user)
                  : FollowButton(user: user),
            ),
          ),
        ),
      ),
    );
  }
}
