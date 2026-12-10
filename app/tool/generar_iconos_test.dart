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
  });
}
