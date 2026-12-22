import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/theme/nova_colors.dart';

/// Brand-specific colours that do not exist in Material's [ColorScheme].
/// Read with `context.nova`.
@immutable
class NovaTheme extends ThemeExtension<NovaTheme> {
  /// Creates the extension.
  const NovaTheme({
    required this.brandGradient,
    required this.success,
    required this.onSuccess,
    required this.warning,
    required this.onWarning,
    required this.like,
    required this.verified,
    required this.videoScrim,
    required this.onVideo,
    required this.skeletonBase,
    required this.skeletonHighlight,
  });

  /// Light-mode values.
  static const NovaTheme light = NovaTheme(
    brandGradient: LinearGradient(
      begin: AlignmentDirectional.topStart,
      end: AlignmentDirectional.bottomEnd,
      colors: [NovaPalette.indigo, NovaPalette.violet],
    ),
    success: Color(0xFF1B6E3A),
    onSuccess: Color(0xFFFFFFFF),
    warning: Color(0xFF8A5A00),
    onWarning: Color(0xFFFFFFFF),
    like: Color(0xFFD61F4E),
    verified: Color(0xFF1F6FEB),
    videoScrim: Color(0xB3000000),
    onVideo: Color(0xFFFFFFFF),
    skeletonBase: Color(0xFFE4E0EC),
    skeletonHighlight: Color(0xFFF6F2FD),
  );

  /// Dark-mode values.
  static const NovaTheme dark = NovaTheme(
    brandGradient: LinearGradient(
      begin: AlignmentDirectional.topStart,
      end: AlignmentDirectional.bottomEnd,
      colors: [Color(0xFF5B45E0), Color(0xFF8E45E0)],
    ),
    success: Color(0xFF7DDC9A),
    onSuccess: Color(0xFF00391A),
    warning: Color(0xFFF2C06B),
    onWarning: Color(0xFF3F2A00),
    like: Color(0xFFFF6B8E),
    verified: Color(0xFF6CA8FF),
    videoScrim: Color(0xB3000000),
    onVideo: Color(0xFFFFFFFF),
    skeletonBase: Color(0xFF29272F),
    skeletonHighlight: Color(0xFF3A3842),
  );

  /// Indigo → violet brand gradient (hero surfaces, the Create button, logo).
  final Gradient brandGradient;

  /// Positive state colour and its foreground.
  final Color success;

  /// Foreground on [success].
  final Color onSuccess;

  /// Caution colour and its foreground.
  final Color warning;

  /// Foreground on [warning].
  final Color onWarning;

  /// Active "like" heart.
  final Color like;

  /// Verified-account badge.
  final Color verified;

  /// Dark scrim behind text drawn over video (identical in both modes – video
  /// is always dark).
  final Color videoScrim;

  /// Foreground for UI drawn over video.
  final Color onVideo;

  /// Skeleton loader base colour.
  final Color skeletonBase;

  /// Skeleton loader shimmer highlight.
  final Color skeletonHighlight;

  @override
  NovaTheme copyWith({
    Gradient? brandGradient,
    Color? success,
    Color? onSuccess,
    Color? warning,
    Color? onWarning,
    Color? like,
    Color? verified,
    Color? videoScrim,
    Color? onVideo,
    Color? skeletonBase,
    Color? skeletonHighlight,
  }) => NovaTheme(
    brandGradient: brandGradient ?? this.brandGradient,
    success: success ?? this.success,
    onSuccess: onSuccess ?? this.onSuccess,
    warning: warning ?? this.warning,
    onWarning: onWarning ?? this.onWarning,
    like: like ?? this.like,
    verified: verified ?? this.verified,
    videoScrim: videoScrim ?? this.videoScrim,
    onVideo: onVideo ?? this.onVideo,
    skeletonBase: skeletonBase ?? this.skeletonBase,
    skeletonHighlight: skeletonHighlight ?? this.skeletonHighlight,
  );

  @override
  NovaTheme lerp(ThemeExtension<NovaTheme>? other, double t) {
    if (other is! NovaTheme) return this;
    return NovaTheme(
      brandGradient: Gradient.lerp(brandGradient, other.brandGradient, t)!,
      success: Color.lerp(success, other.success, t)!,
      onSuccess: Color.lerp(onSuccess, other.onSuccess, t)!,
      warning: Color.lerp(warning, other.warning, t)!,
      onWarning: Color.lerp(onWarning, other.onWarning, t)!,
      like: Color.lerp(like, other.like, t)!,
      verified: Color.lerp(verified, other.verified, t)!,
      videoScrim: Color.lerp(videoScrim, other.videoScrim, t)!,
      onVideo: Color.lerp(onVideo, other.onVideo, t)!,
      skeletonBase: Color.lerp(skeletonBase, other.skeletonBase, t)!,
      skeletonHighlight: Color.lerp(
        skeletonHighlight,
        other.skeletonHighlight,
        t,
      )!,
    );
  }
}
