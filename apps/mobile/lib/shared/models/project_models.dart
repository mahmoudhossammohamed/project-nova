import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:nova_app/shared/models/user_summary.dart';
import 'package:nova_app/shared/models/video_view.dart';

part 'project_models.freezed.dart';
part 'project_models.g.dart';

/// One gallery image of a project.
@freezed
abstract class ProjectImage with _$ProjectImage {
  /// Creates an image.
  const factory ProjectImage({
    required String id,
    required String url,
    String? caption,
  }) = _ProjectImage;

  /// Decodes the API JSON.
  factory ProjectImage.fromJson(Map<String, dynamic> json) =>
      _$ProjectImageFromJson(json);
}

/// Viewer flags of a project.
@freezed
abstract class ProjectViewerState with _$ProjectViewerState {
  /// Creates the flags.
  const factory ProjectViewerState({
    @Default(false) bool liked,
    @Default(false) bool isOwner,
  }) = _ProjectViewerState;

  /// Decodes the API JSON.
  factory ProjectViewerState.fromJson(Map<String, dynamic> json) =>
      _$ProjectViewerStateFromJson(json);
}

/// A portfolio project (`ProjectView`, API contract §2).
@freezed
abstract class ProjectView with _$ProjectView {
  /// Creates a project.
  const factory ProjectView({
    required String id,
    required UserSummary owner,
    required String name,
    String? description,
    @Default(<String>[]) List<String> skills,
    String? externalUrl,
    DateTime? completedAt,
    @Default('PUBLIC') String visibility,
    @Default(false) bool isFeatured,
    @Default(<ProjectImage>[]) List<ProjectImage> images,
    @Default(<VideoView>[]) List<VideoView> videos,
    @Default(0) int likesCount,
    @Default(ProjectViewerState()) ProjectViewerState viewer,
    DateTime? createdAt,
  }) = _ProjectView;

  const ProjectView._();

  /// Decodes the API JSON.
  factory ProjectView.fromJson(Map<String, dynamic> json) =>
      _$ProjectViewFromJson(json);

  /// First image, used as the cover in lists.
  String? get coverUrl => images.isEmpty ? null : images.first.url;
}

/// A link in the portfolio (`PortfolioLink`).
@freezed
abstract class PortfolioLink with _$PortfolioLink {
  /// Creates a link.
  const factory PortfolioLink({
    required String id,
    required String title,
    required String url,
    String? kind,
  }) = _PortfolioLink;

  /// Decodes the API JSON.
  factory PortfolioLink.fromJson(Map<String, dynamic> json) =>
      _$PortfolioLinkFromJson(json);
}

/// `GET /users/:id/portfolio`.
@freezed
abstract class PortfolioView with _$PortfolioView {
  /// Creates the portfolio.
  const factory PortfolioView({
    @Default(<PortfolioLink>[]) List<PortfolioLink> links,
    @Default(<ProjectView>[]) List<ProjectView> featuredProjects,
  }) = _PortfolioView;

  /// Decodes the API JSON.
  factory PortfolioView.fromJson(Map<String, dynamic> json) =>
      _$PortfolioViewFromJson(json);
}
