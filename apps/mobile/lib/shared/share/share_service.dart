import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:nova_app/core/network/api_client.dart';
import 'package:nova_app/core/network/network_providers.dart';
import 'package:share_plus/share_plus.dart';

/// What is being shared.
enum ShareKind {
  /// A profile (`/share/user/:username`).
  user('user'),

  /// A video (`/share/video/:id`).
  video('video'),

  /// A project (`/share/project/:id`).
  project('project');

  const ShareKind(this.path);

  /// Path segment below `/share/`.
  final String path;
}

/// `GET /share/*` payload (contract §3.10).
class ShareMetadata {
  /// Creates metadata.
  const ShareMetadata({
    required this.url,
    this.deepLink,
    this.title,
    this.description,
    this.imageUrl,
  });

  /// Decodes the API JSON.
  factory ShareMetadata.fromJson(Json json) => ShareMetadata(
    url: json['url'] as String,
    deepLink: json['deepLink'] as String?,
    title: json['title'] as String?,
    description: json['description'] as String?,
    imageUrl: json['imageUrl'] as String?,
  );

  /// Public https URL.
  final String url;

  /// Custom-scheme link.
  final String? deepLink;

  /// Preview title.
  final String? title;

  /// Preview description.
  final String? description;

  /// Preview image.
  final String? imageUrl;
}

/// Opens the platform share sheet. Replaced by a fake in tests.
abstract interface class SharePresenter {
  /// Shows the sheet for [text] (and optional [subject]).
  Future<void> share(String text, {String? subject});
}

/// `share_plus` implementation.
class PluginSharePresenter implements SharePresenter {
  /// Creates the presenter.
  const PluginSharePresenter();

  @override
  Future<void> share(String text, {String? subject}) async {
    await SharePlus.instance.share(ShareParams(text: text, subject: subject));
  }
}

/// Fetches the share URL from the API and opens the share sheet.
class ShareService {
  /// Creates the service.
  ShareService(this._api, this._presenter);

  final ApiClient _api;
  final SharePresenter _presenter;

  /// `GET /share/{kind}/{id}` (id = username for users).
  Future<ShareMetadata> metadata(ShareKind kind, String id) async => parseJson(
    await _api.get('/share/${kind.path}/${Uri.encodeComponent(id)}'),
    ShareMetadata.fromJson,
  );

  /// Shares [id]; throws `AppFailure` when the URL cannot be fetched.
  Future<void> share(ShareKind kind, String id) async {
    final meta = await metadata(kind, id);
    await _presenter.share(meta.url, subject: meta.title);
  }
}

/// Share sheet presenter (override in tests).
final sharePresenterProvider = Provider<SharePresenter>(
  (ref) => const PluginSharePresenter(),
);

/// Share service.
final shareServiceProvider = Provider<ShareService>(
  (ref) => ShareService(
    ref.watch(apiClientProvider),
    ref.watch(sharePresenterProvider),
  ),
);
