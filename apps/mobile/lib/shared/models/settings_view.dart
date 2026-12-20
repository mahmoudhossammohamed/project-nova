import 'package:freezed_annotation/freezed_annotation.dart';

part 'settings_view.freezed.dart';
part 'settings_view.g.dart';

/// Server-side user settings (`SettingsView`, contract §2 / `GET /me/settings`).
///
/// Every field has the same default as the database so a partial payload
/// still decodes.
@freezed
abstract class SettingsView with _$SettingsView {
  /// Creates settings.
  const factory SettingsView({
    @Default('en') String language,
    @Default('system') String theme,
    @Default('EVERYONE') String whoCanMessage,
    @Default(true) bool showActivityStatus,
    @Default(true) bool allowDownloads,
    @Default(false) bool showLikedVideos,
    @Default(false) bool discoverableByEmail,
    @Default(<String, dynamic>{}) Map<String, dynamic> notificationPrefs,
    @Default(false) bool dataSaver,
    @Default(true) bool autoplayOnCellular,
    @Default(true) bool analyticsOptIn,
  }) = _SettingsView;

  /// Decodes the API JSON.
  factory SettingsView.fromJson(Map<String, dynamic> json) =>
      _$SettingsViewFromJson(json);
}
