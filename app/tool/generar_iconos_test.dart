// Genera el ícono de la app y la imagen de arranque a partir de la mascota vectorial.
// Uso (desde app/): flutter test tool/generar_iconos_test.dart
// No forma parte de las pruebas normales (vive en tool/, no en test/).
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mostrador/mascota.dart';
import 'package:mostrador/tema.dart';

const _res = 'android/app/src/main/res';

Future<void> _png(String ruta, int lado, {required double escala, bool fondo = false, double radio = 0}) async {
  final grabadora = ui.PictureRecorder();
  final canvas = Canvas(grabadora);
  final l = lado.toDouble();
  if (fondo) {
    canvas.drawRRect(
      RRect.fromRectAndRadius(Rect.fromLTWH(0, 0, l, l), Radius.circular(l * radio)),
      Paint()..color = Colores.fondo,
    );
  }
  final m = l * escala;
  canvas.translate((l - m) / 2, (l - m) / 2);
  PintorMascota(pose: Pose.saluda).paint(canvas, Size(m, m));
  final imagen = await grabadora.endRecording().toImage(lado, lado);
  final datos = await imagen.toByteData(format: ui.ImageByteFormat.png);
  final archivo = File(ruta)..createSync(recursive: true);
  archivo.writeAsBytesSync(datos!.buffer.asUint8List());
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('genera íconos y arranque', () async {
    const densidades = {'mdpi': 1.0, 'hdpi': 1.5, 'xhdpi': 2.0, 'xxhdpi': 3.0, 'xxxhdpi': 4.0};
    for (final MapEntry(key: d, value: f) in densidades.entries) {
      // Ícono clásico (Android < 8): papel crema con esquinas redondeadas.
      await _png('$_res/mipmap-$d/ic_launcher.png', (48 * f).round(), escala: 0.84, fondo: true, radio: 0.22);
      // Primer plano del ícono adaptable (108 dp, zona segura central de 66 dp).
      await _png('$_res/mipmap-$d/ic_launcher_foreground.png', (108 * f).round(), escala: 0.58);
    }
    // Imagen de arranque (Android < 12): 160 dp en xxxhdpi.
    await _png('$_res/drawable-xxxhdpi/splash_mascota.png', 640, escala: 1);

    // iOS: cuadrado lleno sin esquinas (iOS las recorta). App Store no acepta canal alfa:
    // después se pasan a RGB (ver el comentario al final).
    const ios = 'ios/Runner/Assets.xcassets/AppIcon.appiconset';
    final tamanosIos = {
      '20x20@1x': 20, '20x20@2x': 40, '20x20@3x': 60, '29x29@1x': 29, '29x29@2x': 58, '29x29@3x': 87,
      '40x40@1x': 40, '40x40@2x': 80, '40x40@3x': 120, '60x60@2x': 120, '60x60@3x': 180,
      '76x76@1x': 76, '76x76@2x': 152, '83.5x83.5@2x': 167, '1024x1024@1x': 1024,
    };
    for (final MapEntry(key: n, value: lado) in tamanosIos.entries) {
      await _png('$ios/Icon-App-$n.png', lado, escala: 0.80, fondo: true);
    }

    // Ícono de la ficha de Google Play: 512×512, cuadrado lleno (Play aplica su máscara).
    await _png('build/tienda/icono-play-512.png', 512, escala: 0.80, fondo: true);
  });
  // Quitar el canal alfa de los íconos de iOS (desde app/):
  // python -c "import glob; from PIL import Image; [Image.open(f).convert('RGB').save(f) for f in glob.glob('ios/Runner/Assets.xcassets/AppIcon.appiconset/*.png')]"
}
