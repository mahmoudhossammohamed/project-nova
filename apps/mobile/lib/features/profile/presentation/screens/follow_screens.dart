import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/features/profile/domain/profile_models.dart';
import 'package:nova_app/features/profile/presentation/profile_providers.dart';
import 'package:nova_app/shared/lists/paged_endpoints.dart';
import 'package:nova_app/shared/social/social_repository.dart';
import 'package:nova_app/shared/widgets/async_value_view.dart';
import 'package:nova_app/shared/widgets/user_list_screen.dart';
import 'package:nova_app/shared/widgets/user_tile.dart';

/// Followers or following list of `/u/:username/followers|following`.
/// The API takes ids, so the username is resolved through the profile.
class FollowListScreen extends ConsumerWidget {
  /// Creates the screen.
  const FollowListScreen({
    required this.username,
    required this.followers,
    super.key,
  });

  /// Whose list.
  final String username;

  /// `true` for followers, `false` for following.
  final bool followers;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final profile = ref.watch(profileProvider(username));
    final title = followers ? l10n.profileFollowers : l10n.profileFollowing;
    return profile.when(
      data: (p) => UserListScreen(
        title: title,
        endpoint: followers
            ? ProfileEndpoints.followers(p.id)
            : ProfileEndpoints.following(p.id),
        emptyTitle: followers
            ? l10n.followersEmptyTitle
            : l10n.followingEmptyTitle,
      ),
      loading: () => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: const NovaSkeletonList(),
      ),
      error: (error, _) => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: ErrorState(
          failure: asFailure(error),
          onRetry: () => ref.invalidate(profileProvider(username)),
        ),
      ),
    );
  }
}

/// Accounts the viewer blocked, each with an "Unblock" action.
class BlockedUsersScreen extends ConsumerWidget {
  /// Creates the screen.
  const BlockedUsersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    return UserListScreen(
      title: l10n.blockedUsersTitle,
      endpoint: ProfileEndpoints.blocks,
      emptyTitle: l10n.blockedUsersEmptyTitle,
      emptyMessage: l10n.blockedUsersEmptyBody,
      trailingBuilder: (context, ref, user) => NovaButton(
        label: l10n.profileUnblock,
        size: NovaButtonSize.small,
        variant: NovaButtonVariant.secondary,
        onPressed: () async {
          final notifier = ref.read(
            pagedUsersProvider(ProfileEndpoints.blocks).notifier,
          );
          try {
            await ref.read(socialRepositoryProvider).unblock(user.id);
            notifier.removeWhere((u) => u.id == user.id);
          } on AppFailure catch (failure) {
            if (context.mounted) NovaSnack.failure(context, failure);
          }
        },
      ),
    );
  }
}

/// Incoming follow requests with accept / reject.
class FollowRequestsScreen extends ConsumerWidget {
  /// Creates the screen.
  const FollowRequestsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final state = ref.watch(followRequestsProvider);
    final notifier = ref.read(followRequestsProvider.notifier);

    Future<void> resolve(
      FollowRequestView request, {
      required bool accept,
    }) async {
      try {
        await notifier.resolve(request, accept: accept);
      } on AppFailure catch (failure) {
        if (context.mounted) NovaSnack.failure(context, failure);
      }
    }

    return Scaffold(
      appBar: AppBar(title: Text(l10n.followRequestsTitle)),
      body: SafeArea(
        child: MaxContentWidth(
          child: PagedListView<FollowRequestView>(
            state: state,
            onRefresh: notifier.refresh,
            onLoadMore: notifier.loadMore,
            onRetry: notifier.retry,
            skeleton: const NovaSkeletonList(),
            empty: EmptyState(
              icon: Icons.person_add_alt_outlined,
              title: l10n.followRequestsEmptyTitle,
              message: l10n.followRequestsEmptyBody,
            ),
            itemBuilder: (context, request, _) => UserTile(
              user: request.requester,
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton.filled(
                    tooltip: l10n.followRequestAccept(
                      request.requester.username,
                    ),
                    icon: const Icon(Icons.check_rounded),
                    onPressed: () => resolve(request, accept: true),
                  ),
                  IconButton.outlined(
                    tooltip: l10n.followRequestReject(
                      request.requester.username,
                    ),
                    icon: const Icon(Icons.close_rounded),
                    onPressed: () => resolve(request, accept: false),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
