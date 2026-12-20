import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:nova_app/shared/models/project_models.dart';

/// Result of a project like toggle.
class ProjectLikeResult {
  /// Creates a result.
  const ProjectLikeResult({required this.liked, required this.likesCount});

  /// Server state after the call.
  final bool liked;

  /// Server counter after the call.
  final int likesCount;
}

/// Projects and portfolio links (API contract §3.3).
class ProjectsRepository {
  /// Creates the repository.
  ProjectsRepository(this._api);

  final ApiClient _api;

  /// `GET /projects/:id`.
  Future<ProjectView> project(String id) async =>
      parseJson(await _api.get('/projects/$id'), ProjectView.fromJson);

  /// `POST /me/projects`.
  Future<ProjectView> create(Map<String, Object?> body) async => parseJson(
    await _api.post('/me/projects', data: body),
    ProjectView.fromJson,
  );

  /// `PATCH /projects/:id` – partial update.
  Future<ProjectView> update(String id, Map<String, Object?> body) async =>
      parseJson(
        await _api.patch('/projects/$id', data: body),
        ProjectView.fromJson,
      );

  /// `DELETE /projects/:id`.
  Future<void> delete(String id) async {
    await _api.delete('/projects/$id');
  }

  /// Likes or unlikes a project.
  Future<ProjectLikeResult> setLiked(String id, {required bool liked}) async {
    final json = asJsonObject(
      liked
          ? await _api.post('/projects/$id/like')
          : await _api.delete('/projects/$id/like'),
    );
    return ProjectLikeResult(
      liked: json['liked'] as bool? ?? liked,
      likesCount: (json['likesCount'] as num?)?.toInt() ?? 0,
    );
  }

  /// `POST /projects/:id/report`.
  Future<void> report(
    String id, {
    required String reason,
    String? details,
  }) async {
    await _api.post(
      '/projects/$id/report',
      data: {
        'reason': reason,
        if (details != null && details.trim().isNotEmpty)
          'details': details.trim(),
      },
    );
  }

  /// `GET /me/portfolio-links`.
  Future<List<PortfolioLink>> links() async {
    final body = await _api.get('/me/portfolio-links');
    final list = body is List<Object?>
        ? body
        : (asJsonObject(body)['items'] ?? asJsonObject(body)['links'])
                  as List<Object?>? ??
              const [];
    return [for (final e in list) PortfolioLink.fromJson(asJsonObject(e))];
  }

  /// `POST /me/portfolio-links`.
  Future<PortfolioLink> addLink(Map<String, Object?> body) async => parseJson(
    await _api.post('/me/portfolio-links', data: body),
    PortfolioLink.fromJson,
  );

  /// `PATCH /me/portfolio-links/:id`.
  Future<PortfolioLink> updateLink(
    String id,
    Map<String, Object?> body,
  ) async => parseJson(
    await _api.patch('/me/portfolio-links/$id', data: body),
    PortfolioLink.fromJson,
  );

  /// `DELETE /me/portfolio-links/:id`.
  Future<void> deleteLink(String id) async {
    await _api.delete('/me/portfolio-links/$id');
  }
}

/// The projects repository (override in tests).
final projectsRepositoryProvider = Provider<ProjectsRepository>(
  (ref) => ProjectsRepository(ref.watch(apiClientProvider)),
);
