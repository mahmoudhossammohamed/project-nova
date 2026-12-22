import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:nova_app/core/theme/app_theme.dart';
import 'package:nova_app/core/theme/nova_tokens.dart';
import 'package:nova_app/features/onboarding/presentation/onboarding_controller.dart';

/// Three-page, skippable introduction shown once on first launch. Finishing
/// or skipping marks it as seen; the router then continues to the login.
class OnboardingScreen extends ConsumerStatefulWidget {
  /// Creates the screen.
  const OnboardingScreen({super.key});

  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen> {
  final PageController _controller = PageController();
  int _index = 0;

  static const _icons = [
    Icons.play_circle_rounded,
    Icons.auto_awesome_rounded,
    Icons.forum_rounded,
  ];

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _finish() => ref.read(onboardingSeenProvider.notifier).complete();

  void _next() {
    if (_index >= _icons.length - 1) {
      _finish();
      return;
    }
    final next = _index + 1;
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.jumpToPage(next);
    } else {
      _controller.animateToPage(
        next,
        duration: NovaMotion.slow,
        curve: NovaMotion.standard,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final titles = [
      l10n.onboardingPage1Title,
      l10n.onboardingPage2Title,
      l10n.onboardingPage3Title,
    ];
    final bodies = [
      l10n.onboardingPage1Body,
      l10n.onboardingPage2Body,
      l10n.onboardingPage3Body,
    ];
    final isLast = _index == _icons.length - 1;

    return Material(
      color: context.colors.surface,
      child: OfflineBannerScope(
        child: Scaffold(
          body: SafeArea(
            child: MaxContentWidth(
              maxWidth: NovaSizes.maxFormWidth,
              child: Column(
                children: [
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: Padding(
                      padding: const EdgeInsetsDirectional.only(
                        end: NovaSpacing.sm,
                        top: NovaSpacing.sm,
                      ),
                      child: Visibility(
                        visible: !isLast,
                        maintainSize: true,
                        maintainAnimation: true,
                        maintainState: true,
                        child: TextButton(
                          onPressed: _finish,
                          child: Text(l10n.commonSkip),
                        ),
                      ),
                    ),
                  ),
                  Expanded(
                    child: PageView.builder(
                      controller: _controller,
                      itemCount: _icons.length,
                      onPageChanged: (i) => setState(() => _index = i),
                      itemBuilder: (context, i) => _OnboardingPage(
                        icon: _icons[i],
                        title: titles[i],
                        body: bodies[i],
                      ),
                    ),
                  ),
                  Semantics(
                    label: l10n.onboardingPageSemantics(
                      _index + 1,
                      _icons.length,
                    ),
                    excludeSemantics: true,
                    child: _PageDots(count: _icons.length, index: _index),
                  ),
                  Padding(
                    padding: const EdgeInsets.all(NovaSpacing.xxl),
                    child: NovaButton(
                      label: isLast
                          ? l10n.onboardingGetStarted
                          : l10n.commonNext,
                      onPressed: _next,
                    ),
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

class _OnboardingPage extends StatelessWidget {
  const _OnboardingPage({
    required this.icon,
    required this.title,
    required this.body,
  });

  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    padding: const EdgeInsets.symmetric(horizontal: NovaSpacing.xxl),
    child: Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const SizedBox(height: NovaSpacing.xxl),
        ExcludeSemantics(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: context.nova.brandGradient,
              borderRadius: BorderRadius.circular(NovaRadii.xl * 1.6),
              boxShadow: [
                BoxShadow(
                  color: context.colors.primary.withValues(alpha: 0.3),
                  blurRadius: 40,
                  offset: const Offset(0, 16),
                ),
              ],
            ),
            child: SizedBox.square(
              dimension: 168,
              child: Icon(icon, size: 84, color: Colors.white),
            ),
          ),
        ),
        const SizedBox(height: NovaSpacing.huge),
        Semantics(
          header: true,
          child: Text(
            title,
            textAlign: TextAlign.center,
            style: context.text.headlineMedium,
          ),
        ),
        const SizedBox(height: NovaSpacing.md),
        Text(
          body,
          textAlign: TextAlign.center,
          style: context.text.bodyLarge?.copyWith(
            color: context.colors.onSurfaceVariant,
          ),
        ),
      ],
    ),
  );
}

class _PageDots extends StatelessWidget {
  const _PageDots({required this.count, required this.index});

  final int count;
  final int index;

  @override
  Widget build(BuildContext context) {
    final scheme = context.colors;
    return Row(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        for (var i = 0; i < count; i++)
          AnimatedContainer(
            duration: NovaMotion.normal,
            margin: const EdgeInsets.symmetric(horizontal: NovaSpacing.xs),
            width: i == index ? 24 : 8,
            height: 8,
            decoration: BoxDecoration(
              color: i == index ? scheme.primary : scheme.outlineVariant,
              borderRadius: BorderRadius.circular(NovaRadii.full),
            ),
          ),
      ],
    );
  }
}
