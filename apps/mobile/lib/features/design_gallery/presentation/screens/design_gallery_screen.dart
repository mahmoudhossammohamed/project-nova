import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/errors/app_failure.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

/// Debug-only catalogue of every design-system component. Reachable from
/// Settings in debug builds; the route is not registered in release builds.
///
/// Toggle **Dark** and **RTL** in the app bar to review a component in all
/// four theme/direction combinations. Strings here are intentionally English
/// literals (developer tooling, not user-facing copy).
class DesignGalleryScreen extends StatefulWidget {
  /// Creates the gallery.
  const DesignGalleryScreen({super.key});

  @override
  State<DesignGalleryScreen> createState() => _DesignGalleryScreenState();
}

class _DesignGalleryScreenState extends State<DesignGalleryScreen> {
  bool _dark = false;
  bool _rtl = false;
  bool _liked = true;
  bool _saved = false;
  bool _following = false;
  bool _chipSelected = true;
  NovaDestination _destination = NovaDestination.home;
  Duration _position = const Duration(seconds: 18);

  @override
  Widget build(BuildContext context) {
    final languageCode = Localizations.localeOf(context).languageCode;
    final theme = _dark
        ? AppTheme.dark(languageCode)
        : AppTheme.light(languageCode);

    return Theme(
      data: theme,
      child: Directionality(
        textDirection: _rtl ? TextDirection.rtl : TextDirection.ltr,
        child: Builder(
          builder: (context) => Scaffold(
            appBar: AppBar(
              title: const Text('Design gallery'),
              actions: [
                _Toggle(
                  label: 'Dark',
                  value: _dark,
                  onChanged: (v) => setState(() => _dark = v),
                ),
                _Toggle(
                  label: 'RTL',
                  value: _rtl,
                  onChanged: (v) => setState(() => _rtl = v),
                ),
              ],
            ),
            body: ListView(
              padding: NovaSpacing.page.add(
                const EdgeInsets.symmetric(vertical: NovaSpacing.lg),
              ),
              children: [
                MaxContentWidth(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: _sections(context),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _sections(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return [
      _Section('Typography', [
        Text('Display small', style: text.displaySmall),
        Text('Headline medium', style: text.headlineMedium),
        Text('Title large', style: text.titleLarge),
        Text('Body large — The quick brown fox', style: text.bodyLarge),
        Text('مرحبا بكم في المنصة — نص عربي', style: text.bodyLarge),
        Text('Label medium', style: text.labelMedium),
      ]),
      _Section('Buttons', [
        for (final variant in NovaButtonVariant.values) ...[
          NovaButton(
            label: variant.name,
            variant: variant,
            icon: Icons.bolt_rounded,
            onPressed: () {},
          ),
          const SizedBox(height: NovaSpacing.sm),
        ],
        NovaButton(label: 'Loading', isLoading: true, onPressed: () {}),
        const SizedBox(height: NovaSpacing.sm),
        const NovaButton(label: 'Disabled', onPressed: null),
        const SizedBox(height: NovaSpacing.sm),
        NovaButton(
          label: 'Small',
          size: NovaButtonSize.small,
          expand: false,
          onPressed: () {},
        ),
      ]),
      const _Section('Text fields', [
        NovaTextField(
          label: 'Email',
          hint: 'you@example.com',
          helper: 'Helper text',
        ),
        SizedBox(height: NovaSpacing.md),
        NovaTextField(label: 'With error', errorText: 'Something is wrong'),
        SizedBox(height: NovaSpacing.md),
        NovaTextField(
          label: 'Password',
          obscure: true,
          initialValue: 'secret123',
        ),
        SizedBox(height: NovaSpacing.md),
        NovaTextField(label: 'Disabled', enabled: false),
      ]),
      _Section('Cards, chips and tags', [
        NovaCard(onTap: () {}, child: const Text('Tappable NovaCard')),
        const SizedBox(height: NovaSpacing.md),
        Wrap(
          spacing: NovaSpacing.sm,
          runSpacing: NovaSpacing.sm,
          children: [
            NovaChip(
              label: 'Selectable',
              icon: Icons.local_fire_department_outlined,
              selected: _chipSelected,
              onSelected: (v) => setState(() => _chipSelected = v),
            ),
            const NovaChip(label: 'Unselected'),
            NovaTag(label: '#flutter', onTap: () {}),
            const NovaTag(label: '#design'),
          ],
        ),
      ]),
      const _Section('Avatars', [
        Wrap(
          spacing: NovaSpacing.md,
          runSpacing: NovaSpacing.md,
          children: [
            NovaAvatar(name: 'Ada Lovelace', size: 32),
            NovaAvatar(name: 'Grace Hopper', isVerified: true),
            NovaAvatar(name: 'سارة أحمد', size: 56),
            NovaAvatar(name: 'nova', size: 72, isVerified: true),
          ],
        ),
      ]),
      _Section('Banners and feedback', [
        const NovaBanner(message: 'Information banner'),
        const SizedBox(height: NovaSpacing.sm),
        const NovaBanner(
          kind: NovaBannerKind.success,
          message: 'Success banner',
        ),
        const SizedBox(height: NovaSpacing.sm),
        NovaBanner(
          kind: NovaBannerKind.warning,
          message: 'Warning banner with action',
          actionLabel: 'Fix',
          onAction: () {},
        ),
        const SizedBox(height: NovaSpacing.sm),
        NovaBanner.failure(context, const OfflineFailure(), onRetry: () {}),
        const SizedBox(height: NovaSpacing.md),
        Wrap(
          spacing: NovaSpacing.sm,
          children: [
            OutlinedButton(
              onPressed: () => NovaSnack.success(context, 'Saved'),
              child: const Text('Snackbar'),
            ),
            OutlinedButton(
              onPressed: () => showNovaConfirmDialog(
                context: context,
                title: 'Delete item?',
                message: 'This cannot be undone.',
                confirmLabel: 'Delete',
                destructive: true,
              ),
              child: const Text('Dialog'),
            ),
            OutlinedButton(
              onPressed: () => showNovaBottomSheet<void>(
                context: context,
                builder: (_) => const Padding(
                  padding: EdgeInsets.all(NovaSpacing.xl),
                  child: Text('Bottom sheet content'),
                ),
              ),
              child: const Text('Bottom sheet'),
            ),
          ],
        ),
      ]),
      const _Section('Loading skeletons', [
        NovaShimmer(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              NovaSkeleton(width: 160, height: 20),
              SizedBox(height: NovaSpacing.sm),
              NovaSkeletonLines(),
              SizedBox(height: NovaSpacing.md),
              NovaSkeletonListTile(),
            ],
          ),
        ),
      ]),
      _Section('States', [
        SizedBox(
          height: 240,
          child: EmptyState(
            icon: Icons.inbox_outlined,
            title: 'Nothing here yet',
            message: 'Explanatory text for an empty list.',
            actionLabel: 'Do something',
            onAction: () {},
          ),
        ),
        SizedBox(
          height: 280,
          child: ErrorState(
            failure: const ServerFailure(
              statusCode: 500,
              requestId: 'req_gallery',
            ),
            onRetry: () {},
          ),
        ),
      ]),
      _Section('Bottom bar', [
        NovaBottomBar(
          selected: _destination,
          inboxBadgeCount: 3,
          onDestinationSelected: (d) => setState(() => _destination = d),
        ),
      ]),
      const _Section('Video thumbnails', [
        SizedBox(
          height: 220,
          child: Row(
            children: [
              Expanded(
                child: VideoThumbnailCard(
                  duration: Duration(minutes: 1, seconds: 5),
                  viewCount: 1234567,
                  caption: 'Portrait cover without an image (placeholder)',
                ),
              ),
              SizedBox(width: NovaSpacing.md),
              Expanded(
                child: VideoThumbnailCard(
                  duration: Duration(seconds: 12),
                  viewCount: 42,
                  aspectRatio: 1,
                ),
              ),
            ],
          ),
        ),
      ]),
      _Section('Full-screen video frame, rail, overlay, progress', [
        Text(
          'Portrait (fills) · landscape (letterboxed)',
          style: text.labelMedium,
        ),
        const SizedBox(height: NovaSpacing.sm),
        SizedBox(
          height: 420,
          child: Row(
            children: [
              Expanded(child: _framePreview(9 / 16)),
              const SizedBox(width: NovaSpacing.md),
              Expanded(child: _framePreview(16 / 9)),
            ],
          ),
        ),
        const SizedBox(height: NovaSpacing.md),
        SizedBox(
          height: 360,
          child: ColoredBox(
            color: Colors.black,
            child: Stack(
              children: [
                PositionedDirectional(
                  start: 0,
                  end: 72,
                  bottom: 0,
                  child: VideoCreatorOverlay(
                    username: 'ada',
                    displayName: 'Ada Lovelace',
                    isVerified: true,
                    isFollowing: _following,
                    onFollowTap: () => setState(() => _following = !_following),
                    caption:
                        'Building the #analytical engine with @babbage — long caption that '
                        'collapses until tapped to show more of the text.',
                    sound: const VideoSoundInfo(
                      title: 'Original sound',
                      artist: 'ada',
                    ),
                  ),
                ),
                PositionedDirectional(
                  end: 4,
                  bottom: 8,
                  child: VideoActionRail(
                    likeCount: _liked ? 1201 : 1200,
                    commentCount: 48,
                    saveCount: _saved ? 10 : 9,
                    shareCount: 3,
                    isLiked: _liked,
                    isSaved: _saved,
                    onLike: () => setState(() => _liked = !_liked),
                    onSave: () => setState(() => _saved = !_saved),
                    onComment: () {},
                    onShare: () {},
                  ),
                ),
              ],
            ),
          ),
        ),
        VideoProgressBar(
          position: _position,
          duration: const Duration(minutes: 1),
          buffered: const Duration(seconds: 40),
          onSeekUpdate: (p) => setState(() => _position = p),
        ),
      ]),
    ];
  }

  Widget _framePreview(double aspectRatio) => FullScreenVideoFrame(
    aspectRatio: aspectRatio,
    video: DecoratedBox(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [Colors.deepPurple.shade400, Colors.orange.shade400],
        ),
      ),
      child: Center(
        child: Text(
          aspectRatio > 1 ? '16:9' : '9:16',
          style: const TextStyle(color: Colors.white, fontSize: 24),
        ),
      ),
    ),
  );
}

class _Section extends StatelessWidget {
  const _Section(this.title, this.children);

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: NovaSpacing.xxl),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          header: true,
          child: Text(
            title,
            style: context.text.titleMedium?.copyWith(
              color: context.colors.primary,
            ),
          ),
        ),
        const SizedBox(height: NovaSpacing.md),
        ...children,
      ],
    ),
  );
}

class _Toggle extends StatelessWidget {
  const _Toggle({
    required this.label,
    required this.value,
    required this.onChanged,
  });

  final String label;
  final bool value;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) => MergeSemantics(
    child: Row(
      children: [
        Text(label),
        Switch(value: value, onChanged: onChanged),
      ],
    ),
  );
}
