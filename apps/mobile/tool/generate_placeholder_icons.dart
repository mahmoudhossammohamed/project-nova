// Generates the PLACEHOLDER app icons and launch images (no packages needed).
//
//   dart run tool/generate_placeholder_icons.dart
//
// Replace the artwork with the real brand assets before store submission
// (docs/STORE_RELEASE.md#icons-and-splash). Output (overwritten in place):
//   android/app/src/main/res/mipmap-*/ic_launcher.png
//   android/app/src/main/res/drawable-nodpi/launch_logo.png
//   ios/Runner/Assets.xcassets/AppIcon.appiconset/*.png   (opaque, no alpha)
//   ios/Runner/Assets.xcassets/LaunchImage.imageset/*.png (transparent logo)
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

const _top = (0x4F, 0x46, 0xE5); // indigo
const _bottom = (0x93, 0x33, 0xEA); // violet

/// The "N" mark as polygons in a 0..1 square.
const _mark = <List<(double, double)>>[
  [(0.28, 0.25), (0.38, 0.25), (0.38, 0.75), (0.28, 0.75)],
  [(0.62, 0.25), (0.72, 0.25), (0.72, 0.75), (0.62, 0.75)],
  [(0.28, 0.25), (0.38, 0.25), (0.72, 0.75), (0.62, 0.75)],
];

bool _inside(double x, double y, List<(double, double)> poly) {
  var inside = false;
  for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    final (xi, yi) = poly[i];
    final (xj, yj) = poly[j];
    if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/// RGBA of one anti-aliased pixel. [background] false → transparent logo only.
List<int> _pixel(int px, int py, int size, {required bool background}) {
  const samples = 3;
  var r = 0.0, g = 0.0, b = 0.0, a = 0.0;
  for (var sy = 0; sy < samples; sy++) {
    for (var sx = 0; sx < samples; sx++) {
      final x = (px + (sx + 0.5) / samples) / size;
      final y = (py + (sy + 0.5) / samples) / size;
      final onMark = _mark.any((p) => _inside(x, y, p));
      if (onMark) {
        // White on the gradient icon; brand colour for the logo-only splash.
        r += background ? 255 : _top.$1;
        g += background ? 255 : _top.$2;
        b += background ? 255 : _top.$3;
        a += 255;
      } else if (background) {
        final t = (x + y) / 2;
        r += _top.$1 + (_bottom.$1 - _top.$1) * t;
        g += _top.$2 + (_bottom.$2 - _top.$2) * t;
        b += _top.$3 + (_bottom.$3 - _top.$3) * t;
        a += 255;
      }
    }
  }
  const n = samples * samples;
  return [r ~/ n, g ~/ n, b ~/ n, a ~/ n];
}

final _crcTable = List<int>.generate(256, (n) {
  var c = n;
  for (var k = 0; k < 8; k++) {
    c = c & 1 == 1 ? 0xEDB88320 ^ (c >> 1) : c >> 1;
  }
  return c;
});

int _crc(List<int> bytes) {
  var c = 0xFFFFFFFF;
  for (final byte in bytes) {
    c = _crcTable[(c ^ byte) & 0xFF] ^ (c >> 8);
  }
  return c ^ 0xFFFFFFFF;
}

List<int> _chunk(String type, List<int> data) {
  final body = [...ascii.encode(type), ...data];
  final out = BytesBuilder()
    ..add((ByteData(4)..setUint32(0, data.length)).buffer.asUint8List())
    ..add(body)
    ..add((ByteData(4)..setUint32(0, _crc(body))).buffer.asUint8List());
  return out.toBytes();
}

Uint8List _png(int size, {required bool alpha, required bool background}) {
  final raw = BytesBuilder();
  for (var y = 0; y < size; y++) {
    raw.addByte(0); // filter: none
    for (var x = 0; x < size; x++) {
      final p = _pixel(x, y, size, background: background);
      raw.add(alpha ? p : p.sublist(0, 3));
    }
  }
  final header = ByteData(13)
    ..setUint32(0, size)
    ..setUint32(4, size)
    ..setUint8(8, 8)
    ..setUint8(9, alpha ? 6 : 2);
  return Uint8List.fromList([
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, //
    ..._chunk('IHDR', header.buffer.asUint8List()),
    ..._chunk('IDAT', zlib.encode(raw.toBytes())),
    ..._chunk('IEND', const []),
  ]);
}

void _write(String path, Uint8List bytes) {
  File(path)
    ..parent.createSync(recursive: true)
    ..writeAsBytesSync(bytes);
  stdout.writeln('wrote $path');
}

void main() {
  const androidSizes = {
    'mdpi': 48,
    'hdpi': 72,
    'xhdpi': 96,
    'xxhdpi': 144,
    'xxxhdpi': 192,
  };
  androidSizes.forEach((density, size) {
    _write(
      'android/app/src/main/res/mipmap-$density/ic_launcher.png',
      _png(size, alpha: false, background: true),
    );
  });
  _write(
    'android/app/src/main/res/drawable-nodpi/launch_logo.png',
    _png(192, alpha: true, background: false),
  );

  const icons = 'ios/Runner/Assets.xcassets/AppIcon.appiconset';
  final contents =
      jsonDecode(File('$icons/Contents.json').readAsStringSync())
          as Map<String, Object?>;
  final done = <String>{};
  for (final image
      in (contents['images']! as List).cast<Map<String, Object?>>()) {
    final name = image['filename'] as String;
    if (!done.add(name)) continue;
    final points = double.parse((image['size'] as String).split('x').first);
    final scale = int.parse((image['scale'] as String).replaceAll('x', ''));
    _write(
      '$icons/$name',
      _png((points * scale).round(), alpha: false, background: true),
    );
  }

  const launch = 'ios/Runner/Assets.xcassets/LaunchImage.imageset';
  _write('$launch/LaunchImage.png', _png(168, alpha: true, background: false));
  _write(
    '$launch/LaunchImage@2x.png',
    _png(336, alpha: true, background: false),
  );
  _write(
    '$launch/LaunchImage@3x.png',
    _png(504, alpha: true, background: false),
  );
}
