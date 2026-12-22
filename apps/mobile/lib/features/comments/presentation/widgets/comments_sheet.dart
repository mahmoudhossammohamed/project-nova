import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/comments/data/comments_repository.dart';
import 'package:nova_app/features/comments/presentation/controllers/comments_controller.dart';
import 'package:nova_app/features/comments/presentation/widgets/comment_tile.dart';
import 'package:nova_app/shared/models/comment_view.dart';
import 'package:nova_app/shared/widgets/report_sheet.dart';

/// Opens the comments of [videoId] in a draggable bottom sheet.
///
/// [onCountDelta] is called with `+1` / `-1` when the viewer adds or deletes
/// a comment so the caller can keep its counter in sync (the comments feature
/// knows nothing about the feed).
Future<void> showCommentsSheet(
  BuildContext context, {
  required String videoId,
  required int commentCount,
  bool allowComments = true,
  ValueChanged<int>? onCountDelta,
}) => showModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  useSafeArea: true,
  showDragHandle: true,
  sheetAnimationStyle: NovaMotion.sheet,
  builder: (_) => DraggableScrollableSheet(
    expand: false,
    initialChildSize: 0.75,
    minChildSize: 0.4,
    maxChildSize: 0.95,
    builder: (context, scrollController) => CommentsSheet(
      videoId: videoId,
      commentCount: commentCount,
      allowComments: allowComments,
      onCountDelta: onCountDelta,
      scrollController: scrollController,
    ),
  ),
);

/// Content of the comments sheet: sort switch, paged list with replies and
/// the composer.
class CommentsSheet extends ConsumerStatefulWidget {
  /// Creates the sheet content.
  const CommentsSheet({
    required this.videoId,
    required this.commentCount,
    required this.scrollController,
    super.key,
    this.allowComments = true,
    this.onCountDelta,
  });

  /// Video whose comments are shown.
  final String videoId;

  /// Counter shown in the header (updated locally).
  final int commentCount;

  /// The creator turned comments off ⇒ read-only.
  final bool allowComments;

  /// Counter changes (+1 / -1).
  final ValueChanged<int>? onCountDelta;

  /// Scroll controller of the enclosing draggable sheet.
  final ScrollController scrollController;

  @override
  ConsumerState<CommentsSheet> createState() => _CommentsSheetState();
}

class _CommentsSheetState extends ConsumerState<CommentsSheet> {
  static const int _maxLength = 500;

  final _input = TextEditingController();
  final _focus = FocusNode();
  final Set<String> _expanded = {};
  CommentSort _sort = CommentSort.top;
  CommentView? _replyTarget;
  bool _posting = false;
  late int _count = widget.commentCount;

  CommentsKey get _key => (videoId: widget.videoId, sort: _sort);

  @override
  void dispose() {
    _input.dispose();
    _focus.dispose();
    super.dispose();
  }

  void _failure(AppFailure failure) {
    if (mounted) NovaSnack.failure(context, failure);
  }

  void _changeCount(int delta) {
    setState(() => _count = (_count + delta).clamp(0, 1 << 31));
    widget.onCountDelta?.call(delta);
  }

  Future<void> _send() async {
    final body = _input.text.trim();
    if (body.isEmpty || _posting) return;
    unawaited(HapticFeedback.lightImpact());
    final target = _replyTarget;
    setState(() => _posting = true);
    AppFailure? failure;
    if (target == null) {
      _input.clear();
      final future = ref.read(commentsProvider(_key).notifier).post(body);
      _scrollToTop();
      failure = await future;
      if (failure != null && mounted && _input.text.isEmpty) {
        _input.text = body;
      }
    } else {
      failure = await postReply(ref, key: _key, target: target, body: body);
      if (failure == null && mounted) {
        _input.clear();
        setState(() {
          _expanded.add(target.parentId ?? target.id);
          _replyTarget = null;
        });
      }
    }
    if (!mounted) return;
    setState(() => _posting = false);
    if (failure == null) {
      _changeCount(1);
    } else {
      _failure(failure);
    }
  }

  void _scrollToTop() {
    final scroll = widget.scrollController;
    if (!scroll.hasClients) return;
    // Scroll animations ignore "reduce motion", so honour it here.
    if (MediaQuery.disableAnimationsOf(context)) {
      scroll.jumpTo(0);
    } else {
      unawaited(
        scroll.animateTo(
          0,
          duration: NovaMotion.normal,
          curve: NovaMotion.standard,
        ),
      );
    }
  }

  Future<void> _onMenu(CommentView comment, CommentMenuAction action) async {
    final l10n = context.l10n;
    switch (action) {
      case CommentMenuAction.delete:
        final confirmed = await showNovaConfirmDialog(
          context: context,
          title: l10n.commentDeleteTitle,
          message: l10n.commentDeleteMessage,
          confirmLabel: l10n.commentDelete,
          destructive: true,
        );
        if (!confirmed || !mounted) return;
        final parentId = comment.parentId;
        final failure = parentId == null
            ? await ref
                  .read(commentsProvider(_key).notifier)
                  .deleteComment(comment.id)
            : await ref
                  .read(repliesProvider(_topLevelId(comment)).notifier)
                  .deleteComment(comment.id);
        if (failure != null) {
          _failure(failure);
        } else if (mounted) {
          if (parentId != null) {
            ref
                .read(commentsProvider(_key).notifier)
                .bumpReplies(_topLevelId(comment), -1);
          }
          _changeCount(-1);
        }
      case CommentMenuAction.report:
        final sent = await showReportSheet(
          context,
          title: l10n.reportCommentTitle,
          onSubmit: (reason, details) =>
              reportComment(ref, comment, reason, details: details),
        );
        if (sent && mounted) NovaSnack.success(context, l10n.reportThanks);
    }
  }

  String _topLevelId(CommentView comment) => comment.parentId ?? comment.id;

  Future<void> _like(CommentView comment) async {
    unawaited(HapticFeedback.lightImpact());
    final failure = comment.parentId == null
        ? await ref.read(commentsProvider(_key).notifier).toggleLike(comment.id)
        : await ref
              .read(repliesProvider(comment.parentId!).notifier)
              .toggleLike(comment.id);
    if (failure != null) _failure(failure);
  }

  void _startReply(CommentView comment) {
    setState(() => _replyTarget = comment);
    _focus.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = ref.watch(commentsProvider(_key));
    final notifier = ref.read(commentsProvider(_key).notifier);
    return Column(
      children: [
        _Header(
          count: _count,
          sort: _sort,
          onSort: (sort) => setState(() => _sort = sort),
        ),
        const Divider(height: 1),
        Expanded(
          child: PagedListView<CommentView>(
            state: state,
            controller: widget.scrollController,
            onRefresh: notifier.refresh,
            onLoadMore: notifier.loadMore,
            onRetry: notifier.retry,
            skeleton: const NovaSkeletonList(),
            empty: EmptyState(
              icon: Icons.mode_comment_outlined,
              title: l10n.commentsEmptyTitle,
              message: widget.allowComments ? l10n.commentsEmptyBody : null,
            ),
            itemBuilder: (context, comment, index) => Column(
              key: ValueKey(comment.id),
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CommentTile(
                  comment: comment,
                  onLike: () => unawaited(_like(comment)),
                  onReply: () => _startReply(comment),
                  onMenu: (action) => unawaited(_onMenu(comment, action)),
                ),
                if (comment.repliesCount > 0 && !comment.isRemoved)
                  _RepliesSection(
                    comment: comment,
                    expanded: _expanded.contains(comment.id),
                    onToggle: () => setState(() {
                      if (!_expanded.remove(comment.id)) {
                        _expanded.add(comment.id);
                      }
                    }),
                    onLike: (reply) => unawaited(_like(reply)),
                    onReply: _startReply,
                    onMenu: (reply, action) =>
                        unawaited(_onMenu(reply, action)),
                  ),
              ],
            ),
          ),
        ),
        const Divider(height: 1),
        if (widget.allowComments)
          _Composer(
            controller: _input,
            focusNode: _focus,
            maxLength: _maxLength,
            posting: _posting,
            replyTarget: _replyTarget,
            onCancelReply: () => setState(() => _replyTarget = null),
            onSend: () => unawaited(_send()),
          )
        else
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(NovaSpacing.lg),
              child: Text(
                l10n.commentsDisabled,
                textAlign: TextAlign.center,
                style: context.text.bodyMedium?.copyWith(
                  color: context.colors.onSurfaceVariant,
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _Header extends StatelessWidget {
  const _Header({
    required this.count,
    required this.sort,
    required this.onSort,
  });

  final int count;
  final CommentSort sort;
  final ValueChanged<CommentSort> onSort;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(
        NovaSpacing.lg,
        0,
        NovaSpacing.sm,
        NovaSpacing.sm,
      ),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              header: true,
              child: Text(
                l10n.commentsTitle(count),
                style: context.text.titleMedium,
              ),
            ),
          ),
          NovaChip(
            label: l10n.commentsSortTop,
            selected: sort == CommentSort.top,
            onSelected: (_) => onSort(CommentSort.top),
          ),
          const SizedBox(width: NovaSpacing.xs),
          NovaChip(
            label: l10n.commentsSortNew,
            selected: sort == CommentSort.newest,
            onSelected: (_) => onSort(CommentSort.newest),
          ),
        ],
      ),
    );
  }
}

class _RepliesSection extends ConsumerWidget {
  const _RepliesSection({
    required this.comment,
    required this.expanded,
    required this.onToggle,
    required this.onLike,
    required this.onReply,
    required this.onMenu,
  });

  final CommentView comment;
  final bool expanded;
  final VoidCallback onToggle;
  final ValueChanged<CommentView> onLike;
  final ValueChanged<CommentView> onReply;
  final void Function(CommentView reply, CommentMenuAction action) onMenu;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsetsDirectional.only(start: NovaSpacing.huge),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (expanded) ...[
            _ReplyList(
              commentId: comment.id,
              onLike: onLike,
              onReply: onReply,
              onMenu: onMenu,
            ),
          ],
          TextButton(
            onPressed: onToggle,
            style: TextButton.styleFrom(
              minimumSize: const Size(0, NovaSizes.minTapTarget),
            ),
            child: Text(
              expanded
                  ? l10n.commentHideReplies
                  : l10n.commentViewReplies(comment.repliesCount),
            ),
          ),
        ],
      ),
    );
  }
}

class _ReplyList extends ConsumerWidget {
  const _ReplyList({
    required this.commentId,
    required this.onLike,
    required this.onReply,
    required this.onMenu,
  });

  final String commentId;
  final ValueChanged<CommentView> onLike;
  final ValueChanged<CommentView> onReply;
  final void Function(CommentView reply, CommentMenuAction action) onMenu;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final state = ref.watch(repliesProvider(commentId));
    final notifier = ref.read(repliesProvider(commentId).notifier);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        for (final reply in state.items)
          CommentTile(
            key: ValueKey(reply.id),
            comment: reply,
            isReply: true,
            onLike: () => onLike(reply),
            onReply: () => onReply(reply),
            onMenu: (action) => onMenu(reply, action),
          ),
        if (state.isLoadingFirst || state.isLoadingMore)
          const Padding(
            padding: EdgeInsets.all(NovaSpacing.md),
            child: Center(
              child: SizedBox.square(
                dimension: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            ),
          ),
        if (state.error != null)
          TextButton.icon(
            onPressed: notifier.retry,
            icon: const Icon(Icons.refresh_rounded),
            label: Text(l10n.commentRepliesFailed),
          ),
        if (state.canLoadMore)
          TextButton(
            onPressed: notifier.loadMore,
            child: Text(l10n.commentMoreReplies),
          ),
      ],
    );
  }
}

class _Composer extends StatelessWidget {
  const _Composer({
    required this.controller,
    required this.focusNode,
    required this.maxLength,
    required this.posting,
    required this.replyTarget,
    required this.onCancelReply,
    required this.onSend,
  });

  final TextEditingController controller;
  final FocusNode focusNode;
  final int maxLength;
  final bool posting;
  final CommentView? replyTarget;
  final VoidCallback onCancelReply;
  final VoidCallback onSend;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final scheme = context.colors;
    return SafeArea(
      top: false,
      child: Padding(
        padding: EdgeInsets.only(
          bottom: MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (replyTarget != null)
              Container(
                color: scheme.surfaceContainerHigh,
                padding: const EdgeInsetsDirectional.only(
                  start: NovaSpacing.lg,
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        l10n.commentReplyingTo(replyTarget!.author.username),
                        style: context.text.labelLarge,
                      ),
                    ),
                    IconButton(
                      tooltip: l10n.commentCancelReply,
                      onPressed: onCancelReply,
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
            Padding(
              padding: const EdgeInsetsDirectional.fromSTEB(
                NovaSpacing.lg,
                NovaSpacing.sm,
                NovaSpacing.xs,
                NovaSpacing.sm,
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: TextField(
                      controller: controller,
                      focusNode: focusNode,
                      minLines: 1,
                      maxLines: 4,
                      maxLength: maxLength,
                      textInputAction: TextInputAction.newline,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: InputDecoration(
                        hintText: replyTarget == null
                            ? l10n.commentHint
                            : l10n.commentReplyHint,
                        counterText: '',
                        isDense: true,
                      ),
                    ),
                  ),
                  ValueListenableBuilder<TextEditingValue>(
                    valueListenable: controller,
                    builder: (context, value, _) {
                      final canSend = value.text.trim().isNotEmpty && !posting;
                      return IconButton(
                        tooltip: l10n.commentSend,
                        onPressed: canSend ? onSend : null,
                        icon: posting
                            ? const SizedBox.square(
                                dimension: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.send_rounded),
                      );
                    },
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
