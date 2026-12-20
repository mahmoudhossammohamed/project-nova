import 'package:freezed_annotation/freezed_annotation.dart';

part 'profile_fields.freezed.dart';
part 'profile_fields.g.dart';

/// A link to an external profile (`{ platform, url }`).
@freezed
abstract class SocialLink with _$SocialLink {
  /// Creates a link.
  const factory SocialLink({required String platform, required String url}) =
      _SocialLink;

  /// Decodes the API JSON.
  factory SocialLink.fromJson(Map<String, dynamic> json) =>
      _$SocialLinkFromJson(json);
}

/// Editable profile data (`ProfileFields` in the API contract §2).
@freezed
abstract class ProfileFields with _$ProfileFields {
  /// Creates profile fields.
  const factory ProfileFields({
    required String displayName,
    String? bio,
    String? avatarUrl,
    String? coverUrl,
    String? location,
    String? website,
    String? professionalTitle,
    @Default(<SocialLink>[]) List<SocialLink> socialLinks,
    @Default(<String>[]) List<String> skills,
    @Default(<String>[]) List<String> interests,
  }) = _ProfileFields;

  /// Decodes the API JSON.
  factory ProfileFields.fromJson(Map<String, dynamic> json) =>
      _$ProfileFieldsFromJson(json);
}
