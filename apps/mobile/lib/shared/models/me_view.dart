import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/profile_fields.dart';
import 'package:nova_app/shared/models/settings_view.dart';

part 'me_view.freezed.dart';
part 'me_view.g.dart';

/// Account role (`UserRole` in the Prisma schema).
@JsonEnum(alwaysCreate: true)
enum UserRole {
  @JsonValue('USER')
  user,
  @JsonValue('MODERATOR')
  moderator,
  @JsonValue('ADMIN')
  admin,
  @JsonValue('SUPER_ADMIN')
  superAdmin,
  @JsonValue('SUPPORT')
  support,
}

/// Account status (`UserStatus` in the Prisma schema).
@JsonEnum(alwaysCreate: true)
enum UserStatus {
  @JsonValue('ACTIVE')
  active,
  @JsonValue('SUSPENDED')
  suspended,
  @JsonValue('BANNED')
  banned,
  @JsonValue('PENDING_DELETION')
  pendingDeletion,
  @JsonValue('DELETED')
  deleted,

  /// Signed in but read-only until the e-mail address is confirmed (only when
  /// the server requires verified e-mails); writes answer
  /// `403 ACCOUNT_PENDING_VERIFICATION`.
  @JsonValue('PENDING_VERIFICATION')
  pendingVerification,

  /// Staff-imposed read-only mode; writes answer `403 ACCOUNT_RESTRICTED`.
  /// The user can still read, appeal and sign out.
  @JsonValue('RESTRICTED')
  restricted,
}

/// Kind of account (`AccountType` in the Prisma schema); `CREATOR` and
/// `BUSINESS` are granted by an approved verification.
@JsonEnum(alwaysCreate: true)
enum AccountType {
  @JsonValue('PERSONAL')
  personal,
  @JsonValue('CREATOR')
  creator,
  @JsonValue('BUSINESS')
  business,
}

/// Aggregate counters shown on the own profile.
@freezed
abstract class MeCounts with _$MeCounts {
  /// Creates counters; all default to 0.
  const factory MeCounts({
    @Default(0) int followers,
    @Default(0) int following,
    @Default(0) int videos,
    @Default(0) int likesReceived,
  }) = _MeCounts;

  /// Decodes the API JSON.
  factory MeCounts.fromJson(Map<String, dynamic> json) =>
      _$MeCountsFromJson(json);
}

/// The signed-in user's private view (`GET /me`, `AuthResponse.user`).
@freezed
abstract class MeView with _$MeView {
  /// Creates the view.
  const factory MeView({
    required String id,
    required String email,
    required String username,
    required ProfileFields profile,
    @JsonKey(unknownEnumValue: UserRole.user)
    @Default(UserRole.user)
    UserRole role,
    @JsonKey(unknownEnumValue: UserStatus.active)
    @Default(UserStatus.active)
    UserStatus status,
    @Default(false) bool emailVerified,
    @Default(false) bool phoneVerified,

    /// Masked verified phone number (e.g. `+20******67`), if any.
    String? phoneMasked,
    @Default(false) bool mfaEnabled,
    @JsonKey(unknownEnumValue: AccountType.personal)
    @Default(AccountType.personal)
    AccountType accountType,
    @Default(false) bool isPrivate,
    @Default(false) bool isVerified,
    @Default(SettingsView()) SettingsView settings,
    DateTime? deletionScheduledAt,
    @Default(MeCounts()) MeCounts counts,
    DateTime? createdAt,
  }) = _MeView;

  const MeView._();

  /// Decodes the API JSON.
  factory MeView.fromJson(Map<String, dynamic> json) => _$MeViewFromJson(json);

  /// Name to show in the UI (display name, falling back to the username).
  String get name =>
      profile.displayName.trim().isEmpty ? username : profile.displayName;

  /// Suspended/banned accounts may only reach account/status screens.
  bool get isRestricted =>
      status == UserStatus.suspended || status == UserStatus.banned;

  /// Signed in but read-only until the e-mail address is confirmed.
  bool get isPendingVerification => status == UserStatus.pendingVerification;

  /// Staff-imposed read-only mode: browsing works, writes are rejected.
  bool get isReadOnlyRestricted => status == UserStatus.restricted;
}
