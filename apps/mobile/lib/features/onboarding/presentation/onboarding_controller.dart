import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/storage/app_preferences.dart';

/// Whether the first-run onboarding was completed or skipped. The router
/// listens to it, so calling [complete] is all a screen has to do.
class OnboardingSeenNotifier extends Notifier<bool> {
  @override
  bool build() => ref.watch(appPreferencesProvider).onboardingSeen;

  /// Marks onboarding as seen (persisted) and lets the router continue.
  Future<void> complete() async {
    state = true;
    await ref.read(appPreferencesProvider).setOnboardingSeen();
  }
}

/// See [OnboardingSeenNotifier].
final onboardingSeenProvider = NotifierProvider<OnboardingSeenNotifier, bool>(
  OnboardingSeenNotifier.new,
);
