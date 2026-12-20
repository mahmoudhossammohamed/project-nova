import 'package:freezed_annotation/freezed_annotation.dart';

part 'runtime_config.freezed.dart';
part 'runtime_config.g.dart';

/// Server-controlled feature switches (`features` in `GET /config`).
@freezed
abstract class FeatureFlags with _$FeatureFlags {
  /// Creates flags; the defaults are the safe fallback when the config could
  /// not be loaded (optional modules off, sign-up on).
  const factory FeatureFlags({
    @Default(false) bool stories,
    @Default(false) bool verification,
    @Default(true) bool registration,
  }) = _FeatureFlags;

  /// Decodes the API JSON.
  factory FeatureFlags.fromJson(Map<String, dynamic> json) =>
      _$FeatureFlagsFromJson(json);
}

/// Upload limits (`limits` in `GET /config`); defaults match the API's.
@freezed
abstract class RuntimeLimits with _$RuntimeLimits {
  /// Creates limits.
  const factory RuntimeLimits({
    @Default(180) int maxVideoSeconds,
    @Default(300) int maxVideoMb,
    @Default(10) int maxImageMb,
  }) = _RuntimeLimits;

  /// Decodes the API JSON (unknown keys are ignored).
  factory RuntimeLimits.fromJson(Map<String, dynamic> json) =>
      _$RuntimeLimitsFromJson(json);
}

/// Public runtime configuration (`GET /config`, no auth). `const
/// RuntimeConfig()` is the safe fallback when the endpoint is unreachable.
@freezed
abstract class RuntimeConfig with _$RuntimeConfig {
  /// Creates a config.
  const factory RuntimeConfig({
    String? appName,
    @Default(FeatureFlags()) FeatureFlags features,
    @Default(RuntimeLimits()) RuntimeLimits limits,
    String? minAppVersion,
  }) = _RuntimeConfig;

  /// Decodes the API JSON.
  factory RuntimeConfig.fromJson(Map<String, dynamic> json) =>
      _$RuntimeConfigFromJson(json);
}
