import 'package:material_ui/material_ui.dart';
import 'package:nova_app/core/design_system/design_system.dart';
import 'package:nova_app/core/l10n/l10n.dart';
import 'package:video_player/video_player.dart';

/// Full-screen viewer for a private chat image or video (signed URLs).
class MediaViewerScreen extends StatefulWidget {
  /// Creates the viewer.
  const MediaViewerScreen({
    required this.url,
    required this.isVideo,
    super.key,
  });

  /// Signed media URL.
  final String url;

  /// Plays with `video_player` instead of showing an image.
  final bool isVideo;

  /// Opens the viewer on the root navigator.
  static Future<void> open(
    BuildContext context, {
    required String url,
    required bool isVideo,
  }) => Navigator.of(context, rootNavigator: true).push<void>(
    MaterialPageRoute(
      builder: (_) => MediaViewerScreen(url: url, isVideo: isVideo),
      fullscreenDialog: true,
    ),
  );

  @override
  State<MediaViewerScreen> createState() => _MediaViewerScreenState();
}

class _MediaViewerScreenState extends State<MediaViewerScreen> {
  VideoPlayerController? _controller;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    if (widget.isVideo) {
      final controller = VideoPlayerController.networkUrl(
        Uri.parse(widget.url),
      );
      _controller = controller;
      controller
          .initialize()
          .then((_) {
            if (!mounted) return;
            setState(() {});
            controller.play();
          })
          .catchError((Object _) {
            if (mounted) setState(() => _failed = true);
          });
    }
  }

  @override
  void dispose() {
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = _controller;
    final Widget body;
    if (_failed) {
      body = Center(
        child: Text(
          context.l10n.chatMediaUnavailable,
          style: const TextStyle(color: Colors.white),
        ),
      );
    } else if (widget.isVideo) {
      body = controller != null && controller.value.isInitialized
          ? GestureDetector(
              onTap: () => setState(
                () => controller.value.isPlaying
                    ? controller.pause()
                    : controller.play(),
              ),
              child: Center(
                child: AspectRatio(
                  aspectRatio: controller.value.aspectRatio,
                  child: Stack(
                    alignment: Alignment.bottomCenter,
                    children: [
                      VideoPlayer(controller),
                      VideoProgressIndicator(controller, allowScrubbing: true),
                    ],
                  ),
                ),
              ),
            )
          : const Center(child: CircularProgressIndicator());
    } else {
      body = InteractiveViewer(
        maxScale: 5,
        child: Center(
          child: NovaNetworkImage(
            url: widget.url,
            fit: BoxFit.contain,
            fullResolution: true,
          ),
        ),
      );
    }
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        leading: IconButton(
          tooltip: MaterialLocalizations.of(context).closeButtonTooltip,
          icon: const Icon(Icons.close),
          onPressed: () => Navigator.of(context).pop(),
        ),
      ),
      body: SafeArea(child: body),
    );
  }
}
