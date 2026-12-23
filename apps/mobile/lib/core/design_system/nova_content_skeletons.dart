import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/nova_skeleton.dart';
import 'package:nova_app/core/theme/nova_theme_extension.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';

// Loading placeholders shaped like the content that replaces them. Each one
// shimmers as a whole and announces "Loading…" once.

/// Keeps skeletons dark on black surfaces (video, stories) in light mode too.
class NovaDarkSkeleton extends StatelessWidget {
  /// Creates a shimmering dark placeholder of [child].
  const NovaDarkSkeleton({required this.child, super.key});

  /// Skeleton shapes.
  final Widget child;

  @override
  Widget build(BuildContext context) => Theme(
    data: Theme.of(context).copyWith(extensions: const [NovaTheme.dark]),
    child: NovaShimmer(child: child),
  );
}

/// A feed page: creator, caption and the action rail on black.
class NovaFeedSkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaFeedSkeleton({super.key});

  @override
  Widget build(BuildContext context) => const ColoredBox(
    color: Colors.black,
    child: NovaDarkSkeleton(
      child: Stack(
        fit: StackFit.expand,
        children: [
          PositionedDirectional(
            start: NovaSpacing.lg,
            end: 88,
            bottom: NovaSpacing.xl,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    NovaSkeleton.circle(size: 40),
                    SizedBox(width: NovaSpacing.sm),
                    NovaSkeleton(width: 120),
                  ],
                ),
                SizedBox(height: NovaSpacing.md),
                NovaSkeletonLines(lines: 2),
              ],
            ),
          ),
          PositionedDirectional(
            end: NovaSpacing.md,
            bottom: NovaSpacing.xl,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                _RailAction(),
                _RailAction(),
                _RailAction(),
                _RailAction(),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

class _RailAction extends StatelessWidget {
  const _RailAction();

  @override
  Widget build(BuildContext context) => const Padding(
    padding: EdgeInsets.symmetric(vertical: NovaSpacing.sm),
    child: Column(
      children: [
        NovaSkeleton.circle(size: 32),
        SizedBox(height: NovaSpacing.xs),
        NovaSkeleton(width: 24, height: 10),
      ],
    ),
  );
}

/// A full-screen story: progress segments, author row and the picture.
class NovaStorySkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaStorySkeleton({super.key});

  @override
  Widget build(BuildContext context) => const NovaDarkSkeleton(
    child: SafeArea(
      child: Column(
        children: [
          Padding(
            padding: EdgeInsets.all(NovaSpacing.sm),
            child: Row(
              children: [
                Expanded(child: NovaSkeleton(height: 3)),
                SizedBox(width: NovaSpacing.xs),
                Expanded(child: NovaSkeleton(height: 3)),
                SizedBox(width: NovaSpacing.xs),
                Expanded(child: NovaSkeleton(height: 3)),
              ],
            ),
          ),
          Padding(
            padding: EdgeInsets.symmetric(horizontal: NovaSpacing.sm),
            child: Row(
              children: [
                NovaSkeleton.circle(size: 36),
                SizedBox(width: NovaSpacing.sm),
                NovaSkeleton(width: 140),
              ],
            ),
          ),
          Expanded(
            child: Padding(
              padding: EdgeInsets.symmetric(vertical: NovaSpacing.xxxl),
              child: NovaSkeleton.expand(),
            ),
          ),
        ],
      ),
    ),
  );
}

/// A photo or video on a black screen, while it loads.
class NovaMediaSkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaMediaSkeleton({super.key});

  @override
  Widget build(BuildContext context) => const NovaDarkSkeleton(
    child: Center(
      child: AspectRatio(
        aspectRatio: 9 / 16,
        child: NovaSkeleton.expand(radius: NovaRadii.md),
      ),
    ),
  );
}

/// A conversation: bubbles from both sides, newest at the bottom.
class NovaChatSkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaChatSkeleton({super.key});

  /// (mine, share of the width, height), newest first.
  static const _bubbles = [
    (true, 0.55, 36.0),
    (false, 0.7, 56.0),
    (false, 0.4, 36.0),
    (true, 0.65, 56.0),
    (true, 0.3, 36.0),
    (false, 0.6, 36.0),
  ];

  @override
  Widget build(BuildContext context) => NovaShimmer(
    child: ListView(
      reverse: true,
      physics: const NeverScrollableScrollPhysics(),
      padding: const EdgeInsets.symmetric(vertical: NovaSpacing.sm),
      children: [
        for (final (mine, width, height) in _bubbles)
          Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: NovaSpacing.md,
              vertical: NovaSpacing.xs,
            ),
            child: Align(
              alignment: mine
                  ? AlignmentDirectional.centerEnd
                  : AlignmentDirectional.centerStart,
              child: FractionallySizedBox(
                widthFactor: width,
                child: NovaSkeleton(height: height, radius: NovaRadii.md),
              ),
            ),
          ),
      ],
    ),
  );
}

/// The profile page: cover, avatar, name, counters, button, tabs and videos.
class NovaProfileSkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaProfileSkeleton({super.key});

  @override
  Widget build(BuildContext context) => NovaShimmer(
    child: SingleChildScrollView(
      physics: const NeverScrollableScrollPhysics(),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // Same geometry as ProfileHeader, whose avatar overlaps the cover.
          SizedBox(
            height: 198,
            child: Stack(
              children: [
                Positioned(
                  left: 0,
                  right: 0,
                  top: 0,
                  height: 150,
                  child: ClipPath(
                    clipper: _AvatarCutout(Directionality.of(context)),
                    child: const NovaSkeleton.expand(),
                  ),
                ),
                const PositionedDirectional(
                  start: NovaSpacing.lg + 4,
                  top: 98,
                  child: NovaSkeleton.circle(size: 88),
                ),
              ],
            ),
          ),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: NovaSpacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                NovaSkeleton(width: 180, height: 22),
                SizedBox(height: NovaSpacing.sm),
                NovaSkeleton(width: 110),
                SizedBox(height: NovaSpacing.lg),
                Row(
                  children: [
                    Expanded(child: _Stat()),
                    Expanded(child: _Stat()),
                    Expanded(child: _Stat()),
                    Expanded(child: _Stat()),
                  ],
                ),
                SizedBox(height: NovaSpacing.lg),
                NovaSkeletonLines(lines: 2),
                SizedBox(height: NovaSpacing.lg),
                NovaSkeleton(
                  width: double.infinity,
                  height: NovaSizes.buttonHeight,
                  radius: NovaRadii.sm,
                ),
                SizedBox(height: NovaSpacing.xl),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceAround,
                  children: [
                    NovaSkeleton(width: 56),
                    NovaSkeleton(width: 56),
                    NovaSkeleton(width: 56),
                    NovaSkeleton(width: 56),
                  ],
                ),
                SizedBox(height: NovaSpacing.lg),
              ],
            ),
          ),
          const Padding(
            padding: EdgeInsets.symmetric(horizontal: NovaSpacing.sm),
            child: Row(
              children: [
                Expanded(child: _Tile()),
                SizedBox(width: NovaSpacing.sm),
                Expanded(child: _Tile()),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

class _Stat extends StatelessWidget {
  const _Stat();

  @override
  Widget build(BuildContext context) => const Column(
    children: [
      NovaSkeleton(width: 32, height: 18),
      SizedBox(height: NovaSpacing.xs),
      NovaSkeleton(width: 56, height: 10),
    ],
  );
}

class _Tile extends StatelessWidget {
  const _Tile();

  @override
  Widget build(BuildContext context) => const AspectRatio(
    aspectRatio: 3 / 4,
    child: NovaSkeleton.expand(radius: NovaRadii.md),
  );
}

/// Cuts the avatar (and its ring) out of the cover placeholder.
class _AvatarCutout extends CustomClipper<Path> {
  const _AvatarCutout(this.textDirection);

  final TextDirection textDirection;

  @override
  Path getClip(Size size) {
    const inset = NovaSpacing.lg + 48;
    final x = textDirection == TextDirection.rtl ? size.width - inset : inset;
    return Path.combine(
      PathOperation.difference,
      Path()..addRect(Offset.zero & size),
      Path()..addOval(Rect.fromCircle(center: Offset(x, 142), radius: 48)),
    );
  }

  @override
  bool shouldReclip(_AvatarCutout oldClipper) =>
      oldClipper.textDirection != textDirection;
}

/// Rows with a thumbnail and two lines (drafts, per-video statistics).
class NovaMediaRowsSkeleton extends StatelessWidget {
  /// Creates [rows] placeholder rows.
  const NovaMediaRowsSkeleton({
    super.key,
    this.rows = 6,
    this.padding = const EdgeInsets.symmetric(horizontal: NovaSpacing.lg),
  });

  /// Number of rows.
  final int rows;

  /// Space at the sides of each row.
  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context) => NovaShimmer(
    child: SingleChildScrollView(
      physics: const NeverScrollableScrollPhysics(),
      child: Column(
        children: [
          for (var i = 0; i < rows; i++)
            Padding(
              padding: padding.add(
                const EdgeInsets.symmetric(vertical: NovaSpacing.sm),
              ),
              child: const Row(
                children: [
                  NovaSkeleton(width: 48, height: 64),
                  SizedBox(width: NovaSpacing.lg),
                  Expanded(child: NovaSkeletonLines(lines: 2)),
                ],
              ),
            ),
        ],
      ),
    ),
  );
}

/// A form: labelled fields and the main button.
class NovaFormSkeleton extends StatelessWidget {
  /// Creates a form placeholder with [fields] inputs.
  const NovaFormSkeleton({super.key, this.fields = 4});

  /// Number of inputs.
  final int fields;

  @override
  Widget build(BuildContext context) => NovaShimmer(
    child: SingleChildScrollView(
      physics: const NeverScrollableScrollPhysics(),
      padding: const EdgeInsets.all(NovaSpacing.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var i = 0; i < fields; i++) ...const [
            NovaSkeleton(width: 96, height: 12),
            SizedBox(height: NovaSpacing.sm),
            NovaSkeleton(
              width: double.infinity,
              height: 56,
              radius: NovaRadii.sm,
            ),
            SizedBox(height: NovaSpacing.lg),
          ],
          const NovaSkeleton(
            width: double.infinity,
            height: NovaSizes.buttonHeight,
            radius: NovaRadii.sm,
          ),
        ],
      ),
    ),
  );
}

/// A detail page: picture gallery, title, description and tags.
class NovaDetailSkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaDetailSkeleton({super.key});

  @override
  Widget build(BuildContext context) => const NovaShimmer(
    child: SingleChildScrollView(
      physics: NeverScrollableScrollPhysics(),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AspectRatio(aspectRatio: 16 / 10, child: NovaSkeleton.expand()),
          Padding(
            padding: EdgeInsets.all(NovaSpacing.lg),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                NovaSkeleton(width: 220, height: 22),
                SizedBox(height: NovaSpacing.lg),
                NovaSkeletonLines(lines: 4),
                SizedBox(height: NovaSpacing.lg),
                Row(
                  children: [
                    NovaSkeleton(width: 72, height: 32, radius: NovaRadii.full),
                    SizedBox(width: NovaSpacing.sm),
                    NovaSkeleton(width: 96, height: 32, radius: NovaRadii.full),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    ),
  );
}

/// Statistic cards and the chart below them.
class NovaStatsSkeleton extends StatelessWidget {
  /// Creates the placeholder.
  const NovaStatsSkeleton({super.key});

  @override
  Widget build(BuildContext context) => NovaShimmer(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Wrap(
          spacing: NovaSpacing.md,
          runSpacing: NovaSpacing.md,
          children: List.generate(
            6,
            (_) => const NovaSkeleton(
              width: 104,
              height: 72,
              radius: NovaRadii.md,
            ),
          ),
        ),
        const SizedBox(height: NovaSpacing.lg),
        const NovaSkeleton(width: 140),
        const SizedBox(height: NovaSpacing.sm),
        const NovaSkeleton(
          width: double.infinity,
          height: 160,
          radius: NovaRadii.md,
        ),
      ],
    ),
  );
}
